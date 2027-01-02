// 创作者自己那台 ComfyUI 的只读出口：查一单的历史、取它的产物。只认会话里填的那个地址，不跟跳转。
import { randomUUID, createHash } from "node:crypto";
import { BoundedCache } from "../shared/boundedCache";
import { logError } from "../logging/logger";
import type { IntegrationSession } from "./integrationSession";
import { hasComfyOutputEvidence, hasObservedComfyCompletion, isComfyOutputAction, type CertificationOperationRecord } from "./types";
import type { ComfyRecoveryReason } from "../shared/integrationContract";
import { submissionRevision, type OperationLedger } from "./operationLedger";
import { isTerminalIntegrationStage } from "./integrationSessionTerminal";
import { readComfyCertificationHistory, type ComfyHistoryEvidence } from "../catalog/comfyuiLocal";
import { hardenedFetch } from "../hardenedFetch";
import { isJsonRecord } from "../jsonUtils";
import type { ComfyProductionRunnerDependencies } from "./comfyuiConnector";

/** The server has not given us a result. Once it has, import errors must not enable resubmission. */
export class ComfyHistoryUndeterminedError extends Error {}
export class ComfyRecoveryConnectionChangedError extends Error {}
export class ComfyPromptNotFoundError extends Error {}

export function comfyOrigin(address: string | undefined): { baseUrl: string; origin: string } {
  const baseUrl = String(address || "http://127.0.0.1:8188").trim().replace(/\/+$/, "");
  const parsed = parseUrl(baseUrl, "comfy_origin_invalid");
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("comfy_origin_invalid");
  }
  return { baseUrl, origin: parsed.origin };
}

function parseUrl(url: string, code: string): URL {
  try {
    return new URL(url);
  } catch {
    throw new Error(code);
  }
}

type ComfyHistoryResult = Awaited<ReturnType<ComfyProductionRunnerDependencies["readHistory"]>> & { notFound?: true; evidence?: ComfyHistoryEvidence };

export function comfyHistoryOf(address: string | undefined): Pick<ComfyProductionRunnerDependencies, "readView"> & {
  readHistory: (promptId: string) => Promise<ComfyHistoryResult>;
} {
  const target = comfyOrigin(address);
  return {
    readHistory: async (promptId) => {
      const url = parseUrl(`${target.baseUrl}/history/${encodeURIComponent(promptId)}`, "comfy_url_invalid");
      const fetched = await hardenedFetch(url.toString(), {
        allowRedirect: false,
        maxBytes: 8 * 1024 * 1024,
        allowContentTypes: ["application/json", "text/json", "text/plain"],
      });
      let raw: unknown;
      try {
        raw = JSON.parse(fetched.bytes.toString("utf8"));
      } catch {
        throw new Error("comfy_history_invalid_response");
      }
      if (isJsonRecord(raw) && Object.keys(raw).length === 0) return { status: "queued", notFound: true };
      const entry = isJsonRecord(raw) ? raw[promptId] : undefined;
      if (!isJsonRecord(entry)) throw new Error("comfy_history_invalid_response");
      const { response: record, evidence } = readComfyCertificationHistory(raw, target.baseUrl, promptId);
      if (record.error) return { status: "failed", error: record.error };
      if (!evidence) return { status: "queued" };
      const outputs = ([
        ["image_url", "image/*"], ["video_url", "video/*"], ["model_url", "model/gltf-binary"],
      ] as const).flatMap(([key, contentType]) => {
        const url = record[key];
        return typeof url === "string" && url.trim() ? [{ url, contentType }] : [];
      });
      return { status: "succeeded", outputs, evidence };
    },
    readView: async (url) => {
      const parsed = parseUrl(url, "comfy_view_url_invalid");
      if (parsed.origin !== target.origin) throw new Error("comfy_view_origin_mismatch");
      const fetched = await hardenedFetch(parsed.toString(), {
        allowRedirect: false,
        maxBytes: 25 * 1024 * 1024,
        allowContentTypes: ["image/", "video/", "audio/", "model/", "application/octet-stream"],
      });
      return { bytes: fetched.bytes, contentType: fetched.contentType };
    },
  };
}

