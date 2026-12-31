import { productionMetaOf } from '../model/productionMeta'
import { synchronizeCanvasOpenRuns } from '../../production/releaseUnknownSubmission'
import { isGenerationNodeBusy, normalizeCanvasBatchConcurrency } from '../components/canvasProductionScope'
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunAttempt } from '../model/generationCanvasTypes'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import type { TaskCancelRoute } from '../model/taskCancelRoute'
import type { GenerationRunOutcome, RunGenerationNodesBatchResult } from './generationRunOutcome'
import { persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { readCanvasScopeStamp } from '../store/canvasGuards'
import { reconcilePrimaryChange } from '../store/canvasTimelineBridge'
import { getHistoryFlags } from '../events/canvasPatchHistory'
import { reportCanvasFeedback } from '../components/canvasFeedback'
import { isProjectExecutionContextCurrent, withProjectAction } from '../../project/projectCanvasReadSurface'
import { canvasOpenRuns, canvasResendDecide, releaseCanvasShotRun, withdrawCanvasShots } from '../../api/taskApi'
import type { CanvasResendDecision } from '../../../../electron/shared/canvas/canvasResendDecide'
import { semanticCanvasNodeSnapshotFromGraph } from '../../../../electron/shared/canvas/canvasNodeScopeSnapshot'
import { generationNodeLedger, type SpendInitiator } from '../spend/spendConfirm'
import { generationNodeExecutor, type GenerationNodeExecutor } from './generationNodeExecutor'
import { resolveSingleNodeResendPrompt } from './canvasNodeTask'
import { singleNodeSpendCard } from '../spend/shownQuote'
import { autoSaveGenerated } from './autoSaveGenerated'
import { trackActiveCanvasRun } from './nodeSubmitInFlight'
import { requiresGenerationRequote, requiresResendConfirmation } from '../../../../electron/shared/generationFailureDetect'
import { classifyGenerationError, isOpenGenerationRefusal } from '../../observability/classifyError'
import { startWriting } from './textGenerationDocument'
import { LocalTaskCancelledError, clearTaskCancel, isTaskCancelRequested, isLocalTaskCancelledError, isTaskNeverSent } from './localTaskControl'
import { useNodeLivePreviewStore } from '../store/nodeLivePreviewStore'
import { createRunId } from '../store/canvasIds'
import { createRunOwnOutcomes, nextRunStartedAt, queuedRunProgress } from './runOwnOutcomes'
import { deliverRunOutcome, captureApprovedGenerationInputs, isRunTargetLoaded, readRunGraph, whenRunTargetLoaded, type ReadApproval, type RunGraph, type RunProjectTarget } from './runProjectDelivery'
import { readTaskSettlementErrorMeta } from './catalogTaskResultParse'
import { isRecoverableTimeoutError } from './recoverableTimeout'
import { hasRecoveryCard, recoveryTaskId, retrievalRecoverableMessage } from './retrievalRecovery'
import { describeOpaqueFailure } from '../../observability/opaqueFailure'
import { recordNodeModelFailure, recordNodeModelSuccess } from './nodeModelHealth'
import {
  beginSingletonBatch,
  droppedBecause,
  isEntryCancelled,
  readQueueGate,
  nextQueuedNodeId, useGenerationQueueStore,
  waitForQueueGate,
} from './generationQueueStore'
import { readQueuedSendState } from './queueJump'
// 错误分类(classifyGenerationError)已抽到 observability/classifyError(人话叶子层,生成域+对话域共用);
// 这里 re-export 保持 NodeErrorReport / classifyGenerationError.test 等既有 import 不破。
export { classifyGenerationError } from '../../observability/classifyError'
import {
  canRunGenerationNode,
  ensureGenerationNodeCatalogHydrated,
  generationNodePrecheck,
  type GenerationRunInputOptions,
} from './generationNodeReadiness'
export { canRunGenerationNode, generationNodeInputsReady, unmetReferenceDependencyForNode } from './generationNodeReadiness'
import { stampUpstreamRefSnapshot } from './refSnapshotStamp'
import { dispatchedAttempt } from './catalogTaskResolve'
import type { ApprovedRequest } from '../../../../electron/shared/canvas/approvedRequest'
import type { CanvasConsents } from './approvedCanvasRequest'
import { failedSampleFinalOf, sampleByTaskId, sampleFinalExecutionNode, sampleFinalRetryOf, type SampleFinalRequest } from '../model/sampleFacts'
import { regionEditExecutionNode, type RegionEditRequest } from '../regionEdit/regionEdit'
import { failedRegionEditOf } from '../regionEdit/regionEditRuns'
import type { PriceCandidate } from '../spend/useNodePricePreview'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import i18n from '../../../i18n'

import type { MediaDimensions } from '../nodes/nodeSizing'

function countsTowardGenerationBrake(kind: ReturnType<typeof classifyGenerationError>['kind']): boolean {
  return kind !== 'quota' && kind !== 'local-refusal'
}

/** Interactive validation is only for approval; author validation survives project switches. */
export type GenerationApprovalGuards =
  | { assertCurrent?: never; assertAuthorCurrent?: never }
  | { assertCurrent: () => Promise<void>; assertAuthorCurrent: (graph: RunGraph, executingNodeId: string) => Promise<void> }

export type GenerationConfirmationGuards = GenerationApprovalGuards & {
  /**
   * 谁发起的。**必填、没有缺省**：付费确认按它判（Agent 发起一律弹，spendConfirmationRequirement）。
   * 缺省成 'user' 就是 fail-open——下一个忘了报的新入口会被当成「用户点的便宜单张」静默花钱（R17：让编译器拦）。
   */
  initiator: SpendInitiator
  resend?: boolean
}

export type DeferredNodeMaterialization = {
  draftNode: GenerationCanvasNode
  /** 草稿要问的价：草稿接在哪张图上只有造草稿的一方知道（分镜那边按草稿的边连好再经 `priceCandidateOf` 问）。 */
  price: PriceCandidate
  /** 草稿读参考的那张图：卡上写画幅、时长要对着它看。 */
  graph: ComposerGraph
  materialize: () => Promise<string>
}

export type RunGenerationNodeOptions = GenerationRunInputOptions & {
  assertAuthorCurrent?: ((graph: RunGraph, executingNodeId: string) => Promise<void>) & { inspect?: ReadApproval }
  /** runId = 正在跑的这一次（运行自己报号，D9）。 */
  assertApprovedInputs?: ((graph: RunGraph, executingNodeId: string, runId?: string) => void) & { inspect?: ReadApproval }
  executor?: GenerationNodeExecutor
  initiator?: SpendInitiator
  /** 人在重发卡上点了确认：主进程发的决定号（只放行号里那几笔，主进程认）。 */
  resendDecisionId?: string
  quoteId?: string
  /** 批量卡上点确认时就定下的运行记录号（主进程已经为它开了出价）。缺省 = 这一次现起一个号（单节点 ↑）。 */
  runRecordId?: string
  /** 批量卡上点头的那一份请求（和 `runRecordId` 一起来，主进程封着同一份）。缺省 = 单节点 ↑，这一下点击就是同意。 */
  approved?: ApprovedRequest
  /** 批量入口退化成单镜时可能免弹。只给失败显示用，不参与主进程批准。 */
  priceCardShown?: boolean
  onAttemptOwned?: () => void
  /** One-shot correction appended to the provider prompt for a bounded QA retry. */
  promptSuffix?: string
  /** 队列批次 id（任务中心的调度真相源，见 generationQueueStore）。不传 = 单发，内部自建 1 节点批次。 */
  batchId?: string
  /** 这次运行所属的项目（提交那一刻签发的完整绑定）。**必填**：运行期间只认它，不重读当前项目。 */
  target: RunProjectTarget
  /** 片子里排着的那一条先不换：新的先给他看，他说行才换进去（助手替他重拍）。缺省 = 出好就换上（他自己点的重新生成）。 */
  keepsCut?: true
}

class QueueGateStoppedError extends Error {}

// target 必填：运行属于哪个项目在提交那一刻就定死。
export async function runGenerationNode(
  nodeId: string,
  options: RunGenerationNodeOptions,
): Promise<GenerationNodeResult> {
  const id = String(nodeId || '').trim()
  if (!id) throw new Error('nodeId is required')
  const { target } = options

  // 读的是运行自己项目的图（在前台读 store，不在前台读盘），绝不读切换后新项目的图。
  let initialState = await readRunGraph(target)
  while (options.batchId) {
    const gate = readQueueGate(options.batchId)
    if (gate === 'stop' || isEntryCancelled(options.batchId, id)) throw new QueueGateStoppedError()
    if (gate === 'go') break
    if ((await waitForQueueGate(options.batchId)) === 'stop' || isEntryCancelled(options.batchId, id)) throw new QueueGateStoppedError()
    initialState = await readRunGraph(target)
  }
  const edit = options.regionEdit
  const final = options.sampleFinal?.request
  const prechecked = generationNodePrecheck(initialState, id, options)
  if (!prechecked.ok) throw new Error(prechecked.message)
  const { initialNode, sample } = prechecked
  if (!initialState) throw new Error('node not found')

  if (!sample && !edit) whenRunTargetLoaded(target, () => stampUpstreamRefSnapshot(id, { nodes: initialState.nodes, edges: initialState.edges }))

  // 队列登记：批量路径由 runGenerationNodesByPlan 预先整批登记（含后续波次），单发路径自建 1 节点批次。
  // markRunning 只把 queued 翻成 running（幂等），所以两条路都能安全调。
  const ownsBatch = !options.batchId
  // 单发重试沿用当时选的样片号和清晰度，或点下去时的局部改图请求。
  const batchId = options.batchId ?? beginSingletonBatch(id, target.projectId, {
    ...(sample && final ? { draftTaskId: sample.draftTaskId, sampleFinalResolution: final.resolution } : {}),
    ...(edit ? { regionEdit: edit } : {}),
  })
  const queue = useGenerationQueueStore.getState()
  if (ownsBatch) {
    const inspect = options.assertApprovedInputs?.inspect
    const approvedPrompt = inspect?.approvedPrompt ?? ((candidateId: string) => (candidateId === id ? initialNode.prompt : undefined))
    queue.attachCanvasConsent(batchId, undefined, Object.assign(
      (graph: RunGraph, candidateId: string, plan?: import('../agent/storyboardPlan').StoryboardPlan) => inspect?.(graph, candidateId, plan),
      { approvedPrompt },
    ))
  }
  for (const entry of queue.entries) {
    if (entry.nodeId === id && entry.batchId !== batchId && entry.state === 'queued'
      && queue.batches[entry.batchId]?.projectId === target.projectId) queue.cancelEntry(entry.batchId, id, { promoted: true })
  }
  const now = nextRunStartedAt()
  // 运行记录随原项目持久化（含 projectId）：找回/重启都只认它，不认「当时打开的是哪个」。
  // attempt = 这次发给哪家的哪个模型（提交那一刻从被执行的节点读出）：失败提示点名的是它，
  // 健康记账记到的也是它——不是「失败时节点碰巧选着谁」（运行期间用户可以换家）。
  // 花钱前的确认已冻结 (模型, 供应商)（captureApprovedGenerationInputs）。
  const attempt: GenerationNodeRunAttempt | undefined = sample && final
    ? { vendorKey: sample.vendorKey, modelKey: sample.modelKey, draftTaskId: sample.draftTaskId, sampleFinalResolution: final.resolution }
    : dispatchedAttempt(initialNode)
  if (attempt && edit) attempt.editedFrom = edit.source.resultId
  const writesText = !sample && getGenerationNodeExecutionKind(initialNode.kind) === 'text'
  const run = {
    id: options.runRecordId ?? createRunId(id), status: 'queued' as const, startedAt: now, updatedAt: now, projectId: target.projectId, ...(attempt ? { attempt } : {}),
    // 文本运行写的字跟着这条记录走，落到哪在点下去这一刻定。
    ...(writesText ? { writing: startWriting(initialNode) } : {}),
  }
  queue.markRunning(batchId, id, options.ledger === 'run' ? run.id : undefined)
  let runFailure: unknown
  // 这次自己的结局（准入前只占显示、准入后按号收账）都经它投：runOwnOutcomes.ts。
  const own = createRunOwnOutcomes(target, id, run, options.ledger === 'run')
  const { reportProgress, deliverOwn: deliverOwnOutcome } = own
  const releaseActiveRun = trackActiveCanvasRun(run.id)
  // 文本运行从排队那一刻起就能停（停止钮只读 taskCancelRoute）：还没发出去时停 = 撤回——下面不调执行者、不发请求、
  // 不花钱，卡回空闲；发出去以后同一条路掐断那条流（catalogTaskActions 把它接到 abort）。
  // 要花钱的路没有这一步：能不能停由干活的一方拿到任务号后声明（ComfyUI / 本机任务）。
  const cancelFromQueue: TaskCancelRoute | undefined = writesText ? { via: 'text-stream' } : undefined
  try {
    await own.start(cancelFromQueue)
    options.onAttemptOwned?.()
    const executor = options.executor ?? generationNodeExecutor
    const savedGraph = await readRunGraph(target)
    // Validation and disk reads may outlive deletion. Never resurrect the initial snapshot.
    let state = isRunTargetLoaded(target) ? useGenerationCanvasStore.getState() : savedGraph
    if (!state) throw new Error('node not found')
    if (options.assertAuthorCurrent) {
      await options.assertAuthorCurrent(state, id)
      state = await readRunGraph(target)
    }
    const node = state?.nodes.find((candidate) => candidate.id === id)
    if (!state || !node) throw new Error('node not found')
    options.assertApprovedInputs?.(state, id, run.id)
    if (sample && final && !sampleFinalRetryOf(node, final.draftTaskId, Date.now(), final.resolution, attempt)) {
      throw new Error(i18n.t('generationCommon.sample.sourceMismatch'))
    }
    // 台词已在提示词里。出高清和局部修改只用各自的输入，不追加 QA 纠正语。
    const promptSuffix = sample || edit ? '' : options.promptSuffix
    let mediaDimensions: MediaDimensions | undefined
    // Text generation consumes the body and choices captured when this run started, the same ones its landing was planned from.
    const executionNode = sample && final
      ? sampleFinalExecutionNode(node, sample, final)
      : edit ? regionEditExecutionNode(node, edit)
      : writesText ? { ...node, contentJson: initialNode.contentJson, meta: initialNode.meta } : node
    const scopeSnapshot = semanticCanvasNodeSnapshotFromGraph(state, id) ?? undefined
    const scopeStamp = readCanvasScopeStamp()
    // 排队时已经叫停：这次就是撤回，执行者一步都不走。
    if (isTaskCancelRequested(id)) throw new LocalTaskCancelledError()
    const results = await executor(executionNode, {
      nodes: sample || edit ? [executionNode] : state.nodes,
      edges: sample || edit ? [] : state.edges,
      projectTarget: target,
      ...(options.ledger === 'run' ? {
        canvasRun: {
          runRecordId: run.id,
          ...(options.quoteId ? { quoteId: options.quoteId } : {}),
          ...(options.approved ? { approved: options.approved } : {}),
          ...(options.initiator === 'user' && options.resendDecisionId ? { resendDecisionId: options.resendDecisionId } : {}),
          ...(scopeSnapshot ? { scopeSnapshot, scopeStamp } : {}),
        },
      } : {}),
      ...(promptSuffix ? { promptSuffix } : {}),
      ...(final ? { sampleFinal: final } : {}),
      ...(edit ? { regionEdit: edit } : {}),
      // 主进程账本按本次运行号认领提交。
      idempotencyKey: run.id,
      // S2:catalog 任务各阶段回报 → 节点进度(人话已由 narrate 翻好)。整帧原样转交、补上这次的运行号：
      // 心跳、报数、取消路径各在自己那一栏，这里不挑字段（挑了就会漏掉新栏）。
      onProgress: (progress) => { reportProgress({ ...progress, runId: run.id }) },
      onTextDelta: own.reportText,
      onMediaDimensions: (dimensions) => { mediaDimensions = dimensions },
    })
    const deliveryFailure = await own.drained()
    if (deliveryFailure) throw deliveryFailure
    // 一次运行交回几张就落几张：每张都按这次的运行记录号投（同一个合并规则），按上游顺序，最后一张是最新的版本。
    const prior = isRunTargetLoaded(target)
      ? useGenerationCanvasStore.getState().nodes.find(node => node.id === id)
      : undefined
    let landedInOpenProject = false
    for (const result of results) {
      landedInOpenProject = await deliverOwnOutcome({ kind: 'result', result, runId: run.id, ...(mediaDimensions ? { mediaDimensions } : {}) })
    }
    autoSaveGenerated(results, (initialNode.title || '').trim(), target)
    // 批量重生成也要走回填闸（与单发路径同款）：位置不变、clip 换新产物 URL；无引用时 no-op。
    // 只有这张图就是当前图才对账（D7）：比它新的运行已经成功时，它只进了版本历史，时间轴不动。
    const latest = results[results.length - 1]!
    if (!options.keepsCut) whenRunTargetLoaded(target, () => {
      const live = useGenerationCanvasStore.getState()
      const current = live.nodes.find(node => node.id === id)
      if (current?.result?.id !== latest.id) return
      if (reconcilePrimaryChange(id, latest, { generated: prior?.result, priorMeta: prior?.meta })) {
        useGenerationCanvasStore.setState(getHistoryFlags())
      }
    })
    if (landedInOpenProject) recordNodeModelSuccess(run.attempt)
    // 写完了但原文动过、没换上：正文还是原来的，接着它的节点不该往下跑。
    if (writesText && (await readRunGraph(target))?.nodes.find((entry) => entry.id === id)?.runs?.find((entry) => entry.id === run.id)?.writing) throw new LocalTaskCancelledError(true)
    queue.markSettled(batchId, id, 'success')
    if (landedInOpenProject) await persistActiveWorkbenchProjectNow().catch((error) => logRendererWarn('generation-result-persist-failed', { nodeId: id }, error))
    // 返回这次最新的那张（成为当前图的就是它，时间轴据它对账）。
    return latest
  } catch (caughtError: unknown) {
    const error = (await own.drained()) ?? caughtError
    runFailure = error
    // Both explicit cancellation and its polling race return to idle without penalizing model health.
    if (isLocalTaskCancelledError(error) || isTaskCancelRequested(id)) {
      // 单镜 Run 路：只是渲染层不等了——还在路上的交给主进程观察者收完，钱花了的结果照样进项目。
      if (options.ledger === 'run') void releaseCanvasShotRun({ projectId: target.projectId, runRecordId: run.id }).catch(() => undefined)
      // 供应商从没收下的不留一条「已取消」：那会压住上一条「可找回」，付过钱的那次就取不回来了。
      if (isTaskNeverSent(id, run.id) || (isLocalTaskCancelledError(error) && error.neverSent)) await own.neverSent()
      else await deliverOwnOutcome({ kind: 'status', runId: run.id, status: 'idle' })
      // 用户主动停的：不进刹车计数（模型没挂，是人喊停的）。
      queue.markSettled(batchId, id, 'cancelled', { countsTowardBrake: false })
      throw isLocalTaskCancelledError(error) ? error : new LocalTaskCancelledError()
    }

    // A polling timeout remains recoverable from its persisted taskId; it is not a model failure.
    if (isRecoverableTimeoutError(error)) {
      await deliverOwnOutcome({ kind: 'status', runId: run.id, status: 'recoverable', error: error.message })
      // 上游没有明确判死（可能仍在跑/已出片）→ 健康记账不算失败，刹车也不该算。
      queue.markSettled(batchId, id, 'error', {
        error: error.message,
        countsTowardBrake: false,
      })
      throw error
    }
    // A retrieval-stage failure stays recoverable using the current original node's taskId;
    // retrievalRecovery distinguishes this already-paid task from a new paid retry.
    const latest = (await readRunGraph(target))?.nodes.find(n => n.id === id)
    const blocked = retrievalRecoverableMessage(error, latest)
    if (blocked) {
      // 不记模型失败（丢的只是取回），但刹车照记：后续每条多半会同样失败而提交侧照旧扣费。
      await deliverOwnOutcome({ kind: 'status', runId: run.id, status: 'recoverable', error: blocked })
      queue.markSettled(batchId, id, 'error', { error: blocked })
      throw error
    }
    const rawMessage = describeOpaqueFailure(error)
    if (isOpenGenerationRefusal(rawMessage)) {
      // 主进程拒了 = 这次从来不是一次运行（D3）：不写记录、不回滚（runOwnOutcomes.refused）。
      await own.refused()
      queue.markSettled(batchId, id, 'cancelled', { countsTowardBrake: false })
      if (options.initiator === 'user') {
        const open = await canvasOpenRuns({ projectId: target.projectId, nodeId: id })
        whenRunTargetLoaded(target, () => { synchronizeCanvasOpenRuns(target.projectId, open) })
      }
      throw error
    }
    const kind = classifyGenerationError(rawMessage).kind
    if (kind !== 'local-refusal' && isRunTargetLoaded(target)) recordNodeModelFailure(run.attempt)
    // Store the RAW message (describeOpaqueFailure only fills in when there is none): NodeErrorReport
    // runs classifyGenerationError over it, and a plain string needs no persisted-shape migration.
    const settlement = readTaskSettlementErrorMeta(error)
    // 有出价草稿不代表弹过确认卡。没弹过只报告报价变了，不给下次普通单镜加一道确认。
    const failure = options.priceCardShown === false && requiresGenerationRequote(rawMessage) ? 'generation_quote_changed' : rawMessage
    await deliverOwnOutcome({ kind: 'status', runId: run.id, status: 'error', error: failure, ...settlement })
    queue.markSettled(batchId, id, 'error', {
      error: rawMessage,
      countsTowardBrake: countsTowardGenerationBrake(kind),
      pauseReason: kind === 'network' || kind === 'network-not-ready' ? 'network' : undefined,
    })
    throw error
  } finally {
    releaseActiveRun()
    // A rejected disk write/read must not strand the original queue entry as running.
    const entry = useGenerationQueueStore.getState().entries.find(item => item.batchId === batchId && item.nodeId === id)
    if (entry?.state === 'running' || entry?.state === 'queued') {
      queue.markSettled(batchId, id, 'error', {
        error: describeOpaqueFailure(runFailure), countsTowardBrake: false,
      })
    }
    // 取消登记与活预览帧都是会话瞬态：任务收尾（成/败/取消）一律清，防泄漏到下一次生成。
    clearTaskCancel(id)
    useNodeLivePreviewStore.getState().clearPreview(id)
    // 单发路径的批次由本函数自建，也由本函数收尾（批量路径归 runGenerationNodesByPlan 收）。
    if (ownsBatch) useGenerationQueueStore.getState().finishBatch(batchId)
  }
}

export type RunGenerationNodesBatchOptions = Omit<RunGenerationNodeOptions, 'ledger' | 'runRecordId' | 'quoteId' | 'approved' | 'sampleFinal' | 'regionEdit'> & {
  /**
   * 批量卡上点了确认之后，每一个要花钱的节点手里的同意（运行记录号 + 点头的那一份请求）。在这里的节点走单镜 Run（它自己那一份），
   * 不在这里的是不花钱的本地 / 文本节点。缺省 = 这一批没有要花钱的节点。
   */
  canvasConsents?: CanvasConsents
  /** Maximum concurrent runs. Defaults to 6（用户拍板：同一波内尽量并行，框选 6 个镜头能一起跑，
   *  不再一个一个来）。有依赖的镜头仍按波次串行（锚先于镜头），这只调「同波内同时几个」。上限 8。 */
  concurrency?: number
  /** Called whenever a node finishes (success or failure) so the UI can update progress. */
  onNodeResult?: (
    event: { ok: true; nodeId: string; result: GenerationNodeResult } | { ok: false; nodeId: string; error: Error },
  ) => void
}

/**
 * Run a batch of generation nodes with bounded concurrency. Each node
 * goes through the same submission and failure handling as `runGenerationNode`,
 * so callers can still display a per-node retry button if a run fails.
 * This is the runtime used by the storyboard demo's "全部生成" action.
 *
 * 这是 GUI 画布批量的**唯一自有派发循环**（D2：画布一台发动机，Agent 草稿与手工节点同走这里）。
 * check:batch-machines 门岗钉死 runGenerationNode 调用点不外扩（别在别处再起第四台批量循环）。
 */
export async function runGenerationNodesBatch(
  nodeIds: readonly string[],
  options: RunGenerationNodesBatchOptions,
): Promise<RunGenerationNodesBatchResult> {
  const queue = nodeIds
    .map((value) => String(value || '').trim())
    .filter((value, index, array) => Boolean(value) && array.indexOf(value) === index)
  const concurrency = normalizeCanvasBatchConcurrency(options.concurrency)
  const successes: RunGenerationNodesBatchResult['successes'] = []
  const failures: RunGenerationNodesBatchResult['failures'] = []
  const skipped: RunGenerationNodesBatchResult['skipped'] = []
  let cursor = 0

  const skipRemaining = () => {
    while (cursor < queue.length) {
      const nodeId = queue[cursor++]!
      skipped.push({ nodeId, because: droppedBecause(options.batchId, nodeId) })
    }
  }

  async function worker(): Promise<void> {
    while (cursor < queue.length) {
      // 闸一：批次被整体取消 → 跳出；因网络或连续失败暂停 → 在此挂起，等用户「继续」或「全部取消」。
      // 不传 batchId 时恒 'go'，退化回接队列前的行为。
      if ((await waitForQueueGate(options.batchId)) === 'stop') { skipRemaining(); break }
      if (readQueueGate(options.batchId) !== 'go') continue
      if (cursor >= queue.length) break
      // 「取下一个」只看队列的先后（他点过「先生成这镜」就排在前面）；队列里没有的（已取消的）按原顺序走到。
      const next = nextQueuedNodeId(options.batchId, queue.slice(cursor))
      if (next) queue.splice(cursor, 0, ...queue.splice(queue.indexOf(next, cursor), 1))
      const nodeId = queue[cursor++]!
      // 闸二：这一个被单独取消了 → 直接跳过。**零 vendor 调用零扣费**，这就是「取消不产生费用」的兑现处。
      if (isEntryCancelled(options.batchId, nodeId)) { skipped.push({ nodeId, because: droppedBecause(options.batchId, nodeId) }); continue }
      try {
        let ready = false
        let stopped = false
        while (!ready) {
          const node = (await readRunGraph(options.target))?.nodes.find(value => value.id === nodeId)
          const openRuns = generationNodeLedger(node) ? await canvasOpenRuns({ projectId: options.target.projectId, nodeId }) : []
          const gate = readQueueGate(options.batchId)
          if (gate === 'stop') { skipped.push({ nodeId, because: 'stopped' }); skipRemaining(); stopped = true; break }
          if (gate === 'pause') {
            if ((await waitForQueueGate(options.batchId)) === 'stop') { skipped.push({ nodeId, because: 'stopped' }); skipRemaining(); stopped = true; break }
            if (isEntryCancelled(options.batchId, nodeId)) { skipped.push({ nodeId, because: droppedBecause(options.batchId, nodeId) }); break }
            continue
          }
          if (isEntryCancelled(options.batchId, nodeId)) { skipped.push({ nodeId, because: droppedBecause(options.batchId, nodeId) }); break }
          if (openRuns.length) {
            skipped.push({ nodeId, because: openRuns.some(run => run.reason === 'unretrieved') ? 'confirmation-required' : 'already-running' })
            if (options.batchId) useGenerationQueueStore.getState().markSettled(options.batchId, nodeId, 'cancelled', { countsTowardBrake: false })
            const consent = options.canvasConsents?.get(nodeId)
            if (consent) withdrawCanvasShots({ projectId: options.target.projectId, runRecordIds: [consent.runRecordId], by: 'stopped' })
            break
          }
          ready = true
        }
        if (stopped) break
        if (!ready) continue
        const result = await runGenerationNode(nodeId, {
          assertAuthorCurrent: options.assertAuthorCurrent,
          assertApprovedInputs: options.assertApprovedInputs,
          executor: options.executor,
          priceCardShown: options.priceCardShown,
          target: options.target,
          ...(options.claimAdmittedByHost ? { claimAdmittedByHost: true as const } : {}),
          ...(options.keepsCut ? { keepsCut: true as const } : {}),
          ...(options.canvasConsents?.has(nodeId) ? { ledger: 'run' as const, ...options.canvasConsents.get(nodeId)! } : {}),
          ...(options.batchId ? { batchId: options.batchId } : {}),
        })
        successes.push({ nodeId, result })
        options.onNodeResult?.({ ok: true, nodeId, result })
      } catch (error: unknown) {
        if (error instanceof QueueGateStoppedError) {
          skipped.push({ nodeId, because: 'stopped' })
          if (readQueueGate(options.batchId) === 'stop') { skipRemaining(); break }
          continue
        }
        const normalizedError = error instanceof Error ? error : new Error(String(error))
        if (isOpenGenerationRefusal(normalizedError.message)) {
          const confirmation = requiresResendConfirmation(normalizedError)
          skipped.push({ nodeId, because: confirmation ? 'confirmation-required' : 'already-running' })
          continue
        }
        if (isLocalTaskCancelledError(error)) skipped.push({ nodeId, because: error.textKept ? 'text-kept' : 'stopped' })
        else failures.push({ nodeId, error: normalizedError })
        options.onNodeResult?.({ ok: false, nodeId, error: normalizedError })
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker())
  await Promise.all(workers)
  return { totalCount: queue.length, successes, failures, skipped }
}

/**
 * 单节点生成/重试/生成变体的轻确认 + 跑。要花钱的走单镜 Run（这一下点击就是批准，主进程记账）；文本走流式口，本地 ComfyUI 用 Run 保存收据。
 * rerun=true 是「基于此生成变体」：先复制出新节点再跑；普通重新生成走 regenerateNodeInPlace。
 */
const preparingSingleGeneration = new Map<string, symbol>()
type SingleNodeRunOptions = {
  /** 任务中心合并卡上已经问过这一笔。 */
  shown?: PriceCandidate
  rerun?: boolean
  title?: string
  confirmLabel?: string
  prepareDependencies?: () => boolean
  deferredMaterialization?: DeferredNodeMaterialization
  /**
   * 出高清（节点下方那一行的按钮）：从这条样片出成片，只带样片号和目标清晰度。第一次不问、按下就发（和单个生成一样）；
   * 本节点版本栈里已有这条样片出的高清版 → 先弹「再发一次」卡（只换文案、主按钮印价），取消什么都不发。
   */
  sampleFinal?: SampleFinalRequest
  /** 改一块（图上框好、写好那句话之后的发送键）：照这份冻住的请求（或异步编码回调）改，原位多一版。问不问、怎么记账和单个生成一样。 */
  regionEdit?: RegionEditRequest | (() => Promise<RegionEditRequest | GenerationRunOutcome>)
  /** 这一次真的开跑了（运行记录已经落在节点上）：在等结局的那一方到这里就知道，不必等出图。 */
  onStarted?: () => void
}
export async function confirmAndRunNode(nodeId: string, opts: SingleNodeRunOptions & GenerationConfirmationGuards): Promise<GenerationRunOutcome> {
  // 局部改图和待落地的草稿各有独立报价与输入，不能和出高清共用一次批准。
  if (opts.sampleFinal && (opts.regionEdit || opts.deferredMaterialization)) throw new Error(i18n.t('generationCommon.sample.sourceMismatch'))
  // 点「生成」即动作起点：签发此刻打开的项目。提交前（含异步画圈与确认卡）换了项目 = 取消，没花钱；
  // 一旦提交，运行归原项目（target），之后切页/切项目都不取消它。
  const project = withProjectAction((issued) => issued)
  if (!project) return 'unavailable'
  const preparingKey = `${project.binding.projectId}\u0000${nodeId}`
  if (preparingSingleGeneration.has(preparingKey)) return 'nothing-to-run'
  // 这一镜还在排队、同意也还在：发它的是原来那一批。键盘、别的入口走到这里也不另发一次。
  const held = readQueuedSendState(nodeId)
  if (!opts.rerun && !opts.sampleFinal && !opts.regionEdit && !opts.deferredMaterialization && (held === 'jump' || held === 'wait')) return 'nothing-to-run'
  const intent = Symbol()
  preparingSingleGeneration.set(preparingKey, intent)
  const ready = (preparing = false) => {
    if (preparing && preparingSingleGeneration.has(preparingKey) && preparingSingleGeneration.get(preparingKey) !== intent) return false
    if (preparing) preparingSingleGeneration.set(preparingKey, intent)
    else if (preparingSingleGeneration.get(preparingKey) === intent) preparingSingleGeneration.delete(preparingKey)
    return true
  }
  let releasePrices: (() => void) | undefined
  let optimisticRunId: string | undefined
  const clearAttempt = async () => {
    if (!optimisticRunId) return
    const runId = optimisticRunId
    optimisticRunId = undefined
    await deliverRunOutcome(project.binding, nodeId, { kind: 'attempt-refused', runId })
  }
  try {
    let edit: RegionEditRequest | undefined
    if (typeof opts.regionEdit === 'function') {
      const prepared = await opts.regionEdit()
      if (typeof prepared === 'string') return prepared
      if (!isProjectExecutionContextCurrent(project)) return 'unavailable'
      edit = prepared
    } else {
      edit = opts.regionEdit
    }
    const projectId = project.binding.projectId
    let assertApprovedInputs = opts.deferredMaterialization
      ? undefined
      : captureApprovedGenerationInputs([nodeId])
    const graph = useGenerationCanvasStore.getState()
    const node = opts.deferredMaterialization?.draftNode ?? graph.nodes.find(n => n.id === nodeId)
    const inputNode = node && edit ? regionEditExecutionNode(node, edit) : node
    const inputGraph = inputNode && edit ? { nodes: [inputNode], edges: [] } : graph
    // 直发才需要抢先显示排队。取回和失败卡在裁决期间仍归原运行，确认后由 own.start 接手。
    // 旧版可能已删掉主进程的索引。原卡上的取回凭据只能要求先问，不能替人同意。
    const repeatMayCharge = !opts.rerun && (
      classifyGenerationError(node?.error ?? '').kind === 'custom-script-stalled'
      || Boolean(node && hasRecoveryCard(node) && recoveryTaskId(node))
    )
    const resend = opts.resend || repeatMayCharge
    const direct = !opts.rerun && !opts.deferredMaterialization && !opts.sampleFinal && !resend
    const available = (node?.status ?? 'idle') === 'idle' || node?.status === 'success'
    if (direct && available && node && !isGenerationNodeBusy(node) && canRunGenerationNode(inputNode, inputGraph)) {
      const runId = createRunId(nodeId)
      optimisticRunId = runId
      await deliverRunOutcome(project.binding, nodeId, {
        kind: 'attempt-started', runId, progress: queuedRunProgress(runId, edit ? { editedFrom: edit.source.resultId } : {}),
      })
    }
    // 要不要问、放行哪几笔只由主进程定（canvasResendDecide）；这里只报「我想再发一次」和身份，照它的判定弹现成那张卡。
    const decideResend = (resend: boolean): Promise<CanvasResendDecision> => {
      // 占位会收起错误。第一次裁决仍看点击时的原始失败，重问才取最新状态。
      const current = optimisticRunId ? node : useGenerationCanvasStore.getState().nodes.find(value => value.id === nodeId) ?? node
      const productionRunId = productionMetaOf({ meta: current?.meta })?.runId
      const failure = current?.error || failedSampleFinalOf(current?.runs)?.error || failedRegionEditOf(current?.runs)?.error
      return canvasResendDecide({
        projectId, nodeId, resend, initiator: opts.initiator ?? '',
        // 出高清、改一块没成时节点照成功画、原因只在记录上，也要按它判「结果不明」。
        resultUnknown: repeatMayCharge || Boolean(failure && classifyGenerationError(failure).primary === 'release-regenerate'),
        ...(productionRunId ? { production: { runId: productionRunId } } : {}),
      })
    }
    // 高清原单是否可附着由 submit 按样片号决定。先按节点问 openRuns 会给同一笔在途单误弹重发卡。
    const checkNodeResend = !opts.sampleFinal && (resend || (!opts.rerun && generationNodeLedger(inputNode)))
    const first: CanvasResendDecision = checkNodeResend ? await decideResend(Boolean(resend)) : { action: 'send' }
    if (first.action === 'refuse') {
      const message = first.reason ? `${first.code}: ${first.reason}` : first.code
      throw Object.assign(new Error(message), { code: first.code, reason: first.reason })
    }
    if (opts.prepareDependencies?.()) return 'nothing-to-run'
    // 普通输入批准忽略节点自己的输出。样片恰好来自输出，打开确认卡前就要认定原连接和型号。
    const source = opts.sampleFinal && node ? sampleByTaskId(node, opts.sampleFinal.draftTaskId) : null
    const request = opts.sampleFinal && node ? sampleFinalRetryOf(node, opts.sampleFinal.draftTaskId, Date.now(), opts.sampleFinal.resolution) : null
    const approvedFinal = source && request ? { source, request } : undefined
    if (opts.sampleFinal && !approvedFinal) throw new Error(i18n.t('generationCommon.sample.unavailable'))
    // 出高清只用原样片的连接和型号。确认、耗时和用料与执行一样，不借当前节点的模型或上游参考。
    const spending = node && approvedFinal
      ? sampleFinalExecutionNode(node, approvedFinal.source, approvedFinal.request)
      : inputNode
    const card = singleNodeSpendCard({ project, nodeId, node, spending, graph, sampleFinal: approvedFinal, regionEdit: edit, opts })
    releasePrices = card.release
    let resendDecisionId: string | undefined
    const askToResend = async (decision: Extract<CanvasResendDecision, { action: 'ask' }>): Promise<GenerationRunOutcome | null> => {
      const resolved = await resolveSingleNodeResendPrompt({
        project,
        nodeId,
        fallbackNode: node,
        decision,
        sampleFinal: approvedFinal,
        resendPrice: card.resendPrice,
        assertBeforeRelease: async () => {
          await card.checkPrice()
          project.assertCurrent()
          if (assertApprovedInputs && assertApprovedInputs.inspect(useGenerationCanvasStore.getState(), nodeId) !== 'ok') {
            throw new Error('generation_input_changed')
          }
        },
        precheckBeforeRelease: async (releasing) => {
          const liveGraph = useGenerationCanvasStore.getState()
          const liveNode = opts.deferredMaterialization?.draftNode ?? liveGraph.nodes.find((candidate) => candidate.id === nodeId)
          if (!liveNode) return 'node not found'
          const liveSpending = edit ? regionEditExecutionNode(liveNode, edit) : liveNode
          const liveSpendingGraph = edit ? { nodes: [liveSpending], edges: [] } : liveGraph
          await ensureGenerationNodeCatalogHydrated(liveSpending, liveSpendingGraph, approvedFinal?.request)
          const latestGraph = useGenerationCanvasStore.getState()
          const latestNode = opts.deferredMaterialization?.draftNode ?? latestGraph.nodes.find((candidate) => candidate.id === nodeId)
          const latestSpending = latestNode && edit ? regionEditExecutionNode(latestNode, edit) : latestNode
          const checked = generationNodePrecheck(latestGraph, nodeId, {
            draftNode: opts.deferredMaterialization?.draftNode,
            sampleFinal: approvedFinal,
            regionEdit: edit,
            ...(approvedFinal || generationNodeLedger(latestSpending) ? { ledger: 'run' as const } : {}),
            releasing,
          })
          return checked.ok ? null : checked.message
        },
      })
      if ('outcome' in resolved) return resolved.outcome
      resendDecisionId = resolved.decisionId
      return null
    }
    const resending = first.action === 'ask'
    if (resending || card.show) await clearAttempt()
    if (resending) {
      const outcome = await askToResend(first)
      if (outcome) return outcome
    }
    const ok = resending || await card.ask()
    // **这一行就是那个结局**：2026-09-22 之前它是一个裸 `return`，Agent 那一侧因此读不到
    // 「他点了取消」（见 `generationRunOutcome.ts`）。换了项目被收走的卡没有人答过，不能算他取消。
    if (!isProjectExecutionContextCurrent(project)) return 'unavailable'
    if (!ok) return 'declined'
    await opts.assertCurrent?.()
    if (!isProjectExecutionContextCurrent(project)) return 'unavailable'
    let runId = nodeId
    if (opts.deferredMaterialization) {
      runId = await opts.deferredMaterialization.materialize()
      if (!runId) return 'unavailable'
      assertApprovedInputs = captureApprovedGenerationInputs([runId])
    }
    const runNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === runId) ?? node
    if (opts.rerun) {
      assertApprovedInputs?.(useGenerationCanvasStore.getState(), nodeId)
      const dup = useGenerationCanvasStore.getState().duplicateNodeForRegeneration(nodeId)
      if (!dup) return 'unavailable'
      runId = dup.id
      assertApprovedInputs = captureApprovedGenerationInputs([runId])
      // 副本落在屏外时由画布边缘提示指路；不再替用户把画布挪过去（2026-09-25「程序不再主动平移画布」）。
    }
    let attemptOwned = false
    for (let attempt = 0; attempt < 2; attempt += 1) {
      attemptOwned = false
      try {
        await runGenerationNode(runId, {
          runRecordId: optimisticRunId,
          ...(card.quoteId ? { quoteId: card.quoteId } : {}),
          onAttemptOwned: () => {
            attemptOwned = true
            optimisticRunId = undefined
            ready()
            opts.onStarted?.()
          },
          assertAuthorCurrent: opts.assertAuthorCurrent,
          assertApprovedInputs,
          ...(approvedFinal || generationNodeLedger(edit ? spending : runNode) ? { ledger: 'run' as const } : {}),
          initiator: opts.initiator,
          resendDecisionId,
          target: project.binding,
          ...(approvedFinal ? { sampleFinal: approvedFinal } : {}),
          ...(edit ? { regionEdit: edit } : {}),
        })
        break
      } catch (error) {
        if (optimisticRunId) await clearAttempt()
        if (approvedFinal && !attemptOwned) throw error
        const failureMessage = describeOpaqueFailure(error)
        if (!isOpenGenerationRefusal(failureMessage) || opts.initiator !== 'user' || attempt > 0) {
          if (!attemptOwned) {
            if (failureMessage && failureMessage !== 'node not found' && !isLocalTaskCancelledError(error)) {
              reportCanvasFeedback(failureMessage, 'error', { identity: `node:${runId}`, reason: 'generation-precheck-failed', projectId, nodeIds: [runId] })
            }
            return 'unavailable'
          }
          break
        }
        if (!ready(true)) return 'nothing-to-run'
        const again = await decideResend(true)
        if (again.action !== 'ask') return 'unavailable'
        const outcome = await askToResend(again)
        if (outcome) return outcome
      }
    }

    // 提交已经发出去了（跑挂了由任务队列记失败），对「用户同不同意这次」这一格就是 started。
    return attemptOwned ? 'started' : 'unavailable'
  } finally {
    releasePrices?.()
    ready()
    if (optimisticRunId) await clearAttempt()
  }
}

/** Re-generate in place: retain node identity, add the result to its existing history, and
 * reconcile timeline references. confirmAndRunNode({ rerun: true }) remains the duplicate action. */
export async function regenerateNodeInPlace(
  nodeId: string,
  // 确认卡可带调用方的动作名（如分镜表「用新图重跑」）：用户点的是什么，卡上就回声什么，
  // 不让一张通用「重新生成」卡吃掉刚建立的语境（R16 情绪走查：小白在这一步会迟疑
  // 「到底用没用新图」）。缺省仍是「重新生成」，画布 composer 等既有调用方零变化。
  opts: { title?: string; confirmLabel?: string } & GenerationConfirmationGuards,
): Promise<GenerationRunOutcome> {
  return confirmAndRunNode(nodeId, opts)
}
