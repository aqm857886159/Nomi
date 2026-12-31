// 导出前的素材检查——概念 export.asset-probe 的唯一写口（docs/engineering/concept-owners/export.asset-probe.json）。
//
// 一条不变量：进 ffmpeg 计划的每个素材都已经确认读得出来：视频 / 音频带着**确定的**探测结果（hasAudio 显式 true / false），
// 图片真试读过一帧；读不出就整次导出失败，停在建任务之前。
//
// 为什么（docs/fixes/2026-10-24-export-probe-failure-silent-audio.root-cause.json）：旧实现在调用方
// `catch { 按无音频处理 }`——「没探到」和「探到了、真没声音」成了同一个值。成片少了这段的声音
// （全是这种素材时整片无声），导出却报成功；用户打开 MP4 才发现没声音，不知道是哪一段、该怎么办。
// 图片以前不查：一张坏图片会让渲染永远不结束（2026-12-23 实测）。
//
// 失败分两种，下一步不同：
//   · 组件找不到 / 起不来（encoder_missing、probe_unavailable）：能力不可用，不是哪一段的错——不点名素材，下一步是重新安装 Nomi；
//   · 文件读不出（损坏 / 不完整 / 被删 / 视频或音频探测超时 / 视频里没有画面，asset_unreadable）：一次把所有读不出的都点名，下一步是换掉或重新导入。
// 取消就是取消：途中 signal 中止，一律报 ExportCancelledError，不报「读不出」（子进程被杀掉时自己也会以失败收场）。
//
// 没下完的视频这里看不出来：文件头写着完整长度，第一帧也在。不为它在开导前多解码——
// 渲染停了，或 FFmpeg 抱怨过，才由 findUnfinishedVideo 把用到的画面真解一遍。
import os from "node:os";
import pLimit from "p-limit";

import { desktopT } from "../desktopStrings";
import { logError, logWarn } from "../logging/logger";
import { ExportCancelledError, ExportClipError, ExportFailedError } from "../shared/contracts/exportTypes";
import type { NomiRenderAsset, NomiRenderClip, NomiRenderManifestV1 } from "./exportManifest";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { decodeMediaFile, MEDIA_DECODER_PROTOCOL_WHITELIST, MediaDecodeError, MediaProbeError, probeMediaMetadata, runBoundedProcess, type MediaProbeMetadata } from "./mediaProbe";

const PROBES_AT_ONCE = Math.min(8, os.cpus().length || 1);
/** 一句话里最多点名几个：再多就把「为什么、怎么办」挤到看不见了。 */
const MAX_NAMED = 5;
export const NO_PICTURE = new MediaProbeError("unsupported_media", "video asset has no picture stream");
/** 用到的画面少了这么多秒，才算这份视频不完整。好视频的画面也常比标的短一两帧。 */
export const MISSING_PICTURE_SECONDS = 0.5;
/** 真解时这么久没往前走就不等了：判不出来，不算坏。 */
const DECODE_STALLED_AFTER_MS = 60_000;

/** 清单，加上每段在给创作者看的句子里怎么叫（「0:12 处的「雨夜」」）。叫法由界面拼好交来，这里不另拼；不进清单、不落盘。 */
type NamedFilm = Readonly<{
  manifest: Pick<NomiRenderManifestV1, "timeline" | "assets">;
  clipNames: Readonly<Record<string, string>>;
}>;

const clipsInOrder = ({ timeline }: NamedFilm["manifest"]): NomiRenderClip[] =>
  timeline.tracks.flatMap((track) => track.clips).sort((a, b) => a.startFrame - b.startFrame);

/** 点名：每份素材点第一次用到它的那一段；按时间先后。 */
export function namedExportAssets({ manifest, clipNames }: NamedFilm, broken: ReadonlyMap<string, unknown>): string {
  const firstUse = new Map<string, string>();
  for (const { id, assetId } of clipsInOrder(manifest)) {
    if (assetId !== undefined && broken.has(assetId) && !firstUse.has(assetId)) firstUse.set(assetId, clipNames[id]);
  }
  const names = [...firstUse].map(([assetId, clip]) => broken.get(assetId) === NO_PICTURE ? desktopT("export.clipWithoutPicture", { clip }) : clip);
  const clips = names.slice(0, MAX_NAMED).join(desktopT("export.clipSeparator"));
  return names.length > MAX_NAMED ? desktopT("export.moreClips", { clips, count: names.length }) : clips;
}

