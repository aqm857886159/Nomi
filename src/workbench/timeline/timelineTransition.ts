import type { TimelineClip, TimelineState, TimelineTransition } from './timelineTypes'
import { resolveTimelineTransitionFeedback } from './timelineVisualFeedback'

export type ResolvedTimelineTransition = {
  transition: TimelineTransition
  fromClip: TimelineClip
  toClip: TimelineClip
  startFrame: number
  endFrame: number
  progress: number
  outgoingOpacity: number
  incomingOpacity: number
  backdrop: 'paper' | 'black'
}

/** 真的会出画面的转场。成不成立只在 `resolveTimelineTransitionFeedback` 判，时间轴、预览、导出说的是同一件事；硬切没有过程，不算。 */
export function collectRenderableTransitionEdges({ tracks, transitions }: TimelineState) {
  return resolveTimelineTransitionFeedback(tracks, transitions).flatMap(({ transition, from, to, durationFrames, reason }) => (
    reason === null && from && to && durationFrames ? [{ transition, from, to, durationFrames }] : []
  ))
}

export function resolveOpacities(
  type: TimelineTransition['type'],
  progress: number,
): Pick<ResolvedTimelineTransition, 'outgoingOpacity' | 'incomingOpacity' | 'backdrop'> {
  if (type === 'fade') {
    return progress < 0.5
      ? { outgoingOpacity: 1 - progress * 2, incomingOpacity: 0, backdrop: 'black' }
      : { outgoingOpacity: 0, incomingOpacity: progress * 2 - 1, backdrop: 'black' }
  }
  return { outgoingOpacity: 1, incomingOpacity: progress, backdrop: 'paper' }
}

/**
 * Resolves only transition effects that the production FFmpeg backend renders.
 * Unsupported or ambiguous metadata deliberately falls through to a hard cut.
 */
export function resolveTimelineTransitionsAtFrame(
  timeline: TimelineState,
  frame: number,
): ResolvedTimelineTransition[] {
  if (!Number.isFinite(frame)) return []

  return collectRenderableTransitionEdges(timeline).flatMap(({ transition, from, to, durationFrames }) => {
    const startFrame = to.startFrame
    const endFrame = startFrame + durationFrames
    if (frame < startFrame || frame >= endFrame) return []

    const progress = Math.max(0, Math.min(1, (frame - startFrame) / durationFrames))
    return [
      {
        transition: { ...transition, durationFrames },
        fromClip: from,
        toClip: to,
        startFrame,
        endFrame,
        progress,
        ...resolveOpacities(transition.type, progress),
      },
    ]
  })
}

export function findTimelineTransitionForClipType(
  transitions: ResolvedTimelineTransition[],
  type: 'image' | 'video',
): ResolvedTimelineTransition | null {
  return transitions.find((transition) => transition.toClip.type === type) ?? null
}
