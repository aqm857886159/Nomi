import { declareStoreLifetime } from '../../project/storeLifetime'
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { subscribeWithSelector } from 'zustand/middleware'
import { removeNodes } from '../model/graphOps'
import { bumpPersistRevision, stripEphemeralNodeViewState, stripEphemeralTemplateViewState } from './canvasGuards'
import { bindCanvasHistoryDocument, getHistoryFlags, pushUndoSnapshot } from '../events/canvasPatchHistory'
import {
  buildSelectedClipboard,
  cloneClipboardPayload,
  getClipboard,
  setClipboard,
} from './canvasClipboard'
import { resolveGroupInsertionDelta } from './resolveInsertionPosition'
import { createDefaultGenerationCanvasSnapshot } from './generationCanvasDefaults'
import { assignClonedShotIndexes } from '../model/shotNumbering'
import { composerCanvasPlacement } from '../nodes/composerCanvasPlacement'
import { nodeHasGenerationComposer } from '../nodes/resolveRenderKind'
import { CANVAS_FOCUS_PADDING } from '../reactFlow/focusViewportRecovery'
import { placementOrigin } from '../model/canvasPlacement'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { emitCanvasGesture, onAfterCanvasGesture } from '../events/canvasEventEmitter'
import { withCanvasWriteBoundary } from '../events/canvasWriteBoundary'
import type { GenerationCanvasState } from './canvasStoreTypes'
import { createCanvasNodeActions, removeGroupsEmptiedByNodeDeletion } from './canvasNodeActions'
import { createCanvasGraphActions } from './canvasGraphActions'
import { createCanvasRunActions } from './canvasRunActions'
import { createCanvasDocumentActions, isCanvasDocumentRestore, settleRewind } from './canvasDocumentCommit'
import { reseedChangedFirstFrames } from './canvasConnectDerivations'
import { forgetUnfitModeChoices } from './canvasModeChoiceForget'
import { reconcileTimelineForDeletedNodes } from './canvasTimelineBridge'
import { appendAdmittedEdges, reportSkippedEdges, type AppendedEdges } from './canvasEdgeWrite'
import { assertProductionCanvasProjectIdentity, emitProductionCanvasSignal } from '../../production/productionCanvasSignals'

/**
 * 复制类动作（拖动复制 / Cmd+D）借用剪贴板走 pasteNodes，这样复制与粘贴只有一条落地路径；
 * 借完必须还——用户刚 ⌘C 的内容不能被一次复制悄悄换掉。
 */
function pasteThroughBorrowedClipboard<T>(payload: NonNullable<ReturnType<typeof getClipboard>>, run: () => T): T {
  const previousClipboard = getClipboard()
  try {
    setClipboard(payload)
    return run()
  } finally {
    setClipboard(previousClipboard)
  }
}

