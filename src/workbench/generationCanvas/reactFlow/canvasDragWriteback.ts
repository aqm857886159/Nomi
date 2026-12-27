import type { TFunction } from 'i18next'
import type { MutableRefObject } from 'react'
import type { NodeChange, OnNodeDrag } from '@xyflow/react'
import { toast } from '../../../ui/toast'
import { carryOverTimeline, dropNodeOnTimeline, leaveTimeline, timelineUnder, type TimelineDrop } from '../../timeline/timelineDropIn'
import { timelineIncomingOf } from '../../timeline/timelineDragPayload'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { applyCanvasDragKernelPositionChanges, previewCanvasDragCopies, restoreCanvasDragKernelOwnership } from './canvasDragDraft'
import { isCanvasSelectionOverlayTarget } from '../components/canvasPointerGestureModel'
import type { CanvasFrameMembershipDrag } from '../components/useCanvasFrameMembership'
import { collectFlowPositionChanges, nextSelectionFromFlowChanges, type GenerationFlowNode } from './generationCanvasReactFlowAdapter'

type DragPosition = { x: number; y: number }

/** RF owns keyboard movement. Only its synchronous key dispatch may commit outside a drag. */
const ARROW_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

/**
 * 方向键挪节点的授权范围：按下方向键那一刻选中的那批节点。React Flow 的键盘移动晚于这次 keydown 的派发才落下
 * （2026-09-25 RC 验收：真实按键 400→400 三次不动），所以不能用「同步派发期间 / 一个微任务内」这种时间窗口认，
 * 要用「挪的是不是这批节点」认；键抬起即作废。
 */
export function keyboardMoveScope(event: { key: string }, selectedNodeIds: readonly string[]): ReadonlySet<string> | null {
  return ARROW_KEYS.has(event.key) && selectedNodeIds.length ? new Set(selectedNodeIds) : null
}

/** 这批位置变化是不是那次方向键挪的：节点全在授权范围里。 */
export function isKeyboardMoveBatch(positions: readonly { nodeId: string }[], scope: ReadonlySet<string> | null): boolean {
  return scope !== null && positions.length > 0 && positions.every((change) => scope.has(change.nodeId))
}

export function commitCanvasKeyboardPositions(
  positions: readonly { nodeId: string; position: DragPosition }[],
  canWrite: boolean,
): boolean {
  if (!canWrite) return false
  const state = useGenerationCanvasStore.getState()
  const moved = positions.filter(change => {
    const node = state.nodes.find(candidate => candidate.id === change.nodeId)
    return node && (node.position.x !== change.position.x || node.position.y !== change.position.y)
  })
  if (moved.length) {
    state.captureHistory()
    state.moveNodes(moved, { persist: false, emit: true })
    state.commitPersistedChange()
  }
  return true
}

/**
 * A position notification can arrive after the drag lease has been cancelled
 * (blur, native drag, or a deleted node). Restore only nodes that actually
 * disagree with the durable store; unrelated React Flow notifications must
 * not replace the whole internal node table.
 */
export function restoreDisownedKernelPositions(
  flowStore: {
    nodesStore: { getState: () => { nodes: GenerationFlowNode[] } }
    optionsStore: { getState: () => { setNodes: (nodes: GenerationFlowNode[]) => void } }
  },
  positions: readonly { nodeId: string; position: DragPosition }[],
): void {
  const authoritative = useGenerationCanvasStore.getState().nodes
  const disagreeing = positions.some(change => {
    const node = authoritative.find(candidate => candidate.id === change.nodeId)
    return node && (node.position.x !== change.position.x || node.position.y !== change.position.y)
  })
  if (!disagreeing) return
  const byId = new Map(authoritative.map(node => [node.id, node.position] as const))
  flowStore.optionsStore.getState().setNodes(flowStore.nodesStore.getState().nodes.map(node => {
    const position = byId.get(node.id)
    return position && (node.position.x !== position.x || node.position.y !== position.y) ? { ...node, position } : node
  }))
}

