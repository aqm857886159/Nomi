/**
 * 「搬一整块」——把一个框/组连同它装的东西一起挪走（以及 Alt/⌥ 拖框时先在原地复制出来的那一块）。
 *
 * 从 canvasGraphActions 拆出来是结构不是行为（R9：那个文件顶到了 800 行门岗）。
 * 拆的边界选在这一个动作上，因为它自己带着一条别处没有的不变量：
 * **框的位置有两份真相**（用户画的 `frameBounds` 那个矩形 + 成员各自的位置），
 * 而这两份必须在同一次事务里走同样远。写在一起，下一个人才不会只改到其中一半。
 */
import { bumpPersistRevision, shouldEmitCanvasMutation, shouldPersistCanvasMutation } from './canvasGuards'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { getHistoryFlags, pushUndoSnapshot } from '../events/canvasPatchHistory'
import { buildSelectedClipboard, cloneClipboardPayload } from './canvasClipboard'
import { assignClonedShotIndexes } from '../model/shotNumbering'
import { createGroupId } from './canvasIds'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import type { CanvasGraphActions, CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'
import i18n from '../../../i18n'
import { appendAdmittedEdges, reportSkippedEdges, type AppendedEdges } from './canvasEdgeWrite'

type CanvasGroupMoveActions = Pick<CanvasGraphActions, 'moveGroupNodes' | 'duplicateGroupForDrag'>

/**
 * 搬一整块的**唯一写手**：成员位置与框的矩形在同一个草稿里走同样远。
 * 拖框、批量平移完整分组与整理画布（tidyCategory）都只经它写分组——
 * 想「只动成员不动框」或「只动框不动成员」，在这里写不出来。返回有没有动到东西。
 *
 * 「搬这一块」要搬**两样**：成员的位置，和框自己那个矩形（frameBounds）。
 * 2026-09-06 起 frameBounds 是框位置的真相之一，渲染出来的框 = union(它, 成员矩形) 且
 * **只长不缩**。所以只搬成员、把矩形钉在原地，框不会跟着走——它会被**拉长**：
 * 左上角留在出发地，右下角被跑掉的成员拽走。真机上看着不像 bug，像「框怎么越拖越大」。
 * 另一半同样是它治的：没有成员的空框以前压根拖不动，而空框正是「先圈一块地方，再往里放东西」的第一步。
 */
export function translateGroupBlock(
  state: { nodes: GenerationCanvasNode[] },
  group: NodeGroup,
  delta: { x: number; y: number },
): boolean {
  const nodeIds = new Set(group.nodeIds)
  let moved = false
  for (const node of state.nodes) {
    if (!nodeIds.has(node.id) || (node.categoryId || 'shots') !== group.categoryId) continue
    node.position = {
      x: Math.round(node.position.x + delta.x),
      y: Math.round(node.position.y + delta.y),
    }
    moved = true
  }
  if (group.frameBounds) {
    // 这里**不取整**：框的矩形是用户拖出来的，带小数（screenToFlowPosition 的产物），
    // 取整会在第一次搬家时让框整体跳半个像素——而且是只跳一次的那种，最难查。
    // 成员位置本来就是整数、调用方给的位移也必须是整数，所以直接相加就能保证框和它装的东西走了一模一样远。
    group.frameBounds = {
      ...group.frameBounds,
      x: group.frameBounds.x + delta.x,
      y: group.frameBounds.y + delta.y,
    }
    moved = true
  }
  return moved
}

/** 整组同距移动才带框。返回的组仍属于当前草稿。 */
export function applyBatchNodeMovesWithWholeGroups(
  state: { nodes: GenerationCanvasNode[]; groups: NodeGroup[] },
  updates: Parameters<CanvasNodeActions['moveNodes']>[0],
  now = Date.now(),
) {
  const targets = new Map(updates.map(({ nodeId, position }) => [nodeId, position]))
  const nodes = new Map(state.nodes.map(node => [node.id, node]))
  const movedNodeIds = new Set<string>()
  const updatedGroups: NodeGroup[] = []

  for (const group of state.groups) {
    const members = group.nodeIds.flatMap(id => {
      const node = nodes.get(id)
      return node && (node.categoryId || 'shots') === group.categoryId ? [node] : []
    })
    if (!members.length) continue
    const first = members[0]
    const target = targets.get(first.id)
    if (!target) continue
    const dx = target.x - first.position.x
    const dy = target.y - first.position.y
    if (dx === 0 && dy === 0) continue
    const rigid = members.every(node => {
      const next = targets.get(node.id)
      return next && !movedNodeIds.has(node.id)
        && Math.abs(next.x - node.position.x - dx) <= 1e-6
        && Math.abs(next.y - node.position.y - dy) <= 1e-6
    })
    if (!rigid) continue
    translateGroupBlock(state, group, { x: Math.round(dx), y: Math.round(dy) })
    group.updatedAt = now
    updatedGroups.push(group)
    for (const member of members) movedNodeIds.add(member.id)
  }

  for (const [id, position] of targets) {
    if (movedNodeIds.has(id)) continue
    const node = nodes.get(id)
    if (!node || (node.position.x === position.x && node.position.y === position.y)) continue
    node.position = position
    movedNodeIds.add(id)
  }
  return { movedNodeIds, updatedGroups }
}

export const createCanvasGroupMoveActions: CanvasSliceCreator<CanvasGroupMoveActions> = (set, get) => ({
  moveGroupNodes: (groupId, delta, options) => {
    // 成员与框矩形一起走——唯一写手是上面的 translateGroupBlock。
    const shouldEmit = shouldEmitCanvasMutation(options)
    const pre = shouldEmit ? get() : null
    const preGroup = pre?.groups.find((candidate) => candidate.id === groupId)
    const preNodeIds = preGroup?.nodeIds.length ? new Set(preGroup.nodeIds) : null
    const willMoveIds = pre && preGroup && preNodeIds && (delta.x !== 0 || delta.y !== 0)
      ? pre.nodes.filter((node) => preNodeIds.has(node.id) && (node.categoryId || 'shots') === preGroup.categoryId).map((node) => node.id)
      : []
    const willMoveFrame = Boolean(pre && preGroup?.frameBounds && (delta.x !== 0 || delta.y !== 0))
    set((state) => {
      if (delta.x === 0 && delta.y === 0) return
      const group = state.groups.find((candidate) => candidate.id === groupId)
      if (!group) return
      const moved = translateGroupBlock(state, group, delta)
      if (!moved) return
      group.updatedAt = Date.now()
      if (shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
    })
    if (shouldEmit && (willMoveIds.length || willMoveFrame)) {
      const post = get()
      const postGroup = post.groups.find((candidate) => candidate.id === groupId)
      emitCanvasGesture([
        ...post.nodes.filter((node) => willMoveIds.includes(node.id)).map((node) => ({ type: 'canvas.node.moved', payload: { nodeId: node.id, position: node.position } })),
        ...(postGroup ? [{ type: 'canvas.group.updated', payload: { group: postGroup } }] : []),
      ])
    }
  },
  duplicateGroupForDrag: (groupId) => {
    // 复制原语与节点 Alt 拖、⌘C/⌘V 同一份（canvasClipboard 的 build/clone：新身份、镜号重领、
    // 只带成员之间的连线）；这里只多做一件节点复制做不到的事——**同一次事务里**建出新框并把副本装进去，
    // 这样 ⌘Z 一次就撤掉整个副本（先粘贴再 createGroup 会是两个撤销点）。
    const current = get()
    const source = current.groups.find((candidate) => candidate.id === groupId)
    if (!source) return null
    const memberIds = current.nodes
      .filter((node) => source.nodeIds.includes(node.id) && (node.categoryId || 'shots') === source.categoryId)
      .map((node) => node.id)
    const payload = memberIds.length ? buildSelectedClipboard({ ...current, selectedNodeIds: memberIds }) : null
    const cloned = payload ? cloneClipboardPayload(payload) : { nodes: [], edges: [], selectedNodeIds: [] }
    const now = Date.now()
    const nextGroupId = createGroupId(source.categoryId)
    // clone 统一偏移 CLIPBOARD_OFFSET；这里要「原地」出生（松手点由随后的拖动决定），所以按原件位置还原。
    const copies = assignClonedShotIndexes(current.nodes, cloned.nodes).map((node, index) => ({
      ...node,
      position: { ...payload!.nodes[index].position },
      groupId: nextGroupId,
    }))
    const group: NodeGroup = {
      id: nextGroupId,
      name: i18n.t('generationCommon.whiteboard.copyName', { name: source.name }),
      categoryId: source.categoryId,
      nodeIds: copies.map((node) => node.id),
      ...(source.frameBounds ? { frameBounds: { ...source.frameBounds } } : {}),
      ...(source.description ? { description: source.description } : {}),
      ...(source.collapsed ? { collapsed: true } : {}),
      // 组入参/出参不复制：它们声明的是和组外节点的连线，而复制只带成员之间的连线（与节点复制同一边界）。
      createdAt: now,
      updatedAt: now,
    }
    pushUndoSnapshot(current)
    let landed: AppendedEdges = { added: [], rejected: [] }
    set((state) => {
      state.nodes = [...state.nodes, ...copies]
      landed = appendAdmittedEdges(state, cloned.edges)
      state.groups.push(group)
      state.selectedNodeIds = copies.map((node) => node.id)
      state.pendingConnectionSourceId = ''
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([
      ...copies.map((node) => ({ type: 'canvas.node.added', payload: { node } })),
      ...landed.added.map((edge) => ({ type: 'canvas.edge.added', payload: { edge } })),
      { type: 'canvas.group.created', payload: { group } },
    ])
    reportSkippedEdges(landed.rejected, current.projectId)
    return nextGroupId
  },
})