export const useGenerationCanvasStore = create<GenerationCanvasState>()(subscribeWithSelector(immer((set, get, store) => withCanvasWriteBoundary({
  isReady: false,
  projectId: null,
  persistRevision: 0,
  // 初始画布走默认快照单一真相源（勿再内联一份节点/边，见审计 A4）。
  ...createDefaultGenerationCanvasSnapshot(),
  unreadCanvasContent: null,
  workflowTemplates: [],
  selectedNodeIds: [],
  pendingConnectionSourceId: '',
  pendingConnectionSourceSide: 'right',
  pendingConnectionSourceKind: 'node',
  generationAiDraft: '',
  generationAiMessages: [],
  generationAiCollapsed: true,
  canUndo: false,
  canRedo: false,
  hasClipboard: false,
  heldNodeOutcomes: {},
  captureHistory: () => {
    pushUndoSnapshot(get())
    set((state) => {
      Object.assign(state, getHistoryFlags())
    })
  },
  setGenerationAiDraft: (generationAiDraft) => {
    set({ generationAiDraft })
  },
  setGenerationAiMessages: (messages) => {
    set((state) => {
      state.generationAiMessages = typeof messages === 'function' ? messages(state.generationAiMessages) : messages
    })
  },
  setGenerationAiCollapsed: (generationAiCollapsed) => {
    set({ generationAiCollapsed })
  },
  resetGenerationAiConversation: () => {
    set({ generationAiDraft: '', generationAiMessages: [] })
  },
  duplicateNodesForDrag: (nodeIds) => {
    const payload = buildSelectedClipboard({ ...get(), selectedNodeIds: nodeIds })
    if (!payload) return new Map()
    return pasteThroughBorrowedClipboard(payload, () => {
      get().pasteNodes({ x: Math.min(...payload.nodes.map((node) => node.position.x)), y: Math.min(...payload.nodes.map((node) => node.position.y)) })
      const copies = get().selectedNodeIds
      const mapping = new Map(payload.nodes.map((node, index) => [node.id, copies[index]]))
      for (const original of payload.nodes) get().moveNode(mapping.get(original.id)!, original.position)
      return mapping
    })
  },
  duplicateSelectedNodes: () => {
    // Cmd/Ctrl+D：所选节点 + 它们**之间**的边原地偏移复制（LibTV「复制节点和连线」）。
    // 与拖动复制同一套原语：借剪贴板走 pasteNodes（一个撤销点、镜头领新号、整簇避让），用完把用户的 ⌘C 还回去。
    const payload = buildSelectedClipboard(get())
    if (!payload) return
    pasteThroughBorrowedClipboard(payload, () => get().pasteNodes())
  },
  copySelectedNodes: () => {
    const nextClipboard = buildSelectedClipboard(get())
    if (!nextClipboard) return
    setClipboard(nextClipboard)
    set({ hasClipboard: true })
  },
  cutSelectedNodes: () => {
    const currentState = get()
    const nextClipboard = buildSelectedClipboard(currentState)
    if (!nextClipboard) return
    const removedIds = [...currentState.selectedNodeIds]
    const removedNodes = currentState.nodes.filter((node) => removedIds.includes(node.id))
    const { groups: nextGroups, events } = removeGroupsEmptiedByNodeDeletion(currentState.groups, removedIds)
    setClipboard(nextClipboard)
    pushUndoSnapshot(currentState)
    set((state) => {
      const next = removeNodes(state.nodes, state.edges, state.selectedNodeIds)
      state.nodes = next.nodes
      state.edges = next.edges
      state.groups = nextGroups
      state.selectedNodeIds = []
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags(), { hasClipboard: true })
    })
    emitCanvasGesture(events)
    emitProductionCanvasSignal({ kind: 'detach', projectId: currentState.projectId, nodes: removedNodes })
    reconcileTimelineForDeletedNodes(removedIds)
  },
  pasteNodes: (basePosition, anchor, bounds) => {
    const currentState = get()
    const clipboardPayload = getClipboard()
    if (!clipboardPayload) return
    const cloned = cloneClipboardPayload(clipboardPayload)
    if (!cloned.nodes.length) return
    // 粘贴产物是新身份：镜头节点逐个领新编号，不复制原号（编号唯一，审计 A2）。
    const numberedNodes = assignClonedShotIndexes(currentState.nodes, cloned.nodes)
    const sizes = numberedNodes.map(resolveNodeVisualSize)
    const left = Math.min(...numberedNodes.map((node) => node.position.x))
    const top = Math.min(...numberedNodes.map((node) => node.position.y))
    const width = Math.max(...numberedNodes.map((node, i) => node.position.x + sizes[i].width)) - left
    const height = Math.max(...numberedNodes.map((node, i) => node.position.y + sizes[i].height)) - top
    const origin = basePosition && anchor ? placementOrigin({ point: basePosition, anchor }, { width, height }) : basePosition
    const dx = origin ? Math.round(origin.x - left) : 0
    const dy = origin ? Math.round(origin.y - top) : 0
    const positionedNodes = numberedNodes.map((node) => ({
      ...node, position: { x: node.position.x + dx, y: node.position.y + dy },
    }))
    const zoom = bounds && Number.isFinite(bounds.zoom) && bounds.zoom > 0 ? bounds.zoom : 1
    const single = positionedNodes.length === 1 ? positionedNodes[0] : undefined
    const composerWidth = bounds && single && nodeHasGenerationComposer(single.kind)
      ? composerCanvasPlacement(sizes[0], zoom, single.kind === 'text' ? 'match-node' : 'standard').width : 0
    const view = bounds && {
      area: bounds.visibleBounds, visualBounds: { x: left + dx, y: top + dy, width, height },
      overhang: Math.max(0, (composerWidth / zoom - sizes[0].width) / 2), pad: CANVAS_FOCUS_PADDING / zoom,
    }
    // An explicit programmatic origin is used to duplicate under the drag pointer.
    const delta = basePosition && !anchor && !view ? { x: 0, y: 0 }
      : resolveGroupInsertionDelta(positionedNodes, currentState.nodes, view)
    const pastedNodes =
      delta.x === 0 && delta.y === 0
        ? positionedNodes
        : positionedNodes.map((node) => ({
            ...node,
            position: { x: node.position.x + delta.x, y: node.position.y + delta.y },
          }))
    assertProductionCanvasProjectIdentity(currentState.projectId, pastedNodes, 'paste nodes')
    pushUndoSnapshot(currentState)
    let landed: AppendedEdges = { added: [], rejected: [] }
    set((state) => {
      state.nodes = [...state.nodes, ...pastedNodes]
      // 边过连线总闸再落（剪贴板里可能带着旧项目 / 旧规则的非法边）；被拒的不写，节点照常粘贴。
      landed = appendAdmittedEdges(state, cloned.edges)
      state.selectedNodeIds = cloned.selectedNodeIds
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    setClipboard({
      nodes: pastedNodes,
      edges: landed.added,
    })
    emitCanvasGesture([
      ...pastedNodes.map((node) => ({ type: 'canvas.node.added', payload: { node } })),
      ...landed.added.map((edge) => ({ type: 'canvas.edge.added', payload: { edge } })),
    ])
    reportSkippedEdges(landed.rejected, currentState.projectId)
  },
  readSnapshot: () => {
    // 工具/会话视图(agent read_canvas 用,含选区)
    const state = get()
    return {
      nodes: state.nodes,
      edges: state.edges,
      groups: state.groups,
      selectedNodeIds: state.selectedNodeIds,
    }
  },
  readDocumentSnapshot: () => {
    // 持久化视图(S5-b-0 session 摘除):选区与版本叠展态是会话态,不进项目文件(tldraw document/session 分离)
    const state = get()
    const nodes = state.nodes.some((n) => n.resultStackOpen !== undefined || n.resultStackSide !== undefined)
      ? state.nodes.map(stripEphemeralNodeViewState)
      : state.nodes
    const workflowTemplates = state.workflowTemplates.some((tpl) =>
      tpl.nodes.some((entry) => entry.node.resultStackOpen !== undefined || entry.node.resultStackSide !== undefined),
    )
      ? state.workflowTemplates.map(stripEphemeralTemplateViewState)
      : state.workflowTemplates
    return {
      nodes,
      edges: state.edges,
      groups: state.groups,
      workflowTemplates,
    }
  },
  ...createCanvasNodeActions(set, get, store),
  ...createCanvasGraphActions(set, get, store),
  ...createCanvasRunActions(set, get, store),
  ...createCanvasDocumentActions(set, get, store),
}))))

bindCanvasHistoryDocument(useGenerationCanvasStore.getState, (restore, live) =>
  settleRewind(restore, live.nodes, useGenerationCanvasStore.getState().heldNodeOutcomes))

// 输入变了之后方式偏好还算不算数（放不下就忘掉、加多换了方式记一句「已改成」）：放在 store 边界，连线、放图、
// Agent、MCP、删节点都经过这里，不管生成框有没有挂着。装载项目、重放尾巴、撤销 / 重做写进来的是权威状态，不重算（打开老项目不改写存盘）。
// 订阅只记下「这笔手势之前长什么样」；真正的写等这笔手势的事件进了撤销日志再做（onAfterCanvasGesture），
// 于是它落在手势的撤销点之后，⌘Z 和手势一起回去。没发事件的写由微任务兜底。
let settlingInputChanges = false
let graphBeforeInputChanges: Pick<GenerationCanvasState, 'nodes' | 'edges'> | null = null
function settleInputChanges(): void {
  const previous = graphBeforeInputChanges
  if (!previous || settlingInputChanges) return
  graphBeforeInputChanges = null
  const state = useGenerationCanvasStore.getState()
  settlingInputChanges = true
  try {
    forgetUnfitModeChoices(previous, state, (nodeId, meta) => state.updateNode(nodeId, { meta }, { history: false }))
    reseedChangedFirstFrames(previous, useGenerationCanvasStore.getState)
  } finally {
    settlingInputChanges = false
  }
}
useGenerationCanvasStore.subscribe((state, previous) => {
  if (settlingInputChanges) return
  if (isCanvasDocumentRestore()) { graphBeforeInputChanges = null; return }
  if (state.edges === previous.edges && state.nodes === previous.nodes) return
  if (graphBeforeInputChanges) return
  graphBeforeInputChanges = { nodes: previous.nodes, edges: previous.edges }
  queueMicrotask(settleInputChanges)
})
onAfterCanvasGesture(() => {
  settleInputChanges()
  const live = useGenerationCanvasStore.getState()
  const flags = getHistoryFlags()
  if (live.canUndo !== flags.canUndo || live.canRedo !== flags.canRedo) useGenerationCanvasStore.setState(flags)
})

/**
 * C1 寿命声明 + 释放（原来是 `releaseWorkbenchProjectSession.ts` 里那份 10/13 的手写清单）。
 *
 * 三个原来没被清的字段，各有各的理由：
 * - `persistRevision`：落盘计数，进程级。切项目把它归零会让「有没有未保存改动」的判断出错。
 * - `workflowTemplates`：ComfyUI 工作流模板是**装机级**目录数据，不是项目内容。
 * - `pendingConnectionSourceKind`：和它的两个同伴（`...Id` / `...Side`）是一次连线手势的三个
 *   分量，原清单只清了两个——**这正是手写清单的典型漏法**：同一件事的三个字段，漏一个。
 */
declareStoreLifetime({
  store: 'useGenerationCanvasStore',
  fields: {
    persistRevision: 'process',
    workflowTemplates: 'process',
    // 画布内容本体：项目就是它。
    nodes: 'project',
    projectId: 'project',
    edges: 'project',
    groups: 'project',
    unreadCanvasContent: 'project',
    isReady: 'project',
    selectedNodeIds: 'project',
    pendingConnectionSourceId: 'project',
    pendingConnectionSourceSide: 'project',
    pendingConnectionSourceKind: 'project',
    generationAiDraft: 'project',
    generationAiMessages: 'project',
    generationAiCollapsed: 'project',
    canUndo: 'project',
    canRedo: 'project',
    hasClipboard: 'project',
    heldNodeOutcomes: 'project',
  },
  releaseProject: () => {
    const empty = createDefaultGenerationCanvasSnapshot()
    useGenerationCanvasStore.setState({
      isReady: false,
      projectId: null,
      nodes: empty.nodes,
      edges: empty.edges,
      groups: empty.groups,
      unreadCanvasContent: null,
      selectedNodeIds: [],
      pendingConnectionSourceId: '',
      pendingConnectionSourceSide: 'right',
      pendingConnectionSourceKind: 'node',
      generationAiDraft: '',
      generationAiMessages: [],
      generationAiCollapsed: true,
      canUndo: false,
      canRedo: false,
      hasClipboard: false,
      heldNodeOutcomes: {},
    })
  },
})
