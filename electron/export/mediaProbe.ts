import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

import { resolveFfmpegPath } from "./ffmpegRunner";
import { ensureExecutable } from "./ensureExecutable";
import { asarUnpackedPath } from "../shared/asarUnpackedPath";
import { parseFfmpegProgressChunk } from "./ffmpegProgress";

export const MEDIA_DECODER_PROTOCOL_WHITELIST = "file,pipe,data";

export type MediaProbeMetadata = {
  kind: "image" | "video" | "audio" | "unknown";
  durationSeconds?: number;
  /** 画面自己标的长度。`durationSeconds` 是整个文件的，可能是声音那一条的；没标就没有这一项。 */
  pictureSeconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  /** ffprobe `pix_fmt`（如 rgba / yuv420p10le）；预览派生和导出色彩归一靠它判断。 */
  pixelFormat?: string;
  colorRange?: string;
  colorSpace?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  audioCodec?: string;
  hasAudio: boolean;
  sampleRate?: number;
  channels?: number;
  streamCount?: number;
};

export type BoundedProcessOptions = {
  signal?: AbortSignal;
  timeoutMs: number;
  /** `stalled`：多久没有新进度（ffmpeg `out_time` 变大）才停，慢但在动就不停；省略 = 从启动算总时长。 */
  timeoutMode?: "stalled";
  cwd?: string;
  maxStdoutBytes: number;
  maxStderrBytes: number;
  /**
   * stderr 超过 maxStderrBytes 时怎么办。
   * · 省略 / `limit`：当成失控，杀掉（`output_limit`）。探测、解码校验这类短命令的护栏，行为不变。
   * · `tail`：长跑进程的 stderr 是进度流，量随时长线性涨（ffmpeg-static b6.1.1 的 `-progress` 若按 470 字节/秒算，
   *   128 KB 撑不过 5 分钟）。进度行交给解析器、不留下：片头说的一句抱怨不会被后面几分钟的进度冲掉，
   *   交回的 stderr 有字就是真说过话。只留最后 maxStderrBytes 字节，**不因输出量杀进程**；超时、取消、stdout 上限照旧。
   */
  stderrMode?: "limit" | "tail";
  input?: Uint8Array;
  /** Binary output is consumed with backpressure. A hard process deadline can precede completion of the current write.
   * The sink owns and settles its I/O before closing files or releasing any reservation. */
  onStdoutChunk?: (chunk: Buffer) => Promise<void>;
  onProgress?: (progress: { frame?: number; outTimeMs?: number; stage?: string }) => void;
  lowPriority?: boolean;
};

/**
 * ffmpeg `-progress` 记录行：`key=value`，值是一个词（`bitrate=` / `speed=` 会在值前补空格对齐）。
 * 进度解析与「从 stderr 里挑错误行」共用这一份判据。
 */
export function isFfmpegProgressLine(line: string): boolean {
  return /^[a-z_][a-z0-9_]*=\s*\S*$/i.test(line.trim());
}

/** 没进度的时限分几格数：电脑合盖睡着时格子不走，醒来不会把好好的渲染当成卡死。 */
const STALL_TICKS = 20;
/** 没有换行的半行最多攒这么多：超过就不是进度记录（进度行几十字节），丢掉，进度解析不跟着输出量涨内存。 */
const PROGRESS_PARTIAL_LINE_MAX_CHARS = 64 * 1024;
/** 一条进度记录十来行；一直等不到 `progress=` 收尾的残行只留这么多。 */
const PROGRESS_RECORD_MAX_LINES = 64;

export class BoundedProcessError extends Error {
  code: string;

  constructor(code: string) {
    super(`Bounded process failed (${code})`);
    this.name = "BoundedProcessError";
    this.code = code;
  }
}

export type RunProbeProcess = (
  command: string,
  args: string[],
  options?: BoundedProcessOptions,
) => Promise<{ code: number | null; stdout: string; stderr: string }>;

