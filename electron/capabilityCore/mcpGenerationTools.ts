import { refuseArgument } from "./transportFailure";
import { addShotsGuidance, patchStoryboardAuthoring, presentStoryboardAuthoring, createDocumentPlanAuthoring, dispatchDocumentAuthoringCapability, readOperationAllowMissing, startSealedGenerationOperation } from './generationDocumentPlan';
import { GenerationOperationNotFoundError } from '../productionRun/productionRunErrors';
import { generationTaskReference } from '../shared/agentCapabilities/taskReference';
import type { GenerationInvocationContext } from '../shared/agentCapabilities/generationInvocationContext';
import { shotsOnOffer } from "../shared/agentCapabilities/generationShotScope";
import crypto from "node:crypto";
import { shotAuthorFields } from "../shared/generationShotEnvelope";
import { hasMentions } from "../shared/storyboard/promptMentions";
import {
  compileExecutionContract,
  type PlanCandidate,
} from "./executionContract";
import {
  createMultiShotCreateHelpers,
  hostAssignedSubjectIds,
  resolveGateScope,
  type GenerationOperationDraftShot,
} from "./mcpGenerationMultiShot";
import {
  candidatesForCurrentVideoModel,
  normalizeVideoCandidate,
  storyboardDurationRange,
  videoCompileOptions,
  videoRecommendationInput,
  resolvePlanAdvisory,
} from "./mcpGenerationVideoResolve";
import type { GenerationCallCatalog, GenerationCatalogSource } from "./liveGenerationRuntime";
import type { ProjectLeaseV2 } from "./projectLease";
import type { CatalogOwned, GenerationPlanningAuthorizationInput, GenerationPlanningCallDependenciesOf, GenerationPlanningCoreDependencies } from "./generationPlanningDependencies";
import type { ProjectAgentApprovalPolicy } from "../shared/agentCapabilities/capabilityApprovalPolicy";
import { GenerationProviderCapabilityError } from "./generationRuntimeAdapter";
import { applyShotRevision, executeCanvasPlanPatchBatch, normalizeStoredDraft, resolvePatchReferencesFor } from "./generationPlanPatch";
import { declaredDefaultDeviations, unhostedCanvasVersionMessage } from "./semanticGenerationCandidate";
import { createDraftAdmission, draftContinuationNextAction, persistCreatedDraft, type DraftNamesReceipt } from "./generationDraftAdmission";
import { settingReceipt, type DraftStage } from "./generationAuthoredSettings";
import type { ResolvedModelName } from "../shared/agentCapabilities/modelHandle";
import { projectGenerationOperationPreview } from "./mcpGenerationPreview";
import { generationCandidateSchema, shotRevisionSchema, type ShotRevision } from "../shared/agentCapabilities/generationPlanSchemas";
import { resolveProviderReadiness } from "./mcpGenerationProviderReadiness";
import {
  buildMultiShotGateProjectionFor,
  buildMultiShotGateReceipt,
  buildSingleShotGateReceipt,
  coldstartEtaForGate,
  gateRowsFor,
  handleContextQuery,
  handleReadOperation,
  readinessReceiptFields,
} from "./generationGateProjections";

export { coldstartEtaForGate, gateRowsFor };

/**
 * The semantic MCP surface is deliberately data-only.  These tools are the
 * same vocabulary a GUI adapter uses; neither the catalog nor this handler
 * knows a vendor-specific parameter or calls a provider.
 *
 * 面收敛（surface-16-collapse）：generation-operation 的 8 步 CRUD + get_context 塌成 5 个贴生命周期的工具。
 * get_context 收进 nomi_read（target=generation_context）不在此。收敛只在 catalog 层：build 按 phase/action 分派
 * 到**原 method 字面量**（能力核 handler 的 capability 分支逐字不动，付费 seam 一行不碰）；多态工具带
 * resolveMethod(args)→内部路由键（SEMANTIC_GENERATION_ROUTES 据此选 capability）。
 */

export type { GenerationOperationDraftShot, StoryboardPlanResult } from "./mcpGenerationMultiShot";
export type { GenerationOperation, GenerationOperationStore } from "./generationOperationTypes";
import type { GenerationAuthorizationPreparation, GenerationOperation } from "./generationOperationTypes";

type ReconcileOutcome = Parameters<NonNullable<GenerationPlanningHandlerDependencies["reconcile"]>>[1];

/** 规划逻辑在**一次调用之内**用的全部依赖：目录那几样已经是这次调用入口取的那一版。 */
export type GenerationPlanningCallDependencies = GenerationPlanningCallDependenciesOf<ReconcileOutcome>;

/**
 * 装配规划逻辑要交的东西。目录只有一个入口 `catalog`：每次工具调用在入口 `openCall()` 取一版，
 * 规划读它，宿主在调用里做的三件事（准备授权 / 开拍 / 核对）也在最后一个参数上收到同一版——
 * 没有「不带这一版也能调」的写法，所以不存在调用里悄悄读到另一版目录的路。
 */
