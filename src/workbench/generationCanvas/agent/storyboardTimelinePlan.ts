import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { isShotCategoryId, isShotNumberedNode } from '../model/shotNumbering'
import { DEFAULT_CATEGORY_ID } from '../../project/projectCategories'
import { resolveStoryboardShotLabel, type StoryboardLabelSource } from '../../../../electron/shared/canvas/storyboardShotLabel'
import i18n from '../../../i18n'

/**
 * 把一张「分镜画布」规划成「时间轴排片清单」——预览页「按顺序排好」用的**纯函数**（同输入必同输出，无 store 依赖，易单测）。
 *
 * 先后 = 分镜里现在的先后（和「镜 03」这个号同一个主人）：换了顺序、中间插了一镜，片子跟着变。
 * 没进分镜的才看 `shotIndex`，那是谁先上画布谁先领的号，和分镜里第几镜没关系。
 * **绝不靠 LLM 读 prompt/标题猜顺序，也不靠坐标/连线**（都不稳）。
 *
 * 排片单位以**视频节点**为镜位：
 * - 视频已生成 → 放视频本身（role: 'video'）
 * - 视频未生成、节点里自己有一张图 → 用这张图占位（role: 'placeholder'）
 * - 视频未生成但有关键帧图 → 用关键帧占位（role: 'placeholder'，占该视频的镜位），保成片不断档
 * - 都没有 → 跳过并回报原因
 * - 关键帧被某视频引用的 → 不再独立成片（dedup，由视频镜位代表）
 * - 没有视频节点的纯图镜头（单层模式 / 漫画故事板）→ 直接成片（role: 'still'）
 */

export type StoryboardTimelineUnitRole = 'video' | 'placeholder' | 'still'

export type StoryboardTimelineUnit = {
  /** 真正落 clip 的节点 id（视频节点，或被借作占位的关键帧节点）。 */
  nodeId: string
  role: StoryboardTimelineUnitRole
}

/** `shot` = 这一段占的是哪一镜。借关键帧占位时是那个视频，不是关键帧。 */
type ShotUnit = StoryboardTimelineUnit & { shot: GenerationCanvasNode }

export type StoryboardTimelinePlan = {
  storyboardDesignId?: string
  units: StoryboardTimelineUnit[]
  skipped: Array<{ nodeId: string; reason: string }>
  scopeError?: StoryboardTimelineScopeError
}

export type StoryboardTimelineScope = {
  nodeIds?: readonly string[]
  storyboardDesignId?: string
  /** 当前画布分页 id；非分镜页（角色 / 场景 / 道具 / 声音）与缺省值统一落回「分镜」页。 */
  categoryId?: string
}

export type StoryboardTimelineScopeError = 'ambiguous_storyboard_scope' | 'mixed_storyboard_scope'

const LAST_ORDER = Number.MAX_SAFE_INTEGER

function hasUsableResult(node: GenerationCanvasNode): boolean {
  return Boolean(node.result?.url && String(node.result.url).trim())
}

function hasVideoResult(node: GenerationCanvasNode): boolean {
  return node.result?.type === 'video' && hasUsableResult(node)
}

function isImageNode(node: GenerationCanvasNode): boolean {
  return getGenerationNodeExecutionKind(node.kind) === 'image'
}

function isVideoNode(node: GenerationCanvasNode): boolean {
  return getGenerationNodeExecutionKind(node.kind) === 'video'
}

function byCanvasOrder(one: ShotUnit, other: ShotUnit): number {
  return (one.shot.shotIndex ?? LAST_ORDER) - (other.shot.shotIndex ?? LAST_ORDER)
    || (one.shot.position?.y ?? 0) - (other.shot.position?.y ?? 0)
    || one.nodeId.localeCompare(other.nodeId)
}

/** 分镜那几镜之间按分镜里现在的先后；没进分镜的待在画布原来的位置。 */
function inStoryboardOrder(units: readonly ShotUnit[], storyboards: StoryboardLabelSource): StoryboardTimelineUnit[] {
  const ordered = [...units].sort(byCanvasOrder)
  const numbers = new Map(ordered.flatMap((unit) => {
    const label = resolveStoryboardShotLabel(unit.shot, storyboards)
    return label ? [[unit, label.number] as const] : []
  }))
  const inStoryboard = [...numbers].sort(([, one], [, other]) => one - other).map(([unit]) => unit)
  return ordered.map((unit) => numbers.has(unit) ? inStoryboard.shift()! : unit)
    .map(({ nodeId, role }) => ({ nodeId, role }))
}