type ProcessTreeChild = {
  pid?: number;
  killed: boolean;
  exitCode?: number | null;
  signalCode?: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals): boolean;
};

type ProcessTreeDeps = {
  platform?: NodeJS.Platform;
  killGroup?: (pid: number, signal: NodeJS.Signals) => void;
  runTaskkill?: (pid: number) => Promise<void>;
};

type BoundedProcessDependencies = {
  terminateTree?: (child: ProcessTreeChild, force: boolean) => Promise<void>;
  setPriority?: (pid: number) => void;
  cleanupGraceMs?: number;
  cleanupDeadlineMs?: number;
};

async function runWindowsTaskkill(pid: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const child = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
      shell: false,
      windowsHide: true,
      stdio: "ignore",
    });
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error("taskkill timed out"));
    }, 2_000);
    child.once("close", (code) => finish(code === 0 ? undefined : new Error("taskkill failed")));
    child.once("error", () => finish(new Error("taskkill failed")));
  });
}

// /T /F 第一次就强制结束整棵树。250 ms 后再来一次会和前一次争同一个 PID，
// 还可能把已退出误报成清理失败。按子进程对象共用结果，不用可能被复用的 PID 做键。
const windowsTerminations = new WeakMap<ProcessTreeChild, Promise<void>>();

async function terminateOnWindows(child: ProcessTreeChild, pid: number, deps: ProcessTreeDeps): Promise<void> {
  try {
    await (deps.runTaskkill ?? runWindowsTaskkill)(pid);
  } catch {
    // 写满输出管道的小程序可能已自然退出。只认这个子进程自己的退出事实，
    // 不把 taskkill 的非零结果本身当成功；收尾仍须等 close，且有原来的硬截止。
    if (child.exitCode != null || child.signalCode != null) return;
    if (!child.killed && !child.kill("SIGKILL")) throw new BoundedProcessError("process_cleanup_failed");
  }
}

export async function terminateProcessTree(
  child: ProcessTreeChild,
  force: boolean,
  deps: ProcessTreeDeps = {},
): Promise<void> {
  const pid = child.pid;
  if (!Number.isInteger(pid) || !pid || pid < 1) {
    if (!child.killed) child.kill(force ? "SIGKILL" : "SIGTERM");
    return;
  }
  const platform = deps.platform ?? process.platform;
  if (platform === "win32") {
    const pending = windowsTerminations.get(child);
    if (pending) return pending;
    const termination = terminateOnWindows(child, pid, deps);
    windowsTerminations.set(child, termination);
    return termination;
  }
  try {
    (deps.killGroup ?? process.kill)(-pid, force ? "SIGKILL" : "SIGTERM");
  } catch {
    if (!child.killed) child.kill(force ? "SIGKILL" : "SIGTERM");
  }
}

