import type { TimelineClip, TimelineState, TimelineTextClip, TimelineTrack } from './timelineTypes'

export function toFiniteNonNegativeInteger(value: unknown, fallback: number): number {
  const next = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(next)) return fallback
  return Math.max(0, Math.floor(next))
}

export const DEFAULT_TIMELINE_PROFILE = {
  aspect: '16:9', aspectAuthority: 'default', resolution: '1080p', quality: 'standard',
} as const

export function computeTimelineDuration(timeline: Pick<TimelineState, 'tracks' | 'textClips'>): number {
  // 防御缺字段：textClips 是后加的字段，旧时间轴 / 直接构造的对象可能没有；tracks 同理保险。
  // 无文本片段 = 不撑时长（textMax 0），不应 undefined.reduce 崩掉整条导出/时长计算。
  const trackMax = (timeline.tracks ?? []).reduce((maxFrame, track) => {
    const clipMax = (track.clips ?? []).reduce((current, clip) => Math.max(current, clip.endFrame), 0)
    return Math.max(maxFrame, clipMax)
  }, 0)
  // 末尾的标题卡/字幕也应撑出时长（如片尾标题）。
  const textMax = (timeline.textClips ?? []).reduce((maxFrame, clip) => Math.max(maxFrame, clip.endFrame), 0)
  return Math.max(trackMax, textMax)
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

export function resolveActiveTextClipsAtFrame(timeline: TimelineState, frame: number): TimelineTextClip[] {
  const targetFrame = toFiniteNonNegativeInteger(frame, 0)
  return (timeline.textClips ?? []).filter((clip) => clip.startFrame <= targetFrame && targetFrame < clip.endFrame)
}

export function findAppendFrame(track: TimelineTrack): number {
  return track.clips.reduce((maxFrame, clip) => Math.max(maxFrame, clip.endFrame), 0)
}
