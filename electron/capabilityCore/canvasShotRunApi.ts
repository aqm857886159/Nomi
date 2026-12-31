import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readAssetSidecarMeta } from "../assets/assetSidecar";
import { isCanvasPreviewState } from "../shared/canvas/canvasMediaPreview";
import { canvasProviderId, isCanvasProviderId } from "./canvasTransportProvider";
import type { createGenerationOutputMaterializer } from "./generationOutputMaterializer";
import type { PlanCandidate } from "./executionContract";
import type { GenerationProviderOutput } from "./generationRuntimeAdapter";
import { logWarn } from "../logging/logger";
import { openCanvasRunsForRecovery, type OpenCanvasRun } from "../productionRun/canvasShotRunIndex";
import type { AutomationPolicy, ProductionArtifact, ProductionRun } from "../productionRun/productionRunTypes";
import type { GenerationAuthorizationProjectIdentity } from "../productionRun/prepareProductionGenerationAuthorization";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";
import { generationPresentationOutcome, planShotIds, presentationIsOpen, queuedHandOversOfClosedPresentations, shotEverSent, undecidedShotIds } from "../shared/productionGenerationPresentation";
import { latestJobForShot, queuedForProvider } from "../shared/productionShotJobs";
import type { CanvasConsentShot, CanvasShotGesture, CanvasShotRuns, CanvasShotSubmitInput, CanvasShotRequest } from "./appIntegrationCanvasShot";
import type { CanvasGenerationQueueSnapshot } from "../shared/canvas/canvasGenerationQueue";
import { installResendDecisions, type CanvasResendDecideInput } from "./canvasResendDecision";
import type { CanvasReleasePayload, CanvasResendDecision } from "../shared/canvas/canvasResendDecide";

let active: CanvasShotRuns | null = null;

/** 能力核起停时装上 / 卸下（stop 传 null）。 */
export function installCanvasShotRuns(runs: CanvasShotRuns | null): void {
  active = runs;
  installResendDecisions(runs ? runs.resend : null);
}

function activeRuns(): CanvasShotRuns {
  if (!active)
    throw Object.assign(new Error("capability core is starting"), { code: "core_starting", reason: "core_starting" });
  return active;
}

/** 渲染层批量卡点了确认（受信 IPC 进来）。 */
export function consentCanvasShots(input: {
  projectId: string;
  shots: readonly CanvasConsentShot[];
  senderId: number;
  gesture?: CanvasShotGesture;
}): { runIds: string[] } {
  return activeRuns().consent(input);
}

/** 渲染层「交」（受信 IPC 进来，发起的窗口就是这一下点击）。 */
export function submitCanvasShot(input: CanvasShotSubmitInput): Promise<Awaited<ReturnType<CanvasShotRuns["submit"]>>> {
  return activeRuns().submit(input);
}

/** 渲染层「查」；没有这个 Run 回 null（旧运行记录走旧路）。 */
export function pollCanvasShot(input: {
  projectId: string;
  runRecordId: string;
  senderId: number;
  transient?: boolean;
}): ReturnType<CanvasShotRuns["poll"]> {
  return activeRuns().poll(input);
}

/** 仓库每一次耐久变化（appIntegration 的事件旁路）：交给观察者的那一笔收尾了就摇渲染层去收。 */
export function followCanvasShotChange(run: ProductionRun): void {
  active?.followRunChange(run);
}

export function releaseCanvasShot(input: CanvasReleasePayload): Promise<void> | undefined {
  return active?.release(input);
}

export function listRecoverableCanvasRuns(projectDir: string, projectId: string): OpenCanvasRun[] {
  return openCanvasRunsForRecovery(projectDir, (error) => logWarn("production-run", "canvas-shot-open-index-unreadable", { projectId }, error));
}

/** 他让助手停：交给画布的这几笔里，确定没交到供应商手里的都停住。停完读账本才知道停住了几个。 */
export function stopCanvasRuns(input: { projectId: string; canvasRunIds: readonly string[] }): Promise<void> {
  return activeRuns().stopRuns(input);
}

/** 任务列表里停掉这几镜 / 整批，或一批跑完收回剩下的同意。 */
export function withdrawCanvasShots(input: {
  projectId: string;
  runRecordIds: readonly string[];
  by: "removed" | "user_closed" | "stopped";
}): void {
  active?.withdraw(input);
}

/** Agent 那一次出价关掉之后，交给画布且还没轮到的那几镜当场收回同意。 */
export function withdrawQueuedHandOversImpl(run: ProductionRun): void {
  if (run.origin.host === "canvas") return;
  const queued = queuedHandOversOfClosedPresentations(run.generationPlan);
  if (queued.length === 0 || !active) return;
  for (const by of ["user_closed", "user_wrote", "stopped"] as const) {
    const canvasRunIds = queued
      .filter((entry) => (entry.by === "user_wrote" || entry.by === "stopped" ? entry.by : "user_closed") === by)
      .map((entry) => entry.canvasRunId);
    if (canvasRunIds.length > 0) active.withdrawRuns({ projectId: run.projectId, canvasRunIds, by });
  }
}

