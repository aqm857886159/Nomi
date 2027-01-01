import { explainedRefusalOf, PreSendError } from "../shared/generationDefiniteSendRefusal";
import { matchNomiErrorCode, nomiErrorParams, PRE_SEND_REASON_CODES } from "../shared/nomiErrorCodes";
import crypto from "node:crypto";
import { DispatchConsentLapsedError } from "../shared/productionDispatchConsent";
import { queuedForProvider, resumeProviderQueue } from "../productionRun/providerSubmissionQueue";
import { markProviderRejected, SubmissionNotDispatchedError } from "../productionRun/submissionOutbox";
import type { ProductionRunRepository } from "../productionRun/productionRunRepository";
import type { ProductionGenerationSubmission } from "../productionRun/productionGenerationSubmission";
import { blockingReason, latestJob } from "./canvasShotResult";
import { canvasProviderId, type CanvasTaskResult } from "./canvasTransportProvider";
import { canvasCandidate, canvasPolicy, consentedDraft } from "./canvasShotRunApi";
import { consentTerms, modelKeyOf, requestOfRun } from "./canvasShotApproval";
import { assertCanvasPrice, type CanvasPrice } from "./canvasApprovedSubmit";
import { authorizationGateForJob } from "../shared/productionSpendAuthority";
import type { TaskRequest } from "../taskTypes";
import { canvasRunIdFor, markCanvasRunOpen } from "../productionRun/canvasShotRunIndex";
import type { ProductionRunService } from "../productionRun/productionRunService";
import { markInterruptedSingleShotUnknown } from "../productionRun/singleShotRunLifecycle";
import type { SpendQuoteInput } from "../shared/contracts/spendQuote";
import { productionJobPhase } from "../shared/productionShotPhase";

import { logWarn } from "../logging/logger";
import type { MainProcessDecision } from "./approvalReceipt";
import { ContractCompilationError } from "./executionContract";
import {
  currentPresentation,
  handOverOfCanvasRun,
  IN_APP_AGENT_POLICY_SURFACE,
  latestHandOver,
} from "../shared/productionGenerationPresentation";
import type { CanvasShotGesture } from "./appIntegrationCanvasShot";
import type {
  GenerationHandOverFailure,
  GenerationHandOverSettlement,
  ProductionJob,
  ProductionRun,
  RunCommand,
} from "../productionRun/productionRunTypes";
import { currentShotAttempt, hasUnresolvedShotSubmission, jobEndedAfterProviderAnswer, jobEndedBeforeAcceptance, latestJobForShot } from "../shared/productionShotJobs";
import { canvasShotClaimCommandId } from "../shared/productionRunCommandId";
import { decideShotClaim } from "../shared/decideShotClaim";
import { approvalRow, dispatchScopeHash, linkCandidateSnapshot, linkedDigest, type CanvasApprovalRow, type CanvasApprovalStore } from "./canvasBatchApproval";
import type { readCanvasProjectIdentity } from "./canvasShotRunApi";
import { readCanvasNodeScopeFromRecord, readCanvasScopeStampFromRecord, type CanvasScopeStamp } from "../shared/canvas/canvasNodeScopeSnapshot";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";
import type { CanvasConsentShot } from "./appIntegrationCanvasShot";
import { withCanvasBeforeSend } from "./canvasTransportProvider";

export type CanvasHandOverLink = { runId: string; shotId: string };

export type ConsentEnd =
  | Readonly<{ outcome: "withdrawn"; by: "removed" | "user_closed" | "user_wrote" | "stopped" }>
  | Readonly<{ outcome: "not_sent"; failure?: GenerationHandOverFailure }>;

const NOMI_CODE = /^[a-z][a-z0-9_]{2,63}$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function coded(message: string, code: string, reason: string): Error {
  return Object.assign(new Error(message), { code, reason });
}

/** 这个画布单镜 Run 是替哪个制作 Run 的哪一镜交的（建同意时记在来历里）。 */
export function handOverLinkOf(run: ProductionRun | null | undefined): CanvasHandOverLink | undefined {
  const link = run?.origin.handOverOf;
  return link && text(link.runId) && text(link.shotId)
    ? { runId: text(link.runId), shotId: text(link.shotId) }
    : undefined;
}

