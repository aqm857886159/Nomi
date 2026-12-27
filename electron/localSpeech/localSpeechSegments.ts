/**
 * 本地转写的**切块与收词（纯函数）**。
 *
 * ## 为什么要自己分块
 *
 * 引擎能吞长音频，但那是一个没有进度、一错全丢的黑盒。外面切一层：每块单独重试、报得出第几块、进度看得见。
 *
 * ## 为什么自己切，不让引擎边滤边听
 *
 * 引擎开着人声检测听写，会把词的时间挪歪（上游 whisper.cpp #3764 未合入）。所以量在前、听在后：
 *  · 块的边界落在静音正中，一句话不会被腰斩，也就不需要重叠和去重；
 *  · 静音和长段没人说话的地方（音乐、音效）根本不送去听写——引擎在那里会凭空编出话来；
 *  · 引擎仍编出来的话，靠对齐认（`isMadeUp`）；
 *  · 停顿处的词头词尾贴到量出来的静音边界上。
 */

import type { TimedWord } from "../catalog/transcriptSegments";

export type Span = { start: number; end: number };
export type LocalSpeechWord = TimedWord;
/** 引擎回的一个 token。只信对齐（DTW）给的词尾；引擎自己的起止会早 0.2～0.6 秒，不收进来。 */
export type EngineToken = { text: string; alignedAt: number };
/** 引擎回的一句，只有它的词。引擎给整句的起止会越说越偏（一分钟旁白偏到 8 秒），拿它判断会丢真话，不收进来。 */
export type EngineSegment = { tokens: readonly EngineToken[] };

/** 一块最长多少秒。够长（模型不用反复热身）、够短（进度看得见、重试代价可接受）。 */
export const CHUNK_SECONDS = 300;
/** 离块尾这么近的静音才拿来当切点；找不到就硬切。 */
const CUT_SEARCH_SECONDS = 60;
/** 块两头给有声部分留的余量，免得削掉字头字尾。别往大了调：24 段实测留 0～0.5 秒一样，留 1 秒有两段多编出一句话。 */
const SOUND_PAD_SECONDS = 0.2;
/** 这么长的静音整段跳过（更短的留在块里：每块引擎都按 30 秒算一次，切太碎白费时间）。 */
const SKIP_SILENCE_SECONDS = 8;
/**
 * 引擎一次听三十秒。整整一个窗口没人说话它就编话（「字幕志愿者」），不送去听；更短的空处照听：
 * 人声检测在音乐后面会漏掉整句，跟着它跳过八秒以上的空处，60 句里丢 6 句、少 4 截，照听只丢 3 句，两种都没多编一句。
 */
const ENGINE_WINDOW_SECONDS = 30;
/** 对齐给的时刻比词尾早这么多（合成音四组中位 0.10～0.13 秒，LibriVox 真人录音 55 处停顿中位 0.11 秒）。 */
const ALIGNMENT_LAG_SECONDS = 0.1;
/** 这么长的静音一定是停顿；更短的可能只是爆破音闭了下气，要紧挨着上一个词的词尾才算。 */
const PAUSE_SECONDS = 0.3;
const PAUSE_NEAR_SECONDS = 0.15;
/** 词尾到停顿之间还有这么一点声音，算这个词拖的尾音。 */
const TRAILING_SOUND_SECONDS = 0.5;
/** 停顿没量出来（有底噪、配乐）时，一个词最多往前占这么久，不把整段停顿算成词头。 */
const LONGEST_WORD_SECONDS = 1;
/** 中文一字一音，看得出更短的停顿：比这个人平常的语速多占这么久，多出来的就不是词头。 */
const HIDDEN_PAUSE_SECONDS = 0.2;
const HAN = /\p{Script=Han}/gu;
/** 短于这个的有声碎片（爆音、呼吸）不值得喂给引擎。 */
const MIN_SOUND_SECONDS = 0.15;

/** 低于这个算没声音；整条录得轻的跟着降，始终比它最响的地方低这么多。 */
const SILENCE_DB = -40;
const SILENCE_BELOW_PEAK_DB = 20;
/** 整条最响的地方都到不了这里，就是真的没有声音。 */
const DEAD_QUIET_DB = -70;

/** `ffmpeg -af volumedetect` 的日志 → 这条录音里多轻算没声音（dB）。 */
export function silenceThreshold(log: string): number {
  const peak = Number(/max_volume: *(-?\d+(?:\.\d+)?)/.exec(log)?.[1] ?? 0);
  return peak < DEAD_QUIET_DB ? SILENCE_DB : Math.min(SILENCE_DB, peak - SILENCE_BELOW_PEAK_DB);
}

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

