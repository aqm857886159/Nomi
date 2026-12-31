import { isPreviewAspectRatio } from '../../preview/previewAspectRatios'
import { planDefaultAspect } from './storyboardShotScope'
import { storyboardIdToScope } from '../../creation/storyboard/activeStoryboardDesign'
import { storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import {
  planStoryboardTimeline,
  type StoryboardTimelineScopeError,
  type StoryboardTimelineUnitRole,
} from './storyboardTimelinePlan'
import { adoptStoryboardBatch } from '../../adoption/adoptStoryboardBatch'
import type { BatchAdoptionResult } from '../../adoption/adoptStoryboardBatch'

/**
 * 「整批按分镜顺序排进时间轴」的入口。
 *
 * P5 E1 起这里**不再自己逐个写轴**——原 `placeUnitsSequentially`（算一个写一个）
 * 已删除，改由采纳桥 `adoption/adoptStoryboardBatch` 整批一次落定：
 *  · 第 N 个算失败不再留「半落的轴」（全算完才写）；
 *  · 12 个镜头 = **一层**撤销栈（原来 12 层，用户要按 12 次 Cmd+Z）。
 * 排序仍来自纯规划器 `planStoryboardTimeline`（分镜里现在的先后），本文件只管
 * 「排哪些」这层意图，落轴机制归桥，片尾在哪归内核。
 */

export type SendStoryboardToTimelineResult = {
  ok: boolean
  total: number
  /** 本次真正排进去的单位数。 */
  placed: number
  /** 只由采纳桥的落点明细派生。 */
  sent: Array<{ nodeId: string; clipId: string; trackType: string; startFrame: number; role: StoryboardTimelineUnitRole }>
  skipped: Array<{ nodeId: string; reason: string }>
  scopeError?: StoryboardTimelineScopeError
  /** 采纳结果原样透传，调用方据此给回执（幂等/stale/换版都在里面）。 */
  outcome: BatchAdoptionResult
}


/** 这份分镜要的画幅。和排镜头是同一步，撤销一次一起退。 */
function aspectOfDesign(designId: string | undefined) {
  const design = designId && Object.values(useWorkbenchStore.getState().storyboardDesignsByDocumentId).flat().find(item => item.id === designId)
  const aspect = design ? planDefaultAspect(design.plan) : undefined
  return isPreviewAspectRatio(aspect) ? aspect : undefined
}

function toResult(outcome: BatchAdoptionResult, total: number): SendStoryboardToTimelineResult {
  if (outcome.status === 'nothing_to_adopt') {
    return { ok: false, total, placed: 0, sent: [], skipped: outcome.skipped, outcome }
  }
  const ok = outcome.status === 'applied'
  const placed = ok && !outcome.replayed ? outcome.proposal.placedCount : 0
  const sent = ok && !outcome.replayed ? (outcome.placedItems || []) : []
  // 幂等重放也是成功的采纳（只是这次没有再次写轴）；`sent` 保持空，避免
  // 调用方把原片段误当成新落点，但 `ok` 不能把一次合法重放报成失败。
  return { ok, total, placed, sent, skipped: outcome.proposal.skipped, outcome }
}

export type ArrangeStoryboardToTimelineOptions = {
  /** Exact node subset. */
  nodeIds?: readonly string[]
  /** Exact creative design selected by the user-facing timeline entry point. */
  storyboardDesignId?: string
  /** Active canvas page id; defaults to current workbench activeCategoryId (non-shot pages fall back to 'shots'). */
  categoryId?: string
}

/**
 * 预览页「按顺序排好」、自动成片和新手引导：把整条（或指定子集）故事板按剧本镜序
 * **接在最后一个画面后面**（追加，不动已有的；配乐和字幕再长也不算片尾）。视频优先、缺视频走
 * 关键帧占位、未生成跳过并回报。Agent 自己写顺序，用内核同一个 `place`。
 */
export async function arrangeStoryboardToTimeline(
  options: ArrangeStoryboardToTimelineOptions = {},
): Promise<SendStoryboardToTimelineResult> {
  const canvasState = useGenerationCanvasStore.getState()
  const workbench = useWorkbenchStore.getState()
  const activeCategoryId = options.categoryId ?? workbench.activeCategoryId
  const { units, skipped, storyboardDesignId, scopeError } = planStoryboardTimeline(canvasState.nodes, canvasState.edges, storyboardLabelSource(workbench.storyboardDesignsByDocumentId), {
    nodeIds: options.nodeIds,
    storyboardDesignId: storyboardIdToScope(options.storyboardDesignId, workbench.storyboardDesignsByDocumentId) ?? undefined,
    categoryId: activeCategoryId,
  })
  if (scopeError) {
    const outcome: BatchAdoptionResult = { status: 'nothing_to_adopt', skipped: [], total: 0 }
    return { ok: false, total: 0, placed: 0, sent: [], skipped: [], scopeError, outcome }
  }
  const outcome = await adoptStoryboardBatch({
    units,
    skipped,
    readNodes: () => useGenerationCanvasStore.getState().nodes,
    aspect: aspectOfDesign(storyboardDesignId),
  })
  return toResult(outcome, units.length)
}