/** 节点绑着的制作镜头（Agent 起草落到画布上的那一镜）：请求里带着它。 */
export function boundShotOf(extras: Record<string, unknown> | undefined): CanvasHandOverLink | undefined {
  const runId = text(extras?.productionRunId);
  const shotId = text(extras?.productionShotId);
  return runId && shotId ? { runId, shotId } : undefined;
}

/**
 * 交出去的那一镜为什么没发出去（Nomi 自己的语义码，不是供应商原话）：参数 / 提示词 / 参考被拒的去节点里改（供应商当场明确拒绝、
 * 合同编译口拒了某个参数、3D-BOX 预演没就绪），别的可以再试一次。
 */
export function handOverFailureOf(error: unknown, job?: ProductionJob): GenerationHandOverFailure {
  if (job?.errorCode === "provider_rejected") return { kind: "parameter_rejected", code: "provider_rejected" };
  // 发送前拒发说得出原因：组请求那一步抛的是守卫错误本身（只认 PreSendError——脚本报错那个属性不算没发出去的证据），
  // 过了提交闸 / 落了账就在消息标记里。
  const explained = explainedRefusalOf(error);
  const typed = explained instanceof PreSendError ? explained : undefined;
  const tagged = [error instanceof Error ? error.message : "", job?.errorMessage ?? ""].find((text) => PRE_SEND_REASON_CODES.has(matchNomiErrorCode(text) ?? ""));
  const reasonCode = typed?.refusalCode ?? (tagged ? matchNomiErrorCode(tagged) : null);
  if (reasonCode) {
    const params = typed?.refusalParams ?? nomiErrorParams(tagged ?? "");
    return { kind: "not_sent", code: reasonCode, ...(Object.keys(params).length ? { params: { ...params } } : {}) };
  }
  if (error instanceof ContractCompilationError && error.rejection) {
    return {
      kind: "parameter_rejected",
      code: NOMI_CODE.test(error.rejection.code) ? error.rejection.code : "parameter_rejected",
    };
  }
  const raw =
    error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : (error instanceof Error && error.message === "generation_reference_scope_changed"
        ? "generation_reference_scope_changed"
        : job?.errorCode);
  const reason = error && typeof error === "object" ? (error as { reason?: unknown }).reason : undefined;
  if (raw === "node_generation_in_flight" && reason === "resend_confirmation_required") {
    return { kind: "not_sent", code: reason };
  }
  if ((raw === "generation_input_changed" && error instanceof Error && error.message === "generation_requote_required")
    || (job?.errorCode === "provider_not_reached" && job.errorMessage === "generation_requote_required")) {
    return { kind: "not_sent", code: "generation_requote_required" };
  }
  if (raw === "generation_reference_scope_changed") {
    return { kind: "not_sent", code: "generation_reference_scope_changed" };
  }
  if (raw === "production_shot_claimed" && reason === "needs_reconcile")
    return { kind: "not_sent", code: "node_needs_reconcile" };
  if (raw === "production_shot_claimed" && reason === "in_flight")
    return { kind: "not_sent", code: "node_generation_in_flight" };
  const code = raw && NOMI_CODE.test(raw) ? raw : "not_sent";
  return { kind: code === "director_preview_blocked" ? "parameter_rejected" : "not_sent", code };
}

export type ExecuteOn = (
  projectId: string,
  runId: string,
  build: (current: ProductionRun) => Omit<RunCommand, "expectedRevision"> | null,
) => void;

export function claimBoundProductionShot(input: {
  projectId: string;
  bound: CanvasHandOverLink | undefined;
  canvasRunId: string;
  executeOn: ExecuteOn;
  now: () => string;
}): void {
  const { projectId, bound, canvasRunId, executeOn, now } = input;
  if (!projectId || !bound) return;
  executeOn(projectId, bound.runId, (current) => {
    const decision = decideShotClaim(current, bound.shotId, "canvas", { canvasRunId });
    if (!decision.granted)
      throw coded(`production_shot_claimed: ${decision.reason}`, "production_shot_claimed", decision.reason);
    if (decision.holder !== "canvas" || decision.reason === "canvas_claimed") return null;
    return {
      commandId: canvasShotClaimCommandId(
        bound.runId,
        bound.shotId,
        currentShotAttempt(current, bound.shotId),
        canvasRunId,
      ),
      type: "shot.claim",
      payload: { shotId: bound.shotId, by: "canvas", canvasRunId },
      issuedAt: now(),
    };
  });
}