export function releaseCanvasShotSender(senderId: number): void {
  active?.releaseSender(senderId);
}

export function canvasOpenRuns(input: { projectId: string; nodeId?: string }): ReturnType<CanvasShotRuns["canvasOpenRuns"]> {
  return activeRuns().canvasOpenRuns(input);
}

/** A waiting approval is visible here without occupying its own node at admission. */
export function canvasGenerationQueue(input: { projectId: string }): CanvasGenerationQueueSnapshot {
  return activeRuns().queueSnapshot(input.projectId);
}

/** 「我想再发一次」：要不要问、放行哪几笔由主进程定（受信 IPC 进来）。 */
export function decideCanvasResend(input: CanvasResendDecideInput): CanvasResendDecision {
  return activeRuns().resend.decideResend(input);
}

/** 批量卡上同意了、还没轮到交的那一镜：草稿、出价开着、这一镜还没决定、一笔作业都没有。 */
export function consentedDraft(run: ProductionRun | null): run is ProductionRun {
  const plan = run?.generationPlan;
  return Boolean(
    run && plan && plan.state === "draft" && run.jobs.length === 0
      && presentationIsOpen(plan) && undecidedShotIds(run).includes(plan.candidate.candidateId),
  );
}

/**
 * 停这份生成是不是一样都收不回了（`cancel_job` 要不要弹确认卡只读它）：交过画布、至少一镜已经发给供应商，
 * 没有还排着队的画布同意（`consentedDraft`，和 `withdrawConsent` 收回时用的同一条判据）、没有供应商忙着在排的、没有还没绑上画布的交接，
 * 开着的卡上也没有还能决定的镜。排队中和已在供应商门口在 Agent 那份账本上长得一样，只有画布那份单镜 Run 分得出。
 */
export function stopHasNothingToRecall(run: ProductionRun, readCanvasRun: (canvasRunId: string) => ProductionRun | null | undefined): boolean {
  const plan = run.generationPlan;
  if (!plan || !planShotIds(plan).some((shotId) => shotEverSent(run, shotId))) return false;
  const handOvers = (plan.presentations ?? []).flatMap((presentation) => presentation.handOvers ?? []);
  if (handOvers.length === 0) return false;
  if (presentationIsOpen(plan) && (undecidedShotIds(run).length > 0 || generationPresentationOutcome(run)?.failedBeforeSending.length)) return false;
  // 没了结的每一笔都要真读到那一镜的账本、并确认它收不回了。没绑上、没读到、读的时候抛错 = 不知道，照旧弹卡。
  return handOvers.every((entry) => {
    if (entry.settled) return true;
    const canvasRun = entry.canvasRunId === undefined ? undefined : readCanvasRun(entry.canvasRunId);
    return canvasRun?.generationPlan !== undefined && !consentedDraft(canvasRun) && !queuedForProvider(latestJobForShot(canvasRun));
  });
}

/** 出价收回了（卡上去掉 / 整批 × / 窗口没了）、一笔都没交过：这一镜不生成。 */
export function withdrawnDraft(run: ProductionRun | null): boolean {
  const plan = run?.generationPlan;
  return Boolean(run && plan && run.jobs.length === 0 && (plan.presentations?.length ?? 0) > 0 && !presentationIsOpen(plan));
}

export function readCanvasProjectIdentity(
  readProject: (projectId: string) => WorkspaceProjectRecordV2 | null,
  resolveProjectRoot: (projectId: string) => string | null,
  projectId: string,
): { lease: GenerationAuthorizationProjectIdentity; record: WorkspaceProjectRecordV2; projectRoot: string } {
  const record = readProject(projectId);
  const projectRoot = resolveProjectRoot(projectId);
  if (!record?.immutableProjectUuid || !record.projectGeneration || !Number.isInteger(record.revision) || !projectRoot) {
    throw Object.assign(new Error(`Project is unavailable: ${projectId}`), {
      code: "project_unavailable",
      reason: "project_unavailable",
    });
  }
  return {
    lease: { projectId, immutableProjectUuid: record.immutableProjectUuid, projectGeneration: record.projectGeneration, revocationEpoch: 0 },
    record,
    projectRoot,
  };
}

/** 回执现读现算哈希的次数（只有没带哈希的旧调用方会走到；测试看它涨没涨，按 fd 读的 fs spy 会恒空）。 */
let receiptArtifactRereads = 0;
/** @internal 只给测试用 */
export function __canvasReceiptArtifactRereadsForTests(): number {
  return receiptArtifactRereads;
}
function rehashLandedArtifact(absolute: string): string {
  receiptArtifactRereads += 1;
  return crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
}