export async function runBoundedProcess(
  command: string,
  args: string[],
  options: BoundedProcessOptions,
  dependencies: BoundedProcessDependencies = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  if (options.signal?.aborted) throw new BoundedProcessError("cancelled");
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      ensureExecutable(command);
      child = spawn(command, args, {
        cwd: options.cwd,
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      reject(new BoundedProcessError("spawn_failed"));
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const tailStderr = options.stderrMode === "tail";
    const progressDecoder = new StringDecoder("utf8");
    let progressBuffer = "";
    let progressRecordLines: string[] = [];
    let furthestOutTimeMs = 0;
    let furthestFrame = 0;
    let ticksWithoutProgress = 0;
    let stdoutBytes = 0;
    /** 进程一共写了多少 stderr（limit 模式按它判超限）。 */
    let stderrBytes = 0;
    /** stderrChunks 里实际留着多少（tail 模式从头丢整块，只保证不少于上限）。 */
    let retainedStderrBytes = 0;
    let failure: Error | undefined;
    let stdoutPending = false;
    let settled = false;
    let closeSeen = false;
    let closeCode: number | null = null;
    let cleanupPending = 0;
    let cleanupRejected = false;
    let forceTimer: ReturnType<typeof setTimeout> | undefined;
    let finalTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (settled || !closeSeen || cleanupPending > 0 || stdoutPending) return;
      settled = true;
      retainWords(progressBuffer);
      clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      if (finalTimer) clearTimeout(finalTimer);
      options.signal?.removeEventListener("abort", onAbort);
      if (cleanupRejected) reject(new BoundedProcessError("process_cleanup_failed"));
      else if (failure) reject(failure);
      else {
        const stderr = Buffer.concat(stderrChunks, retainedStderrBytes);
        resolve({
          code: closeCode,
          stdout: Buffer.concat(stdoutChunks, stdoutBytes).toString("utf8"),
          stderr: (stderr.byteLength > options.maxStderrBytes ? stderr.subarray(stderr.byteLength - options.maxStderrBytes) : stderr).toString("utf8"),
        });
      }
    };

    const terminate = (force: boolean) => {
      cleanupPending += 1;
      let operation: Promise<void>;
      try { operation = (dependencies.terminateTree || terminateProcessTree)(child, force); }
      catch { cleanupRejected = true; cleanupPending -= 1; finish(); return; }
      void operation.then(
        () => { cleanupPending -= 1; finish(); },
        () => { cleanupRejected = true; cleanupPending -= 1; finish(); },
      );
    };

    const stop = (code: string) => {
      if (settled) return;
      failure ??= new BoundedProcessError(code);
      child.stdin?.destroy();
      if (cleanupPending === 0 && !forceTimer && !finalTimer) terminate(false);
      forceTimer ??= setTimeout(() => { if (!closeSeen) terminate(true); }, dependencies.cleanupGraceMs ?? 250);
      finalTimer ??= setTimeout(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        reject(new BoundedProcessError("process_cleanup_failed"));
      }, dependencies.cleanupDeadlineMs ?? 2_500);
    };
    const onAbort = () => stop("cancelled");
    const timer = options.timeoutMode === "stalled"
      ? setInterval(() => { if ((ticksWithoutProgress += 1) >= STALL_TICKS) stop("timeout"); }, Math.max(1, options.timeoutMs / STALL_TICKS))
      : setTimeout(() => stop("timeout"), Math.max(1, options.timeoutMs));
    options.signal?.addEventListener("abort", onAbort, { once: true });

    if (options.lowPriority && child.pid) {
      try {
        (dependencies.setPriority ?? ((pid: number) => os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL)))(child.pid);
      } catch {
        // Priority is a best-effort guard; process ownership and cancellation remain mandatory.
      }
    }

    child.stdout?.on("data", (raw: Buffer | string) => {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      const consume = options.onStdoutChunk;
      if (consume) {
        if (failure) return;
        child.stdout?.pause();
        stdoutPending = true;
        void (async () => consume(chunk))().catch((error: unknown) => {
          failure ??= error instanceof Error ? error : new Error("Process output could not be written");
          stop("output_write_failed");
        }).finally(() => {
          stdoutPending = false;
          child.stdout?.resume();
          finish();
        });
        return;
      }
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > options.maxStdoutBytes) {
        stop("output_limit");
        return;
      }
      stdoutChunks.push(chunk);
    });
    const retainStderr = (chunk: Buffer) => {
      stderrChunks.push(chunk);
      retainedStderrBytes += chunk.byteLength;
      // tail：从头丢整块，剩下的仍不少于上限；收尾时再精确切到最后 maxStderrBytes 字节。
      while (tailStderr && stderrChunks.length > 1 && retainedStderrBytes - stderrChunks[0]!.byteLength >= options.maxStderrBytes) {
        retainedStderrBytes -= stderrChunks.shift()!.byteLength;
      }
    };
    /** tail 模式留下的只有不是进度的行。 */
    const retainWords = (line: string) => {
      if (tailStderr && line.trim() && !isFfmpegProgressLine(line)) retainStderr(Buffer.from(`${line}\n`));
    };
    const emitProgress = (chunk: Buffer) => {
      const { onProgress } = options;
      if (!onProgress && options.timeoutMode !== "stalled" && !tailStderr) return;
      progressBuffer += progressDecoder.write(chunk);
      const lines = progressBuffer.split(/\r?\n/);
      progressBuffer = lines.pop() ?? "";
      if (progressBuffer.length > PROGRESS_PARTIAL_LINE_MAX_CHARS) {
        retainWords(progressBuffer);
        progressBuffer = "";
      }
      for (const line of lines) {
        // 混在进度流里的告警行不属于任何一条记录（tail 模式下它们可以刷屏），不进记录、不涨内存。
        if (!isFfmpegProgressLine(line)) {
          retainWords(line);
          continue;
        }
        const trimmed = line.trim();
        progressRecordLines.push(trimmed);
        if (!trimmed.startsWith("progress=")) {
          if (progressRecordLines.length > PROGRESS_RECORD_MAX_LINES) progressRecordLines.shift();
          continue;
        }
        const parsed = parseFfmpegProgressChunk(progressRecordLines.join("\n"));
        progressRecordLines = [];
        if (parsed.outTimeMs === undefined && parsed.progress === undefined) continue;
        const { frame = 0, outTimeMs = 0 } = parsed;
        if (outTimeMs > furthestOutTimeMs || frame > furthestFrame) {
          furthestOutTimeMs = Math.max(furthestOutTimeMs, outTimeMs);
          furthestFrame = Math.max(furthestFrame, frame);
          ticksWithoutProgress = 0;
        }
        try {
          onProgress?.({
            ...(parsed.frame !== undefined ? { frame: parsed.frame } : {}),
            ...(parsed.outTimeMs !== undefined ? { outTimeMs: parsed.outTimeMs } : {}),
            ...(parsed.progress !== undefined ? { stage: parsed.progress } : {}),
          });
        } catch {
          // 进度只是给人看的投影：监听方抛错不能变成主进程未捕获异常，也不能停掉这个进程。
        }
      }
    };
    child.stderr?.on("data", (raw: Buffer | string) => {
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      stderrBytes += chunk.byteLength;
      if (stderrBytes > options.maxStderrBytes && !tailStderr) {
        stop("output_limit");
        return;
      }
      if (!tailStderr) retainStderr(chunk);
      emitProgress(chunk);
    });
    child.stdin?.on("error", () => {
      if (!failure) stop("spawn_failed");
    });
    child.on("error", () => {
      if (!settled) stop("spawn_failed");
    });
    child.on("close", (code) => {
      if (settled) return;
      closeSeen = true;
      closeCode = code;
      if (forceTimer) clearTimeout(forceTimer);
      finish();
    });

    if (options.signal?.aborted) {
      onAbort();
      return;
    }
    if (options.input) child.stdin?.end(Buffer.from(options.input));
    else child.stdin?.end();
  });
}

