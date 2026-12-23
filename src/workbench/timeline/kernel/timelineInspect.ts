import { MAX_CLIP_GAIN_DB, MIN_CLIP_GAIN_DB } from '../clipAudio'
import { trackAccepts, type TimelineClip, type TimelineState, type TimelineTextClip, type TimelineTrack } from '../timelineTypes'

export type TimelineDiagnostic = {
  code: string
  severity: 'error' | 'warning'
  path: string
  message: string
  operationIndex?: number
}
/** 这次操作顺带挪动的片段（不是它点名要改的那段）。 */
export type ShiftedClip = { clipId: string; label: string; trackId: string; fromFrame: number; toFrame: number }
export type Notes = { diagnostics: TimelineDiagnostic[]; shiftedClips: ShiftedClip[] }
export const warn = (notes: Notes, code: string, message: string) => { notes.diagnostics.push({ code, severity: 'warning', path: 'operation', message }) }
export type TimelineValidationResult = { ok: boolean; diagnostics: TimelineDiagnostic[] }

/** key 说的是「谁出了什么问题」，与它排在第几位无关：改动前后都有的同一个问题不算这次改动造成的。 */
type Finding = { diagnostic: TimelineDiagnostic; key: string }
export type TimelineFindings = { findings: Finding[]; readable: boolean }
type Report = (code: string, path: string, message: string, subject?: string) => void

/** 新编号只从这里发：想要的那个没人用就给它，用了就接着往后数。taken 要连文件里有、这一版看不到的编号一起算上。 */
export function freeId(taken: ReadonlySet<string>, base: string, joint = '-'): string {
  if (!taken.has(base)) return base
  let copy = 2
  while (taken.has(`${base}${joint}${copy}`)) copy += 1
  return `${base}${joint}${copy}`
}

export const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
export const isFrame = (value: unknown): value is number => isInteger(value) && value >= 0
const isObject = (value: unknown): value is object => Boolean(value) && typeof value === 'object'

function inspectId(id: unknown, seen: Set<string>, path: string, requiredCode: string, name: string, report: Report): void {
  if (typeof id !== 'string' || !id.trim()) report(requiredCode, `${path}.id`, `${name} id must be a non-empty string`)
  else if (seen.has(id)) report('clip_id_duplicate', `${path}.id`, `Duplicate clip id: ${id}`)
  else seen.add(id)
}

function inspectClipAudio(clip: TimelineClip, path: string, report: Report): void {
  if (clip.audio === undefined) return
  if (clip.type === 'image') report('clip_audio_unsupported', path, 'Image clips cannot carry audio settings')
  if (!isObject(clip.audio) || Array.isArray(clip.audio)) return report('clip_audio_invalid', path, 'audio must be an object when present')
  const { gainDb, muted, fadeInFrames = 0, fadeOutFrames = 0 } = clip.audio
  if (gainDb !== undefined && (!Number.isFinite(gainDb) || gainDb < MIN_CLIP_GAIN_DB || gainDb > MAX_CLIP_GAIN_DB)) {
    report('clip_audio_gain_invalid', `${path}.gainDb`, `gainDb must be between ${MIN_CLIP_GAIN_DB} and ${MAX_CLIP_GAIN_DB}`)
  }
  if (muted !== undefined && typeof muted !== 'boolean') report('clip_audio_mute_invalid', `${path}.muted`, 'muted must be boolean when present')
  if (!isFrame(fadeInFrames)) report('clip_audio_fade_invalid', `${path}.fadeInFrames`, 'fadeInFrames must be a non-negative integer')
  if (!isFrame(fadeOutFrames)) report('clip_audio_fade_invalid', `${path}.fadeOutFrames`, 'fadeOutFrames must be a non-negative integer')
  if (isFrame(fadeInFrames) && isFrame(fadeOutFrames) && fadeInFrames + fadeOutFrames > clip.endFrame - clip.startFrame) {
    report('clip_audio_fade_overlap', path, 'Audio fades cannot exceed the visible clip duration')
  }
}

