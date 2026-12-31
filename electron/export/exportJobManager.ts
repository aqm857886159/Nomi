import { classifyExportFailure } from '../shared/observability/exportFailure'
import { recordTaskSettlement } from '../telemetry/taskSettlement'
import { sameCommittedProjectSelection } from "../shared/projectBinding";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {
  assertValidExportAuditManifest,
  createExportAuditManifest,
  exportAuditManifestDigest,
  type ExportAuditManifestV1,
  type NewExportAuditManifest,
} from "./exportAuditManifest";
import { assertProjectExportRelativePath, createExportTempDir, FILM_WORK_DIR } from "./exportPaths";
import type { ExportJobStatus } from "./exportTypes";
import { ExportJobStore } from "./exportJobStore";
import { ExportFailedError, type ExportSelfCheck, type ExportTimeRange } from "../shared/contracts/exportTypes";
import { filmGaps } from "../shared/agentCapabilities/filmSheet";
import { desktopT } from "../desktopStrings";
import { logWarn } from "../logging/logger";

type ExportJobProgress = {
  ratio: number;
  stage: ExportJobStatus;
  message: string;
};

export type ExportJobResult = {
  outputPath: string;
  /** 旧作业只有字节回执。自检证据只属于导出时的那个文件。 */
  selfCheck?: ExportSelfCheck;
  outputMtimeMs?: number;
  relativeOutputPath?: string;
  bytes?: number;
  durationMs?: number;
  execution: ExportJobExecutionEvidence;
};

export type ExportJobExecutionEvidence = Readonly<{
  auditManifestDigest: string;
  input: Readonly<{ kind: "filtergraph" }> | Readonly<{ kind: "webm"; sha256: string; bytes: number }>;
  correlationDigest: string;
}>;

export type ExportJobVerification = Readonly<{
  jobId: string;
  verified: boolean;
  verificationLevel: "export_job_output";
  contentDecoded: boolean;
  selfCheck?: ExportSelfCheck;
  relativeOutputPath?: string;
  pictureGaps?: ExportTimeRange[];
  status: ExportJobStatus;
  manifestIntegrity: ExportJobSnapshot["manifestIntegrity"];
  bytes?: number;
  durationMs?: number | null;
  code?: string;
}>;

type ExportJobError = {
  code?: string;
  message: string;
  name?: string;
  stack?: string;
};

export type CreateExportJobInput = {
  preparationId?: string;
  projectIdentity: ExportJobProjectIdentity;
  projectDir: string;
  manifest: NewExportAuditManifest;
  outputName?: string;
};

export type ExportJobProjectIdentity = Readonly<{
  projectId: string;
  immutableProjectUuid: string;
  projectGeneration: number;
  canonicalRootDigest: string;
}>;

export type ExportJobSnapshot = {
  id: string;
  projectId: string;
  projectIdentity: ExportJobProjectIdentity | null;
  projectDir: string;
  jobDir: string;
  manifest: ExportAuditManifestV1;
  manifestIntegrity: "canonical" | "legacy_complete" | "legacy_incomplete";
  outputName?: string;
  status: ExportJobStatus;
  progress: ExportJobProgress;
  cancelled: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  result?: ExportJobResult;
  error?: ExportJobError;
};

export type ExportJobPatch = {
  status?: ExportJobStatus;
  progress?: Partial<ExportJobProgress>;
};

export type ExportJobEventType = "status" | "progress" | "result" | "error";

export type ExportJobEvent = {
  type: ExportJobEventType;
  jobId: string;
  projectId: string;
  snapshot: ExportJobSnapshot;
};

type ExportJobManagerOptions = {
  store?: ExportJobStore;
  idGenerator?: () => string;
  clock?: () => string;
  projectDirs?: string[];
};

const ACTIVE_STATUSES = new Set<ExportJobStatus>(["queued", "preparing", "planning", "rendering", "encoding", "muxing", "finalizing"]);

function isActive(status: ExportJobStatus): boolean {
  return ACTIVE_STATUSES.has(status);
}

function toErrorDetails(error: unknown): ExportJobError {
  if (error instanceof Error) {
    return { message: error.message, name: error.name, stack: error.stack,
      ...("code" in error && typeof error.code === "string" ? { code: error.code } : {}),
    };
  }
  if (typeof error === "string") {
    return { message: error };
  }
  return { message: JSON.stringify(error) || String(error) };
}

