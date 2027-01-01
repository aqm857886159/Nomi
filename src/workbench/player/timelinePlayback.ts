import { clipHoldFrames } from '../timeline/kernel/timelineGeometry'
import type { TimelineClip } from '../timeline/timelineTypes'

/** 此帧起不再让视频走时；需要停帧的镜头还会继续占着画面。 */
export function movingEndFrame(clip: TimelineClip): number {
  return clip.endFrame - clipHoldFrames(clip)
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
    && !clipHoldFrames(previous)
    && (previous.offsetStartFrame ?? 0) + (previous.endFrame - previous.startFrame) === (current.offsetStartFrame ?? 0)
}

export function resolveVideoClipMediaTimeSeconds(params: {
  clip: TimelineClip
  playheadFrame: number
  fps: number
}): number {
  const fps = Math.max(1, params.fps)
  const relativeFrame = Math.max(0, params.playheadFrame - params.clip.startFrame)
  const holdFrames = clipHoldFrames(params.clip)
  if (!holdFrames) return ((params.clip.offsetStartFrame ?? 0) + relativeFrame) / fps
  const lastMoving = params.clip.endFrame - params.clip.startFrame - holdFrames - 1
  const seconds = ((params.clip.offsetStartFrame ?? 0) + Math.min(relativeFrame, lastMoving)) / fps
  // Chromium 向下截到整微秒。停格向上取整，避免精确落在帧界的取样退到上一格。
  return Math.ceil(seconds * 1e6) / 1e6
}

/**
 * Inverse of `resolveVideoClipMediaTimeSeconds`: derives the timeline playhead frame
 * from the active <video>'s media clock (`video.currentTime`), clamped cleanly to
 * the moving portion of the slot. The wall clock owns any held tail.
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
  return Math.max(params.clip.startFrame, Math.min(movingEndFrame(params.clip), rawFrame))
}

/**
 * Stable clip playback identity key. Changes only when the clip itself, resolved media URL,
 * timeline start position, source trim offset or held tail changes — never on unrelated clip edits
 * such as framing drags.
 */
export function buildClipPlaybackSyncKey(
  clip: TimelineClip | null | undefined,
  mediaUrl: string,
): string {
  if (!clip || !mediaUrl) return ''
  return `${clip.id}|${mediaUrl}|${clip.startFrame}|${clip.offsetStartFrame}|${clipHoldFrames(clip)}`
}
