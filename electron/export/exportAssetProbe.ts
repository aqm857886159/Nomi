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
import os from "node:os";
import pLimit from "p-limit";

import { desktopT } from "../desktopStrings";
import { logError } from "../logging/logger";
import { ExportCancelledError, ExportFailedError } from "../shared/contracts/exportTypes";
import type { NomiRenderAsset, NomiRenderManifestV1 } from "./exportManifest";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { decodeMediaFile, MediaDecodeError, MediaProbeError, probeMediaMetadata, type MediaProbeMetadata } from "./mediaProbe";

const PROBES_AT_ONCE = Math.min(8, os.cpus().length || 1);
/** 一句话里最多点名几个：再多就把「为什么、怎么办」挤到看不见了。 */
const MAX_NAMED = 5;
export const NO_PICTURE = new MediaProbeError("unsupported_media", "video asset has no picture stream");

/** 给创作者看的素材名：第一次用到它的那一段在几分几秒、在时间轴上叫什么；按时间先后。 */
export function namedExportAssets({ timeline, assets }: Pick<NomiRenderManifestV1, "timeline" | "assets">, broken: ReadonlyMap<string, unknown>): string {
  const firstUse = new Map<string, number>();
  for (const { assetId, startFrame } of timeline.tracks.flatMap((track) => track.clips)) {
    if (assetId !== undefined && broken.has(assetId)) firstUse.set(assetId, Math.min(startFrame, firstUse.get(assetId) ?? Infinity));
  }
  const names = [...firstUse].sort(([, a], [, b]) => a - b).map(([assetId, startFrame]) => {
    const seconds = Math.floor(startFrame / timeline.fps);
    const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    const { name } = assets[assetId];
    const clip = name ? desktopT("export.clipAt", { time, name }) : desktopT("export.clipWithoutName", { time });
    return broken.get(assetId) === NO_PICTURE ? desktopT("export.clipWithoutPicture", { clip }) : clip;
  });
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
    ...(probe.audioCodec !== undefined ? { audioCodec: probe.audioCodec } : {}),
  };
}

/**
 * 几个几个一起查清单里的所有素材，返回带探测结果的新素材表和「有没有任何一段带声音」。
 * 有读不出的 → 全部查完后抛一个 ExportFailedError 点名（编码器一次都不会被叫到）；途中取消 → 抛 ExportCancelledError。
 */
export async function probeExportAssets(
  manifest: Pick<NomiRenderManifestV1, "timeline" | "assets">,
  { signal }: Readonly<{ signal?: AbortSignal }> = {},
): Promise<{ assets: Record<string, NomiRenderAsset>; anyHasAudio: boolean }> {
  if (!resolveFfmpegPath()) throw new ExportFailedError("encoder_missing", desktopT("export.codecMissing"));
  const limit = pLimit(PROBES_AT_ONCE);
  const broken = new Map<string, unknown>();
  const checked = await Promise.all(Object.entries(manifest.assets).map(([assetId, asset]) => limit(async () => {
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
      : new ExportFailedError("asset_unreadable", desktopT("export.assetUnreadable", {
        clips: namedExportAssets(manifest, broken),
        formats: [...broken.keys()].some((id) => manifest.assets[id].kind === "image") ? desktopT("export.imageFormats") : "",
      }), [...broken.values()][0]);
  }
  return { assets: Object.fromEntries(checked), anyHasAudio: checked.some(([, asset]) => asset.hasAudio === true) };
}