export function recordHandOverBindings(input: {
  projectId: string;
  shots: readonly CanvasConsentShot[];
  runIds: readonly string[];
  executeOn: ExecuteOn;
  now: () => string;
}): void {
  const { projectId, shots, runIds, executeOn, now } = input;
  const byRun = new Map<string, Array<{ shotId: string; canvasRunId: string; nodeId: string }>>();
  shots.forEach((shot, index) => {
    if (!shot.production) return;
    const productionRunId = text(shot.production.runId);
    byRun.set(productionRunId, [
      ...(byRun.get(productionRunId) ?? []),
      { shotId: text(shot.production.shotId), canvasRunId: runIds[index], nodeId: shot.nodeId },
    ]);
  });
  for (const [productionRunId, bindings] of byRun) {
    let found = false;
    executeOn(projectId, productionRunId, () => {
      found = true;
      return {
        commandId: `canvas-handover-bind:${crypto.createHash("sha256").update(JSON.stringify(bindings)).digest("hex").slice(0, 32)}`,
        type: "generation.handover.bind",
        payload: { bindings },
        issuedAt: now(),
      };
    });
    if (!found)
      throw coded(`canvas_handover_missing: ${productionRunId}`, "canvas_handover_missing", "handover_missing");
  }
}

export function writeBackHandOver(input: {
  projectId: string;
  link: CanvasHandOverLink | undefined;
  canvasRunId: string;
  settlement: Omit<GenerationHandOverSettlement, "at">;
  executeOn: ExecuteOn;
  now: () => string;
}): void {
  const { projectId, link, canvasRunId, settlement, executeOn, now } = input;
  if (!link) return;
  try {
    executeOn(projectId, link.runId, (current) => {
      const handOver = handOverOfCanvasRun(current.generationPlan, canvasRunId)?.handOver;
      if (!handOver || handOver.shotId !== link.shotId || handOver.settled) return null;
      return {
        commandId: `canvas-handover-settle:${canvasRunId}`,
        type: "generation.handover.settle",
        payload: { shotId: link.shotId, canvasRunId, ...settlement },
        issuedAt: now(),
      };
    });
  } catch (error) {
    logWarn("production-run", "canvas-handover-settle-failed", { runId: canvasRunId }, error);
  }
}

export function settleFromRun(input: {
  projectId: string;
  link: CanvasHandOverLink | undefined;
  canvasRunId: string;
  shotId?: string;
  error: unknown;
  readRun: (projectId: string, runId: string) => ProductionRun | null;
  writeBack: (input: {
    projectId: string;
    link: CanvasHandOverLink | undefined;
    canvasRunId: string;
    settlement: Omit<GenerationHandOverSettlement, "at">;
    now: () => string;
  }) => void;
  now: () => string;
}): void {
  const { projectId, link, canvasRunId, error, readRun, writeBack, now } = input;
  if (!link) return;
  const run = readRun(projectId, canvasRunId);
  const job = run ? latestJobForShot(run, input.shotId) : undefined;
  writeBack({
    projectId,
    link,
    canvasRunId,
    // 确定结束在受理之前 = 没交到；确定结束在供应商答复之后（答了、本机没落下）= 交到了；其余拿不出证据 = 结果未知。
    settlement:
      !job && run && hasUnresolvedShotSubmission(run, input.shotId)
        ? { outcome: "unknown" }
        : !job || jobEndedBeforeAcceptance(job)
          ? { outcome: "not_sent", failure: handOverFailureOf(error, job) }
          : jobEndedAfterProviderAnswer(job)
            ? { outcome: "accepted" }
            : { outcome: "unknown" },
    now,
  });
}

export function decisionFor(input: {
  projectId: string;
  link: CanvasHandOverLink | undefined;
  canvasRunId: string;
  gesture: CanvasShotGesture;
  readRun: (projectId: string, runId: string) => ProductionRun | null;
}): MainProcessDecision {
  const { projectId, link, canvasRunId, gesture, readRun } = input;
  if (!link) return { kind: "gesture", ...gesture };
  const presentation = currentPresentation(readRun(projectId, link.runId)?.generationPlan);
  const handOver = latestHandOver(presentation, link.shotId);
  if (!presentation || !handOver || handOver.canvasRunId !== canvasRunId || handOver.settled) {
    throw coded(`canvas_handover_missing: ${canvasRunId}`, "canvas_handover_missing", "handover_missing");
  }
  if (handOver.by === "gesture") return { kind: "gesture", ...gesture };
  if (presentation.policySnapshot?.mode !== "direct") {
    throw coded(`generation_policy_not_direct: ${canvasRunId}`, "generation_policy_not_direct", "policy_not_direct");
  }
  return { kind: "policy", policyMode: "project", policySurface: IN_APP_AGENT_POLICY_SURFACE };
}

