/** 按钮、Agent 和快捷键同走 tidyCategory。只修重叠，成员新坐标与扩大的框共用一个撤销点。 */
import { bumpPersistRevision } from './canvasGuards'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { pushUndoSnapshot } from '../events/canvasPatchHistory'
import { COLLAPSED_GROUP_CARD_SIZE } from '../model/canvasCardStackModel'
import { unionFrameBounds } from '../model/canvasFrameBounds'
import { resolveGroupFrameRect } from '../model/canvasGroupFrameRect'
import { tidyCanvasBlocks, type TidyGroupBlock } from './tidyCanvasLayout'
import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'

export const createCanvasTidyActions: CanvasSliceCreator<Pick<CanvasNodeActions, 'tidyCategory'>> = (set, get) => ({
  tidyCategory: (categoryId, targetAspect) => {
    const state0 = get()
    const catNodes = state0.nodes.filter((node) => (node.categoryId || 'shots') === categoryId)
    if (!catNodes.length) return
    const idSet = new Set(catNodes.map((node) => node.id))
    const catEdges = state0.edges.filter((edge) => idSet.has(edge.source) && idSet.has(edge.target))
    const nodeById = new Map(state0.nodes.map((node) => [node.id, node]))
    const blocks: TidyGroupBlock[] = []
    for (const group of state0.groups) {
      if (group.categoryId !== categoryId) continue
      const resolved = resolveGroupFrameRect(group, nodeById)
      if (!resolved) continue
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
    if (!plan.positions.size && !plan.frames.size) return
    pushUndoSnapshot(state0)
    set((state) => {
      for (const node of state.nodes) {
        const next = plan.positions.get(node.id)
        if (next) node.position = next
      }
      for (const group of state.groups) {
        const frame = plan.frames.get(group.id)
        if (!frame) continue
        group.frameBounds = frame
        group.updatedAt = Date.now()
      }
      bumpPersistRevision(state)
    })
    const post = get()
    const movedGroups = post.groups.filter(group => plan.frames.has(group.id))
    emitCanvasGesture([
      ...post.nodes
        .filter((node) => plan.positions.has(node.id) && (node.categoryId || 'shots') === categoryId)
        .map((node) => ({ type: 'canvas.node.moved' as const, payload: { nodeId: node.id, position: node.position } })),
      ...movedGroups.map((group) => ({ type: 'canvas.group.updated' as const, payload: { group } })),
    ])
  },
})