function storyboardDesignIdOf(node: GenerationCanvasNode): string | undefined {
  const value = node.meta?.storyboardDesignId
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function emptyScopePlan(scopeError: StoryboardTimelineScopeError): StoryboardTimelinePlan {
  return { units: [], skipped: [], scopeError }
}

function normalizePageCategoryId(categoryId?: string | null): string {
  return (categoryId ?? DEFAULT_CATEGORY_ID).trim() || DEFAULT_CATEGORY_ID
}

/** 按钮计数与排片规划器共用的单源分页判据：非分镜页与缺省值统一回退到「分镜」页。 */
export function resolveStoryboardPageCategoryId(activeCategoryId?: string | null): string {
  const normalized = normalizePageCategoryId(activeCategoryId)
  return isShotCategoryId(normalized) ? normalized : DEFAULT_CATEGORY_ID
}

export function isStoryboardPageShot(
  node: Pick<GenerationCanvasNode, 'kind' | 'categoryId' | 'meta'>,
  activeCategoryId?: string | null,
): boolean {
  const pageCategoryId = resolveStoryboardPageCategoryId(activeCategoryId)
  return isShotNumberedNode(node) && normalizePageCategoryId(node.categoryId) === pageCategoryId
}

export function planStoryboardTimeline(
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  storyboards: StoryboardLabelSource,
  scope: StoryboardTimelineScope = {},
): StoryboardTimelinePlan {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const requestedNodeIds = scope.nodeIds?.length ? new Set(scope.nodeIds) : null
  const requestedDesignId = scope.storyboardDesignId?.trim() || undefined
  const selectedShots = requestedNodeIds
    ? nodes.filter((node) => isShotNumberedNode(node) && requestedNodeIds.has(node.id))
    : nodes.filter((node) => isStoryboardPageShot(node, scope.categoryId))
  const selectedDesignIds = new Set(selectedShots.map(storyboardDesignIdOf).filter(Boolean))

  if (requestedNodeIds && selectedDesignIds.size > 1) return emptyScopePlan('mixed_storyboard_scope')

  const selectedDesignId = selectedDesignIds.size === 1 ? [...selectedDesignIds][0] : undefined
  const inferredDesignId = requestedDesignId ?? (requestedNodeIds ? undefined : selectedDesignId)
  if (!requestedNodeIds && !requestedDesignId && selectedDesignIds.size > 1) {
    return emptyScopePlan('ambiguous_storyboard_scope')
  }

  const shots = selectedShots.filter((node) => !inferredDesignId || storyboardDesignIdOf(node) === inferredDesignId)
  const videoNodes = shots.filter(isVideoNode)

  const referenceIsInScope = (node: GenerationCanvasNode): boolean => (
    !inferredDesignId || storyboardDesignIdOf(node) === inferredDesignId
  )

  // 某视频的「关键帧来源」= 入边里 first_frame / 通用引用边的 image 源节点（首个命中）。
  const imageSourcesOf = (video: GenerationCanvasNode): GenerationCanvasNode[] =>
    edges
      .filter((edge) => edge.target === video.id)
      .map((edge) => byId.get(edge.source))
      .filter((node): node is GenerationCanvasNode => (
        Boolean(node) && isImageNode(node!) && referenceIsInScope(node!)
      ))
  const firstFrameOf = (video: GenerationCanvasNode): GenerationCanvasNode | null => {
    const sources = edges
      .filter(
        (edge) =>
          edge.target === video.id &&
          (edge.mode === 'first_frame' || edge.mode === 'reference' || edge.mode == null),
      )
      .map((edge) => byId.get(edge.source))
      .filter((node): node is GenerationCanvasNode => (
        Boolean(node) && isImageNode(node!) && referenceIsInScope(node!)
      ))
    return sources[0] ?? null
  }

  // 被任意视频引用的图片节点 = 该镜的关键帧，不再独立成片（由视频镜位代表）。
  const consumed = new Set<string>()
  for (const video of videoNodes) {
    for (const source of imageSourcesOf(video)) consumed.add(source.id)
  }

  const units: ShotUnit[] = []
  const skipped: StoryboardTimelinePlan['skipped'] = []

  for (const video of videoNodes) {
    if (hasVideoResult(video)) {
      units.push({ nodeId: video.id, shot: video, role: 'video' })
      continue
    }
    // 自己还没有视频、只有一张图：先拿这张图占着，比上游的关键帧更贴这一镜。
    if (video.result?.type === 'image' && hasUsableResult(video)) {
      units.push({ nodeId: video.id, shot: video, role: 'placeholder' })
      continue
    }
    const keyframe = firstFrameOf(video)
    if (keyframe && hasUsableResult(keyframe)) {
      units.push({ nodeId: keyframe.id, shot: video, role: 'placeholder' })
    } else {
      skipped.push({
        nodeId: video.id,
        reason: keyframe
          ? i18n.t('generationCommon.agentRuntime.videoAndKeyframeMissing')
          : i18n.t('generationCommon.agentRuntime.videoAndPlaceholderMissing'),
      })
    }
  }

  // 纯图镜头（未被任何视频消费）：单层拆镜 / 漫画故事板直接成片。
  const placedIds = new Set(units.map((unit) => unit.nodeId))
  for (const node of shots) {
    if (!isImageNode(node)) continue
    if (consumed.has(node.id) || placedIds.has(node.id)) continue
    if (hasUsableResult(node)) {
      units.push({ nodeId: node.id, shot: node, role: 'still' })
    } else {
      skipped.push({ nodeId: node.id, reason: i18n.t('generationCommon.agentRuntime.shotNotGenerated') })
    }
  }

  return { units: inStoryboardOrder(units, storyboards), skipped, storyboardDesignId: requestedDesignId ?? selectedDesignId }
}

export function planActiveStoryboardTimeline(
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  storyboards: StoryboardLabelSource,
  activeStoryboardDesignId: string | null,
  activeCategoryId?: string | null,
): StoryboardTimelinePlan {
  return planStoryboardTimeline(nodes, edges, storyboards, {
    ...(activeStoryboardDesignId ? { storyboardDesignId: activeStoryboardDesignId } : {}),
    ...(activeCategoryId ? { categoryId: activeCategoryId } : {}),
  })
}
