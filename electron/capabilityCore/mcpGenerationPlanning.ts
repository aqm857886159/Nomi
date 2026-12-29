import { refuseArgument } from "./transportFailure";
import { addShotsGuidance, patchStoryboardAuthoring, presentStoryboardAuthoring, dispatchDocumentAuthoringCapability, readOperationAllowMissing, startSealedGenerationOperation } from './generationDocumentPlan';
import { GenerationOperationNotFoundError } from '../productionRun/productionRunErrors';
import { generationTaskReference } from '../shared/agentCapabilities/taskReference';
import { shotsOnOffer } from "../shared/agentCapabilities/generationShotScope";
import crypto from "node:crypto";
import { shotAuthorFields } from "../shared/generationShotEnvelope";
import { hasMentions } from "../shared/storyboard/promptMentions";
import { unsavedTitleNote } from "../shared/storyboard/storyboardSubjectAdapter";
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
import type { ProjectLeaseV2 } from "./projectLease";
import { GenerationProviderCapabilityError } from "./generationRuntimeAdapter";
import { addressPresentation, type AddressedPresentation } from "./generationPresentationAddress";
import { applyShotRevision, executeCanvasPlanPatchBatch, newDraftReceipt, normalizeStoredDraft, resolvePatchReferencesFor } from "./generationPlanPatch";
import { declaredDefaultDeviations } from "./semanticGenerationCandidate";
import { createDraftAdmission, draftContinuationNextAction, persistCreatedDraft, type DraftNamesReceipt } from "./generationDraftAdmission";
import { settingReceipt, type DraftStage } from "./generationAuthoredSettings";
import type { ResolvedModelName } from "../shared/agentCapabilities/modelHandle";
import { projectGenerationOperationPreview } from "./mcpGenerationPreview";
import { generationCandidateSchema, shotArrangementSchema, shotRevisionSchema, type ShotAddress, type ShotArrangement, type ShotRevision } from "../shared/agentCapabilities/generationPlanSchemas";
import { resolveProviderReadiness } from "./mcpGenerationProviderReadiness";
import {
  buildMultiShotGateProjectionFor,
  buildMultiShotGateReceipt,
  buildSingleShotGateReceipt,
  handleContextQuery,
  handleReadOperation,
  readinessReceiptFields,
} from "./generationGateProjections";
import type { DocumentPlansAuthoring, PlanningCallContext } from "./generationPlanningDependencies";
import type { GenerationOperation } from "./generationOperationTypes";
import type { GenerationPlanningCallDependencies, GenerationPlanningHandler } from "./mcpGenerationTools";

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) refuseArgument(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function candidateFrom(value: unknown): PlanCandidate {
  return generationCandidateSchema.parse(value);
}

type PlanningInput = Parameters<GenerationPlanningHandler>[0];

function inDesktopLane(input: PlanningInput) {
  return input.origin?.host === "nomi" && input.origin.actorId === "project-agent-host";
}

// Only the reader issued for this desktop turn can identify an earlier write.
// The model's params and the renderer's storyboardTarget are selectors, not credentials.
function desktopEditTurn(input: PlanningInput, lease: ProjectLeaseV2) {
  const origin = input.editReader?.origin;
  if (!inDesktopLane(input) || !input.turnId?.trim() || origin?.kind !== "desktop"
    || !origin.scope.sessionId || origin.scope.immutableProjectUuid !== lease.immutableProjectUuid
    || origin.scope.projectGeneration !== lease.projectGeneration) return;
  return { origin, turnId: input.turnId };
}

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
  const beforeShotId = typeof params.beforeShotId === "string" && params.beforeShotId.trim() ? params.beforeShotId.trim() : undefined;
  let planId = ctx.documentPlans.planToExtend(projectId, input.origin?.sourceDocument, input.storyboardTarget, params.newPlan === true, input.turnId);
  if (!planId && beforeShotId && ctx.deps.requestRenderer && input.origin?.sourceDocument) {
    const docs = await ctx.deps.requestRenderer("storyboard.has-design", {
      projectId, inspectTargets: true, documentId: input.origin.sourceDocument.documentId,
    }, 15_000);
    if (Array.isArray(docs)) {
      const hits = [...new Set((docs as ShotAddress[]).filter(row => row.shotId === beforeShotId).map(row => row.operationId))];
      if (hits.length === 1) planId = hits[0];
      else if (hits.length > 1) refuseArgument(`beforeShotId ${beforeShotId} is in multiple plans. Next: add operationId ${hits.join(" or ")}.`, { field: "operationId" });
      else refuseArgument(`beforeShotId ${beforeShotId} was not found in any storyboard plan. Next: read the plan with look_at_canvas and pass an existing shotId.`, { field: "beforeShotId" });
    }
  }
  const previous = planId ? await readOperationAllowMissing(operations.read, projectId, planId) : undefined;
  const current = previous && previous.sourceDocumentId === input.origin?.sourceDocument?.documentId
    ? previous
    : planId && beforeShotId && input.origin?.sourceDocument
      ? ({ projectId, operationId: planId, sourceDocumentId: input.origin.sourceDocument.documentId, state: "draft" } as GenerationOperation)
      : undefined;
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
    return ctx.extendedReceipt(current, shots, namesReceipt, beforeShotId ? undefined : `Added to plan ${current.operationId}, which this request already drafted, instead of starting a second plan. ${addShotsGuidance(current.operationId)}`, beforeShotId);
  }
  // The top-level candidate must match the first shot at sealing.
  const candidate = shots[0]!.candidate;
  const authored = Array.isArray(params.shots) ? params.shots : [];
  const entries = single ? [{ params, candidate }] : authored.length
    ? shots.map((shot, i) => ({ shotId: shot.shotId, params: (authored[i] ?? {}) as Record<string, unknown>, candidate: shot.candidate }))
    : [];
  const saved = await persistCreatedDraft({
    operations, saveDocumentPlan: (project, source, id, rows, target, turn) =>
      ctx.documentPlans.saveDocumentPlan(project, source, id, rows, target, turn, input.editReader),
    operationId, projectId, candidate, ...(multi || single?.storyboard ? { shots } : {}), planShots: shots, now: ctx.now(), origin: input.origin,
    storyboardTarget: input.storyboardTarget, turnId: input.turnId, cardHidden: params.cardHidden === true,
    policySnapshot: input.approvalPolicy, namesReceipt,
    deviations: declaredDefaultDeviations(entries, ctx.deps.defaultModelForTaskKind, input.modelNames),
    anchorsOnly: !!multi && multi.shots.every((shot) => shot.role === "anchor"),
  });
  return input.editReader && !input.origin?.sourceDocument ? { ...saved, ...newDraftReceipt(operationId, shots) } : saved;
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
  const beforeShotId = typeof params.beforeShotId === "string" && params.beforeShotId.trim() ? params.beforeShotId.trim() : undefined;
  const result = await ctx.admitDraftShots(
    lease.projectId, { shots: params.shots }, ctx.deps.registry, entry => { resolvedNames.push(entry); }, current.shots,
  );
  if (!result) refuseArgument("Adding to a plan needs the new shots.");
  return ctx.extendedReceipt(current, result.shots, {
    ...(resolvedNames.length ? { modelNamesResolved: resolvedNames } : {}),
    ...result.receipt,
  }, undefined, beforeShotId);
}

