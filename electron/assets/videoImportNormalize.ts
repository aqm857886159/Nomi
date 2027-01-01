// 导入视频「可播放归一化」（2026-07-28 群反馈根治：上传参考视频灰壳/0:00/播放键失灵）。
//
// 根因：导入链路只按 MIME 前缀放行，落盘零 codec 探测——手机 HEVC/H.265、AVI/MPEG 容器等
// Chromium 解不了的视频进了画布，原生 <video> 静默解码失败（loadedmetadata 永不触发）。
// ffprobe/ffmpeg 本就打包随附（导出/抽帧在用），导入却一次没碰。此处补上：原件检查完整后再探测，
// Chromium 播不了的转成 H.264+AAC MP4（顺带提升 vendor 参考上传兼容性——HEVC mov 不少供应商也拒收）。
//
// 与导出域的 renderFilm 不是并行版：那是「时间轴 → 成片」；这里是「任意外来视频 → 可预览资产」（保留音轨、无 profile、失败必须回退原样不挡导入）。
//
// 进程的主人是共享的有界运行器 runBoundedProcess（2026-10-27）：取消 / 窗口没了 / 退出都杀整个进程组、
// 删半成品；取消不是失败，不回退原样、不发布半成品。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { progressFromOutTime } from "../export/ffmpegProgress";
import {
  BoundedProcessError,
  probeMediaMetadata,
  runBoundedProcess,
  type MediaProbeMetadata,
} from "../export/mediaProbe";
import { registerInflightProbe } from "../inflightProbe";
import { logWarn } from "../logging/logger";
import { createPreviewScratchDir, createUploadStagingDir, prepareVideoOutput, removeScratchAfterUse, VIDEO_OUTPUT } from "./scratchCleanup";
import { playableVideoCodecs } from "./videoPlaybackSupport";
import { inspectMediaDecode } from "./generatedMediaDecode";
import { readAssetHeader } from "./assetBytes";
import { resolveContentType } from "./mediaTypes";

// 容器与音频仍按 Chromium 跨平台稳解的安全集判。**视频 codec 不再是常量**：
// 2026-09-14 起问本机（videoPlaybackSupport，渲染层 MediaSource.isTypeSupported 探测结果）——
// 原来的 hardcode 白名单刻意排除 HEVC「按最差平台归一」，代价是本机 55–110ms 就能播的片子
// 要白等十几分钟的整段转码。无音轨视为可播。
const PLAYABLE_CONTAINER_EXTS = new Set(["mp4", "m4v", "mov", "webm", "ogg", "ogv"]);
const PLAYABLE_AUDIO_CODECS = new Set(["aac", "mp3", "opus", "vorbis", "flac"]);

// 只换容器时，哪些流能原样进 MP4、进去以后 Chromium 还放得了：
// · 视频：VP8 进不了 MP4（封装器直接拒）；H.264 / HEVC / VP9 / AV1 能进，前提是本机能放这个 codec。
// · 音频：为保证 Chromium 跨平台播放 MP4，只原样拷贝 AAC 和 MP3，Opus 等其他音轨统一转 AAC。
// 不在集合里的：视频走整段重编码，音频转 AAC。不加 profile / 像素格式判据。
const MP4_COPY_VIDEO_CODECS = new Set(["h264", "hevc", "vp9", "av1"]);
const MP4_COPY_AUDIO_CODECS = new Set(["aac", "mp3"]);

/** 该视频要不要归一化。返回原因串（记进资产 meta / 日志），null = 本就可播。 */
export function videoNeedsPlayabilityTranscode(
  fileName: string,
  probe: MediaProbeMetadata,
  playableCodecs: ReadonlySet<string> = playableVideoCodecs(),
): string | null {
  const ext = path.extname(String(fileName || "")).replace(/^\./, "").toLowerCase();
  const videoCodec = (probe.videoCodec || "").toLowerCase();
  if (!playableCodecs.has(videoCodec)) return `codec:${videoCodec || "unknown"}`;
  if (!PLAYABLE_CONTAINER_EXTS.has(ext)) return `container:${ext || "unknown"}`;
  if (probe.hasAudio) {
    const audioCodec = (probe.audioCodec || "").toLowerCase();
    if (!PLAYABLE_AUDIO_CODECS.has(audioCodec)) return `audio:${audioCodec || "unknown"}`;
  }
  return null;
}

/** 归一化怎么做：`copy` = 原样换进 MP4；`encode` = libx264 整段重编码；`aac` = 音轨转 AAC。 */
export type PlayableMp4Plan = { video: "copy" | "encode"; audio: "copy" | "aac" };

/**
 * 要归一化（reason 非 null）时怎么换。视频 codec 本机能放、且能原样进 MP4 → 只换容器；
 * 音轨不在可原样拷贝的集合 → 只把音频转 AAC。其余整段重编码（音频一并转 AAC）。
 */