// C2：同 exportJobIpc / exportJobs / canvasReadPortResolver / currentProjectResolver，
// 这四维以前在五处各写一遍；现在只从 owner import。
const sameProjectIdentity = sameCommittedProjectSelection;

function correlationDigest(auditManifestDigest: string, input: ExportJobExecutionEvidence["input"]): string {
  const inputIdentity = input.kind === "webm" ? `webm:${input.sha256}:${input.bytes}` : "filtergraph";
  return createHash("sha256").update(`${auditManifestDigest}:${inputIdentity}`).digest("hex");
}

export function createExportJobExecutionEvidence(manifest: ExportAuditManifestV1): ExportJobExecutionEvidence {
  const auditManifestDigest = exportAuditManifestDigest(manifest);
  const input = Object.freeze({ kind: "filtergraph" as const });
  return Object.freeze({ auditManifestDigest, input, correlationDigest: correlationDigest(auditManifestDigest, input) });
}

class ExportJobOutputError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "ExportJobOutputError";
  }
}

function outputError(code: string, message: string): never {
  throw new ExportJobOutputError(code, message);
}

function normalizeSuccessfulResult(current: ExportJobSnapshot, result: ExportJobResult): ExportJobResult {
  const expectedAuditDigest = exportAuditManifestDigest(current.manifest);
  if (result.execution.auditManifestDigest !== expectedAuditDigest) {
    outputError("audit_manifest_mismatch", "Export result does not match the job audit manifest");
  }
  if (current.manifest.execution.backend !== result.execution.input.kind) {
    outputError("execution_backend_mismatch", "Export result execution backend does not match the job audit manifest");
  }
  if (result.execution.input.kind === "webm") {
    if (!/^[a-f0-9]{64}$/.test(result.execution.input.sha256) || !Number.isSafeInteger(result.execution.input.bytes) || result.execution.input.bytes <= 0) {
      outputError("webm_input_evidence_invalid", "Export result WebM input evidence is invalid");
    }
  }
  if (result.execution.correlationDigest !== correlationDigest(expectedAuditDigest, result.execution.input)) {
    outputError("execution_correlation_mismatch", "Export result execution evidence is not correlated to the audit manifest");
  }

  if (!path.isAbsolute(result.outputPath)) outputError("outside_project", "Export output path must be absolute");
  let projectRoot: string;
  let outputPath: string;
  try {
    projectRoot = fs.realpathSync.native(current.projectDir);
    outputPath = fs.realpathSync.native(result.outputPath);
  } catch {
    outputError("missing_output", "Export output file is missing");
  }
  const rootWithSep = `${projectRoot}${path.sep}`;
  if (outputPath === projectRoot || !outputPath.startsWith(rootWithSep)) {
    outputError("outside_project", "Export output file is outside the current project");
  }
  const relativeOutputPath = assertProjectExportRelativePath(path.relative(projectRoot, outputPath).split(path.sep).join("/"));
  if (result.relativeOutputPath !== undefined && result.relativeOutputPath.replace(/\\/g, "/") !== relativeOutputPath) {
    outputError("output_receipt_mismatch", "Export output relative path does not match the output file");
  }
  const stat = fs.statSync(outputPath);
  if (!stat.isFile()) outputError("missing_output", "Export output is not a file");
  if (stat.size <= 0) outputError("empty_output", "Export output file is empty");
  if (result.bytes !== undefined && result.bytes !== stat.size) {
    outputError("output_receipt_mismatch", "Export output byte receipt does not match the output file");
  }
  if (result.outputMtimeMs !== undefined && result.outputMtimeMs !== stat.mtimeMs) {
    outputError("output_receipt_mismatch", "Export output changed after the self-check");
  }
  return {
    ...result,
    outputPath,
    relativeOutputPath,
    bytes: stat.size,
    ...(result.selfCheck ? { outputMtimeMs: stat.mtimeMs } : {}),
    execution: Object.freeze({ ...result.execution, input: Object.freeze({ ...result.execution.input }) }),
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function legacyManifestWasErased(value: unknown): boolean {
  const manifest = record(value);
  const timeline = record(manifest?.timeline);
  const assets = record(manifest?.assets);
  const diagnostics = record(manifest?.diagnostics);
  const warnings = Array.isArray(diagnostics?.warnings) ? diagnostics.warnings : [];
  return Array.isArray(timeline?.tracks)
    && timeline.tracks.length === 0
    && assets !== null
    && Object.keys(assets).length === 0
    && warnings.some((warning) => typeof warning === "string" && /webm|capture|renderer|unresolved|unsupported tracks/i.test(warning));
}

function normalizeHydratedSnapshot(value: ExportJobSnapshot): ExportJobSnapshot {
  const raw = value as ExportJobSnapshot & { manifestIntegrity?: unknown; projectIdentity?: unknown };
  try {
    assertValidExportAuditManifest(raw.manifest);
    return {
      ...raw,
      projectIdentity: record(raw.projectIdentity) ? raw.projectIdentity as ExportJobProjectIdentity : null,
      manifestIntegrity: raw.manifestIntegrity === "canonical"
        || raw.manifestIntegrity === "legacy_complete"
        || raw.manifestIntegrity === "legacy_incomplete"
        ? raw.manifestIntegrity
        : "legacy_complete",
    };
  } catch {
    const incomplete = legacyManifestWasErased(raw.manifest);
    const manifest = createExportAuditManifest(raw.manifest, { projectId: raw.projectId });
    return {
      ...raw,
      projectIdentity: record(raw.projectIdentity) ? raw.projectIdentity as ExportJobProjectIdentity : null,
      manifest: incomplete ? { ...manifest, execution: { backend: "webm" } } : manifest,
      manifestIntegrity: incomplete ? "legacy_incomplete" : "legacy_complete",
    };
  }
}

export class ExportJobManager {
  private readonly store: ExportJobStore;
  private readonly idGenerator: () => string;
  private readonly clock: () => string;
  private readonly jobs = new Map<string, ExportJobSnapshot>();
  private readonly projectDirs = new Set<string>();
  private readonly listeners = new Set<(event: ExportJobEvent) => void>();

  constructor(options: ExportJobManagerOptions = {}) {
    this.store = options.store ?? new ExportJobStore();
    this.idGenerator = options.idGenerator ?? randomUUID;
    this.clock = options.clock ?? (() => new Date().toISOString());
    for (const projectDir of options.projectDirs ?? []) {
      this.hydrateProject(projectDir);
    }
  }

  createJob(input: CreateExportJobInput): ExportJobSnapshot {
    if (input.manifest.projectId !== input.projectIdentity.projectId) {
      throw new Error("Export job projectId must match manifest.projectId");
    }
    this.hydrateProject(input.projectDir);
    // active 锁按 projectId 维度，而非全局：同一项目同一时刻只允许一个在跑的导出
    // （避免互相覆盖输出/抢临时目录），但不同项目可并行导出，彼此不阻塞。
    const activeJob = [...this.jobs.values()].find((job) => job.projectId === input.projectIdentity.projectId && isActive(job.status));
    if (activeJob !== undefined) {
      throw new ExportFailedError("export_running", desktopT("export.alreadyRunning"));
    }

    const id = input.preparationId ?? this.idGenerator();
    if (this.jobs.has(id)) throw new Error("Duplicate export id");
    const now = this.clock();
    const snapshot: ExportJobSnapshot = {
      id,
      projectId: input.projectIdentity.projectId,
      projectIdentity: Object.freeze({ ...input.projectIdentity }),
      projectDir: input.projectDir,
      jobDir: createExportTempDir(input.projectDir, id),
      manifest: input.manifest,
      manifestIntegrity: "canonical",
      outputName: input.outputName,
      status: "queued",
      progress: { ratio: 0, stage: "queued", message: "Queued" },
      cancelled: false,
      createdAt: now,
      updatedAt: now,
    };
    return this.publish(this.store.create(snapshot), ["status"]);
  }

  getJob(jobId: string): ExportJobSnapshot | null {
    this.hydrateKnownProjects();
    return this.jobs.get(jobId) ?? null;
  }

  getJobForProject(identity: ExportJobProjectIdentity, jobId: string): ExportJobSnapshot {
    const job = this.requireJob(jobId);
    if (!sameProjectIdentity(job.projectIdentity, identity)) {
      throw new Error(`Export job ${jobId} does not belong to the current project identity`);
    }
    return job;
  }

  listJobs(projectId?: string): ExportJobSnapshot[] {
    this.hydrateKnownProjects();
    const jobs = [...this.jobs.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return projectId === undefined ? jobs : jobs.filter((job) => job.projectId === projectId);
  }

  listJobsForProject(identity: ExportJobProjectIdentity, projectDir?: string): ExportJobSnapshot[] {
    if (projectDir) this.hydrateProject(projectDir);
    return this.listJobs().filter((job) => sameProjectIdentity(job.projectIdentity, identity));
  }

  updateJob(jobId: string, patch: ExportJobPatch): ExportJobSnapshot {
    const current = this.requireJob(jobId);
    if (current.cancelled || current.status === "finalizing") return current;
    const status = patch.status ?? current.status;
    const progress = patch.progress === undefined ? current.progress : { ...current.progress, ...patch.progress };
    const updated: ExportJobSnapshot = {
      ...current,
      status,
      progress,
      updatedAt: this.clock(),
    };
    if (isActive(status)) {
      delete updated.error;
      delete updated.result;
      delete updated.completedAt;
    }
    return this.saveAndEmit(updated, this.eventTypesForPatch(current, patch));
  }

  failJob(jobId: string, error: unknown): ExportJobSnapshot {
    const current = this.requireJob(jobId);
    if (current.cancelled) return current;
    const failed: ExportJobSnapshot = {
      ...current,
      status: "failed",
      error: toErrorDetails(error),
      updatedAt: this.clock(),
    };
    return this.saveAndEmit(failed, ["status", "error"]);
  }

  completeJob(jobId: string, result: ExportJobResult & { selfCheck: ExportSelfCheck }): ExportJobSnapshot {
    const current = this.requireJob(jobId);
    if (current.cancelled || current.status === "cancelled") throw new Error("Export job cannot complete");
    const completedAt = this.clock();
    const completed: ExportJobSnapshot = {
      ...current,
      status: "succeeded",
      progress: { ratio: 1, stage: "succeeded", message: "Succeeded" },
      result: normalizeSuccessfulResult(current, result),
      completedAt,
      updatedAt: completedAt,
    };
    delete completed.error;
    return this.saveAndEmit(completed, ["status", "progress", "result"]);
  }

  /** 还没落定（queued / planning / encoding …）的任务 id。 */
  activeJobIds(): string[] {
    return [...this.jobs.values()].filter((job) => isActive(job.status)).map((job) => job.id);
  }

  async cancelJob(jobId: string): Promise<ExportJobSnapshot> {
    const current = this.requireJob(jobId);
    if (!isActive(current.status) || current.status === "finalizing") {
      throw new Error(`Export job ${jobId} is ${current.status} and is not cancellable`);
    }
    const cancelled: ExportJobSnapshot = {
      ...current,
      status: "cancelled",
      cancelled: true,
      updatedAt: this.clock(),
    };
    return this.saveAndEmit(cancelled, ["status"]);
  }

  async cancelJobForProject(identity: ExportJobProjectIdentity, jobId: string): Promise<ExportJobSnapshot> {
    this.getJobForProject(identity, jobId);
    return this.cancelJob(jobId);
  }

  verifyJobOutputForProject(identity: ExportJobProjectIdentity, jobId: string): ExportJobVerification {
    const job = this.getJobForProject(identity, jobId);
    const base = {
      jobId: job.id,
      verificationLevel: "export_job_output" as const,
      status: job.status,
      manifestIntegrity: job.manifestIntegrity,
    };
    const failed = (code: string) => ({ ...base, verified: false, contentDecoded: false, code });
    if (job.manifestIntegrity === "legacy_incomplete") return failed("legacy_incomplete_manifest");
    if (job.status !== "succeeded" || !job.result) return failed(`export_${job.status}`);
    try {
      const result = normalizeSuccessfulResult(job, job.result);
      // 历史任务仅验证文件回执，绝不补签解码成功。
      const decoded = result.selfCheck?.contentDecoded;
      // An older receipt may know only the grade. Its own full-film timeline can
      // locate empty picture tracks, never the black pixels in the encoded file.
      const { timeline, execution, textOverlays } = job.manifest;
      const { fps, range, durationFrames, tracks } = timeline;
      const pictureGaps = result.selfCheck?.contentDecoded && result.selfCheck.black !== "none"
        && !result.selfCheck.blackRanges?.length && execution.backend === "filtergraph"
        && range.startFrame === 0 && range.endFrame === durationFrames && fps > 0
        ? filmGaps(tracks, range)
          .filter(gap => !textOverlays?.some(text => text.startFrame < gap.endFrame && text.endFrame > gap.startFrame))
          .map(gap => ({ startSeconds: gap.startFrame / fps, endSeconds: gap.endFrame / fps }))
        : [];
      return {
        ...base,
        ...(decoded !== false ? { relativeOutputPath: result.relativeOutputPath } : {}),
        ...(pictureGaps.length ? { pictureGaps } : {}),
        verified: decoded !== false,
        contentDecoded: decoded === true,
        ...(decoded === false ? { code: "output_verification_failed" } : {}),
        ...(result.selfCheck ? { selfCheck: result.selfCheck } : {}),
        bytes: result.bytes,
        durationMs: result.durationMs ?? null,
      };
    } catch (error) {
      return failed(error instanceof ExportJobOutputError ? error.code : "output_verification_failed");
    }
  }

  onEvent(listener: (event: ExportJobEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private requireJob(jobId: string): ExportJobSnapshot {
    this.hydrateKnownProjects();
    const job = this.jobs.get(jobId);
    if (job === undefined) {
      throw new Error(`Export job ${jobId} was not found`);
    }
    return job;
  }

  private eventTypesForPatch(current: ExportJobSnapshot, patch: ExportJobPatch): ExportJobEventType[] {
    const eventTypes: ExportJobEventType[] = [];
    if (patch.status !== undefined && patch.status !== current.status) {
      eventTypes.push("status");
    }
    if (patch.progress !== undefined) {
      eventTypes.push("progress");
    }
    return eventTypes;
  }

  private saveAndEmit(snapshot: ExportJobSnapshot, eventTypes: ExportJobEventType[]): ExportJobSnapshot {
    let saved = snapshot;
    try {
      saved = this.store.save(snapshot);
    } catch (error) {
      // 磁盘满了，失败和取消也要有结局：写不下就先记在内存里，重开后按「没做完」收。
      if (snapshot.status !== "failed" && snapshot.status !== "cancelled") throw error;
    }
    const previous = this.jobs.get(saved.id);
    if (!isActive(saved.status) && (!previous || isActive(previous.status))) {
      const duration = Date.parse(saved.updatedAt) - Date.parse(saved.createdAt);
      recordTaskSettlement('video.export', duration, () => saved.status === 'failed'
        ? { result: 'failure', ...classifyExportFailure(saved.error) }
        : { result: saved.status === 'cancelled' ? 'cancelled' : 'success' });
    }
    return this.publish(saved, eventTypes);
  }

  private publish(saved: ExportJobSnapshot, eventTypes: ExportJobEventType[]): ExportJobSnapshot {
    this.projectDirs.add(path.resolve(saved.projectDir));
    this.jobs.set(saved.id, saved);
    for (const type of eventTypes) {
      this.emit({ type, jobId: saved.id, projectId: saved.projectId, snapshot: saved });
    }
    return saved;
  }

  private emit(event: ExportJobEvent): void {
    for (const listener of this.listeners) {
      try { listener(event); } catch { /* A closed window must not interrupt a committed export or other listeners. */ }
    }
  }

  private hydrateKnownProjects(): void {
    for (const projectDir of [...this.projectDirs]) {
      this.hydrateProject(projectDir);
    }
  }

  private hydrateProject(projectDir: string): void {
    const resolvedProjectDir = path.resolve(projectDir);
    this.projectDirs.add(resolvedProjectDir);
    for (const storedJob of this.store.loadRecentJobs(resolvedProjectDir)) {
      const job = normalizeHydratedSnapshot(storedJob);
      if (this.jobs.has(job.id)) continue; // 本会话已在跟踪，别用磁盘旧态覆盖
      if (isActive(job.status)) {
        // 上个进程崩溃/退出残留的孤儿 active job：本实例并未在跑它，却会永久占用
        // "单 active job" 名额，导致该项目再也无法导出。reap 成 failed 解锁。
        this.reapStaleActiveJob(job);
        // 半截的渲染文件和 0.25.1 及以前录屏传来的视频，任务没了就没人再用。
        for (const leftover of [FILM_WORK_DIR, "input.webm"]) {
          fs.promises.rm(path.join(createExportTempDir(resolvedProjectDir, job.id), leftover), { recursive: true, force: true })
            .catch((error) => logWarn("export", "export-job-leftover-kept", { jobId: job.id }, error));
        }
        continue;
      }
      this.jobs.set(job.id, job);
      this.projectDirs.add(path.resolve(job.projectDir));
    }
  }

  private reapStaleActiveJob(job: ExportJobSnapshot): void {
    const failed: ExportJobSnapshot = {
      ...job,
      status: "failed",
      cancelled: false,
      error: toErrorDetails(new ExportFailedError("interrupted", desktopT("export.interrupted"))),
      updatedAt: this.clock(),
    };
    if (job.projectIdentity === null) {
      this.publish(failed, ["status", "error"]);
      return;
    }
    this.saveAndEmit(failed, ["status", "error"]);
  }
}
