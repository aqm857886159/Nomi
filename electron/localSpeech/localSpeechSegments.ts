/**
 * 本地转写的**切块与收词（纯函数）**。
 *
 * ## 为什么要自己分块
 *
 * 引擎能吞长音频，但那是一个没有进度、一错全丢的黑盒。外面切一层：每块单独重试、报得出第几块、进度看得见。
 *
 * ## 为什么切在没声音的地方
 *
 * 引擎自带的静音过滤会把词的时间挪歪（上游 whisper.cpp #3764 未合入），所以不开。改成我们先量出哪里没声音：
 *  · 块的边界落在静音正中，一句话不会被腰斩，也就不需要重叠和去重；
 *  · 整段没声音的地方根本不喂给引擎——它在静音上会凭空编出话来；
 *  · 仍混进来的、落在静音里的词丢掉。
 */

import type { TimedWord } from "../catalog/transcriptSegments";

export type Span = { start: number; end: number };
export type LocalSpeechWord = TimedWord;
/** 引擎回的一个 token。`alignedAt` 是对齐（DTW）给的时刻，没给是 undefined。 */
export type EngineToken = Span & { text: string; alignedAt?: number };

/** 一块最长多少秒。够长（模型不用反复热身）、够短（进度看得见、重试代价可接受）。 */
export const CHUNK_SECONDS = 300;
/** 离块尾这么近的静音才拿来当切点；找不到就硬切。 */
const CUT_SEARCH_SECONDS = 60;
/** 块两头给有声部分留的余量，免得削掉字头字尾。 */
const SOUND_PAD_SECONDS = 0.2;
/** 这么长的静音整段跳过（更短的留在块里：每块引擎都按 30 秒算一次，切太碎白费时间）。 */
const SKIP_SILENCE_SECONDS = 8;
/** 对齐给的时刻比词尾早约这么多（合成音四组量出来的偏差中位数 0.10～0.13 秒）。 */
const ALIGNMENT_LAG_SECONDS = 0.1;
/** 词的两头离静音边界这么近，就贴到边界上——停顿处正是剪刀落的地方。 */
const SNAP_SECONDS = 0.3;
/** 短于这个的有声碎片（爆音、呼吸）不值得喂给引擎。 */
const MIN_SOUND_SECONDS = 0.15;

/** `ffmpeg -af silencedetect` 的日志 → 静音段。最后一段没有结束行就算到片尾。 */
export function parseSilenceLog(log: string, durationSeconds: number): Span[] {
  const spans: Span[] = [];
  let open: number | null = null;
  for (const match of log.matchAll(/silence_(start|end): *(-?\d+(?:\.\d+)?)/g)) {
    const at = Math.max(0, Number(match[2]));
    if (match[1] === "start") open = at;
    else if (open !== null) {
      spans.push({ start: open, end: at });
      open = null;
    }
  }
  if (open !== null && durationSeconds > open) spans.push({ start: open, end: durationSeconds });
  return spans;
}

/**
 * 整条音轨切成几块。每块只覆盖有声部分（两头留一点余量）；长静音和整块没声音的部分不出现。
 * 返回空数组 = 这条音轨从头到尾没有声音。
 */
export function planChunks(durationSeconds: number, silences: readonly Span[]): Span[] {
  const chunks: Span[] = [];
  const skipped = silences.filter((s) => s.end - s.start >= SKIP_SILENCE_SECONDS);
  let cursor = 0;
  while (cursor < durationSeconds) {
    let end = Math.min(cursor + CHUNK_SECONDS, durationSeconds);
    const long = skipped.find((s) => s.start > cursor && s.start < end);
    if (long) end = long.start;
    else if (end < durationSeconds) {
      const cuts = silences.map((s) => (s.start + s.end) / 2).filter((at) => at > end - CUT_SEARCH_SECONDS && at <= end);
      if (cuts.length) end = cuts[cuts.length - 1];
    }
    const sound = soundWithin({ start: cursor, end }, silences, durationSeconds);
    if (sound) chunks.push(sound);
    cursor = long ? long.end : end;
  }
  return chunks;
}