/**
 * XYDrag 在 blur 取消之后还会再吐一批位置：它已经不拥有这些位置了，把内核拉回我们的投影。
 *
 * 两条收窄（2026-09-21）：
 *   ① 只在内核真的和 store **不一致**时才写——新节点刚落画布、React Flow 首次测量时也会发
 *      position change，那一批和 store 是一致的，写回去纯属白费一次 setNodes；
 *   ② 按**当前** store 取值，不用调用点闭包里的 `flowNodes` 快照（它可能已经过期，用过期快照
 *      整体覆盖内核节点表会让刚落的卡停在旧位置——golden 走查量到「第 2 镜没有可点中的位置」
 *      正是这个形状）。
 */
type CanvasDragWritebackContext = {
  event: Parameters<OnNodeDrag<GenerationFlowNode>>[0]
  draggedNode: Parameters<OnNodeDrag<GenerationFlowNode>>[1]
  draggedNodes: Parameters<OnNodeDrag<GenerationFlowNode>>[2]
  duplicate?: boolean
  readOnly: boolean
  t: TFunction
  draggingRef: MutableRefObject<boolean>
  dragStartPositionsRef: MutableRefObject<Map<string, DragPosition>>
  moveNode: ReturnType<typeof useGenerationCanvasStore.getState>['moveNode']
  commitPersistedChange: ReturnType<typeof useGenerationCanvasStore.getState>['commitPersistedChange']
}

/** 画布上的卡片拖到了时间轴上面：亮出会落在哪。没在时间轴上面是 null；还没出片的放不了，没有 drop。 */
function carryNodeOverTimeline(event: CanvasDragWritebackContext['event'], nodeId: string): { node: GenerationCanvasNode; drop: TimelineDrop | null } | null {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event
  const tracks = point ? timelineUnder(point) : null
  const node = tracks && useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)
  const incoming = node ? timelineIncomingOf(node) : null
  if (!tracks || !incoming) leaveTimeline()
  if (!tracks || !node) return null
  const { metaKey, ctrlKey } = event
  return { node, drop: incoming && carryOverTimeline(tracks, { clientX: point.clientX, clientY: point.clientY, metaKey, ctrlKey }, incoming) }
}

/** 拖着的时候：会放进时间轴哪儿、会进出哪个框，都先亮出来。只写本地预览，不碰 store。 */
export function previewCanvasNodeDrag(
  event: CanvasDragWritebackContext['event'],
  draggedNode: GenerationFlowNode,
  draggedNodes: readonly GenerationFlowNode[],
  { dragStartPositionsRef, duplicateDragIdsRef, frameMembership }: Pick<Parameters<typeof finishCanvasNodeDrag>[0], 'dragStartPositionsRef' | 'duplicateDragIdsRef' | 'frameMembership'>,
): void {
  carryNodeOverTimeline(event, draggedNode.id)
  frameMembership.handleNodeDrag((draggedNodes.length ? draggedNodes : [draggedNode])
    .filter((node) => dragStartPositionsRef.current.has(node.id))
    .map((node) => ({ ...node, id: duplicateDragIdsRef.current.get(node.id) ?? node.id })))
}

export function commitCanvasNodeDragStop({
  event,
  draggedNode,
  draggedNodes,
  duplicate,
  readOnly,
  t,
  draggingRef,
  dragStartPositionsRef,
  moveNode,
  commitPersistedChange,
}: CanvasDragWritebackContext): void {
  const wasDragging = draggingRef.current
  draggingRef.current = false
  if (readOnly || !wasDragging) {
    dragStartPositionsRef.current.clear()
    return
  }
  const over = carryNodeOverTimeline(event, draggedNode.id)
  if (over?.drop) {
    void dropNodeOnTimeline(over.node, over.drop)
    commitPersistedChange()
    dragStartPositionsRef.current.clear()
    return
  }
  if (over) toast(t('generationCommon.node.generateBeforeTimeline'), 'info')
  const moved = draggedNodes.filter(node => {
    const start = dragStartPositionsRef.current.get(node.id)
    return start && (start.x !== node.position.x || start.y !== node.position.y)
  })
  if (moved.length) {
    if (!duplicate) useGenerationCanvasStore.getState().captureHistory()
    if (moved.length === 1) {
      const { id, position } = moved[0]
      moveNode(id, position, { persist: false, emit: false })
      emitCanvasGesture([{ type: 'canvas.node.moved', payload: { nodeId: id, position } }])
    } else {
      useGenerationCanvasStore.getState().moveNodes(
        moved.map(node => ({ nodeId: node.id, position: node.position })),
        { persist: false, emit: true },
      )
    }
    commitPersistedChange()
  }
  dragStartPositionsRef.current.clear()
}