/**
 * Snapshot semantic node/handover state before upload so beforeSend aborts only on real scope drift.
 * Disk may still hold the original state, match dispatch, or have flushed an intermediate save.
 * Only renderer capture order can prove that a differing save predates dispatch.
 */
export function createCanvasScopeGuard(input: {
  projectId: string;
  nodeId: string;
  dispatchedNodeSnapshot?: string | null;
  dispatchedScopeStamp?: CanvasScopeStamp | null;
  initialRecord: WorkspaceProjectRecordV2 | null;
  link: CanvasHandOverLink | undefined;
  readProject: (projectId: string) => WorkspaceProjectRecordV2 | null;
  readRun: (projectId: string, runId: string) => ProductionRun | null;
}): () => void {
  const diskBaseline = readCanvasNodeScopeFromRecord(input.initialRecord, input.nodeId);
  const initialScopeStamp = readCanvasScopeStampFromRecord(input.initialRecord);
  const dispatchedScopeStamp = input.dispatchedScopeStamp;
  const dispatchedSnapshot =
    typeof input.dispatchedNodeSnapshot === "string" && input.dispatchedNodeSnapshot.length > 0
      ? input.dispatchedNodeSnapshot
      : diskBaseline.status === "present"
        ? diskBaseline.snapshot
        : null;
  const initialLinkSnapshot = input.link
    ? linkCandidateSnapshot(input.readRun(input.projectId, input.link.runId), input.link.shotId)
    : null;
  return () => {
    const currentRecord = input.readProject(input.projectId);
    if (!currentRecord) throw coded("generation_reference_scope_changed", "generation_reference_scope_changed", "scope_changed");
    if (dispatchedSnapshot !== null) {
      const currentDisk = readCanvasNodeScopeFromRecord(currentRecord, input.nodeId);
      if (currentDisk.status !== "unavailable") {
        const matchesDispatched = currentDisk.status === "present" && currentDisk.snapshot === dispatchedSnapshot;
        const unchangedPreFlushDisk =
          diskBaseline.status === currentDisk.status
          && (diskBaseline.status !== "present" || (currentDisk.status === "present" && currentDisk.snapshot === diskBaseline.snapshot));
        if (!matchesDispatched && !unchangedPreFlushDisk) {
          const currentScopeStamp = readCanvasScopeStampFromRecord(currentRecord);
          const intermediateFlush = Boolean(
            dispatchedScopeStamp && currentScopeStamp
            && currentScopeStamp.epoch === dispatchedScopeStamp.epoch
            && currentScopeStamp.seq < dispatchedScopeStamp.seq
            && (initialScopeStamp?.epoch !== currentScopeStamp.epoch || currentScopeStamp.seq > initialScopeStamp.seq),
          );
          if (!intermediateFlush) {
            throw coded("generation_reference_scope_changed", "generation_reference_scope_changed", "scope_changed");
          }
        }
      }
    }
    if (input.link && initialLinkSnapshot !== null) {
      const currentLinkSnapshot = linkCandidateSnapshot(input.readRun(input.projectId, input.link.runId), input.link.shotId);
      if (currentLinkSnapshot !== initialLinkSnapshot) {
        throw coded("generation_reference_scope_changed", "generation_reference_scope_changed", "scope_changed");
      }
    }
  };
}

/** Run `work` with the canvas/Run reference-scope guard bound to `beforeSend`. */
export function withCanvasScopeGuard<T>(
  input: Parameters<typeof createCanvasScopeGuard>[0] & { run: ProductionRun; quote: (input: SpendQuoteInput) => CanvasPrice },
  work: () => Promise<T>,
): Promise<T> {
  // 首发和排队恢复都从这份作业自己的批准信封取价，绝不按恢复时的新价补批。
  const { run, quote } = input;
  const job = latestJob(run);
  const maximum = job && authorizationGateForJob(run, job)?.authorizationEnvelope.jobs.find((row) => row.jobId === job.jobId)?.price?.maximum;
  const wire = requestOfRun(run);
  const scope = createCanvasScopeGuard(input);
  return withCanvasBeforeSend((charge) => {
    // 付费闸给的是实际选中的目录行；上传完再检查原合同和画布。无已知价仍沿用原授权规则。
    if (!charge) scope();
    const approved = run.generationPlan?.contract?.parameters.dispatchQuote as CanvasPrice | undefined;
    if (!approved && maximum == null) return;
    const actual = charge ?? (wire && { vendorKey: wire.vendor, modelKey: modelKeyOf(wire.request), request: wire.request as TaskRequest });
    if (actual) assertCanvasPrice(approved ?? { known: true, amount: maximum! }, quote(actual), Boolean(currentPresentation(run.generationPlan)));
  }, work);
}

