import type { TimelineClip, TimelineState, TimelineTextClip, TimelineTrack, TimelineTrackType } from '../timelineTypes'
import { MAX_CLIP_GAIN_DB, MIN_CLIP_GAIN_DB } from '../clipAudio'

export type TimelineDiagnosticSeverity = 'error' | 'warning'

export type TimelineDiagnostic = {
  code: string
  severity: TimelineDiagnosticSeverity
  path: string
  message: string
  operationIndex?: number
}

export type TimelineValidationResult = {
  ok: boolean
  diagnostics: TimelineDiagnostic[]
}

const TRACK_TYPES: readonly TimelineTrackType[] = ['image', 'video', 'audio']
const MEDIA_TYPES = new Set(TRACK_TYPES)

export function diagnostic(
  code: string,
  path: string,
  message: string,
  severity: TimelineDiagnosticSeverity = 'error',
): TimelineDiagnostic {
  return { code, severity, path, message }
}

export function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

export function isNonNegativeInteger(value: unknown): value is number {
  return isInteger(value) && value >= 0
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function clipPath(trackIndex: number, clipIndex: number, field?: string): string {
  const base = `tracks[${trackIndex}].clips[${clipIndex}]`
  return field ? `${base}.${field}` : base
}

function textPath(index: number, field?: string): string {
  const base = `textClips[${index}]`
  return field ? `${base}.${field}` : base
}

function validateClip(
  clip: TimelineClip,
  track: TimelineTrack,
  trackIndex: number,
  clipIndex: number,
  seenClipIds: Set<string>,
  diagnostics: TimelineDiagnostic[],
): void {
  const path = clipPath(trackIndex, clipIndex)
  if (!clip || typeof clip !== 'object') {
    diagnostics.push(diagnostic('clip_invalid', path, 'Clip must be an object'))
    return
  }
  if (typeof clip.id !== 'string' || !clip.id.trim()) diagnostics.push(diagnostic('clip_id_required', `${path}.id`, 'Clip id must be a non-empty string'))
  else if (seenClipIds.has(clip.id)) diagnostics.push(diagnostic('clip_id_duplicate', `${path}.id`, `Duplicate clip id: ${clip.id}`))
  else seenClipIds.add(clip.id)

  if (!MEDIA_TYPES.has(clip.type)) diagnostics.push(diagnostic('clip_type_invalid', `${path}.type`, `Unsupported clip type: ${String(clip.type)}`))
  if (clip.type !== track.type) diagnostics.push(diagnostic('clip_track_type_mismatch', `${path}.type`, 'Clip type must match its track type'))
  if (typeof clip.sourceNodeId !== 'string' || !clip.sourceNodeId.trim()) diagnostics.push(diagnostic('source_node_required', `${path}.sourceNodeId`, 'sourceNodeId must be a non-empty string'))
  if (!isNonNegativeInteger(clip.startFrame)) diagnostics.push(diagnostic('start_frame_invalid', `${path}.startFrame`, 'startFrame must be a non-negative integer'))
  if (!isInteger(clip.endFrame) || clip.endFrame <= clip.startFrame) diagnostics.push(diagnostic('end_frame_invalid', `${path}.endFrame`, 'endFrame must be an integer greater than startFrame'))
  if (!isInteger(clip.frameCount) || clip.frameCount < 1) diagnostics.push(diagnostic('frame_count_invalid', `${path}.frameCount`, 'frameCount must be a positive integer'))
  if (!isNonNegativeInteger(clip.offsetStartFrame)) diagnostics.push(diagnostic('source_start_invalid', `${path}.offsetStartFrame`, 'offsetStartFrame must be a non-negative integer'))
  if (!isNonNegativeInteger(clip.offsetEndFrame)) diagnostics.push(diagnostic('source_end_invalid', `${path}.offsetEndFrame`, 'offsetEndFrame must be a non-negative integer'))

  if (clip.type === 'video' || clip.type === 'audio') {
    if (isInteger(clip.frameCount) && isNonNegativeInteger(clip.offsetStartFrame) && isNonNegativeInteger(clip.offsetEndFrame)
      && clip.offsetStartFrame + clip.offsetEndFrame >= clip.frameCount) {
      diagnostics.push(diagnostic('source_window_empty', `${path}.offsetStartFrame`, 'Video/audio source window must contain at least one frame'))
    }
  }

  if (clip.audio !== undefined) {
    if (clip.type === 'image') diagnostics.push(diagnostic('clip_audio_unsupported', `${path}.audio`, 'Image clips cannot carry audio settings'))
    if (!clip.audio || typeof clip.audio !== 'object' || Array.isArray(clip.audio)) {
      diagnostics.push(diagnostic('clip_audio_invalid', `${path}.audio`, 'audio must be an object when present'))
    } else {
      const { gainDb, muted, fadeInFrames, fadeOutFrames } = clip.audio
      if (gainDb !== undefined && (!Number.isFinite(gainDb) || gainDb < MIN_CLIP_GAIN_DB || gainDb > MAX_CLIP_GAIN_DB)) {
        diagnostics.push(diagnostic('clip_audio_gain_invalid', `${path}.audio.gainDb`, `gainDb must be between ${MIN_CLIP_GAIN_DB} and ${MAX_CLIP_GAIN_DB}`))
      }
      if (muted !== undefined && typeof muted !== 'boolean') diagnostics.push(diagnostic('clip_audio_mute_invalid', `${path}.audio.muted`, 'muted must be boolean when present'))
      if (fadeInFrames !== undefined && !isNonNegativeInteger(fadeInFrames)) diagnostics.push(diagnostic('clip_audio_fade_invalid', `${path}.audio.fadeInFrames`, 'fadeInFrames must be a non-negative integer'))
      if (fadeOutFrames !== undefined && !isNonNegativeInteger(fadeOutFrames)) diagnostics.push(diagnostic('clip_audio_fade_invalid', `${path}.audio.fadeOutFrames`, 'fadeOutFrames must be a non-negative integer'))
      if (isNonNegativeInteger(fadeInFrames ?? 0) && isNonNegativeInteger(fadeOutFrames ?? 0)
        && (fadeInFrames ?? 0) + (fadeOutFrames ?? 0) > clip.endFrame - clip.startFrame) {
        diagnostics.push(diagnostic('clip_audio_fade_overlap', `${path}.audio`, 'Audio fades cannot exceed the visible clip duration'))
      }
    }
  }
}

function validateTextClip(clip: TimelineTextClip, index: number, seenClipIds: Set<string>, diagnostics: TimelineDiagnostic[]): void {
  if (!clip || typeof clip !== 'object') {
    diagnostics.push(diagnostic('text_clip_invalid', textPath(index), 'Text clip must be an object'))
    return
  }
  if (typeof clip.id !== 'string' || !clip.id.trim()) diagnostics.push(diagnostic('text_id_required', `${textPath(index)}.id`, 'Text clip id must be a non-empty string'))
  else if (seenClipIds.has(clip.id)) diagnostics.push(diagnostic('clip_id_duplicate', `${textPath(index)}.id`, `Duplicate clip id: ${clip.id}`))
  else seenClipIds.add(clip.id)
  if (!isNonNegativeInteger(clip.startFrame)) diagnostics.push(diagnostic('text_start_invalid', `${textPath(index)}.startFrame`, 'Text startFrame must be a non-negative integer'))
  if (!isInteger(clip.endFrame) || clip.endFrame <= clip.startFrame) diagnostics.push(diagnostic('text_end_invalid', `${textPath(index)}.endFrame`, 'Text endFrame must be an integer greater than startFrame'))
}

/** Validate all invariants that P0 operations rely on. */
export function validateTimeline(timeline: TimelineState): TimelineValidationResult {
  const diagnostics: TimelineDiagnostic[] = []
  if (!timeline || typeof timeline !== 'object') return { ok: false, diagnostics: [diagnostic('timeline_required', '$', 'Timeline is required')] }
  if (timeline.version !== 1) diagnostics.push(diagnostic('timeline_version_invalid', 'version', 'Only timeline version 1 is supported'))
  if (!isFinitePositive(timeline.fps)) diagnostics.push(diagnostic('fps_invalid', 'fps', 'fps must be a finite positive number'))
  if (!isNonNegativeInteger(timeline.playheadFrame)) diagnostics.push(diagnostic('playhead_invalid', 'playheadFrame', 'playheadFrame must be a non-negative integer'))
  if (!Array.isArray(timeline.tracks)) diagnostics.push(diagnostic('tracks_required', 'tracks', 'tracks must be an array'))
  if (!Array.isArray(timeline.textClips)) diagnostics.push(diagnostic('text_clips_required', 'textClips', 'textClips must be an array'))

  const seenTrackIds = new Set<string>()
  const seenClipIds = new Set<string>()
  if (Array.isArray(timeline.tracks)) {
    timeline.tracks.forEach((track, trackIndex) => {
      const path = `tracks[${trackIndex}]`
      if (!track || typeof track !== 'object') {
        diagnostics.push(diagnostic('track_invalid', path, 'Track must be an object'))
        return
      }
      if (typeof track.id !== 'string' || !track.id.trim()) diagnostics.push(diagnostic('track_id_required', `${path}.id`, 'Track id must be a non-empty string'))
      else if (seenTrackIds.has(track.id)) diagnostics.push(diagnostic('track_id_duplicate', `${path}.id`, `Duplicate track id: ${track.id}`))
      else seenTrackIds.add(track.id)
      if (!TRACK_TYPES.includes(track.type)) diagnostics.push(diagnostic('track_type_invalid', `${path}.type`, `Unsupported track type: ${String(track.type)}`))
      if (!Array.isArray(track.clips)) diagnostics.push(diagnostic('clips_required', `${path}.clips`, 'clips must be an array'))
      if (!Array.isArray(track.clips)) return
      track.clips.forEach((clip, clipIndex) => validateClip(clip, track, trackIndex, clipIndex, seenClipIds, diagnostics))
      for (let i = 1; i < track.clips.length; i += 1) {
        const previous = track.clips[i - 1]
        const current = track.clips[i]
        if (isInteger(previous.endFrame) && isInteger(current.startFrame) && previous.endFrame > current.startFrame) {
          diagnostics.push(diagnostic('clips_overlap', clipPath(trackIndex, i), 'Clips on a track must not overlap'))
        }
      }
    })
  }

  if (Array.isArray(timeline.textClips)) timeline.textClips.forEach((clip, index) => validateTextClip(clip, index, seenClipIds, diagnostics))

  if (timeline.transitions !== undefined) {
    if (!Array.isArray(timeline.transitions)) diagnostics.push(diagnostic('transitions_required', 'transitions', 'transitions must be an array when present'))
    else {
      const knownIds = seenClipIds
      timeline.transitions.forEach((transition, index) => {
        const path = `transitions[${index}]`
        if (!transition || typeof transition !== 'object') {
          diagnostics.push(diagnostic('transition_invalid', path, 'Transition must be an object'))
          return
        }
        if (!knownIds.has(transition.fromClipId) || !knownIds.has(transition.toClipId)) diagnostics.push(diagnostic('transition_clip_missing', path, 'Transition endpoints must reference existing clips'))
        if (transition.fromClipId === transition.toClipId) diagnostics.push(diagnostic('transition_self_reference', path, 'Transition endpoints must be different'))
        if (transition.durationFrames !== undefined && (!isInteger(transition.durationFrames) || transition.durationFrames < 1)) diagnostics.push(diagnostic('transition_duration_invalid', `${path}.durationFrames`, 'Transition duration must be a positive integer'))
      })
    }
  }

  return { ok: diagnostics.every((entry) => entry.severity !== 'error'), diagnostics }
}
