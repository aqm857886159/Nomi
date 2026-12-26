import type { TimelineClip, TimelineTrack, TimelineTransition } from './timelineTypes'

/** 预览和导出都做得出来的转场。 */
const RENDERED_TYPES = new Set<TimelineTransition['type']>(['cut', 'dissolve', 'fade'])

export type TimelineTransitionFeedbackReason =
  | 'missing_endpoint'
  | 'non_visual'
  | 'different_track'
  | 'wrong_order'
  | 'not_adjacent'
  | 'not_contiguous'
  | 'invalid_duration'
  | 'duplicate_connection'
  | 'unsupported_type'

export type TimelineTransitionFeedback = {
  transition: TimelineTransition
  placementTrackId: string | null
  boundaryFrame: number
  connected: boolean
  from: TimelineClip | null
  to: TimelineClip | null
  durationFrames: number | null
  /** 为什么不起作用；空的就是预览、导出里都会有。 */
  reason: TimelineTransitionFeedbackReason | null
}

type LocatedClip = {
  track: TimelineTrack
  clip: TimelineClip
  index: number
}

function locateClips(tracks: readonly TimelineTrack[]): Map<string, LocatedClip> {
  const located = new Map<string, LocatedClip>()
  for (const track of tracks) {
    track.clips.forEach((clip, index) => located.set(clip.id, { track, clip, index }))
  }
  return located
}

function resolveConnectionReason(
  from: LocatedClip | undefined,
  to: LocatedClip | undefined,
): TimelineTransitionFeedbackReason | null {
  if (!from || !to) return 'missing_endpoint'
  if (from.clip.type === 'audio' || to.clip.type === 'audio') return 'non_visual'
  if (from.track.id !== to.track.id) return 'different_track'
  if (from.index >= to.index) return 'wrong_order'
  if (to.index !== from.index + 1) return 'not_adjacent'
  if (from.clip.endFrame !== to.clip.startFrame) return 'not_contiguous'
  return null
}

/** 没写时长的转场：15 帧，短段最多占一半。 */
const defaultTransitionFrames = (from: TimelineClip, to: TimelineClip): number =>
  Math.min(15, Math.floor(Math.min(from.endFrame - from.startFrame, to.endFrame - to.startFrame) / 2))

function resolvedTransitionDuration(
  transition: TimelineTransition,
  from: LocatedClip | undefined,
  to: LocatedClip | undefined,
): number | null {
  if (transition.type === 'cut') return 0
  if (transition.durationFrames !== undefined) return transition.durationFrames
  return from && to ? defaultTransitionFrames(from.clip, to.clip) : null
}

export function resolveTimelineTransitionFeedback(
  tracks: readonly TimelineTrack[],
  transitions: readonly TimelineTransition[] = [],
): TimelineTransitionFeedback[] {
  // 播放和导出每一帧都来问，没有转场就别把整条片子过一遍。
  if (transitions.length === 0) return []
  const located = locateClips(tracks)
  const outgoing = new Set<string>()
  const incoming = new Set<string>()

  return transitions.map((transition) => {
    const from = located.get(transition.fromClipId)
    const to = located.get(transition.toClipId)
    const placementTrackId = from?.track.id ?? to?.track.id ?? null
    const boundaryFrame = from?.clip.endFrame ?? to?.clip.startFrame ?? 0
    const connectionReason = resolveConnectionReason(from, to)
    const connected = connectionReason === null
    const durationFrames = resolvedTransitionDuration(transition, from, to)
    let reason = connectionReason

    if (reason === null && !RENDERED_TYPES.has(transition.type)) {
      reason = 'unsupported_type'
    }

    if (reason === null && transition.type !== 'cut') {
      const shortestClip = Math.min(
        (from?.clip.endFrame ?? 0) - (from?.clip.startFrame ?? 0),
        (to?.clip.endFrame ?? 0) - (to?.clip.startFrame ?? 0),
      )
      if (
        !Number.isInteger(durationFrames) ||
        durationFrames === null ||
        durationFrames < 1 ||
        durationFrames >= shortestClip
      ) {
        reason = 'invalid_duration'
      } else if (outgoing.has(transition.fromClipId) || incoming.has(transition.toClipId)) {
        reason = 'duplicate_connection'
      }
    }

    if (reason === null && transition.type !== 'cut') {
      outgoing.add(transition.fromClipId)
      incoming.add(transition.toClipId)
    }

    return {
      transition,
      placementTrackId,
      boundaryFrame,
      connected,
      from: from?.clip ?? null,
      to: to?.clip ?? null,
      durationFrames,
      reason,
    }
  })
}

/** 这条轨上哪些接缝放得下这样一个转场。接缝上的「+」和右键「套用到所有接缝」读同一份。 */
export function resolveOpenSeams(track: TimelineTrack, template: Pick<TimelineTransition, 'type' | 'durationFrames'>): TimelineTransitionFeedback[] {
  const seams = track.clips.slice(1).map((to, index) => ({ ...template, fromClipId: track.clips[index].id, toClipId: to.id }))
  return resolveTimelineTransitionFeedback([track], seams).filter(({ reason }) => reason === null)
}

export function groupTimelineTransitionFeedbackByTrack(
  tracks: readonly TimelineTrack[],
  transitions: readonly TimelineTransition[] = [],
): ReadonlyMap<string, readonly TimelineTransitionFeedback[]> {
  const grouped = new Map<string, TimelineTransitionFeedback[]>()
  for (const feedback of resolveTimelineTransitionFeedback(tracks, transitions)) {
    if (!feedback.placementTrackId) continue
    const current = grouped.get(feedback.placementTrackId)
    if (current) current.push(feedback)
    else grouped.set(feedback.placementTrackId, [feedback])
  }
  return grouped
}
