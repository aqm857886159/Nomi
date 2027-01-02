// 能力核 · 文稿方案的落地、呈现、批量改镜与「一次请求一份方案」（2026-10-05 / 2026-11-28）。
//
// 文稿来源的分镜方案只有一个家：渲染层项目记录里的 `storyboardDesign`（和用户手建的那种同一份）。
// 主进程是**唯一铸方案 id 的地方**（方案 id = 草稿 id），所有文稿方案的落盘、补镜、呈现与批量改镜都在本模块收口。
import type { Basis, EditReader } from '../shared/agentCapabilities/seenWrite';
import type { ShotAddress, ShotArrangement } from '../shared/agentCapabilities/generationPlanSchemas';
import { z } from 'zod';
import { BoundedCache } from '../shared/boundedCache';
import { generationResolveInputSchema } from '../shared/agentCapabilities/generation';
import { storyboardAskOf, type GenerationInvocationContext, type StoryboardAsk } from '../shared/agentCapabilities/generationInvocationContext';
import type { AddressedPresentation } from './generationPresentationAddress';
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
import { resolveShotModeFromInputs } from '../shared/storyboard/shotFrameResolver';
import { appendStoryboardSubjects, stableShotId, type AppendedStoryboardSubject } from '../shared/storyboard/storyboardSubjectIdentity';
import { storyboardSubjectFromCandidate } from '../shared/storyboard/storyboardSubjectAdapter';
import { GenerationOperationNotFoundError } from '../productionRun/productionRunErrors';
import type { DocumentRowReceipt } from '../shared/agentLane/draftCanvasLanding';
import type { DraftSettingReceipt } from './generationAuthoredSettings';
import { landedSeconds, resolveShotParams, shotModeControls } from '../shared/storyboard/storyboardShotScope';
import { projectPromptForDisplay } from '../shared/storyboard/promptMentions';
import { catalogRowFor } from './modelAdmissionSchema';
import { documentReceipt, refuseIfStoryboardRejected, STORYBOARD_RENDERER_TIMEOUT_MS, type RequestRenderer, type ResolveUrl } from './generationDocumentPlanPatch';
import type { GenerationOperationDraftShot } from './mcpGenerationMultiShot';
import { refuseArgument, refuseGeneration } from './transportFailure';

export { patchStoryboardAuthoring } from './generationDocumentPlanPatch';

type DocumentAuthoringOperation = Readonly<{
  projectId: string;
  operationId: string;
  sourceDocumentId?: string;
  shots?: ReadonlyArray<GenerationShotEnvelope>;
  [key: string]: unknown;
}>;

type SourceDocument = Readonly<{ documentId: string; revision: number; contentHash: string }>;

/** 记多少个请求就够：一条用户消息就是一个请求，桌面上同时开着的远少于这个数。 */
const REMEMBERED_REQUESTS = 64;

/**
 * Creation adapter only: execution remains owned by the original renderer runner.
 * 方案名取**模型自己写的标题**（第一个镜头的 `title`）；一个标题都没给时才退回提示词首行。
 * 只有参考卡时先不起名（用没起名的方案那个默认名）：卡名是一件东西的名字，不是这条片子的。
 */
type SyncResolveUrl = (projectId: string, reference: import('./executionContract').PlanCandidate['references'][number]) => string;

async function preloadStoryboardReferenceUrls(
  subjects: readonly GenerationOperationDraftShot[],
  projectId: string,
  resolveUrl?: ResolveUrl,
): Promise<SyncResolveUrl | undefined> {
  if (!resolveUrl) return undefined;
  const resolved = new Map<string, string>();
  const keyOf = (ref: import('./executionContract').PlanCandidate['references'][number]) => `${ref.assetId}\u0000${ref.contentHash}\u0000${ref.version}`;
  const refs = subjects.flatMap((subject) => subject.candidate.references ?? []);
  await Promise.all(refs.map(async (ref) => {
    const key = keyOf(ref);
    if (resolved.has(key)) return;
    resolved.set(key, await resolveUrl(projectId, ref));
  }));
  return (_pid, ref) => resolved.get(keyOf(ref))!;
}

function storyboardPlanFromDraftSubjects(
  subjects: readonly GenerationOperationDraftShot[],
  projectId: string,
  resolveUrl?: SyncResolveUrl,
): StoryboardPlan {
  const shots = subjects.filter((subject) => subject.role !== 'anchor');
  const named = shots.find((subject) => subject.title?.trim());
  const empty: StoryboardPlan = {
    title: (named?.title?.trim() || projectPromptForDisplay(shots[0]?.candidate.prompt ?? '', []).split('\n')[0] || '').slice(0, 500),
    anchors: [],
    shots: [],
  };
  return appendStoryboardSubjects(empty, storyboardSubjectsFromDrafts(subjects, projectId, resolveUrl), { assignIds: false }).plan;
}

