// 能力核 · 文稿方案的落地、呈现、批量改镜与「一次请求一份方案」（2026-10-05 / 2026-11-28）。
//
// 文稿来源的分镜方案只有一个家：渲染层项目记录里的 `storyboardDesign`（和用户手建的那种同一份）。
// 主进程是**唯一铸方案 id 的地方**（方案 id = 草稿 id），所有文稿方案的落盘、补镜、呈现与批量改镜都在本模块收口。
import { z } from 'zod';
import { BoundedCache } from '../shared/boundedCache';
import { generationResolveInputSchema } from '../shared/agentCapabilities/generation';
import type { GenerationInvocationContext } from '../shared/agentCapabilities/generationInvocationContext';
import { generationTaskReference } from '../shared/agentCapabilities/taskReference';
import { GENERATE_USER_DECISION_KEY, generateUserDecisionOfRunOutcome, type StoryboardPresentResult } from '../shared/agentLane/generateUserDecision';
import type { GenerationProblemInput } from '../shared/generationProblem';
import { generationShotEnvelopeOf, type GenerationShotEnvelope } from '../shared/generationShotEnvelope';
import { taskKindForModeId } from '../shared/generationShotKind';
import { resolveArchetypeVariant, resolveModelArchetype } from '../shared/modelArchetypes';
import { visualAnchorKindOfPlan } from '../shared/visualAnchorKind';
import { PLAN_ISSUE_CODES, type ResolveBlocker } from '../shared/videoCapabilities/planResolver';
import type { PlanAnchor, PlanShot, StoryboardPlan } from '../shared/storyboard/storyboardPlan';
import { storyboardDraftPlanSchema } from '../shared/storyboard/storyboardPlanSchema';
import { appendStoryboardSubjects, stableShotId, type AppendedStoryboardSubject } from '../shared/storyboard/storyboardSubjectIdentity';
import { storyboardReferenceSlot, storyboardSubjectFromCandidate } from '../shared/storyboard/storyboardSubjectAdapter';
import { GenerationOperationNotFoundError } from '../productionRun/productionRunErrors';
import type { PlanCandidate } from './executionContract';
import { readEditEffects, SAVED_STORYBOARD_ROWS, type DocumentRowReceipt } from '../shared/agentLane/draftCanvasLanding';
import { storyboardAuthorFieldsSchema } from '../shared/agentCapabilities/generationPlanSchemas';
import type { SavedStoryboardRows, StoryboardPatchRead } from '../shared/storyboard/storyboardSubjectAdapter';
import type { GenerationPlanningCoreDependencies } from './generationPlanningDependencies';
import { documentShotModel } from './semanticGenerationCandidate';
import { resolvePlanPatch } from './generationPlanPatch';
import { rejectInvalidShots, settingReceipt, type DraftIssue, type DraftStage, type DraftSettingReceipt } from './generationAuthoredSettings';
import { parameterChanges } from '../shared/generationParameterPatch';
import { aspectRatioControlsOf, placeAspectRatio } from '../shared/aspectRatioValue';
import { foldRatioIntoSlot, resolveShotParams, shotModeControls } from '../shared/storyboard/storyboardShotScope';
import type { GenerationOperationDraftShot } from './mcpGenerationMultiShot';
import { refuseArgument, refuseGeneration } from './transportFailure';

type DocumentAuthoringOperation = Readonly<{
  projectId: string;
  operationId: string;
  sourceDocumentId?: string;
  shots?: ReadonlyArray<GenerationShotEnvelope>;
  [key: string]: unknown;
}>;

type RequestRenderer = (op: string, payload: unknown, timeoutMs: number) => Promise<unknown>;
type SourceDocument = Readonly<{ documentId: string; revision: number; contentHash: string }>;
type ResolveUrl = (projectId: string, reference: PlanCandidate['references'][number]) => string;

/** Author bodies are small; a renderer that cannot answer inside this window is not going to. */
const STORYBOARD_RENDERER_TIMEOUT_MS = 15_000;

/** 记多少个请求就够：一条用户消息就是一个请求，桌面上同时开着的远少于这个数。 */
const REMEMBERED_REQUESTS = 64;

