// 画布写边界的统一提交口：所有「整图 / 整节点写回」的唯一实现。
//
// 节点对象里混着编辑层（位置、提示词、参数、连线）和事实层（运行态、落地结果、跟主图走的媒体尺寸——钱已经花了）。
// 整写的门有好几扇：撤销 / 重做、外部 MCP 整张写回、放回被删的节点（提案 restore-graph、分镜删行撤销）、
// 放回节点字段（提案 restore-node-fields）、项目装载。以前每扇门各自记得「事实层取此刻的」（#1065 撤销叠回、
// #1072 外部写只取运行态、#1073 撤销日志里的暂存），一门一补，V-1072 又找出一扇没补的。现在只有这里一份规则：
//
//   **编辑层取传进来的，事实层取活的**（electron/shared/canvas/landedNodeFields 的 withLiveNodeFacts /
//   withLiveRunState，主进程盘上外部写用的是同一个函数）；
//   **节点不在时到达的结局**按 nodeId 暂存在 store（heldNodeOutcomes），任何一扇门把节点带回来都在这里自动接上，
//   接上的那一刻记一笔落地（run-updated 带 landed），之后的撤销 / 重做照常叠回。
//
// 撤销 / 重做是唯一允许回退落地字段的门（用户撤「设为主图 / 删版本」这类自己的编辑）：它取目标位置的投影，
// 再按顺序把目标位置之后的落地叠回去，运行态取活的；撤销「建节点」时带着落地结果的节点留下（协调会话 10-07 定 B）。
//
// 结构约束：store 里 layer 为 'document' 的动作只能在这个文件里实现（canvasWriteBoundary 的动作分层表 +
// CanvasDocumentActions 的键与之相等的类型断言）；它们只构造一份 CanvasDocumentWrite 交给 commit。
import { backfillShotIndexes } from '../model/shotNumbering'
import { migrateReferenceImageUrlsToEdges } from '../model/referenceImageUrlsToEdges'
import { settleLocalImport } from '../model/localImportState'
import { listNodeMediaResults, resultIdentity } from '../model/nodeResultLifecycle'
import { applyCanvasEvent, replayCanvasEvents } from '../events/canvasEventReducer'
import { emitCanvasGesture, refreshCanvasEventGenesis } from '../events/canvasEventEmitter'
import { getHistoryFlags, popRedo, popUndo, pushUndoSnapshot, clearHistory, type ProductionCanvasHistoryIntent, type UndoRestore } from '../events/canvasPatchHistory'
import { mergeExternalCanvasWrite, type CanvasDocLike } from '../../../../electron/shared/canvas/externalCanvasWrite'
import type { PatchDirection } from '../events/canvasDocumentPatches'
import { referenceReplayEvents, type ReferenceChange } from './referenceChange'
import type { CanvasRecoveryEvent } from '../../../../electron/shared/canvas/canvasRecoveryEvent'
import { nodeWithDialogueInPrompt } from '../../../../electron/shared/canvas/shotDialogueInPrompt'
import { withLiveNodeFacts, withLiveRunState } from '../../../../electron/shared/canvas/landedNodeFields'
import { convergeDeconstructionNodes } from '../nodes/shotTable/deconstructionLifecycle'
import type { GenerationCanvasEdge, GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { bumpPersistRevision, stripEphemeralNodeViewState } from './canvasGuards'
import { deriveTargetAfterConnect } from './canvasConnectDerivations'
import { clearClipboard } from './canvasClipboard'
import { reportSkippedEdges } from './canvasEdgeWrite'
import { reconcileTimelineForNodeSetChange, reconcileTimelineForRestoredNodes, travelPrimaryChange } from './canvasTimelineBridge'
import { convergeStuckMidFlightNodes, normalizeStoreSnapshot, withoutDroppedPromptCopy } from './canvasSnapshotNormalizer'
import { loadCanvas } from './canvasSavedForm'
import { nodeRunOutcomePatch, reapplyLandedOutcomes, type HeldNodeOutcome } from './nodeRunOutcome'
import type { CanvasDocumentActions, CanvasSliceCreator, GenerationCanvasState, HeldNodeOutcomes } from './canvasStoreTypes'
import { assertProductionCanvasProjectIdentity, emitProductionCanvasSignal } from '../../production/productionCanvasSignals'

/** 一次整写：哪扇门、带了什么。commit 按种类穷举处理，新加种类不处理就编译不过。 */
type CanvasDocumentWrite =
  /** 打开项目：没有活的画布可比，事实就是快照里的（含重启收敛）；暂存清空，撤销基线从这里起。 */
  | Readonly<{ kind: 'load'; snapshot: unknown; projectId?: string }>
  /** 打开项目时重放快照之后落盘的事件尾巴（崩溃恢复）。只收主进程判过、一字不差的恢复事件。 */
  | Readonly<{ kind: 'load-tail'; events: readonly CanvasRecoveryEvent[]; imports?: ReadonlyMap<GenerationCanvasNode, GenerationCanvasNode> }>
  /** 撤销 / 重做：目标位置的投影 + 之后的落地。 */
  | Readonly<{ kind: 'rewind'; restore: UndoRestore; direction: 'undo' | 'redo' }>
  /** 外部 MCP 整张写回：base = 外部读到的那份，next = 它算出的整张；只合它自己改了的编辑。 */
  | Readonly<{ kind: 'external'; base: CanvasDocLike; next: CanvasDocLike; restoredEdgeIds?: readonly string[] }>
  /** 按原 id 放回被删的节点 / 边（已在的跳过，不覆盖现状）。 */
  | Readonly<{ kind: 'put-back'; nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] }>
  /** 把一个仍在的节点的 meta / prompt 放回某一刻（编辑层），事实层取活的。 */
  | Readonly<{ kind: 'node-fields'; nodeId: string; meta: Readonly<Record<string, unknown>>; prompt: string }>
  /** 提示词框里撤销 / 重做：这张卡的参考（线、组连线、跟着线变的设置）回到那一笔之前 / 之后，之后改过的别的设置不动。 */
  | Readonly<{ kind: 'reference-change'; change: ReferenceChange; direction: PatchDirection }>

