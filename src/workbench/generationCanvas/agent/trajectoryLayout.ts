import { occupiedSize, type NodeBox } from '../store/resolveInsertionPosition'
import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import {
  layoutPlannedNodesWith,
  layoutStoryboardNodesWith,
  trajectoryOriginWith,
  type Size,
} from '../../../../electron/shared/canvas/canvasNodeLayout'

/**
 * 轨迹分层布局（T4 + 审计 A3/A5②）——**薄封装**：数学在共享层
 * `electron/shared/canvas/canvasNodeLayout`（与 electron 能力核共用同一份，杜绝两路分叉），
 * 这里只注入渲染层**渲染足迹**（真实占位 + NODE_RENDER_SAFETY，足迹自带余量即是间距，
 * 与单插避让 resolveInsertionPosition 共用同一余量、不漏网）。只有 kind 的计划仍按 registry 默认尺寸估算。
 * - 分层：character/scene→参考列；image→关键帧列；video→视频列；凑不齐 ≥2 层或混不可推导 kind → 退网格。
 * - 分镜专用：参考行在上、镜头折行网格（角色判定靠 anchorCount，道具锚 kind 也是 image）。
 * 两形态原点都取已有节点包围盒下方空区——新计划永远不压旧内容。
 */

const footprint = (kind: string, size?: Size) => getGenerationNodeFootprintSize(kind as GenerationNodeKind, size)

type PlannedCard = Omit<NodeBox, 'position'>
type ExistingNodeLite = PlannedCard & { position?: NodeBox['position'] }

function measured(card: GenerationNodeKind | PlannedCard) {
  const node = typeof card === 'string' ? { kind: card } : card
  return { ...node, size: occupiedSize(node) }
}

/** 原点：无已有节点用固定原点；有则落到全体包围盒下方（含节点默认高度 + 间距）。 @internal 只给测试用 */
export function trajectoryOrigin(existing: readonly ExistingNodeLite[]): { x: number; y: number } {
  return trajectoryOriginWith(footprint, existing.map(measured))
}

/** 为一批计划节点算坐标（数组与入参等长、同序）：分层竖排 / 网格回退。 */
export function layoutPlannedNodes(
  planned: readonly (GenerationNodeKind | PlannedCard)[],
  existing: readonly ExistingNodeLite[],
): Array<{ x: number; y: number }> {
  return layoutPlannedNodesWith(footprint, planned.map(measured), existing.map(measured))
}

/** 分镜方案专用布局：前 anchorCount 个参考卡顶部一排，其余镜头下方折行网格。 */
export function layoutStoryboardNodes(
  planned: readonly (GenerationNodeKind | PlannedCard)[],
  anchorCount: number,
  existing: readonly ExistingNodeLite[],
): Array<{ x: number; y: number }> {
  return layoutStoryboardNodesWith(footprint, planned.map(measured), anchorCount, existing.map(measured))
}
