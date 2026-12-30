import { DEFAULT_TEXT_POSITION } from '../../../electron/shared/agentCapabilities/timelineVisuals'
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import type { TimelineTextClip } from './timelineTypes'
import { clampScale, type OverlayTransform } from './overlayTransform'
import { resolveFontStack } from './textFonts'

export { DEFAULT_TEXT_POSITION }

const colors = filmFrame.caption
export const CAPTION_PRESETS = [
  { preset: 'classic-white-stroke', color: colors.white, weight: 800, outline: 0.09, spacing: 0.01 },
  { preset: 'punch-yellow-stroke', color: colors.yellow, weight: 800, outline: 0.09, spacing: 0.01 },
  { preset: 'variety-dark-box', color: colors.white, weight: 700, outline: 0, spacing: 0.015 },
  { preset: 'soft-glow-nobg', color: colors.white, weight: 600, outline: 0.05, spacing: 0.02 },
  { preset: 'legacy-bar', color: colors.ink, weight: 600, outline: 0, spacing: 0 },
] as const
/** 新建字幕没带外观就给默认样子。接在最后：和读盘那份的字段次序一致，自己写的文件自己读回来一字不差。 */
export const withDefaultLook = (clip: TimelineTextClip): TimelineTextClip =>
  clip.style === 'caption' && !clip.look ? { ...clip, look: { preset: CAPTION_PRESETS[0].preset } } : clip
export function captionPreset(clip: TimelineTextClip) {
  const id = clip.style === 'caption' ? clip.look?.preset : undefined
  return id === undefined ? CAPTION_PRESETS[4] : CAPTION_PRESETS.find(p => p.preset === id) ?? CAPTION_PRESETS[0]
}

