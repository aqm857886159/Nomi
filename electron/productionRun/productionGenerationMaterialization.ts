import { canvasResult, isCanvasProviderId } from "../capabilityCore/canvasTransportProvider";
import { firstString, isJsonRecord, readNestedRecord } from "../jsonUtils";
import { vendorFailureFacts } from "../logging/diskSafeFailure";
import { parseVendorErrorFromMessage } from "../shared/generationFailureWire";
import { encodeStructuredErrorMessage } from "../shared/vendorFailure";
import { classifyUpstreamTaskStatus } from "../shared/taskStatus";
import { isReferenceFetchRefusal } from "../shared/assets/referenceFetchRefusal";
import { taskFailureMessageFromResponse } from "../tasks/responseParsing";
import type { ProductionRunRuntimeEnvelope } from "./productionRunRuntimeEnvelope";
import { OUTPUT_RETRIEVAL_FAILED, type ProductionArtifact, type ProductionJob, type ProductionRun } from "./productionRunTypes";

export type GenerationSubmissionMaterializeResult = {
  operationId: string;
  runId: string;
  jobId: string;
  providerTaskId: string;
  artifactId?: string;
  contentHash?: string;
  nextAction: "completed";
};

export function localizedCanvasResult(providerId: string, raw: unknown) {
  return isCanvasProviderId(providerId) ? canvasResult(raw) : undefined;
}

export function isSettledTranscript(mode: string, result: ReturnType<typeof canvasResult>): boolean {
  return mode === "transcribe" && result?.kind === mode && result.status === "succeeded" && !result.assets.length
    && isJsonRecord(result.raw) && Boolean(firstString(result.raw.text, readNestedRecord(result.raw.choices, ["0", "message", "content"])));
}

export function readyJobMedia(run: ProductionRun, jobId: string): ProductionArtifact[] {
  return run.artifacts.filter(artifact => artifact.jobId === jobId && ["image", "video", "audio", "model3d"].includes(artifact.kind)
    && artifact.status === "ready" && artifact.contentHash);
}

export class GenerationMaterializationUnsupportedError extends Error {
  readonly code = "provider_materialization_unsupported" as const;

  constructor(message = "This provider has no verified output materialization path") {
    super(message);
    this.name = "GenerationMaterializationUnsupportedError";
  }
}

export class GenerationMaterializationError extends Error {
  readonly code = "materialization_failed" as const;

  constructor(message: string) {
    super(message);
    this.name = "GenerationMaterializationError";
  }
}

/**
 * 供应商说成了、产物取不回来，而且再取一次也不会不一样（#975 A2）。抛出前这一镜已经**耐久地**进了
 * needs_attention（errorCode = output_retrieval_failed）：调用方据此把它当成「已结清」而不是「还在处理」，
 * 不许下一轮再查再下。仍是 GenerationMaterializationError（code materialization_failed），既有的单镜对账照旧认得。
 */
export class GenerationOutputRetrievalFailedError extends GenerationMaterializationError {
  constructor(message: string) {
    super(message);
    this.name = "GenerationOutputRetrievalFailedError";
  }
}

// A restored Run needs the provider category and code. New poll diagnostics
// persist only the fields admitted by the disk-safe failure projection.
export function polledFailureMessage(message: string): string {
  const facts = vendorFailureFacts(parseVendorErrorFromMessage(message));
  const fallback = "供应商任务已返回失败状态";
  if (!facts) return fallback;
  const { category, httpStatus, upstreamCode, logicalCode } = facts;
  return encodeStructuredErrorMessage({ category, httpStatus, upstreamCode, logicalCode }, fallback);
}

type RetrievalFailure = { code?: unknown; deterministic?: unknown; message?: unknown };

export function deterministicRetrievalFailure(error: unknown): error is RetrievalFailure & { message: string } {
  const value = error as RetrievalFailure | null;
  return Boolean(value && typeof value === "object" && value.code === OUTPUT_RETRIEVAL_FAILED && value.deterministic === true);
}


type ProviderPollStatusClass = "pending" | "succeeded" | "failed" | "unknown";

/**
 * Provider adapters expose their native status verbatim.  The submission seam
 * must only advance a job for a status that is explicitly known to be pending,
 * successful, or failed.  Treating an unrecognised verb as success is unsafe
 * (it can materialize an incomplete output); treating it as pending is worse
 * (the observer can spin forever).  The vocabulary itself lives in exactly one
 * place (shared/taskStatus, #1213) — engine A asks the same table.
 */
export function classifyProviderStatus(status: string): ProviderPollStatusClass {
  const cls = classifyUpstreamTaskStatus(status);
  if (cls === "queued" || cls === "running") return "pending";
  if (cls === "succeeded") return "succeeded";
  if (cls === "failed" || cls === "cancelled") return "failed";
  return "unknown";
}