export function playableMp4Plan(
  reason: string,
  probe: MediaProbeMetadata,
  playableCodecs: ReadonlySet<string> = playableVideoCodecs(),
): PlayableMp4Plan {
  const videoCodec = (probe.videoCodec || "").toLowerCase();
  const videoCopy = !reason.startsWith("codec:")
    && reason !== "probe_failed"
    && playableCodecs.has(videoCodec)
    && MP4_COPY_VIDEO_CODECS.has(videoCodec);
  if (!videoCopy) return { video: "encode", audio: "aac" };
  const audioCopy = !probe.hasAudio || MP4_COPY_AUDIO_CODECS.has((probe.audioCodec || "").toLowerCase());
  return { video: "copy", audio: audioCopy ? "copy" : "aac" };
}

export function maxTranscodeThreads(cpuCount = os.cpus().length): number {
  return Math.max(1, Math.floor(cpuCount) - 2);
}

const MIN_TRANSCODE_TIMEOUT_MS = 30 * 60 * 1000;
const TRANSCODE_TIMEOUT_MS_PER_SOURCE_SECOND = 10 * 1000;
const UNKNOWN_DURATION_TRANSCODE_TIMEOUT_MS = 2 * 60 * 60 * 1000;

/**
 * 一次归一化最多跑多久。慢机器软编 4K 只有 0.2–0.3 倍速，写死 30 分钟会把 9 分钟的片子按超时杀掉、
 * 退回放不了的原片；所以按片长给 10 倍余量，不低于 30 分钟；探不到片长给 2 小时。
 * 用户随时可以放弃（切项目 / 关窗口 / 退出），那条信号会停掉它，这里只兜「卡死」。
 */
export function transcodeTimeoutMs(durationSeconds: number | undefined): number {
  if (!(typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0)) {
    return UNKNOWN_DURATION_TRANSCODE_TIMEOUT_MS;
  }
  return Math.max(MIN_TRANSCODE_TIMEOUT_MS, Math.ceil(durationSeconds * TRANSCODE_TIMEOUT_MS_PER_SOURCE_SECOND));
}

/** 整段重编码参数（H.264+AAC MP4，faststart 便于流式预览；奇数边夹到偶数满足 libx264）。纯函数，可单测。 */
export function transcodeArgsForPlayableMp4(inputPath: string, outputPath: string, threads = maxTranscodeThreads()): string[] {
  return [
    "-n",
    "-i", inputPath,
    "-threads", String(Math.max(1, Math.floor(threads))),
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "18",
    "-pix_fmt", "yuv420p",
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
    "-c:a", "aac",
    "-b:a", "192k",
    "-movflags", "+faststart",
    outputPath,
  ];
}

/**
 * 只换容器的参数：视频流原样拷；音轨只取第一条（探测判的就是它，多条音轨各判各的会让 copy 拷进进不了 MP4 的那条），
 * 拷不了就转 AAC。纯函数，可单测。
 */
export function remuxArgsForPlayableMp4(inputPath: string, outputPath: string, audioCopy: boolean): string[] {
  return [
    "-n",
    "-i", inputPath,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-c:v", "copy",
    "-c:a", audioCopy ? "copy" : "aac",
    "-movflags", "+faststart",
    outputPath,
  ];
}

export function playableMp4FileName(fileName: string): string {
  const base = path.basename(String(fileName || "video"), path.extname(String(fileName || "")));
  return `${base || "video"}.mp4`;
}

type VideoNormalizeOptions = {
  signal?: AbortSignal;
  admitOutput?: (writtenBytes: number, outputPath: string) => void;
  /**
   * 转换进度（0..1）。一开始报一次 0（= 开始转换）；之后只有探到片长才报比例、跑完报 1。
   * 片长未知时只有开头那个 0——不编一个比例，界面据此显示不带百分比的「转换格式」。
   */
  onProgress?: (ratio: number) => void;
  playableCodecs?: ReadonlySet<string>;
};

// 在途的导入转码（连同它用的临时目录），不管从哪扇门进来：界面导入、拷贝文件、懒自愈、Agent 的 asset.import。
// 退出排空按这张表停进程、等收尾——调用方传没传信号、那个信号接没接到退出，都不影响它被停掉
// （Agent 那扇门的请求信号过不了回环 RPC 的 JSON，到这里就没了）。
const inflightTranscodes = new Map<AbortController, Promise<void>>();
let acceptingTranscodes = true;

async function abortInflightTranscodes(): Promise<number> {
  const pending = [...inflightTranscodes.entries()];
  for (const [controller] of pending) controller.abort();
  await Promise.all(pending.map(([, settled]) => settled));
  return pending.length;
}