type Returned = Readonly<{ node: GenerationCanvasNode; outcomes: HeldNodeOutcome[] }>
type FactRule = (target: GenerationCanvasNode, live: GenerationCanvasNode) => GenerationCanvasNode

function readOutcome(landed: Readonly<Record<string, unknown>>): HeldNodeOutcome | null {
  if (landed.kind === 'written') return landed as unknown as HeldNodeOutcome
  if (landed.kind === 'result' && landed.result && typeof landed.result === 'object') return landed as unknown as HeldNodeOutcome
  if (landed.kind === 'content' && landed.contentJson && typeof landed.contentJson === 'object') return landed as unknown as HeldNodeOutcome
  if (landed.kind === 'status' && typeof landed.status === 'string') return landed as unknown as HeldNodeOutcome
  if (landed.kind === 'run-started' && landed.run && typeof landed.run === 'object') return landed as unknown as HeldNodeOutcome
  if ((landed.kind === 'host-open-run' || landed.kind === 'attempt-refused') && typeof landed.runId === 'string') return landed as unknown as HeldNodeOutcome
  return null
}

/** 生成结果 / 文本定稿才算「节点上落过付费结果」（撤销建节点时据此留下节点）；运行状态不算。 */
const isPaidLanding = (outcome: HeldNodeOutcome | null) => outcome?.kind === 'result' || outcome?.kind === 'content'

/**
 * 唯一的事实层规则：活着的节点按 `rule` 取活的事实；活的画布上没有、这次被带回来的节点，叠上它不在期间暂存的结局。
 */
function settleNodeFacts(
  target: readonly GenerationCanvasNode[],
  live: readonly GenerationCanvasNode[],
  held: HeldNodeOutcomes,
  rule: FactRule,
): { nodes: GenerationCanvasNode[]; returned: Returned[] } {
  const liveById = new Map(live.map((node) => [node.id, node]))
  const returned: Returned[] = []
  const nodes = target.map((node) => {
    const current = liveById.get(node.id)
    if (current) return rule(node, current)
    const pending = held[node.id]
    if (!pending?.length) return node
    const landed = reapplyLandedOutcomes(node, pending)
    returned.push(landed)
    return landed.node
  })
  return { nodes, returned }
}

// Replacing a failed local file is a user edit. Its state travels with that file,
// while a generation or another edit must keep the live task's state.
function localImportCard(node: GenerationCanvasNode): boolean {
  return node.kind === 'asset' && !node.runs?.length &&
    (node.status === 'idle' || node.status === 'error' || node.status === 'success') &&
    (node.meta?.source === 'local-drop' || node.meta?.source === 'asset-upload')
}

