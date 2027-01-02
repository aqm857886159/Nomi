import { markStoryboardOverrides, overriddenShotFields } from '../model/storyboardOverrides'
import { createEdgeId, createGenerationNode, removeNodes, upsertNode } from '../model/graphOps'
import { normalizeParameterEdges } from '../model/parameterReferenceSlots'
import { occupiedSize, resolveAspectUpdates, resolveInsertionPosition } from './resolveInsertionPosition'
import { makeRoomForGrownResult } from './makeRoomForGrownResult'
import { readCanvasView, stageCanvasRect, visibleCanvasRect, visibleInsertionBounds, visibleInsertionPoints } from './canvasVisibleArea'
import { createCanvasTidyActions } from './canvasTidyActions'
import { applyBatchNodeMovesWithWholeGroups } from './canvasGroupMoveActions'
import { getDefaultCategoryForNodeKind, type GenerationCanvasNode, type NodeGroup, type TiptapDocJson } from '../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { resultIdentity, setNodeMainResultPatch } from '../model/nodeResultLifecycle'
import { assignClonedShotIndexes, backfillShotIndexes, changesShotIdentity, isShotNumberedNode, nextShotIndex } from '../model/shotNumbering'
import { textNodeBody, tiptapDocFromPlainText } from '../../../../electron/shared/canvas/textNodeBody'
import { buildCanvasNode } from '../../../../electron/shared/canvas/canvasNodeFactory'
import { RENDERER_NODE_FACTORY_DEPS } from './rendererNodeFactoryDeps'
import { CLIPBOARD_OFFSET, createNodeId } from './canvasIds'
import { bumpPersistRevision, isCategoryId, shouldEmitCanvasMutation, shouldPersistCanvasMutation } from './canvasGuards'
import { getHistoryFlags, getActiveCanvasEditPosition, getUndoJournalGeneration, pushUndoSnapshot, sealUndoStep } from '../events/canvasPatchHistory'
import { getActiveCanvasGestureContext } from '../events/canvasGestureContext'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { reconcilePrimaryChange, reconcileTimelineForDeletedNodes } from './canvasTimelineBridge'
import { isLiveRun } from './runRecordHelpers'
import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'
import i18n from '../../../i18n'
import { canvasPluginRegistry } from '../plugins/defaultCanvasPluginRegistry'
import { captureCanvasWorkflowTemplate, instantiateCanvasWorkflowTemplate } from '../plugins/canvasWorkflowTemplates'
import { emitProductionCanvasSignal } from '../../production/productionCanvasSignals'
import { appendAdmittedEdges, reportSkippedEdges, type AppendedEdges } from './canvasEdgeWrite'

/**
 * Shared deletion boundary: only groups made empty by this node deletion are removed.
 * A user-created empty group has no deleted member and therefore remains intact.
 * `events` = 这一删要记进日志的三件事：空掉的组、节点本身、少了成员的组。删节点的入口都用这一份，漏不了哪一件。
 */
export function removeGroupsEmptiedByNodeDeletion(groups: readonly NodeGroup[], removedNodeIds: readonly string[]) {
  const removed = new Set(removedNodeIds)
  const touched = new Set(groups.filter((group) => group.nodeIds.some((nodeId) => removed.has(nodeId))).map((group) => group.id))
  const nextGroups = groups
    .map((group) => ({ ...group, nodeIds: group.nodeIds.filter((nodeId) => !removed.has(nodeId)) }))
    .filter((group) => group.nodeIds.length > 0 || !touched.has(group.id))
  const surviving = new Map(nextGroups.map((group) => [group.id, group]))
  return {
    groups: nextGroups,
    events: [
      ...[...touched].filter((groupId) => !surviving.has(groupId)).map((groupId) => ({ type: 'canvas.group.removed', payload: { groupId, releasedNodeIds: [] } })),
      ...removedNodeIds.map((nodeId) => ({ type: 'canvas.node.removed', payload: { nodeId } })),
      ...nextGroups.filter((group) => touched.has(group.id)).map((group) => ({ type: 'canvas.group.updated', payload: { group } })),
    ],
  }
}

