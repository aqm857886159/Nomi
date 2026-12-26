import { savedTrackType, type TimelineClip, type TimelineState, type TimelineTransition } from './timelineTypes'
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
    reason === null && (transition.type === 'dissolve' || transition.type === 'fade') && from && to && durationFrames ? [{ transition, from, to, durationFrames }] : []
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
  return transitionsAt(collectRenderableTransitionEdges(timeline), frame)
}

function transitionsAt(edges: ReturnType<typeof collectRenderableTransitionEdges>, frame: number): ResolvedTimelineTransition[] {
  if (!Number.isFinite(frame)) return []
  return edges.flatMap(({ transition, from, to, durationFrames }) => {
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

export type VisualLayer = { clip: TimelineClip; transition: ResolvedTimelineTransition | null }

// 和成片的 visual units 同序。连有转场的几段算一组，整组都以第一段为准，不能到入片时跳层。
export function createTimelineLayerReader(timeline: TimelineState, edges = collectRenderableTransitionEdges(timeline)) {
  const next = new Map(edges.map(({ from, to }) => [from.id, to]))
  const incoming = new Set(edges.map(({ to }) => to.id))
  const units = timeline.tracks.flatMap(track => {
    if (track.type === 'audio') return []
    const main = savedTrackType(track) === 'video'
    return track.clips.filter(clip => !incoming.has(clip.id)).map(first => {
      const clips = [first]
      for (let to = next.get(first.id); to; to = next.get(to.id)) clips.push(to)
      const id = clips.length > 1 ? `transition_${first.id}` : first.id
      return { main, id, start: first.startFrame, end: clips.at(-1)!.endFrame, clips }
    }).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
  })
  return (frame: number) => {
    const transitions = transitionsAt(edges, frame)
    const backdrops: VisualLayer[] = []
    let foreground: VisualLayer | undefined
    for (const unit of units) {
      if (unit.start > frame || unit.end <= frame) continue
      const clip = unit.clips.find(item => item.startFrame <= frame && frame < item.endFrame)
      if (!clip) continue
      const layer = { clip, transition: transitions.find(item => item.toClip.id === clip.id) ?? null }
      if (unit.main) foreground = layer
      else backdrops.push(layer)
    }
    return { backdrops, foreground }
  }
}
