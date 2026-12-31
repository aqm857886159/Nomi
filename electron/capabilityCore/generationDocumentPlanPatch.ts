// 能力核 · 文稿方案的逐镜/批量改稿、回执过滤与拒绝翻译（从 generationDocumentPlan.ts 按职责拆出）。
import { UnseenEdit, type Target, type WriteFeedback, type EditReader } from '../shared/agentCapabilities/seenWrite';
import { readEditEffects, SAVED_STORYBOARD_ROWS, type DocumentRowReceipt } from '../shared/agentLane/draftCanvasLanding';
import { storyboardAuthorFieldsSchema } from '../shared/agentCapabilities/generationPlanSchemas';
import { aspectRatioControlsOf, parseAspectRatioValue, placeAspectRatio } from '../shared/aspectRatioValue';
import { parameterChanges } from '../shared/generationParameterPatch';
import { statedMode } from '../shared/modelArchetypes/modeForInputs';
import { foldRatioIntoSlot, shotModeControls } from '../shared/storyboard/storyboardShotScope';
import { SHOT_TITLE_NOT_SAVED, storyboardReferenceSlot, type SavedStoryboardRows, type StoryboardPatchRead } from '../shared/storyboard/storyboardSubjectAdapter';
import type { PlanCandidate } from './executionContract';
import { rejectInvalidShots, settingReceipt, type DraftIssue, type DraftSettingReceipt, type DraftStage } from './generationAuthoredSettings';
import { resolvePlanPatch } from './generationPlanPatch';
import type { GenerationPlanningCoreDependencies } from './generationPlanningDependencies';
import { settleRevisedRow } from './documentRowMode';
import { archetypeForCandidate, withoutUsedAspect } from './mcpGenerationVideoResolve';
import { modeTransportFor } from '../shared/videoCapabilities/modeTransport';
import { documentShotModel } from './semanticGenerationCandidate';
import { refuseArgument } from './transportFailure';

export type RequestRenderer = (op: string, payload: unknown, timeoutMs: number) => Promise<unknown>;
export type ResolveUrl = (projectId: string, reference: PlanCandidate['references'][number]) => string;

/** Author bodies are small; a renderer that cannot answer inside this window is not going to. */
export const STORYBOARD_RENDERER_TIMEOUT_MS = 15_000;

// Keep the renderer’s committed rows out of external MCP JSON and out of the stored Run.
export function documentReceipt(reply: unknown, ids: readonly string[]): DocumentRowReceipt {
  const response = reply as { savedRows?: SavedStoryboardRows; open?: unknown; editEffects?: unknown; notice?: string; changeId?: unknown } | null;
  const allowed = new Set(ids);
  const rows = response?.savedRows;
  const effects = readEditEffects(response?.editEffects, allowed);
  const changeId = typeof response?.changeId === 'string' && response.changeId ? response.changeId : undefined;
  return { [SAVED_STORYBOARD_ROWS]: Array.isArray(rows) ? rows.filter(row => allowed.has(row.shotId)) : [], opened: response?.open === true,
    ...(changeId ? { changeId } : {}),
    ...(response?.notice ? { notice: response.notice } : {}),
    ...(effects.length ? { editEffects: effects } : {}) };
}

const STORYBOARD_NOT_SAVED = 'The storyboard plan was not saved and nothing was changed.';