/** WCAG 相对亮度；颜色来自 `#rrggbb` 或令牌里的 `rgb()/rgba()`，透明度不算。 */
function luminance(css: string): number {
  const channels = css.startsWith('#') ? [1, 3, 5].map(at => parseInt(css.slice(at, at + 2), 16)) : css.match(/[\d.]+/g)!.slice(0, 3).map(Number)
  const [r, g, b] = channels.map(value => value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** 浅底上看得清：对比至少 3:1（WCAG 大字线）。比底还亮的字一定不到。 */
const readsOnPill = (color: string): boolean => (luminance(filmFrame.pill) + 0.05) / (luminance(color) + 0.05) >= 3

/** 这条字用什么颜色画：预览、导出成片和去剪映同一份。 */
export function captionPaint(clip: TimelineTextClip) {
  const { preset, color, outline } = captionPreset(clip)
  const legacy = preset === 'legacy-bar'
  const own = clip.look?.color
  return {
    color: own || (legacy ? filmFrame.text : color),
    outline: outline ? { color: preset === 'punch-yellow-stroke' ? colors.punchOutline : colors.outline, width: outline } : undefined,
    // 浅底胶囊上自己选的字色看不清，就换深色底；没选过颜色的不动。
    backdrop: legacy ? (own && !readsOnPill(own) ? colors.box : filmFrame.pill) : preset === 'variety-dark-box' ? colors.box : undefined,
  }
}

export function resolveOverlayTransform(clip: TimelineTextClip, portrait = false): OverlayTransform {
  const raised = portrait && captionPreset(clip).preset !== 'legacy-bar'
  return {
    position: clip.position ?? (raised ? { x: 0.5, y: 0.68 } : DEFAULT_TEXT_POSITION[clip.style]),
    scale: clampScale(clip.scale ?? 1),
    rotation: clip.rotation ?? 0,
  }
}

export function resolveTextBox(clip: TimelineTextClip, width: number, height: number) {
  const w = Math.max(1, width), h = Math.max(1, height)
  const t = resolveOverlayTransform(clip, h > w)
  const preset = captionPreset(clip)
  const legacy = preset.preset === 'legacy-bar', title = clip.style === 'title'
  const size = legacy ? w * (title ? 0.062 : 0.04) : Math.min(w, h) * 0.056
  const maxWidth = legacy ? (title ? 0.86 : 0.82) : (h > w ? 0.8 : 0.84)
  return {
    preset, legacy, fontSizePx: Math.max(11, Math.round(size * t.scale)),
    maxWidthPx: Math.round(Math.min(w * 0.96, w * maxWidth * t.scale)),
    centerX: t.position.x * w, centerY: t.position.y * h, rotation: t.rotation,
    hasBackdrop: legacy || preset.preset === 'variety-dark-box',
    fontWeight: preset.weight,
    lineHeight: legacy ? (title ? 1.2 : 1.3) : (preset.weight === 800 ? 1.24 : 1.28),
    fontFamily: resolveFontStack(clip.fontFamily),
  }
}

/**
 * 文字折行的「单一规范」：预览、导出成片、去剪映前的画面看到的断行都出自这里。语义：
 *   1) 显式 `\n` 为硬换行（段落）；空段落保留为空行。
 *   2) 段内按空格断词，优先整词换行（不截断单词）——尽量同行装箱（贪心）。
 *   3) 单个词放不进限宽时逐字断（覆盖 CJK 无空格、长 URL/长串）——绝不丢字。
 *   4) 一段排完末行只剩一两个字时，在行数不变的前提下收窄限宽，把上面几行的词匀下来（中文按词断，不拆词）（浏览器 `text-wrap: balance`
 *      的做法）；别的段落照第 2、3 条，一个像素不动。
 * measure 由调用方注入（canvas 传 ctx.measureText(t).width；测试传等宽度量），故纯函数可测、与渲染同度量。
 */
export function wrapTextToWidth(
  text: string,
  maxWidth: number,
  measure: (segment: string) => number,
): string[] {
  const limit = Math.max(1, maxWidth)
  return text.split('\n').flatMap((paragraph) => {
    const lines = fillLines(paragraph, limit, measure)
    return lines.length > 1 && [...lines[lines.length - 1].replace(/\s/g, '')].length <= 2
      ? balanceLines(paragraph, limit, measure, lines)
      : lines
  })
}

const WORDS = new Intl.Segmenter('zh', { granularity: 'word' })
const HAN = /[\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/

/**
 * 匀行时能断开的最小块：西文仍只在空格处断，中日文在浏览器词典分出的词与词之间断（`Intl.Segmenter`）。
 * 标点和空格跟着前面的词，开引号、开括号跟着后面的词，所以行首行尾不会落单。
 */
function wordUnits(paragraph: string): string[] {
  const units: string[] = []
  let opening = ''
  for (const { segment, isWordLike } of WORDS.segment(paragraph)) {
    if (/^[\p{Ps}\p{Pi}]+$/u.test(segment)) {
      opening += segment
      continue
    }
    const previous = units[units.length - 1]
    const mayBreak = previous !== undefined && (opening !== '' || previous.endsWith(' ')
      ? !/^\s/.test(segment)
      : isWordLike === true && (HAN.test(segment[0]) || HAN.test(previous.slice(-1))))
    if (previous === undefined || mayBreak) units.push(opening + segment)
    else units[units.length - 1] = previous + opening + segment
    opening = ''
  }
  if (opening) units.push(opening)
  return units
}

/** 按块贪心装箱；行尾空格不占宽。 */
function packUnits(units: string[], limit: number, measure: (segment: string) => number): string[] {
  const lines: string[] = []
  let line = ''
  for (const unit of units) {
    if (line && measure((line + unit).trimEnd()) > limit) {
      lines.push(line.trimEnd())
      line = unit
    } else {
      line += unit
    }
  }
  return [...lines, line.trimEnd()]
}

/** 行数不变时能用的最窄限宽（二分），断点只落在词与词之间；词放不进同样的行数就照原样。 */
function balanceLines(paragraph: string, limit: number, measure: (segment: string) => number, greedy: string[]): string[] {
  const units = wordUnits(paragraph)
  let low = units.reduce((max, unit) => Math.max(max, measure(unit.trimEnd())), 1)
  let high = limit
  if (low > high || packUnits(units, high, measure).length > greedy.length) return greedy
  while (high - low > 0.5) {
    const middle = (low + high) / 2
    if (packUnits(units, middle, measure).length > greedy.length) low = middle
    else high = middle
  }
  return packUnits(units, packUnits(units, low, measure).length > greedy.length ? high : low, measure)
}

/** 一段话按限宽贪心装箱。 */
function fillLines(paragraph: string, limit: number, measure: (segment: string) => number): string[] {
  if (!paragraph) return ['']
  const out: string[] = []

  // 一个词若超过限宽，逐字切成多段（最后一段返回，供继续与后续词拼行）。
  const breakLongWord = (word: string): { lines: string[]; tail: string } => {
    const lines: string[] = []
    let segment = ''
    for (const ch of word) {
      const candidate = segment + ch
      if (segment && measure(candidate) > limit) {
        lines.push(segment)
        segment = ch
      } else {
        segment = candidate
      }
    }
    return { lines, tail: segment }
  }

  let line = ''
  for (const word of paragraph.split(' ')) {
    const candidate = line ? `${line} ${word}` : word
    if (!line) {
      // 行首：词能放下就放；放不下逐字断，末段留作行首继续。
      if (measure(word) <= limit) {
        line = word
      } else {
        const { lines, tail } = breakLongWord(word)
        out.push(...lines)
        line = tail
      }
      continue
    }
    if (measure(candidate) <= limit) {
      line = candidate
      continue
    }
    // 加这个词超宽 → 当前行落定，词另起。
    out.push(line)
    if (measure(word) <= limit) {
      line = word
    } else {
      const { lines, tail } = breakLongWord(word)
      out.push(...lines)
      line = tail
    }
  }
  out.push(line)
  return out
}

/** 量宽的尺子由画布提供：给字体和字距，回一个量一段字多宽的函数。 */
export type TextRuler = (font: string, letterSpacingPx: number | null) => (segment: string) => number

/** 一条字在这个画幅上排成什么样（画布像素）：断在哪、框多大、放哪。预览和导出都问它。 */
export function layoutTextBlock(clip: TimelineTextClip, width: number, height: number, ruler: TextRuler) {
  const box = resolveTextBox(clip, width, height)
  const { preset, legacy, fontSizePx: em } = box
  const padX = box.hasBackdrop ? em * (legacy ? 0.7 : 0.62) : 0
  const padY = box.hasBackdrop ? em * (legacy ? 0.32 : 0.26) : 0
  const innerWidth = Math.max(1, box.maxWidthPx - padX * 2)
  const letterSpacingPx = legacy ? null : em * preset.spacing
  const measure = ruler(`${box.fontWeight} ${em}px ${box.fontFamily}`, letterSpacingPx)
  const lines = wrapTextToWidth((clip.text || '').trim(), innerWidth, measure)
  const lineHeightPx = em * box.lineHeight
  const widestLine = lines.reduce((max, line) => Math.max(max, measure(line)), 0)
  const boxWidth = Math.min(box.maxWidthPx, widestLine + padX * 2)
  const boxHeight = lines.length * lineHeightPx + padY * 2
  return {
    box, lines, lineHeightPx, widestLine, letterSpacingPx,
    left: box.centerX - boxWidth / 2, top: box.centerY - boxHeight / 2, width: boxWidth, height: boxHeight,
  }
}

type DrawnBox = Pick<ReturnType<typeof layoutTextBlock>, 'left' | 'top' | 'width' | 'height'>
const bottomOf = (box: DrawnBox) => box.top + box.height
const cross = (one: DrawnBox, other: DrawnBox) => one.left < other.left + other.width && other.left < one.left + one.width && one.top < bottomOf(other) && other.top < bottomOf(one)

/**
 * 同一刻有两条字幕、框又压着：下层的不动，上层的抬到它上面，上面放不下就放它下面；整条从头到尾停在那儿，中途不跳。
 * 只算画在哪，不写回片子；没有压着的原样还回去。标题卡是创作者自己摆的，不挪也不躲。
 */
export function stackCaptions(clips: readonly TimelineTextClip[], rowOf: (id: string) => number, height: number, measure: (clip: TimelineTextClip) => DrawnBox): readonly TimelineTextClip[] {
  const captions = clips.filter((clip) => clip.style === 'caption' && clip.text.trim()).sort((left, right) => rowOf(left.id) - rowOf(right.id))
  const boxes = new Map<string, DrawnBox>()
  const boxOf = (clip: TimelineTextClip) => boxes.get(clip.id) ?? boxes.set(clip.id, measure(clip)).get(clip.id)!
  const moved = new Map<string, TimelineTextClip>()
  const gap = Math.round(height * 0.008)
  for (const clip of captions.filter((item) => rowOf(item.id) > 0)) {
    const own = boxOf(clip)
    const below = captions.filter((other) => rowOf(other.id) < rowOf(clip.id) && other.startFrame < clip.endFrame && clip.startFrame < other.endFrame).map(boxOf)
    const cleared = (next: (hit: readonly DrawnBox[]) => number): DrawnBox => {
      let box = own
      for (let hit = below.filter((other) => cross(box, other)); hit.length > 0; hit = below.filter((other) => cross(box, other))) box = { ...box, top: next(hit) }
      return box
    }
    const above = cleared((hit) => Math.min(...hit.map((other) => other.top)) - gap - own.height)
    if (above === own) continue
    const under = above.top < 0 ? cleared((hit) => Math.max(...hit.map(bottomOf)) + gap) : null
    const box = under && bottomOf(under) <= height ? under : above
    boxes.set(clip.id, box)
    moved.set(clip.id, { ...clip, position: { x: resolveOverlayTransform(clip).position.x, y: Math.max(0, box.top + own.height / 2) / height } })
  }
  return moved.size > 0 ? clips.map((clip) => moved.get(clip.id) ?? clip) : clips
}

/** 字幕默认时长（秒）——加一条字幕/标题卡时的默认可见区间。 */
export const DEFAULT_TEXT_CLIP_SECONDS = 3