/**
 * Creation adapter only: execution remains owned by the original renderer runner.
 * 方案名取**模型自己写的标题**（第一个非锚镜头的 `title`）；模型一个标题都没给时才退回提示词首行。
 */
function storyboardPlanFromDraftSubjects(
  subjects: readonly GenerationOperationDraftShot[],
  projectId: string,
  resolveUrl?: ResolveUrl,
): StoryboardPlan {
  const named = subjects.find((subject) => subject.role !== 'anchor' && subject.title?.trim())
    ?? subjects.find((subject) => subject.title?.trim());
  const empty: StoryboardPlan = {
    title: (named?.title?.trim() || subjects[0].candidate.prompt.split('\n')[0]).slice(0, 500),
    anchors: [],
    shots: [],
  };
  return appendStoryboardSubjects(empty, storyboardSubjectsFromDrafts(subjects, projectId, resolveUrl), { assignIds: false }).plan;
}

/** 已准入的草稿主体 → 编辑器契约的主体（参考图换成可预览的地址）。首建与补镜头共用这一处。 */
function storyboardSubjectsFromDrafts(
  subjects: readonly GenerationOperationDraftShot[],
  projectId: string,
  resolveUrl?: ResolveUrl,
): Array<PlanAnchor | PlanShot> {
  return subjects.map((subject) => {
    const urls = Object.fromEntries(
      subject.candidate.references.map((reference) => [reference.assetId, resolveUrl?.(projectId, reference) ?? '']),
    );
    return storyboardSubjectFromCandidate(subject, subject.storyboard, urls);
  });
}

// Keep the renderer’s committed rows out of external MCP JSON and out of the stored Run.
function documentReceipt(reply: unknown, ids: readonly string[]): DocumentRowReceipt {
  const response = reply as { savedRows?: SavedStoryboardRows; editEffects?: unknown } | null;
  const allowed = new Set(ids);
  const rows = response?.savedRows;
  const effects = readEditEffects(response?.editEffects, allowed);
  return { [SAVED_STORYBOARD_ROWS]: Array.isArray(rows) ? rows.filter(row => allowed.has(row.shotId)) : [],
    ...(effects.length ? { editEffects: effects } : {}) };
}

export type StoryboardSavedFact = DocumentRowReceipt & Readonly<{
  designId: string;
  title: string;
  opened: boolean;
  openFrom: string;
  shots: ReadonlyArray<Readonly<{ row: number; shotId: string }>>;
  anchors: readonly string[];
  addShots: string;
}>;

function storyboardSavedFact(designId: string, plan: StoryboardPlan, opened: boolean): StoryboardSavedFact {
  return {
    designId,
    title: plan.title,
    opened,
    openFrom: opened
      ? 'The user asked for this plan with the storyboard button, so it is already open for them.'
      : 'Creation page, left column: the plan row under its source document. It is NOT opened for the user — tell them it is written and where to open it.',
    shots: plan.shots.map((shot) => ({ row: shot.index, shotId: stableShotId(shot) })),
    anchors: plan.anchors.map((anchor) => anchor.id),
    addShots: addShotsGuidance(designId),
  };
}

