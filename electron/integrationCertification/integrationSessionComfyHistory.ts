// 创作者自己那台 ComfyUI 的只读出口：查一单的历史、取它的产物。只认会话里填的那个地址，不跟跳转。
import { randomUUID, createHash } from "node:crypto";
import { BoundedCache } from "../shared/boundedCache";
import { logError } from "../logging/logger";
import type { IntegrationSession } from "./integrationSession";
import { hasComfyOutputEvidence, hasObservedComfyCompletion, type CertificationOperationRecord } from "./types";
import type { ComfyRecoveryReason } from "../shared/integrationContract";
import { submissionRevision } from "./operationLedger";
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

export type ComfyHistoryObservation = {
  code: ComfyRecoveryReason;
  canRetry: boolean;
  recovered?: IntegrationSession["childRunRef"];
  recoveryRunId?: string;
  previousComfyBaseUrl?: string;
  previousResultCompleted?: true;
  retryGroup?: readonly CertificationOperationRecord[];
};

export class ComfyHistoryRecovery {
  private readonly active = new Set<string>();
  private readonly offers = new BoundedCache<string, {
    sessionId: string; sessionRevision: number; runId: string; revision: number; promptId: string; baseUrl?: string;
  }>({ maxEntries: 100 });

  private readonly retryOffers = new BoundedCache<string, {
    token: string; revision: number; configDigest: string; runId: string; promptId: string;
    code: ComfyRecoveryReason;
    operations: ReturnType<typeof submissionRevision>[];
  }>({ maxEntries: 100 });

  constructor(private readonly deps: {
    findSession: (owner: IntegrationSession["ownerClientId"], runId: string) => IntegrationSession | undefined;
    isActive: (id: string) => boolean;
    getOperation: (runId: string) => CertificationOperationRecord | undefined;
    getUnresolved: (root: string) => CertificationOperationRecord[];
    recover: (session: IntegrationSession, operation: CertificationOperationRecord) => Promise<boolean>;
    billing: (session: IntegrationSession) => Promise<"local" | "partner" | "unknown"> | undefined;
  }) {}

  async observePrior(session: IntegrationSession, operations: readonly CertificationOperationRecord[]) {
    let outcome: ComfyHistoryObservation | undefined;
    const priority: ComfyRecoveryReason[] = ["comfy_previous_finished", "comfy_previous_not_found_local", "comfy_previous_unknown", "comfy_previous_partner",
      "comfy_previous_running", "comfy_previous_import_failed", "comfy_previous_result_unavailable", "comfy_previous_connection_changed", "comfy_certification_recovery_required"];
    for (const operation of [...operations].reverse()) {
      const observed = await this.observe(session, operation);
      if (observed.recovered) return observed;
      if (!outcome || priority.indexOf(observed.code) > priority.indexOf(outcome.code)) outcome = observed;
    }
    return outcome?.canRetry ? { ...outcome, retryGroup: operations } : outcome ?? { code: "comfy_previous_finished", canRetry: false };
  }

  async observe(session: IntegrationSession, operation: CertificationOperationRecord): Promise<ComfyHistoryObservation> {
    const previous = this.deps.findSession(session.ownerClientId, operation.runId);
    if (!previous?.startIdempotencyKey) {
      return { code: "comfy_certification_recovery_required", canRetry: false };
    }
    const previousComfyBaseUrl = comfyOrigin(previous.config.baseUrl).baseUrl;
    const completed = hasObservedComfyCompletion(operation);
    const receipt = { recoveryRunId: operation.runId, previousComfyBaseUrl, ...(completed && { previousResultCompleted: true as const }) };
    if (this.deps.isActive(previous.id) || this.active.has(operation.runId)) {
      return { code: completed ? "comfy_previous_import_failed" : "comfy_previous_running", canRetry: false, ...receipt };
    }
    const comparable = (config: IntegrationSession["config"]) => createHash("sha256").update(JSON.stringify([
      config.workflow, config.uiWorkflow, config.workflowBinding, config.workflowEnumOptions, config.name,
    ])).digest("hex");
    const sameWorkflow = previousComfyBaseUrl === comfyOrigin(session.config.baseUrl).baseUrl && comparable(previous.config) === comparable(session.config) && (!session.config.modelKey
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
      if (error instanceof ComfyRecoveryConnectionChangedError) {
        return { code: "comfy_previous_connection_changed", canRetry: false, ...fact };
      }
      if (error instanceof ComfyPromptNotFoundError) {
        if (previousResultCompleted) return { code: "comfy_previous_result_unavailable", canRetry: false, ...fact };
        if (hasComfyOutputEvidence(operation) || hasComfyOutputEvidence(current)) {
          return { code: "comfy_certification_recovery_required", canRetry: false, ...fact };
        }
        const billing = await this.deps.billing(session);
        const code = billing === "local" ? "comfy_previous_not_found_local"
          : billing === "partner" ? "comfy_previous_partner" : "comfy_previous_unknown";
        return { code, canRetry: true, ...fact };
      }
      return { code: previousResultCompleted ? "comfy_previous_import_failed" : "comfy_certification_recovery_required", canRetry: false, ...fact };
    } finally {
      this.active.delete(operation.runId);
    }
    return { code: "comfy_certification_recovery_required", canRetry: false, ...receipt };
  }
  bind(session: IntegrationSession, observed: Omit<ComfyHistoryObservation, "canRetry">) {
    const { code, recoveryRunId, previousComfyBaseUrl, previousResultCompleted } = observed;
    this.clearRetry(session.id);
    const projection = { blockingReason: { code }, previousComfyBaseUrl, previousResultCompleted };
    const operation = recoveryRunId && this.deps.getOperation(recoveryRunId);
    if (!operation || !operation.remoteTaskId) return projection;
    const comfyRecoveryToken = randomUUID();
    if (observed.retryGroup) {
      if (previousResultCompleted || !this.retryGroupHasNoOutputEvidence(observed.retryGroup)) {
        return { ...projection, blockingReason: { code: "comfy_certification_recovery_required" } };
      }
      this.retryOffers.set(session.id, {
        token: comfyRecoveryToken, revision: session.revision, configDigest: session.configDigest,
        runId: operation.runId, promptId: operation.remoteTaskId, code, operations: observed.retryGroup.map(submissionRevision),
      });
      return { ...projection, comfyRecoveryToken };
    }
    this.offers.set(comfyRecoveryToken, { sessionId: session.id, sessionRevision: session.revision,
      runId: operation.runId, revision: operation.revision, promptId: operation.remoteTaskId, baseUrl: previousComfyBaseUrl });
    return { ...projection, comfyRecoveryToken };
  }

