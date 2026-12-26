// 能力核 · 文稿方案的逐镜/批量改稿、回执过滤与拒绝翻译（从 generationDocumentPlan.ts 按职责拆出）。
import { UnseenEdit, type Target, type WriteFeedback, type EditReader } from '../shared/agentCapabilities/seenWrite';
import { readEditEffects, SAVED_STORYBOARD_ROWS, type DocumentRowReceipt } from '../shared/agentLane/draftCanvasLanding';
import { storyboardAuthorFieldsSchema } from '../shared/agentCapabilities/generationPlanSchemas';
import { aspectRatioControlsOf, placeAspectRatio } from '../shared/aspectRatioValue';
import { parameterChanges } from '../shared/generationParameterPatch';
import { foldRatioIntoSlot, shotModeControls } from '../shared/storyboard/storyboardShotScope';
import { storyboardReferenceSlot, type SavedStoryboardRows, type StoryboardPatchRead } from '../shared/storyboard/storyboardSubjectAdapter';
import type { PlanCandidate } from './executionContract';
import { rejectInvalidShots, settingReceipt, type DraftIssue, type DraftSettingReceipt, type DraftStage } from './generationAuthoredSettings';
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
  const response = reply as { savedRows?: SavedStoryboardRows; editEffects?: unknown; notice?: string } | null;
  const allowed = new Set(ids);
  const rows = response?.savedRows;
  const effects = readEditEffects(response?.editEffects, allowed);
  return { [SAVED_STORYBOARD_ROWS]: Array.isArray(rows) ? rows.filter(row => allowed.has(row.shotId)) : [],
    ...(response?.notice ? { notice: response.notice } : {}),
    ...(effects.length ? { editEffects: effects } : {}) };
}

export function refuseIfStoryboardRejected(reply: unknown): void {
  const response = reply as { status?: unknown; feedback?: WriteFeedback; issues?: unknown } | null;
  if (response?.status === 'changed' && response.feedback) throw new UnseenEdit(response.feedback);
  if (response?.status !== 'rejected' || !Array.isArray(response.issues)) return;
  const issues = response.issues.flatMap(item =>
    typeof item?.path === 'string' && typeof item.problem === 'string'
      ? [{ path: item.path.slice(0, 120), problem: item.problem.slice(0, 160) }] : []).slice(0, 8);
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
  current: { sourceDocumentId?: string; editReader?: EditReader },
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
  const batch = Array.isArray(params.patches) ? params.patches : undefined;
  const entries = (batch ?? [params]).map((item, index) => {
    const rec = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {};
    if (typeof rec.shotId !== 'string' || !rec.shotId.trim()) {
      refuseArgument(batch ? `patches[${index}] requires shotId.`
        : 'This storyboard revision needs the shotId of the shot you are changing. To add a new shot to this plan instead, give it a title and leave shotId out.');
    }
    if (!rec.patch || typeof rec.patch !== 'object' || Array.isArray(rec.patch)) {
      refuseArgument(batch ? `patches[${index}].patch must be an object.` : 'patch must be an object holding the fields you are changing.');
    }
    return { shotId: rec.shotId.trim(), patch: rec.patch as Record<string, unknown> };
  });

  const address = { projectId, documentId: current.sourceDocumentId, designId };
  const checkSettings = stage || entries.some(({ patch }) => patch.parameters || patch.modelId || patch.providerId || patch.modeId || patch.taskKind || patch.storyboard);
  const basis = checkSettings ? await request('storyboard.patch-design', {
    ...address, inspectShots: entries.map(entry => entry.shotId),
  }, STORYBOARD_RENDERER_TIMEOUT_MS) as StoryboardPatchRead : undefined;
  if (checkSettings && (basis?.status !== 'inspected' || basis.rows.length !== entries.length)) refuseArgument('The storyboard could not be read. Next: check the current plan and shot ids before retrying.');
  const target = current.editReader ? { ...address, seen: current.editReader.capture(entries.flatMap(({ shotId }): Target[] => [
    ['shot', address.documentId, designId, shotId], ['anchor', address.documentId, designId, shotId],
  ])) } : basis ? { ...address, expectedUpdate: basis.updatedAt } : address;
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
      prepared.push({ shotId: entry.shotId, patch, ...(references ? { references } : {}) });
    } catch (error) {
      prepErrors.push({ index: idx, shotId: entry.shotId, error });
    }
  }
  rejectInvalidShots(prepErrors);

  const single = !stage && prepared.length === 1 ? prepared[0] : undefined;
  const ids = prepared.map(row => row.shotId);
  const submit = async (validateOnly = false) => {
    const reply = await request('storyboard.patch-design', {
      ...target, ...(single ?? { patches: prepared }), ...(validateOnly ? { validateOnly } : {}),
    }, STORYBOARD_RENDERER_TIMEOUT_MS) as {
      status?: unknown; shotId?: unknown; shotIds?: unknown; shots?: unknown; anchorHoldsShotNumber?: unknown;
      failures?: Array<{ index?: unknown; kind?: unknown; shotId?: unknown; shots?: unknown; anchorHoldsShotNumber?: unknown; issues?: Array<{ path?: unknown; problem?: unknown }> }>;
    } | null;
    if (single && reply?.status === 'shot-not-found') refuseArgument(shotNotFoundMessage(single.shotId, reply));
    if (reply?.status === 'batch-failed' && Array.isArray(reply.failures) && reply.failures.length > 0) {
      const applyErrors = reply.failures.map((failure) => {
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
    refuseIfStoryboardRejected(reply);
    if (validateOnly) {
      if (reply?.status !== 'validated') refuseArgument('The storyboard could not accept this edit. Next: check the current shots before retrying.');
      return {};
    }
    const saved = single ? [reply?.shotId] : reply?.shotIds;
    if (reply?.status !== 'saved' || !Array.isArray(saved) || saved.length !== ids.length || saved.some((id, i) => id !== ids[i])) {
      throw new Error('storyboard_design_save_rejected');
    }
    return { ...settingReceipt(receipts), ...documentReceipt(reply, ids) };
  };
  if (!stage) return submit();
  await submit(true);
  stage(async saved => {
    const result = await submit();
    for (const id of ids) saved(id);
    return { ...result };
  });
  return {};
}
