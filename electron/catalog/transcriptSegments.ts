// 转写结果的**带时间戳句段**——所有转写供应商出口的同一形状（2026-10-19）。
//
// Nomi 里读转写结果的人只认一种形状：`raw.segments: [{ start, end, text }]`（Whisper `verbose_json` 那一种；
// 本机 whisper-cpp 那条线也照它出，见 localSpeech/localSpeechSegments.ts）。拆解按它把台词分到镜头，
// 音频节点按它导 SRT。
//
// 但不是每家都回 segments：ElevenLabs Scribe（POST /v1/speech-to-text）回的是逐词 `words: [{ text, start, end, type }]`，
// OpenAI 的 `timestamp_granularities=word` 也是逐词（`word` 字段）。以前这类响应原样透传——拆解读不到 segments，
// 对白列整列空白、**一句原因都没有**。这里在执行器出口（audioTaskRunner.runTranscribe）把逐词收成句段，
// 让读的人永远只面对一种形状；已有 segments 的响应原样不动。
//
// 收句规则（只用响应里自带的信号，不猜语言）：句末标点收句；两词间停顿超过 PAUSE_SECONDS 收句（没有标点的那一段用更短的停顿）；
// 说话人变了收句；一句超过 MAX_SEGMENT_SECONDS 强制收句（防一整段没有标点的口播变成一句，分不到镜头上）。
// 声音事件（`type: "audio_event"`，如「(笑声)」）不是台词，不进句段。
import { isJsonRecord, type JsonRecord } from "../jsonUtils";

export type TimedWord = { start: number; end: number; text: string };
/** `words` 只在引擎给了逐词时间时有。本机与云端同一个形状。 */
export type TimedSegment = { start: number; end: number; text: string; words?: TimedWord[] };

const PAUSE_SECONDS = 0.8;
/** 引擎没给标点的那一段，靠较短的停顿断句；中文一字一音，停顿更短也看得准。 */
const UNPUNCTUATED_PAUSE_SECONDS = 0.3;
const UNPUNCTUATED_CJK_PAUSE_SECONDS = 0.2;
/** 中日文连着这么多字没有一个标点，就是引擎没给标点（字幕一行也放不下这么多）。 */
const LONGEST_CJK_LINE = 20;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
export const MAX_SEGMENT_SECONDS = 12;
const SENTENCE_END = /[。！？!?．.…]["'”’」』)）]*$/u;
/** 称呼后面的点不是句号（「Dr. Whitson」不拆成两句）。 */
const TITLE = /^(?:Mr|Mrs|Ms|Dr|Prof|St)\.$/;
const endsSentence = (word: TimedWord) => SENTENCE_END.test(word.text.trim()) && !TITLE.test(word.text.trim());
/** 分句内部的停顿标点：长句要拆时优先在它后面拆。 */
const CLAUSE_END = /[，,、；;：:]["'”’」』)）]*$/u;
/** 长句里没有标点时，至少要有这么长的换气才算能拆的地方。 */
const BREATH_SECONDS = 0.15;

type RawWord = TimedWord & { speaker: string; spacing: boolean };

function wordsOf(raw: unknown): RawWord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!isJsonRecord(item)) return [];
    if (item.type === "audio_event") return [];
    const text = typeof item.text === "string" ? item.text : typeof item.word === "string" ? item.word : "";
    const start = Number(item.start);
    const end = Number(item.end);
    if (!text || !Number.isFinite(start)) return [];
    return [{ text, start, end: Number.isFinite(end) ? end : start, speaker: typeof item.speaker_id === "string" ? item.speaker_id : "", spacing: item.type === "spacing" || !text.trim() }];
  });
}