function rewindRunState(target: GenerationCanvasNode, live: GenerationCanvasNode): GenerationCanvasNode {
  if ((target.meta?.retryableImport === true || live.meta?.retryableImport === true) &&
    target.meta?.importAttemptId !== live.meta?.importAttemptId && localImportCard(target) && localImportCard(live)) {
    return settleLocalImport(target)
  }
  return withLiveRunState(target, live)
}

// 交图可能先写到正本，旧窗口的首笔手势（或撤销）才把打开时的旧图记进日志。
// 只有盘上多出新编号、原来的每一版又都对得上，才能认作落后。删版本保留最大号，换主图也不降低它。
function keepLaterDelivery(checkpoint: GenerationCanvasNode, saved: GenerationCanvasNode): GenerationCanvasNode {
  const through = checkpoint.resultVersionMax ?? 0
  if (checkpoint.kind !== saved.kind || (saved.resultVersionMax ?? 0) <= through) return checkpoint
  const media = listNodeMediaResults(saved)
  const prior = media.filter(result => (result.versionNo ?? 0) <= through)
  if (prior.length === media.length) return checkpoint
  const known = new Map(prior.map(result => [resultIdentity(result), result.versionNo]))
  const opened = listNodeMediaResults(checkpoint)
  if (opened.length !== known.size || opened.some(result => !known.has(resultIdentity(result)) ||
    known.get(resultIdentity(result)) !== result.versionNo)) return checkpoint
  return withLiveNodeFacts(checkpoint, saved)
}

/** 撤销 / 重做的后态：目标投影 + 之后的落地按顺序叠回 + 运行态取活的 + 规则 B。 */
export function settleRewind(restore: UndoRestore, live: readonly GenerationCanvasNode[], held: HeldNodeOutcomes) {
  const { projection, landingsAfter, createdNodeIds } = restore
  const byId = new Map(projection.nodes.map((node) => [node.id, node]))
  for (const { nodeId, landed } of landingsAfter) {
    const node = byId.get(nodeId)
    const outcome = readOutcome(landed)
    if (node && outcome) byId.set(nodeId, { ...node, ...nodeRunOutcomePatch(node, outcome, { restoreLandedMediaMeta: true }) })
  }
  const settled = settleNodeFacts(projection.nodes.map((node) => byId.get(node.id)!), live, held, rewindRunState)
  // 规则 B：撤销的正是「建这个节点」（目标位置及之前它从没出现过），而它在那之后落过付费结果 → 节点原样留下；
  // 它挂的分组若被这一步撤掉了，摘掉分组标记。重做「删节点」不在此列：那个节点在目标位置之前出现过。
  const paid = new Set(landingsAfter.filter(({ landed }) => isPaidLanding(readOutcome(landed))).map(({ nodeId }) => nodeId))
  const members = new Map(projection.groups.map(group => [group.id, new Set(group.nodeIds)]))
  const kept = live
    .filter((node) => !byId.has(node.id) && paid.has(node.id) && createdNodeIds.has(node.id))
    .map((node) => {
      if (!node.groupId || members.get(node.groupId)?.has(node.id)) return node
      const next = { ...node }
      delete next.groupId
      return next
    })
  return { nodes: [...settled.nodes, ...kept], edges: projection.edges, groups: projection.groups, returned: settled.returned }
}

function withoutReturned(held: HeldNodeOutcomes, returned: readonly Returned[]): HeldNodeOutcomes {
  if (!returned.length) return held
  const next = { ...held }
  for (const { node } of returned) delete next[node.id]
  return next
}

/** 带回来的节点补落的结局记一笔落地：之后的撤销 / 重做按它叠回（与运行时落地同一个事件）。 */
function emitReturnedLandings(returned: readonly Returned[]): void {
  emitCanvasGesture(
    returned.flatMap(({ node, outcomes }) => outcomes.map((landed) => ({ type: 'canvas.node.run-updated', payload: { node, landed } }))),
    { source: 'runtime' },
  )
}

type Projection = Readonly<{ nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[]; groups: NodeGroup[] }>

// 装载项目、重放落盘尾巴、撤销 / 重做写进来的都是完整、权威的文档状态。store 边界上「输入变了就忘掉放不下的方式偏好」
// 那条订阅（canvasModeChoiceForget）在这几种写入时不派生第二笔改动：打开老项目不改写存盘，撤销那一步自己带着当时的偏好。
let canvasDocumentRestore = false
export function isCanvasDocumentRestore(): boolean {
  return canvasDocumentRestore
}
function restoring(apply: () => void): void {
  canvasDocumentRestore = true
  try { apply() } finally { canvasDocumentRestore = false }
}

