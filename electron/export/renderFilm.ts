// 时间轴 → 成片，全仓唯一的一条路：编好的滤镜图交给 ffmpeg，直接读原素材。界面、Agent、制作流程导出都走 renderFilm。
import fs from "node:fs/promises";
import path from "node:path";

import { desktopT } from "../desktopStrings";
import { renameWithRetry } from "../jsonFile";
import { logError, logWarn } from "../logging/logger";
import { ExportCancelledError, ExportClipError, ExportFailedError } from "../shared/contracts/exportTypes";
import { delaysFromTable, SHARING_RETRY_LONG_DELAYS_MS } from "../sharingRetry";
import { BT709_H264_VUI_BSF, BT709_OUTPUT_ARGS } from "./colorNormalize";
import { findUnfinishedVideo, namedExportAssets } from "./exportAssetProbe";
import type { NomiRenderManifestV1 } from "./exportManifest";
import { createSafeOutputPaths } from "./exportPaths";
import type { ExportProfile } from "./exportTypes";
import type { FfmpegFiltergraphPlan } from "./ffmpegFiltergraph";
import { progressFromOutTime } from "./ffmpegProgress";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { BoundedProcessError, runBoundedProcess } from "./mediaProbe";
import {
  buildVideoEncoderArgs,
  markHardwareEncoderFailed,
  resolveVideoEncoder,
  SOFTWARE_ENCODER,
  type VideoEncoderSelection,
} from "./videoEncoderPolicy";

/** 编好、随时能渲染的一部片子。字幕图在这里还是字节，开始渲染才写进工作目录。 */
export type PreparedFilm = {
  manifest: NomiRenderManifestV1;
  /** 每段在给创作者看的句子里怎么叫，按片段 id。 */
  clipNames: Readonly<Record<string, string>>;
  plan: FfmpegFiltergraphPlan;
  textImages: ReadonlyArray<{ path: string; png: Buffer }>;
};

/** 滤镜图写进文件再交给 ffmpeg：90 段的片子光它就有 4 万多字，Windows 一条命令最多 32767 字。 */
const FILTERGRAPH_FILE = "filtergraph.txt";
const UNFINISHED_FILM = "film.mp4";
/**
 * 多久没有新进度才算卡死。有两段时间本来就没有新进度：出第一帧之前要先解码到片段的起点（素材越长越久，所以按素材总时长再放宽）；
 * 最后把文件头挪到前面。不看「文件还在变大」：前一段还没有字节，后一段在原地挪、大小几乎不变。
 */
const STALLED_AFTER_MS = 10 * 60_000;

function assertPositiveFiniteInteger(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0 || Math.floor(value) !== value) {
    throw new Error(`Invalid FFmpeg ${name}: ${value}`);
  }
}

function assertPositiveFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid FFmpeg ${name}: ${value}`);
  }
}

function audioBitrateArg(profile: ExportProfile): string {
  return `${profile.audioBitrateKbps ?? 192}k`;
}

function pushAacArgs(args: string[], profile: ExportProfile): void {
  if (profile.audioCodec !== "aac") {
    throw new Error(`Unsupported FFmpeg audio codec for audio output: ${profile.audioCodec}`);
  }
  args.push("-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", audioBitrateArg(profile));
}

export function buildFilmMp4Args({
  plan,
  profile,
  outputPath,
  encoder = SOFTWARE_ENCODER,
  arch,
}: {
  plan: FfmpegFiltergraphPlan;
  profile: ExportProfile;
  outputPath: string;
  encoder?: VideoEncoderSelection;
  arch?: string;
}): string[] {
  if (!outputPath) throw new Error("Invalid FFmpeg outputPath");
  if (profile.container !== "mp4") throw new Error(`Unsupported FFmpeg container: ${profile.container}`);
  if (profile.videoCodec !== "h264") throw new Error(`Unsupported FFmpeg video codec: ${profile.videoCodec}`);
  if (profile.pixelFormat !== "yuv420p") throw new Error(`Unsupported FFmpeg pixel format: ${profile.pixelFormat}`);
  assertPositiveFiniteInteger(profile.width, "width");
  assertPositiveFiniteInteger(profile.height, "height");
  assertPositiveFiniteNumber(profile.fps, "fps");

  const args = ["-y", "-hide_banner", "-loglevel", "error", "-progress", "pipe:2", "-nostats"];
  for (const input of plan.inputs) {
    args.push(...input.inputArgs, "-i", input.path);
  }
  args.push("-filter_complex_script", FILTERGRAPH_FILE, "-map", plan.videoOutputLabel);

  const { audioOutputLabel } = plan;
  const muteAudio = profile.audioMode === "mute" || profile.audioCodec === "none";
  if (profile.audioMode === "mixdown" && !muteAudio && audioOutputLabel === undefined) {
    throw new Error("mixdown audio mode requires a filtergraph audio output label");
  }
  if (profile.audioMode === "preserve-source" && !muteAudio) {
    throw new Error("preserve-source audio mode is unsupported with filtergraph plans; use mixdown audio output label");
  }
  if (audioOutputLabel !== undefined && !muteAudio) args.push("-map", audioOutputLabel);
  else args.push("-an");

  args.push(
    "-r", String(profile.fps),
    "-fps_mode", "cfr",
    ...buildVideoEncoderArgs(profile, encoder, arch),
    ...BT709_OUTPUT_ARGS,
    "-bsf:v", BT709_H264_VUI_BSF,
  );
  if (audioOutputLabel !== undefined && !muteAudio) pushAacArgs(args, profile);
  args.push("-movflags", "+faststart+write_colr", outputPath);
  return args;
}

/** 磁盘写满了：errno 抛出来的和子进程在 stderr 里说的都认。成片导出和去剪映问的是这同一个。 */
export const isDiskFull = (error: unknown): boolean => /no space left on device/i.test(String(error));

/** 渲染途中的任何失败 → 写给创作者的一句话。原话留在 cause 和 ffmpeg.log。 */
export async function asExportFailure(error: unknown, film: PreparedFilm): Promise<ExportFailedError> {
  if (error instanceof ExportFailedError) return error;
  const gone = new Map<string, unknown>();
  for (const { id, absolutePath } of Object.values(film.manifest.assets)) await fs.access(absolutePath).catch((missing) => gone.set(id, missing));
  if (gone.size > 0) return new ExportClipError("missing_file", desktopT("export.assetGone", { clips: namedExportAssets(film, gone) }), error);
  if (isDiskFull(error)) return new ExportFailedError("ENOSPC", desktopT("export.diskFull"), error);
  const stopped = error instanceof BoundedProcessError ? error.code : null;
  if (stopped === "spawn_failed") return new ExportFailedError("encoder_missing", desktopT("export.codecMissing"), error);
  return new ExportFailedError("render_failed", desktopT(stopped === "timeout" ? "export.stalled" : "export.renderFailed"), error);
}

export type RenderFilmOptions = {
  film: PreparedFilm;
  projectDir: string;
  /** 只归这一次渲染：开始时写字幕图和滤镜图，成片做完才搬走，结束（成、败、取消）整个删掉。 */
  workDir: string;
  outputName?: string;
  logPath: string;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
  /** 可选覆盖编码器选择（默认自动探测硬编并安全回落 libx264）。 */
  encoder?: VideoEncoderSelection;
  /** 原子落盘前的最后核验钩子（收到 workDir 里的暂存成片路径；抛错或中止时绝不碰 exports/）。 */
  commit?: () => void;
  beforeCommit?: (stagedPath: string) => Promise<void>;
};

async function shouldRetryWithSoftware(error: unknown, film: PreparedFilm, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (isDiskFull(error)) return false;
  if (error instanceof BoundedProcessError && (error.code === "spawn_failed" || error.code === "timeout" || error.code === "cancelled")) {
    return false;
  }
  for (const { absolutePath } of Object.values(film.manifest.assets)) {
    const exists = await fs.access(absolutePath).then(() => true, () => false);
    if (!exists) return false;
  }
  return true;
}

/** 渲染成 MP4 并原子落盘。取消 → ExportCancelledError；其余任何失败 → ExportFailedError（写好给创作者看的整句）。 */
export async function renderFilm(options: RenderFilmOptions): Promise<{ absolutePath: string; relativePath: string; size: number }> {
  const { film, workDir, logPath, signal, onProgress } = options;
  const { manifest: { timeline, profile, assets }, plan, textImages } = film;
  // 没做完的成片只待在 workDir：强行结束或取消也不会覆盖/损坏创作者 exports 里的任何旧成片。
  const unfinished = path.join(workDir, UNFINISHED_FILM);
  const durationMs = timeline.durationFrames / timeline.fps * 1000;
  const sourceMs = Object.values(assets).reduce((sum, asset) => sum + (asset.durationSeconds ?? 0) * 1000, 0);
  const ffmpegPath = resolveFfmpegPath();

  const encodeWith = async (encoder: VideoEncoderSelection): Promise<string> => {
    const { code, stderr: complaints } = await runBoundedProcess(
      ffmpegPath,
      buildFilmMp4Args({ plan, profile, outputPath: UNFINISHED_FILM, encoder }),
      {
        cwd: workDir,
        signal,
        timeoutMode: "stalled",
        timeoutMs: STALLED_AFTER_MS + 2 * sourceMs,
        maxStdoutBytes: 64 * 1024,
        maxStderrBytes: 64 * 1024,
        stderrMode: "tail",
        onProgress: ({ outTimeMs }) => { if (outTimeMs !== undefined) onProgress?.(progressFromOutTime(outTimeMs, durationMs)); },
      },
    );
    await fs.writeFile(logPath, complaints);
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}: ${complaints}`);
    if ((await fs.stat(unfinished)).size <= 0) throw new Error("ffmpeg produced an empty file");
    return complaints;
  };

  try {
    await fs.mkdir(workDir, { recursive: true });
    for (const image of textImages) await fs.writeFile(path.join(workDir, image.path), image.png);
    await fs.writeFile(path.join(workDir, FILTERGRAPH_FILE), plan.filterComplex);
    signal?.throwIfAborted();

    const selectedEncoder = options.encoder ?? await resolveVideoEncoder({ ffmpegPath, signal });
    signal?.throwIfAborted();

    let complaints: string;
    try {
      complaints = await encodeWith(selectedEncoder);
    } catch (error) {
      if (!selectedEncoder.hardware || !(await shouldRetryWithSoftware(error, film, signal))) {
        throw error;
      }
      // 硬件编码运行期失败：立即清掉半成品并记本会话禁用该硬编，无感回落 libx264 重试一次。
      await fs.rm(unfinished, { force: true }).catch(() => undefined);
      markHardwareEncoderFailed(selectedEncoder.kind);
      logWarn("export", "hw_encoder_fallback_to_software", { encoder: selectedEncoder.kind }, error);
      signal?.throwIfAborted();
      complaints = await encodeWith(SOFTWARE_ENCODER);
    }

    // 退出码是 0 也不一定是好片子：抱怨过就查一遍是不是哪份视频没下完。
    const cut = complaints ? await findUnfinishedVideo(film, signal) : null;
    if (cut) throw cut;
    signal?.throwIfAborted();
    if (options.beforeCommit) {
      await options.beforeCommit(unfinished);
      signal?.throwIfAborted();
    }
    const { finalPath, relativeFinalPath } = createSafeOutputPaths({ projectDir: options.projectDir, outputName: options.outputName });
    // Windows：旧导出 MP4 被播放器/资源管理器预览持有会 EPERM，共享重试收口（P2）。
    options.commit?.();
    await renameWithRetry(unfinished, finalPath, { delayMs: delaysFromTable(SHARING_RETRY_LONG_DELAYS_MS) });
    return { absolutePath: finalPath, relativePath: relativeFinalPath, size: (await fs.stat(finalPath)).size };
  } catch (error) {
    if (signal?.aborted) throw new ExportCancelledError();
    let failure = await asExportFailure(error, film);
    if (failure.code === "render_failed") failure = await findUnfinishedVideo(film, signal) ?? failure;
    if (signal?.aborted) throw new ExportCancelledError();
    logError("export", "film_render_failed", error, { code: failure.code });
    throw failure;
  } finally {
    // 清不掉（Windows 上被杀毒软件占着）只记一笔，不把已经做好的成片说成失败。
    await fs.rm(workDir, { recursive: true, force: true, maxRetries: 3 }).catch((error) => logWarn("export", "film_leftover_kept", {}, error));
  }
}