export class MediaProbeError extends Error {
  /**
   * probe_unavailable = ffprobe 找不到 / 起不来（能力不可用，换哪个文件都一样）；
   * probe_failed = ffprobe 跑了，但这一个文件没读出来（非 0 退出 / 超时 / 输出超限 / 被中止）。
   * 两者下一步不同（重装 vs 换文件），所以分成两个码，调用方不必去解析 message。
   */
  code: "missing_file" | "probe_unavailable" | "probe_failed" | "unsupported_media" | "invalid_probe_output";

  constructor(code: MediaProbeError["code"], message: string) {
    super(message);
    this.name = "MediaProbeError";
    this.code = code;
  }
}

/** ffprobe 进程这一步的失败 → 探测错误码（probeMediaMetadata / probeMediaBytes 共用这一份判据）。 */
function probeProcessError(error: unknown): MediaProbeError {
  if (!(error instanceof BoundedProcessError)) return new MediaProbeError("probe_unavailable", "ffprobe failed to start");
  return new MediaProbeError(error.code === "spawn_failed" ? "probe_unavailable" : "probe_failed", `ffprobe process ${error.code}`);
}

type FfprobeStream = Record<string, unknown> & {
  codec_type?: unknown;
  codec_name?: unknown;
  pix_fmt?: unknown;
  color_range?: unknown;
  color_space?: unknown;
  color_primaries?: unknown;
  color_transfer?: unknown;
  width?: unknown;
  height?: unknown;
  avg_frame_rate?: unknown;
  r_frame_rate?: unknown;
  sample_rate?: unknown;
  channels?: unknown;
  nb_frames?: unknown;
  duration?: unknown;
  tags?: unknown;
  disposition?: unknown;
};