async function handlePresentOperation(
  ctx: PlanningCallContext,
  input: PlanningInput,
  lease: ProjectLeaseV2,
  operationId: string,
  bindings?: AddressedPresentation,
): Promise<unknown> {
  // `generate` 动词：把草稿摆到用户面前。草稿一字不动，只让报价卡可投影；点头/花钱仍是用户在卡上的动作。
  // The durable owner validates lifecycle and preserves prior execution evidence.
  // 2026-09-22 上午这里有一条「被 × 过的 operationId 不许再 present」的拒绝。当天下午用户改窄了裁决 D：
  // × 收回的是**这一次出价**，不是那份计划——对同一份草稿再 `generate` 就是重新出价，必须放行。
  // 2026-10-27：`shotIds` 原样交给 Run 主人，摆哪几镜只在 `presentGenerationPlan` 按出价账算（不点名 = 最近一张卡上还没定的，
  // 一镜不剩就拒）；这里不预解析。回执的 `shots` 就是这一次出价摆的镜。
  const operation = await ctx.deps.operations.present(lease.projectId, operationId, ctx.now(), input.params.shotIds, input.storyboardTarget, input.approvalPolicy, ...(bindings ? [bindings] as const : []));
  const shots = shotsOnOffer(operation);
  return { operation, taskRef: generationTaskReference(operation.operationId), shots, nextAction: "await_user" };
}

