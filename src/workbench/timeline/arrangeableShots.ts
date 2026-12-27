import { resolveStoryboardShotLabel } from '../../../electron/shared/canvas/storyboardShotLabel'
import i18n from '../../i18n'
import { partitionUnitsByTimelinePresence } from '../adoption/adoptStoryboardBatch'
import { storyboardIdToScope } from '../creation/storyboard/activeStoryboardDesign'
import { storyboardLabelSource } from '../generation/list/storyboardLabels'
import { planActiveStoryboardTimeline } from '../generationCanvas/agent/storyboardTimelinePlan'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { shotNumbers } from './missingShots'

type Canvas = { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] }

/** 工作台里决定排哪几个的那几样。 */
export const arrangeScope = (state: ReturnType<typeof useWorkbenchStore.getState>) => ({
  storyboardId: storyboardIdToScope(state.activeStoryboardId, state.storyboardDesignsByDocumentId),
  categoryId: state.activeCategoryId,
  timeline: state.timeline,
})
type ArrangeScope = ReturnType<typeof arrangeScope>

const planFor = (canvas: Canvas, { storyboardId, categoryId }: ArrangeScope) => planActiveStoryboardTimeline(canvas.nodes, canvas.edges, storyboardId, categoryId)

export type ArrangeableShots = {
  /** 按一下「按顺序排好」真会排进去几个：已经出片、还不在时间轴上的。 */
  count: number
  /** 一个都排不了的原因（文案键）。 */
  blocked?: 'timelineEditor.storyboardScopeRequired' | 'timelineEditor.noShots' | 'timelineEditor.toolbar.allArranged'
}

/** 和真去排的那一下用同一套规则数，按钮上写几个就是几个。 */
export function countArrangeableShots(canvas: Canvas, scope: ArrangeScope): ArrangeableShots {
  const { units, scopeError } = planFor(canvas, scope)
  if (scopeError) return { count: 0, blocked: 'timelineEditor.storyboardScopeRequired' }
  if (units.length === 0) return { count: 0, blocked: 'timelineEditor.noShots' }
  const placed = new Set(scope.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceNodeId)))
  const { kept } = partitionUnitsByTimelinePresence(units, placed)
  return kept.length > 0 ? { count: kept.length } : { count: 0, blocked: 'timelineEditor.toolbar.allArranged' }
}

/** 「按顺序排好」这一项：工具条「更多」和空轨右键是同一项，能排几个、为什么排不了，两处说的一样。 */
export function arrangeMenuItem() {
  const { count, blocked } = countArrangeableShots(useGenerationCanvasStore.getState(), arrangeScope(useWorkbenchStore.getState()))
  return {
    id: 'arrange',
    label: count > 0 ? i18n.t('timelineEditor.toolbar.arrange', { count }) : i18n.t('timelineEditor.toolbar.arrangeShots'),
    disabled: count === 0,
    disabledReason: blocked && i18n.t(blocked),
  }
}

/** 排完说的那一句：排上了几个；这份分镜里还有哪几镜不在时间轴上，一起说。 */
export function arrangedMessage(count: number): string {
  const canvas = useGenerationCanvasStore.getState()
  const workbench = useWorkbenchStore.getState()
  const { storyboardDesignsByDocumentId, timeline } = workbench
  const arranged = i18n.t('timelineEditor.arranged', { count })
  const { storyboardDesignId } = planFor(canvas, arrangeScope(workbench))
  const source = storyboardLabelSource(storyboardDesignsByDocumentId)
  const placed = new Set(timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceNodeId)))
  const shown = new Set(canvas.nodes.flatMap((node) => {
    const label = placed.has(node.id) ? resolveStoryboardShotLabel(node, source) : null
    return label?.designId === storyboardDesignId ? [label?.number] : []
  }))
  const left = (source.find((design) => design.designId === storyboardDesignId)?.shots ?? [])
    .map((shot) => shot.index).filter((number) => !shown.has(number)).sort((one, other) => one - other)
  if (left.length === 0) return arranged
  return i18n.t('timelineEditor.arrangedSoFar', { arranged, missing: i18n.t('timelineEditor.gap.missing', { count: left.length, numbers: shotNumbers(left) }) })
}