/** Only a positive membership result proves the same prompt is still queued or running. */
async function comfyPromptInQueue(address: string | undefined, promptId: string): Promise<boolean> {
  const target = comfyOrigin(address);
  const response = await hardenedFetch(`${target.baseUrl}/queue`, {
    allowRedirect: false,
    maxBytes: 8 * 1024 * 1024,
    allowContentTypes: ["application/json", "text/json", "text/plain"],
  });
  const queue: unknown = JSON.parse(response.bytes.toString("utf8"));
  if (!isJsonRecord(queue)) throw new Error("comfy_queue_invalid_response");
  const rows = [queue.queue_pending, queue.queue_running];
  if (!rows.every((group): group is unknown[][] => Array.isArray(group)
    && group.every((row: unknown) => Array.isArray(row) && typeof row[1] === "string" && row[1].length > 0))) {
    throw new Error("comfy_queue_invalid_response");
  }
  return rows.some((group) => group.some((row) => row[1] === promptId));
}

/** A queue miss between two clean history misses avoids treating a completion race as absence. */
export async function observeComfyPrompt(address: string | undefined, id: string, history = comfyHistoryOf(address)): Promise<ComfyHistoryResult> {
  try {
    const first = await history.readHistory(id);
    if (first.status === "succeeded" || first.status === "failed") return first;
    if (await comfyPromptInQueue(address, id)) throw new ComfyHistoryUndeterminedError("comfy_previous_running");
    if (first.notFound) {
      const second = await history.readHistory(id);
      if (second.notFound || second.status === "succeeded" || second.status === "failed") return second;
    }
  } catch (cause) {
    if (cause instanceof ComfyHistoryUndeterminedError) throw cause;
    throw new ComfyHistoryUndeterminedError("comfy_history_unavailable", { cause });
  }
  throw new ComfyHistoryUndeterminedError("comfy_history_incomplete");
}

export type ComfyRetryBilling = "local" | "partner" | "unknown";

export type ComfyHistoryObservation = {
  code: ComfyRecoveryReason;
  canRetry: boolean;
  retryBilling?: ComfyRetryBilling;
  recovered?: IntegrationSession["childRunRef"];
  recoveryRunId?: string;
  previousComfyBaseUrl?: string;
  previousResultCompleted?: true;
  retryGroup?: readonly CertificationOperationRecord[];
};

const RECOVERY_PRIORITY: readonly ComfyRecoveryReason[] = [
  "comfy_previous_finished",
  "comfy_previous_not_found_local",
  "comfy_previous_unknown",
  "comfy_previous_partner",
  "comfy_certification_recovery_required",
  "comfy_previous_connection_changed",
  "comfy_previous_import_failed",
  "comfy_previous_result_unavailable",
  "comfy_previous_running",
];

export class ComfyHistoryRecovery {
  private readonly active = new Set<string>();
  private readonly offers = new BoundedCache<string, {
    sessionId: string; sessionRevision: number; runId: string; revision: number; promptId: string; baseUrl?: string;
  }>({ maxEntries: 100 });

  private readonly retryOffers = new BoundedCache<string, {
    token: string; revision: number; configDigest: string; runId: string; promptId?: string;
    code: ComfyRecoveryReason; retryBilling: ComfyRetryBilling; previousResultCompleted?: true;
    operations: ReturnType<typeof submissionRevision>[];
  }>({ maxEntries: 100 });

  constructor(private readonly deps: {
    findSession: (owner: IntegrationSession["ownerClientId"], runId: string) => IntegrationSession | undefined;
    isActive: (id: string) => boolean;
    isOperationActive?: (runId: string) => boolean;
    getOperation: (runId: string) => CertificationOperationRecord | undefined;
    getUnresolved: (root: string) => CertificationOperationRecord[];
    recover: (session: IntegrationSession, operation: CertificationOperationRecord) => Promise<boolean>;
    billing: (session: IntegrationSession) => Promise<ComfyRetryBilling> | undefined;
  }) {}

  private async retryBilling(session: IntegrationSession): Promise<ComfyRetryBilling> {
    return (await this.deps.billing(session)) ?? "unknown";
  }

  private mergeObservation(
    current: ComfyHistoryObservation | undefined,
    next: ComfyHistoryObservation,
  ): ComfyHistoryObservation {
    if (!current) return next;
    return RECOVERY_PRIORITY.indexOf(next.code) > RECOVERY_PRIORITY.indexOf(current.code) ? next : current;
  }

  async observePrior(session: IntegrationSession, operations: readonly CertificationOperationRecord[]) {
    let outcome: ComfyHistoryObservation | undefined;
    for (const operation of [...operations].reverse()) {
      const observed = await this.observe(session, operation);
      if (observed.recovered) return observed;
      outcome = this.mergeObservation(outcome, observed);
    }
    if (!outcome) return { code: "comfy_previous_finished" as const, canRetry: false };
    if (!outcome.canRetry) return outcome;
    const remaining = operations.length ? this.deps.getUnresolved(operations[0].lineageRootVendorKey) : [];
    return remaining.length ? { ...outcome, retryGroup: remaining } : { code: "comfy_previous_finished" as const, canRetry: false };
  }