async function arrangeShots(ctx: PlanningCallContext, input: PlanningInput, lease: ProjectLeaseV2, arrangement: ShotArrangement) {
  const { projectId } = lease;
  const { operations, requestRenderer } = ctx.deps;
  if (!requestRenderer) refuseArgument("This session has no storyboard surface to arrange shots.");
  const target = input.storyboardTarget;
  const namedIds = [
    ...(arrangement.arrange.remove ?? []),
    ...(arrangement.arrange.move ? [arrangement.arrange.move.shotId] : []),
    ...(arrangement.arrange.duplicate ? [arrangement.arrange.duplicate] : []),
  ];
  let designId = arrangement.operationId;
  let documentId = target?.sourceDocumentId;
  if (designId && !documentId) {
    const stored = await readOperationAllowMissing(operations.read, projectId, designId);
    documentId = stored?.sourceDocumentId;
  }
  if (!designId || !documentId) {
    const docs = await requestRenderer("storyboard.has-design", {
      projectId, inspectTargets: true, documentId: target?.sourceDocumentId, designId: designId ?? target?.designId,
    }, 15_000);
    if (!Array.isArray(docs)) refuseArgument("Could not verify which storyboard plan owns these shots. Next: call look_at_canvas and retry with operationId.");
    const rows = (docs as ShotAddress[]).filter((row) =>
      row.sourceDocumentId
      && (!target || (row.sourceDocumentId === target.sourceDocumentId && (!target.designId || target.designId === row.operationId)))
      && (!designId || row.operationId === designId),
    );
    const matching = namedIds.length
      ? rows.filter((row) => namedIds.includes(row.shotId))
      : rows;
    const plans = new Map<string, string>();
    for (const row of matching.length ? matching : rows) {
      if (row.sourceDocumentId) plans.set(row.operationId, row.sourceDocumentId);
    }
    if (plans.size === 0) refuseArgument("No matching storyboard plan was found. Next: call look_at_canvas to see the current plan and shot ids.");
    if (plans.size > 1) {
      refuseArgument(`These shots belong to multiple plans. Next: add operationId ${[...plans.keys()].join(" or ")}.`, { field: "operationId" });
    }
    const [[onlyDesignId, onlyDocumentId]] = [...plans.entries()];
    designId = onlyDesignId;
    documentId = onlyDocumentId;
  }
  const current = await readOperationAllowMissing(operations.read, projectId, designId);
  return ctx.documentPlans.arrangeDocumentPlan(projectId, documentId, designId, arrangement.arrange, current, input.editReader);
}

async function reviseShots(ctx: PlanningCallContext, input: PlanningInput, lease: ProjectLeaseV2, revision: ShotRevision) {
  const { projectId } = lease, { operations, requestRenderer } = ctx.deps;
  return applyShotRevision(projectId, revision, input.storyboardTarget, ctx.deps, async (params, sourceDocumentId, stage, addresses) => {
    const { operationId } = params;
    const current = await readOperationAllowMissing(operations.read, projectId, operationId);
    if (current && current.sourceDocumentId !== sourceDocumentId) refuseArgument("Stale plan address. Next: read the project again.");
    if (current && current.state !== "draft") refuseArgument(`${operationId} was approved as a whole and no longer takes changes. Next: use add_shots with operationId "new".`);
    if (sourceDocumentId) {
      await patchStoryboardAuthoring({ sourceDocumentId, editReader: input.editReader, turnId: desktopEditTurn(input, lease)?.turnId },
        params, projectId, operationId, ctx.resolvePatchReferences, ctx.deps.resolveStoryboardReferenceUrl, requestRenderer, ctx.deps, stage);
    } else if (current) await handlePlanPatchOperation(ctx, current, { ...input, params }, lease, operationId, stage, addresses);
    else refuseArgument("The draft no longer exists. Next: read the project again.");
  }, input.editReader);
}