function inspectClip(clip: TimelineClip, track: TimelineTrack, path: string, seen: Set<string>, reportAny: Report): void {
  const report: Report = (code, at, message) => reportAny(code, at, message, `${clip.id} ${at.slice(path.length)}`)
  inspectId(clip.id, seen, path, 'clip_id_required', 'Clip', report)
  if (!['image', 'video', 'audio'].includes(clip.type)) report('clip_type_invalid', `${path}.type`, `Unsupported clip type: ${String(clip.type)}`)
  if (!trackAccepts(track, clip.type)) report('clip_track_type_mismatch', `${path}.type`, `Track ${track.id} does not take ${String(clip.type)} clips`)
  if (typeof clip.sourceNodeId !== 'string' || !clip.sourceNodeId.trim()) report('source_node_required', `${path}.sourceNodeId`, 'sourceNodeId must be a non-empty string')
  if (!isFrame(clip.startFrame)) report('start_frame_invalid', `${path}.startFrame`, 'startFrame must be a non-negative integer')
  if (!isInteger(clip.endFrame) || clip.endFrame <= clip.startFrame) report('end_frame_invalid', `${path}.endFrame`, 'endFrame must be an integer greater than startFrame')
  if (!isInteger(clip.frameCount) || clip.frameCount < 1) report('frame_count_invalid', `${path}.frameCount`, 'frameCount must be a positive integer')
  if (!isFrame(clip.offsetStartFrame)) report('source_start_invalid', `${path}.offsetStartFrame`, 'offsetStartFrame must be a non-negative integer')
  if (!isFrame(clip.offsetEndFrame)) report('source_end_invalid', `${path}.offsetEndFrame`, 'offsetEndFrame must be a non-negative integer')
  if (clip.type !== 'image' && isInteger(clip.frameCount) && isFrame(clip.offsetStartFrame) && isFrame(clip.offsetEndFrame)
    && clip.offsetStartFrame + clip.offsetEndFrame >= clip.frameCount) {
    report('source_window_empty', `${path}.offsetStartFrame`, 'Video/audio source window must contain at least one frame')
  }
  inspectClipAudio(clip, `${path}.audio`, report)
}

/** 每一对重叠都单独报：只报相邻两段的话，删掉中间那段会让一对旧的重叠看起来像新出的。 */
function inspectOverlaps(track: TimelineTrack, trackPath: string, report: Report): void {
  const ordered = track.clips.map((clip, index) => ({ clip, index }))
    .filter(({ clip }) => isObject(clip) && isInteger(clip.startFrame) && isInteger(clip.endFrame))
    .sort((left, right) => left.clip.startFrame - right.clip.startFrame)
  ordered.forEach(({ clip }, position) => {
    for (const next of ordered.slice(position + 1)) {
      if (next.clip.startFrame >= clip.endFrame) break
      report('clips_overlap', `${trackPath}.clips[${next.index}]`, 'Clips on a track must not overlap', [clip.id, next.clip.id].sort().join(' '))
    }
  })
}

function inspectTextClip(clip: TimelineTextClip, path: string, seen: Set<string>, reportAny: Report): void {
  const report: Report = (code, at, message) => reportAny(code, at, message, `${clip.id} ${at.slice(path.length)}`)
  inspectId(clip.id, seen, path, 'text_id_required', 'Text clip', report)
  if (!isFrame(clip.startFrame)) report('text_start_invalid', `${path}.startFrame`, 'Text startFrame must be a non-negative integer')
  if (!isInteger(clip.endFrame) || clip.endFrame <= clip.startFrame) report('text_end_invalid', `${path}.endFrame`, 'Text endFrame must be an integer greater than startFrame')
}

