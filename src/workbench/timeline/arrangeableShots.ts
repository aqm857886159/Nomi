import { resolveStoryboardShotLabel } from '../../../electron/shared/canvas/storyboardShotLabel'
import i18n from '../../i18n'
import { partitionUnitsByTimelinePresence } from '../adoption/adoptStoryboardBatch'
import { storyboardIdToScope } from '../creation/storyboard/activeStoryboardDesign'
import { storyboardLabelSource } from '../generation/list/storyboardLabels'
import { planActiveStoryboardTimeline } from '../generationCanvas/agent/storyboardTimelinePlan'
import { assetAspectRatioFromMetadata } from '../assets/assetTypes'
import { DEFAULT_IMAGE_SECONDS } from '../generationCanvas/model/buildClipFromGenerationNode'
import { readNodeMediaAspectRatio } from '../generationCanvas/nodes/nodeSizing'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { shotNumbers } from './missingShots'

type Canvas = { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] }

const DEFAULT_VIDEO_PREVIEW_SECONDS = 5

/** 工作台里决定排哪几个的那几样。 */
export const arrangeScope = (state: ReturnType<typeof useWorkbenchStore.getState>) => ({
  storyboardId: storyboardIdToScope(state.activeStoryboardId, state.storyboardDesignsByDocumentId),
  storyboards: storyboardLabelSource(state.storyboardDesignsByDocumentId),
  categoryId: state.activeCategoryId,
  timeline: state.timeline,
})
type ArrangeScope = ReturnType<typeof arrangeScope>

const planFor = (canvas: Canvas, { storyboards, storyboardId, categoryId }: ArrangeScope) => planActiveStoryboardTimeline(canvas.nodes, canvas.edges, storyboards, storyboardId, categoryId)

export type ArrangeableShotPreview = {
  nodeId: string
  label: string
  mediaType: 'image' | 'video'
  url: string
  thumbnailUrl: string
  durationSeconds: number
  sourceAspectRatio?: number
}

export type ArrangeableShots = {
  /** 按一下「按顺序排好」真会排进去几个：已经出片、还不在时间轴上的。 */
  count: number
  /** 即将按顺序排进时间轴的每一镜，与真排进去的是同一套清单。 */
  shots: ArrangeableShotPreview[]
  /** 一个都排不了的原因（文案键）。 */
  blocked?: 'timelineEditor.storyboardScopeRequired' | 'timelineEditor.noShots' | 'timelineEditor.toolbar.allArranged'
}

function previewOfNode(node: GenerationCanvasNode | undefined): ArrangeableShotPreview | null {
  if (!node) return null
  const result = node.result
  const mediaType = result?.type === 'image' ? 'image' : result?.type === 'video' ? 'video' : null
  const url = typeof result?.url === 'string' ? result.url.trim() : ''
  if (!mediaType || !url) return null
  const thumbnailUrl = typeof result?.thumbnailUrl === 'string' && result.thumbnailUrl.trim() ? result.thumbnailUrl.trim() : mediaType === 'image' ? url : ''
  const meta = node.meta as Record<string, unknown> | undefined
  const recorded = typeof result?.durationSeconds === 'number' && Number.isFinite(result.durationSeconds) && result.durationSeconds > 0
    ? result.durationSeconds
    : typeof meta?.videoDuration === 'number' && Number.isFinite(meta.videoDuration) && meta.videoDuration > 0
      ? meta.videoDuration
      : null
  const imageDuration = typeof meta?.imageDurationSec === 'number' && Number.isFinite(meta.imageDurationSec) && meta.imageDurationSec > 0
    ? meta.imageDurationSec
    : DEFAULT_IMAGE_SECONDS
  const sourceAspectRatio = readNodeMediaAspectRatio(node)
    ?? assetAspectRatioFromMetadata(result, mediaType)
    ?? assetAspectRatioFromMetadata(result?.raw, mediaType)
  return {
    nodeId: node.id,
    label: node.title?.trim() || '',
    mediaType,
    url,
    thumbnailUrl,
    durationSeconds: mediaType === 'image' ? imageDuration : (recorded ?? DEFAULT_VIDEO_PREVIEW_SECONDS),
    ...(sourceAspectRatio !== undefined ? { sourceAspectRatio } : {}),
  }
}

/** 和真去排的那一下用同一套规则数与列预览：画面里半透明排着哪几镜，点下去就排哪几镜。 */
export function listArrangeableShots(canvas: Canvas, scope: ArrangeScope): ArrangeableShots {
  const { units, scopeError } = planFor(canvas, scope)
  if (scopeError) return { count: 0, shots: [], blocked: 'timelineEditor.storyboardScopeRequired' }
  if (units.length === 0) return { count: 0, shots: [], blocked: 'timelineEditor.noShots' }
  const placed = new Set(scope.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.sourceNodeId)))
  const { kept } = partitionUnitsByTimelinePresence(units, placed)
  if (kept.length === 0) return { count: 0, shots: [], blocked: 'timelineEditor.toolbar.allArranged' }
  const byId = new Map(canvas.nodes.map((node) => [node.id, node]))
  const shots = kept.map((unit) => previewOfNode(byId.get(unit.nodeId))).filter((item): item is ArrangeableShotPreview => item !== null)
  return { count: kept.length, shots }
}

/** 和真去排的那一下用同一套规则数，按钮上写几个就是几个。 */
export function countArrangeableShots(canvas: Canvas, scope: ArrangeScope): Pick<ArrangeableShots, 'count' | 'blocked'> {
  const { count, blocked } = listArrangeableShots(canvas, scope)
  return blocked ? { count, blocked } : { count }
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