function emitProductionSignalsForDocumentChange(projectId: string | null, before: readonly GenerationCanvasNode[], after: readonly GenerationCanvasNode[]): void {
  const beforeIds = new Set(before.map((node) => node.id))
  const afterIds = new Set(after.map((node) => node.id))
  emitProductionCanvasSignal({ kind: 'detach', projectId, nodes: before.filter((node) => !afterIds.has(node.id)) })
  emitProductionCanvasSignal({ kind: 'reattach', projectId, nodes: after.filter((node) => !beforeIds.has(node.id)) })
}

function invertProductionCanvasIntent(intent: ProductionCanvasHistoryIntent): ProductionCanvasHistoryIntent {
  if (intent.kind === 'none') return intent
  return {
    kind: 'signals',
    signals: intent.signals.map((signal) => ({
      kind: signal.kind === 'detach' ? 'reattach' : 'detach',
      projectId: signal.projectId,
      nodes: signal.nodes,
    })),
  }
}

function replayProductionCanvasIntent(restore: UndoRestore, direction: 'undo' | 'redo'): void {
  const intent = direction === 'undo'
    ? invertProductionCanvasIntent(restore.productionCanvasIntent)
    : restore.productionCanvasIntent
  if (intent.kind === 'none') return
  for (const signal of intent.signals) emitProductionCanvasSignal(signal)
}