export function addShotsGuidance(designId: string): string {
  return `Append with add_shots or add_anchors, operationId ${designId}. Omitting operationId in this request appends too. Only use operationId "new" for a separate plan.`;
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

export type StoryboardExtendedFact = DocumentRowReceipt & Readonly<{
  designId: string;
  added: readonly AppendedStoryboardSubject[];
  addShots: string;
}>;

const storyboardSnapshotSchema = z.object({
  designId: z.string().min(1),
  plan: storyboardDraftPlanSchema,
  durationSeconds: z.number().finite().nonnegative(),
});

/** The Run identifies the draft. Only the document owns its current rows, order and clip lengths.
 * Project author fields for display without copying renderer reference URLs into an execution candidate. */
function projectDocumentPlan<TOp extends DocumentAuthoringOperation>(reply: unknown, designId: string, current: TOp | null) {
  const snapshot = storyboardSnapshotSchema.safeParse(reply);
  if (!snapshot.success || snapshot.data.designId !== designId) throw new Error('storyboard_design_read_rejected');
  const { plan, durationSeconds } = snapshot.data;
  const candidate = (subject: PlanAnchor | PlanShot) => {
    const { modelKey: modelId, modelVendor: providerId, modeId } = subject;
    const variant = { modelId, variantId: undefined };
    const archetype = resolveModelArchetype({ modelKey: modelId, vendorKey: providerId }, { variant });
    const variantId = archetype ? resolveArchetypeVariant(archetype, variant)?.id : undefined;
    return {
      modelId, providerId, modeId, variantId,
      mode: modeId ? taskKindForModeId(modeId, { modelId, vendor: providerId, variantId }) : undefined,
      prompt: 'description' in subject ? subject.description : subject.prompt,
      parameters: 'description' in subject ? subject.params ?? {} : {
        ...resolveShotParams(plan, subject),
        ...(subject.shotKind !== 'image' && subject.durationSec > 0 ? { duration: subject.durationSec } : {}),
      },
    };
  };
  const priorById = new Map((current?.shots ?? []).map(shot => [shot.shotId, shot] as const));
  const envelopeOf = (subject: PlanAnchor | PlanShot): GenerationShotEnvelope => {
    if ('description' in subject) {
      const prior = priorById.get(subject.id);
      return {
        shotId: subject.id,
        role: 'anchor',
        included: prior?.included,
        title: subject.name || prior?.title,
        anchorKind: visualAnchorKindOfPlan(subject) ?? undefined,
      };
    }
    const shotId = stableShotId(subject);
    const prior = priorById.get(shotId);
    return {
      shotId,
      role: 'shot',
      included: prior?.included,
      title: prior?.title,
      anchorIds: subject.anchorIds,
    };
  };
  const shots = [...plan.anchors, ...plan.shots].map(subject => ({
    ...generationShotEnvelopeOf(envelopeOf(subject)),
    candidate: candidate(subject),
  }));
  return {
    ...(current ? { operation: { ...current, shots, candidate: shots[0]?.candidate } } : { operationId: designId, shots }),
    ...(durationSeconds > 0 ? { durationSeconds } : {}),
  };
}

async function extendStoryboardDesign<TOp extends DocumentAuthoringOperation>(
  request: RequestRenderer,
  input: { projectId: string; documentId: string; designId: string; subjects: ReadonlyArray<PlanAnchor | PlanShot> },
  current: TOp,
) {
  const reply = await request('storyboard.extend-design', input, STORYBOARD_RENDERER_TIMEOUT_MS) as
    { status?: unknown; designId?: unknown; added?: unknown } | null;
  refuseIfStoryboardRejected(reply);
  if (!reply || reply.status !== 'saved' || reply.designId !== input.designId || !Array.isArray(reply.added) || reply.added.length !== input.subjects.length) {
    throw new Error('storyboard_design_save_rejected');
  }
  const added = reply.added as AppendedStoryboardSubject[];
  const storyboardExtended: StoryboardExtendedFact = {
    designId: input.designId, added, addShots: addShotsGuidance(input.designId),
    ...documentReceipt(reply, added.map(row => row.id)),
  };
  return { ...projectDocumentPlan(reply, input.designId, current), storyboardExtended };
}

async function upsertStoryboardDesign(
  request: RequestRenderer,
  input: { projectId: string; documentId: string; designId: string; plan: StoryboardPlan; initiator: 'user' | 'agent' },
): Promise<DocumentRowReceipt> {
  const reply = await request('storyboard.upsert-design', input, STORYBOARD_RENDERER_TIMEOUT_MS) as
    { status?: unknown; designId?: unknown } | null;
  refuseIfStoryboardRejected(reply);
  if (!reply || reply.status !== 'saved' || reply.designId !== input.designId) throw new Error('storyboard_design_save_rejected');
  return documentReceipt(reply, [...input.plan.anchors.map(row => row.id), ...input.plan.shots.map(stableShotId)]);
}

// 未填时长的分镜以 0 秒参与解析，合并建议也可能合计为 0 秒。
const { id: identifier, durationSec: seconds } = generationResolveInputSchema.shape.shots.element.shape;
const positiveSeconds = seconds.positive();
const proposalFacts = { modelLabel: identifier, modeLabel: z.string(), durationMax: positiveSeconds };
const blockerSchema: z.ZodType<ResolveBlocker> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('split'), proposal: z.object({
    ...proposalFacts, shotId: identifier, durationSec: positiveSeconds, suggestFirstLast: z.boolean(),
    pieces: z.array(z.object({ durationSec: positiveSeconds })).min(2),
  }) }),
  z.object({ kind: z.literal('merge'), proposal: z.object({
    ...proposalFacts, id: identifier, modelKey: identifier, modeId: identifier, advisory: z.literal(false),
    durationMin: positiveSeconds, durationSec: seconds, totalSec: seconds, shotIds: z.array(identifier).min(2), shotDurations: z.array(seconds),
  }).refine(p => p.shotIds.length === p.shotDurations.length && p.durationMin <= p.durationMax) }),
  z.object({ kind: z.literal('issue'), issue: z.object({
    code: z.enum(PLAN_ISSUE_CODES), shotId: identifier.optional(), params: z.record(z.union([z.string(), z.number()])),
  }).refine(({ code, params }) => {
    if (params.modelLabel !== undefined && !identifier.safeParse(params.modelLabel).success) return false;
    if (code === 'param.unknown' || code === 'param.clamped' || code === 'param.value') return identifier.safeParse(params.key).success;
    if (code === 'mode.fallback') return identifier.safeParse(params.requested).success;
    if (code === 'mode.missing') return identifier.safeParse(params.modelLabel).success;
    if (code === 'duration.underflow' || code === 'duration.overflow') {
      return seconds.safeParse(params.wanted).success && positiveSeconds.safeParse(code === 'duration.underflow' ? params.min : params.max).success;
    }
    return true;
  }) }),
]);