// 编辑突发(burst)粒度的撤销点:提示词/参数是逐键连续写入,原先完全不打 barrier →
// Cmd+Z 一撤直接跳回上一个结构操作,把整段输入连带丢掉(「回退不到我之前的地方」,
// 2026-06-12 用户复现)。同一节点的连续编辑算一步;换节点或停顿 >3s 开新一步。
const EDIT_BURST_WINDOW_MS = 3000
let lastEditBurst: { nodeId: string; at: number; generation: number; position?: number } | undefined

function pushEditBurstBarrier(nodeId: string, state: Parameters<typeof pushUndoSnapshot>[0]): void {
  // Agent edits/compensation own a transaction barrier. They must not start or
  // prolong a user's typing burst and swallow the next manual edit's Undo.
  if (getActiveCanvasGestureContext()?.suppressUndoBarriers) return
  const now = Date.now()
  const generation = getUndoJournalGeneration()
  const position = getActiveCanvasEditPosition()
  if (!lastEditBurst || position === undefined || lastEditBurst.position !== position || lastEditBurst.generation !== generation
      || lastEditBurst.nodeId !== nodeId || now - lastEditBurst.at > EDIT_BURST_WINDOW_MS) pushUndoSnapshot(state)
  lastEditBurst = { nodeId, at: now, generation, position: getActiveCanvasEditPosition() }
}

// 只有补偿可以还原成「从未有过文档」。事件层把 undefined 编为删键，手动清空仍写入空文档。
const createBodyActions: CanvasSliceCreator<Pick<CanvasNodeActions, 'writeNodeBody' | 'restoreNodeBody'>> = (set, get) => {
  function commitBody(nodeId: string, contentJson: TiptapDocJson | undefined, options?: Parameters<CanvasNodeActions['writeNodeBody']>[2]) {
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing) return
    if (options?.undoPoint) pushUndoSnapshot(get())
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      if (contentJson === undefined) delete node.contentJson
      else node.contentJson = contentJson
      const rewriting = options?.mapping && node.runs?.find(isLiveRun)?.writing
      if (rewriting && typeof rewriting.into === 'object') {
        const { from, to, text } = rewriting.into
        rewriting.into = { from: options.mapping!.map(from, 1), to: options.mapping!.map(to, -1), text }
      }
      if (shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
      if (options?.undoPoint) Object.assign(state, getHistoryFlags())
    })
    if (shouldEmitCanvasMutation(options)) {
      emitCanvasGesture([{ type: 'canvas.node.updated', payload: { nodeId, patch: { contentJson } } }])
    }
  }
  return {
    writeNodeBody: (nodeId, doc, options) => commitBody(nodeId, doc, options),
    restoreNodeBody: (nodeId, doc) => commitBody(nodeId, doc ?? undefined),
  }
}