async function handlePlanPatchOperation(
  ctx: PlanningCallContext,
  current: GenerationOperation,
  input: PlanningInput,
  lease: ProjectLeaseV2,
  operationId: string,
  stage?: DraftStage,
  addresses?: ShotAddress[],
): Promise<unknown> {
  const { params } = input;
  return executeCanvasPlanPatchBatch({
    current, stage, addresses, editReader: input.editReader,
    params,
    projectId: lease.projectId,
    operationId,
    now: ctx.now,
    registry: ctx.deps.registry,
    videoModelCandidates: ctx.deps.videoModelCandidates,
    defaultModelForTaskKind: ctx.deps.defaultModelForTaskKind,
    resolvePatchReferences: ctx.resolvePatchReferences,
    resolveAsset: assetId => ctx.deps.resolveAssetReferenceIdentity?.(lease.projectId, assetId),
    applyPatch: (patch, now, shotId, envelope, verify) =>
      ctx.deps.operations.patch(lease.projectId, operationId, patch, now, shotId, input.storyboardTarget, envelope, verify),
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
  // 过了期还没人答的那一份批不了了：同样先撤掉，再按它盖的那几镜重封重问。不撤，这份草稿就再也要不到确认。
  let base = current;
  let decision = resolveGateScope(base, params.shotIds);
  const lapsed = decision.kind === "reuse" && base.authorization?.status === "waiting"
    && Date.parse(base.authorization.envelope.expiresAt) <= Date.parse(ctx.now());
  const asked = lapsed && decision.kind === "reuse" ? decision.scope : params.shotIds;
  if (decision.kind === "abandon-then-seal" || lapsed) {
    if (!ctx.deps.operations.abandonWaitingAuthorization) throw Object.assign(new Error("generation_scope_invalid"), { code: "generation_scope_invalid" });
    base = await ctx.deps.operations.abandonWaitingAuthorization(lease.projectId, operationId, ctx.now()) as typeof current;
    decision = resolveGateScope(base, asked);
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
  // 到期时间只有一个：封好的那份授权自己的。它也印进签了名的卡片内容，现算一个「此刻 + 10 分钟」会让同一份授权再问一次就对不上。
  const expiresAt = sealed.authorization?.envelope.expiresAt ?? new Date(Date.parse(ctx.now()) + 10 * 60 * 1000).toISOString();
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
  addressed?: AddressedPresentation,
): Promise<unknown> {
  const { params } = input;
  const docResult = await dispatchDocumentAuthoringCapability({
    capability: input.capability,
    operationId,
    current,
    resolveDocumentId: async () => addressed?.sourceDocumentId ?? ctx.documentPlans.resolveDesignDocument(lease.projectId, operationId, input.storyboardTarget),
    preview: (sourceDocumentId) => ctx.documentPlans.previewDocumentPlan(lease.projectId, sourceDocumentId, operationId, current),
    present: (sourceDocumentId) => presentStoryboardAuthoring(sourceDocumentId, lease.projectId, operationId, params.shotIds,
      ctx.deps.requestRendererDecision, addressed?.presentationTargets, addressed?.excludedShotIds, desktopEditTurn(input, lease)),
    patch: (sourceDocumentId) => patchStoryboardAuthoring(
      { sourceDocumentId, editReader: input.editReader, turnId: desktopEditTurn(input, lease)?.turnId }, params, lease.projectId, operationId, ctx.resolvePatchReferences, ctx.deps.resolveStoryboardReferenceUrl, ctx.deps.requestRenderer, ctx.deps),
  });
  if (docResult !== undefined) return docResult;
  if (!current) throw new GenerationOperationNotFoundError();
  switch (input.capability) {
    case "extend":
      return handleExtendOperation(ctx, current, lease, params);
    case "present":
      return handlePresentOperation(ctx, input, lease, operationId, addressed);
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
export function planningForCall(deps: GenerationPlanningCallDependencies, documentPlans: DocumentPlansAuthoring, reader: PlanningInput["editReader"]) {
  const now = deps.now ?? (() => new Date().toISOString());
  const contractFor = (candidate: PlanCandidate, projectId: string) => compileCandidateContract(deps, candidate, projectId);
  const resolvePatchReferences = (projectId: string, value: unknown) => resolvePatchReferencesFor(deps, projectId, value);
  /** 文稿由分镜表接收并读回实时方案，画布由原 Run 追加。两条路都保留原方案编号。 */
  const extendedReceipt = async (operation: GenerationOperation, shots: readonly GenerationOperationDraftShot[], names: DraftNamesReceipt, note?: string, beforeShotId?: string) => {
    const receipt = { taskRef: generationTaskReference(operation.operationId), nextAction: draftContinuationNextAction(names), ...names, ...(note ? { note } : {}) };
    if (!operation.sourceDocumentId) return { ...receipt, operation: await deps.operations.append(operation, shots, now()),
      ...(reader ? newDraftReceipt(operation.operationId, shots) : {}) };
    const extended = await documentPlans.extendDocumentPlan(operation, shots, reader, beforeShotId);
    // Numbering follows the live table, which may already contain hand-added shots.
    const assigned = new Map(shots.map((shot, index) => [shot.shotId, extended.storyboardExtended.added[index]!.id]));
    const adjustments = names.adjustments?.map(item => item.shotId
      ? { ...item, shotId: assigned.get(item.shotId) ?? item.shotId } : item);
    const notes = [note, unsavedTitleNote(shots)].filter(Boolean);
    return { ...receipt, ...extended, ...(notes.length ? { note: notes.join(" ") } : {}), ...(adjustments ? { adjustments } : {}) };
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
    if (input.capability === "plan" && input.params.arrange) {
      return arrangeShots(ctx, input, input.lease, shotArrangementSchema.parse({ operation: "patch", ...input.params }));
    }
    if (input.capability === "plan" && Array.isArray(input.params.items)) {
      return reviseShots(ctx, input, input.lease, shotRevisionSchema.parse({ operation: "patch", ...input.params }));
    }
    const addressed = input.capability === "present" && inDesktopLane(input)
      ? await addressPresentation(input.lease.projectId, input.params, input.storyboardTarget, deps) : undefined;
    const supplied = typeof input.params.operationId === "string" ? input.params.operationId.trim() : "";
    if (input.capability === "present" && !addressed && !supplied) refuseArgument("Name the plan or its current canvas cards.", { field: "operationId" });
    const operationId = addressed?.operationId ?? (supplied || `op-${crypto.randomUUID()}`);
    const prepared = addressed?.shotIds ? { ...input, params: { ...input.params, operationId, shotIds: addressed.shotIds } } : input;
    if (input.capability === "create") return handleCreateOperation(ctx, input, input.lease, operationId);
    const stored = await readOperationAllowMissing(deps.operations.read, input.lease.projectId, operationId);
    if (addressed && (stored ? stored.sourceDocumentId !== addressed.sourceDocumentId : !addressed.sourceDocumentId))
      refuseArgument("The card no longer belongs to this plan. Check the canvas again.", { field: "shotIds" });
    if (addressed?.shotIds && input.checkPresentation) {
      const blocked = await input.checkPresentation(operationId, addressed.shotIds);
      if (blocked) return { blockedPresentation: blocked };
    }
    // 文稿预览读编辑器正本，不用首批 Run 清理旧镜头。改稿和补镜只核各自目标镜，preview、gate_request 等读点共用整稿清理。
    if (!stored || input.capability === "plan" || input.capability === "extend" || (stored.sourceDocumentId && input.capability === "preview")) {
      return dispatchOperationCapability(ctx, prepared, input.lease, operationId, stored, [], addressed);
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
    return dispatchOperationCapability(ctx, prepared, input.lease, operationId, normalizedDraft.operation as typeof stored, normalizedDraft.clearedParameters, addressed);
  };
}