export function refuseIfStoryboardRejected(reply: unknown): void {
  const response = reply as { status?: unknown; feedback?: WriteFeedback; issues?: unknown } | null;
  if (response?.status === 'changed' && response.feedback) throw new UnseenEdit(response.feedback);
  if (response?.status !== 'rejected' || !Array.isArray(response.issues)) return;
  const issues = response.issues.flatMap(item =>
    typeof item?.path === 'string' && typeof item.problem === 'string'
      ? [{ path: item.path.slice(0, 120), problem: item.problem.slice(0, 160) }] : []).slice(0, 8);
  if (!issues.length) return;
  refuseArgument(
    `${STORYBOARD_NOT_SAVED} Fix these fields and send it again: ${issues.map((issue) => `${issue.path} ${issue.problem}`).join('; ')}.`,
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
  current: { sourceDocumentId?: string; editReader?: EditReader; turnId?: string },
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
  // 只改提示词 / 参考图不核设置；其余字段都要对着这一行核过才写（以前是列白名单，新字段漏列就绕过核对）。
  const checkSettings = Boolean(stage) || entries.some(({ patch }) => Object.keys(patch).some(key => key !== 'prompt' && key !== 'references'));
  // 给了参考也要读这一行：图落哪一格看它的模型和方式。
  const readRows = checkSettings || entries.some(({ patch }) => patch.references !== undefined);
  const basis = readRows ? await request('storyboard.patch-design', {
    ...address, inspectShots: entries.map(entry => entry.shotId),
  }, STORYBOARD_RENDERER_TIMEOUT_MS) as StoryboardPatchRead : undefined;
  if (readRows && (basis?.status !== 'inspected' || basis.rows.length !== entries.length)) refuseArgument('The storyboard could not be read. Next: check the current plan and shot ids before retrying.');
  const target = current.editReader ? { ...address, seen: current.editReader.capture(entries.flatMap(({ shotId }): Target[] => [
    ['shot', address.documentId, designId, shotId], ['anchor', address.documentId, designId, shotId],
  ])) } : basis ? { ...address, expectedUpdate: basis.updatedAt } : address;
  const receipts: Array<{ shotId: string } & DraftSettingReceipt> = [];
  const prepared: Array<{ shotId: string; patch: Record<string, unknown>; references?: Record<string, Array<{ url: string }>> }> = [];
  const prepErrors: DraftIssue[] = [];
  for (const [idx, entry] of entries.entries()) {
    try {
      const { references: rawReferences, ...patch } = entry.patch;
      const assets = rawReferences === undefined ? undefined : resolveReferences(projectId, rawReferences);
      let placed = assets;
      const row = basis?.rows[idx];
      if (row?.kind === 'missing') refuseArgument(shotNotFoundMessage(entry.shotId, row));
      if (patch.mode !== undefined) {
        // 「图还是视频」在分镜表的一行上只有 `taskKind` 一个家。
        if (patch.taskKind !== undefined && patch.taskKind !== patch.mode) refuseArgument('mode and taskKind disagree. Next: send taskKind only.', { field: 'taskKind' });
        patch.taskKind = patch.mode;
        delete patch.mode;
      }
      if (row?.kind === 'shot' && patch.title !== undefined) {
        const requested = patch.title;
        delete patch.title;
        if (!assets && !Object.keys(patch).length) refuseArgument(`${SHOT_TITLE_NOT_SAVED} Next: change the prompt, or tell the user nothing was changed.`, { field: 'title' });
        receipts.push({ shotId: entry.shotId, adjustments: [{ field: 'title', requested, applied: null, reason: SHOT_TITLE_NOT_SAVED }] });
      }
      const sb = patch.storyboard && typeof patch.storyboard === 'object' && !Array.isArray(patch.storyboard)
        ? patch.storyboard as Record<string, unknown> : undefined;
      if (row?.kind === 'shot' && sb?.kind !== undefined) {
        const requested = sb.kind;
        delete sb.kind;
        if (Object.keys(sb).length === 0) delete patch.storyboard;
        const reason = 'kind only applies to reference cards, not numbered shots.';
        if (!assets && !Object.keys(patch).length) refuseArgument(`${reason} Next: pass an anchor shotId to change a reference card kind.`, { field: 'kind' });
        receipts.push({ shotId: entry.shotId, adjustments: [{ field: 'kind', requested, applied: null, reason }] });
      }
      const toImage = patch.taskKind === undefined ? row?.kind === 'shot' && row.inputs.shotKind === 'image' : !String(patch.taskKind).includes('video');
      const saved = row?.kind === 'shot' && !toImage ? row.inputs : undefined;
      if (!checkSettings && saved && row?.modelId && assets && catalog) {
        const archetype = archetypeForCandidate({ providerId: row.providerId ?? '', modelId: row.modelId, variantId: row.variantId }, catalog.videoModelCandidates);
        if (archetype?.kind === 'video') placed = settleRevisedRow(archetype, { ...saved, modeId: row.modeId, sameModel: true }, { references: assets }).references;
      }
      if (checkSettings && row && (row.modelId || patch.modelId)) {
        if (!catalog) refuseArgument('Model settings cannot be checked. Next: use list_models to confirm the current model before editing.');
        const modelId = patch.modelId ?? row.modelId;
        const providerId = patch.providerId ?? row.providerId;
        const sameModel = modelId === row.modelId && providerId === row.providerId;
        const modeId = patch.modeId ?? (sameModel ? row.modeId : undefined);
        const rowVariantId = sameModel ? row.variantId : undefined;
        const identity = documentShotModel({ ...catalog, params: { modelId, providerId, modeId, variantId: patch.variantId ?? rowVariantId, taskKind: patch.taskKind } },
          assets ? assets.length > 0 : Boolean(row.references || row.anchors || saved?.frames?.length));
        // 供应商那一侧的执行模块由模型决定，行上没有它的家：写对了是重复，写错了当场说。
        if (patch.moduleId !== undefined && patch.moduleId !== identity.moduleId) refuseArgument('moduleId follows the model and cannot be set on a storyboard row. Next: name the model instead.', { field: 'moduleId' });
        delete patch.moduleId;
        // 只还原这一行自己写过的画幅，不把整片的默认值写成逐镜覆盖。模型准入用真实键，比较和写回用文稿槽。
        const rowModel = { ...(row.kind === 'shot' ? row.inputs : {}), modelKey: row.modelId, modelVendor: row.providerId, modeId: row.modeId, variantId: row.variantId };
        const { storyboard: raw, ...named } = patch;
        const authored = raw === undefined ? undefined : storyboardAuthorFieldsSchema.parse(raw);
        // 视频镜头：这次改完按哪种方式发，由行的主人现算；参数照它核，行里只留点过名的那个。
        const archetype = saved ? archetypeForCandidate({ ...identity, variantId: (patch.variantId ?? rowVariantId) as string | undefined }, catalog.videoModelCandidates) : null;
        const settled = saved && archetype?.kind === 'video' ? settleRevisedRow(archetype, { ...saved, modeId: row.modeId, sameModel },
          { modeId: patch.modeId as string | undefined, keyframe: authored?.keyframe, references: assets }) : undefined;
        const before = settled?.before;
        const beforeMode = before && archetype ? modeTransportFor(before, archetype, identity.providerId) : undefined;
        const unknownMode = patch.modeId !== undefined && archetype && !statedMode(archetype, String(patch.modeId));
        const revisedModeId = settled && !unknownMode ? (settled.mode.id === before?.id ? undefined : settled.mode.id) : patch.modeId;
        if (assets && settled) placed = settled.references;
        const own = foldRatioIntoSlot(row.parameters, rowModel);
        const { parameters } = placeAspectRatio(own, aspectRatioControlsOf(shotModeControls(rowModel) ?? []));
        const baseCandidate: PlanCandidate = {
          ...identity, ...(beforeMode ? { mode: beforeMode } : {}), modeId: settled ? before?.id : row.modeId, ...(rowVariantId ? { variantId: rowVariantId } : {}),
          candidateId: entry.shotId, revision: 1, prompt: row.prompt, parameters, references: placed ?? [],
        };
        delete named.modeId;
        const userPatch = { ...named, ...(revisedModeId === undefined ? {} : { modeId: revisedModeId }), references: placed } as Partial<PlanCandidate>;
        const { normalizedPatch, storyboard, ...receipt } = resolvePlanPatch({
          ...catalog, baseCandidate, documentRow: true, role: row.kind,
          storyboard: authored, userPatch,
          ...(settled ? { enforceExplicitModeInputs: Boolean(settled.modeId), extraReferenceDemands: settled.inputs } : {}),
        });
        if (storyboard) patch.storyboard = storyboard;
        const cleared = withoutUsedAspect(receipt.clearedParameters ?? [], settled?.pendingPicture, userPatch.parameters ?? {});
        receipts.push({ shotId: entry.shotId, ...receipt, clearedParameters: [...cleared],
          ...(settled?.adjustment ? { adjustments: [...receipt.adjustments ?? [], settled.adjustment] } : {}) });
        if (normalizedPatch.parameters) {
          const model = { ...settled?.row, modelKey: identity.modelId, modelVendor: identity.providerId, modeId: normalizedPatch.modeId, variantId: normalizedPatch.variantId };
          // 文稿里记画幅的原话：这次点了名、这个模型也有画幅可选，就记点名的那个；没点名就一个字不动，
          // 落到新模型的哪一档是发出去那一刻的事。
          const { aspect_ratio: said } = foldRatioIntoSlot(userPatch.parameters ?? {}, model);
          const { aspect_ratio: landed, ...rest } = foldRatioIntoSlot(normalizedPatch.parameters, model);
          const aspect = said === null ? undefined : (landed === undefined && !(settled?.pendingPicture && parseAspectRatioValue(said)) ? undefined : said) ?? own.aspect_ratio;
          const changes = parameterChanges(own, { ...rest, ...(aspect === undefined ? {} : { aspect_ratio: aspect }) });
          if (changes.length) patch.parameters = Object.fromEntries(changes.map(change => [change.key, change.after ?? null]));
          else delete patch.parameters;
        }
        if (patch.modelId) Object.assign(patch, { providerId: identity.providerId, modelId: identity.modelId });
        // 方式同一条规矩：点过名、又用得上的写回正名；用不上的、没点的都不写，行上原来那个这次不作数就清成自动。
        if (settled) {
          const kept = sameModel ? row.modeId : undefined;
          delete patch.modeId;
          if (settled.modeId !== kept) patch.modeId = settled.modeId ?? null;
        }
        // 点了档位（写在 variantId 里，或写进了模型名里）就写回认出来的正名；没点的不替他写死默认那一档。
        if (patch.variantId !== undefined || receipt.modelNameResolved?.variantId) patch.variantId = normalizedPatch.variantId;
      }
      // 引用只从已核准的槽位进分镜行。没给就不改，显式空数组则传空槽位清除。
      const references: Record<string, Array<{ url: string }>> | undefined = placed ? {} : undefined;
      for (const reference of placed ?? []) {
        const url = resolveUrl?.(projectId, reference);
        if (!url) throw new Error('storyboard_reference_preview_unavailable');
        (references![storyboardReferenceSlot(reference)] ??= []).push({ url });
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
      ...target, ...(single ?? { patches: prepared }), ...(validateOnly ? { validateOnly } : current.turnId ? { turnId: current.turnId } : {}),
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
      refuseArgument(`${STORYBOARD_NOT_SAVED} ${applyErrors.length} storyboard shots could not be revised: ${applyErrors.join('; ')}`);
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