type FfprobeOutput = {
  streams?: unknown;
  format?: unknown;
};

const IMAGE_LIKE_CODECS = new Set(["apng", "bmp", "gif", "jpeg", "jpg", "mjpeg", "png", "tiff", "webp"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finitePositiveNumber(value: unknown): number | undefined {
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
}

function finitePositiveInteger(value: unknown): number | undefined {
  const numeric = finitePositiveNumber(value);
  return numeric !== undefined && Number.isInteger(numeric) ? numeric : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

const UNKNOWN_COLOR_TAGS = new Set(["unknown", "unspecified", "reserved"]);

function knownColorTag(value: unknown): string | undefined {
  const tag = stringValue(value)?.toLowerCase();
  return tag && !UNKNOWN_COLOR_TAGS.has(tag) ? tag : undefined;
}

function parseRational(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const trimmed = value.trim();
  if (trimmed.includes("/")) {
    const [numeratorRaw, denominatorRaw] = trimmed.split("/", 2);
    const numerator = Number(numeratorRaw);
    const denominator = Number(denominatorRaw);
    if (Number.isFinite(numerator) && Number.isFinite(denominator) && numerator > 0 && denominator > 0) {
      return numerator / denominator;
    }
    return undefined;
  }
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
}

function parseDuration(format: unknown, videoStream?: FfprobeStream, audioStream?: FfprobeStream): number | undefined {
  if (isRecord(format)) {
    const duration = finitePositiveNumber(format.duration);
    if (duration !== undefined) return duration;
  }
  return finitePositiveNumber(videoStream?.duration) ?? finitePositiveNumber(audioStream?.duration);
}

/** 画面自己标的长度。webm / mkv 不写在 duration 里，写在标签里（时:分:秒）。 */
function parsePictureDuration(stream: FfprobeStream | undefined): number | undefined {
  const tag = isRecord(stream?.tags) ? stringValue(stream.tags.DURATION) : undefined;
  return finitePositiveNumber(stream?.duration) ?? finitePositiveNumber(tag?.split(":").reduce((total, part) => total * 60 + Number(part), 0));
}

function isStillImage(videoStream: FfprobeStream | undefined, durationSeconds: number | undefined): boolean {
  if (!videoStream) return false;
  const codec = stringValue(videoStream.codec_name)?.toLowerCase();
  const nbFrames = finitePositiveInteger(videoStream.nb_frames);
  if (codec && IMAGE_LIKE_CODECS.has(codec) && (durationSeconds === undefined || durationSeconds <= 0.1 || nbFrames === 1)) {
    return true;
  }
  return durationSeconds === undefined && nbFrames === 1;
}

function isAttachedPicture(stream: FfprobeStream): boolean {
  return isRecord(stream.disposition) && (stream.disposition.attached_pic === 1 || stream.disposition.attached_pic === true);
}

export function parseFfprobeJson(json: string): MediaProbeMetadata {
  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(json) as FfprobeOutput;
  } catch (error) {
    throw new MediaProbeError("invalid_probe_output", `Invalid ffprobe JSON: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!isRecord(parsed) || !Array.isArray(parsed.streams)) {
    throw new MediaProbeError("invalid_probe_output", "ffprobe output must contain a streams array");
  }

  const streams = parsed.streams.filter(isRecord) as FfprobeStream[];
  if (streams.length === 0) {
    throw new MediaProbeError("unsupported_media", "ffprobe output did not contain media streams");
  }

  const videoStream = streams.find((stream) => stream.codec_type === "video" && !isAttachedPicture(stream));
  const audioStream = streams.find((stream) => stream.codec_type === "audio");
  if (!videoStream && !audioStream) {
    throw new MediaProbeError("unsupported_media", "ffprobe output did not contain audio or video streams");
  }

  const durationSeconds = parseDuration(parsed.format, videoStream, audioStream);
  const width = finitePositiveInteger(videoStream?.width);
  const height = finitePositiveInteger(videoStream?.height);
  const fps = parseRational(videoStream?.avg_frame_rate) ?? parseRational(videoStream?.r_frame_rate);
  const videoCodec = stringValue(videoStream?.codec_name);
  const pixelFormat = stringValue(videoStream?.pix_fmt);
  const colorRange = knownColorTag(videoStream?.color_range);
  const colorSpace = knownColorTag(videoStream?.color_space);
  const colorPrimaries = knownColorTag(videoStream?.color_primaries);
  const colorTransfer = knownColorTag(videoStream?.color_transfer);
  const audioCodec = stringValue(audioStream?.codec_name);
  const sampleRate = finitePositiveInteger(audioStream?.sample_rate);
  const channels = finitePositiveInteger(audioStream?.channels);
  const hasAudio = audioStream !== undefined;
  const kind: MediaProbeMetadata["kind"] = videoStream
    ? isStillImage(videoStream, durationSeconds) && !hasAudio
      ? "image"
      : "video"
    : audioStream
      ? "audio"
      : "unknown";

  const metadata: MediaProbeMetadata = { kind, hasAudio, streamCount: streams.length };
  if (durationSeconds !== undefined && kind !== "image") metadata.durationSeconds = durationSeconds;
  const pictureSeconds = kind === "video" ? parsePictureDuration(videoStream) : undefined;
  if (pictureSeconds !== undefined) metadata.pictureSeconds = pictureSeconds;
  if (width !== undefined) metadata.width = width;
  if (height !== undefined) metadata.height = height;
  if (fps !== undefined && kind !== "image") metadata.fps = fps;
  if (videoCodec !== undefined) metadata.videoCodec = videoCodec;
  if (pixelFormat !== undefined) metadata.pixelFormat = pixelFormat;
  if (colorRange !== undefined) metadata.colorRange = colorRange;
  if (colorSpace !== undefined) metadata.colorSpace = colorSpace;
  if (colorPrimaries !== undefined) metadata.colorPrimaries = colorPrimaries;
  if (colorTransfer !== undefined) metadata.colorTransfer = colorTransfer;
  if (audioCodec !== undefined) metadata.audioCodec = audioCodec;
  if (sampleRate !== undefined) metadata.sampleRate = sampleRate;
  if (channels !== undefined) metadata.channels = channels;

  return metadata;
}

function commandExists(command: string): boolean {
  if (!command) return false;
  const runtimeCommand = asarUnpackedPath(command);
  if (path.isAbsolute(runtimeCommand)) return fs.existsSync(runtimeCommand);
  const pathParts = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  return pathParts.some((dir) => fs.existsSync(path.join(dir, runtimeCommand)));
}

function siblingFfprobePath(ffmpegPath: string): string {
  if (!ffmpegPath || !path.isAbsolute(ffmpegPath)) return "";
  const executableName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  return path.join(path.dirname(asarUnpackedPath(ffmpegPath)), executableName);
}

function bundledFfprobePath(): string {
  // 打包随附的 ffprobe（@ffprobe-installer），让"双击即用"用户无需自装 ffprobe 即可探测音轨
  try {
    const installer = require("@ffprobe-installer/ffprobe") as { path?: string };
    const installerPath = typeof installer?.path === "string" ? asarUnpackedPath(installer.path) : "";
    return installerPath && commandExists(installerPath) ? installerPath : "";
  } catch {
    return "";
  }
}

/**
 * ffprobe 可执行文件的**唯一**解析口（导出给同样需要探测源视频的主进程模块用，
 * 例如深度视频节点的 prepare —— 第二份解析顺序就是第二个「为什么这台机器上找不到 ffprobe」）。
 */
export function resolveFfprobePath(explicitFfprobePath?: string, explicitFfmpegPath?: string): string {
  if (typeof explicitFfprobePath === "string" && explicitFfprobePath.trim()) return explicitFfprobePath.trim();
  const envProbePath = String(process.env.NOMI_FFPROBE_PATH || "").trim();
  if (envProbePath) return envProbePath;

  const bundled = bundledFfprobePath();
  if (bundled) return bundled;

  const ffmpegPath = resolveFfmpegPath(explicitFfmpegPath);
  const sibling = siblingFfprobePath(ffmpegPath);
  if (sibling && commandExists(sibling)) return sibling;

  const executableName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  return commandExists(executableName) ? executableName : "";
}

export async function probeMediaMetadata(
  inputPath: string,
  options: {
    ffprobePath?: string;
    ffmpegPath?: string;
    runProcess?: RunProbeProcess;
    signal?: AbortSignal;
    timeoutMs?: number;
    maxStdoutBytes?: number;
    maxStderrBytes?: number;
  } = {},
): Promise<MediaProbeMetadata> {
  const absoluteInputPath = path.resolve(inputPath);
  if (!fs.existsSync(absoluteInputPath) || !fs.statSync(absoluteInputPath).isFile()) {
    throw new MediaProbeError("missing_file", `Media file does not exist: ${absoluteInputPath}`);
  }

  const ffprobePath = resolveFfprobePath(options.ffprobePath, options.ffmpegPath);
  if (!ffprobePath) {
    throw new MediaProbeError("probe_unavailable", "ffprobe executable could not be resolved");
  }

  const args = ["-v", "error", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-print_format", "json", "-show_format", "-show_streams", absoluteInputPath];
  const hasExplicitProcessLimits = options.signal !== undefined
    || options.timeoutMs !== undefined
    || options.maxStdoutBytes !== undefined
    || options.maxStderrBytes !== undefined;
  const processOptions: BoundedProcessOptions = {
    timeoutMs: options.timeoutMs ?? 15_000,
    maxStdoutBytes: options.maxStdoutBytes ?? 256 * 1024,
    maxStderrBytes: options.maxStderrBytes ?? 64 * 1024,
    ...(options.signal ? { signal: options.signal } : {}),
  };
  let result: Awaited<ReturnType<RunProbeProcess>>;
  try {
    if (!options.runProcess) result = await runBoundedProcess(ffprobePath, args, processOptions);
    else if (hasExplicitProcessLimits) result = await options.runProcess(ffprobePath, args, processOptions);
    else result = await options.runProcess(ffprobePath, args);
  } catch (error) {
    throw probeProcessError(error);
  }

  if (result.code !== 0) {
    const detail = result.stderr.trim() || `ffprobe exited with code ${result.code}`;
    throw new MediaProbeError("probe_failed", detail);
  }

  return parseFfprobeJson(result.stdout);
}

type ProbeBytesOptions = {
  ffprobePath?: string;
  ffmpegPath?: string;
  runProcess?: RunProbeProcess;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
};

export async function probeMediaBytes(
  bytes: Uint8Array,
  options: ProbeBytesOptions = {},
): Promise<MediaProbeMetadata> {
  const ffprobePath = resolveFfprobePath(options.ffprobePath, options.ffmpegPath);
  if (!ffprobePath) throw new MediaProbeError("probe_unavailable", "ffprobe executable could not be resolved");
  const args = ["-v", "error", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-print_format", "json", "-show_format", "-show_streams", "pipe:0"];
  const processOptions: BoundedProcessOptions = {
    timeoutMs: options.timeoutMs ?? 15_000,
    maxStdoutBytes: options.maxStdoutBytes ?? 256 * 1024,
    maxStderrBytes: options.maxStderrBytes ?? 64 * 1024,
    input: bytes,
    ...(options.signal ? { signal: options.signal } : {}),
  };
  let result: Awaited<ReturnType<RunProbeProcess>>;
  try {
    result = await (options.runProcess ?? runBoundedProcess)(ffprobePath, args, processOptions);
  } catch (error) {
    throw probeProcessError(error);
  }
  if (result.code !== 0) throw new MediaProbeError("probe_failed", "ffprobe rejected the media payload");
  return parseFfprobeJson(result.stdout);
}

export class MediaDecodeError extends Error {
  code: "decode_failed";

  /** stopped：没读完就停了（到点、组件起不来……），不等于文件坏了。 */
  constructor(readonly stopped?: string) {
    super("Media decoder rejected the payload");
    this.name = "MediaDecodeError";
    this.code = "decode_failed";
  }
}

type MediaDecodeOptions = {
  /** 和渲染一样宽松：有小毛病但画得出来就算能用。省略 = 有一点错就拒。 */
  lenient?: boolean;
  lowPriority?: boolean;
  ffmpegPath?: string;
  runProcess?: RunProbeProcess;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
};

async function decodeMediaInput(
  input: string,
  kind: "video" | "audio",
  options: MediaDecodeOptions = {},
  inputBytes?: Uint8Array,
): Promise<void> {
  const ffmpegPath = resolveFfmpegPath(options.ffmpegPath);
  if (!ffmpegPath) throw new MediaDecodeError("spawn_failed");
  const args = [
    "-hide_banner", "-v", "error", ...(options.lenient ? [] : ["-xerror", "-err_detect", "explode"]),
    "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-i", input,
    "-map", kind === "video" ? "0:v:0" : "0:a:0",
    ...(kind === "video" ? ["-frames:v", "1"] : ["-t", "1"]),
    "-f", "null", "-",
  ];
  const processOptions: BoundedProcessOptions = {
    timeoutMs: options.timeoutMs ?? 20_000,
    maxStdoutBytes: options.maxStdoutBytes ?? 16 * 1024,
    maxStderrBytes: options.maxStderrBytes ?? 64 * 1024,
    ...(inputBytes ? { input: inputBytes } : {}),
    ...(options.lowPriority ? { lowPriority: true } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
  try {
    const result = await (options.runProcess ?? runBoundedProcess)(ffmpegPath, args, processOptions);
    if (result.code !== 0) throw new MediaDecodeError();
  } catch (error) {
    if (error instanceof MediaDecodeError) throw error;
    throw new MediaDecodeError(error instanceof BoundedProcessError ? error.code : undefined);
  }
}

/** Decode a bounded Nomi-owned file so containers with a trailing index (e.g. MP4) can seek. */
export async function decodeMediaFile(
  inputPath: string,
  kind: "video" | "audio",
  options: MediaDecodeOptions = {},
): Promise<void> {
  const absoluteInputPath = path.resolve(inputPath);
  try {
    if (!fs.existsSync(absoluteInputPath) || !fs.statSync(absoluteInputPath).isFile()) {
      throw new Error("not a regular file");
    }
  } catch {
    throw new MediaDecodeError();
  }
  return decodeMediaInput(absoluteInputPath, kind, options);
}

/** Decode immutable bytes over stdin. Kept for callers whose input is not yet file-backed. */
export async function decodeMediaBytes(
  bytes: Uint8Array,
  kind: "video" | "audio",
  options: MediaDecodeOptions = {},
): Promise<void> {
  return decodeMediaInput("pipe:0", kind, options, bytes);
}