  async recoverReceipt(session: IntegrationSession, token: string): Promise<ComfyHistoryObservation> {
    const offer = this.offers.get(token);
    if (!offer || offer.sessionId !== session.id || offer.sessionRevision !== session.revision) {
      return { code: "comfy_recovery_receipt_changed", canRetry: false };
    }
    this.offers.delete(token);
    const operation = this.deps.getOperation(offer.runId);
    if (!operation || operation.revision !== offer.revision || operation.remoteTaskId !== offer.promptId) {
      return { code: "comfy_recovery_receipt_changed", canRetry: false, previousComfyBaseUrl: offer.baseUrl };
    }
    const group = this.deps.getUnresolved(operation.lineageRootVendorKey);
    const observed = await this.observe(session, operation);
    if (!observed.canRetry) return observed;
    for (const peer of group) {
      if (peer.runId !== operation.runId && !await this.peerIsMissing(session, peer)) {
        return { ...observed, code: "comfy_retry_group_pending", canRetry: false };
      }
    }
    return { ...observed, retryGroup: group };
  }

  /** Read siblings only for the retry gate. A save action still owns just its displayed receipt. */
  private async peerIsMissing(session: IntegrationSession, peer: CertificationOperationRecord): Promise<boolean> {
    if (hasComfyOutputEvidence(peer)) return false;
    const previous = this.deps.findSession(session.ownerClientId, peer.runId);
    if (!previous || !peer.remoteTaskId || this.deps.isActive(previous.id) || this.active.has(peer.runId)) return false;
    if (comfyOrigin(previous.config.baseUrl).baseUrl !== comfyOrigin(session.config.baseUrl).baseUrl) return false;
    const result = await observeComfyPrompt(previous.config.baseUrl, peer.remoteTaskId).catch(() => undefined);
    return result?.notFound === true && this.deps.getOperation(peer.runId)?.revision === peer.revision;
  }

  takeRetry(session: IntegrationSession, token: string | undefined) {
    const offer = this.retryOffers.get(session.id);
    if (!offer || offer.token !== token || offer.revision !== session.revision || offer.configDigest !== session.configDigest) return undefined;
    this.retryOffers.delete(session.id);
    return this.retryGroupHasNoOutputEvidence(offer.operations) ? offer : undefined;
  }

  retryStillMatches(offer: NonNullable<ReturnType<ComfyHistoryRecovery["takeRetry"]>>, observed: ComfyHistoryObservation): boolean {
    return observed.canRetry && observed.code === offer.code && observed.recoveryRunId === offer.runId
      && !observed.previousResultCompleted && this.retryGroupHasNoOutputEvidence(offer.operations)
      && this.deps.getOperation(offer.runId)?.remoteTaskId === offer.promptId
      && JSON.stringify(offer.operations) === JSON.stringify(observed.retryGroup?.map(submissionRevision));
  }

  private retryGroupHasNoOutputEvidence(group: readonly Pick<CertificationOperationRecord, "runId">[]): boolean {
    return group.length > 0 && group.every(({ runId }) => {
      const current = this.deps.getOperation(runId);
      return current !== undefined && !hasComfyOutputEvidence(current);
    });
  }

  clearRetry(sessionId: string): void {
    this.retryOffers.delete(sessionId);
  }
}