/**
 * 让 React Flow 的节点拖动真正结束。它（@xyflow/system 的 XYDrag → d3-drag）只在 window 收到 mouseup 时收尾，
 * 没有「按键已松」「原生拖放开始」「窗口失焦」时的中止；我们的租约发现手势已经结束时，从这里补发那一次松手，
 * 走它自己的 end 路径（onNodeDragStop → commitCanvasNodeDragStop / 已取消则空操作），不在内核外另记一份拖动状态。
 */
export function endKernelNodeDrag(at: { clientX: number; clientY: number } | null): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window, button: 0, buttons: 0, clientX: at?.clientX ?? 0, clientY: at?.clientY ?? 0 }))
}

/** Snapshot drag targets and optional Alt-duplicate preview nodes at drag start. */
export function beginCanvasNodeDrag(input: {
  event: { target: EventTarget | null; altKey?: boolean }
  draggedNodeId: string
  selectedGroupNodeIds?: readonly string[]
  flowStore: { optionsStore: { getState: () => { setNodes: (nodes: GenerationFlowNode[]) => void } } }
  projectedFlowNodes: GenerationFlowNode[]
  duplicateDragIdsRef: { current: Map<string, string> }
  dragStartPositionsRef: { current: Map<string, DragPosition> }
}): void {
  // The selection overlay carries the whole selection. A card in a selected frame can still leave it.
  const draggingInsideSelectedGroup = !isCanvasSelectionOverlayTarget(input.event.target) && Boolean(input.selectedGroupNodeIds?.includes(input.draggedNodeId))
  const state = useGenerationCanvasStore.getState()
  const originalIds = !draggingInsideSelectedGroup && state.selectedNodeIds.includes(input.draggedNodeId) ? state.selectedNodeIds : [input.draggedNodeId]
  input.duplicateDragIdsRef.current = input.event.altKey ? new Map(originalIds.map(id => [id, crypto.randomUUID()])) : new Map()
  if (input.duplicateDragIdsRef.current.size) {
    input.flowStore.optionsStore.getState().setNodes(previewCanvasDragCopies(input.projectedFlowNodes, input.duplicateDragIdsRef.current))
  }
  input.dragStartPositionsRef.current = new Map(
    originalIds.flatMap((nodeId) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      return node ? [[nodeId, { ...node.position }] as const] : []
    }),
  )
}

/**
 * 取消一次节点拖动的**唯一**收尾：租约释放、草稿清空、框预览撤掉、内核位置还原。
 *
 * 它和 `commitCanvasNodeDragStop`（正常松手）是同一件事的两个结局，所以住同一个文件：
 * 2026-09-22 总合并之前它长在 `GenerationCanvasReactFlow.tsx` 的组件体里，那份文件因此越过 800 行门岗，
 * 而「拖动怎么收尾」本来就不该是那个壳的知识。
 */
export function cancelCanvasNodeDrag(input: {
  dragLeaseRef: { current: { release: () => void } | null }
  draggingRef: { current: boolean }
  dragStartPositionsRef: { current: Map<string, { x: number; y: number }> }
  duplicateDragIdsRef: { current: Map<string, string> }
  setNodeDragActive: (active: boolean) => void
  cancelFramePreview: () => void
  flowStore: Parameters<typeof restoreCanvasDragKernelOwnership>[0]
  restoreFlowNodes: () => void
}): void {
  input.dragLeaseRef.current?.release()
  input.dragLeaseRef.current = null
  if (!input.draggingRef.current) return
  input.draggingRef.current = false
  leaveTimeline()
  input.setNodeDragActive(false)
  input.dragStartPositionsRef.current.clear()
  input.duplicateDragIdsRef.current.clear()
  input.cancelFramePreview()
  input.restoreFlowNodes()
  restoreCanvasDragKernelOwnership(input.flowStore)
}

