// 创作者自己那台 ComfyUI 的只读出口：查一单的历史、取它的产物。只认会话里填的那个地址，不跟跳转。
import { randomUUID, createHash } from "node:crypto";
import { BoundedCache } from "../shared/boundedCache";
import { logError } from "../logging/logger";
import type { IntegrationSession } from "./integrationSession";
import type { CertificationOperationRecord } from "./types";
import { comfyuiHistoryTransform } from "../catalog/comfyuiLocal";
import { hardenedFetch } from "../hardenedFetch";
import { isJsonRecord } from "../jsonUtils";
import type { ComfyProductionRunnerDependencies } from "./comfyuiConnector";

/** The server has not given us a result. Once it has, import errors must not enable resubmission. */
export class ComfyHistoryUndeterminedError extends Error {}
export class ComfyRecoveryConnectionChangedError extends Error {}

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

export function comfyHistoryOf(address: string | undefined): Pick<ComfyProductionRunnerDependencies, "readHistory" | "readView"> {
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
      const entry = isJsonRecord(raw) ? raw[promptId] : undefined;
      if (!isJsonRecord(entry)) return { status: "queued" };
      const normalized = comfyuiHistoryTransform(entry, { baseUrl: target.baseUrl });
      const record = isJsonRecord(normalized) ? normalized : {};
      const status = isJsonRecord(entry.status) ? entry.status : {};
      if (status.status_str === "error" && typeof record.error === "string") return { status: "failed", error: record.error };
      const outputs = ([
        ["image_url", "image/*"], ["video_url", "video/*"], ["model_url", "model/gltf-binary"],
      ] as const).flatMap(([key, contentType]) => {
        const url = record[key];
        return typeof url === "string" && url.trim() ? [{ url, contentType }] : [];
      });
      // A job can complete with no usable artifact. It is still an accepted
      // result and must not unlock another submission.
      return outputs.length || record.status === "succeeded"
        ? { status: "succeeded", outputs } : { status: "queued" };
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
export async function comfyPromptInQueue(address: string | undefined, promptId: string): Promise<boolean> {
  const target = comfyOrigin(address);
  const response = await hardenedFetch(`${target.baseUrl}/queue`, {
    allowRedirect: false,
    maxBytes: 8 * 1024 * 1024,
    allowContentTypes: ["application/json", "text/json", "text/plain"],
  });
  const queue = JSON.parse(response.bytes.toString("utf8")) as { queue_pending?: unknown; queue_running?: unknown };
  return [queue.queue_pending, queue.queue_running].some((rows) =>
    Array.isArray(rows) && rows.some((row: unknown) => Array.isArray(row) && row[1] === promptId));
}

export type ComfyHistoryObservation = {
  code: string;
  canRetry: boolean;
  recovered?: IntegrationSession["childRunRef"];
  recoveryRunId?: string;
  previousComfyBaseUrl?: string;
};

export class ComfyHistoryRecovery {
  private readonly active = new Set<string>();
  private readonly offers = new BoundedCache<string, {
    sessionId: string; sessionRevision: number; runId: string; revision: number; promptId: string; baseUrl?: string;
  }>({ maxEntries: 100 });

  constructor(private readonly deps: {
    findSession: (owner: IntegrationSession["ownerClientId"], runId: string) => IntegrationSession | undefined;
    isActive: (id: string) => boolean;
    getOperation: (runId: string) => CertificationOperationRecord | undefined;
    recover: (session: IntegrationSession, operation: CertificationOperationRecord) => Promise<boolean>;
    billing: (session: IntegrationSession) => Promise<"local" | "partner" | "unknown"> | undefined;
  }) {}

  async observePrior(session: IntegrationSession, operations: readonly CertificationOperationRecord[]) {
    let outcome: ComfyHistoryObservation = {
      code: "comfy_previous_finished", canRetry: false,
    };
    const priority = ["comfy_previous_finished", "comfy_previous_unknown", "comfy_previous_partner",
      "comfy_previous_running", "comfy_previous_import_failed", "comfy_previous_connection_changed", "comfy_certification_recovery_required"];
    for (const operation of [...operations].reverse()) {
      const observed = await this.observe(session, operation);
      if (observed.recovered) return observed;
      if (priority.indexOf(observed.code) > priority.indexOf(outcome.code)) outcome = observed;
    }
    return outcome;
  }

  async observe(session: IntegrationSession, operation: CertificationOperationRecord): Promise<ComfyHistoryObservation> {
    const previous = this.deps.findSession(session.ownerClientId, operation.runId);
    if (!previous?.startIdempotencyKey) {
      return { code: "comfy_certification_recovery_required", canRetry: false };
    }
    const previousComfyBaseUrl = comfyOrigin(previous.config.baseUrl).baseUrl;
    const receipt = { recoveryRunId: operation.runId, previousComfyBaseUrl };
    if (this.deps.isActive(previous.id) || this.active.has(operation.runId)) {
      return { code: "comfy_previous_running", canRetry: false, ...receipt };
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
        return { code: "comfy_previous_finished", canRetry: false, previousComfyBaseUrl, recovered: sameWorkflow && previous.stage === "completed" ? previous.childRunRef : undefined };
      }
    } catch (error) {
      if (error instanceof ComfyHistoryUndeterminedError && error.message === "comfy_previous_running") {
        return { code: "comfy_previous_running", canRetry: false, ...receipt };
      }
      logError("onboarding", "comfy-history-recovery-unavailable", error, { sessionId: previous.id });
      if (error instanceof ComfyRecoveryConnectionChangedError) {
        return { code: "comfy_previous_connection_changed", canRetry: false, previousComfyBaseUrl };
      }
      if (!(error instanceof ComfyHistoryUndeterminedError)) {
        return { code: "comfy_previous_import_failed", canRetry: false, ...receipt };
      }
    } finally {
      this.active.delete(operation.runId);
    }
    const billing = await this.deps.billing(previous);
    return { code: billing === "partner" ? "comfy_previous_partner" : "comfy_previous_unknown", canRetry: true, previousComfyBaseUrl };
  }
  bind(session: IntegrationSession, observed: Pick<ComfyHistoryObservation, "code" | "recoveryRunId" | "previousComfyBaseUrl">) {
    const { code, recoveryRunId, previousComfyBaseUrl } = observed;
    const operation = recoveryRunId && this.deps.getOperation(recoveryRunId);
    if (!operation || !operation.remoteTaskId) return { blockingReason: { code }, previousComfyBaseUrl };
    const comfyRecoveryToken = randomUUID();
    this.offers.set(comfyRecoveryToken, { sessionId: session.id, sessionRevision: session.revision,
      runId: operation.runId, revision: operation.revision, promptId: operation.remoteTaskId, baseUrl: previousComfyBaseUrl });
    return { blockingReason: { code }, previousComfyBaseUrl, comfyRecoveryToken };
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
    return this.observe(session, operation);
  }
}
