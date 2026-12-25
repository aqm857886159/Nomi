import equal from 'fast-deep-equal'
import { resolveClipAudio } from '../clipAudio'
import { resolveClipFraming } from '../clipFraming'
import { DEFAULT_TEXT_FONT_ID, normalizeTextFontId } from '../textFonts'
import { resolveOverlayTransform } from '../textLayout'
import type { TimelineState, TimelineTransition } from '../timelineTypes'
import { collectRenderableTransitionEdges } from '../timelineTransition'
import type { Item } from './timelineFollow'

// 改没改过，只在这里算：没写的设置和写了默认值是一回事。内核判「没变化」和改动名单都照它。

/** 没写的设置补成播放时真用的值。文件里这一版认不出的内容看不见也听不见，不算。 */
export const shownItem = ({ unseen: _unseen, ...item }: Item) => 'type' in item
  ? { ...item, framing: resolveClipFraming(item), audio: resolveClipAudio(item.audio, item.endFrame - item.startFrame) }
  : { ...item, ...resolveOverlayTransform(item), fontFamily: normalizeTextFontId(item.fontFamily) ?? DEFAULT_TEXT_FONT_ID }

/** 接缝上的转场。frames = 播放时真放几帧；放不出来的、硬切没有。 */
export type Seam = Pick<TimelineTransition, 'fromClipId' | 'toClipId' | 'type'> & { frames?: number }
export function shownSeams(timeline: TimelineState): Seam[] {
  const played = new Map(collectRenderableTransitionEdges(timeline).map(({ transition, durationFrames }) => [transition, durationFrames]))
  return (timeline.transitions ?? []).map((item) => ({ fromClipId: item.fromClipId, toClipId: item.toClipId, type: item.type, frames: played.get(item) }))
}

const shown = (timeline: TimelineState) => ({
  ...timeline,
  tracks: timeline.tracks.map((track) => ({ ...track, clips: track.clips.map(shownItem) })),
  textClips: timeline.textClips.map(shownItem),
  transitions: shownSeams(timeline),
})
/** 看和听都一样。 */
export const looksSame = (before: TimelineState, after: TimelineState): boolean => equal(before, after) || equal(shown(before), shown(after))