  async observe(session: IntegrationSession, operation: CertificationOperationRecord): Promise<ComfyHistoryObservation> {
    const completed = hasObservedComfyCompletion(operation);
    const currentBaseUrl = comfyOrigin(session.config.baseUrl).baseUrl;
    const previous = this.deps.findSession(session.ownerClientId, operation.runId);
    const runningLocally = this.active.has(operation.runId)
      || Boolean(previous && this.deps.isActive(previous.id))
      || Boolean(this.deps.isOperationActive?.(operation.runId));
    if (runningLocally) {
      const previousComfyBaseUrl = previous ? comfyOrigin(previous.config.baseUrl).baseUrl : undefined;
      return {
        code: completed ? "comfy_previous_import_failed" : "comfy_previous_running",
        canRetry: false,
        recoveryRunId: operation.runId,
        ...(previousComfyBaseUrl ? { previousComfyBaseUrl } : {}),
        ...(completed && { previousResultCompleted: true as const }),
      };
    }
    if (!previous?.startIdempotencyKey) {
      if (!completed && operation.remoteTaskId && await comfyPromptInQueue(currentBaseUrl, operation.remoteTaskId).catch(() => false)) {
        return { code: "comfy_previous_running", canRetry: false, recoveryRunId: operation.runId };
      }
      const billing = await this.retryBilling(session);
      const code = completed ? "comfy_previous_result_unavailable"
        : billing === "partner" ? "comfy_previous_partner" : "comfy_previous_unknown";
      return {
        code, canRetry: true, retryBilling: billing, recoveryRunId: operation.runId,
        ...(completed && { previousResultCompleted: true as const }),
      };
    }
    const previousComfyBaseUrl = comfyOrigin(previous.config.baseUrl).baseUrl;
    const connectionChanged = previousComfyBaseUrl !== currentBaseUrl;
    const receipt = { recoveryRunId: operation.runId, previousComfyBaseUrl, ...(completed && { previousResultCompleted: true as const }) };
    const comparable = (config: IntegrationSession["config"]) => createHash("sha256").update(JSON.stringify([
      config.workflow, config.uiWorkflow, config.workflowBinding, config.workflowEnumOptions, config.name,
    ])).digest("hex");
    const sameWorkflow = !connectionChanged && comparable(previous.config) === comparable(session.config) && (!session.config.modelKey
      || previous.config.modelKey === session.config.modelKey
      || Object.values(operation.modeOperations).some((mode) => mode.modelKey === session.config.modelKey));
    this.active.add(operation.runId);
    try {
      if (await this.deps.recover(previous, operation)) {
        const saved = this.deps.getOperation(operation.runId);
        return { code: "comfy_previous_finished", canRetry: false, previousComfyBaseUrl,
          recovered: sameWorkflow && saved?.settledResult?.ok === true ? saved.childRunRef : undefined };
      }
    } catch (error) {
      logError("onboarding", "comfy-history-recovery-unavailable", error, { sessionId: previous.id });
      const current = this.deps.getOperation(operation.runId);
      const previousResultCompleted = completed || hasObservedComfyCompletion(current);
      const fact = { ...receipt, ...(previousResultCompleted && { previousResultCompleted: true as const }) };
      if (!previousResultCompleted && error instanceof ComfyHistoryUndeterminedError && error.message === "comfy_previous_running") {
        return { code: "comfy_previous_running", canRetry: false, ...fact };
      }
      const billing = await this.retryBilling(session);
      if (error instanceof ComfyRecoveryConnectionChangedError || connectionChanged) {
        return { code: "comfy_previous_connection_changed", canRetry: true, retryBilling: billing, ...fact };
      }
      if (error instanceof ComfyPromptNotFoundError) {
        if (previousResultCompleted) return { code: "comfy_previous_result_unavailable", canRetry: true, retryBilling: billing, ...fact };
        if (hasComfyOutputEvidence(operation) || hasComfyOutputEvidence(current)) {
          return { code: "comfy_certification_recovery_required", canRetry: true, retryBilling: billing, ...fact };
        }
        const code = billing === "local" ? "comfy_previous_not_found_local"
          : billing === "partner" ? "comfy_previous_partner" : "comfy_previous_unknown";
        return { code, canRetry: true, retryBilling: billing, ...fact };
      }
      return {
        code: previousResultCompleted ? "comfy_previous_import_failed" : "comfy_certification_recovery_required",
        canRetry: true, retryBilling: billing, ...fact,
      };
    } finally {
      this.active.delete(operation.runId);
    }
    const billing = await this.retryBilling(session);
    const code = connectionChanged ? "comfy_previous_connection_changed"
      : completed ? "comfy_previous_result_unavailable"
        : billing === "partner" ? "comfy_previous_partner" : "comfy_previous_unknown";
    return { code, canRetry: true, retryBilling: billing, ...receipt };
  }