registerInflightProbe("video-import-transcodes", {
  count: () => inflightTranscodes.size,
  settle: async () => { await abortInflightTranscodes(); },
});

/**
 * 应用退出：此后不再起新的导入转码；在途的全部中止（杀进程组、删半成品和临时目录）并等它们落定。返回停了几件。
 * 幂等：退出排空会先「立刻停」、再在收尾链里「等落定」，各调一次。
 */
export async function stopVideoImportTranscodes(): Promise<number> {
  acceptingTranscodes = false;
  return abortInflightTranscodes();
}

/** Vitest 隔离用：把退出排空关上的门重新打开（生产里退出了就不再开）。 @internal 只给测试用 */
export function resetVideoImportTranscodesForTests(): void {
  acceptingTranscodes = true;
}

/** 一段导入转码登记进在途表：中止信号 = 调用方的 + 退出排空的；连收尾都做完才出表。 */
async function trackImportTranscode<T>(callerSignal: AbortSignal | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (!acceptingTranscodes) throw new BoundedProcessError("cancelled");
  const owner = new AbortController();
  let settle: () => void = () => undefined;
  inflightTranscodes.set(owner, new Promise<void>((resolve) => { settle = resolve; }));
  try {
    return await work(callerSignal ? AbortSignal.any([callerSignal, owner.signal]) : owner.signal);
  } finally {
    inflightTranscodes.delete(owner);
    settle();
  }
}

declare const allocatedVideoDirectory: unique symbol;
type VideoScratchDir = string & { readonly [allocatedVideoDirectory]: true };

/**
 * 导入使用项目同卷暂存，临时预览用系统目录。建、用、删整段登记在在途表里，退出排空等它连目录一起删完才算落定。
 * 产物还要拿去落进项目（读字节 / 拷进项目）的调用方用它，不要自己 mkdtemp——自己建的目录退出时没人等。
 */
