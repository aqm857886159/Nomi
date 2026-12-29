import equal from 'fast-deep-equal'
import { resolveClipAudio } from '../clipAudio'
import { cleanFraming, type ClipFramings } from '../clipFraming'
import { DEFAULT_TEXT_FONT_ID, normalizeTextFontId } from '../textFonts'
import { resolveOverlayTransform } from '../textLayout'
import type { TimelineState, TimelineTextClip, TimelineTransition } from '../timelineTypes'
import { collectRenderableTransitionEdges } from '../timelineTransition'
import type { Item } from './timelineFollow'

// 改没改过，只在这里算：没手调过的黑边会跟随画幅，和手选成一样的不是一回事；几种画幅都比，漏一种就会把改动当成「没变化」。内核判「没变化」和改动名单都照它。

/** 一条字记着自己跟哪一镜，看不见，不算改动。 */
const shownText = ({ sourceNodeId: _shot, ...item }: Omit<TimelineTextClip, 'unseen'>) =>
  ({ ...item, ...resolveOverlayTransform(item), ...(item.look && !item.position ? { autoPosition: true } : {}), fontFamily: normalizeTextFontId(item.fontFamily) ?? DEFAULT_TEXT_FONT_ID })

/** 比较时把手调过的黑边归一，没调过的那种画幅不出现。文件里这一版认不出的内容看不见也听不见，不算。 */
export const shownItem = ({ unseen: _unseen, ...item }: Item) => 'type' in item
  ? {
      ...item,
      framings: Object.fromEntries(Object.entries(item.framings ?? {}).map(([aspect, framing]) => [aspect, cleanFraming(framing)])) as ClipFramings,
      audio: resolveClipAudio(item.audio, item.endFrame - item.startFrame),
    }
  : shownText(item)

/** 接缝上的转场。frames = 播放时真放几帧；放不出来的、硬切没有。 */
export type Seam = Pick<TimelineTransition, 'fromClipId' | 'toClipId' | 'type'> & { frames?: number }
export function shownSeams(timeline: TimelineState): Seam[] {
  const played = new Map(collectRenderableTransitionEdges(timeline).map(({ transition, durationFrames }) => [transition, durationFrames]))
  return (timeline.transitions ?? []).map((item) => ({ fromClipId: item.fromClipId, toClipId: item.toClipId, type: item.type, frames: played.get(item) }))
}

const sameMeta = (before: Record<string, unknown>, after: Record<string, unknown>, skip: ReadonlySet<string>): boolean => {
  const keys = Object.keys(before)
  let checked = 0
  for (const key of keys) {
    if (skip.has(key)) continue
    checked += 1
    if (!Object.prototype.hasOwnProperty.call(after, key) || !equal(before[key], after[key])) return false
  }
  let afterCount = 0
  for (const key of Object.keys(after)) {
    if (!skip.has(key)) afterCount += 1
  }
  return checked === afterCount
}

const TIMELINE_SKIP = new Set(['tracks', 'textClips', 'transitions', 'unseen'])
const TRACK_SKIP = new Set(['clips', 'unseen'])

function sameItems(before: readonly Item[], after: readonly Item[]): boolean {
  if (before === after) return true
  if (before.length !== after.length) return false
  for (let i = 0; i < before.length; i += 1) {
    const a = before[i]!
    const b = after[i]!
    if (a === b) continue
    if (!equal(shownItem(a), shownItem(b))) return false
  }
  return true
}

/** 看和听都一样。按引用短路未动的轨和片段，只对真正换了引用的项做归一化比较。 */
export function looksSame(before: TimelineState, after: TimelineState): boolean {
  if (before === after) return true
  if (!sameMeta(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, TIMELINE_SKIP)) return false
  if (before.tracks !== after.tracks) {
    if (before.tracks.length !== after.tracks.length) return false
    for (let i = 0; i < before.tracks.length; i += 1) {
      const a = before.tracks[i]!
      const b = after.tracks[i]!
      if (a === b) continue
      if (!sameMeta(a as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>, TRACK_SKIP)) return false
      if (!sameItems(a.clips, b.clips)) return false
    }
  }
  if (!sameItems(before.textClips, after.textClips)) return false
  const beforeTransitions = before.transitions ?? []
  const afterTransitions = after.transitions ?? []
  if (beforeTransitions.length === 0 && afterTransitions.length === 0) return true
  return equal(shownSeams(before), shownSeams(after))
}
