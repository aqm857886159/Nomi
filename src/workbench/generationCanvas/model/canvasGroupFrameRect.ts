/**
 * 「一个框此刻占画布多大一块」——**画出来的框**与**整理画布按整块排**共用的唯一算式。
 *
 * 框 = `union(用户画的矩形 frameBounds, 成员外接矩形 + 留白)`（只长不缩，见 canvasFrameBounds.ts）。
 * 以前这段算式内联在 `generationCanvasGeometry.getCanvasGroupBoxes` 里，整理画布看不到它，
 * 于是只能把成员当散节点排、框纹丝不动（2026-12-13 F5：框外的被排进框里、框里的被拆开）。
 * 抽到 model/ 是为了让「屏幕上画的框」和「整理时当整块搬的框」不可能是两个矩形。
 */
import type { GenerationCanvasNode, NodeGroup } from './generationCanvasTypes'
import { frameBoundsFromMembers, unionFrameBounds, type CanvasFrameRect } from './canvasFrameBounds'
import { resolveNodeVisualSize, safeNodePosition } from '../nodes/nodeSizing'

export type GroupFrameRect = {
  rect: CanvasFrameRect
  /** 真正在这一类别里取得到的成员（顺序同 group.nodeIds）。 */
  members: GenerationCanvasNode[]
}

/** 空组且无 frameBounds → null（与画面一致：不凭空冒出幽灵框）。 */
export function resolveGroupFrameRect(
  group: Pick<NodeGroup, 'nodeIds' | 'categoryId' | 'frameBounds'>,
  nodeById: ReadonlyMap<string, GenerationCanvasNode>,
): GroupFrameRect | null {
  const members = group.nodeIds.flatMap((nodeId) => {
    const node = nodeById.get(nodeId)
    return node && (node.categoryId || 'shots') === group.categoryId ? [node] : []
  })
  const content = frameBoundsFromMembers(members.map((node) => {
    const size = resolveNodeVisualSize(node)
    const position = safeNodePosition(node)
    return { x: position.x, y: position.y, width: size.width, height: size.height }
  }))
  const rect = unionFrameBounds(group.frameBounds, content)
  return rect ? { rect, members } : null
}