export function withVideoImportScratchDir<T>(
  location: "nomi-canvas-preview-" | { projectRoot: string },
  signal: AbortSignal | undefined,
  work: (scratchDir: VideoScratchDir, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  return trackImportTranscode(signal, async (scoped) => {
    const scratchDir = typeof location === "string"
      ? await createPreviewScratchDir()
      : await createUploadStagingDir(location.projectRoot);
    try {
      return await work(scratchDir as VideoScratchDir, scoped);
    } finally {
      await removeScratchAfterUse(scratchDir);
    }
  });
}

/** ffmpeg 非 0 退出时给日志的一句话：最后几行。 */
function ffmpegFailureMessage(stderr: string, code: number | null): string {
  const lines = stderr.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.slice(-3).join(" ") || `ffmpeg exited with code ${code}`;
}

/** 旧片与普通导入共用同一份分配和退出登记，副本入库完成后才收尾。 */
export function transcodeFileToPlayableMp4IfNeeded<T>(
  inputPath: string,
  fileName: string,
  options: VideoNormalizeOptions & { projectRoot: string },
  consume: (copy: NonNullable<Awaited<ReturnType<typeof normalizeToPlayableMp4>>>, signal: AbortSignal) => Promise<T>,
): Promise<T | null> {
  return withVideoImportScratchDir(options, options.signal, async (directory, signal) => {
    const source = await inspectVideoForImport(inputPath, fileName, signal);
    if (source.verdict !== "decodable") return null;
    const copy = await normalizeToPlayableMp4(source, fileName, directory, { ...options, signal });
    return copy ? consume(copy, signal) : null;
  });
}

export async function inspectVideoForImport(inputPath: string, fileName: string, signal: AbortSignal) {
  const contentType = resolveContentType(fileName, await readAssetHeader(inputPath));
  const size = (await fs.promises.stat(inputPath)).size;
  const verdict = await inspectMediaDecode({ kind: "video", stagedPath: inputPath, byteLength: size, contentType, signal });
  return { ...verdict, inputPath, byteLength: size };
}

/** 导入已在项目暂存件上完成检查，旧资产自愈也须先取得同一种判决。 */
export async function normalizeToPlayableMp4(
  source: Extract<Awaited<ReturnType<typeof inspectVideoForImport>>, { verdict: "decodable" }>,
  fileName: string,
  outputDir: VideoScratchDir,
  options: VideoNormalizeOptions & { signal: AbortSignal },
): Promise<{ outputPath: string; reason: string; verify: Awaited<ReturnType<typeof prepareVideoOutput>>["verify"] } | null> {
  const { signal } = options;
  const { inputPath } = source;
  signal.throwIfAborted();
  const playableCodecs = options.playableCodecs ?? playableVideoCodecs();
  let reason: string | null;
  let probe: MediaProbeMetadata;
  try {
    probe = await probeMediaMetadata(inputPath, { signal });
    reason = videoNeedsPlayabilityTranscode(fileName, probe, playableCodecs);
  } catch {
    // 探测被同一个信号截断 = 这次导入被放弃，不是「探测失败」。
    if (signal.aborted) throw new BoundedProcessError("cancelled");
    reason = "probe_failed";
    probe = { kind: "video", hasAudio: false };
  }
  if (!reason) return null;

  const outputPath = path.join(outputDir, VIDEO_OUTPUT);
  const { admitOutput } = options;
  const plan = playableMp4Plan(reason, probe, playableCodecs);
  const args = plan.video === "encode"
    ? transcodeArgsForPlayableMp4(inputPath, outputPath)
    : remuxArgsForPlayableMp4(inputPath, outputPath, plan.audio === "copy");
  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) throw new Error("ffmpeg executable could not be resolved");
  const durationMs = typeof probe.durationSeconds === "number" && probe.durationSeconds > 0 ? probe.durationSeconds * 1000 : undefined;

  try {
    options.onProgress?.(0);
    if (signal.aborted) throw new BoundedProcessError("cancelled");
    const output = await prepareVideoOutput(outputDir);
    const releasePartial = async () => {
      try {
        await output.closed(Boolean(admitOutput));
      } catch (error) {
        logWarn("assets", "video-scratch-cleanup-deferred", undefined, error);
      }
    };
    // -loglevel error：只留真正的错误，警告刷屏不再挤占 stderr；进度走 -progress，tail 模式不因量杀进程。
    // 坏包不能被换封装或重编码抹掉。转换失败时导入原件，由上传回执给出播放提醒。
    // The local import writes guarded binary chunks. Other callers retain direct, fast-start output.
    const outputArgs = admitOutput
      ? [...args.slice(0, -3), "-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"]
      : args;
    let writer: fs.promises.FileHandle | undefined;
    let written = 0;
    const encode = async () => {
      try {
        // Own the handle before the subprocess has a deadline or can offer a chunk.
        if (admitOutput) {
          writer = await fs.promises.open(outputPath, "wx", 0o600);
          output.observe(await writer.stat({ bigint: true }));
        }
        signal.throwIfAborted();
        const sink = writer;
        return await runBoundedProcess(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:2", "-xerror", ...outputArgs], {
          timeoutMs: transcodeTimeoutMs(probe.durationSeconds),
          maxStdoutBytes: 64 * 1024,
          maxStderrBytes: 128 * 1024,
          stderrMode: "tail",
          lowPriority: plan.video === "encode",
          signal,
          ...(admitOutput && sink && { onStdoutChunk: async (chunk: Buffer) => {
            signal.throwIfAborted();
            admitOutput(written + chunk.length, outputPath);
            await sink.writeFile(chunk);
            written += chunk.length;
          } }),
          onProgress: (progress) => {
            if (!admitOutput) output.observe();
            if (durationMs !== undefined && progress.outTimeMs !== undefined) options.onProgress?.(progressFromOutTime(progress.outTimeMs, durationMs));
          },
        });
      } finally {
        // FileHandle.close drains the write already submitted by the binary sink.
        await writer?.close();
      }
    };
    const result = await encode().catch(async (error: unknown) => {
      const uncertainChild = error instanceof BoundedProcessError && error.code === "process_cleanup_failed";
      // A child whose exit is unconfirmed may still be reading the original scratch file.
      if (!uncertainChild && (admitOutput || (error instanceof BoundedProcessError && ["cancelled", "timeout", "output_limit"].includes(error.code)))) {
        await releasePartial();
      }
      throw error;
    });
    if (result.code !== 0) {
      // -n can refuse a name claimed after our preflight. A refusal cannot confer ownership.
      if (!/already exists|not overwriting|file exists/i.test(result.stderr)) await releasePartial();
      const failure = new Error(ffmpegFailureMessage(result.stderr, result.code));
      if (admitOutput && /no space left on device|disk quota exceeded/i.test(result.stderr)) {
        throw Object.assign(failure, { code: "ENOSPC" });
      }
      throw failure;
    }
    const stat = await output.closed(Boolean(admitOutput));
    if (signal.aborted) throw new BoundedProcessError("cancelled");
    if (!stat || stat.size <= 0n) throw new Error("transcoded mp4 is empty");
    const derivative = await inspectMediaDecode({ kind: "video", stagedPath: outputPath, byteLength: Number(stat.size), contentType: "video/mp4", signal });
    if (derivative.verdict !== "decodable") throw new Error(`Playback copy verification failed (${derivative.reason})`);
    if (durationMs !== undefined) options.onProgress?.(1);
    output.verify();
    return { outputPath, reason, verify: output.verify };
  } catch (error) {
    // 统一由分配者在消费回调结束后释放，失败时也绝不按目标名删文件。
    if (signal.aborted) throw new BoundedProcessError("cancelled");
    throw error;
  }
}
