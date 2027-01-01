import {
  evaluateTransitions,
  type TransitionClipLike,
  type TransitionLegalityReason,
  type TransitionTrackLike,
} from '../../../electron/shared/timeline/transitionRules'
import type { TimelineClip, TimelineTrack, TimelineTransition } from './timelineTypes'

export type TimelineTransitionFeedbackReason = TransitionLegalityReason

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

type WrappedClip = TransitionClipLike & { original: TimelineClip }

export function resolveTimelineTransitionFeedback(
  tracks: readonly TimelineTrack[],
  transitions: readonly TimelineTransition[] = [],
): TimelineTransitionFeedback[] {
  // 播放和导出每一帧都来问，没有转场就别把整条片子过一遍。
  if (transitions.length === 0) return []
  const normalizedTracks: TransitionTrackLike<WrappedClip>[] = tracks.map((track) => ({
    id: track.id,
    isVisual: track.type !== 'audio',
    clips: track.clips.map((clip) => ({
      id: clip.id,
      startFrame: clip.startFrame,
      endFrame: clip.endFrame,
      isVisual: clip.type !== 'audio',
      original: clip,
    })),
  }))

  return evaluateTransitions(normalizedTracks, transitions).map((entry) => ({
    transition: entry.transition,
    placementTrackId: entry.placementTrackId,
    boundaryFrame: entry.boundaryFrame,
    connected: entry.connected,
    from: entry.from?.original ?? null,
    to: entry.to?.original ?? null,
    durationFrames: entry.durationFrames,
    reason: entry.reason,
  }))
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