function resolveBlockerOf(raw: unknown): ResolveBlocker | null {
  const result = blockerSchema.safeParse(raw);
  return result.success ? result.data : null;
}

function storyboardBlockerToProblemInput(blocker: ResolveBlocker): GenerationProblemInput {
  if (blocker.kind === 'split') {
    const { shotId, modelLabel, durationSec, durationMax, pieces } = blocker.proposal;
    return { code: 'duration_not_in_mode', field: `shots.${shotId}.durationSec`, max: durationMax, model: modelLabel, value: durationSec,
      storyboardAction: { kind: 'split', shotId, pieces: pieces.map(p => p.durationSec) } };
  }
  if (blocker.kind === 'merge') {
    const { shotIds, shotDurations, modelLabel, durationSec, durationMin, durationMax } = blocker.proposal;
    return { code: 'duration_not_in_mode', field: `shots.${shotIds[0] ?? 'shot'}.durationSec`, min: durationMin, max: durationMax,
      model: modelLabel, value: shotDurations[0], storyboardAction: { kind: 'merge', shotIds, shotDurations, mergedDurationSec: durationSec } };
  }
  const { code, params, shotId } = blocker.issue;
  const path = shotId ? `shots.${shotId}` : 'shots';
  const model = typeof params.modelLabel === 'string' ? params.modelLabel : undefined;
  const duration = { code: 'duration_not_in_mode', field: `${path}.durationSec`, model } as const;
  switch (code) {
    case 'duration.underflow':
      return { ...duration, value: Number(params.wanted), min: Number(params.min),
        ...(Number.isFinite(params.max) ? { max: Number(params.max) } : {}), storyboardAction: { kind: 'underflow', shotId } };
    case 'duration.overflow':
      return { ...duration, value: params.wanted, max: Number(params.max) };
    case 'duration.unsupported':
      return duration;
    case 'no.candidates':
      return { code: 'no_default_model', field: `${path}.modelKey`, media: 'video' };
    case 'mode.missing':
    case 'mode.fallback':
      return { code: 'mode_not_in_model', field: `${path}.modeId`, model, value: params.requested };
    case 'param.unknown':
    case 'param.clamped':
    case 'param.value':
    case 'duration.clamped': {
      const field = code === 'duration.clamped' ? duration.field : `${path}.params.${params.key}`;
      const limit = params.allowed ?? params.clamped;
      return { code: 'parameter_not_allowed', field,
        detail: `The storyboard plan cannot use ${field} (${code}). ${limit !== undefined ? `Use ${limit}` : 'Remove this parameter'}, then call generate again.` };
    }
  }
}