export function closeExpiredProviderQueue(
  repository: ProductionRunRepository,
  projectId: string,
  runId: string,
  error: unknown,
  now: () => string,
): ProductionRun | null {
  const run = repository.read(projectId, runId);
  const job = run && latestJob(run);
  if (!run || !job || !queuedForProvider(job)) return run;
  // 批次在封收据之前就已记作排队。确定没发出去时要关掉这一笔，重启才不会替用户再发。
  if (error instanceof SubmissionNotDispatchedError || (error instanceof DispatchConsentLapsedError && job.jobId === error.jobId)) {
    return markProviderRejected(repository, run, job, error.message, now());
  }
  return run;
}

/** Resume a persisted provider-queued canvas shot after restart or handoff without losing scope checks. */
export function createCanvasProviderQueueResumer<Project extends { record: WorkspaceProjectRecordV2; projectRoot: string }>(deps: {
  repository: () => ProductionRunRepository;
  identity: (projectId: string) => Project;
  submissionFor: (project: Project) => ProductionGenerationSubmission;
  approvals: CanvasApprovalStore;
  quote: (input: SpendQuoteInput) => CanvasPrice;
  readProject: (projectId: string) => WorkspaceProjectRecordV2 | null;
  nodesInFlight: Map<string, Set<string>>;
  executeOn: ExecuteOn;
  settle: (projectId: string, projectRoot: string, runId: string, job: ProductionJob | undefined) => void;
  observe: (submission: ProductionGenerationSubmission, projectId: string, runId: string) => void;
  now: () => string;
}) {
  const resuming = new Set<string>();
  return function resumeQueuedCanvas(run: ProductionRun): void {
    const { projectId, runId } = run;
    const nodeId = run.origin.nodeId;
    const key = `${projectId}\u0000${runId}`;
    if (!nodeId || resuming.has(key) || deps.nodesInFlight.get(`${projectId}\u0000${nodeId}`)?.has(runId)) return;
    const project = deps.identity(projectId);
    const submission = deps.submissionFor(project);
    const link = handOverLinkOf(run);
    const expected = run.generationPlan?.contract?.parameters.dispatchScopeHash;
    const scope = readCanvasNodeScopeFromRecord(project.record, nodeId);
    const recordFailure = (error: unknown) => settleFromRun({
      projectId, link, canvasRunId: runId, error, readRun: deps.repository().read,
      writeBack: (wb) => writeBackHandOver({ ...wb, executeOn: deps.executeOn }), now: deps.now,
    });
    const batchId = run.origin.canvasBatchId;
    const card = batchId ? deps.approvals.read(projectId, batchId) : undefined;
    const row = card?.rows.find(item => item.runId === runId);
    const lapsed = batchId && (!row || row.nodeId !== nodeId || card?.cancelRequested || !expected
      || row.linkedDigest !== linkedDigest(row, deps.repository().read, projectId));
    if (lapsed || scope.status === "missing" || (expected && (scope.status !== "present" || dispatchScopeHash(scope.snapshot) !== expected))) {
      const job = latestJob(run);
      const error = coded("generation_reference_scope_changed", "generation_reference_scope_changed", "scope_changed");
      if (job) markProviderRejected(deps.repository(), run, job, error.message, deps.now());
      recordFailure(error);
      deps.settle(projectId, project.projectRoot, runId, job);
      return;
    }
    resuming.add(key);
    void withCanvasScopeGuard({
      projectId, nodeId, initialRecord: project.record, link, run, quote: deps.quote,
      readProject: deps.readProject, readRun: deps.repository().read,
    }, () => resumeProviderQueue(deps.repository(), submission, run)).then((started) => {
      if (!started) return;
      writeBackHandOver({ projectId, link, canvasRunId: runId, settlement: { outcome: "accepted" }, executeOn: deps.executeOn, now: deps.now });
      deps.observe(submission, projectId, runId);
    }).catch((error) => {
      const after = closeExpiredProviderQueue(deps.repository(), projectId, runId, error, deps.now);
      if (after && !blockingReason(after)) deps.settle(projectId, project.projectRoot, runId, latestJob(after));
      recordFailure(error);
      logWarn("production-run", "canvas-queue-stopped", { runId }, error);
    }).finally(() => resuming.delete(key));
  };
}

