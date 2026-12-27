import { explainedRefusalOf, PreSendError } from "../shared/generationDefiniteSendRefusal";
import { matchNomiErrorCode, nomiErrorParams, PRE_SEND_REASON_CODES } from "../shared/nomiErrorCodes";
import crypto from "node:crypto";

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
import { stableAuthorizationJson } from "../productionRun/productionGenerationAuthorization";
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

type ExecuteOn = (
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

function linkCandidateSnapshot(run: ProductionRun | null | undefined, shotId: string | undefined): string | null {
  if (!run || !shotId) return null;
  const shot = run.generationPlan?.shots?.find((candidate) => candidate.shotId === shotId);
  if (!shot?.candidate) return null;
  // Sibling presentation can unseal every shot. Only the seal belongs to that lifecycle.
  const { sealedContractHash: _seal, ...candidate } = shot.candidate;
  return stableAuthorizationJson(candidate);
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
  input: Parameters<typeof createCanvasScopeGuard>[0],
  work: () => Promise<T>,
): Promise<T> {
  return withCanvasBeforeSend(createCanvasScopeGuard(input), work);
}