export async function presentStoryboardAuthoring(
  sourceDocumentId: string,
  projectId: string,
  designId: string,
  requested: unknown,
  request?: (op: string, payload: unknown) => Promise<unknown>,
) {
  if (!request) throw new Error('storyboard_renderer_required');
  const reply = await request('storyboard.present', {
    projectId,
    designId,
    sourceDocumentId,
    ...(requested === undefined ? {} : { shotIds: requested }),
  });
  const receipt = reply as StoryboardPresentResult | null;
  if (!receipt || receipt.designId !== designId || !Array.isArray(receipt.shotIds) || !receipt.shotIds.every(id => typeof id === 'string')) {
    throw new Error('storyboard_presentation_receipt_mismatch');
  }
  if (receipt.status === 'blocked') {
    const blocker = resolveBlockerOf(receipt.blocker);
    if (!blocker) throw new Error('storyboard_presentation_receipt_mismatch');
    refuseGeneration(storyboardBlockerToProblemInput(blocker));
  }
  if (receipt.status !== 'presented') throw new Error('storyboard_presentation_receipt_mismatch');
  const shots = receipt.shotIds;
  const decision = generateUserDecisionOfRunOutcome(receipt.decision);
  const operations = Array.isArray(receipt.operations)
    ? receipt.operations.filter(value => typeof value === 'string')
    : [];
  // 渲染层按发送那一步的判定点了名；原样交给 Agent。
  const unavailable = receipt.unavailableShots?.length ? { unavailableShots: receipt.unavailableShots } : {};
  if (!decision) {
    return {
      ...unavailable,
      taskRef: generationTaskReference(designId),
      status: receipt.decision === 'nothing-to-run' ? 'nothing_to_generate' : 'presented',
      shots,
      nextAction: 'inspect_canvas',
    };
  }
  return {
    taskRef: generationTaskReference(designId),
    status: 'presented',
    shots,
    nextAction: 'inspect_canvas',
    ...unavailable,
    ...(operations.length ? { operations } : {}),
    [GENERATE_USER_DECISION_KEY]: decision,
  };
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
  const checkSettings = stage || entries.some(({ patch }) => patch.parameters || patch.modelId || patch.providerId || patch.modeId || patch.taskKind || patch.storyboard);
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

export function createDocumentPlanAuthoring(deps: { requestRenderer?: RequestRenderer; resolveStoryboardReferenceUrl?: ResolveUrl }) {
  const planOfRequest = new BoundedCache<string, string>({ maxEntries: REMEMBERED_REQUESTS, order: 'write' });
  const requestKey = (projectId: string, source: SourceDocument | undefined,
    target: GenerationInvocationContext['storyboardTarget'], turnId?: string): string | undefined => {
    const request = source ? target?.requestId : turnId;
    return request ? JSON.stringify([projectId, source?.documentId ?? null, request]) : undefined;
  };

  const renderer = (): RequestRenderer => {
    if (!deps.requestRenderer) throw new Error('storyboard_renderer_required');
    return deps.requestRenderer;
  };

  return {
    async resolveDesignDocument(projectId: string, designId: string, target: GenerationInvocationContext['storyboardTarget']): Promise<string | undefined> {
      if (!target || target.projectId !== projectId || (target.designId && target.designId !== designId)
        || !target.plans.some(plan => plan.id === designId)) return undefined;
      const documentId = target.sourceDocumentId;
      const exists = await renderer()('storyboard.has-design', { projectId, documentId, designId }, STORYBOARD_RENDERER_TIMEOUT_MS);
      return exists === true ? documentId : undefined;
    },

    planToExtend(
      projectId: string,
      source: SourceDocument | undefined,
      target: GenerationInvocationContext['storyboardTarget'],
      newPlan: boolean,
      turnId?: string,
    ): string | undefined {
      if (newPlan) return undefined;
      const key = requestKey(projectId, source, target, turnId);
      return key ? planOfRequest.get(key) : undefined;
    },

    async saveDocumentPlan(
      projectId: string,
      source: SourceDocument | undefined,
      designId: string,
      shots: readonly GenerationOperationDraftShot[],
      target: GenerationInvocationContext['storyboardTarget'],
      turnId?: string,
    ): Promise<StoryboardSavedFact | undefined> {
      const key = requestKey(projectId, source, target, turnId);
      if (!source) {
        if (key) planOfRequest.set(key, designId);
        return undefined;
      }
      const request = renderer();
      const plan = storyboardPlanFromDraftSubjects(shots, projectId, deps.resolveStoryboardReferenceUrl);
      const initiator = target?.openResult ? 'user' : 'agent';
      const receipt = await upsertStoryboardDesign(request, { projectId, documentId: source.documentId, designId, plan, initiator });
      if (key) planOfRequest.set(key, designId);
      return { ...storyboardSavedFact(designId, plan, initiator === 'user'), ...receipt };
    },

    extendDocumentPlan<TOp extends DocumentAuthoringOperation>(current: TOp, shots: readonly GenerationOperationDraftShot[]) {
      const { projectId, sourceDocumentId: documentId, operationId: designId } = current;
      if (!documentId) throw new Error('storyboard_document_required');
      return extendStoryboardDesign(renderer(), {
        projectId,
        documentId,
        designId,
        subjects: storyboardSubjectsFromDrafts(shots, projectId, deps.resolveStoryboardReferenceUrl),
      }, current);
    },

    async previewDocumentPlan<TOp extends DocumentAuthoringOperation>(projectId: string, documentId: string, designId: string, current: TOp | null) {
      const reply = await renderer()('storyboard.read-design', { projectId, documentId, designId }, STORYBOARD_RENDERER_TIMEOUT_MS);
      return projectDocumentPlan(reply, designId, current);
    },
  };
}

/** Read a durable operation without hiding storage I/O failures behind absence. */
export async function readOperationAllowMissing<T>(
  read: (projectId: string, operationId: string) => T | Promise<T>,
  projectId: string,
  operationId: string,
): Promise<NonNullable<T> | null> {
  try {
    const value = await read(projectId, operationId);
    return value ?? null;
  } catch (error) {
    // The durable Run store signals verified absence with a typed error. A failed disk read is not absence.
    if (!(error instanceof GenerationOperationNotFoundError)) throw error;
    return null;
  }
}

export async function dispatchDocumentAuthoringCapability<TOp extends DocumentAuthoringOperation>(args: {
  capability: string;
  operationId: string;
  current: TOp | null;
  resolveDocumentId: () => Promise<string | undefined>;
  preview: (sourceDocumentId: string) => Promise<Record<string, unknown>>;
  present: (sourceDocumentId: string) => Promise<unknown>;
  patch: (sourceDocumentId: string) => Promise<DraftSettingReceipt>;
}): Promise<unknown | undefined> {
  const { capability, operationId, current } = args;
  if (capability !== 'plan' && capability !== 'preview' && capability !== 'present') return undefined;
  const sourceDocumentId = current ? current.sourceDocumentId : await args.resolveDocumentId();
  if (!sourceDocumentId) return undefined;
  if (capability === 'present') return args.present(sourceDocumentId);
  const taskRef = generationTaskReference(operationId);
  if (capability === 'preview') return { ...await args.preview(sourceDocumentId), taskRef, nextAction: 'present' };
  const receipt = await args.patch(sourceDocumentId);
  return { ...receipt, ...(current ? { operation: current } : { operationId }), taskRef, nextAction: 'preview' };
}

export function startSealedGenerationOperation(args: {
  current: { state: string; shots?: readonly unknown[]; contract?: unknown; authorization?: { status?: string } };
  operationId: string;
  start?: () => unknown;
}): unknown {
  const { current, operationId, start } = args;
  // 单镜只发一次：已提交就是观察。多镜每点一次批一份（2026-09-30 逐镜）：已在跑的计划又批了一镜，要再推一下调度器——
  // 它只派有任务、批过的镜，同一镜不会派两次，所以重放也只是观察。
  if (current.state === 'submitted' && !current.shots?.length) return { operation: current, taskRef: generationTaskReference(operationId), operationId, nextAction: 'observe' };
  if ((current.state !== 'sealed' && current.state !== 'submitted') || !current.contract || current.authorization?.status !== 'approved') refuseArgument('Confirm the generation plan before starting: the user has not approved this draft yet.');
  return start?.() ?? { operationId, state: current.state, nextAction: 'provider_not_configured' };
}