export const createCanvasNodeActions: CanvasSliceCreator<CanvasNodeActions> = (set, get, store) => ({
  addNode: (input) => get().addNodes([input])[0]!,
  addNodes: (inputs) => {
    if (inputs.length === 0) return []
    const currentState = get()
    for (const input of inputs) {
      if (input.typeId && !canvasPluginRegistry.resolve(input.typeId)) {
        throw new Error(`canvas plugin node is not registered: ${input.typeId}`)
      }
      if (input.pluginState && input.typeId !== input.pluginState.typeId) {
        throw new Error('canvas plugin node state type does not match node type')
      }
    }
    const accumulated: GenerationCanvasNode[] = [...currentState.nodes]
    const siblingsByCategory = new Map<string, GenerationCanvasNode[]>()
    const getSiblings = (categoryId: string): GenerationCanvasNode[] => {
      const key = categoryId || 'shots'
      let list = siblingsByCategory.get(key)
      if (!list) {
        list = currentState.nodes.filter((node) => (node.categoryId || 'shots') === key)
        siblingsByCategory.set(key, list)
      }
      return list
    }
    let cachedView: ReturnType<typeof readCanvasView> | undefined
    const getView = () => (cachedView ??= readCanvasView())
    const created: GenerationCanvasNode[] = []
    let lastSelectableId: string | null = null

    for (const input of inputs) {
      const categoryId = isCategoryId(input.categoryId) ? input.categoryId : getDefaultCategoryForNodeKind(input.kind)
      const nextNode = buildCanvasNode(
        {
          kind: input.kind,
          title: input.title,
          prompt: input.prompt,
          x: input.position?.x,
          y: input.position?.y,
          categoryId,
          ...(input.meta ? { meta: input.meta } : {}),
          ...(input.size ? { size: input.size } : {}),
        },
        accumulated,
        RENDERER_NODE_FACTORY_DEPS,
      ) as GenerationCanvasNode
      const siblings = getSiblings(categoryId)
      if (!(input.exactPosition && input.position)) {
        const view = getView()
        const landing = input.position ? null : visibleInsertionPoints(categoryId, nextNode, view)
        const requested = input.position ?? landing?.base ?? { x: 120, y: 360 }
        if (!input.position) nextNode.position = requested
        const size = occupiedSize(nextNode)
        const area = visibleCanvasRect(categoryId, view)
        const autoSelected = !input.position && input.select !== false
        const bounds = autoSelected
          ? visibleInsertionBounds(categoryId, nextNode, size, area, view)
          : { area, areaSize: undefined }
        const stageArea = autoSelected ? stageCanvasRect(categoryId, view) : null
        nextNode.position = resolveInsertionPosition(
          nextNode, requested, siblings, 6, bounds.area, bounds.areaSize, stageArea, area,
          autoSelected ? landing?.preferred : undefined,
        )
      }
      if (input.typeId) nextNode.typeId = input.typeId
      if (input.pluginState) nextNode.pluginState = input.pluginState
      if (input.initialResult) {
        nextNode.result = input.initialResult
        nextNode.history = [input.initialResult]
        nextNode.status = 'success'
      }
      accumulated.push(nextNode)
      siblings.push(nextNode)
      created.push(nextNode)
      if (input.select !== false) lastSelectableId = nextNode.id
    }

    pushUndoSnapshot(currentState)
    set((state) => {
      let nextNodes = state.nodes
      for (const nextNode of created) nextNodes = upsertNode(nextNodes, nextNode)
      state.nodes = nextNodes
      if (lastSelectableId !== null) state.selectedNodeIds = [lastSelectableId]
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture(created.map((node) => ({ type: 'canvas.node.added', payload: { node } })))
    return created
  },
  commitPersistedChange: () => {
    set((state) => {
      bumpPersistRevision(state)
    })
  },
  updateNode: (nodeId, patch, options) => {
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing) return
    if (!options?.origin && options?.history !== false) patch = markStoryboardOverrides(existing, patch)
    if (patch.meta) {
      patch = resolveAspectUpdates(get().nodes, [{ nodeId, patch }])[0].patch
    }
    const identityChanged = changesShotIdentity(existing, patch)
    // 用户态内容与插件 envelope 编辑按统一撤销边界落点；状态机等运行态 patch 不打。
    // 插件只能通过这个 action 请求 state patch，因此不会产生绕过 undo 的第二条写路径。
    if (options?.history !== false && ('prompt' in patch || 'meta' in patch || 'title' in patch)) {
      pushEditBurstBarrier(nodeId, get())
    } else if (options?.history !== false && 'pluginState' in patch) {
      pushUndoSnapshot(get())
    }
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      const declarationChanged = 'meta' in patch && node.meta?.parameterReferenceSlots !== patch.meta?.parameterReferenceSlots
      Object.assign(node, patch)
      if (identityChanged) state.nodes = backfillShotIndexes(state.nodes).nodes
      if (declarationChanged) state.edges = normalizeParameterEdges(state.nodes, state.edges)
      if (shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
    })
    if (shouldEmitCanvasMutation(options)) {
      if (options?.origin === 'runtime') {
        emitCanvasGesture([{ type: 'canvas.node.run-updated', payload: { node: get().nodes.find((candidate) => candidate.id === nodeId) } }], { source: 'runtime' })
      } else if (identityChanged) {
        const { nodes, edges, groups } = get()
        emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: { nodes, edges, groups } } }])
      } else {
        emitCanvasGesture([{ type: 'canvas.node.updated', payload: { nodeId, patch } }])
      }
    }
    // 量到媒体尺寸（不是他的编辑）：卡可能这会儿才长高。
    if (options?.history === false && 'meta' in patch) makeRoomForGrownResult(set, get, existing)
  },
  updateNodes: (updates) => {
    const currentState = get()
    const existingIds = new Set(currentState.nodes.map((node) => node.id))
    const applicable = resolveAspectUpdates(currentState.nodes, updates
      .filter(update => existingIds.has(update.nodeId))
      .map(update => ({
        ...update,
        patch: markStoryboardOverrides(currentState.nodes.find(node => node.id === update.nodeId)!, update.patch),
      })))
    if (applicable.length === 0) return
    const identityChanged = applicable.some(({ nodeId, patch }) => changesShotIdentity(currentState.nodes.find(node => node.id === nodeId)!, patch))
    pushUndoSnapshot(currentState)
    set((state) => {
      const nodesById = new Map(state.nodes.map((node) => [node.id, node]))
      let declarationChanged = false
      for (const { nodeId, patch } of applicable) {
        const node = nodesById.get(nodeId)!
        if ('meta' in patch && node.meta?.parameterReferenceSlots !== patch.meta?.parameterReferenceSlots) declarationChanged = true
        Object.assign(node, patch)
      }
      if (identityChanged) state.nodes = backfillShotIndexes(state.nodes).nodes
      if (declarationChanged) state.edges = normalizeParameterEdges(state.nodes, state.edges)
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    if (identityChanged) {
      // Repair runs once on the batch's final state. Replaying individual intermediate
      // patches could consume a number before another patch releases it (number swaps).
      const { nodes, edges, groups } = get()
      emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: { nodes, edges, groups } } }])
    } else {
      emitCanvasGesture(applicable.map(({ nodeId, patch }) => ({ type: 'canvas.node.updated', payload: { nodeId, patch } })))
    }
  },
  updateNodePrompt: (nodeId, prompt, promptOverridden) => {
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing) return
    const patch = markStoryboardOverrides(existing, { prompt })
    if (promptOverridden !== undefined) {
      const fields = overriddenShotFields(existing).filter(field => field !== 'prompt')
      if (promptOverridden) fields.push('prompt')
      patch.meta = { ...existing.meta, overriddenFields: fields }
    }
    pushEditBurstBarrier(nodeId, get())
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      Object.assign(node, patch)
      bumpPersistRevision(state)
    })
    emitCanvasGesture([
      { type: 'canvas.node.prompt-changed', payload: { nodeId, prompt } },
      ...(patch.meta ? [{ type: 'canvas.node.updated' as const, payload: { nodeId, patch: { meta: patch.meta } } }] : []),
    ])
  },
  setNodeResultStackOpen: (nodeId, open, side) => {
    const existing = get().nodes.find((node) => node.id === nodeId)
    if (!existing || Boolean(existing.resultStackOpen) === open) return
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.resultStackOpen = open
      if (open && side) node.resultStackSide = side
      else delete node.resultStackSide
    })
  },
  setNodeMainResult: (nodeId, identity, meta, dimensions) => {
    const existing = get().nodes.find((node) => node.id === nodeId)
    if (!existing || (existing.result && resultIdentity(existing.result) === identity)) return
    const lifecycle = setNodeMainResultPatch(existing, identity)
    if (!lifecycle) return
    const patch: Partial<GenerationCanvasNode> = { ...lifecycle, ...(meta ? { meta } : {}) }
    const selected = pushUndoSnapshot(get())
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      Object.assign(node, patch)
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([{ type: 'canvas.node.updated', payload: { nodeId, patch } }])
    if (lifecycle.result) reconcilePrimaryChange(nodeId, lifecycle.result, { selected, ...(dimensions ? { media: { dimensions } } : {}) })
    sealUndoStep(selected)
  },
  ...createBodyActions(set, get, store),
  setNodeText: (nodeId, text, mode = 'replace') => {
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing) return
    const added = tiptapDocFromPlainText(text)
    const prior = mode === 'append' ? textNodeBody(existing) : ''
    const kept = prior ? (existing.contentJson ?? tiptapDocFromPlainText(prior)).content ?? [] : []
    get().writeNodeBody(nodeId, { type: 'doc', content: [...kept, ...(added.content ?? [])] }, { undoPoint: true })
  },
  moveNode: (nodeId, position, options) => {
    // 守卫上移到 set 外(影子日志要与真实变更同真值;语义与原内嵌守卫等价)
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing || (existing.position.x === position.x && existing.position.y === position.y)) return
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.position = position
      if (shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
    })
    if (shouldEmitCanvasMutation(options)) {
      emitCanvasGesture([{ type: 'canvas.node.moved', payload: { nodeId, position } }])
    }
  },
  moveNodes: (updates, options) => {
    if (!updates.length) return
    let movedNodeIds!: Set<string>
    let updatedGroupIds!: Set<string>
    set((state) => {
      const result = applyBatchNodeMovesWithWholeGroups(state, updates)
      // 只把 ID 带出 Immer 草稿，事件统一读取提交后的坐标和组。
      movedNodeIds = result.movedNodeIds
      updatedGroupIds = new Set(result.updatedGroups.map(group => group.id))
      if (movedNodeIds.size && shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
    })
    if (!movedNodeIds.size || !shouldEmitCanvasMutation(options)) return
    const post = get()
    emitCanvasGesture([
      ...post.nodes.filter(node => movedNodeIds.has(node.id))
        .map(node => ({ type: 'canvas.node.moved', payload: { nodeId: node.id, position: node.position } })),
      ...post.groups.filter(group => updatedGroupIds.has(group.id))
        .map(group => ({ type: 'canvas.group.updated', payload: { group } })),
    ])
  },
  moveSelectedNodes: (delta, options) => {
    const state = get()
    if (!state.selectedNodeIds.length || (delta.x === 0 && delta.y === 0)) return
    const selected = new Set(state.selectedNodeIds)
    const updates = state.nodes.filter(node => selected.has(node.id)).map(node => ({
      nodeId: node.id,
      position: {
        x: Math.round(node.position.x + delta.x),
        y: Math.round(node.position.y + delta.y),
      },
    }))
    state.moveNodes(updates, options)
  },
  ...createCanvasTidyActions(set, get, store),
  deleteSelectedNodes: () => {
    const currentState = get()
    if (!currentState.selectedNodeIds.length) return
    const removedIds = [...currentState.selectedNodeIds]
    const removedNodes = currentState.nodes.filter((node) => removedIds.includes(node.id))
    // 成员被整框选中 = 框被选中（点框选中的就是它的全部成员；画布浮条的「已选 N 组」也按这个判据数）。
    // 删这样的选区时框一起走——否则留下一个删不掉的空框（2026-09-22 用户：「编组框删不掉」）。
    // 只删了部分成员时框照留：那是在框里删东西，不是删框。
    const { groups: nextGroups, events } = removeGroupsEmptiedByNodeDeletion(currentState.groups, removedIds)
    pushUndoSnapshot(currentState)
    set((state) => {
      const next = removeNodes(state.nodes, state.edges, state.selectedNodeIds)
      state.nodes = next.nodes
      state.edges = next.edges
      state.selectedNodeIds = []
      state.groups = nextGroups
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture(events)
    emitProductionCanvasSignal({ kind: 'detach', projectId: get().projectId, nodes: removedNodes })
    reconcileTimelineForDeletedNodes(removedIds)
  },
  selectNode: (nodeId, additive = false) => {
    set((state) => {
      if (!additive) {
        state.selectedNodeIds = [nodeId]
        return
      }
      const nextIds = state.selectedNodeIds.includes(nodeId)
        ? state.selectedNodeIds.filter((id) => id !== nodeId)
        : [...state.selectedNodeIds, nodeId]
      state.selectedNodeIds = nextIds
    })
  },
  selectNodes: (nodeIds) => {
    set((state) => {
      const existing = new Set(state.nodes.map((node) => node.id))
      const seen = new Set<string>()
      state.selectedNodeIds = nodeIds.filter((nodeId) => {
        if (!existing.has(nodeId) || seen.has(nodeId)) return false
        seen.add(nodeId)
        return true
      })
    })
  },
  clearSelection: () => {
    // 已经是「空选区 + 无待连」时直接返回：点空白是高频动作（现在拖画布也走这条路），
    // 每次都 set 会造出新的 selectedNodeIds 数组，把「选区变了」的信号广播给每个订阅者
    // （节点选择器、边层 memo…）——明明什么都没变。幂等守卫放在 store 这层，所有入口通吃。
    const state = get()
    if (state.selectedNodeIds.length === 0 && state.pendingConnectionSourceId === '') return
    set({ selectedNodeIds: [], pendingConnectionSourceId: '', pendingConnectionSourceSide: 'right' })
  },
  // v0.7.5: 全选当前分类的所有节点（如果传 categoryId 则限定，否则全选画布所有节点）
  selectAllNodes: (categoryId?: string) => {
    set((state) => {
      const ids = state.nodes
        .filter((n) => !categoryId || (n.categoryId || 'shots') === categoryId)
        .map((n) => n.id)
      state.selectedNodeIds = ids
    })
  },
  duplicateNodeForRegeneration: (nodeId) => {
    const state = get()
    const node = state.nodes.find((candidate) => candidate.id === nodeId)
    if (!node) return null
    // 变体落点经同分类避让 + 可见空地约束（与 addNodes 同一套视口量尺）：优先落源卡右下，避免压住底部按钮或飞到屏外左下。
    const categoryId = node.categoryId || 'shots'
    const dupSiblings = state.nodes.filter((candidate) => (candidate.categoryId || 'shots') === categoryId)
    const view = readCanvasView()
    const area = visibleCanvasRect(categoryId, view)
    const size = occupiedSize(node)
    const bounds = area ? visibleInsertionBounds(categoryId, node, size, area, view) : { area: null, areaSize: undefined }
    const stageArea = area ? stageCanvasRect(categoryId, view) : null
    const rawPreferred = { x: node.position.x + 40, y: node.position.y + 40 }
    const preferredDupPosition = bounds.area
      ? {
          x: Math.max(bounds.area.x, Math.min(rawPreferred.x, bounds.area.x + Math.max(0, bounds.area.width - size.width))),
          y: Math.max(bounds.area.y, Math.min(rawPreferred.y, bounds.area.y + Math.max(0, bounds.area.height - size.height))),
        }
      : rawPreferred
    let dupPosition = resolveInsertionPosition(
      node, preferredDupPosition, dupSiblings, 6, bounds.area, bounds.areaSize, stageArea, area,
    )
    // Keep a duplicate in the usable canvas when the first free spiral slot
    // happens to be above/left of the origin. The below-source fallback still
    // goes through the shared collision resolver and preserves spacing.
    if (!area && (dupPosition.x < 0 || dupPosition.y < 0)) {
      dupPosition = resolveInsertionPosition(node, { x: node.position.x, y: node.position.y + resolveNodeVisualSize(node).height + 48 }, dupSiblings)
    }
    const nextNode = createGenerationNode({
      id: createNodeId(),
      kind: node.kind,
      title: node.title,
      prompt: node.prompt,
      x: dupPosition.x,
      y: dupPosition.y,
    })
    const copiedNode: GenerationCanvasNode = {
      ...nextNode,
      history: [],
      references: structuredClone(node.references ?? []),
      meta: structuredClone(node.meta ?? {}),
      size: node.size ? { ...node.size } : nextNode.size,
      prompt: node.prompt || '',
      categoryId: node.categoryId,
      groupId: node.groupId,
      derivedFrom: node.id,
      runs: [],
      status: 'idle',
      // 变体是新身份：领自己的镜头编号，不继承原节点的号。
      ...(isShotNumberedNode(node) ? { shotIndex: nextShotIndex(state.nodes) } : {}),
    }
    const incomingEdges = state.edges
      .filter((edge) => edge.target === nodeId)
      .map((edge, index) => ({
        ...structuredClone(edge),
        id: createEdgeId(edge.source, copiedNode.id, index),
        target: copiedNode.id,
      }))
    pushUndoSnapshot(state)
    let landed: AppendedEdges = { added: [], rejected: [] }
    set((current) => {
      current.nodes.push(copiedNode)
      landed = appendAdmittedEdges(current, incomingEdges)
      if (copiedNode.groupId) {
        const group = current.groups.find((candidate) => candidate.id === copiedNode.groupId)
        if (group && !group.nodeIds.includes(copiedNode.id)) {
          group.nodeIds.push(copiedNode.id)
          group.updatedAt = Date.now()
        }
      }
      current.selectedNodeIds = [copiedNode.id]
      bumpPersistRevision(current)
      Object.assign(current, getHistoryFlags())
    })
    // 一笔手势写完新节点、继承的入边与组成员变化；旧产物/运行态不进入变体。
    const touchedGroup = copiedNode.groupId ? get().groups.find((group) => group.id === copiedNode.groupId) : undefined
    emitCanvasGesture([
      { type: 'canvas.node.added', payload: { node: copiedNode } },
      ...landed.added.map((edge) => ({ type: 'canvas.edge.added' as const, payload: { edge } })),
      ...(touchedGroup ? [{ type: 'canvas.group.updated', payload: { group: touchedGroup } }] : []),
    ])
    reportSkippedEdges(landed.rejected, state.projectId)
    return copiedNode
  },
  reassignNodeCategory: (nodeId, categoryId) => {
    const id = String(categoryId || '').trim()
    if (!isCategoryId(id)) return
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing || existing.categoryId === id) return
    // 完整 patch（分类 + 编号跟随）：store 变更与发出的事件用同一份，否则 replay≢store
    // （编号变更不入事件，重放出残留 shotIndex——S5-a 安全网抓出的真分叉）。
    // 编号跟随分镜成员身份：离开分镜清号（patch 用 null=删除信号），进入分镜领新号
    // （不复用旧号——旧号可能已被后续节点顶替语义）。
    const willBeShotNumbered = isShotNumberedNode({ ...existing, categoryId: id })
    const patch: Record<string, unknown> = { categoryId: id }
    if (willBeShotNumbered) {
      patch.shotIndex = nextShotIndex(get().nodes)
    } else if (typeof existing.shotIndex === 'number') {
      patch.shotIndex = null
    }
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.categoryId = id
      if (willBeShotNumbered) {
        node.shotIndex = patch.shotIndex as number
      } else if (typeof node.shotIndex === 'number') {
        delete node.shotIndex
      }
      bumpPersistRevision(state)
    })
    emitCanvasGesture([{ type: 'canvas.node.updated', payload: { nodeId, patch } }])
  },
  copyNodeToCategory: (nodeId, categoryId) => {
    const id = String(categoryId || '').trim()
    if (!isCategoryId(id)) return null
    const source = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!source) return null
    const { id: _sourceId, categoryId: _sourceCategoryId, groupId: _sourceGroupId, shotIndex: _sourceShotIndex, ...rest } = source
    // 副本落进目标分类：默认 +OFFSET，再拿目标分类已有卡避让（目标分类可能已塞满，
    // 固定偏移会直接压上去）。比同分类——目标分类 id，不是源分类。
    const copySiblings = get().nodes.filter((candidate) => (candidate.categoryId || 'shots') === (id || 'shots'))
    const copyPosition = resolveInsertionPosition(
      source,
      { x: source.position.x + CLIPBOARD_OFFSET, y: source.position.y + CLIPBOARD_OFFSET },
      copySiblings,
    )
    const copiedNode: GenerationCanvasNode = {
      ...rest,
      id: createNodeId(),
      title: source.title ? i18n.t('generationCommon.whiteboard.copyName', { name: source.title }) : source.title,
      position: copyPosition,
      categoryId: id,
      // 跨分类副本是新身份：落分镜则领新号，不复制原号（编号唯一）。
      ...(isShotNumberedNode({ ...source, categoryId: id })
        ? { shotIndex: nextShotIndex(get().nodes) }
        : {}),
      derivedFrom: source.id,
      references: source.references ? [...source.references] : undefined,
      history: source.history ? [...source.history] : undefined,
      runs: source.runs ? [...source.runs] : undefined,
      meta: source.meta ? { ...source.meta } : undefined,
      size: source.size ? { ...source.size } : source.size,
    }
    pushUndoSnapshot(get())
    set((state) => {
      state.nodes.push(copiedNode)
      state.selectedNodeIds = [copiedNode.id]
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([{ type: 'canvas.node.added', payload: { node: copiedNode } }])
    return copiedNode
  },
  deleteNode: (nodeId) => {
    const current = get()
    if (!current.nodes.some((candidate) => candidate.id === nodeId)) return
    const removedNode = current.nodes.find((candidate) => candidate.id === nodeId)
    const { groups: nextGroups, events } = removeGroupsEmptiedByNodeDeletion(current.groups, [nodeId])
    pushUndoSnapshot(current)
    set((state) => {
      const next = removeNodes(state.nodes, state.edges, [nodeId])
      state.nodes = next.nodes
      state.edges = next.edges
      state.groups = nextGroups
      state.selectedNodeIds = state.selectedNodeIds.filter((candidateNodeId) => candidateNodeId !== nodeId)
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture(events)
    if (removedNode) emitProductionCanvasSignal({ kind: 'detach', projectId: get().projectId, nodes: [removedNode] })
    reconcileTimelineForDeletedNodes([nodeId])
  },
  saveSelectedAsWorkflowTemplate: (name) => {
    const currentState = get()
    const template = captureCanvasWorkflowTemplate(
      currentState.nodes,
      currentState.edges,
      currentState.selectedNodeIds,
      name || '',
      `workflow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      currentState.groups,
    )
    if (!template) return null
    set((state) => {
      state.workflowTemplates = [...state.workflowTemplates, template]
      bumpPersistRevision(state)
    })
    return template
  },
  instantiateWorkflowTemplate: (templateId, position) => {
    const template = get().workflowTemplates.find((candidate) => candidate.id === templateId)
    if (!template) return []
    return get().instantiateWorkflowTemplateSnapshot(template, position)
  },
  instantiateWorkflowTemplateSnapshot: (template, position) => {
    const currentState = get()
    const instantiated = instantiateCanvasWorkflowTemplate(template, position, createNodeId, createEdgeId)
    if (!instantiated.nodes.length) return []
    instantiated.nodes = assignClonedShotIndexes(currentState.nodes, instantiated.nodes)
    pushUndoSnapshot(currentState)
    let landedTemplateEdges: AppendedEdges = { added: [], rejected: [] }
    set((state) => {
      state.nodes = [...state.nodes, ...instantiated.nodes]
      landedTemplateEdges = appendAdmittedEdges(state, instantiated.edges)
      state.groups = [...state.groups, ...instantiated.groups]
      state.selectedNodeIds = instantiated.nodes.map((node) => node.id)
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([
      ...instantiated.nodes.map((node) => ({ type: 'canvas.node.added' as const, payload: { node } })),
      ...landedTemplateEdges.added.map((edge) => ({ type: 'canvas.edge.added' as const, payload: { edge } })),
      ...instantiated.groups.map((group) => ({ type: 'canvas.group.created' as const, payload: { group } })),
    ])
    reportSkippedEdges(landedTemplateEdges.rejected, currentState.projectId)
    return instantiated.nodes
  },
})
