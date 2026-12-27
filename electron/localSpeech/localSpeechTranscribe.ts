/**
 * 本地转写 —— 一份素材的编排：装引擎 → 切块 → 找出有人说话的地方 → 听写 → 折回全局时间轴。
 *
 * 出口形状**与云端同一个**（`{ text, segments:[{start,end,text,words}], language }`，收句与云端共用 `segmentsFromWords`），
 * 所以拆解那边读 `raw.segments` 的那段代码一个字都不用改，也不存在第二个「转写结果」概念（P1）。
 * 多出来的只有 `detected_language` 一项——硬约束②要求把「引擎听出来是什么语言」摆到结果里。
 *
 * 失败语义：一处听不成就从中间没声音的地方分开再听（`hear`）；还失败就带着**段号**抛 `LocalSpeechError`，由上层翻成
 * 「第 N 段失败，原因 X，可以重试或改用云端」。**不在这里自动切云端**——那是静默兜底（P1），
 * 而且会让用户在不知情的情况下花钱。
 */
import fs from "node:fs";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { probeMediaMetadata } from "../export/mediaProbe";
import { logInfo } from "../logging/logger";
import { localSpeechFailure } from "./localSpeechErrors";
import { ensureLocalSpeechReady } from "./localSpeechInstall";
import { withEngine } from "./localSpeechEngine";
import { chunkWords, nobodyIn, parseSilenceLog, planChunks, silenceThreshold, splitChunk, type LocalSpeechWord, type Span } from "./localSpeechSegments";
import { cut, runFfmpeg, secondsOf, soundOf } from "./localSpeechSound";
import { segmentsFromWords, type TimedSegment } from "../catalog/transcriptSegments";
import { localSpeechEngineForPlatform, type LocalSpeechTier } from "../shared/localSpeech/localSpeechAssets";

export type LocalSpeechProgress =
  /**
   * 开跑前报一次。`gpuAccelerated=false` 时这条是**必须说出来的话**：同一段 120 秒音频
   * 在 mac 的 Metal 构建上 10 秒出结果，在 Windows 的 CPU 构建上要 115 秒（2026-09-17 真机实测）。
   * 差一个数量级，不先说清楚，用户只会以为卡死了。
   */
  | { phase: "starting"; estimatedMinutes: number; gpuAccelerated: boolean }
  | { phase: "downloading"; doneBytes: number; totalBytes: number }
  | { phase: "transcribing"; chunkIndex: number; chunkCount: number; doneSeconds: number; totalSeconds: number };

type LocalSpeechTranscribeInput = {
  /** 音轨的本地绝对路径（`extractAudioTrack` 产出的那份单声道 16k mp3）。 */
  audioFilePath: string;
  tier: LocalSpeechTier;
  onProgress?: (progress: LocalSpeechProgress) => void;
  signal?: AbortSignal;
};

/** 与云端 `verbose_json` 同形状的结果；多一个 `detected_language`。 */
export type LocalSpeechTranscribeResult = {
  text: string;
  segments: TimedSegment[];
  language: string;
  detected_language: string;
  /** 诚实交付：这份稿子是哪个本地档位出的，UI 可以据此说清质量口径。 */
  local_tier: string;
};

/**
 * 预估耗时（分钟），给「这次大概要等多久」那句提示用。
 * 倍率按**这台机器上的引擎有没有 GPU 加速**选，不是拿 mac 的数字去糊 Windows——
 * 那样报出来的「1 分钟」在用户那里会变成 10 分钟的沉默。
 */
function estimateMinutes(durationSeconds: number, tier: LocalSpeechTier, gpuAccelerated: boolean): number {
  const factor = gpuAccelerated ? tier.measuredRealtimeFactor : tier.measuredCpuRealtimeFactor;
  return Math.max(1, Math.round(durationSeconds / (factor > 0 ? factor : 1) / 60));
}

/** 哪里没声音。分块切在这里，词头词尾也贴着这里。多轻算没声音，按这条录音自己的响度定。 */
async function detectSilences(ffmpegPath: string, filePath: string, durationSeconds: number): Promise<Span[]> {
  const filter = async (af: string) => (await runFfmpeg(ffmpegPath, ["-hide_banner", "-nostats", "-i", filePath, "-vn", "-af", af, "-f", "null", "-"])).log;
  const threshold = silenceThreshold(await filter("volumedetect"));
  return parseSilenceLog(await filter(`silencedetect=noise=${threshold}dB:d=0.15`), durationSeconds);
}

/** 一处听不成时最多对半分几次。 */
const MAX_SPLITS = 2;

/**
 * 只说了一两个字的一处（「对」「嗯」），引擎常常认错语言，错的时候把握也低。低过这个数就等别处听完，
 * 跟着这份素材里说得最多的那种语言听。
 */
const SURE_OF_LANGUAGE = 0.9;

type Heard = { start: number; language: string; words: LocalSpeechWord[] };