export type GenerationPlanningHandlerDependencies<Call extends GenerationCallCatalog = GenerationCallCatalog> =
  Omit<GenerationPlanningCoreDependencies, CatalogOwned> & {
    catalog: GenerationCatalogSource<Call>;
    prepareAuthorization?: (input: GenerationPlanningAuthorizationInput, catalog: Call) => GenerationAuthorizationPreparation | Promise<GenerationAuthorizationPreparation>;
    start?: (operation: GenerationOperation, lease: ProjectLeaseV2, catalog: Call) => unknown | Promise<unknown>;
    reconcile?: (operation: GenerationOperation, outcome: "found" | "not_found", lease: ProjectLeaseV2, catalog: Call) => unknown | Promise<unknown>;
  };

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) refuseArgument(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function candidateFrom(value: unknown): PlanCandidate {
  return generationCandidateSchema.parse(value);
}

type DocumentPlansAuthoring = ReturnType<typeof createDocumentPlanAuthoring>;
type PlanningInput = Parameters<GenerationPlanningHandler>[0];
type MultiShotHelpers = ReturnType<typeof createMultiShotCreateHelpers>;
type DraftAdmissionHelpers = ReturnType<typeof createDraftAdmission>;

type PlanningCallContext = {
  deps: GenerationPlanningCallDependencies;
  documentPlans: DocumentPlansAuthoring;
  now: () => string;
  contractFor: (candidate: PlanCandidate, projectId: string) => ReturnType<typeof compileExecutionContract>;
  resolvePatchReferences: (projectId: string, value: unknown) => PlanCandidate["references"];
  extendedReceipt: (
    operation: GenerationOperation,
    shots: readonly GenerationOperationDraftShot[],
    names: DraftNamesReceipt,
    note?: string,
  ) => Promise<Record<string, unknown>>;
  sealMultiShotFor: MultiShotHelpers["sealMultiShotFor"];
  admitDraftShots: DraftAdmissionHelpers["admitDraftShots"];
  admitSingleCandidate: DraftAdmissionHelpers["admitSingleCandidate"];
};

/**
 * 一份候选 → 一份执行合同。**全仓唯一的编译口**（preview / gate_request / 多镜密封都走它）。
 *
 * 两件投影必须在同一处发生，否则「报价看到的」和「密封发出去的」会是两份东西：
 *  · 参数表投影（视频候选按档案模式的控件声明，其余按目录派生的线缆声明）；
 *  · 提示词投影（`@[asset:url]` → `@image1`，规则住共享层，与手动画布那条路同一份）。
 * 提示词里没有 @ 标记时不去解析素材（绝大多数镜头，逐字节不变）；有标记却解析不出源地址 → 报错，
 * 不是原样发出去。
 */
function compileCandidateContract(
  deps: GenerationPlanningCallDependencies,
  candidate: PlanCandidate,
  projectId: string,
) {
  const referenceSourceUrls = hasMentions(candidate.prompt) && deps.resolveStoryboardReferenceUrl
    ? candidate.references.map((reference) => deps.resolveStoryboardReferenceUrl!(projectId, reference))
    : undefined;
  return compileExecutionContract(candidate, deps.registry, {
    ...videoCompileOptions(candidate, deps.videoModelCandidates),
    ...(referenceSourceUrls ? { referenceSourceUrls } : {}),
  });
}

async function handleCreateOperation(
  ctx: PlanningCallContext,
  input: PlanningInput,
  lease: ProjectLeaseV2,
  operationId: string,
): Promise<unknown> {
  const { params } = input;
  const { projectId } = lease;
  const { registry, operations } = ctx.deps;
  const planId = ctx.documentPlans.planToExtend(projectId, input.origin?.sourceDocument, input.storyboardTarget, params.newPlan === true, input.turnId);
  const previous = planId ? await operations.read(projectId, planId) : undefined;
  const current = previous && previous.sourceDocumentId === input.origin?.sourceDocument?.documentId ? previous : undefined;
  if (current) assertExtendable(current);
  const resolvedNames: ResolvedModelName[] = [];
  const noteName = (entry: ResolvedModelName) => { resolvedNames.push(entry); };
  const multi = await ctx.admitDraftShots(projectId, params, registry, noteName, current?.shots);
  const singleId = !multi && current ? hostAssignedSubjectIds([{}], current.shots)[0]! : operationId;
  const single = multi ? undefined : ctx.admitSingleCandidate(projectId, singleId, params, registry, noteName);
  const shots = multi?.shots ?? [{
    shotId: current ? singleId : single!.candidate.candidateId,
    candidate: single!.candidate,
    ...(single!.storyboard ? { storyboard: single!.storyboard, ...shotAuthorFields(single!.storyboard) } : {}),
  }];
  const namesReceipt = {
    ...(resolvedNames.length ? { modelNamesResolved: resolvedNames } : {}),
    ...(multi?.receipt ?? settingReceipt([{ shotId: shots[0]!.shotId, ...single! }])),
  };
  if (current) {
    return ctx.extendedReceipt(current, shots, namesReceipt, `Added to plan ${current.operationId}, which this request already drafted, instead of starting a second plan. ${addShotsGuidance(current.operationId)}`);
  }
  // The top-level candidate must match the first shot at sealing.
  const candidate = shots[0]!.candidate;
  const authored = Array.isArray(params.shots) ? params.shots : [];
  const entries = single ? [{ params, candidate }] : authored.length
    ? shots.map((shot, i) => ({ shotId: shot.shotId, params: (authored[i] ?? {}) as Record<string, unknown>, candidate: shot.candidate }))
    : [];
  return persistCreatedDraft({
    operations, saveDocumentPlan: ctx.documentPlans.saveDocumentPlan,
    operationId, projectId, candidate, ...(multi || single?.storyboard ? { shots } : {}), planShots: shots, now: ctx.now(), origin: input.origin,
    storyboardTarget: input.storyboardTarget, turnId: input.turnId, cardHidden: params.cardHidden === true,
    policySnapshot: input.approvalPolicy, namesReceipt,
    deviations: declaredDefaultDeviations(entries, ctx.deps.defaultModelForTaskKind, input.modelNames),
    anchorsOnly: !!multi && multi.shots.every((shot) => shot.role === "anchor"),
  });
}

function assertExtendable(operation: GenerationOperation): void {
  if (!operation.sourceDocumentId && (operation.state !== "draft" || !operation.shots?.length)) {
    refuseArgument('This canvas plan is already submitted or has no shot list. Start a new draft with operationId="new".');
  }
}

async function handleExtendOperation(
  ctx: PlanningCallContext,
  current: GenerationOperation,
  lease: ProjectLeaseV2,
  params: Record<string, unknown>,
): Promise<unknown> {
  assertExtendable(current);
  const resolvedNames: ResolvedModelName[] = [];
  const result = await ctx.admitDraftShots(
    lease.projectId, { shots: params.shots }, ctx.deps.registry, entry => { resolvedNames.push(entry); }, current.shots,
  );
  if (!result) refuseArgument("Adding to a plan needs the new shots.");
  return ctx.extendedReceipt(current, result.shots, {
    ...(resolvedNames.length ? { modelNamesResolved: resolvedNames } : {}),
    ...result.receipt,
  });
}

async function handlePresentOperation(
  ctx: PlanningCallContext,
  input: PlanningInput,
  lease: ProjectLeaseV2,
  operationId: string,
): Promise<unknown> {
  // `generate` 动词：把草稿摆到用户面前。草稿一字不动，只让报价卡可投影；点头/花钱仍是用户在卡上的动作。
  // The durable owner validates lifecycle and preserves prior execution evidence.
  // 2026-09-22 上午这里有一条「被 × 过的 operationId 不许再 present」的拒绝。当天下午用户改窄了裁决 D：
  // × 收回的是**这一次出价**，不是那份计划——对同一份草稿再 `generate` 就是重新出价，必须放行。
  // 2026-10-27：`shotIds` 原样交给 Run 主人，摆哪几镜只在 `presentGenerationPlan` 按出价账算（不点名 = 最近一张卡上还没定的，
  // 一镜不剩就拒）；这里不预解析。回执的 `shots` 就是这一次出价摆的镜。
  const operation = await ctx.deps.operations.present(lease.projectId, operationId, ctx.now(), input.params.shotIds, input.storyboardTarget, input.approvalPolicy);
  const shots = shotsOnOffer(operation);
  return { operation, taskRef: generationTaskReference(operation.operationId), shots, nextAction: "await_user" };
}

async function reviseShots(ctx: PlanningCallContext, input: PlanningInput, lease: ProjectLeaseV2, revision: ShotRevision) {
  const { projectId } = lease, { operations, requestRenderer } = ctx.deps;
  return applyShotRevision(projectId, revision, input.storyboardTarget, ctx.deps, async (params, sourceDocumentId, stage) => {
    const { operationId } = params;
    const current = await readOperationAllowMissing(operations.read, projectId, operationId);
    if (current && current.sourceDocumentId !== sourceDocumentId) refuseArgument("Stale plan address. Next: read the project again.");
    if (current && current.state !== "draft") refuseArgument(`${operationId} was approved as a whole and no longer takes changes. Next: use add_shots with operationId "new".`);
    if (sourceDocumentId) {
      await patchStoryboardAuthoring({ sourceDocumentId }, params, projectId, operationId, ctx.resolvePatchReferences, ctx.deps.resolveStoryboardReferenceUrl, requestRenderer, ctx.deps, stage);
    } else if (current) await handlePlanPatchOperation(ctx, current, { ...input, params }, lease, operationId, stage);
    else refuseArgument("The draft no longer exists. Next: read the project again.");
  });
}

async function handlePlanPatchOperation(
  ctx: PlanningCallContext,
  current: GenerationOperation,
  input: PlanningInput,
  lease: ProjectLeaseV2,
  operationId: string,
  stage?: DraftStage,
): Promise<unknown> {
  const { params } = input;
  return executeCanvasPlanPatchBatch({
    current, stage,
    params,
    projectId: lease.projectId,
    operationId,
    now: ctx.now,
    registry: ctx.deps.registry,
    videoModelCandidates: ctx.deps.videoModelCandidates,
    defaultModelForTaskKind: ctx.deps.defaultModelForTaskKind,
    resolvePatchReferences: ctx.resolvePatchReferences,
    resolveAsset: assetId => ctx.deps.resolveAssetReferenceIdentity?.(lease.projectId, assetId),
    applyPatch: (patch, now, shotId, envelope) => ctx.deps.operations.patch(lease.projectId, operationId, patch, now, shotId, input.storyboardTarget, envelope),
  });
}

function handlePreviewOperation(
  ctx: PlanningCallContext,
  current: GenerationOperation,
  lease: ProjectLeaseV2,
  operationId: string,
  storedLeftovers: readonly unknown[],
): unknown {
  const candidate = normalizeVideoCandidate(current.candidate, ctx.deps.videoModelCandidates);
  const contract = ctx.contractFor(candidate, lease.projectId);
  const readiness = resolveProviderReadiness(ctx.deps, candidate);
  const resolved = ctx.deps.registry.resolve({
    moduleId: candidate.moduleId,
    providerId: candidate.providerId,
    modelId: candidate.modelId,
    mode: candidate.mode,
  });
  const recommendationInput = resolved.outputKinds.includes("video") ? videoRecommendationInput(candidate) : null;
  const recommendation = recommendationInput && ctx.deps.recommendVideoGeneration && ctx.deps.videoModelCandidates
    ? ctx.deps.recommendVideoGeneration(recommendationInput, candidatesForCurrentVideoModel(candidate, ctx.deps.videoModelCandidates))
    : undefined;
  // P4 S2: this is a pure, provider-free projection; multi-shot plans use
  // every included video row and single-shot keeps the legacy one-row shape.
  const projection = projectGenerationOperationPreview(current, candidate, ctx.deps);
  return {
    operationId,
    candidateRevision: current.candidate.revision,
    contract,
    ...(storedLeftovers.length ? { clearedParameters: storedLeftovers } : {}),
    ...(recommendation ? { recommendation } : {}),
    pricing: projection,
    ...readinessReceiptFields(readiness),
    // Keep the established action vocabulary for renderer/MCP clients;
    // an unknown price remains visible in `pricing.total`，门照开、卡上如实写「价格未知」。
    ...(readiness.providerReady ? { nextAction: "request_gate" } : { nextAction: "provider_configure" }),
  };
}

async function handleGateRequestOperation(
  ctx: PlanningCallContext,
  current: GenerationOperation,
  lease: ProjectLeaseV2,
  operationId: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (current.sourceDocumentId) refuseArgument("This draft came from a storyboard; use the original storyboard confirmation instead of requesting a gate here.");
  // 逐镜（2026-09-30）：这一次封哪几镜——点到的那几镜；不点名 = 最近一张卡上还没定、也还没封的（2026-10-27，一镜不剩就拒）。
  // 一次没点完、盖着别的镜的那份等人授权先撤掉（只解封它盖着的镜），再按这一次的范围封（`resolveGateScope`）。
  let base = current;
  let decision = resolveGateScope(base, params.shotIds);
  if (decision.kind === "abandon-then-seal") {
    if (!ctx.deps.operations.abandonWaitingAuthorization) throw Object.assign(new Error("generation_scope_invalid"), { code: "generation_scope_invalid" });
    base = await ctx.deps.operations.abandonWaitingAuthorization(lease.projectId, operationId, ctx.now()) as typeof current;
    decision = resolveGateScope(base, params.shotIds);
  }
  const needsSeal = decision.kind === "seal";
  const scope = decision.kind === "abandon-then-seal" ? undefined : decision.scope;
  const candidate = normalizeVideoCandidate(base.candidate, ctx.deps.videoModelCandidates);
  // 已经在跑的计划再封一镜：顶层那份合同在第一次封印时就冻住了，原样沿用（封过的候选不许再编译一遍）。
  const contract = base.contract && base.candidate.sealedContractHash === base.contract.contractHash
    ? base.contract
    : ctx.contractFor(candidate, lease.projectId);
  const readiness = resolveProviderReadiness(ctx.deps, candidate);
  if (!readiness.providerReady) throw new GenerationProviderCapabilityError(contract.providerId, readiness.missingForSubmit.length ? readiness.missingForSubmit : ["configured_provider"]);
  const gateResolved = ctx.deps.registry.resolve({ moduleId: candidate.moduleId, providerId: candidate.providerId, modelId: candidate.modelId, mode: candidate.mode }); // J06
  // Seal compiled execution facts; raw editor candidates remain owned by the draft.
  // P4 S6.5: a multi-shot draft seals its per-shot sub-contracts + planHash (built from the draft
  // shots) alongside the top-level contract. `sealMultiShotFor` compiles each included shot's contract
  // and the plan hash; the store forwards them to the reducer (which freezes the batch + hard cap). A
  // single-shot draft passes no bundle (byte-identical to today). Top contract = shots[0]'s contract
  // (顶层 candidate = shots[0].candidate), so the reducer's top-level match holds.
  const multiShotSeal = needsSeal && scope ? ctx.sealMultiShotFor(base, lease.projectId, scope) : undefined;
  // 2026-09-21：这里从前逐镜 `assertKnownShotPrice`，价格算不出就整批拒绝
  // （`generation_pricing_unknown`）。用户拍板删掉：内置 204 个模型一条 pricing 都没有，
  // 这条拒绝等于「我们没建价格标尺 → 你不准干活」。要防的「未知被当成 0 元」由授权信封的
  // 类型守（`price.maximum: number | null` + `budget.unknownJobCount`），不靠拒绝生成来防。
  const price = ctx.deps.resolveShotPrice(candidate);
  const authorization = needsSeal && ctx.deps.prepareAuthorization
    ? await ctx.deps.prepareAuthorization({ lease, operation: base, contract, ...(multiShotSeal ? { multiShot: multiShotSeal } : {}) })
    : undefined;
  const sealed = needsSeal
    ? await ctx.deps.operations.seal(lease.projectId, operationId, contract, ctx.now(), multiShotSeal, authorization)
    : base;
  // P4 S2: the receipt's cost ceiling is the known derived price. 价格算不出 → `null`，
  // 卡上走「暂时算不出价格」那一档；**永远不是 ¥0**。
  const expiresAt = new Date(Date.parse(ctx.now()) + 10 * 60 * 1000).toISOString();
  // P4 S4: for a multi-shot operation, build the real display.shots (the S3a card's data) and use the
  // PLAN-LEVEL cost as the receipt ceiling. A single-shot op omits `shots` → flat card, unchanged.
  const multiShot = buildMultiShotGateProjectionFor(ctx.deps, sealed, scope);
  if (multiShot) {
    return buildMultiShotGateReceipt({ sealed, operationId, projectId: lease.projectId, contract, multiShotSeal, multiShot, outputKinds: gateResolved.outputKinds, expiresAt, readiness });
  }
  return buildSingleShotGateReceipt({ sealed, operationId, projectId: lease.projectId, contract, price, expiresAt, readiness });
}

async function dispatchOperationCapability(
  ctx: PlanningCallContext,
  input: PlanningInput,
  lease: ProjectLeaseV2,
  operationId: string,
  current: GenerationOperation | null,
  storedLeftovers: readonly unknown[],
): Promise<unknown> {
  const { params } = input;
  const docResult = await dispatchDocumentAuthoringCapability({
    capability: input.capability,
    operationId,
    current,
    resolveDocumentId: () => ctx.documentPlans.resolveDesignDocument(lease.projectId, operationId, input.storyboardTarget),
    preview: (sourceDocumentId) => ctx.documentPlans.previewDocumentPlan(lease.projectId, sourceDocumentId, operationId, current),
    present: (sourceDocumentId) => presentStoryboardAuthoring(sourceDocumentId, lease.projectId, operationId, params.shotIds, ctx.deps.requestRendererDecision),
    patch: (sourceDocumentId) => patchStoryboardAuthoring({ sourceDocumentId }, params, lease.projectId, operationId, ctx.resolvePatchReferences, ctx.deps.resolveStoryboardReferenceUrl, ctx.deps.requestRenderer, ctx.deps),
  });
  if (docResult !== undefined) return docResult;
  if (!current) throw new GenerationOperationNotFoundError();
  switch (input.capability) {
    case "extend":
      return handleExtendOperation(ctx, current, lease, params);
    case "present":
      return handlePresentOperation(ctx, input, lease, operationId);
    case "plan":
      return handlePlanPatchOperation(ctx, current, input, lease, operationId);
    case "preview":
      return handlePreviewOperation(ctx, current, lease, operationId, storedLeftovers);
    case "gate_request":
      return handleGateRequestOperation(ctx, current, lease, operationId, params);
    case "gate_decide":
      throw new Error("Generation gate decisions must use the Run-owned authorization seam");
    case "start":
      return startSealedGenerationOperation({ current, operationId, start: ctx.deps.start ? () => ctx.deps.start!(current, lease) : undefined });
    case "withdraw": {
      // 宿主内部用（不在任何模型可见的方法表里）：问这句话的那个回合没了 → 收回这一次出价，计划留着。
      if (current.sourceDocumentId) return { operation: current, taskRef: generationTaskReference(operationId), nextAction: "present" };
      const reason = params.reason === "user_wrote" || params.reason === "stopped" ? params.reason : "user_closed";
      return { operation: await ctx.deps.operations.withdraw(lease.projectId, operationId, ctx.now(), reason), taskRef: generationTaskReference(operationId), nextAction: "present" };
    }
    case "cancel":
      return { operation: await ctx.deps.operations.cancel(lease.projectId, operationId, ctx.now()), nextAction: "create" };
    case "reconcile": {
      const outcome = params.outcome === "found" || params.outcome === "not_found" ? params.outcome : null;
      if (!outcome) refuseArgument("Reconciliation needs an outcome: pass \"found\" or \"not_found\".");
      return ctx.deps.reconcile?.(current, outcome, lease) ?? { operationId, outcome, nextAction: outcome === "found" ? "observe" : "manual_review" };
    }
    case "read":
    case "events":
    case "steer":
      return handleReadOperation(ctx.deps, current, lease, operationId);
    default:
      throw new Error(`Unsupported semantic generation capability: ${input.capability}`);
  }
}

/**
 * 一次调用的规划逻辑。这里面不许放跨调用要记住的状态——每次调用都重新绑一遍；
 * 要记的（同一请求起草出的方案）由外面建好传进来。
 */
function planningForCall(deps: GenerationPlanningCallDependencies, documentPlans: DocumentPlansAuthoring) {
  const now = deps.now ?? (() => new Date().toISOString());
  const contractFor = (candidate: PlanCandidate, projectId: string) => compileCandidateContract(deps, candidate, projectId);
  const resolvePatchReferences = (projectId: string, value: unknown) => resolvePatchReferencesFor(deps, projectId, value);
  /** 文稿由分镜表接收并读回实时方案，画布由原 Run 追加。两条路都保留原方案编号。 */
  const extendedReceipt = async (operation: GenerationOperation, shots: readonly GenerationOperationDraftShot[], names: DraftNamesReceipt, note?: string) => {
    const receipt = { taskRef: generationTaskReference(operation.operationId), nextAction: draftContinuationNextAction(names), ...names, ...(note ? { note } : {}) };
    if (!operation.sourceDocumentId) return { ...receipt, operation: await deps.operations.append(operation, shots, now()) };
    const extended = await documentPlans.extendDocumentPlan(operation, shots);
    // Numbering follows the live table, which may already contain hand-added shots.
    const assigned = new Map(shots.map((shot, index) => [shot.shotId, extended.storyboardExtended.added[index]!.id]));
    const adjustments = names.adjustments?.map(item => item.shotId
      ? { ...item, shotId: assigned.get(item.shotId) ?? item.shotId } : item);
    return { ...receipt, ...extended, ...(adjustments ? { adjustments } : {}) };
  };
  // P4 S6.5 生产入口: the multi-shot create/seal helpers (resolveCreateShots + sealMultiShotFor) live in
  // mcpGenerationMultiShot.ts; wire them with this handler's shared derivations (all single source of truth).
  const durationRangeForCandidate = (candidate: PlanCandidate) => storyboardDurationRange(candidate, deps.registry, deps.videoModelCandidates);
  const { resolveCreateShots, sealMultiShotFor } = createMultiShotCreateHelpers({
    registry: deps.registry,
    ...(deps.planStoryboard ? { planStoryboard: deps.planStoryboard } : {}),
    parsers: { candidateFrom, record },
    normalizeVideoCandidate: (candidate) => normalizeVideoCandidate(candidate, deps.videoModelCandidates),
    storyboardDurationRange: durationRangeForCandidate,
    compileContract: contractFor,
    priceForCandidate: deps.resolveShotPrice,
    ...(deps.defaultModelForTaskKind ? { defaultModelForTaskKind: deps.defaultModelForTaskKind } : {}),
    ...(deps.assertReferencesResolvable ? { assertReferencesResolvable: deps.assertReferencesResolvable } : {}),
    ...(deps.resolveAssetReferenceIdentity ? { resolveAssetReferenceIdentity: deps.resolveAssetReferenceIdentity } : {}),
  });
  /** 起草准入（多镜 / 补镜 / 单镜同一套：合成 → 归一 → 身份 → 参数值），住 `generationDraftAdmission.ts`。 */
  const { admitDraftShots, admitSingleCandidate } = createDraftAdmission({ ...deps, candidateFrom, resolveCreateShots });
  const ctx: PlanningCallContext = {
    deps, documentPlans, now, contractFor, resolvePatchReferences, extendedReceipt, sealMultiShotFor, admitDraftShots, admitSingleCandidate,
  };

  return async (input: PlanningInput): Promise<unknown> => {
    // resolve = stateless advisory pass（generation strategy resolver）：纯计算、不落 durable
    // operation、不触生成，本就不需要项目租赁凭证（GUI 窄 IPC 也是无 lease 进来）→ 提前返回。
    // 其余 capability（context/create/preview/gate_*/start…）一律要求已核验 lease。
    if (input.capability === "resolve") return resolvePlanAdvisory(deps.videoModelCandidates, input.params);
    if (!input.lease) throw new Error("A verified project lease is required");
    if (input.capability === "context") return handleContextQuery(deps, input.lease);
    if (input.capability === "plan" && Array.isArray(input.params.items)) {
      return reviseShots(ctx, input, input.lease, shotRevisionSchema.parse({ operation: "patch", ...input.params }));
    }
    const operationId = typeof input.params.operationId === "string" && input.params.operationId.trim()
      ? input.params.operationId.trim()
      : `op-${crypto.randomUUID()}`;
    if (input.capability === "create") return handleCreateOperation(ctx, input, input.lease, operationId);
    const stored = await readOperationAllowMissing(deps.operations.read, input.lease.projectId, operationId);
    // 文稿预览读编辑器正本，不用首批 Run 清理旧镜头。改稿和补镜只核各自目标镜，preview、gate_request 等读点共用整稿清理。
    if (!stored || input.capability === "plan" || input.capability === "extend" || (stored.sourceDocumentId && input.capability === "preview")) {
      return dispatchOperationCapability(ctx, input, input.lease, operationId, stored, []);
    }
    const normalizedDraft = await normalizeStoredDraft({
      operation: stored,
      projectId: input.lease.projectId,
      operationId,
      now: now(),
      registry: deps.registry,
      videoModelCandidates: deps.videoModelCandidates,
      patch: (projectId, id, patch, at, shotId) => deps.operations.patch(projectId, id, patch, at, shotId),
    });
    return dispatchOperationCapability(ctx, input, input.lease, operationId, normalizedDraft.operation as typeof stored, normalizedDraft.clearedParameters);
  };
}

const CANVAS_ID_CAPABILITIES = new Set(["create", "extend", "plan"]);
const CANVAS_RESOLVE_ASSET_IDS_OP = "canvas.resolve-asset-ids";
const CANVAS_RESOLVE_TIMEOUT_MS = 10_000;

const asPlainRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

function unpinnedRefIdOf(item: unknown): string | undefined {
  if (typeof item === "string") return item.trim() || undefined;
  const ref = asPlainRecord(item);
  if (!ref) return undefined;
  if (typeof ref.contentHash === "string" && ref.contentHash && ref.version !== undefined) return undefined;
  return typeof ref.assetId === "string" && ref.assetId.trim() ? ref.assetId.trim() : undefined;
}

function mapReferences(list: unknown, map: ReadonlyMap<string, string>): unknown {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((item) => {
    const id = unpinnedRefIdOf(item);
    const mapped = id ? map.get(id) : undefined;
    if (!mapped) return item;
    changed = true;
    return typeof item === "string" ? mapped : { ...(item as Record<string, unknown>), assetId: mapped };
  });
  return changed ? next : list;
}

function visitReferenceArrays(params: Record<string, unknown>, onList: (list: unknown) => unknown): Record<string, unknown> {
  const next: Record<string, unknown> = { ...params };
  const update = (target: Record<string, unknown>, key: string) => {
    if (Array.isArray(target[key])) target[key] = onList(target[key]);
  };
  update(next, "references");
  const candidate = asPlainRecord(next.candidate);
  if (candidate && Array.isArray(candidate.references)) next.candidate = { ...candidate, references: onList(candidate.references) };
  const patch = asPlainRecord(next.patch);
  if (patch && Array.isArray(patch.references)) next.patch = { ...patch, references: onList(patch.references) };
  if (Array.isArray(next.shots)) {
    next.shots = next.shots.map((shot) => {
      const rec = asPlainRecord(shot);
      return rec && Array.isArray(rec.references) ? { ...rec, references: onList(rec.references) } : shot;
    });
  }
  for (const key of ["items", "patches"] as const) {
    if (!Array.isArray(next[key])) continue;
    next[key] = next[key].map((entry) => {
      const rec = asPlainRecord(entry);
      const entryPatch = rec ? asPlainRecord(rec.patch) : undefined;
      return rec && entryPatch && Array.isArray(entryPatch.references)
        ? { ...rec, patch: { ...entryPatch, references: onList(entryPatch.references) } }
        : entry;
    });
  }
  return next;
}

async function resolveCanvasReferencesInParams(
  projectId: string,
  params: Record<string, unknown>,
  requestRenderer: NonNullable<GenerationPlanningHandlerDependencies["requestRenderer"]>,
  resolveIdentity: (projectId: string, assetId: string) => unknown,
): Promise<Record<string, unknown>> {
  const unresolved: string[] = [];
  const seen = new Set<string>();
  visitReferenceArrays(params, (list) => {
    for (const item of list as unknown[]) {
      const id = unpinnedRefIdOf(item);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!resolveIdentity(projectId, id)) unresolved.push(id);
    }
    return list;
  });
  if (unresolved.length === 0) return params;
  let reply: unknown;
  try {
    reply = await requestRenderer(CANVAS_RESOLVE_ASSET_IDS_OP, { projectId, ids: unresolved }, CANVAS_RESOLVE_TIMEOUT_MS);
  } catch {
    return params;
  }
  const body = asPlainRecord(reply);
  if (!body) return params;
  const resolvedRaw = asPlainRecord(body.resolved) ?? {};
  const verified = new Map<string, string>();
  const unresolvedSet = new Set(unresolved);
  const unhosted = new Set<string>(
    Array.isArray(body.unhosted)
      ? body.unhosted
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim())
        .filter((id) => unresolvedSet.has(id))
      : [],
  );
  for (const id of unresolved) {
    const mapped = typeof resolvedRaw[id] === "string" ? resolvedRaw[id].trim() : "";
    if (!mapped) continue;
    if (resolveIdentity(projectId, mapped)) verified.set(id, mapped);
    else unhosted.add(id);
  }
  for (const id of unhosted) {
    if (!verified.has(id)) refuseArgument(unhostedCanvasVersionMessage(id), { field: "references" });
  }
  if (verified.size === 0) return params;
  return visitReferenceArrays(params, (list) => mapReferences(list, verified));
}