/** 查询只描述作业变化。账户未确认、回执补登与真正写入仍由提交入口决定。 */
export function polledJobChange(
  job: Pick<ProductionJob, "jobId" | "status" | "providerStatus" | "provider" | "providerTaskId">,
  poll: NonNullable<ProductionRunRuntimeEnvelope["lastPoll"]>,
  localFailure?: string,
) {
  const { status: providerStatus, observedAt } = poll;
  const statusClass = classifyProviderStatus(providerStatus);
  const changed = job.providerStatus !== providerStatus;
  const nextStatus = statusClass === "pending" ? "polling"
    : statusClass === "failed" || statusClass === "unknown" ? "needs_attention" : job.status;
  if (statusClass === "pending" && !changed && nextStatus === job.status) return null;

  // 只把本地校验器在同一笔任务上给出的诊断原样落账，任务号留着，可以免费再取。供应商原文仍走安全投影。
  const result = statusClass === "failed" ? localizedCanvasResult(job.provider, poll.raw) : undefined;
  const retrieval = result?.errorCode === OUTPUT_RETRIEVAL_FAILED && result.id === job.providerTaskId && result.error;
  const failure = statusClass === "failed" && !retrieval && !localFailure ? taskFailureMessageFromResponse(poll.raw, null) : "";
  const patch = {
    providerStatus,
    lastPollAt: observedAt,
    ...(changed ? { lastVendorStateChangeAt: observedAt } : {}),
    ...(retrieval ? { errorCode: OUTPUT_RETRIEVAL_FAILED, errorMessage: retrieval }
      : statusClass === "failed" && localFailure
      ? { errorCode: OUTPUT_RETRIEVAL_FAILED, errorMessage: localFailure, providerTaskId: "" }
      : statusClass === "failed"
        ? { errorCode: "provider_task_failed", errorMessage: isReferenceFetchRefusal({ text: failure }) ? failure : polledFailureMessage(failure) }
        : statusClass === "unknown"
          ? { errorCode: "provider_status_unknown", errorMessage: "供应商返回了未识别的任务状态，需要人工核对" }
          : {}),
  };
  const transition = nextStatus !== job.status;
  return {
    statusClass,
    type: transition ? "job.status" : "job.patch",
    payload: { jobId: job.jobId, ...(transition ? { status: nextStatus } : {}), patch },
  };
}

export function isPendingProviderStatus(status: string): boolean {
  return classifyProviderStatus(status) === "pending";
}

export function isSuccessfulProviderStatus(status: string): boolean {
  return classifyProviderStatus(status) === "succeeded";
}

export function isFailedProviderStatus(status: string): boolean {
  return classifyProviderStatus(status) === "failed";
}

/**
 * 产物已经在账上，job 落在后面（崩在记产物和改 job 之间，或这一笔先被停成「需要处理」）：把 job 补到 ready。
 * 停成「需要处理」的不能直达 ready，先回轮询（同一条可重放的边）。已取消 / 脱离的没有这条边，不补。
 */
export function catchUpJobToArtifact(
  run: ProductionRun,
  jobId: string,
  command: (run: ProductionRun, type: string, payload: Record<string, unknown>, suffix: string) => ProductionRun,
): void {
  let current = run;
  const behind = current.jobs.find((candidate) => candidate.jobId === jobId)!;
  if (behind.status === "needs_attention" || behind.status === "retry_wait") {
    current = command(current, "job.status", { jobId, status: "polling", patch: { errorCode: "", errorMessage: "" } }, `materialize-job-resume:${jobId}:${current.revision}`);
  }
  if (behind.status === "needs_attention" || behind.status === "retry_wait" || behind.status === "provider_accepted" || behind.status === "polling") {
    command(current, "job.status", { jobId, status: "ready", patch: { lastPollAt: behind.lastPollAt } }, `materialize-job:${jobId}`);
  }
}

/** 落地门交回的回执（一份产物落盘后的事实）。 */
export type GenerationMaterializationReceipt = Pick<ProductionArtifact, "artifactId" | "kind" | "contentHash" | "projectRelativePath" | "thumbnailRelativePath" | "previewState" | "width" | "height" | "durationSeconds" | "lastFrame">;

/** 回执 → 账上一份 ready 产物；缺号、缺内容哈希、缺项目内路径的回执不收。 */
export function artifactFromMaterializationReceipt(receipt: GenerationMaterializationReceipt, jobId: string, createdAt: string): ProductionArtifact {
  const artifactId = typeof receipt.artifactId === "string" ? receipt.artifactId.trim() : "";
  const contentHash = typeof receipt.contentHash === "string" ? receipt.contentHash.trim() : "";
  const projectRelativePath = typeof receipt.projectRelativePath === "string" ? receipt.projectRelativePath.trim() : "";
  if (!artifactId || !contentHash || !projectRelativePath) throw new GenerationMaterializationError("Asset store returned an incomplete materialization receipt");
  return { artifactId, stageId: "generate", jobId, kind: receipt.kind, status: "ready", source: "external-mcp", contentHash, projectRelativePath,
    ...(receipt.thumbnailRelativePath ? { thumbnailRelativePath: receipt.thumbnailRelativePath } : {}), ...(receipt.previewState ? { previewState: receipt.previewState } : {}), ...(receipt.lastFrame ? { lastFrame: receipt.lastFrame } : {}),
    ...(receipt.width && receipt.height ? { width: receipt.width, height: receipt.height } : {}), ...(receipt.durationSeconds ? { durationSeconds: receipt.durationSeconds } : {}), createdAt };
}
