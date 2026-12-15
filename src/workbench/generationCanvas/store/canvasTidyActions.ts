/**
 * 整理画布（按钮 / Agent 工具 / 快捷键 都走 tidyCategory）。
 *
 * 分组框在整理里是**一整块**：布局只给「框左上角去哪」，落地经 translateGroupBlock（与拖框同一个写手）
 * 把成员和 frameBounds 同一事务搬同样远；没入组的节点围着这些块排，不会被排进框里。
 * 类型上整理拿不到「某个成员的新坐标」——框与成员走散在这里写不出来（2026-12-13 F5）。
 */
import { bumpPersistRevision } from './canvasGuards'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { pushUndoSnapshot } from '../events/canvasPatchHistory'
import { COLLAPSED_GROUP_CARD_SIZE } from '../model/canvasCardStackModel'
import { unionFrameBounds } from '../model/canvasFrameBounds'
import { resolveGroupFrameRect } from '../model/canvasGroupFrameRect'
import { tidyCanvasBlocks, type TidyGroupBlock } from './tidyCanvasLayout'
import { translateGroupBlock } from './canvasGroupMoveActions'
import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'

export const createCanvasTidyActions: CanvasSliceCreator<Pick<CanvasNodeActions, 'tidyCategory'>> = (set, get) => ({
  tidyCategory: (categoryId, targetAspect) => {
    const state0 = get()
    const catNodes = state0.nodes.filter((node) => (node.categoryId || 'shots') === categoryId)
    if (!catNodes.length) return
    const idSet = new Set(catNodes.map((node) => node.id))
    const catEdges = state0.edges.filter((edge) => idSet.has(edge.source) && idSet.has(edge.target))
    const nodeById = new Map(state0.nodes.map((node) => [node.id, node]))
    const rects = new Map<string, { x: number; y: number }>()
    const blocks: TidyGroupBlock[] = []
    for (const group of state0.groups) {
      if (group.categoryId !== categoryId) continue
      const resolved = resolveGroupFrameRect(group, nodeById)
      if (!resolved) continue
      rects.set(group.id, { x: resolved.rect.x, y: resolved.rect.y })
      const { members } = resolved
      let rect = resolved.rect
      // 短成员的折叠卡可能伸出框底；只扩大排版占位，不改用户画的框。
      if (group.collapsed && members.length > 0) {
        const collapsedCardRect = {
          x: Math.min(...members.map((member) => member.position.x)),
          y: Math.min(...members.map((member) => member.position.y)),
          w: COLLAPSED_GROUP_CARD_SIZE,
          h: COLLAPSED_GROUP_CARD_SIZE,
        }
        rect = unionFrameBounds(resolved.rect, collapsedCardRect)!
      }
      blocks.push({ id: group.id, rect, memberIds: members.map((member) => member.id) })
    }
    const plan = tidyCanvasBlocks(catNodes, catEdges, blocks, targetAspect)
    // 整块位移取整：成员坐标本来就是整数，框与成员必须走同样的整数距离（见 translateGroupBlock）。
    const deltas = new Map<string, { x: number; y: number }>()
    for (const [groupId, target] of plan.groups) {
      const from = rects.get(groupId)!
      const delta = { x: Math.round(target.x - from.x), y: Math.round(target.y - from.y) }
      if (delta.x !== 0 || delta.y !== 0) deltas.set(groupId, delta)
    }
    // 全部已是目标态 → 不打撤销点、不持久（避免空操作污染撤销栈 / 触发存盘）。
    const looseChanged = catNodes.some((node) => {
      const next = plan.loose.get(node.id)
      return next && (next.x !== node.position.x || next.y !== node.position.y)
    })
    if (!looseChanged && deltas.size === 0) return
    pushUndoSnapshot(state0)
    set((state) => {
      for (const node of state.nodes) {
        const next = plan.loose.get(node.id)
        if (next) node.position = { x: next.x, y: next.y }
      }
      for (const group of state.groups) {
        const delta = deltas.get(group.id)
        if (delta && translateGroupBlock(state, group, delta)) group.updatedAt = Date.now()
      }
      bumpPersistRevision(state)
    })
    const post = get()
    const movedGroups = post.groups.filter((group) => deltas.has(group.id))
    const movedIds = new Set<string>(plan.loose.keys())
    for (const group of movedGroups) for (const id of group.nodeIds) movedIds.add(id)
    emitCanvasGesture([
      ...post.nodes
        .filter((node) => movedIds.has(node.id) && (node.categoryId || 'shots') === categoryId)
        .map((node) => ({ type: 'canvas.node.moved' as const, payload: { nodeId: node.id, position: node.position } })),
      ...movedGroups.map((group) => ({ type: 'canvas.group.updated' as const, payload: { group } })),
    ])
  },
})