// `type` 缺省的逐词（OpenAI `word`）之间没有显式空白：英文要补空格，中文不补。
const needsSpace = (prev: string, next: string) => /[\p{L}\p{N}\p{P}]$/u.test(prev) && /^[\p{L}\p{N}]/u.test(next)
  && !/[\p{Script=Han}\u3000-\u303f\uff00-\uffef]$/u.test(prev) && !/^\p{Script=Han}/u.test(next)
  && !/[("'“‘「『（-]$/u.test(prev);

function sentenceOf(words: readonly RawWord[]): TimedSegment | null {
  let text = "";
  for (const word of words) text += !word.spacing && needsSpace(text, word.text) ? ` ${word.text}` : word.text;
  const spoken = words.filter((word) => !word.spacing);
  if (!text.trim() || !spoken.length) return null;
  return {
    start: spoken[0].start,
    end: Math.max(...spoken.map((word) => word.end)),
    text: text.trim(),
    words: spoken.map((word) => ({ start: word.start, end: word.end, text: word.text.trim() })),
  };
}

/** 一句超长了在哪拆：最后一处分句标点；没有就最长的那口换气；都没有只能在当前词前硬拆。 */
function overflowCut(words: readonly RawWord[]): number {
  for (let i = words.length - 1; i > 0; i -= 1) if (CLAUSE_END.test(words[i - 1].text.trim())) return i;
  let cut = words.length;
  let longest = BREATH_SECONDS;
  for (let i = 1; i < words.length; i += 1) {
    const gap = words[i].start - words[i - 1].end;
    if (gap > longest) [cut, longest] = [i, gap];
  }
  return cut;
}

/** 每个词前面停多久算断句：两个句末标点之间说得比一句的上限还长，就是引擎没给标点，靠停顿断。 */
function pauseLimits(words: readonly RawWord[]): Map<RawWord, number> {
  const limits = new Map<RawWord, number>();
  let run: RawWord[] = [];
  const close = () => {
    const spoken = run.reduce((sum, word) => sum + word.end - word.start, 0);
    const lines = run.map((word) => word.text).join("").split(/\p{P}/u).map((line) => line.match(CJK)?.length ?? 0);
    const limit = Math.max(...lines) > LONGEST_CJK_LINE ? UNPUNCTUATED_CJK_PAUSE_SECONDS
      : spoken > MAX_SEGMENT_SECONDS ? UNPUNCTUATED_PAUSE_SECONDS : PAUSE_SECONDS;
    for (const word of run) limits.set(word, limit);
    run = [];
  };
  for (const word of words) {
    run.push(word);
    if (endsSentence(word)) close();
  }
  close();
  return limits;
}

/** 逐词 → 句段（纯函数）。句子只断在标点和停顿上。没有可用的逐词时间戳返回空数组。 */
export function segmentsFromWords(raw: unknown): TimedSegment[] {
  const segments: TimedSegment[] = [];
  let current: RawWord[] = [];
  const flush = (count = current.length) => {
    const sentence = sentenceOf(current.slice(0, count));
    if (sentence) segments.push(sentence);
    current = current.slice(count);
  };
  const words = wordsOf(raw);
  const limits = pauseLimits(words);
  for (const word of words) {
    if (word.spacing) {
      if (current.length) current.push(word);
      continue;
    }
    const last = current.filter((item) => !item.spacing).at(-1);
    if (last && (word.start - last.end > (limits.get(word) ?? PAUSE_SECONDS) || word.speaker !== last.speaker)) flush();
    else if (current.length && word.end - current[0].start > MAX_SEGMENT_SECONDS) flush(overflowCut(current));
    current.push(word);
    if (endsSentence(word)) flush();
  }
  flush();
  return segments;
}

/**
 * 转写响应 → 带 segments 的同一形状。已有非空 segments 原样返回；只有逐词的补出 segments（逐词原样保留）。
 * 两样都没有就原样返回——「有文字没时间戳」由读的人（拆解）诚实说出来，这里不编时间。
 */
export function withTimedSegments(response: unknown): unknown {
  if (!isJsonRecord(response)) return response;
  if (Array.isArray(response.segments) && response.segments.length > 0) return response;
  const segments = segmentsFromWords(response.words);
  return segments.length ? ({ ...response, segments } as JsonRecord) : response;
}