/** 哪里没声音。`run` 把一条音频滤镜跑在要量的那段声音上，交回日志；多轻算没声音，按这段自己的响度定。 */
export async function findSilences(run: (filter: string) => Promise<string>, durationSeconds: number): Promise<Span[]> {
  const threshold = silenceThreshold(await run("volumedetect"));
  return parseSilenceLog(await run(`silencedetect=noise=${threshold}dB:d=0.15`), durationSeconds);
}

/**
 * 静音反过来：哪几段有声。说话时的小停顿并在一段里，零星一声不算；开头和结尾的静音再短也削掉。
 * 停顿多到超过 `most` 段，就只在最长的那些停顿上分开。`ignoredPause`：最长到几秒的停顿被并进去了。
 */
export function soundBetween(durationSeconds: number, silences: readonly Span[], most: number): { spans: Span[]; ignoredPause: number } {
  const length = (span: Span) => span.end - span.start;
  const atEdge = (span: Span) => span.start <= 0 || span.end >= durationSeconds;
  const pauses = silences.filter((s) => !atEdge(s) && length(s) >= PAUSE_SECONDS).sort((a, b) => length(b) - length(a));
  const cuts = new Set([...silences.filter(atEdge), ...pauses.slice(0, most - 1)]);
  const spans: Span[] = [];
  let start = 0;
  for (const cut of silences) {
    if (!cuts.has(cut)) continue;
    spans.push({ start, end: cut.start });
    start = cut.end;
  }
  spans.push({ start, end: durationSeconds });
  return { spans: spans.filter((span) => length(span) >= MIN_SOUND_SECONDS), ignoredPause: pauses[most - 1] ? length(pauses[most - 1]) : PAUSE_SECONDS };
}

/**
 * 切成几块送去听。`silences` 是不用听的地方：整条音轨先按静音切，每一块再按长段没人说话的地方切。
 * 每块两头留一点余量；长的空白和整块空白的不出现。返回空数组 = 从头到尾没有可听的。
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

/** 一块听不成时从中间分开：切在离正中最近的静音里，没有静音就硬切正中。 */
export function splitChunk(chunk: Span, silences: readonly Span[], durationSeconds: number): Span[] {
  const middle = (chunk.start + chunk.end) / 2;
  const cuts = silences.map((s) => (s.start + s.end) / 2).filter((at) => at > chunk.start + 1 && at < chunk.end - 1);
  const cut = cuts.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0] ?? middle;
  return [{ start: chunk.start, end: cut }, { start: cut, end: chunk.end }]
    .flatMap((half) => soundWithin(half, silences, durationSeconds) ?? []);
}

