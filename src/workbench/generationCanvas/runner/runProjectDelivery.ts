import { stamp } from '../../../../electron/shared/agentCapabilities/seenWrite'
import { stableProjectAgentJson } from '../../../../electron/shared/legacyAgentJson'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../electron/shared/canvas/aspectExplicit'
import { firstFrameResultAspect } from '../nodes/videoAspectSeed'
import { connectedVideoAspectMeta } from '../store/canvasConnectDerivations'
import { getGenerationNodeCatalogKind } from '../model/generationNodeKinds'
import { selectedVendor, selectedModelKey } from './catalogTaskResolve'
import { resolveRenderedControls } from '../nodes/nodeModelArchetype'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { currentArchetypeVariant, effectiveArchetypeMode } from '../nodes/controls/archetypeMeta'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { projectConnectedTextInputs } from './connectedTextPrompt'
import { planTextRun, textDocumentDigest } from './textGenerationDocument'
import { planCanvasGenerationScope } from './generationScopeFacts'
import { upstreamInBatch, type BatchOrder } from './approvedCanvasRequest'
// 后台运行（已提交的生成 / 找回 / 本地派生）的项目归属与结局投递——唯一实现。
//
// 已批准行为：已提交的后台生成属于**原项目**，用户切页/切项目都不取消它。所以运行的项目身份
// 在提交那一刻固定（RunProjectTarget = 完整 ProjectBinding），之后只读它，绝不重读「当前项目」：
//   · 原项目正打开 → 结局照常写进画布 store（用户立刻看见）；
//   · 原项目不在前台 → 走既有的按项目读写盘路径（localProjectStore，与关闭项目删结果同一个 owner），
//     用户回到原项目时就在节点上看到；新项目零副作用。
import { sameProjectAgentBinding, type ProjectBinding } from '../../../../electron/shared/projectBinding'
import { isProjectBindingOpen } from '../../project/projectCanvasReadSurface'
import { readLocalProjectAsync } from '../../library/localProjectStore'
import { getDesktopBridge } from '../../../desktop/bridge'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { releaseCanvasShotRun } from '../../api/taskApi'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { nodeProgressChangesRecovery, nodeRunOutcomePatch, type NodeRunOutcome } from '../store/nodeRunOutcome'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

export type RunProjectTarget = ProjectBinding
/** 投递只收结局。文本运行正在写的字不是结局，由 runOwnOutcomes 自己攒着。 */
type DeliveredOutcome = Exclude<NodeRunOutcome, { kind: 'text' }>

/** 运行所属项目此刻是否就是画布里加载着的那个（身份逐字段比，不按 id 猜）。 */
export function isRunTargetLoaded(target: RunProjectTarget): boolean {
  return isProjectBindingOpen(target)
}

/** 仅当原项目正打开时才执行（进度、占位等瞬态只给前台看，不写别的项目）。 */
export function whenRunTargetLoaded(target: RunProjectTarget, apply: () => void): boolean {
  if (!isRunTargetLoaded(target)) return false
  apply()
  return true
}

/**
 * true = 结局写进了正打开的原项目画布（节点已不在则只暂存记账、返回 false）。
 * 每个结局带着自己的运行记录号原样交给 store，由 nodeRunOutcome 按号收账——这里不判「是不是最新那次」。
 */
function applyToStore(nodeId: string, outcome: DeliveredOutcome): boolean {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find(candidate => candidate.id === nodeId)
  if (!node) {
    // 节点在生成中被删了（删节点不取消上游任务，钱已花）：结局暂存，撤销把节点带回来时落上去。进度、乐观的「排队中」是瞬态，不记。
    if (outcome.kind !== 'progress' && outcome.kind !== 'attempt-started') store.holdRunOutcome(nodeId, outcome)
    return false
  }
  if (outcome.kind === 'result') store.addNodeResult(nodeId, outcome.result, outcome.mediaDimensions, outcome.runId)
  else store.applyRunOutcome(nodeId, outcome)
  return true
}

export type RunGraph = { nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] }
export type ReadApproval = ((graph: RunGraph, nodeId: string, plan?: import('../agent/storyboardPlan').StoryboardPlan) =>
  'ok' | 'content' | 'upstream' | undefined) & {
  /** Ephemeral in-memory prompt captured at approval time (zero persisted storage fields). */
  approvedPrompt?: (nodeId: string) => string | undefined
}