/**
 * 正常松手那条收尾的**唯一**入口：租约释放 → 位置写回 → 框归属提交 → 内核归属还原。
 *
 * 顺序是判据的一部分：位置写回之后才提交框归属，先改成员再移动会让框在同一帧里既缩又长，
 * 看着像抖了一下。2026-09-22 总合并把它从 `GenerationCanvasReactFlow.tsx` 的组件体里搬过来——
 * 「拖动怎么收尾」和取消那一条住同一个家，那个壳也因此回到 800 行门岗之内。
 */
export function finishCanvasNodeDrag(input: Parameters<typeof commitCanvasNodeDragStop>[0] & {
  dragLeaseRef: { current: { release: () => void } | null }
  duplicateDragIdsRef: { current: Map<string, string> }
  setNodeDragActive: (active: boolean) => void
  frameMembership: CanvasFrameMembershipDrag
  restoreFlowNodes: () => void
  flowStore: Parameters<typeof restoreCanvasDragKernelOwnership>[0]
}): void {
  input.dragLeaseRef.current?.release()
  input.dragLeaseRef.current = null
  // #5：解冻 minimap（在所有退出路径之前，含时间轴投放早退；draggingRef 由 writeback 清）。
  input.setNodeDragActive(false)
  const displaced = input.draggedNodes.some(node => {
    const origin = input.dragStartPositionsRef.current.get(node.id)
    return origin && (origin.x !== node.position.x || origin.y !== node.position.y)
  })
  const previews = input.duplicateDragIdsRef.current
  const copies = displaced && previews.size
    ? useGenerationCanvasStore.getState().duplicateNodesForDrag([...previews.keys()]) : undefined
  const resolved = new Map<string, string>()
  if (copies) for (const [original, id] of copies) {
    const origin = input.dragStartPositionsRef.current.get(original)
    if (origin) input.dragStartPositionsRef.current.set(id, origin)
    resolved.set(previews.get(original)!, id)
  }
  const withCopyId = (node: GenerationFlowNode) => copies?.has(node.id) ? { ...node, id: copies.get(node.id)! } : node
  commitCanvasNodeDragStop({
    ...input, duplicate: Boolean(copies), draggedNode: withCopyId(input.draggedNode), draggedNodes: input.draggedNodes.map(withCopyId),
  })
  if (displaced) withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID(), suppressUndoBarriers: true },
    () => input.frameMembership.commitMembership(copies ? resolved : undefined))
  else input.frameMembership.cancelPreview()
  if (previews.size) input.restoreFlowNodes()
  previews.clear()
  restoreCanvasDragKernelOwnership(input.flowStore)
}

/** Route React Flow node changes to kernel drag draft, keyboard move commit, or disowned restore. */
export function dispatchCanvasFlowNodesChange(input: {
  changeset: Iterable<NodeChange<GenerationFlowNode>>
  duplicateDragIds: ReadonlyMap<string, string>
  dragging: boolean
  readOnly: boolean
  keyboardMoveScope: ReadonlySet<string> | null
  flowStore: Parameters<typeof applyCanvasDragKernelPositionChanges>[0] & Parameters<typeof restoreDisownedKernelPositions>[0]
  selectNodes: (nodeIds: string[]) => void
}): void {
  const raw = [...input.changeset]
  const changes = input.duplicateDragIds.size
    ? raw.map((change) => (change.type === 'position' && input.duplicateDragIds.has(change.id)
      ? { ...change, id: input.duplicateDragIds.get(change.id)! } : change))
    : raw
  const positionChanges = collectFlowPositionChanges(changes)
  if (positionChanges.length && input.dragging) {
    applyCanvasDragKernelPositionChanges(input.flowStore, changes)
  } else if (positionChanges.length && !commitCanvasKeyboardPositions(positionChanges, !input.readOnly && isKeyboardMoveBatch(positionChanges, input.keyboardMoveScope))) {
    restoreDisownedKernelPositions(input.flowStore, positionChanges)
  }
  const nextSelection = nextSelectionFromFlowChanges(changes, useGenerationCanvasStore.getState().selectedNodeIds)
  if (nextSelection) input.selectNodes(nextSelection)
}
