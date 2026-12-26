import { DEFAULT_CLIP_FRAMING, resolveClipFraming, type ClipFraming } from './clipFraming'
import type { PreviewAspectRatio } from '../workbenchTypes'
import type { TimelineClip, TimelineState } from './timelineTypes'

/** 黑边、大小、位置现在改的是哪一段。只认选中的那一段，不跟播放头走：播放头只决定舞台画哪几段。没有时控件要禁用。 */
export type FramingTarget = { clipId: string; clip: TimelineClip; framing: ClipFraming }

/** 声音没有画面，字幕走自己的样式，都调不了。 */
export const isFramableClip = (clip: TimelineClip): boolean => clip.type !== 'audio'

/** 选了几段也没有目标：几段大小不同，一起改该怎么合没有定义过。 */
export function resolveFramingTarget(timeline: Pick<TimelineState, 'tracks'>, selectedClipIds: readonly string[], aspect: PreviewAspectRatio): FramingTarget | null {
  const clip = selectedClipIds.length === 1 ? timeline.tracks.flatMap((track) => track.clips).find(({ id }) => id === selectedClipIds[0]) : undefined
  return clip && isFramableClip(clip) ? { clipId: clip.id, clip, framing: resolveClipFraming(clip, aspect) } : null
}

/** 控件上的读数：没有目标时用默认值，不空着。 */
export const framingOfTarget = (target: FramingTarget | null): ClipFraming => target?.framing ?? DEFAULT_CLIP_FRAMING