/**
 * 运行读它自己项目的画布：原项目正打开读 store（含未落盘编辑），否则读它在盘上的那一份——
 * 批量后续波次在用户切走之后仍按原项目的上游产物解析参考，绝不读到新项目的图。
 */
/** Read the original project and reject a replaced workspace before using its graph or author state. */
export async function readRunProjectRecord(target: RunProjectTarget) {
  const record = await readLocalProjectAsync(target.projectId)
  if (record && !sameProjectAgentBinding(target, { projectId: record.id,
    immutableProjectUuid: record.immutableProjectUuid ?? '', projectGeneration: record.projectGeneration ?? 0 })) {
    throw new Error('project_binding_stale')
  }
  return record
}

export async function readRunGraph(target: RunProjectTarget): Promise<RunGraph | null> {
  if (!isRunTargetLoaded(target)) await (diskDeliveryQueues.get(target.projectId) ?? Promise.resolve()).catch(() => undefined)
  if (isRunTargetLoaded(target)) {
    const state = useGenerationCanvasStore.getState()
    return { nodes: state.nodes, edges: state.edges }
  }
  const canvas = (await readRunProjectRecord(target))?.payload.generationCanvas
  return canvas ? { nodes: canvas.nodes, edges: canvas.edges } : null
}

const diskDeliveryQueues = new Map<string, Promise<unknown>>()

/** 同一项目的盘上投递串行：两个结局各读同一份旧快照再各存一遍会互相覆盖。 */
function serializeDiskDelivery<T>(projectId: string, operation: () => Promise<T>): Promise<T> {
  const previous = diskDeliveryQueues.get(projectId) ?? Promise.resolve()
  const result = previous.catch(() => undefined).then(operation)
  const tail = result.then(() => undefined, () => undefined)
  diskDeliveryQueues.set(projectId, tail)
  void tail.finally(() => { if (diskDeliveryQueues.get(projectId) === tail) diskDeliveryQueues.delete(projectId) })
  return result
}

/**
 * 节点落可找回 = 渲染层不再等这一笔了，交给主进程观察者接着查。不交的话 Run 一直算在生成，
 * 「标记失败」之后也重试不了；窗口关了或项目重开时主进程自己会接手，这里管的是窗口一直开着的那段。
 * 观察者查到结局（出片或确定失败）先落进 Run，再摇渲染层按这一次的号收回这一镜（recoverTaskActions.landObservedCanvasRun），不联网不花钱。
 * 所有经投递落可找回的路（轮询到期、取回族错误、点重新取回等满时限或查询抛错）都走这里，所以只写这一处。
 * 放手失败不影响落可找回：重开项目还会接手。没有 Run 的旧记录，主进程什么也不做。
 */
async function handRunToObserver(target: RunProjectTarget, nodeId: string, runId: string | undefined): Promise<void> {
  try {
    // 放手的是这一次自己的号；不带号的旧路（取回、手动标记）才看最新那条记录。
    const runRecordId = runId ?? (await readRunGraph(target))?.nodes.find((node) => node.id === nodeId)?.runs?.[0]?.id
    if (runRecordId) await releaseCanvasShotRun({ projectId: target.projectId, runRecordId })
  } catch (error) {
    // 见上：放手失败不影响落可找回，这一笔已经落了。
    logRendererWarn('canvas-shot-run-release-failed', { nodeId }, error)
  }
}

/**
 * 把一次运行的结局投递到它的原项目。返回 true = 落进了正打开的原项目画布（调用方据此做只属于前台的收尾：
 * 模型健康记账、立即保存）；false = 写进了原项目的盘上副本，或节点已不存在。
 */
export async function deliverRunOutcome(target: RunProjectTarget, nodeId: string, outcome: DeliveredOutcome): Promise<boolean> {
  const landed = await deliverToOriginalProject(target, nodeId, outcome)
  // 落完再放手：观察者要是先落了结果，不能再被这一笔可找回盖掉；瞬态只读续查本未领租约，不触发 release/handOff。
  if (outcome.kind === 'status' && outcome.status === 'recoverable' && !outcome.transient) await handRunToObserver(target, nodeId, outcome.runId)
  return landed
}