/** 组件自己起不来：没看过，不是素材坏。 */
export const probeUnavailable = (error: unknown): boolean =>
  (error instanceof MediaProbeError && error.code === "probe_unavailable") || (error instanceof MediaDecodeError && error.stopped === "spawn_failed");

/** 图片真试读一帧。15 秒没读完只说明机器或磁盘慢，不说明图坏了：放行。真读不动的，渲染有自己的没进度时限。 */
async function tryPicture(asset: NomiRenderAsset, signal: AbortSignal | undefined): Promise<void> {
  await decodeMediaFile(asset.absolutePath, "video", { lenient: true, lowPriority: true, timeoutMs: 15_000, signal })
    .catch((error) => { if (!(error instanceof MediaDecodeError && error.stopped === "timeout")) throw error; });
}

/** 读一段素材，读不出就抛。导出和看成片都只从这里读。 */
export async function probeExportAsset(asset: NomiRenderAsset, signal: AbortSignal | undefined): Promise<MediaProbeMetadata> {
  if (asset.kind === "image") await tryPicture(asset, signal);
  const probe = await probeMediaMetadata(asset.absolutePath, { signal });
  if (asset.kind === "video" && probe.kind === "audio") throw NO_PICTURE;
  return probe;
}

async function checkAsset(asset: NomiRenderAsset, signal: AbortSignal | undefined): Promise<NomiRenderAsset> {
  if (asset.kind === "image") {
    await tryPicture(asset, signal);
    return asset;
  }
  const probe = await probeExportAsset(asset, signal);
  return {
    ...asset,
    hasAudio: probe.hasAudio,
    ...(probe.durationSeconds !== undefined ? { durationSeconds: probe.durationSeconds } : {}),
    ...(probe.width !== undefined && asset.width === undefined ? { width: probe.width } : {}),
    ...(probe.height !== undefined && asset.height === undefined ? { height: probe.height } : {}),
    ...(probe.fps !== undefined && asset.fps === undefined ? { fps: probe.fps } : {}),
    ...(probe.videoCodec !== undefined && asset.videoCodec === undefined ? { videoCodec: probe.videoCodec } : {}),
    ...(probe.pixelFormat !== undefined ? { pixelFormat: probe.pixelFormat } : {}),
    ...(probe.colorRange !== undefined ? { colorRange: probe.colorRange } : {}),
    ...(probe.colorSpace !== undefined ? { colorSpace: probe.colorSpace } : {}),
    ...(probe.colorPrimaries !== undefined ? { colorPrimaries: probe.colorPrimaries } : {}),
    ...(probe.colorTransfer !== undefined ? { colorTransfer: probe.colorTransfer } : {}),
    ...(probe.audioCodec !== undefined ? { audioCodec: probe.audioCodec } : {}),
  };
}

/**
 * 几个几个一起查清单里的所有素材，返回带探测结果的新素材表和「有没有任何一段带声音」。
 * 有读不出的 → 全部查完后抛一个 ExportFailedError 点名（编码器一次都不会被叫到）；途中取消 → 抛 ExportCancelledError。
 */
export async function probeExportAssets(
  film: NamedFilm,
  { signal }: Readonly<{ signal?: AbortSignal }> = {},
): Promise<{ assets: Record<string, NomiRenderAsset>; anyHasAudio: boolean }> {
  if (!resolveFfmpegPath()) throw new ExportFailedError("encoder_missing", desktopT("export.codecMissing"));
  const { assets } = film.manifest;
  const limit = pLimit(PROBES_AT_ONCE);
  const broken = new Map<string, unknown>();
  const checked = await Promise.all(Object.entries(assets).map(([assetId, asset]) => limit(async () => {
    try {
      if (!signal?.aborted) return [assetId, await checkAsset(asset, signal)] as const;
    } catch (error) {
      broken.set(assetId, error);
    }
    return [assetId, asset] as const;
  })));
  if (signal?.aborted) throw new ExportCancelledError();
  if (broken.size > 0) {
    const unavailable = [...broken.values()].find(probeUnavailable);
    // 界面只给人话；ffprobe 这一侧的错误类与码进日志（原话只给开发态终端，见 logging/redact.ts）。
    for (const [assetId, error] of broken) {
      logError("export", "asset_probe_failed", error, { assetId, probeCode: error instanceof MediaProbeError ? error.code : "unknown" });
    }
    throw unavailable
      ? new ExportFailedError("probe_unavailable", desktopT("export.probeUnavailable"), unavailable)
      : new ExportClipError("asset_unreadable", desktopT("export.assetUnreadable", {
        clips: namedExportAssets(film, broken),
        formats: [...broken.keys()].some((id) => assets[id].kind === "image") ? desktopT("export.imageFormats") : "",
      }), [...broken.values()][0]);
  }
  return { assets: Object.fromEntries(checked), anyHasAudio: checked.some(([, asset]) => asset.hasAudio === true) };
}

