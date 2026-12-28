// V-a 技术自检(harness S4-2b,总方案 §7.3 L0 层):生成产物落地后的免费客观检查。
// 视频:大面积黑帧(blackdetect)/全程静音(silencedetect,仅当有音轨)/零时长;
// 图片:能否解码 + 尺寸有效。
// 纪律:**只标记,绝不拦截、绝不静默丢弃、绝不自动重跑**——审美的裁判是用户(不抄
// OpenMontage 的"review 不过就不呈现")。生成素材异步旁路，导出在收尾时消费同一份事实。
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { MEDIA_DECODER_PROTOCOL_WHITELIST, MediaDecodeError, probeMediaMetadata, runBoundedProcess } from "../export/mediaProbe";
import { desktopT } from "../i18n";
import type { DecodedVideoFacts } from "../shared/contracts/exportTypes";

type TechnicalCheckItem = {
  id: "black-frames" | "silent-audio" | "zero-duration" | "undecodable";
  suspect: boolean;
  detail: string;
};

type TechnicalCheckVerdict = {
  suspect: boolean;
  checks: TechnicalCheckItem[];
  video?: DecodedVideoFacts;
};

function sumMatches(stderr: string, pattern: RegExp): number {
  let total = 0;
  for (const match of stderr.matchAll(pattern)) total += Number(match[1]) || 0;
  return total;
}

/** 黑帧占比 >60% 才标记(保守阈值:夜景/淡入淡出不该被冤枉)。 */
const BLACK_RATIO_THRESHOLD = 0.6;
/** 静音占比 >90% 才标记。 */
const SILENCE_RATIO_THRESHOLD = 0.9;

export async function runTechnicalCheck(absolutePath: string, type: "image" | "video", signal?: AbortSignal): Promise<TechnicalCheckVerdict> {
  const checks: TechnicalCheckItem[] = [];
  let video: DecodedVideoFacts | undefined;
  try {
    const meta = await probeMediaMetadata(absolutePath, { signal });
    if (type === "image") {
      const decodable = (meta.width ?? 0) > 0 && (meta.height ?? 0) > 0;
      checks.push({
        id: "undecodable",
        suspect: !decodable,
        detail: decodable ? `${meta.width}×${meta.height}` : desktopT("review.imageUndecodable"),
      });
    } else {
      const duration = meta.durationSeconds ?? 0;
      checks.push({
        id: "zero-duration",
        suspect: duration <= 0.1,
        detail: duration > 0.1 ? desktopT("review.duration", { seconds: duration.toFixed(1) }) : desktopT("review.zeroDuration"),
      });
      if (duration > 0.1) {
        if (meta.kind !== "video" || !meta.width || !meta.height) throw new MediaDecodeError();
        // faststart 的截断片仍有完整文件头。强制整片解码并检查退出码，音画只读一遍。
        const { code, stderr } = await runBoundedProcess(resolveFfmpegPath(), [
          "-hide_banner", "-nostats", "-xerror", "-err_detect", "explode", "-abort_on", "empty_output_stream",
          "-protocol_whitelist", MEDIA_DECODER_PROTOCOL_WHITELIST, "-i", absolutePath,
          "-map", "0:v:0", "-vf", `blackdetect=d=${Math.min(0.5, duration / 2)}:pix_th=0.10`,
          ...(meta.hasAudio ? ["-map", "0:a:0", "-af", `silencedetect=n=-50dB:d=${Math.min(2, duration / 2)}`] : []),
          "-f", "null", "-",
        ], { signal, timeoutMs: Math.max(20_000, duration * 1000), maxStdoutBytes: 1024, maxStderrBytes: 1024 * 1024 });
        if (code !== 0) throw new MediaDecodeError();
        const blackSeconds = sumMatches(stderr, /black_duration:([\d.]+)/g);
        const blackRanges: NonNullable<DecodedVideoFacts["blackRanges"]> = [];
        const pattern = /black_start:([\d.]+)[ \t]+black_end:([\d.]+)[ \t]+black_duration:([\d.]+)/g;
        for (const span of stderr.matchAll(pattern)) {
          const startSeconds = Number(span[1]), endSeconds = Number(span[2]);
          if (Number(span[3]) > 0 && startSeconds >= 0 && startSeconds < endSeconds && endSeconds <= duration) {
            blackRanges.push({ startSeconds, endSeconds });
          }
        }
        const blackRatio = blackSeconds / duration;
        const mostlyBlack = blackRatio > BLACK_RATIO_THRESHOLD;
        checks.push({
          id: "black-frames",
          suspect: mostlyBlack,
          detail: mostlyBlack
            ? desktopT("review.blackRatio", { percent: Math.round(blackRatio * 100) })
            : desktopT("review.blackFrames", { percent: Math.round(blackRatio * 100) }),
        });
        let audio: DecodedVideoFacts["audio"] = "none";
        if (meta.hasAudio) {
          const silenceSeconds = sumMatches(stderr, /silence_duration: ?([\d.]+)/g);
          const silenceRatio = silenceSeconds / duration;
          const silent = silenceRatio > SILENCE_RATIO_THRESHOLD;
          audio = silent ? "silent" : "present";
          checks.push({
            id: "silent-audio",
            suspect: silent,
            detail: silent
              ? desktopT("review.silentAudio")
              : desktopT("review.silenceRatio", { percent: Math.round(silenceRatio * 100) }),
          });
        }
        video = { width: meta.width, height: meta.height, durationSeconds: duration, audio,
          black: mostlyBlack ? "mostly" : blackSeconds > 0 ? "some" : "none",
          ...(blackRanges.length ? { blackRanges } : {}) };
      }
    }
  } catch (error) {
    // 探测本身失败 = 文件可疑(下载残缺/格式损坏)
    checks.push({
      id: "undecodable",
      suspect: true,
      detail: desktopT("review.probeFailed", { detail: error instanceof Error ? error.message.slice(0, 120) : String(error).slice(0, 120) }),
    });
  }
  return { suspect: checks.some((check) => check.suspect), checks, video };
}