  bind(session: IntegrationSession, observed: Omit<ComfyHistoryObservation, "canRetry">) {
    const { code, recoveryRunId, previousComfyBaseUrl, previousResultCompleted, retryBilling } = observed;
    this.clearRetry(session.id);
    const projection = {
      blockingReason: { code },
      previousComfyBaseUrl,
      previousResultCompleted,
      ...(retryBilling ? { comfyRetryBilling: retryBilling } : {}),
    };
    const operation = recoveryRunId ? this.deps.getOperation(recoveryRunId) : undefined;
    const hasRetryGroup = Boolean(observed.retryGroup?.length && this.retryGroupExists(observed.retryGroup));
    const hasReceipt = Boolean(operation?.remoteTaskId);
    if (!hasRetryGroup && !hasReceipt) return projection;
    const comfyRecoveryToken = randomUUID();
    if (hasRetryGroup && observed.retryGroup) {
      this.retryOffers.set(session.id, {
        token: comfyRecoveryToken,
        revision: session.revision,
        configDigest: session.configDigest,
        runId: operation?.runId ?? observed.retryGroup[0].runId,
        promptId: operation?.remoteTaskId,
        code,
        retryBilling: retryBilling ?? "unknown",
        previousResultCompleted,
        operations: observed.retryGroup.map(submissionRevision),
      });
    }
    if (hasReceipt && operation) {
      this.offers.set(comfyRecoveryToken, {
        sessionId: session.id,
        sessionRevision: session.revision,
        runId: operation.runId,
        revision: operation.revision,
        promptId: operation.remoteTaskId!,
        baseUrl: previousComfyBaseUrl,
      });
    }
    return { ...projection, comfyRecoveryToken };
  }

  async recoverReceipt(session: IntegrationSession, token: string): Promise<ComfyHistoryObservation> {
    const offer = this.offers.get(token);
    this.offers.delete(token);
    this.clearRetry(session.id);
    if (!offer || offer.sessionId !== session.id || offer.sessionRevision !== session.revision) {
      return { code: "comfy_recovery_receipt_changed", canRetry: false };
    }
    const operation = this.deps.getOperation(offer.runId);
    if (!operation || operation.revision !== offer.revision || operation.remoteTaskId !== offer.promptId) {
      return { code: "comfy_recovery_receipt_changed", canRetry: false, previousComfyBaseUrl: offer.baseUrl };
    }
    const group = this.deps.getUnresolved(operation.lineageRootVendorKey);
    let outcome = await this.observe(session, operation);
    if (outcome.recovered || !outcome.canRetry) return outcome;
    for (const peer of group) {
      if (peer.runId === operation.runId) continue;
      const peerObserved = await this.observe(session, peer);
      if (peerObserved.recovered) return peerObserved;
      outcome = this.mergeObservation(outcome, peerObserved);
      if (!outcome.canRetry && outcome.code !== "comfy_previous_finished") return outcome;
    }
    const remaining = this.deps.getUnresolved(operation.lineageRootVendorKey);
    if (!remaining.length) return { code: "comfy_previous_finished", canRetry: false };
    return outcome.canRetry ? { ...outcome, retryGroup: remaining } : outcome;
  }

  takeRetry(session: IntegrationSession, token: string | undefined) {
    const offer = this.retryOffers.get(session.id);
    if (!offer || offer.token !== token || offer.revision !== session.revision || offer.configDigest !== session.configDigest) return undefined;
    this.retryOffers.delete(session.id);
    if (token) this.offers.delete(token);
    return this.retryGroupExists(offer.operations) ? offer : undefined;
  }