/** 几处有人说话 → 哪几段不送去听写。一处都没有就是整段；短的空处照听。 */
export function nobodyIn(voices: readonly Span[], end: number): Span[] {
  if (!voices.length) return [{ start: 0, end }];
  const edges = [0, ...voices.flatMap((voice) => [voice.start, voice.end]), end];
  return edges.flatMap((edge, i) => (i % 2 === 0 && edges[i + 1] - edge >= ENGINE_WINDOW_SECONDS ? [{ start: edge, end: edges[i + 1] }] : []));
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

/** 相邻两个词的词尾隔得比这还近，嘴说不出来（真话里最密的一句隔 0.12 秒，编出来的隔 0）。 */
const PINNED_SECONDS = 0.06;

/**
 * 引擎编出来（或把上一句又说一遍）的一句：对齐在声音里找不到这些词，把它们钉在同一刻；或者一个字都没有。
 * 只看大半的词：真话里挨着停顿的两个字也会挤在一起。
 */
export function isMadeUp({ tokens }: EngineSegment): boolean {
  const words = joinTokens(tokens).filter((word) => /[\p{L}\p{N}]/u.test(word.text));
  const gaps = words.slice(1).map((word, i) => word.alignedAt - words[i].alignedAt).sort((a, b) => a - b);
  return !words.length || gaps[Math.floor(gaps.length / 2)] < PINNED_SECONDS;
}

/** 这一句里真说的词。编出来的整句不要；把上一句从头又说一遍、再往下说的，只留往下说的那几个词。 */
function saidIn(segment: EngineSegment, previous: EngineSegment | undefined): readonly EngineToken[] {
  if (!isMadeUp(segment)) return segment.tokens;
  const spoken = (tokens: readonly EngineToken[]) => tokens.filter((token) => /[\p{L}\p{N}]/u.test(token.text));
  const again = previous && !isMadeUp(previous) ? spoken(previous.tokens) : [], now = spoken(segment.tokens);
  if (!again.length || !again.every((token, i) => token.text === now[i]?.text) || !now[again.length]) return [];
  return segment.tokens.slice(segment.tokens.indexOf(now[again.length]));
}

/** 前后两个词（各自的词尾）之间的停顿。 */
function pauseBetween(previousEnd: number, end: number, silences: readonly Span[]): Span | undefined {
  const pauses = silences.filter((s) => {
    const middle = (s.start + s.end) / 2;
    return middle > previousEnd && middle <= end
      && (s.end - s.start >= PAUSE_SECONDS || Math.abs(s.start - previousEnd) <= PAUSE_NEAR_SECONDS);
  });
  return pauses.length ? { start: pauses[0].start, end: pauses[pauses.length - 1].end } : undefined;
}

/** 停顿没量出来时，第几个词从哪里开始。 */
function headFinder(ends: readonly { text: string; end: number }[]): (index: number) => number {
  const han = (index: number) => ends[index].text.match(HAN)?.length ?? 0;
  const took = (index: number) => ends[index].end - (ends[index - 1]?.end ?? 0);
  const paces = ends.flatMap((_, i) => (i && han(i) ? [took(i) / han(i)] : [])).sort((x, y) => x - y);
  const pace = paces[Math.floor(paces.length / 2)] ?? 0;
  return (index) => {
    const usual = pace * han(index);
    return ends[index].end - (usual && took(index) - usual > HIDDEN_PAUSE_SECONDS ? usual : LONGEST_WORD_SECONDS);
  };
}

/**
 * 引擎听完一块 → 整条时间轴上的词。连着说时一个词从上一个词的词尾开始；隔着停顿就贴到量出来的静音边界。
 * 真听见的字一个都不丢，只丢编出来的整句。
 */
export function chunkWords(chunk: Span, heard: readonly EngineSegment[], silences: readonly Span[]): LocalSpeechWord[] {
  const ends = joinTokens(heard.flatMap((segment, i) => saidIn(segment, heard[i - 1])))
    .map((word) => ({ text: word.text, end: Math.min(chunk.end, chunk.start + word.alignedAt + ALIGNMENT_LAG_SECONDS) }));
  const headOf = headFinder(ends);
  const words: LocalSpeechWord[] = [];
  for (let i = 0; i <= ends.length; i += 1) {
    const last = words.at(-1);
    const pause = pauseBetween(ends[i - 1]?.end ?? -Infinity, ends[i]?.end ?? Infinity, silences);
    // 比静音起点还晚的词尾留着不动：那是低于门槛的轻尾音，多留一点安静，也不切掉字尾。
    if (last && pause && last.end >= pause.start - TRAILING_SOUND_SECONDS && last.end <= pause.start + ALIGNMENT_LAG_SECONDS) {
      last.end = Math.max(last.start, pause.start);
    }
    if (i === ends.length) break;
    const { text, end } = ends[i];
    const start = Math.max(chunk.start, last?.end ?? 0, pause ? pause.end : headOf(i));
    words.push({ text, start, end: Math.max(start, end) });
  }
  return words;
}

/**
 * 引擎把英文词切成几截（靠前导空格分词），标点单独一截：不带前导空格的拉丁字母数字接回上一截，
 * 标点跟着前面那个词。汉字一截就是一个词。
 */
function joinTokens(tokens: readonly EngineToken[]): EngineToken[] {
  const words: EngineToken[] = [];
  for (const token of tokens) {
    const text = token.text.trim();
    if (!text) continue;
    const last = words.at(-1);
    const glued = last && !/^\s/.test(token.text) && (
      /^[\p{P}]+$/u.test(text)
      || (/[\p{Script=Latin}\p{N}'’-]$/u.test(last.text) && /^[\p{Script=Latin}\p{N}'’-]/u.test(text))
      || (/[\p{Script=Latin}\p{N}][.,]$/u.test(last.text) && /^[\p{Script=Latin}\p{N}]/u.test(text))
    );
    if (glued) {
      last.text += text;
      // 标点不发声，不把词尾往后拖。
      if (!/^[\p{P}]+$/u.test(text)) last.alignedAt = Math.max(last.alignedAt, token.alignedAt);
    } else {
      words.push({ text, alignedAt: token.alignedAt });
    }
  }
  return words;
}
