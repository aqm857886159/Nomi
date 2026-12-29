import type { HeardSegment } from '../../../electron/shared/localSpeech/listenResult'
import { resolveClipAudio } from './clipAudio'
import type { SpokenLine } from './kernel/timelineOperationRules'
import { uncovered } from './kernel/timelineFollow'
import type { Span } from './kernel/timelineGeometry'
import type { TimelineClip, TimelineState } from './timelineTypes'

// 听出来的话 → 时间轴上的字幕。话在素材的第几秒说，字幕就在那一秒响的那一帧；露不出来的话不上。

/** 每份素材（按地址认）听出来的话。 */
export type HeardFilm = ReadonlyMap<string, readonly HeardSegment[]>
type SpeakingClip = TimelineClip & { url: string }
type Word = { start: number; end: number; from: number; to: number }

/** 一行最多多宽：汉字算 1，拉丁字母算半个。竖屏一行正好放下，也没超过中文字幕通行的一行 16 个字。 */
const LINE_WIDTH = 14
/** 一句最少停这么久，一眨眼的字看不清；后面有话接着说就让给后面。 */
const LEAST_SECONDS = 0.8
/** 停这么久就算换了口气，优先在这里分行。 */
const BREATH_SECONDS = 0.2

/** 会出声的几段。配乐和音效轨、静音了的不听。 */
export function speakingClips(timeline: Pick<TimelineState, 'tracks'>): SpeakingClip[] {
  return timeline.tracks
    .filter((track) => track.audioRole !== 'bgm' && track.audioRole !== 'sfx')
    .flatMap((track) => track.clips)
    .filter((clip): clip is SpeakingClip => clip.type !== 'image' && Boolean(clip.url) && !resolveClipAudio(clip.audio, clip.endFrame - clip.startFrame).muted)
    .sort((left, right) => left.startFrame - right.startFrame)
}

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/gu
const widthOf = (text: string) => ([...text].length + (text.match(WIDE)?.length ?? 0)) / 2

/** 每个字在这句话里从哪到哪。空格标点怎么连由听的那边定，这里只照着切。 */
function wordsOf({ text, start, end, words = [] }: HeardSegment): Word[] {
  let to = 0
  const placed = words.map((word) => { const from = text.indexOf(word.text, to); to = from + word.text.length; return { start: word.start, end: word.end, from, to } })
  return placed.length > 0 && placed.every((word) => word.from >= 0) ? placed : [{ start, end, from: 0, to: text.length }]
}

// tsconfig 的 lib 还没带 Intl.Segmenter（Chromium 和 Node 都有），这里只声明用到的那一小块（同 aiRewrite/rewriteDiff.ts）。
const { Segmenter } = Intl as unknown as { Segmenter: new (locale: undefined, options: { granularity: 'word' }) => { segment(text: string): Iterable<{ index: number }> } }
const wordSegmenter = new Segmenter(undefined, { granularity: 'word' })

/** 太长的一句分成几行：两边差不多长的地方里，先找标点，再找换气，再找一个词说完的地方。 */
function linesOf(text: string, words: readonly Word[]): Word[][] {
  if (words.length === 0) return []
  const { from } = words[0], line = text.slice(from, words[words.length - 1].to), width = widthOf(line)
  if (words.length < 2 || width <= LINE_WIDTH) return [[...words]]
  const wordEdges = new Set([...wordSegmenter.segment(line)].map(({ index }) => index + from))
  const cuts = words.slice(1).map((next, index) => {
    const last = words[index]
    const rank = /\p{P}/u.test(text[last.to - 1]) ? 3 : next.start - last.end >= BREATH_SECONDS ? 2 : wordEdges.has(next.from) ? 1 : 0
    return { at: index + 1, rank, off: Math.abs(widthOf(text.slice(from, last.to)) - width / 2) }
  })
  const even = cuts.filter((cut) => cut.off <= width / 4)
  const [{ at }] = (even.length ? even : cuts).sort((left, right) => (even.length ? right.rank - left.rank : 0) || left.off - right.off)
  return [...linesOf(text, words.slice(0, at)), ...linesOf(text, words.slice(at))]
}

/** 中文字幕的通行写法：句中的逗号句号换成一个空格，行尾的都不留；问号叹号照留。识别引擎给中文写的是半角逗号，挨着汉字的也算。英文标点照原样。 */
const asCaption = (text: string, from: number, to: number) => text.replace(/(?<=\p{Script=Han})[,.]|[,.](?=\s*\p{Script=Han})/gu, '，').slice(from, to).replace(/\s*[，。]\s*/gu, ' ').replace(/[\s、；：]+$/u, '')

/** 要新上哪几条字幕。已经有字幕的地方不再上，所以再点一次什么都不会多。 */
export function spokenLines(timeline: TimelineState, heard: HeardFilm): SpokenLine[] {
  const taken: Span[] = timeline.textClips.filter((clip) => clip.style === 'caption')
  return speakingClips(timeline).flatMap((clip) => {
    const frameAt = (seconds: number) => clip.startFrame - clip.offsetStartFrame + Math.round(seconds * timeline.fps)
    const shown = ({ start, end }: Word) => { const middle = (frameAt(start) + frameAt(end)) / 2; return middle >= clip.startFrame && middle < clip.endFrame }
    const lines = (heard.get(clip.url) ?? []).flatMap((segment) => linesOf(segment.text, wordsOf(segment).filter(shown)).map((words) => ({ segment, words }))).flatMap(({ segment, words }) => {
      const text = asCaption(segment.text, words[0].from, words[words.length - 1].to)
      return text ? [{ text, startFrame: Math.max(clip.startFrame, frameAt(words[0].start)), endFrame: Math.min(clip.endFrame, frameAt(words[words.length - 1].end)) }] : []
    })
    return lines.flatMap(({ text, startFrame, endFrame }, index) => {
      const least = Math.min(startFrame + Math.round(LEAST_SECONDS * timeline.fps), lines[index + 1]?.startFrame ?? clip.endFrame, clip.endFrame)
      const line = { startFrame, endFrame: Math.max(endFrame, least) }
      const [free] = uncovered(line, taken).sort((left, right) => right.endFrame - right.startFrame - left.endFrame + left.startFrame)
      if (!free || (free.endFrame - free.startFrame) * 2 < line.endFrame - line.startFrame) return []
      taken.push(free)
      return [{ ...free, text, sourceNodeId: clip.sourceNodeId }]
    })
  })
}