/** 把一块两头的静音削掉；只有真削到静音的那一头才往静音里留余量（硬切的那头不重叠，不会重词）。 */
function soundWithin(block: Span, silences: readonly Span[], durationSeconds: number): Span | null {
  const lead = silences.find((s) => s.start <= block.start && s.end >= block.start);
  const tail = silences.find((s) => s.start <= block.end && s.end >= block.end);
  const start = lead ? Math.min(lead.end, block.end) : block.start;
  const end = tail ? Math.max(tail.start, start) : block.end;
  if (end - start < MIN_SOUND_SECONDS) return null;
  return {
    start: lead ? Math.max(0, start - SOUND_PAD_SECONDS) : start,
    end: tail ? Math.min(durationSeconds, end + SOUND_PAD_SECONDS) : end,
  };
}

/**
 * 引擎在没人说话的声音上（音乐、底噪）照样会编话，认得出两个样子：一长段里只有两三个字；
 * 或者对齐把好几个词钉在几乎同一刻。
 */
export function isMadeUp(segment: Span, tokens: readonly EngineToken[]): boolean {
  const spoken = tokens.filter((token) => /[\p{L}\p{N}]/u.test(token.text));
  const letters = spoken.reduce((sum, token) => sum + token.text.trim().length, 0);
  if (segment.end - segment.start >= 8 && letters / (segment.end - segment.start) < 0.6) return true;
  const gaps = spoken.slice(1)
    .flatMap((token, i) => (token.alignedAt === undefined || spoken[i].alignedAt === undefined ? [] : [token.alignedAt - (spoken[i].alignedAt as number)]))
    .sort((a, b) => a - b);
  return gaps.length > 0 && gaps[Math.floor((gaps.length - 1) / 2)] < 0.06;
}

const nearest = (points: readonly number[], at: number): number | undefined =>
  points.filter((point) => Math.abs(point - at) <= SNAP_SECONDS).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0];

/**
 * 一块的 token → 整条时间轴上的词。词尾取对齐时刻加固定偏差（引擎自己的 end 早 0.4～0.6 秒），
 * 停顿处贴到量出来的静音边界；整个落在静音里的是凭空编的，丢掉。
 */
export function chunkWords(offsetSeconds: number, tokens: readonly EngineToken[], silences: readonly Span[]): LocalSpeechWord[] {
  const timed = tokens.map((token) => ({
    text: token.text,
    start: offsetSeconds + token.start,
    end: offsetSeconds + (token.alignedAt === undefined ? token.end : token.alignedAt + ALIGNMENT_LAG_SECONDS),
  }));
  const soundStarts = silences.map((s) => s.end);
  const words: LocalSpeechWord[] = [];
  const merged = wordsFromTokens(timed);
  for (const [index, word] of merged.entries()) {
    const previousEnd = words.at(-1)?.end ?? 0;
    // 只有停顿前的最后一个词能贴到静音起点上；否则它会把后一个词的时间吃掉、整个词丢失。
    const next = merged[index + 1];
    const pauses = silences.filter((s) => !next || next.end > s.start + SNAP_SECONDS).map((s) => s.start);
    const end = Math.max(previousEnd, nearest(pauses, word.end) ?? word.end);
    const start = Math.min(end, Math.max(previousEnd, nearest(soundStarts, word.start) ?? word.start));
    if (silences.some((s) => start >= s.start && end <= s.end && s.end > s.start)) continue;
    words.push({ text: word.text, start, end });
  }
  return words;
}

/**
 * 引擎把英文词切成几截（靠前导空格分词），标点单独一截：不带前导空格的拉丁字母数字接回上一截，
 * 标点跟着前面那个词。汉字一截就是一个词。
 */
export function wordsFromTokens(tokens: readonly LocalSpeechWord[]): LocalSpeechWord[] {
  const words: LocalSpeechWord[] = [];
  for (const token of tokens) {
    const text = token.text.trim();
    if (!text) continue;
    const last = words.at(-1);
    const glued = last && !/^\s/.test(token.text) && (
      /^[\p{P}]+$/u.test(text)
      || (/[\p{Script=Latin}\p{N}'’-]$/u.test(last.text) && /^[\p{Script=Latin}\p{N}'’-]/u.test(text))
      || (/\p{N}[.,]$/u.test(last.text) && /^\p{N}/u.test(text))
    );
    if (glued) {
      last.text += text;
      // 标点不发声，不把词尾往后拖。
      if (!/^[\p{P}]+$/u.test(text)) last.end = Math.max(last.end, token.end);
    } else {
      words.push({ text, start: token.start, end: Math.max(token.start, token.end) });
    }
  }
  return words;
}