async function deliverToOriginalProject(target: RunProjectTarget, nodeId: string, outcome: DeliveredOutcome): Promise<boolean> {
  if (isRunTargetLoaded(target)) return applyToStore(nodeId, outcome)
  if (outcome.transient) return false
  return serializeDiskDelivery(target.projectId, async () => {
    if (isRunTargetLoaded(target)) return applyToStore(nodeId, outcome)
    const record = await readRunProjectRecord(target)
    // 读盘期间用户恰好打开了原项目：此刻 store 才是真相，写 store，不回头覆盖盘。
    if (isRunTargetLoaded(target)) return applyToStore(nodeId, outcome)
    const canvas = record?.payload.generationCanvas
    const node = canvas?.nodes.find((candidate) => candidate.id === nodeId)
    if (!record || !canvas || !node) return false
    const patch = nodeRunOutcomePatch(node, outcome)
    if (Object.keys(patch).length === 0) return false
    if (outcome.kind === 'progress' && !nodeProgressChangesRecovery(node, patch)) return false
    const applyPatch = getDesktopBridge()?.projects.applyCanvasNodePatch
    if (!applyPatch) throw new Error('project_canvas_write_port_unavailable')
    await applyPatch({ projectId: target.projectId, nodeId, patch: patch as Record<string, unknown>, expectedBinding: target })
    return false
  })
}


/** Capture the existing editable generation inputs, never status, history or preview layout.
 * Results produced by this approved plan are dependencies, so their changing output is allowed.
 * Parameter keys come from the same model declaration as the original parameter bar/payment card.
 */
