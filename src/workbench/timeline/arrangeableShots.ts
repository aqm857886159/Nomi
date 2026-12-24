import { partitionUnitsByTimelinePresence } from '../adoption/adoptStoryboardBatch'
import { planActiveStoryboardTimeline } from '../generationCanvas/agent/storyboardTimelinePlan'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { TimelineState } from './timelineTypes'

export type ArrangeableShots = {
  /** 按一下「按顺序排好」真会排进去几个：已经出片、还不在时间轴上的。 */
  count: number
  /** 一个都排不了的原因（文案键）。 */
  blocked?: 'timelineEditor.storyboardScopeRequired' | 'timelineEditor.noShots' | 'timelineEditor.toolbar.allArranged'
}

/** 和真去排的那一下用同一套规则数，按钮上写几个就是几个。 */
export function countArrangeableShots(
  canvas: { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] },
  workbench: { activeStoryboardId: string | null; timeline: TimelineState },
): ArrangeableShots {
  const { units, scopeError } = planActiveStoryboardTimeline(canvas.nodes, canvas.edges, workbench.activeStoryboardId)
  if (scopeError) return { count: 0, blocked: 'timelineEditor.storyboardScopeRequired' }
  if (units.length === 0) return { count: 0, blocked: 'timelineEditor.noShots' }
  const placed = new Set(workbench.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceNodeId)))
  const { kept } = partitionUnitsByTimelinePresence(units, placed)
  return kept.length > 0 ? { count: kept.length } : { count: 0, blocked: 'timelineEditor.toolbar.allArranged' }
}
