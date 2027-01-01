import { occupiedSize, type CardBox, type NodeBox } from '../store/resolveInsertionPosition'
import {
  layoutPlannedNodesWith,
  layoutStoryboardNodesWith,
  trajectoryOriginWith,
} from '../../../../electron/shared/canvas/canvasNodeLayout'

/**
 * 轨迹分层布局（T4 + 审计 A3/A5②）——**薄封装**：数学在共享层
 * `electron/shared/canvas/canvasNodeLayout`（与 electron 能力核共用同一份，杜绝两路分叉），
 * 这里只注入渲染层的量尺 `occupiedSize`；间距在共享层加，与单插避让同一份。
 * - 分层：character/scene→参考列；image→关键帧列；video→视频列；凑不齐 ≥2 层或混不可推导 kind → 退网格。
 * - 分镜专用：参考行在上、镜头折行网格（角色判定靠 anchorCount，道具锚 kind 也是 image）。
 * 两形态原点都取已有节点包围盒下方空区——新计划永远不压旧内容。
 */

type ExistingNodeLite = CardBox

/** 原点：无已有节点用固定原点；有则落到全体包围盒下方（含节点高度 + 间距）。 @internal 只给测试用 */
export function trajectoryOrigin(existing: readonly ExistingNodeLite[]): { x: number; y: number } {
  return trajectoryOriginWith(occupiedSize, existing)
}

/** 为一批计划节点算坐标（数组与入参等长、同序）：分层竖排 / 网格回退。 */
export function layoutPlannedNodes(
  planned: readonly CardBox[],
  existing: readonly ExistingNodeLite[],
): Array<NodeBox['position']> {
  return layoutPlannedNodesWith(occupiedSize, planned, existing)
}

/** 分镜方案专用布局：前 anchorCount 个参考卡顶部一排，其余镜头下方折行网格。 */
export function layoutStoryboardNodes(
  planned: readonly CardBox[],
  anchorCount: number,
  existing: readonly ExistingNodeLite[],
): Array<NodeBox['position']> {
  return layoutStoryboardNodesWith(occupiedSize, planned, anchorCount, existing)
}