/** 一份素材里可能换着语言说：算它是说得最多的那一种。 */
function mostSpoken(heard: readonly Heard[]): string {
  const words = new Map<string, number>();
  for (const part of heard) words.set(part.language, (words.get(part.language) ?? 0) + part.words.length);
  return [...words].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

export async function transcribeLocally(input: LocalSpeechTranscribeInput): Promise<LocalSpeechTranscribeResult> {
  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) throw localSpeechFailure("audio-unreadable", "ffmpeg");
  if (!fs.existsSync(input.audioFilePath)) throw localSpeechFailure("audio-unreadable", input.audioFilePath);

  const meta = await probeMediaMetadata(input.audioFilePath);
  const durationSeconds = typeof meta.durationSeconds === "number" && Number.isFinite(meta.durationSeconds) ? meta.durationSeconds : 0;
  if (!(durationSeconds > 0)) throw localSpeechFailure("audio-unreadable", "duration");

  const engine = localSpeechEngineForPlatform();
  if (!engine) throw localSpeechFailure("unsupported-platform", `${process.platform}-${process.arch}`);
  input.onProgress?.({
    phase: "starting",
    estimatedMinutes: estimateMinutes(durationSeconds, input.tier, engine.gpuAccelerated),
    gpuAccelerated: engine.gpuAccelerated,
  });

  const ready = await ensureLocalSpeechReady(input.tier, {
    signal: input.signal,
    onProgress: (progress) => input.onProgress?.({ phase: "downloading", ...progress }),
  });

  const silences = await detectSilences(ffmpegPath, input.audioFilePath, durationSeconds);
  const chunks = planChunks(durationSeconds, silences);
  // 整条都没声音就不起引擎：它在静音上会凭空编话。
  if (!chunks.length) throw localSpeechFailure("empty-result", `${Math.round(durationSeconds)}s`);
  const heard = await withEngine({ ...ready, alignmentPreset: input.tier.alignmentPreset }, input.signal, async (engine) => {
    const parts: Heard[] = [];
    const unsure: ((spokenElsewhere: string) => Promise<void>)[] = [];
    /** 听不成就说清是第几块。 */
    const orSay = async (index: number, work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        if (input.signal?.aborted) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        throw localSpeechFailure("chunk-failed", `${index + 1}/${chunks.length} — ${detail.slice(0, 160)}`);
      }
    };
    for (const [index, chunk] of chunks.entries()) {
      input.onProgress?.({
        phase: "transcribing",
        chunkIndex: index,
        chunkCount: chunks.length,
        doneSeconds: chunk.start,
        totalSeconds: durationSeconds,
      });
      const pcm = await soundOf(ffmpegPath, input.audioFilePath, chunk);
      const inFilm = (span: Span): Span => ({ start: chunk.start + span.start, end: chunk.start + span.end });
      const sound = (span: Span) => cut(pcm, { start: span.start - chunk.start, end: span.end - chunk.start });

      /**
       * 听一处。引擎在某些长度的块尾会整个崩掉（最后剩 0.11～0.15 秒时对齐断言失败，上游最新版一样），
       * 同一段声音原样重来还是崩。所以重试一定换输入：从中间没声音的地方分开听。
       */
      const hear = async (span: Span, language: string, splitsLeft: number): Promise<LocalSpeechWord[]> => {
        try {
          return chunkWords(span, await engine.ask((server) => server.listen(sound(span), language, input.signal), input.signal), silences);
        } catch (error) {
          if (input.signal?.aborted || splitsLeft === 0) throw error;
          logInfo("local-speech", "chunk-split", { start: span.start, end: span.end, reason: (error as Error).message.slice(0, 160) });
          return (await Promise.all(splitChunk(span, silences, durationSeconds).map((half) => hear(half, language, splitsLeft - 1)))).flat();
        }
      };

      await orSay(index, async () => {
        const voices = await engine.ask((server) => server.voices(pcm, input.signal), input.signal);
        for (const span of planChunks(secondsOf(pcm), nobodyIn(voices, secondsOf(pcm))).map(inFilm)) {
          // 语言从第一处有人说话的地方认：开头放着音乐，拿音乐认会认错。
          const first = voices.map(inFilm).find((voice) => voice.end > span.start && voice.start < span.end)?.start ?? 0;
          const spoken = sound({ start: Math.max(span.start, first), end: span.end });
          const own = await engine.ask((server) => server.language(spoken, input.signal), input.signal);
          const listen = async (language: string) => { parts.push({ start: span.start, language, words: await hear(span, language, MAX_SPLITS) }); };
          if (own.confidence >= SURE_OF_LANGUAGE) await listen(own.language);
          else unsure.push((spokenElsewhere) => orSay(index, () => listen(spokenElsewhere || own.language)));
        }
      });
    }
    const spokenElsewhere = mostSpoken(parts);
    for (const listen of unsure) await listen(spokenElsewhere);
    return parts.sort((a, b) => a.start - b.start);
  });

  const segments = segmentsFromWords(heard.flatMap((part) => part.words));
  const text = segments.map((segment) => segment.text).join("\n");
  if (!text.trim()) {
    // 从头到尾没人说话。**不静默返回空**，把这件事说出来（硬约束：不许静默空结果）。
    throw localSpeechFailure("empty-result", `${Math.round(durationSeconds)}s`);
  }
  const detectedLanguage = mostSpoken(heard);
  logInfo("local-speech", "transcribed", {
    tier: input.tier.id,
    durationSeconds: Math.round(durationSeconds),
    chunks: chunks.length,
    segments: segments.length,
    detectedLanguage,
  });
  return {
    text,
    segments,
    language: detectedLanguage,
    detected_language: detectedLanguage,
    local_tier: input.tier.id,
  };
}


