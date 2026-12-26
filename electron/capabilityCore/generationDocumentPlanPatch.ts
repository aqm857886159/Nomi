// 能力核 · 文稿方案的逐镜/批量改稿、回执过滤与拒绝翻译（从 generationDocumentPlan.ts 按职责拆出）。
import { readEditEffects, SAVED_STORYBOARD_ROWS, type DocumentRowReceipt } from '../shared/agentLane/draftCanvasLanding';
import { storyboardAuthorFieldsSchema } from '../shared/agentCapabilities/generationPlanSchemas';
import { aspectRatioControlsOf, placeAspectRatio } from '../shared/aspectRatioValue';
import { parameterChanges } from '../shared/generationParameterPatch';
import { foldRatioIntoSlot, shotModeControls } from '../shared/storyboard/storyboardShotScope';
import { storyboardReferenceSlot, type SavedStoryboardRows, type StoryboardPatchRead } from '../shared/storyboard/storyboardSubjectAdapter';
import type { PlanCandidate } from './executionContract';
import { noteDroppedPromptContent, rejectInvalidShots, settingReceipt, type DraftIssue, type DraftSettingReceipt, type DraftStage } from './generationAuthoredSettings';
import { resolvePlanPatch } from './generationPlanPatch';
import type { GenerationPlanningCoreDependencies } from './generationPlanningDependencies';
import { documentShotModel } from './semanticGenerationCandidate';
import { refuseArgument } from './transportFailure';

export type RequestRenderer = (op: string, payload: unknown, timeoutMs: number) => Promise<unknown>;
export type ResolveUrl = (projectId: string, reference: PlanCandidate['references'][number]) => string;

/** Author bodies are small; a renderer that cannot answer inside this window is not going to. */
export const STORYBOARD_RENDERER_TIMEOUT_MS = 15_000;

// Keep the renderer’s committed rows out of external MCP JSON and out of the stored Run.
export function documentReceipt(reply: unknown, ids: readonly string[]): DocumentRowReceipt {
  const response = reply as { savedRows?: SavedStoryboardRows; editEffects?: unknown } | null;
  const allowed = new Set(ids);
  const rows = response?.savedRows;
  const effects = readEditEffects(response?.editEffects, allowed);
  return { [SAVED_STORYBOARD_ROWS]: Array.isArray(rows) ? rows.filter(row => allowed.has(row.shotId)) : [],
    ...(effects.length ? { editEffects: effects } : {}) };
}

export function refuseIfStoryboardRejected(reply: unknown): void {
  if (!reply || typeof reply !== 'object' || (reply as { status?: unknown }).status !== 'rejected') return;
  const raw = (reply as { issues?: unknown }).issues;
  const issues = (Array.isArray(raw) ? raw : []).flatMap((item) => {
    const path = item && typeof item === 'object' ? (item as { path?: unknown }).path : undefined;
    const problem = item && typeof item === 'object' ? (item as { problem?: unknown }).problem : undefined;
    return typeof path === 'string' && typeof problem === 'string'
      ? [{ path: path.slice(0, 120), problem: problem.slice(0, 160) }]
      : [];
  }).slice(0, 8);
  if (!issues.length) return;
  refuseArgument(
    `The storyboard plan was not saved and nothing changed. Fix these fields and send it again: ${issues.map((issue) => `${issue.path} ${issue.problem}`).join('; ')}.`,
    { field: issues[0].path },
  );
}

function shotNotFoundMessage(shotId: string, reply: { shots?: unknown; anchorHoldsShotNumber?: unknown }): string {
  const shots = Array.isArray(reply.shots) ? reply.shots as Array<{ id?: unknown; row?: unknown }> : [];
  const listed = shots.map((shot) => `row ${String(shot.row)} = ${String(shot.id)}`).join(', ');
  const why = reply.anchorHoldsShotNumber === true
    ? `In this older plan ${shotId} is a reference card, not a numbered shot, so it was not changed.`
    : `This plan has no shot ${shotId}.`;
  return `${why} Its shots are: ${listed || 'none yet'}. Use the shotId of the row the user means.`;
}