/** Batch-card consent creation and withdrawal for canvas shots (single owner with handover bindings). */
export function createCanvasConsentLifecycle(deps: {
  owners: Map<string, { projectId: string; senderId: number }>;
  approvals: CanvasApprovalStore;
  identity: (projectId: string) => ReturnType<typeof readCanvasProjectIdentity>;
  resolveProjectRoot: (projectId: string) => string | null;
  repository: () => ProductionRunRepository;
  service: Pick<ProductionRunService, "createGenerationDraft">;
  quote: (input: SpendQuoteInput) => CanvasPrice;
  executeOn: ExecuteOn;
  onConsentFailed: (projectId: string, runId: string) => void;
  now: () => string;
}) {
  function withdrawConsent(projectId: string, runId: string, end: ConsentEnd): boolean {
    deps.owners.delete(runId);
    const by = end.outcome === "withdrawn" ? end.by : "stopped";
    let withdrawn: ProductionRun | undefined;
    try {
      deps.executeOn(projectId, runId, (run) => {
        withdrawn = undefined;
        if (!consentedDraft(run)) return null;
        withdrawn = run;
        return by === "removed"
          ? {
              commandId: `canvas-consent-remove:${runId}`,
              type: "generation.shot.remove",
              payload: { shotId: run.generationPlan!.candidate.candidateId },
              issuedAt: deps.now(),
            }
          : {
              commandId: `canvas-consent-withdraw:${runId}:${by}`,
              type: "generation.withdraw",
              payload: { reason: by },
              issuedAt: deps.now(),
            };
      });
    } catch (error) {
      withdrawn = undefined;
      logWarn("production-run", "canvas-consent-withdraw-failed", { runId }, error);
    }
    if (withdrawn) {
      writeBackHandOver({
        projectId,
        link: handOverLinkOf(withdrawn),
        canvasRunId: runId,
        settlement:
          end.outcome === "withdrawn"
            ? { outcome: "withdrawn", withdrawnBy: end.by }
            : { outcome: "not_sent", failure: end.failure ?? { kind: "not_sent", code: "canvas_consent_withdrawn" } },
        executeOn: deps.executeOn,
        now: deps.now,
      });
    }
    return Boolean(withdrawn);
  }

  /**
   * 批量卡上点了确认：卡上列出的每一镜各建一个单镜 Run，点头的那一份请求和价就写在里面，出价开着 = 用户同意了这一份。
   * 什么都还没交、没批、没花钱；轮到它时 `submit` 批、交的就是这一份。返回每一镜的 Run 号（与运行记录号一一对应）。
   */
  function consent(input: { projectId: string; shots: readonly CanvasConsentShot[]; senderId: number; gesture?: CanvasShotGesture }): { runIds: string[] } {
    const { projectRoot, record, lease } = deps.identity(input.projectId);
    if (!input.shots.length) throw coded("canvas_consent_invalid", "canvas_consent_invalid", "invalid");
    const id = canvasRunIdFor(input.shots[0]!.runRecordId);
    const rows: CanvasApprovalRow[] = [];
    const waves = new Map<string, number>();
    const batch = new Map(input.shots.map((shot) => [shot.nodeId, canvasRunIdFor(shot.runRecordId)]));
    if (batch.size !== input.shots.length) throw coded("canvas_consent_duplicate", "canvas_consent_duplicate", "duplicate");
    // 一镜站不住就整批不开（什么都还没写）：不会开出一半同意。
    const terms = input.shots.map((shot) => consentTerms({ projectId: input.projectId, shot, batch, quote: deps.quote }));
    const runIds: string[] = [];
    try {
      for (const [index, shot] of input.shots.entries()) {
        const runId = canvasRunIdFor(shot.runRecordId);
        const { modelKey, prices } = terms[index]!;
        if (deps.repository().read(input.projectId, runId))
          throw coded(`canvas_consent_duplicate: ${runId}`, "canvas_consent_duplicate", "duplicate");
        markCanvasRunOpen(projectRoot, runId, shot.nodeId);
        const draft = deps.service.createGenerationDraft({
          operationId: runId,
          projectId: input.projectId,
          origin: {
            host: "canvas", canvasBatchId: id,
            nodeId: shot.nodeId,
            ...(shot.production
              ? { handOverOf: { runId: text(shot.production.runId), shotId: text(shot.production.shotId) } }
              : {}),
          },
          candidate: canvasCandidate(runId, shot.vendor, modelKey, shot.approved.requests[0], 1),
          policy: canvasPolicy(canvasProviderId(shot.vendor), modelKey),
        });
        runIds.push(runId);
        rows.push(approvalRow(shot, draft, prices, record, deps.repository().read, waves));
      }
      recordHandOverBindings({ projectId: input.projectId, shots: input.shots, runIds, executeOn: deps.executeOn, now: deps.now });
      deps.approvals.save({
        schemaVersion: 1, id, lease, createdAt: Date.parse(deps.now()), rows, consecutiveFailures: 0,
        senderId: input.senderId, gesture: input.gesture,
      });
      for (const runId of runIds) deps.owners.set(runId, { projectId: input.projectId, senderId: input.senderId });
    } catch (error) {
      // 一镜没开成 / 交接绑不上（出价在两步之间关了）：这一次开的同意全部收回，一镜都不交。
      for (const runId of runIds) deps.onConsentFailed(input.projectId, runId);
      throw error;
    }
    return { runIds };
  }

  return { consent, withdrawConsent };
}