export const createCanvasDocumentActions: CanvasSliceCreator<CanvasDocumentActions> = (set, get) => {
  /** 换掉整张图（撤销 / 重做 / 外部写）：选区 clamp 到仍在的节点，连线手势作废。 */
  const replaceDocument = (next: Projection, held: HeldNodeOutcomes, extra?: (state: GenerationCanvasState) => void) => {
    set((state) => {
      state.nodes = next.nodes
      state.edges = next.edges
      state.groups = next.groups
      state.heldNodeOutcomes = held
      extra?.(state)
      const surviving = new Set(next.nodes.map((node) => node.id))
      state.selectedNodeIds = state.selectedNodeIds.filter((id) => surviving.has(id))
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
  }

  const commit = (write: CanvasDocumentWrite): void => {
    switch (write.kind) {
      case 'load': {
        const { snapshot: normalized, unread } = loadCanvas(write.snapshot)
        const projectId = write.projectId ?? get().projectId
        assertProductionCanvasProjectIdentity(projectId, normalized.nodes, 'load')
        // Replace the session before exposing the opened document as the next edit baseline.
        clearHistory()
        clearClipboard()
        restoring(() => set({
          isReady: true,
          projectId,
          persistRevision: get().persistRevision,
          nodes: normalized.nodes,
          edges: normalized.edges,
          groups: normalized.groups,
          unreadCanvasContent: unread,
          workflowTemplates: normalized.workflowTemplates || [],
          heldNodeOutcomes: {},
          // S5-b-0:重开项目不再恢复幽灵选区(老 payload 里残存的 selectedNodeIds 忽略)
          selectedNodeIds: [],
          pendingConnectionSourceId: '',
          pendingConnectionSourceSide: 'right',
          hasClipboard: false,
          ...getHistoryFlags(),
        }))
        // genesis 事件不在这里发(S5-b-1):必须等 hydrate 尾部重放完成后由
        // workbenchProjectSession 以"含尾巴的后态"发,否则磁盘日志最终态会丢尾巴。
        return
      }
      case 'load-tail': {
        // S5-b-1 崩溃恢复:把快照之后落盘的事件(lastSeq 尾巴)重放回投影。reducer 全 case 幂等。
        const state = get()
        if (!write.events.length) {
          // 有存盘游标也可能没有可接的事件（包括日志不可读）。仍须在原快照上收口一次。
          const imports = write.imports
          const restored = state.nodes.map(node => {
            const recovered = node.meta?.interruptedImport === true ? imports?.get(node) ?? node : node
            return nodeWithDialogueInPrompt(recovered)
          })
          if (restored.some((node, index) => node !== state.nodes[index])) {
            // A synchronous subscriber can emit the first gesture as soon as set publishes the recovered cards.
            refreshCanvasEventGenesis(state.projectId, { nodes: restored, edges: state.edges, groups: state.groups })
            restoring(() => set({ nodes: restored }))
          }
          return
        }
        let base = { nodes: state.nodes, edges: state.edges, groups: state.groups }
        const first = write.events[0]
        // readRecoveryTail 只在首位交还完整快照。先护住它没见过的结果，再按原顺序接上后续编辑。
        const hasCheckpoint = first?.type === 'canvas.snapshot.restored'
        if (hasCheckpoint) {
          const checkpoint = applyCanvasEvent(base, first)
          const { nodes } = settleNodeFacts(checkpoint.nodes, state.nodes, {}, keepLaterDelivery)
          base = { ...checkpoint, nodes }
        }
        const projection = replayCanvasEvents(hasCheckpoint ? write.events.slice(1) : write.events, base)
        assertProductionCanvasProjectIdentity(state.projectId, projection.nodes, 'load event tail')
        // 拆解进度的每一下写都走 canvas.node.updated 进了事件日志，重放会把 `status: 'running'` 原样写回来——
        // 终态判定的 owner 只有一份，重放完再问它一次；已终态的表它原样返回，幂等（重启后拆解表卡在「进行中」就是这一下）。
        // 同一个坑的另一半：存盘时在跑的本机处理 / 生成节点，重放后也要再收口一次（只在装载时收口会被尾巴盖回去，永久 running）。
        const nodes = projection.nodes.map((node) => stripEphemeralNodeViewState(nodeWithDialogueInPrompt(withoutDroppedPromptCopy(node))))
        // 尾巴里是上次那会儿的原样笔画：和装存盘那份一样，把参考列表收成线、重复的线并掉（只改内存）。
        const lines = migrateReferenceImageUrlsToEdges(nodes, projection.edges)
        restoring(() => set({ nodes: convergeStuckMidFlightNodes(convergeDeconstructionNodes(lines.nodes)), edges: lines.edges, groups: projection.groups }))
        return
      }
      case 'rewind': {
        const live = get()
        const next = settleRewind(write.restore, live.nodes, live.heldNodeOutcomes)
        restoring(() => replaceDocument(next, withoutReturned(live.heldNodeOutcomes, next.returned)))
        // 影子记账:撤销=全量后态(replay≡snapshot 恒真)
        emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: { nodes: next.nodes, edges: next.edges, groups: next.groups } } }])
        emitReturnedLandings(next.returned)
        replayProductionCanvasIntent(write.restore, write.direction)
        reconcileTimelineForNodeSetChange(live.nodes, next.nodes)
        return
      }
      case 'external': {
        // A 模式实时桥：外部 MCP 改动经主进程算好整张，这里按它读到的那份三方合并到此刻的画布（与盘上同一个合并函数）。
        // 规范化里的「重启收敛」只对装载成立；会话中途应用时事实层一律以此刻的为准（下面 settleNodeFacts）。
        const live = get()
        // 外部新增的边在合并里过连线总闸（口径同 edgeAdmission）：被拒的不写，说一句；收下的记下来，下面按连线手势算。
        const connectedEdgeIds = new Set<string>()
        const merged = mergeExternalCanvasWrite({
          base: write.base,
          next: write.next,
          current: live.readDocumentSnapshot(),
          ...(write.restoredEdgeIds ? { restoredEdgeIds: write.restoredEdgeIds } : {}),
          onRejectedEdges: (rejected) => reportSkippedEdges(rejected, live.projectId),
          onAdmittedEdges: (admitted) => admitted.forEach((edge) => connectedEdgeIds.add(edge.id)),
        })
        const normalized = normalizeStoreSnapshot(merged)
        const settled = settleNodeFacts(normalized.nodes, live.nodes, live.heldNodeOutcomes, withLiveNodeFacts)
        const next = { nodes: settled.nodes, edges: normalized.edges, groups: normalized.groups }
        assertProductionCanvasProjectIdentity(live.projectId, next.nodes, 'apply external graph')
        pushUndoSnapshot(live) // 入历史:外部改动可被用户 Ctrl+Z 撤销
        replaceDocument(next, withoutReturned(live.heldNodeOutcomes, settled.returned), (state) => {
          state.workflowTemplates = normalized.workflowTemplates || state.workflowTemplates
        })
        emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: next } }])
        emitReturnedLandings(settled.returned)
        emitProductionSignalsForDocumentChange(live.projectId, live.nodes, next.nodes)
        reconcileTimelineForNodeSetChange(live.nodes, next.nodes)
        // 外部 MCP 的连线（connect_canvas_edges / create_canvas_nodes(edges)）也是连线手势（协调 2026-10-23 裁定，
        // 口径同进程内 Agent 连线）：过了总闸的新边各走一次连线之后的共用派生口，不另写判断。派生写 history:false，
        // 和上面那一格撤销是同一步；撤销 / 重做 / 放回的边不在 connectedEdgeIds 里（不是连线）。
        for (const edge of next.edges) {
          if (connectedEdgeIds.has(edge.id)) deriveTargetAfterConnect(get, edge.source, edge.target, edge.mode)
        }
        return
      }
      case 'put-back': {
        const live = get()
        const existingNodeIds = new Set(live.nodes.map((node) => node.id))
        const existingEdgeIds = new Set(live.edges.map((edge) => edge.id))
        const incoming = write.nodes.filter((node) => node?.id && !existingNodeIds.has(node.id))
        const numbered = backfillShotIndexes([...live.nodes, ...incoming]).nodes.slice(live.nodes.length)
        const settled = settleNodeFacts(numbered, live.nodes, live.heldNodeOutcomes, withLiveNodeFacts)
        const addEdges = write.edges.filter((edge) => edge?.id && !existingEdgeIds.has(edge.id))
        if (!settled.nodes.length && !addEdges.length) return
        assertProductionCanvasProjectIdentity(live.projectId, settled.nodes, 'restore graph')
        pushUndoSnapshot(live)
        set((state) => {
          state.nodes = [...state.nodes, ...settled.nodes]
          state.edges = [...state.edges, ...addEdges]
          state.heldNodeOutcomes = withoutReturned(state.heldNodeOutcomes, settled.returned)
          bumpPersistRevision(state)
          Object.assign(state, getHistoryFlags())
        })
        emitCanvasGesture([
          ...settled.nodes.map((node) => ({ type: 'canvas.node.added', payload: { node } })),
          ...addEdges.map((edge) => ({ type: 'canvas.edge.added', payload: { edge } })),
        ])
        emitProductionCanvasSignal({ kind: 'reattach', projectId: live.projectId, nodes: incoming })
        emitReturnedLandings(settled.returned)
        reconcileTimelineForRestoredNodes(incoming.map((node) => node.id))
        return
      }
      case 'node-fields': {
        const current = get().nodes.find((node) => node.id === write.nodeId)
        // 节点已被删 = 无可放回（与其它补偿同样容忍 no-op）。
        if (!current) return
        const settled = withLiveNodeFacts({ ...current, meta: { ...write.meta }, prompt: write.prompt }, current)
        get().updateNode(write.nodeId, { meta: settled.meta, prompt: settled.prompt })
        return
      }
      case 'reference-change': {
        const live = get()
        const events = referenceReplayEvents(live, write.change, write.direction)
        if (!events.length) return
        const next = events.reduce(applyCanvasEvent, { nodes: live.nodes, edges: live.edges, groups: live.groups })
        pushUndoSnapshot(live)
        restoring(() => replaceDocument(next, live.heldNodeOutcomes))
        emitCanvasGesture(events)
        return
      }
      default: {
        const unhandled: never = write
        throw new Error(`canvas document write not handled: ${JSON.stringify(unhandled)}`)
      }
    }
  }

  return {
    restoreSnapshot: (snapshot, projectId) => commit({ kind: 'load', snapshot, projectId }),
    applyEventTail: (events, imports) => commit({ kind: 'load-tail', events, imports }),
    undo: () => travelPrimaryChange('undo', () => {
      const restore = popUndo()
      if (restore) commit({ kind: 'rewind', restore, direction: 'undo' })
    }),
    redo: () => travelPrimaryChange('redo', () => {
      const restore = popRedo()
      if (restore) commit({ kind: 'rewind', restore, direction: 'redo' })
    }),
    applyExternalGraph: ({ base, next, restoredEdgeIds }) => commit({ kind: 'external', base, next, ...(restoredEdgeIds ? { restoredEdgeIds } : {}) }),
    restoreGraph: (nodes, edges) => commit({ kind: 'put-back', nodes, edges }),
    restoreNodeFields: (nodeId, meta, prompt) => commit({ kind: 'node-fields', nodeId, meta, prompt }),
    replayReferenceChange: (change, direction) => commit({ kind: 'reference-change', change, direction }),
  }
}
