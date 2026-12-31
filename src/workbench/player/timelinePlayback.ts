import { clipPlayback } from '../timeline/clipPlayback'
import type { TimelineClip } from '../timeline/timelineTypes'

/** 此帧起不再让视频走时；需要停帧的镜头还会继续占着画面。 */
export function movingEndFrame(clip: TimelineClip): number {
  return clip.endFrame - clipPlayback(clip).holdFrames
}

// 编辑片段可以不同，解码仍可沿同一条源时间线向前走。
export function isContinuousClipSplit(
  previous: TimelineClip,
  current: TimelineClip,
  previousUrl: string,
  currentUrl: string,
): boolean {
  if (previous.endFrame !== current.startFrame || previousUrl !== currentUrl) return false
  const { playbackRate, holdFrames } = clipPlayback(previous)
  return !holdFrames && playbackRate === clipPlayback(current).playbackRate
    && (previous.offsetStartFrame ?? 0) + Math.round((previous.endFrame - previous.startFrame) * playbackRate) === (current.offsetStartFrame ?? 0)
}

export function resolveVideoClipMediaTimeSeconds(params: {
  clip: TimelineClip
  playheadFrame: number
  fps: number
}): number {
  const fps = Math.max(1, params.fps)
  const relativeFrame = Math.max(0, params.playheadFrame - params.clip.startFrame)
  const { playbackRate, holdFrames, sourceFrames } = clipPlayback(params.clip)
  const sourceFrame = holdFrames ? Math.min(relativeFrame, sourceFrames - 1) : relativeFrame * playbackRate
  const seconds = ((params.clip.offsetStartFrame ?? 0) + sourceFrame) / fps
  // Chromium 向下截到整微秒。补满时向上取整，避免精确落在帧界的取样退到上一格（如 107/30 秒）。
  return holdFrames || playbackRate !== 1 ? Math.ceil(seconds * 1e6) / 1e6 : seconds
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
  const { playbackRate, holdFrames } = clipPlayback(params.clip)
  const relativeFrames = Math.round((params.mediaTimeSeconds * fps - (params.clip.offsetStartFrame ?? 0)) / playbackRate)
  const rawFrame = params.clip.startFrame + relativeFrames
  return Math.max(params.clip.startFrame, Math.min(params.clip.endFrame - holdFrames, rawFrame))
}

/**
 * Stable clip playback identity key. Changes only when the clip itself, resolved media URL,
 * timeline start position, source trim offset or retiming changes — never on unrelated clip edits
 * such as framing drags.
 */
export function buildClipPlaybackSyncKey(
  clip: TimelineClip | null | undefined,
  mediaUrl: string,
): string {
  if (!clip || !mediaUrl) return ''
  const { playbackRate, holdFrames } = clipPlayback(clip)
  return `${clip.id}|${mediaUrl}|${clip.startFrame}|${clip.offsetStartFrame}|${playbackRate}|${holdFrames}`
}