/** 从头解到第 `untilSeconds` 秒，画面真解到了第几秒。末张停很久的录屏由 fps 补满，不会算短。没跑到自己收尾（崩了、被系统杀掉）→ null。 */
async function decodedPictureSeconds(file: string, untilSeconds: number, fps: number, signal: AbortSignal | undefined): Promise<number | null> {
  let reached = 0;
  let ended = false;
  await runBoundedProcess(resolveFfmpegPath(), [
    "-hide_banner", "-loglevel", "error", "-progress", "pipe:2", "-nostats", "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST,
    "-i", file, "-map", "0:v:0", "-vf", `fps=${fps}`, "-t", String(untilSeconds), "-f", "null", "-",
  ], {
    signal, timeoutMode: "stalled", timeoutMs: DECODE_STALLED_AFTER_MS, maxStdoutBytes: 1024, maxStderrBytes: 4096, stderrMode: "tail",
    onProgress: ({ outTimeMs = 0, stage }) => { reached = Math.max(reached, outTimeMs / 1000); ended ||= stage === "end"; },
  });
  return ended ? reached : null;
}

/**
 * 渲染停了，或渲完但 FFmpeg 抱怨过，才来问：是不是哪份视频没下完。这种视频常常也渲得完，只是那一段画面定住、没有声音。
 * 看解出来的画面，不看 FFmpeg 说了什么：该解到哪（用到的末尾和画面自己标的长度，取短的）比真解到哪多出
 * {@link MISSING_PICTURE_SECONDS} 以上才算。点的是真少了画面的那一段，查到第一份就停。
 * 判不出来（没标长度、解码起不来、很久没动静、取消）一律当没有：检查自己的毛病不能扣下一部好片子。
 */
export async function findUnfinishedVideo({ manifest, clipNames }: NamedFilm, signal?: AbortSignal): Promise<ExportClipError | null> {
  const { assets, timeline: { fps } } = manifest;
  const uses = clipsInOrder(manifest).filter(({ assetId }) => assetId !== undefined && assets[assetId].kind === "video");
  for (const assetId of new Set(uses.map((clip) => clip.assetId!))) {
    try {
      const { absolutePath } = assets[assetId];
      const { pictureSeconds } = await probeMediaMetadata(absolutePath, { signal });
      if (pictureSeconds === undefined) continue;
      const pictureEnd = ({ sourceStartFrame = 0, sourceEndFrame = Infinity, startFrame, endFrame }: NomiRenderClip) =>
        Math.min(pictureSeconds, sourceEndFrame / fps, (sourceStartFrame + endFrame - startFrame) / fps);
      const clips = uses.filter((clip) => clip.assetId === assetId);
      const reached = await decodedPictureSeconds(absolutePath, Math.max(...clips.map(pictureEnd)), fps, signal);
      const cut = reached === null ? undefined : clips.find((clip) => pictureEnd(clip) - reached >= MISSING_PICTURE_SECONDS);
      if (cut) return new ExportClipError("asset_unreadable", desktopT("export.assetUnreadable", { clips: clipNames[cut.id], formats: "" }), new Error(`picture ends at ${reached}s of ${pictureSeconds}s`));
    } catch (error) {
      if (signal?.aborted) return null;
      logWarn("export", "unfinished_video_check_failed", { assetId }, error);
    }
  }
  return null;
}