/**
 * 画布那台交回来的产物已经由它自己落进项目（`localizeTaskAsset`，nomi-local://）：这里只把那份文件记进 Run，
 * 不再下载一次。不是本地地址的交给通用物化（与目录执行器同一条）。
 * 哈希用落地门写盘时算好的那一份（`output.contentHash`，暂存时流式算、原子改名发布，字节同一份）：以前这里再整读一遍
 * 文件重算，8 张 4K 同时落地时就在主进程上同步读 8 份大文件。只有没带哈希的产物（旧的调用方）才现读现算。
 */
export function canvasLocalArtifactReceipt(input: {
  projectId: string;
  projectRoot: string;
  providerTaskId: string;
  output: GenerationProviderOutput;
  /** 这一单的第几份产物（从 0 起）：第一份号不变，第 k 份加 `-k`，同一单的几份各有自己的号。 */
  outputIndex: number;
}): Pick<ProductionArtifact, "artifactId" | "kind" | "contentHash" | "projectRelativePath" | "thumbnailRelativePath" | "previewState" | "width" | "height" | "lastFrame"> | null {
  const root = path.resolve(input.projectRoot);
  const prefix = `nomi-local://asset/${encodeURIComponent(input.projectId)}/`;
  const landedFile = (url: string): { absolute: string; relative: string } | null => {
    if (!url.startsWith(prefix)) return null;
    let relative: string;
    try {
      relative = url.slice(prefix.length).split("/").map(decodeURIComponent).join("/");
    } catch {
      return null;
    }
    const absolute = path.resolve(root, relative);
    if (!relative || !absolute.startsWith(`${root}${path.sep}`) || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return null;
    return { absolute, relative: path.relative(root, absolute).split(path.sep).join("/") };
  };
  const landed = landedFile(input.output.url);
  if (!landed) return null;
  const { absolute, relative } = landed;
  const lastFrame = input.output.lastFrame
    ? { projectRelativePath: landedFile(input.output.lastFrame.url ?? "")?.relative ?? null }
    : undefined;
  const contentHash = input.output.contentHash ?? rehashLandedArtifact(absolute);
  const sidecar = readAssetSidecarMeta(absolute);
  const thumbnailRelativePath = typeof sidecar.thumbnailRelativePath === "string" && sidecar.thumbnailRelativePath.trim()
    ? sidecar.thumbnailRelativePath.trim()
    : undefined;
  const previewState = isCanvasPreviewState(sidecar.previewState) ? sidecar.previewState : undefined;
  const width = typeof sidecar.width === "number" && Number.isFinite(sidecar.width) ? sidecar.width : undefined;
  const height = typeof sidecar.height === "number" && Number.isFinite(sidecar.height) ? sidecar.height : undefined;
  return {
    artifactId: input.outputIndex > 0
      ? `${`canvas-artifact-${input.providerTaskId}`.slice(0, 150)}-${input.outputIndex + 1}`
      : `canvas-artifact-${input.providerTaskId}`.slice(0, 160),
    kind: input.output.kind,
    contentHash,
    projectRelativePath: relative,
    ...(thumbnailRelativePath ? { thumbnailRelativePath } : {}),
    ...(previewState ? { previewState } : {}),
    ...(width && height ? { width, height } : {}),
    ...(lastFrame ? { lastFrame } : {}),
  };
}

/** 提交出口的「交回的产物怎么记进 Run」：画布那台的本地文件只记账（上面这个），别的交给通用物化。 */
export function canvasAwareOutputMaterializer(projectRoot: string, generic: Pick<ReturnType<typeof createGenerationOutputMaterializer>, "materialize">) {
  return async (input: { projectId: string; providerTaskId: string; output: GenerationProviderOutput; outputIndex: number; job: { provider: string } }) =>
    (isCanvasProviderId(input.job.provider) && canvasLocalArtifactReceipt({ projectId: input.projectId, projectRoot, providerTaskId: input.providerTaskId, output: input.output, outputIndex: input.outputIndex }))
    || generic.materialize({ projectId: input.projectId, providerTaskId: input.providerTaskId, output: input.output, providerId: input.job.provider });
}

/** 一个画布节点这一次生成的候选：点头和冻进合同的都是渲染层拼好的那一份请求（`parameters = { vendor, request }`）。 */
export function canvasCandidate(
  runId: string,
  vendor: string,
  modelKey: string,
  request: CanvasShotRequest,
  revision: number,
): PlanCandidate {
  return {
    candidateId: `${runId}-shot`,
    revision,
    moduleId: "generation.canvas",
    providerId: canvasProviderId(vendor),
    modelId: modelKey,
    mode: request.kind,
    prompt: request.prompt,
    parameters: { vendor, request },
    references: [],
  };
}

export function canvasPolicy(providerId: string, modelKey: string): Partial<AutomationPolicy> {
  return {
    trustedHosts: ["canvas"],
    allowedProviders: [providerId],
    allowedModels: [modelKey],
    maxSpend: null,
    maxAttemptsPerJob: 1,
  };
}
