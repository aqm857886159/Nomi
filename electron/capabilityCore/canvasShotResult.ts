import { cancelledProviderQueue, jobEndedAfterProviderAnswer, latestJobForShot as latestJob, queuedForProvider } from '../shared/productionShotJobs'
import { jobAwaitsRetrieval } from '../shared/productionShotPhase'
export { latestJob }
import { productionJobOpenAs } from '../shared/productionJobOpenAs'
/** 画布单镜从 Run 账本读出来的那一份结果：最新一笔作业、它的产物、交回渲染层的形状。只读，不写账本。 */
import path from "node:path";
import { tagNomiError } from "../shared/nomiErrorCodes";
import { envelopeRefFor } from "../productionRun/productionGenerationBinding";
import { createProductionRunRuntimeEnvelope } from "../productionRun/productionRunRuntimeEnvelope";
import { localAssetUrl } from "../assets/assetPaths";
import type { ProductionArtifact, ProductionJob, ProductionRun } from "../productionRun/productionRunTypes";
import { authorizationGateForJob } from "../shared/productionSpendAuthority";
import type { RecordedCost } from "../shared/contracts/vendorCharge";
import { canvasResult, type CanvasTaskResult, type CanvasWireRequest } from "./canvasTransportProvider";

/** 这笔作业账上的全部产物（一次出几张就几张，按落账顺序 = 上游交回的顺序）。 */
export function readyArtifacts(run: ProductionRun, job: ProductionJob): ProductionArtifact[] {
  return run.artifacts.filter(
    (artifact) => artifact.jobId === job.jobId && ["ready", "adopted"].includes(artifact.status),
  );
}

/**
 * 从 Run 账本复原「出片了」那一份结果（重开项目、观察者已经收完时用；与画布那台落地的是同一批本地文件）。
 * 这笔作业的每一份产物都在里面——渲染层按同一个口径把它们各落成一个版本。
 */
function resultFromArtifacts(
  run: ProductionRun,
  job: ProductionJob,
  artifacts: readonly [ProductionArtifact, ...ProductionArtifact[]],
  kind: string,
): CanvasTaskResult {
  return {
    id: job.providerTaskId ?? job.jobId,
    kind,
    status: "succeeded",
    assets: artifacts.map((artifact) => ({
      type: artifact.kind === "video" || artifact.kind === "audio" || artifact.kind === "model3d" ? artifact.kind : "image",
      url: localAssetUrl(run.projectId, artifact.projectRelativePath ?? ""),
      ...(artifact.width && artifact.height ? { width: artifact.width, height: artifact.height } : {}),
      ...(artifact.lastFrame ? { lastFrame: { url: artifact.lastFrame.projectRelativePath ? localAssetUrl(run.projectId, artifact.lastFrame.projectRelativePath) : null } } : {}),
    })),
    raw: {},
  };
}

/**
 * 供应商没回真扣多少的那一笔，带上他点头那一刻键上印的价：从批它的那道门上抄。不按现在的价重算，也不盖真扣费；
 * 那时键上没印过价（或老记录没存）就空着，界面说「至少」。
 */
function withAgreedPrice(run: ProductionRun, job: ProductionJob, result: CanvasTaskResult): CanvasTaskResult {
  const shown = authorizationGateForJob(run, job)?.shownPrice;
  const known = result.provenance as { cost?: unknown } | undefined;
  if (!shown || result.status !== "succeeded" || result.settledCredits !== undefined || result.settledUsd !== undefined || known?.cost) return result;
  const { vendor, request } = (run.generationPlan?.contract?.parameters ?? {}) as Partial<CanvasWireRequest>;
  const { atLeast, ...price } = shown;
  const cost: RecordedCost = { ...price, unit: "estimate" };
  // 模型行后来删掉的那种，运行时不带来历：钱要记在出片的那一家头上，这几样照冻住的那份请求写。
  return { ...result, ...(atLeast ? { priceAtLeast: atLeast } : {}), provenance: { provider: vendor, modelKey: request?.extras?.modelKey, prompt: request?.prompt, timestamp: Date.parse(run.updatedAt), ...known, cost } };
}

/** Online completion, observed completion and replay all read the same job. */
export function readSettledCanvasResult(projectRoot: string, run: ProductionRun, job: ProductionJob, kind: string, allowInterrupted = false): CanvasTaskResult | undefined {
  const result = settledResultOf(projectRoot, run, job, kind, allowInterrupted);
  return result && withAgreedPrice(run, job, result);
}