/** 已准入的草稿主体 → 编辑器契约的主体（参考图换成可预览的地址）。首建与补镜头共用这一处。 */
function storyboardSubjectsFromDrafts(
  subjects: readonly GenerationOperationDraftShot[],
  projectId: string,
  resolveUrl?: SyncResolveUrl,
): Array<PlanAnchor | PlanShot> {
  return subjects.map((subject) => {
    const urls = Object.fromEntries(
      subject.candidate.references.map((reference) => [reference.assetId, resolveUrl?.(projectId, reference) ?? '']),
    );
    return storyboardSubjectFromCandidate(subject, subject.storyboard, urls);
  });
}

export type StoryboardSavedFact = DocumentRowReceipt & Readonly<{
  designId: string;
  shots: ReadonlyArray<Readonly<{ row: number; shotId: string }>>;
  anchors: readonly string[];
  addShots: string;
}>;

function storyboardSavedFact(designId: string, plan: StoryboardPlan): StoryboardSavedFact {
  return {
    designId,
    shots: plan.shots.map((shot) => ({ row: shot.index, shotId: stableShotId(shot) })),
    anchors: plan.anchors.map((anchor) => anchor.id),
    addShots: addShotsGuidance(designId),
  };
}

export function addShotsGuidance(designId: string): string {
  return `Append with add_shots or add_anchors, operationId ${designId}. Omitting operationId in this request appends too. Only use operationId "new" for a separate plan.`;
}

export type StoryboardExtendedFact = DocumentRowReceipt & Readonly<{
  designId: string;
  added: readonly AppendedStoryboardSubject[];
  addShots: string;
}>;

const storyboardSnapshotSchema = z.object({
  designId: z.string().min(1),
  plan: storyboardDraftPlanSchema,
  durationSeconds: z.number().nonnegative(),
});

/** The Run identifies the draft. Only the document owns its current rows, order and clip lengths.
 * Project author fields for display without copying renderer reference URLs into an execution candidate. */