export async function patchStoryboardAuthoring(
  current: { sourceDocumentId?: string },
  params: Record<string, unknown>,
  projectId: string,
  designId: string,
  resolveReferences: (projectId: string, value: unknown) => PlanCandidate['references'],
  resolveUrl: ResolveUrl | undefined,
  request?: RequestRenderer,
  catalog?: Pick<GenerationPlanningCoreDependencies, 'registry' | 'videoModelCandidates' | 'defaultModelForTaskKind'>,
  stage?: DraftStage,
): Promise<DraftSettingReceipt> {
  if (!current.sourceDocumentId) refuseArgument('This storyboard revision needs a document-backed plan.');
  if (!request) throw new Error('storyboard_renderer_required');
  const rawBatch = Array.isArray(params.patches) ? params.patches : undefined;
  const entries: Array<{ shotId: string; patch: Record<string, unknown> }> = rawBatch
    ? rawBatch.map((item, idx) => {
        const rec = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {};
        if (typeof rec.shotId !== 'string' || !rec.shotId.trim()) refuseArgument(`patches[${idx}] requires shotId.`);
        if (!rec.patch || typeof rec.patch !== 'object' || Array.isArray(rec.patch)) refuseArgument(`patches[${idx}].patch must be an object.`);
        return { shotId: rec.shotId.trim(), patch: rec.patch as Record<string, unknown> };
      })
    : (() => {
        if (typeof params.shotId !== 'string' || !params.shotId.trim()) {
          refuseArgument('This storyboard revision needs the shotId of the shot you are changing. To add a new shot to this plan instead, give it a title and leave shotId out.');
        }
        if (!params.patch || typeof params.patch !== 'object' || Array.isArray(params.patch)) {
          refuseArgument('patch must be an object holding the fields you are changing.');
        }
        return [{ shotId: params.shotId.trim(), patch: params.patch as Record<string, unknown> }];
      })();

  const address = { projectId, documentId: current.sourceDocumentId, designId };
  const checkSettings = stage || entries.some(({ patch }) => patch.parameters || patch.modelId || patch.providerId || patch.modeId || patch.taskKind || patch.storyboard || patch.prompt !== undefined);
  const basis = checkSettings ? await request('storyboard.patch-design', {
    ...address, inspectShots: entries.map(entry => entry.shotId),
  }, STORYBOARD_RENDERER_TIMEOUT_MS) as StoryboardPatchRead : undefined;
  if (checkSettings && (basis?.status !== 'inspected' || basis.rows.length !== entries.length)) refuseArgument('The storyboard could not be read. Next: check the current plan and shot ids before retrying.');
  const target = basis ? { ...address, expectedUpdate: basis.updatedAt } : address;
  const receipts: Array<{ shotId: string } & DraftSettingReceipt> = [];
  const prepared: Array<{ shotId: string; patch: Record<string, unknown>; references?: Record<string, Array<{ url: string }>> }> = [];
  const prepErrors: DraftIssue[] = [];
  for (const [idx, entry] of entries.entries()) {
    try {
      const references: Record<string, Array<{ url: string }>> | undefined = entry.patch.references === undefined ? undefined : {};
      const assets = entry.patch.references === undefined ? undefined : resolveReferences(projectId, entry.patch.references);
      for (const reference of assets ?? []) {
        const url = resolveUrl?.(projectId, reference);
        if (!url) throw new Error('storyboard_reference_preview_unavailable');
        (references![storyboardReferenceSlot(reference)] ??= []).push({ url });
      }
      const row = basis?.rows[idx];
      if (row?.kind === 'missing') refuseArgument(shotNotFoundMessage(entry.shotId, row));
      const patch = { ...entry.patch };
      if (row?.kind === 'shot' && patch.title) {
        delete patch.title;
        receipts.push({ shotId: entry.shotId, clearedParameters: ['title'] });
      }
      if (row && (row.modelId || patch.modelId)) {
        if (!catalog) refuseArgument('Model settings cannot be checked. Next: use list_models to confirm the current model before editing.');
        const modelId = patch.modelId ?? row.modelId;
        const providerId = patch.providerId ?? row.providerId;
        const modeId = patch.modeId ?? (modelId === row.modelId && providerId === row.providerId ? row.modeId : undefined);
        const identity = documentShotModel({ ...catalog, params: { modelId, providerId, modeId, taskKind: patch.taskKind } },
          assets ? assets.length > 0 : Boolean(row.references || row.anchors));
        // 只还原这一行自己写过的画幅，不把整片的默认值写成逐镜覆盖。模型准入用真实键，比较和写回用文稿槽。
        const controls = shotModeControls({ modelKey: row.modelId, modelVendor: row.providerId, modeId: row.modeId });
        const placed = controls && placeAspectRatio(row.parameters, aspectRatioControlsOf(controls));
        const baseCandidate: PlanCandidate = {
          ...identity, modeId: row.modeId, candidateId: entry.shotId, revision: 1, prompt: row.prompt,
          parameters: placed?.outcome === 'placed' ? placed.parameters : row.parameters, references: assets ?? [],
        };
        const { storyboard: raw, ...named } = patch;
        const { normalizedPatch, storyboard, ...receipt } = resolvePlanPatch({
          ...catalog, baseCandidate, documentRow: true, role: row.kind,
          storyboard: raw === undefined ? undefined : storyboardAuthorFieldsSchema.parse(raw),
          userPatch: { ...named, references: assets } as Partial<PlanCandidate>,
        });
        if (storyboard) patch.storyboard = storyboard;
        receipts.push({ shotId: entry.shotId, ...receipt });
        if (normalizedPatch.parameters) {
          const changes = parameterChanges(row.parameters, foldRatioIntoSlot(normalizedPatch.parameters, {
            modelKey: identity.modelId, modelVendor: identity.providerId, modeId: normalizedPatch.modeId,
          }));
          if (changes.length) patch.parameters = Object.fromEntries(changes.map(change => [change.key, change.after ?? null]));
          else delete patch.parameters;
        }
        if (patch.modelId) Object.assign(patch, { providerId: identity.providerId, modelId: identity.modelId });
      }
      if (row && typeof patch.prompt === 'string') {
        const dropReceipt: DraftSettingReceipt = {};
        noteDroppedPromptContent(dropReceipt, row.prompt, patch.prompt);
        if (dropReceipt.adjustments?.length) receipts.push({ shotId: entry.shotId, ...dropReceipt });
      }
      prepared.push({ shotId: entry.shotId, patch, ...(references ? { references } : {}) });
    } catch (error) {
      prepErrors.push({ index: idx, shotId: entry.shotId, error });
    }
  }
  rejectInvalidShots(prepErrors);

  const edited = (reply: unknown) => ({ ...settingReceipt(receipts), ...documentReceipt(reply, prepared.map(row => row.shotId)) });
  if (!stage && prepared.length === 1) {
    const entry = prepared[0]!;
    const reply = await request(
      'storyboard.patch-design',
      { ...target, shotId: entry.shotId, patch: entry.patch, ...(entry.references ? { references: entry.references } : {}) },
      STORYBOARD_RENDERER_TIMEOUT_MS,
    ) as { status?: unknown; shotId?: unknown; shots?: unknown; anchorHoldsShotNumber?: unknown } | null;
    if (reply?.status === 'shot-not-found') refuseArgument(shotNotFoundMessage(entry.shotId, reply));
    refuseIfStoryboardRejected(reply);
    if (!reply || reply.status !== 'saved' || reply.shotId !== entry.shotId) throw new Error('storyboard_design_save_rejected');
    return edited(reply);
  }

  const batch = async (validateOnly = false) => {
    const batchReply = await request(
      'storyboard.patch-design',
      { ...target, patches: prepared, ...(validateOnly ? { validateOnly } : {}) },
      STORYBOARD_RENDERER_TIMEOUT_MS,
    ) as {
      status?: unknown;
      shotIds?: unknown;
      failures?: Array<{ index?: unknown; kind?: unknown; shotId?: unknown; shots?: unknown; anchorHoldsShotNumber?: unknown; issues?: Array<{ path?: unknown; problem?: unknown }> }>;
    } | null;
    if (batchReply?.status === 'batch-failed' && Array.isArray(batchReply.failures) && batchReply.failures.length > 0) {
      const applyErrors = batchReply.failures.map((failure) => {
        const idx = typeof failure.index === 'number' ? failure.index : 0;
        const shotId = typeof failure.shotId === 'string' ? failure.shotId : prepared[idx]?.shotId ?? 'unknown';
        if (failure.kind === 'shot-not-found') {
          return `shots[${idx}] (${shotId}): ${shotNotFoundMessage(shotId, failure)}`;
        }
        const issuesText = (Array.isArray(failure.issues) ? failure.issues : [])
          .flatMap((issue) => (typeof issue?.path === 'string' && typeof issue?.problem === 'string' ? [`${issue.path} ${issue.problem}`] : []))
          .join('; ');
        return `shots[${idx}] (${shotId}): ${issuesText || 'invalid storyboard patch'}`;
      });
      refuseArgument(`${applyErrors.length} storyboard shots could not be revised (nothing changed): ${applyErrors.join('; ')}`);
    }
    refuseIfStoryboardRejected(batchReply);
    if (validateOnly) {
      if (batchReply?.status !== 'validated') refuseArgument('The storyboard could not accept this edit. Next: check the current shots before retrying.');
      return {};
    }
    if (!batchReply || batchReply.status !== 'saved' || !Array.isArray(batchReply.shotIds) || batchReply.shotIds.length !== prepared.length) {
      throw new Error('storyboard_design_save_rejected');
    }
    return edited(batchReply);
  };
  if (!stage) return batch();
  await batch(true);
  stage(async saved => {
    const result = await batch();
    for (const entry of prepared) saved(entry.shotId);
    return { ...result };
  });
  return {};
}
