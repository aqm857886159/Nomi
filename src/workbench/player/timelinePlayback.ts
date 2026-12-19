import type { TimelineClip } from '../timeline/timelineTypes'

export function findClipByType(activeClips: TimelineClip[], type: TimelineClip['type']): TimelineClip | null {
  return activeClips.find((clip) => clip.type === type) || null
}

// 编辑片段可以不同，解码仍可沿同一条源时间线向前走。
export function isContinuousClipSplit(
  previous: TimelineClip,
  current: TimelineClip,
  previousUrl: string,
  currentUrl: string,
): boolean {
  return previous.endFrame === current.startFrame
    && previousUrl === currentUrl
    && (previous.offsetStartFrame ?? 0) + (previous.endFrame - previous.startFrame) === (current.offsetStartFrame ?? 0)
}

export function resolveVideoClipMediaTimeSeconds(params: {
  clip: TimelineClip
  playheadFrame: number
  fps: number
}): number {
  const fps = Math.max(1, params.fps)
  const relativeFrame = Math.max(0, params.playheadFrame - params.clip.startFrame)
  return ((params.clip.offsetStartFrame ?? 0) + relativeFrame) / fps
}

/**
 * Inverse of `resolveVideoClipMediaTimeSeconds`: derives the timeline playhead frame
 * from the active <video>'s media clock (`video.currentTime`), clamped cleanly to
 * `[clip.startFrame, clip.endFrame]` so hitting `clip.endFrame` hands off to the next
 * clip, gap, or sequence end without looping or overshooting.
 */
export function resolveTimelineFrameFromMediaTime(params: {
  clip: TimelineClip
  mediaTimeSeconds: number
  fps: number
}): number {
  const fps = Math.max(1, params.fps)
  if (!Number.isFinite(params.mediaTimeSeconds)) return params.clip.startFrame
  const relativeFrames = Math.round(params.mediaTimeSeconds * fps) - (params.clip.offsetStartFrame ?? 0)
  const rawFrame = params.clip.startFrame + relativeFrames
  return Math.max(params.clip.startFrame, Math.min(params.clip.endFrame, rawFrame))
}

/**
 * Stable clip playback identity key. Changes only when the clip itself, resolved media URL,
 * timeline start position, or source trim offset changes — never on unrelated clip edits
 * such as framing drags.
 */
export function buildClipPlaybackSyncKey(
  clip: TimelineClip | null | undefined,
  mediaUrl: string,
): string {
  if (!clip || !mediaUrl) return ''
  return `${clip.id}|${mediaUrl}|${clip.startFrame}|${clip.offsetStartFrame}`
}