function projectDocumentPlan<TOp extends DocumentAuthoringOperation>(reply: unknown, designId: string, current: TOp | null) {
  const snapshot = storyboardSnapshotSchema.safeParse(reply);
  if (!snapshot.success || snapshot.data.designId !== designId) throw new Error('storyboard_design_read_rejected');
  const { plan, durationSeconds } = snapshot.data;
  const candidate = (subject: PlanAnchor | PlanShot) => {
    const { modelKey: modelId, modelVendor: providerId, modeId } = subject;
    const variant = { modelId, variantId: subject.variantId };
    const row = providerId && modelId ? catalogRowFor(providerId, modelId) : undefined;
    const archetype = resolveModelArchetype({ modelKey: modelId, modelAlias: row?.modelAlias ?? null, vendorKey: providerId, meta: row?.meta }, { variant });
    const variantId = archetype ? resolveArchetypeVariant(archetype, variant)?.id : undefined;
    // 行里没记方式 = 自动：任务种类照这一次会用的那个方式说，`modeId` 仍然空着。
    const effective = modeId ?? ('description' in subject ? undefined : resolveShotModeFromInputs(archetype, subject).mode?.id);
    return {
      modelId, providerId, modeId, variantId,
      mode: effective ? taskKindForModeId(effective, { modelId, vendor: providerId, variantId }) : undefined,
      prompt: 'description' in subject ? subject.description : subject.prompt,
      parameters: 'description' in subject ? subject.params ?? {} : {
        ...resolveShotParams(plan, subject),
        ...(subject.shotKind !== 'image' && subject.durationSec > 0
          ? { duration: landedSeconds(shotModeControls({ ...subject, meta: row?.meta }), subject.durationSec) } : {}),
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
      learnedFrom: subject.learnedFrom,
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

function shotNotFoundRefusal(shotId: string, reply: { shots?: unknown; anchorHoldsShotNumber?: unknown }): never {
  const shots = Array.isArray(reply.shots) ? reply.shots as Array<{ id?: unknown; row?: unknown }> : [];
  const listed = shots.map((shot) => `row ${String(shot.row)} = ${String(shot.id)}`).join(', ');
  const why = reply.anchorHoldsShotNumber === true
    ? `In this older plan ${shotId} is a reference card, not a numbered shot, so nothing was changed.`
    : `This plan has no shot or reference card ${shotId}.`;
  return refuseArgument(`${why} Its shots are: ${listed || 'none yet'}. Use the exact shotId from the plan.`);
}

async function extendStoryboardDesign<TOp extends DocumentAuthoringOperation>(
  request: RequestRenderer,
  input: { projectId: string; documentId: string; designId: string; subjects: ReadonlyArray<PlanAnchor | PlanShot>; beforeShotId?: string; seen?: Basis },
  current: TOp,
) {
  const reply = await request('storyboard.extend-design', input, STORYBOARD_RENDERER_TIMEOUT_MS) as
    { status?: unknown; designId?: unknown; added?: unknown; shotId?: unknown; shots?: unknown; anchorHoldsShotNumber?: unknown } | null;
  if (reply?.status === 'shot-not-found') shotNotFoundRefusal(String(reply.shotId ?? input.beforeShotId ?? ''), reply);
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

async function arrangeStoryboardDesign<TOp extends DocumentAuthoringOperation>(
  request: RequestRenderer,
  input: { projectId: string; documentId: string; designId: string; arrange: ShotArrangement['arrange']; seen?: Basis },
  current: TOp | null,
) {
  const reply = await request('storyboard.arrange-design', input, STORYBOARD_RENDERER_TIMEOUT_MS) as
    { status?: unknown; designId?: unknown; plan?: StoryboardPlan; shotId?: unknown; shots?: unknown; anchorHoldsShotNumber?: unknown } | null;
  if (reply?.status === 'shot-not-found') shotNotFoundRefusal(String(reply.shotId ?? ''), reply);
  refuseIfStoryboardRejected(reply);
  if (!reply || reply.status !== 'saved' || reply.designId !== input.designId) throw new Error('storyboard_design_save_rejected');
  const projected = projectDocumentPlan(reply, input.designId, current);
  const snapshot = storyboardSnapshotSchema.parse(reply);
  const ids = [...snapshot.plan.anchors.map(a => a.id), ...snapshot.plan.shots.map(stableShotId)];
  const storyboardSaved: StoryboardSavedFact = {
    ...storyboardSavedFact(input.designId, snapshot.plan),
    ...documentReceipt(reply, ids),
  };
  return { ...projected, operationId: input.designId, storyboardSaved };
}

async function upsertStoryboardDesign(
  request: RequestRenderer,
  input: { projectId: string; documentId: string; designId: string; plan: StoryboardPlan; ask?: StoryboardAsk; seen?: Basis },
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
    code: z.enum(PLAN_ISSUE_CODES), shotId: identifier.optional(), params: z.record(z.string(), z.union([z.string(), z.number()])),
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
  { presentationTargets, excludedShotIds, names, shotIds, anotherTake }: Partial<AddressedPresentation> & { anotherTake?: unknown } = {},
) {
  if (!request) throw new Error('storyboard_renderer_required');
  const reply = await request('storyboard.present', {
    projectId,
    designId,
    sourceDocumentId,
    ...(requested === undefined ? {} : { shotIds: requested }),
    ...(presentationTargets?.length ? { presentationTargets } : {}),
    ...(excludedShotIds?.length ? { excludedShotIds } : {}),
    ...(anotherTake === true ? { anotherTake } : {}),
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
  const unavailable = {
    ...(receipt.unavailableShots?.length ? { unavailableShots: receipt.unavailableShots } : {}),
    // 没摆上的镜照助手叫它的那个编号写回去。
    ...(receipt.leftOut?.length ? { leftOut: receipt.leftOut.map(entry => ({ ...entry, shotId: names?.[shotIds?.indexOf(entry.shotId) ?? -1] ?? entry.shotId })) } : {}),
  };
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
      reader?: EditReader,
    ): Promise<StoryboardSavedFact | undefined> {
      const key = requestKey(projectId, source, target, turnId);
      if (!source) {
        if (key) planOfRequest.set(key, designId);
        return undefined;
      }
      const request = renderer();
      const resolveUrl = await preloadStoryboardReferenceUrls(shots, projectId, deps.resolveStoryboardReferenceUrl);
      const plan = storyboardPlanFromDraftSubjects(shots, projectId, resolveUrl);
      const documentId = source.documentId;
      const receipt = await upsertStoryboardDesign(request, { projectId, documentId, designId, plan,
        ...(target ? { ask: storyboardAskOf(target) } : {}),
        ...(reader ? { seen: reader.capture([['plan', documentId, designId]]) } : {}) });
      if (key) planOfRequest.set(key, designId);
      return { ...storyboardSavedFact(designId, plan), ...receipt };
    },

    async extendDocumentPlan<TOp extends DocumentAuthoringOperation>(current: TOp, shots: readonly GenerationOperationDraftShot[], reader?: EditReader, beforeShotId?: string) {
      const { projectId, sourceDocumentId: documentId, operationId: designId } = current;
      if (!documentId) throw new Error('storyboard_document_required');
      const resolveUrl = await preloadStoryboardReferenceUrls(shots, projectId, deps.resolveStoryboardReferenceUrl);
      return extendStoryboardDesign(renderer(), {
        projectId,
        documentId,
        designId,
        ...(beforeShotId ? { beforeShotId } : {}),
        ...(reader ? { seen: reader.capture([]) } : {}),
        subjects: storyboardSubjectsFromDrafts(shots, projectId, resolveUrl),
      }, current);
    },

    arrangeDocumentPlan<TOp extends DocumentAuthoringOperation>(
      projectId: string,
      documentId: string,
      designId: string,
      arrange: ShotArrangement['arrange'],
      current: TOp | null,
      reader?: EditReader,
    ) {
      return arrangeStoryboardDesign(renderer(), {
        projectId,
        documentId,
        designId,
        arrange,
        ...(reader ? { seen: reader.capture([['plan', documentId, designId]]) } : {}),
      }, current);
    },

    async previewDocumentPlan<TOp extends DocumentAuthoringOperation>(projectId: string, documentId: string, designId: string, current: TOp | null) {
      const reply = await renderer()('storyboard.read-design', { projectId, documentId, designId }, STORYBOARD_RENDERER_TIMEOUT_MS);
      return projectDocumentPlan(reply, designId, current);
    },

    async resolveBeforeShotPlanId(projectId: string, documentId: string, beforeShotId: string): Promise<string | undefined> {
      const docs = await renderer()('storyboard.has-design', { projectId, inspectTargets: true, documentId }, STORYBOARD_RENDERER_TIMEOUT_MS);
      if (!Array.isArray(docs)) return undefined;
      const hits = [...new Set((docs as ShotAddress[]).filter(row => row.shotId === beforeShotId).map(row => row.operationId))];
      if (hits.length === 1) return hits[0];
      if (hits.length > 1) refuseArgument(`beforeShotId ${beforeShotId} is in multiple plans. Next: add operationId ${hits.join(' or ')}.`, { field: 'operationId' });
      refuseArgument(`beforeShotId ${beforeShotId} was not found in any storyboard plan. Next: read the plan with look_at_canvas and pass an existing shotId.`, { field: 'beforeShotId' });
    },

    async resolveArrangeTarget<TOp extends DocumentAuthoringOperation>(input: {
      projectId: string;
      arrangement: ShotArrangement;
      target: GenerationInvocationContext['storyboardTarget'];
      readOperation: (projectId: string, operationId: string) => Promise<TOp | null>;
    }): Promise<{ designId: string; documentId: string }> {
      const { projectId, arrangement, target, readOperation } = input;
      if (!deps.requestRenderer) refuseArgument('This session has no storyboard surface to arrange shots.');
      const namedIds = [
        ...(arrangement.arrange.remove ?? []),
        ...(arrangement.arrange.move ? [arrangement.arrange.move.shotId] : []),
        ...(arrangement.arrange.duplicate ? [arrangement.arrange.duplicate] : []),
      ];
      const designId = arrangement.operationId;
      let documentId = target?.sourceDocumentId;
      if (designId && !documentId) documentId = (await readOperation(projectId, designId))?.sourceDocumentId;
      if (designId && documentId) return { designId, documentId };
      const docs = await deps.requestRenderer('storyboard.has-design', {
        projectId, inspectTargets: true, documentId: target?.sourceDocumentId, designId: designId ?? target?.designId,
      }, STORYBOARD_RENDERER_TIMEOUT_MS);
      if (!Array.isArray(docs)) refuseArgument('Could not verify which storyboard plan owns these shots. Next: call look_at_canvas and retry with operationId.');
      const rows = (docs as ShotAddress[]).filter((row) =>
        row.sourceDocumentId
        && (!target || (row.sourceDocumentId === target.sourceDocumentId && (!target.designId || target.designId === row.operationId)))
        && (!designId || row.operationId === designId),
      );
      const matching = namedIds.length ? rows.filter((row) => namedIds.includes(row.shotId)) : rows;
      const plans = new Map<string, string>();
      for (const row of matching.length ? matching : rows) if (row.sourceDocumentId) plans.set(row.operationId, row.sourceDocumentId);
      if (plans.size === 0) refuseArgument('No matching storyboard plan was found. Next: call look_at_canvas to see the current plan and shot ids.');
      if (plans.size > 1) refuseArgument(`These shots belong to multiple plans. Next: add operationId ${[...plans.keys()].join(' or ')}.`, { field: 'operationId' });
      const [[onlyDesignId, onlyDocumentId]] = [...plans.entries()];
      return { designId: onlyDesignId, documentId: onlyDocumentId };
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
