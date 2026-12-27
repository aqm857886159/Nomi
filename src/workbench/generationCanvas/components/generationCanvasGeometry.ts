// 画布纯几何 / 视口辅助函数——从 GenerationCanvas.tsx 抽出（规则 9/12：给巨壳减重）。
// 全是无副作用纯函数（不碰 React / store / DOM），可单测、可复用；行为与抽出前逐字一致。

import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { resolveGroupFrameRect } from '../model/canvasGroupFrameRect'
import { resolveNodeVisualSize, safeNodePosition } from '../nodes/nodeSizing'
import type { CanvasGroupBox } from './GroupFrame'

/** 画布屏幕几何的唯一尺寸入口；与 BaseGenerationNode 的实际外壳使用同一解析器。 */
export function getCanvasNodeVisualSize(node: GenerationCanvasNode): { width: number; height: number } {
  return resolveNodeVisualSize(node)
}


export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function getSelectedBounds(nodes: readonly GenerationCanvasNode[], selectedNodeIds: readonly string[]): {
  minX: number
  minY: number
  width: number
  height: number
} | null {
  const selected = new Set(selectedNodeIds)
  const selectedNodes = nodes.filter((node) => selected.has(node.id))
  if (!selectedNodes.length) return null
  const selectedNodeBoxes = selectedNodes.map((node) => ({
    position: safeNodePosition(node),
    size: getCanvasNodeVisualSize(node),
  }))
  const minX = Math.min(...selectedNodeBoxes.map(({ position }) => position.x))
  const minY = Math.min(...selectedNodeBoxes.map(({ position }) => position.y))
  const maxX = Math.max(...selectedNodeBoxes.map(({ position, size }) => position.x + size.width))
  const maxY = Math.max(...selectedNodeBoxes.map(({ position, size }) => position.y + size.height))
  return {
    minX,
    minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  }
}

export function centerNodeOffset(node: GenerationCanvasNode, stageSize: { width: number; height: number }, zoom: number): { x: number; y: number } {
  const size = getCanvasNodeVisualSize(node)
  const position = safeNodePosition(node)
  return {
    x: Math.round(stageSize.width / 2 - (position.x + size.width / 2) * zoom),
    y: Math.round(stageSize.height / 2 - (position.y + size.height / 2) * zoom),
  }
}

/**
 * 画布上要画出来的框。
 *
 * 2026-09-06 起框的边界是 `union(用户画的矩形, 成员外接矩形 + padding)`——**只长不缩**，
 * 几何算式住 `model/canvasFrameBounds.ts`（旧组回填与这里共用同一份，不许各算各的）。
 *
 * 与改动前的两处差别：
 *  · **空框照样出框**（以前 `if (!members.length) return []`）——用户画完一个空框总得看得见它；
 *    真的既没成员又没 frameBounds 时仍然不画，不凭空冒出幽灵框。
 *  · `empty` 标志随框返回，供 GroupFrame 决定画虚线还是实线（放进第一个东西才变实线）。
 */
export function getCanvasGroupBoxes(groups: readonly NodeGroup[], nodes: readonly GenerationCanvasNode[]): CanvasGroupBox[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  return groups.flatMap((group) => {
    const resolved = resolveGroupFrameRect(group, nodeById)
    if (!resolved) return []
    const { rect: bounds, members } = resolved
    return [{
      group,
      left: bounds.x,
      top: bounds.y,
      width: bounds.w,
      height: bounds.h,
      memberCount: members.length,
      empty: members.length === 0,
    }]
  })
}
