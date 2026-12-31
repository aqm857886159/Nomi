import { pictureStack, type TimelineClip, type TimelineState, type TimelineTextClip } from './timelineTypes'
export { availableSourceFrames } from '../../../electron/shared/timeline/mediaFrames'

export function toFiniteNonNegativeInteger(value: unknown, fallback: number): number {
  const next = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(next)) return fallback
  return Math.max(0, Math.floor(next))
}

export const DEFAULT_TIMELINE_PROFILE = {
  aspects: ['16:9'], aspectAuthority: 'default', resolution: '1080p', quality: 'standard',
} as const

export function computeTimelineDuration(timeline: Pick<TimelineState, 'tracks' | 'textClips'>): number {
  // 末尾的标题卡 / 字幕也撑出时长。后加的字段旧时间轴里可能没有，没有就不撑。
  return [...(timeline.tracks ?? []).flatMap((track) => track.clips ?? []), ...(timeline.textClips ?? [])].reduce((end, clip) => Math.max(end, clip.endFrame), 0)
}

// 片尾 = 最后一段的出点。改内容都会换时间轴对象，按对象记一份，播放和拖标尺时不逐帧扫轨。
const ends = new WeakMap<TimelineState, number>()
export function timelineEnd(timeline: TimelineState): number {
  const cached = ends.get(timeline)
  if (cached !== undefined) return cached
  const end = computeTimelineDuration(timeline)
  ends.set(timeline, end)
  return end
}

/** 播放头最远停在片尾。少一帧的话，在片尾切会切出一帧碎片，贴和加素材也会插到最后一帧前面。 */
export function clampTimelinePlayhead(timeline: TimelineState, frame: number): number {
  return Math.min(toFiniteNonNegativeInteger(frame, 0), timelineEnd(timeline))
}

/** 播放头停在这里时该画哪一帧：片尾没有自己的画面，看到的是最后一帧。 */
export function shownFrameAt(timeline: TimelineState, frame: number): number {
  return Math.max(0, Math.min(frame, timelineEnd(timeline) - 1))
}

/** 画面和字幕一段都没有，只剩配乐也算：预览里不是片子中间断了，是还没有东西可看。 */
export const isTimelineBlank = (timeline: TimelineState): boolean => !timelineHasVisualClips(timeline) && !timeline.textClips?.length

/**
 * 时间轴是否已有「画面」片段（图 / 视频轨，不含配乐 / 字幕）。
 * 空态「一键拼成初稿」提示行的门控真相源：只要画面轨还空着就算「初稿未拼」，
 * 光有配乐 / 字幕不算 —— 不被音频 / 文字 clip 迷惑（那不是成片画面）。
 */
export function timelineHasVisualClips(timeline: TimelineState): boolean {
  return (timeline.tracks ?? []).some((track) => track.type !== 'audio' && track.clips.length > 0)
}

export function resolveActiveClipsAtFrame(timeline: TimelineState, frame: number): TimelineClip[] {
  const targetFrame = toFiniteNonNegativeInteger(frame, 0)
  return timeline.tracks.flatMap((track) =>
    track.clips.filter((clip) => clip.startFrame <= targetFrame && targetFrame < clip.endFrame),
  )
}

/** 这一帧上看得见的那一段画面：叠着几层时是最上面的那一段。 */
export const pictureShownAt = (timeline: Pick<TimelineState, 'tracks'>, frame: number): TimelineClip | undefined =>
  pictureStack(timeline).reverse().flatMap((track) => track.clips).find((clip) => clip.startFrame <= frame && frame < clip.endFrame)

export function resolveActiveTextClipsAtFrame(timeline: { textClips?: readonly TimelineTextClip[] }, frame: number): TimelineTextClip[] {
  const targetFrame = toFiniteNonNegativeInteger(frame, 0)
  return (timeline.textClips ?? []).filter((clip) => clip.startFrame <= targetFrame && targetFrame < clip.endFrame)
}