  retryStillMatches(offer: NonNullable<ReturnType<ComfyHistoryRecovery["takeRetry"]>>, observed: ComfyHistoryObservation): boolean {
    return observed.canRetry
      && observed.code === offer.code
      && observed.recoveryRunId === offer.runId
      && observed.retryBilling === offer.retryBilling
      && observed.previousResultCompleted === offer.previousResultCompleted
      && this.deps.getOperation(offer.runId)?.remoteTaskId === offer.promptId
      && JSON.stringify(offer.operations) === JSON.stringify(observed.retryGroup?.map(submissionRevision));
  }

  private retryGroupExists(group: readonly Pick<CertificationOperationRecord, "runId">[]): boolean {
    return group.length > 0 && group.every(({ runId }) => this.deps.getOperation(runId) !== undefined);
  }

  clearRetry(sessionId: string): void {
    this.retryOffers.delete(sessionId);
  }
}

export function matchesComfyRunId(sessionId: string, runId: string): boolean {
  const prefix = `integration-${sessionId}-`;
  return runId.startsWith(prefix) && runId.length === prefix.length + 24 && /^[a-f0-9]{24}$/.test(runId.slice(-24));
}

/** 同一条连接上，比这张新单早、还没结局的，就是点头重跑时带上确认过的旧单（重启前后同规矩）。 */
export function earlierUnresolvedComfyRunIds(
  ledger: OperationLedger | undefined,
  completed: CertificationOperationRecord,
): string[] {
  if (!ledger) return [];
  const unresolvedIds = new Set(ledger.unresolvedAtRoot(completed.lineageRootVendorKey).map((item) => item.runId));
  const operations = ledger.snapshot().operations;
  const completedIndex = operations.findIndex((item) => item.runId === completed.runId);
  const completedAt = Date.parse(completed.createdAt);
  return operations
    .filter((item, index) => item.runId !== completed.runId
      && unresolvedIds.has(item.runId)
      && (completedIndex >= 0 ? index < completedIndex : Date.parse(item.createdAt) <= completedAt))
    .map((item) => item.runId);
}

export const COMFY_SUPERSEDED_REASON_CODE = "outcome_unknown_rerun_confirmed";

/**
 * 确认重跑的新单做完后，用现成结案路收掉更早的未结旧单（settled + ok:false + superseded），
 * 保持 0.26.0 账本格式完全兼容、单号与时间原样保留；若旧单在重跑期间已被观察到出片/完成，
 * 绝不覆写成失败，原样留给它自己的「再存一次」；旧会话收到 cancelled 而不是 failed。
 */
export function supersedePriorComfyOperations(input: {
  ledger: OperationLedger | undefined;
  priorRunIds: readonly string[];
  completingSessionId: string;
  sessions: IntegrationSession[];
  submissionOf: (session: IntegrationSession) => CertificationOperationRecord | undefined;
  now: string;
}): string[] {
  const { ledger, priorRunIds, completingSessionId, sessions, submissionOf, now } = input;
  if (!ledger || !priorRunIds.length) return [];
  const closedIds = new Set<string>();
  for (const runId of priorRunIds) {
    let latest = ledger.getByRunId(runId);
    if (!latest || ["finalized", "cancelled", "superseded"].includes(latest.checkpoint)) continue;
    if (hasObservedComfyCompletion(latest) || hasComfyOutputEvidence(latest)
      || Object.values(latest.modeOperations).some((mode) => isComfyOutputAction(mode.userAction) || mode.settledResult?.ok === true)) {
      continue;
    }
    for (const mode of Object.values(latest.modeOperations)) {
      if (!["submitting", "submitted", "unknown"].includes(mode.submissionState)) continue;
      latest = ledger.markSettled(latest.runId, {
        operationKey: mode.operationKey,
        expectedRevision: latest.revision,
        result: {
          ok: false,
          taskKind: mode.taskKind,
          errorCategory: "unknown",
          reasonCode: COMFY_SUPERSEDED_REASON_CODE,
        },
        now,
      });
    }
    ledger.markCheckpoint(latest.runId, { checkpoint: "superseded", expectedRevision: latest.revision, now });
    closedIds.add(latest.runId);
  }
  if (!closedIds.size) return [];
  const retiredSessionIds: string[] = [];
  for (const entry of sessions) {
    if (entry.id === completingSessionId || entry.kind !== "comfyui-workflow" || isTerminalIntegrationStage(entry.stage)) continue;
    const linked = submissionOf(entry);
    if (!linked || !closedIds.has(linked.runId)) continue;
    entry.stage = "cancelled";
    entry.blockingReason = undefined;
    entry.revision += 1;
    entry.updatedAt = now;
    retiredSessionIds.push(entry.id);
  }
  return retiredSessionIds;
}