/** 对一个 Run 落一条命令：并发改动让 revision 过期就重读一次再判；第二次还冲突交给调用方。`build` 回 null = 读完发现不用写。 */
export function executeOnRun(
  repository: () => ProductionRunRepository,
  projectId: string,
  runId: string,
  build: (current: ProductionRun) => Omit<RunCommand, "expectedRevision"> | null,
): void {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = repository().read(projectId, runId);
    const command = current ? build(current) : null;
    if (!current || !command) return;
    try {
      repository().execute(projectId, runId, { ...command, expectedRevision: current.revision });
      return;
    } catch (error) {
      if (attempt === 1 || !/revision conflict/i.test(error instanceof Error ? error.message : String(error)))
        throw error;
    }
  }
}

/** Hand an open canvas run to background observation or withdraw an unsubmitted consent when the renderer detaches. */
export function createCanvasRunHandoff<Project>(deps: {
  resolveProjectRoot: (projectId: string) => string | null;
  repository: () => ProductionRunRepository;
  identity: (projectId: string) => Project;
  submissionFor: (project: Project) => ProductionGenerationSubmission;
  owners: ReadonlyMap<string, unknown>;
  submitting: Map<string, Promise<CanvasTaskResult>>;
  withdrawConsent: (projectId: string, runId: string, end: ConsentEnd) => boolean;
  resumeQueuedCanvas: (run: ProductionRun) => void;
  settledOutside: (projectRoot: string, runId: string, run: ProductionRun | null) => void;
  observe: (submission: ProductionGenerationSubmission, projectId: string, runId: string) => void;
  now: () => string;
}) {
  return function handOff(projectId: string, runId: string): void {
    try {
      const projectRoot = deps.resolveProjectRoot(projectId);
      const run = deps.repository().read(projectId, runId);
      if (!projectRoot) return;
      if (consentedDraft(run) && !deps.owners.has(runId)) {
        deps.withdrawConsent(projectId, runId, { outcome: "not_sent" });
        return;
      }
      if (!run || !blockingReason(run)) {
        if (!consentedDraft(run)) deps.settledOutside(projectRoot, runId, run);
        return;
      }
      if (queuedForProvider(latestJob(run))) { deps.resumeQueuedCanvas(run); return; }
      const recovered = latestJob(run)?.providerTaskId || deps.submitting.has(`${projectId}\u0000${runId}`) ? run
        : markInterruptedSingleShotUnknown(deps.repository(), projectId, runId, deps.now, projectRoot) ?? run;
      const job = latestJob(recovered);
      if (!job?.providerTaskId || productionJobPhase(job.status) !== "generating") return;
      deps.observe(deps.submissionFor(deps.identity(projectId)), projectId, runId);
    } catch (error) {
      logWarn("production-run", "canvas-shot-handoff-failed", { runId }, error);
    }
  };
}