/** 查出全部不合规矩的地方。readable=false：连轨道、片段列表都读不出来，这种时间轴什么都不能改。 */
export function inspectTimeline(timeline: TimelineState): TimelineFindings {
  const findings: Finding[] = []
  let readable = true
  const report: Report = (code, path, message, subject = path) => {
    findings.push({ diagnostic: { code, severity: 'error', path, message }, key: `${code}|${subject}` })
  }
  const unreadable: Report = (...entry) => { readable = false; report(...entry) }
  if (!isObject(timeline)) {
    unreadable('timeline_required', '$', 'Timeline is required')
    return { findings, readable }
  }
  if (timeline.version !== 1) report('timeline_version_invalid', 'version', 'Only timeline version 1 is supported')
  if (typeof timeline.fps !== 'number' || !Number.isFinite(timeline.fps) || timeline.fps <= 0) report('fps_invalid', 'fps', 'fps must be a finite positive number')
  if (!isFrame(timeline.playheadFrame)) report('playhead_invalid', 'playheadFrame', 'playheadFrame must be a non-negative integer')

  const trackIds = new Set<string>()
  const clipIds = new Set<string>()
  if (!Array.isArray(timeline.tracks)) unreadable('tracks_required', 'tracks', 'tracks must be an array')
  else timeline.tracks.forEach((track, trackIndex) => {
    const path = `tracks[${trackIndex}]`
    if (!isObject(track)) return unreadable('track_invalid', path, 'Track must be an object')
    if (typeof track.id !== 'string' || !track.id.trim()) report('track_id_required', `${path}.id`, 'Track id must be a non-empty string')
    else if (trackIds.has(track.id)) report('track_id_duplicate', `${path}.id`, `Duplicate track id: ${track.id}`)
    else trackIds.add(track.id)
    if (track.type !== 'visual' && track.type !== 'audio') report('track_type_invalid', `${path}.type`, `Unsupported track type: ${String(track.type)}`)
    if (!Array.isArray(track.clips)) return unreadable('clips_required', `${path}.clips`, 'clips must be an array')
    track.clips.forEach((clip, clipIndex) => {
      const at = `${path}.clips[${clipIndex}]`
      if (isObject(clip)) inspectClip(clip, track, at, clipIds, report)
      else unreadable('clip_invalid', at, 'Clip must be an object')
    })
    inspectOverlaps(track, path, report)
  })

  if (!Array.isArray(timeline.textClips)) unreadable('text_clips_required', 'textClips', 'textClips must be an array')
  else timeline.textClips.forEach((clip, index) => {
    if (isObject(clip)) inspectTextClip(clip, `textClips[${index}]`, clipIds, report)
    else unreadable('text_clip_invalid', `textClips[${index}]`, 'Text clip must be an object')
  })

  if (timeline.transitions !== undefined && !Array.isArray(timeline.transitions)) unreadable('transitions_required', 'transitions', 'transitions must be an array when present')
  else timeline.transitions?.forEach((transition, index) => {
    const path = `transitions[${index}]`
    if (!isObject(transition)) return unreadable('transition_invalid', path, 'Transition must be an object')
    const pair = `${transition.fromClipId}>${transition.toClipId}`
    if (!clipIds.has(transition.fromClipId) || !clipIds.has(transition.toClipId)) report('transition_clip_missing', path, 'Transition endpoints must reference existing clips', pair)
    if (transition.fromClipId === transition.toClipId) report('transition_self_reference', path, 'Transition endpoints must be different', pair)
    if (transition.durationFrames !== undefined && (!isInteger(transition.durationFrames) || transition.durationFrames < 1)) report('transition_duration_invalid', `${path}.durationFrames`, 'Transition duration must be a positive integer', pair)
  })
  return { findings, readable }
}

export function validateTimeline(timeline: TimelineState): TimelineValidationResult {
  const { findings } = inspectTimeline(timeline)
  return { ok: findings.length === 0, diagnostics: findings.map((finding) => finding.diagnostic) }
}