export function createGenerationPlanningHandler<Call extends GenerationCallCatalog>(deps: GenerationPlanningHandlerDependencies<Call>) {
  const { catalog, prepareAuthorization, start, reconcile, ...shared } = deps;
  // 跨调用要记住的只有这一样（同一请求先后两次起草，补在同一份方案上）。
  const documentPlans = createDocumentPlanAuthoring({
    ...(shared.requestRenderer ? { requestRenderer: shared.requestRenderer } : {}),
    ...(shared.resolveStoryboardReferenceUrl ? { resolveStoryboardReferenceUrl: shared.resolveStoryboardReferenceUrl } : {}),
  });
  return async (input: Parameters<GenerationPlanningHandler>[0]): Promise<unknown> => {
    // 这次调用的那一版目录：只在这里取一次，往下全是传值。
    const call = catalog.openCall();
    const inCall: Pick<GenerationPlanningCallDependencies, "prepareAuthorization" | "start" | "reconcile"> = {};
    if (prepareAuthorization) inCall.prepareAuthorization = (prepare) => prepareAuthorization(prepare, call);
    if (start) inCall.start = (operation, lease) => start(operation, lease, call);
    if (reconcile) inCall.reconcile = (operation, outcome, lease) => reconcile(operation, outcome, lease, call);
    // Pinning and frame selection read the same asset snapshot within this call. Hash each file once.
    const resolve = shared.resolveAssetReferenceIdentity;
    const assets = new Map<string, ReturnType<NonNullable<typeof resolve>>>();
    const cachedResolve = resolve ? (projectId: string, assetId: string) => {
      const key = JSON.stringify([projectId, assetId]);
      if (!assets.has(key)) assets.set(key, resolve(projectId, assetId));
      return assets.get(key);
    } : undefined;
    const params = cachedResolve && shared.requestRenderer && input.lease?.projectId && CANVAS_ID_CAPABILITIES.has(input.capability)
      ? await resolveCanvasReferencesInParams(input.lease.projectId, input.params, shared.requestRenderer, cachedResolve)
      : input.params;
    return planningForCall({
      ...shared,
      ...(cachedResolve ? { resolveAssetReferenceIdentity: cachedResolve } : {}),
      registry: call.registry,
      providerReadiness: call.providerReadiness,
      resolveShotPrice: call.resolveShotPrice,
      defaultModelForTaskKind: call.defaultModelForTaskKind,
      get videoModelCandidates() { return call.videoModelCandidates; },
      ...inCall,
    }, documentPlans)({ ...input, params });
  };
}

/** 已装配的 planning seam 可调用面（agent/MCP 与 GUI 窄 IPC 共用同一实例 → 候选集/决策天然同源）。
 *  返回类型取松散版（unknown | Promise）以兼容 authorities 注入的 DispatchContext 版 seam。 */
export type GenerationPlanningHandler = (input: {
  capability: string;
  params: Record<string, unknown>;
  lease?: ProjectLeaseV2;
  origin?: { host: string; actorId?: string; sourceDocument?: { documentId: string; revision: number; contentHash: string } };
  turnId?: string;
  storyboardTarget?: GenerationInvocationContext['storyboardTarget'];
  modelNames?: GenerationInvocationContext['modelNames'];
  approvalPolicy?: ProjectAgentApprovalPolicy;
}) => unknown | Promise<unknown>;

export { createInMemoryGenerationOperationStore } from "./mcpGenerationOperationMemoryStore";