export function captureApprovedGenerationInputs(nodeIds: readonly string[]) {
  const ids = new Set(nodeIds)
  const { nodes: approvedNodes, edges: approvedEdges } = useGenerationCanvasStore.getState()
  const initial = { nodes: approvedNodes, edges: approvedEdges }
  const initialOutputs = new Map(initial.nodes.filter(node => ids.has(node.id)).map(node => [node.id, { result: node.result, history: node.history, contentJson: node.contentJson }]))
  const approvedRuns = new Map<string, string>()
  const initialTextNodes = new Map(initial.nodes.filter(node => ids.has(node.id) && node.kind === 'text').map(node => [node.id, node]))
  const token = (graph: RunGraph, executingNodeId: string, derivedMeta?: Record<string, unknown>): string => {
    const nodes = graph.nodes.map(node => ids.has(node.id) ? { ...node, ...initialOutputs.get(node.id) } : node)
    const edges = graph.edges.filter(edge => ids.has(edge.target))
    return stableProjectAgentJson(JSON.parse(JSON.stringify([executingNodeId].map(id => {
      const found = nodes.find(node => node.id === id)
      if (!found) throw new Error('node not found')
      const archetype = archetypeForNode(found)
      const meta = derivedMeta ?? found.meta ?? {}
      const node = { ...found, meta }
      const modelKey = selectedModelKey(node)
      const vendor = selectedVendor(node)
      const controls = resolveRenderedControls({ modelKey, vendor, value: modelKey, label: modelKey, kind: getGenerationNodeCatalogKind(node.kind), meta }, meta, node.kind === 'image', node.kind === 'video', { node, graph: { nodes, edges } })
      const parameters = Object.fromEntries(controls.map(control => {
        const key = control.binding === 'parameter' ? control.key : control.binding
        return [key, meta[key]]
      }))
      return { id, kind: node.kind, prompt: node.prompt, references: node.references, modelKey, vendor, parameters,
        // 方式按输入现算（批准时与执行时同一个算法）：输入变了，方式跟着变，令牌也就不同。
        mode: archetype ? effectiveArchetypeMode(archetype, node, { nodes, edges }).mode.id : undefined,
        variant: archetype ? currentArchetypeVariant(archetype, meta)?.id : undefined,
        explicitAspect: meta[ASPECT_EXPLICIT_META_KEY] === true,
        edges: edges.filter(edge => edge.target === id),
        resolved: resolveGenerationReferences(node, { nodes, edges }),
        connectedText: projectConnectedTextInputs(node, { nodes, edges }),
      }
    }))))
  }
  const expected = new Map(nodeIds.map(id => [id, token({ nodes: initial.nodes, edges: initial.edges }, id)]))
  // 「正在跑的是哪次」由运行自己报号（D9）：花钱的那次在主进程准入之前不在运行记录里，不能拿第一条记录顶。
  const compare = (graph: RunGraph, executingNodeId: string): ReturnType<ReadApproval> => {
    const approvedToken = expected.get(executingNodeId)
    if (approvedToken === undefined) return undefined
    const liveToken = token(graph, executingNodeId)
    const firstFrame = initial.edges.find(edge => edge.target === executingNodeId && edge.mode === 'first_frame')
    let approvedFrame: GenerationCanvasNode | undefined
    // 上游的旧图等重出时暂时不匹配。仍要看本镜是否已改稿，只有后者能断定原请求不会发。
    let waitingForSource = false
    const originalText = initialTextNodes.get(executingNodeId)
    const executing = graph.nodes.find(node => node.id === executingNodeId)!
    if (originalText && (textDocumentDigest(executing.contentJson) !== textDocumentDigest(originalText.contentJson)
      || stableProjectAgentJson(planTextRun(executing)) !== stableProjectAgentJson(planTextRun(originalText)))) {
      return 'content'
    }
    for (const sourceId of new Set(graph.edges.filter(edge => edge.target === executingNodeId && ids.has(edge.source)).map(edge => edge.source))) {
      const source = graph.nodes.find(node => node.id === sourceId)!
      const approvedRun = approvedRuns.get(sourceId)
      // 上游「这次批准的那次运行」按号找它自己的记录，不看第一条。
      const run = approvedRun ? source.runs?.find(entry => entry.id === approvedRun) : undefined
      const outputAllowed = approvedRun
        ? Boolean(run) && run!.resultId === source.result?.id
        : stableProjectAgentJson(source.result ?? null) === stableProjectAgentJson(initialOutputs.get(sourceId)?.result ?? null)
      if (run && outputAllowed && sourceId === firstFrame?.source && firstFrameResultAspect(source)) approvedFrame = source
      const originalSource = initialTextNodes.get(sourceId)
      if (originalSource) {
        const unchangedDocument = textDocumentDigest(source.contentJson) === textDocumentDigest(originalSource.contentJson)
        const sameInitialResult = source.result?.id === originalSource.result?.id
        // Until its text lands, only the approved original body may be consumed. Landing seals the body it produced.
        const initialStillInUse = run && run.status !== 'success' && sameInitialResult
        const sealedByApprovedRun = run?.textDocumentDigest && outputAllowed
        const documentAllowed = sealedByApprovedRun
          ? textDocumentDigest(source.contentJson) === run!.textDocumentDigest
          : unchangedDocument && (outputAllowed || initialStillInUse)
        if (!documentAllowed) waitingForSource = true
      } else if (!outputAllowed) waitingForSource = true
    }
    if (liveToken !== approvedToken) {
      // Replay landing on the approved graph: only this run's first-frame pixels may change the expected default.
      const target = initial.nodes.find(node => node.id === executingNodeId)
      const frame = approvedFrame
      const meta = frame && target && connectedVideoAspectMeta({
        nodes: initial.nodes.map(node => node.id === frame.id ? frame : node),
        edges: initial.edges,
      }, target)
      if (!meta || liveToken !== token(initial, executingNodeId, meta)) return 'content'
    }
    return waitingForSource ? 'upstream' : 'ok'
  }
  const initialPromptByNode = new Map(initial.nodes.filter(node => ids.has(node.id)).map(node => [node.id, node.prompt]))
  const inspect: ReadApproval = Object.assign(
    (graph: RunGraph, id: string) => {
      try { return compare(graph, id) } catch { return undefined }
    },
    { approvedPrompt: (id: string) => initialPromptByNode.get(id) },
  )
  // 同一条线既可能取已有图，也可能等这一批重拍。交接前上游退出时，不能沿用旧同意。
  let order: BatchOrder | undefined
  const inputStamp = (nodeId: string) => {
    const original = expected.get(nodeId)
    if (original === undefined) return null
    order ??= planCanvasGenerationScope('hand-over', nodeIds, initial, { busy: 'status' })
    return stamp([original, upstreamInBatch(order, nodeId)])
  }
  return Object.assign((graph: RunGraph, executingNodeId: string, runId?: string) => {
    if (compare(graph, executingNodeId) !== 'ok') throw new Error('generation_input_changed')
    const approvedId = runId ?? graph.nodes.find(node => node.id === executingNodeId)?.runs?.[0]?.id
    if (approvedId) approvedRuns.set(executingNodeId, approvedId)
  }, { inspect, inputStamp })
}
