import fs from "node:fs";
import path from "node:path";
import { locateLocalAssets } from "../assets/localAssetFile";
import { desktopT } from "../i18n";
import { registerInflightProbe } from "../inflightProbe";
import { logError, logWarn } from "../logging/logger";
import { ensureProjectFolders, projectDirById, resolveProjectRelativePath } from "../projects/repository";
import { runTechnicalCheck } from "../review/technicalCheck";
import { ExportCancelledError, ExportFailedError, type DesktopMp4ExportResult, type ExportSelfCheck } from "../shared/contracts/exportTypes";
import { sameCommittedProjectSelection } from "../shared/projectBinding";
import { ensureWorkspaceProjectIdentity } from "../workspace/workspaceProjectIdentity";
import { probeExportAssets } from "./exportAssetProbe";
import { createExportAuditManifest, exportAuditManifestDigest, type NewExportAuditManifest } from "./exportAuditManifest";
import {
  createExportJobExecutionEvidence,
  ExportJobManager,
  type ExportJobEvent,
  type ExportJobProjectIdentity,
  type ExportJobSnapshot,
  type ExportJobVerification,
} from "./exportJobManager";
import { assertValidManifest, type NomiRenderManifestV1 } from "./exportManifest";
import { assertProjectExportRelativePath, FILM_WORK_DIR } from "./exportPaths";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import { asExportFailure, renderFilm, type PreparedFilm } from "./renderFilm";

type ShowExportInFolderRequest = {
  projectId?: string;
  relativePath?: string;
};

type ExportJobStartRequest = {
  projectId?: string;
  manifest?: unknown;
  outputName?: string;
};

type ProductionRunExportInput = Readonly<{
  projectId: string;
  runId: string;
  outputName: string;
  manifest: unknown;
}>;

const exportJobManager = new ExportJobManager();
// 测试 setup 每个用例后核它：用例结束时导出任务表里不许留着没落定的任务（否则下一个用例在同一项目上建任务会被拒）。
registerInflightProbe("export-jobs", {
  count: () => exportJobManager.activeJobIds().length,
  settle: async () => {
    for (const controller of activeExportAbortControllers.values()) controller.abort();
    for (const id of exportJobManager.activeJobIds()) {
      try { await exportJobManager.cancelJob(id); } catch (error) { logWarn("export", "export-job-quit-cancel-failed", { jobId: id }, error); }
    }
    await Promise.allSettled(filmRenders.values());
  },
});

// 检查素材进行中（建任务之前）的中止口：App 退出时 abortAllActiveExports 一并中止，子进程不留孤儿，
// 这次导出以「取消」收场。不进 activeExportAbortControllers（那张表只管编码段的中止）；算忙由 activeExportCount 一并数。
const preparingExportAbortControllers = new Set<AbortController>();

function profileWithAudio(profile: NomiRenderManifestV1["profile"], anyHasAudio: boolean): NomiRenderManifestV1["profile"] {
  return { ...profile, ...(anyHasAudio ? { audioCodec: "aac", audioMode: "mixdown", audioBitrateKbps: 192 } : { audioCodec: "none", audioMode: "mute" }) };
}

/**
 * 渲染层的清单 → 随时能渲染的片子。做不出来就在这里说清楚（ExportFailedError），不建任务：
 * 空时间轴、素材拿不到或读不出（点名）、清单不合法、滤镜图编不出来。界面、Agent、制作流程导出共用这一份判断。
 */