function settledResultOf(projectRoot: string, run: ProductionRun, job: ProductionJob, kind: string, allowInterrupted: boolean): CanvasTaskResult | undefined {
  if (!allowInterrupted && job.status !== "ready" && job.status !== "adopted") return undefined;
  const receipt = createProductionRunRuntimeEnvelope({ filePath: path.join(projectRoot, envelopeRefFor(run.runId, job.jobId)) }).read();
  if (receipt?.settledResult) return receipt.settledResult;
  const artifacts = readyArtifacts(run, job);
  if (allowInterrupted) {
    // artifact.add can be durable before the final snapshot. Every returned file needs its own receipt.
    const observed = canvasResult(receipt?.lastPoll?.raw);
    const landed = new Set(artifacts.map(a => localAssetUrl(run.projectId, a.projectRelativePath ?? "")));
    if (observed?.status === "succeeded" && observed.assets.length && observed.assets.every(a => landed.has(a.url))) return observed;
    return undefined;
  }
  const [first, ...rest] = artifacts;
  if (!first) return undefined;
  const base = resultFromArtifacts(run, job, [first, ...rest], kind);
  const observed = canvasResult(receipt?.lastPoll?.raw);
  return observed ? {
    ...base,
    ...(typeof observed.settledCredits === "number" ? { settledCredits: observed.settledCredits } : {}),
    ...(typeof observed.settledUsd === "number" ? { settledUsd: observed.settledUsd } : {}),
    ...(typeof observed.actualDurationSec === "number" ? { actualDurationSec: observed.actualDurationSec } : {}),
    ...(typeof observed.remoteExpiresAt === "number" ? { remoteExpiresAt: observed.remoteExpiresAt } : {}),
  } : base;
}

export function failedResult(job: ProductionJob, kind: string, projectRoot?: string, run?: ProductionRun): CanvasTaskResult {
  const observed = projectRoot && run
    ? canvasResult(createProductionRunRuntimeEnvelope({ filePath: path.join(projectRoot, envelopeRefFor(run.runId, job.jobId)) }).read()?.lastPoll?.raw)
    : undefined;
  return {
    id: job.providerTaskId || job.jobId,
    kind,
    status: "failed",
    assets: [],
    raw: {},
    error: job.errorMessage || job.errorCode || "generation failed",
    ...(observed?.status === "failed" && typeof observed.settledCredits === "number" ? { settledCredits: observed.settledCredits } : {}),
    ...(observed?.status === "failed" && typeof observed.settledUsd === "number" ? { settledUsd: observed.settledUsd } : {}),
    ...(observed?.status === "failed" && typeof observed.actualDurationSec === "number" ? { actualDurationSec: observed.actualDurationSec } : {}),
  };
}

/** Not running does not mean free to replace. Keep the exact job until pickup or a confirmed replacement. */
export function unretrievedJob(run: ProductionRun | null): ProductionJob | undefined {
  const job = run && latestJob(run);
  return job && jobAwaitsRetrieval(job) ? job : stalledScriptJob(run);
}

/** Only the original completed-write evidence can identify this terminal script result. */
export function stalledScriptJob(run: ProductionRun | null): ProductionJob | undefined {
  const job = run && latestJob(run);
  return job && !job.providerTaskId && job.scriptWritesAnswered === true && jobEndedAfterProviderAnswer(job) ? job : undefined;
}

/** 同节点还有一笔没收尾：在路上的说「还在生成」，可能已扣钱、结果不明的说「先去核对」。 */
export function blockingReason(run: ProductionRun | null): "in_flight" | "needs_reconcile" | null {
  if (!run) return null;
  for (const job of run.jobs) {
    if (cancelledProviderQueue(run, job)) continue;
    if (queuedForProvider(job)) return "in_flight";
    const openAs = productionJobOpenAs(job.status);
    if (openAs) return openAs;
  }
  return null;
}

export function queuedProviderResult(runId: string, kind: string): CanvasTaskResult {
  return { id: runId, kind, status: "queued", providerQueued: true, assets: [], raw: {} };
}

/** 供应商没收、本机排着的时候就停了：这一笔从没发出去，不是一次失败的生成。 */
export const stoppedInQueueResult = (job: ProductionJob, kind: string): CanvasTaskResult =>
  ({ ...failedResult(job, kind), error: "cancelled", stoppedInQueue: true });

export function readImmediatePollResult(input: {
  projectRoot: string;
  runId: string;
  run: ProductionRun;
  job: ProductionJob;
  kind: string;
  transient: boolean;
  awaitsRetrieval: boolean;
  hasOpenMarker: () => boolean;
  reopenRetrieval: () => void;
  running: (id: string) => CanvasTaskResult;
  isSubmitting: () => boolean;
  settle: (job: ProductionJob, completed?: boolean) => void;
}): CanvasTaskResult | null {
  const { projectRoot, runId, run, job, kind, transient, awaitsRetrieval, hasOpenMarker, reopenRetrieval, running, isSubmitting, settle } = input;
  const settled = readSettledCanvasResult(projectRoot, run, job, kind);
  if (settled) {
    if (awaitsRetrieval && transient && run.status !== "completed") reopenRetrieval();
    if (!transient || run.status !== "completed" || hasOpenMarker()) settle(job, true);
    return settled;
  }
  if (job.status === "needs_attention" && !awaitsRetrieval) {
    if (!transient || hasOpenMarker()) settle(job);
    return failedResult(job, kind, projectRoot, run);
  }
  if (job.status === "submission_unknown" && job.providerBusyCount !== undefined) {
    throw new Error(tagNomiError("submission-unknown", job.errorMessage || "The previous request got no result"));
  }
  if (cancelledProviderQueue(run, job)) {
    if (!transient || hasOpenMarker()) settle(job);
    return stoppedInQueueResult(job, kind);
  }
  if (queuedForProvider(job)) return queuedProviderResult(runId, kind);
  if (!job.providerTaskId && isSubmitting()) return running(runId);
  return null;
}
