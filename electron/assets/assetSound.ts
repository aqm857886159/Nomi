// 一条素材哪几段有声。怎么算没声音和本机听写是同一份（localSpeechSegments），这里只管把素材那一截交给 ffmpeg。
import { MEDIA_DECODER_PROTOCOL_WHITELIST, probeMediaMetadata } from "../export/mediaProbe";
import { runQuietly } from "../export/filmMeasure";
import { findSilences, soundBetween } from "../localSpeech/localSpeechSegments";
import { logWarn } from "../logging/logger";
import { ASSET_SOUND_SPAN_LIMIT, type AssetSound, type AssetSoundRequest } from "../shared/agentCapabilities/assetRead";
import { absolutePathFromLocalAssetUrl } from "./localAssetFile";

/** 助手一次读素材最多等 30 秒，素材列表也在里面算；到点就说没量完，不说成没声。 */
export const ASSET_SOUND_TIME_LIMIT_MS = 15_000;

export async function readAssetSound({ projectId, url, range }: AssetSoundRequest, signal: AbortSignal, timeLimitMs = ASSET_SOUND_TIME_LIMIT_MS): Promise<AssetSound> {
  const file = absolutePathFromLocalAssetUrl(url, projectId);
  if (!file) return { notMeasured: "unreadable" };
  const late = AbortSignal.timeout(timeLimitMs);
  const stop = AbortSignal.any([signal, late]);
  try {
    const { durationSeconds = 0, hasAudio } = await probeMediaMetadata(file, { signal: stop });
    const from = range?.startSeconds ?? 0;
    const seconds = Math.min(range?.endSeconds ?? durationSeconds, durationSeconds) - from;
    if (!hasAudio || seconds <= 0) return { spans: [], ignoredPause: 0 };
    const listen = async (filter: string) => {
      const { code, stderr } = await runQuietly(["-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-ss", from.toFixed(3), "-t", seconds.toFixed(3), "-i", file,
        "-map", "0:a:0", "-af", filter, "-f", "null", "-"], stop);
      if (code !== 0) throw new Error(stderr.slice(-400));
      return stderr;
    };
    // 声音比画面先完的，后面那一截补成静音再量，不算有声。
    const { spans, ignoredPause } = soundBetween(seconds, await findSilences((filter) => listen(`${filter === "volumedetect" ? "" : `apad=whole_dur=${seconds.toFixed(3)},`}${filter}`), seconds), ASSET_SOUND_SPAN_LIMIT);
    return { spans: spans.map(({ start, end }) => ({ start: from + start, end: from + end })), ignoredPause };
  } catch (error) {
    if (signal.aborted) throw error;
    logWarn("assets", "asset-sound-not-measured", { late: late.aborted }, error);
    return { notMeasured: late.aborted ? "too_long" : "unreadable" };
  }
}