async function prepareFilm(rawManifest: unknown, projectId: string): Promise<PreparedFilm & { audit: NewExportAuditManifest }> {
  const preparing = new AbortController();
  preparingExportAbortControllers.add(preparing);
  try {
    const raw = rawManifest as NomiRenderManifestV1 & {
      assets: Record<string, { id: string; kind: NomiRenderManifestV1["assets"][string]["kind"]; url: string }>;
      clipNames: Record<string, string>;
      textOverlays?: { startFrame: number; endFrame: number; pngBase64: string }[];
    };
    const overlays = raw.textOverlays ?? [];
    if (Object.keys(raw.assets).length === 0 && overlays.length === 0) {
      throw new ExportFailedError("empty_timeline", desktopT("export.emptyTimeline"));
    }
    const files = await locateLocalAssets(Object.values(raw.assets).map(({ url }) => url));
    const manifest: NomiRenderManifestV1 = {
      version: 1,
      projectId,
      createdAt: raw.createdAt,
      timeline: raw.timeline,
      profile: profileWithAudio(raw.profile, false),
      // 信 URL 自带 projectId(C4):跨项目拖进来的素材也能导出。不在本机的只留文件名，下一步检查时会点名。
      assets: Object.fromEntries(Object.entries(raw.assets).map(([id, { kind, url }], index) => {
        const file = files[index];
        return [id, {
          id,
          kind,
          absolutePath: file?.state === "present" ? file.absolutePath : path.resolve(path.sep, "nomi-not-on-this-computer", path.basename(url.replace(/[?#].*$/, ""))),
        }];
      })),
    };
    assertValidManifest(manifest);
    const { clipNames } = raw;
    const probed = await probeExportAssets({ manifest, clipNames }, { signal: preparing.signal });
    manifest.assets = probed.assets;
    manifest.profile = profileWithAudio(raw.profile, probed.anyHasAudio);
    assertValidManifest(manifest);
    const textImages = overlays.map(({ startFrame, endFrame, pngBase64 }, index) => (
      { path: `text-overlay-${index}.png`, startFrame, endFrame, png: Buffer.from(pngBase64, "base64") }
    ));
    const plan = compileFfmpegFiltergraph({ manifest, textOverlays: textImages });
    return { manifest, clipNames, plan, textImages, audit: createExportAuditManifest(rawManifest, { projectId, effectiveProfile: manifest.profile }) };
  } catch (error) {
    if (error instanceof ExportFailedError || error instanceof ExportCancelledError) throw error;
    logError("export", "film_prepare_failed", error, { projectId });
    throw new ExportFailedError("timeline_invalid", desktopT("export.timelineInvalid"), error);
  } finally {
    preparingExportAbortControllers.delete(preparing);
  }
}

export async function executeProductionRunExport(input: ProductionRunExportInput): Promise<{ relativePath: string; size: number }> {
  const projectId = String(input.projectId || "").trim();
  const runId = String(input.runId || "").trim();
  if (!projectId || !/^[A-Za-z0-9._-]{1,160}$/.test(runId)) throw new Error("Production export identity is invalid");
  const projectDir = projectDirById(projectId);
  if (!projectDir) throw new Error("Production export project was not found");
  ensureProjectFolders(projectDir);

  const { audit, ...film } = await prepareFilm(input.manifest, projectId);
  const runDir = path.join(projectDir, ".nomi", "runs", runId);
  await fs.promises.mkdir(runDir, { recursive: true });
  const result = await renderFilm({
    film,
    projectDir,
    workDir: path.join(runDir, "export-work"),
    outputName: input.outputName,
    logPath: path.join(runDir, "ffmpeg.log"),
  });

  await fs.promises.writeFile(path.join(runDir, "manifest.json"), `${JSON.stringify(audit, null, 2)}\n`, "utf8");
  await fs.promises.writeFile(path.join(runDir, "export-execution.json"), `${JSON.stringify({
    schemaVersion: 1,
    buildSha: String(process.env.NOMI_BUILD_SHA || process.env.GITHUB_SHA || "development").trim(),
    owner: "production-run",
    runId,
    backend: audit.execution.backend,
    auditManifestDigest: exportAuditManifestDigest(audit),
    output: { relativePath: result.relativePath, bytes: result.size },
  }, null, 2)}\n`, "utf8");
  return { relativePath: result.relativePath, size: result.size };
}

function exportProjectIdentity(value: ExportJobProjectIdentity): ExportJobProjectIdentity {
  return Object.freeze({
    projectId: String(value.projectId || "").trim(),
    immutableProjectUuid: String(value.immutableProjectUuid || "").trim(),
    projectGeneration: Number(value.projectGeneration),
    canonicalRootDigest: String(value.canonicalRootDigest || "").trim(),
  });
}

// C2：四维比对的 owner 在 `shared/projectBinding.ts`，这里不再列字段。
const sameExportProjectIdentity = sameCommittedProjectSelection;

export async function startExportJob(
  payload: unknown,
  authorizedIdentity?: ExportJobProjectIdentity,
): Promise<{ jobId: string }> {
  const raw = (payload || {}) as ExportJobStartRequest;
  const projectId = String(raw.projectId || "").trim();
  if (!projectId) throw new Error("projectId is required");
  const projectDir = projectDirById(projectId);
  if (!projectDir) throw new Error("Project not found");
  ensureProjectFolders(projectDir);
  const diskIdentity = exportProjectIdentity(await ensureWorkspaceProjectIdentity(projectDir));
  if (diskIdentity.projectId !== projectId) throw new Error("Export project identity is unavailable");
  const projectIdentity = authorizedIdentity ? exportProjectIdentity(authorizedIdentity) : diskIdentity;
  if (!sameExportProjectIdentity(projectIdentity, diskIdentity)) {
    throw new Error("Export project identity changed before job creation");
  }
  const { audit, ...film } = await prepareFilm(raw.manifest, projectId);
  let job: ExportJobSnapshot;
  try {
    job = exportJobManager.createJob({ projectIdentity, projectDir, manifest: audit, outputName: raw.outputName });
  } catch (error) {
    throw await asExportFailure(error, film);
  }
  // 建任务和开始渲染是同一步：没有「建了没人渲染」这种任务。窗口关了、没人等，也会渲染到有结局。
  const rendering = renderExportJob(job, film);
  rendering.catch(() => undefined);
  filmRenders.set(job.id, rendering);
  return { jobId: job.id };
}

export function getExportJobStatus(projectIdentity: ExportJobProjectIdentity, jobId: string): ExportJobSnapshot {
  const id = String(jobId || "").trim();
  if (!id) throw new Error("jobId is required");
  return exportJobManager.getJobForProject(exportProjectIdentity(projectIdentity), id);
}

export function verifyExportJob(projectIdentity: ExportJobProjectIdentity, jobId: string): ExportJobVerification {
  const id = String(jobId || "").trim();
  if (!id) throw new Error("jobId is required");
  return exportJobManager.verifyJobOutputForProject(exportProjectIdentity(projectIdentity), id);
}

export function listExportJobs(projectIdentity: ExportJobProjectIdentity): ExportJobSnapshot[] {
  const identity = exportProjectIdentity(projectIdentity);
  const projectDir = projectDirById(identity.projectId);
  if (!projectDir) throw new Error("Project not found");
  return exportJobManager.listJobsForProject(identity, projectDir);
}

export async function cancelExportJob(projectIdentity: ExportJobProjectIdentity, jobId: string): Promise<{ ok: true }> {
  const id = String(jobId || "").trim();
  if (!id) throw new Error("jobId is required");
  const identity = exportProjectIdentity(projectIdentity);
  const job = exportJobManager.getJobForProject(identity, id);
  activeExportAbortControllers.get(id)?.abort();
  if (job.status !== "cancelled") {
    await exportJobManager.cancelJobForProject(identity, id);
  }
  return { ok: true };
}

/**
 * App 退出时统一中止所有在跑导出：abort 每个 active controller → runBoundedProcess 收掉整棵子进程树，不留孤儿。
 * 返回被中止的数量，便于上层日志。同步、不抛——退出路径上不能因清理失败拖住退出。
 */
export function abortAllActiveExports(): number {
  let aborted = 0;
  for (const controller of [...activeExportAbortControllers.values(), ...preparingExportAbortControllers]) {
    try {
      controller.abort();
      aborted += 1;
    } catch {
      // 退出清理：单个 abort 失败不影响其余，绝不抛。
    }
  }
  return aborted;
}

const activeExportAbortControllers = new Map<string, AbortController>();
/** 本次运行里每个导出的结局。渲染完了也留着：等结果的调用来得再晚也拿得到。 */
const filmRenders = new Map<string, Promise<DesktopMp4ExportResult>>();

/**
 * 现在有几个导出在跑——「有活在跑」唯一真相里导出那一份（关窗藏 / 退、后台自动退出、更新安装都据此判断）。
 * 本次运行里的导出从建任务前的素材检查起、到终态都算。以前会话留在磁盘上的 active 作业在 hydrate 时已收成 failed，不算。
 */
export function activeExportCount(): number {
  return exportJobManager.activeJobIds().length + preparingExportAbortControllers.size;
}

/** 等一个导出的结局：成片，或 ExportCancelledError / ExportFailedError。 */
export async function waitForExportJob(projectIdentity: ExportJobProjectIdentity, jobId: string): Promise<DesktopMp4ExportResult> {
  const { id } = getExportJobStatus(projectIdentity, jobId);
  const rendering = filmRenders.get(id);
  if (!rendering) throw new Error(`Export job ${id} did not start in this session`);
  return rendering;
}

async function renderExportJob(job: ExportJobSnapshot, film: PreparedFilm): Promise<DesktopMp4ExportResult> {
  const controller = new AbortController();
  activeExportAbortControllers.set(job.id, controller);
  const reportProgress = (ratio: number) => {
    if (!controller.signal.aborted) exportJobManager.updateJob(job.id, { status: "encoding", progress: { ratio, stage: "encoding", message: "Encoding MP4" } });
  };
  try {
    reportProgress(0.12);
    const result = await renderFilm({
      film,
      projectDir: job.projectDir,
      workDir: path.join(job.jobDir, FILM_WORK_DIR),
      outputName: job.outputName || "nomi-export",
      logPath: path.join(job.jobDir, "ffmpeg.log"),
      signal: controller.signal,
      onProgress: (ratio) => reportProgress(0.12 + ratio * 0.84),
    });
    if (controller.signal.aborted) throw new ExportCancelledError();
    exportJobManager.updateJob(job.id, {
      status: "finalizing",
      progress: { ratio: 0.98, stage: "finalizing", message: "Finalizing MP4" },
    });
    const { video } = await runTechnicalCheck(result.absolutePath, "video", controller.signal);
    if (controller.signal.aborted) throw new ExportCancelledError();
    const selfCheck: ExportSelfCheck = video
      ? { contentDecoded: true, ...video, audioExpected: film.plan.audioExpected ?? false }
      : { contentDecoded: false };
    const { durationFrames, fps } = film.manifest.timeline;
    exportJobManager.completeJob(job.id, {
      outputPath: result.absolutePath,
      relativeOutputPath: result.relativePath,
      bytes: result.size,
      durationMs: Math.round((video ? video.durationSeconds : durationFrames / fps) * 1000),
      selfCheck,
      execution: createExportJobExecutionEvidence(job.manifest),
    });
    return { ...result, selfCheck };
  } catch (error) {
    if (!controller.signal.aborted) {
      const failure = await asExportFailure(error, film);
      exportJobManager.failJob(job.id, failure);
      throw failure;
    }
    if (exportJobManager.getJob(job.id)?.status !== "cancelled") await exportJobManager.cancelJob(job.id);
    throw new ExportCancelledError();
  } finally {
    activeExportAbortControllers.delete(job.id);
  }
}

export function subscribeExportJobEvents(listener: (event: ExportJobEvent) => void): () => void {
  return exportJobManager.onEvent(listener);
}

export function showExportInFolder(payload: unknown): { ok: true } {
  const raw = (payload || {}) as ShowExportInFolderRequest;
  const projectId = String(raw.projectId || "").trim();
  const relativePath = String(raw.relativePath || "").trim();
  if (!projectId) throw new Error(desktopT("export.reveal.missingProjectId"));
  if (!relativePath) throw new Error(desktopT("export.reveal.missingPath"));
  let normalized: string;
  try {
    normalized = assertProjectExportRelativePath(relativePath);
  } catch {
    throw new Error(desktopT("export.reveal.outsideExports"));
  }
  const resolved = resolveProjectRelativePath(projectId, normalized);
  if (!fs.existsSync(resolved)) throw new Error(desktopT("export.reveal.fileMissing"));
  // Lazy require keeps runtime.ts usable in tests that do not initialize Electron shell.
  const { shell } = require("electron") as typeof import("electron");
  shell.showItemInFolder(resolved);
  return { ok: true };
}
