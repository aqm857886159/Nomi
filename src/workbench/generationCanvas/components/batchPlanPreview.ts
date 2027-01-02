import { requiresResendConfirmation } from '../../../../electron/shared/generationFailureDetect'
import { classifyGenerationError } from '../../observability/classifyError'
import { declareStoreLifetime } from '../../project/storeLifetime'
// 批量执行计划预览态(harness S2b,样张方案 A:画布原位确认)。
// 语义铁律:进入预览 ≠ 开始生成——确认前零 vendor 调用零扣费;取消即散,画布零变化。
import { create } from 'zustand'
import { reportCanvasFeedback } from './canvasFeedback'
import { batchPlacement, notifyBatchResult, type BatchPlacement } from './batchPlacement'
import { isProjectExecutionContextCurrent, withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { captureApprovedGenerationInputs, type RunGraph, type RunProjectTarget } from '../runner/runProjectDelivery'
import { type GenerationConfirmationGuards } from '../runner/generationRunController'
import { runGenerationNodesByPlan } from '../runner/generationRunWaves'
import { type CardPrices, confirmGenerationSpend, describeGenerationCost, generationCostContextForNodes, planRowTicked, spendCostKindForNodes, withGenerationEtaStats } from '../spend/spendConfirm'
import { canvasOpenRuns, consentCanvasShots, withdrawCanvasShots } from '../../api/taskApi'
import { approveCanvasRequests, consentRecordIds, consentsOf, unsendableNow, type CanvasConsent, type CanvasConsents } from '../runner/approvedCanvasRequest'
import { narrowGenerationScope, type GenerationScopePlan, type ScopeFacts } from '../../../../electron/shared/agentCapabilities/generationShotScope'
import { noRunSinceAsk, runAtAsk, scopeFactsOf, type ScopeGraph } from '../runner/generationScopeFacts'
import type { GenerationRunOutcome } from '../runner/generationRunOutcome'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import i18n from '../../../i18n'
import { normalizeCanvasBatchConcurrency } from './canvasProductionScope'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import type { PlanRow } from '../../shared/PlanRows'
import type { PriceCandidate } from '../spend/useNodePricePreview'
import { planQuotes, stillAsShown, type ShownQuotes } from '../spend/shownQuote'

export type BatchPlanOptions = GenerationConfirmationGuards & {
  filterBeforeEnqueue?: (nodeIds: string[]) => string[]
  concurrency?: number
  onConsented?: (runIds: string[]) => void
  /** 点头后、后续波次发出前被用户改过而离开本批的节点 id（由调用方按需给助手发「第 N 镜改过，没发」）。 */
  onEditedSkipped?: (nodeIds: readonly string[]) => void | Promise<void>
  /** 前一张卡上他看过价的那几份（分镜整批、任务中心「全部重试」）：现在要发的每一份都还是它，就不再弹第二张。 */
  shown?: ShownQuotes
  /** 前一张卡上已经写明发不出去、没算在里面的那几个：不因为它们再弹一张，也不替他发。 */
  unsendable?: ReadonlyMap<string, Error>
  deferredMaterialization?: DeferredStoryboardPlan
  /** 一张付费确认里按项勾选。 */
  itemized?: ItemizedBatch
}

/** 逐项勾选的批量：候选行（id = 节点 id）。默认勾哪些、哪些锁住由调用方在行里写好；确认后按用户勾的重建执行计划。 */
export type ItemizedBatch = { rows: readonly PlanRow[] }

export const BATCH_RUN_TOAST_ID = 'canvas-batch-run'

export type DeferredStoryboardPlan = {
  draftNodes: readonly GenerationCanvasNode[]
  /** 草稿要问的价：草稿接在哪张图上只有造草稿的一方知道（分镜那边按草稿的边连好再经 `priceCandidateOf` 问）。 */
  price: readonly PriceCandidate[]
  /** 这几份草稿读参考的那张图：卡上写画幅、时长要对着它看。 */
  graph: ComposerGraph
  materialize: (landed?: (draftId: string, nodeId: string) => void) => Promise<GenerationScopePlan>
}

type BatchPlanPreviewState = {
  plan: GenerationScopePlan | null
  running: boolean
  open: (plan: GenerationScopePlan) => void
  cancel: () => void
  confirm: () => Promise<void>
}

export const useBatchPlanPreviewStore = create<BatchPlanPreviewState>()((set, get) => ({
  plan: null,
  running: false,
  open: (plan) => set({ plan, running: false }),
  cancel: () => set({ plan: null, running: false }),
  confirm: async () => {
    const { plan, running } = get()
    if (!plan || running) return
    const projectId = withProjectAction((project) => project.binding.projectId) ?? ''
    set({ running: true })
    try {
      await confirmAndRunPlan(plan, { initiator: 'user', placement: batchPlacement({ kind: 'selection', nodeIds: plan.members }) })
      set({ plan: null })
    } catch (error: unknown) {
      reportCanvasFeedback(
        error instanceof Error && error.message
          ? error.message
          : i18n.t('generationCommon.batchPlan.authorizationFailed'),
        'error',
        { projectId, identity: `batch-plan:${plan.waves.flat().slice().sort().join(':')}`, reason: 'authorization', nodeIds: plan.waves.flat() },
      )
      return
    } finally {
      set({ running: false })
    }
  },
}))

/**
 * 被拦下的节点(上游参考没生成 / 循环) → 人话提示文案；无 blocked 返回 null。
 * 「缺啥提示啥」：不再把 blocked 算进总数静默丢，而是明确告诉用户哪些没跑、为什么、怎么办。
 */
export function describeBlockedNotice(plan: Pick<GenerationScopePlan, 'blocked'>): string | null {
  if (plan.blocked.length === 0) return null
  const cycle = plan.blocked.filter((b) => b.reason === 'cycle').length
  const waiting = plan.blocked.length - cycle
  const parts: string[] = []
  if (waiting > 0) parts.push(i18n.t('generationCommon.batchPlan.waitingUpstream', { count: waiting }))
  if (cycle > 0) parts.push(i18n.t('generationCommon.batchPlan.cyclicReferences', { count: cycle }))
  return i18n.t('generationCommon.batchPlan.blockedNotice', {
    details: parts.join(i18n.t('generationCommon.batchPlan.detailSeparator')),
  })
}

/**
 * 卡上点了确认之后，这一批里每一个要花钱的节点：先把要发的那一份请求造好，再交主进程各开一份出价并封住它
 * （一镜一个单镜 Run，出价开着 = 这一镜这一份请求他同意了）。文本节点不在里面。
 */
async function consentMediaNodes(plan: GenerationScopePlan, projectTarget: RunProjectTarget, known: ReadonlyMap<string, Error>, shown?: ShownQuotes): Promise<{ consents: Map<string, CanvasConsent>; runIds: string[]; unsendable: Map<string, Error> }> {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const { shots, unsendable } = await approveCanvasRequests({ plan, graph: { nodes, edges }, projectTarget, known })
  for (const shot of shots) {
    const quoteId = shown?.get(shot.nodeId)?.quoteId
    if (quoteId) shot.quoteId = quoteId
  }
  const runIds = shots.length ? await consentCanvasShots({ projectId: projectTarget.projectId, shots }) : []
  return { consents: new Map(consentsOf(shots)), runIds, unsendable }
}

/** 卡上那一句「另有 N 个现在发不出去，没算在里面：为什么」。都发得出去 → 空。 */
export function unsendableNotice(stuck: ReadonlyMap<string, Error>): string {
  if (!stuck.size) return ''
  const reasons = new Set([...stuck.values()].map((error) => classifyGenerationError(error.message).reason))
  return i18n.t('generationCommon.batchPlan.unsendable', { count: stuck.size, reason: [...reasons].join(i18n.t('generationCommon.batchPlan.detailSeparator')) })
}

/** 逐项确认前预估可跑节点：先按默认勾选项分波，再从原计划探查默认未勾项，避免被拦未勾项传染下游或被占同辈裁掉未勾项。 */
function previewItemizedScope(
  plan: GenerationScopePlan,
  selectableIds: readonly string[],
  checkedIds: ReadonlySet<string>,
  facts: ScopeFacts,
): { ids: string[]; blockedPlan: GenerationScopePlan } {
  const defaultPlan = narrowGenerationScope(plan, selectableIds.filter(id => checkedIds.has(id)), facts)
  const runnable = new Set(defaultPlan.waves.flat())
  const uncheckedIds = selectableIds.filter(id => !checkedIds.has(id))
  let fallbackBlocked = defaultPlan
  if (uncheckedIds.length) {
    const combined = narrowGenerationScope(plan, [...runnable, ...uncheckedIds], facts)
    if (!combined.blocked.length) {
      for (const id of combined.waves.flat()) runnable.add(id)
    } else {
      fallbackBlocked = combined
      for (let grew = true; grew;) {
        grew = false
        for (const id of uncheckedIds) {
          if (runnable.has(id)) continue
          const trial = narrowGenerationScope(plan, [...runnable, id], facts)
          if (!trial.blocked.length && trial.waves.some(wave => wave.includes(id))) { runnable.add(id); grew = true }
        }
      }
    }
  }
  const ids = selectableIds.filter(id => runnable.has(id))
  return { ids, blockedPlan: ids.length || defaultPlan.blocked.length ? defaultPlan : fallbackBlocked }
}

/** 出这一批的确认卡：张数、约价只算发得出去的，发不出去的写明为什么；给了清单就逐项勾。回他点没点同意。 */
async function askOnCard({ project, options, stuck, waves, nodes, price, rows, onToggle, onPriceConfirmed }: {
  project: ProjectExecutionContext
  options: BatchPlanOptions
  stuck: ReadonlyMap<string, Error>
  waves: GenerationScopePlan['waves']
  nodes: readonly (GenerationCanvasNode | undefined)[]
  /** 卡上的预估问的是这批每一个要发的节点（逐项时含默认没勾的，卡上按勾选过滤），和发送键 / 批量条同一个问价入口。 */
  price: readonly PriceCandidate[]
  rows: readonly PlanRow[] | undefined
  onToggle: (id: string, checked: boolean) => void
  onPriceConfirmed: (card: CardPrices) => void
}): Promise<boolean> {
  const card = { project, onPriceConfirmed, drafts: Boolean(options.deferredMaterialization), initiator: options.initiator, changedSinceShown: Boolean(options.shown), title: i18n.t('generationCommon.batchPlan.startTitle'), confirmLabel: i18n.t('generationCommon.batchPlan.confirmGenerate'), price, graph: options.deferredMaterialization?.graph }
  if (rows) return confirmGenerationSpend(nodes, {
    ...card,
    message: '',
    planRows: rows.map((row): PlanRow => {
      const error = row.id ? stuck.get(row.id) : undefined
      return error ? { id: row.id, label: row.label, checked: false, disabled: true, detail: classifyGenerationError(error.message).reason } : row
    }),
    onPlanToggle: (row, checked) => { if (row.id && !row.disabled) onToggle(row.id, checked) },
  })
  const cost = describeGenerationCost(nodes.length, spendCostKindForNodes(nodes), await withGenerationEtaStats({
    ...generationCostContextForNodes(nodes, project.binding.projectId),
    concurrency: normalizeCanvasBatchConcurrency(options.concurrency),
    waveSizes: waves.map((wave) => wave.filter((id) => !stuck.has(id)).length).filter(Boolean),
  }), price)
  return confirmGenerationSpend(nodes, { ...card, message: [cost, unsendableNotice(stuck)].filter(Boolean).join('\n') })
}

/** 入队前最后剔一次：只留 `kept`；剔掉的、以及因此拦下「等上游」的，出价都收回。 */
function keepAndWithdrawRest(plan: GenerationScopePlan, kept: ReadonlySet<string>, consents: Map<string, CanvasConsent>, projectId: string): GenerationScopePlan {
  // 出价已开：「生成中」只读节点自己的状态（这一批刚开的出价会把节点标成归制作流程，按全量读会把自己剔掉）。
  const next = narrowGenerationScope(plan, plan.members.filter(id => kept.has(id)), scopeFactsOf(useGenerationCanvasStore.getState(), { busy: 'status' }))
  const running = new Set(next.waves.flat())
  const removed = [...consentRecordIds(consents)].filter(([id]) => !running.has(id))
  if (removed.length) withdrawCanvasShots({ projectId, runRecordIds: removed.map(([, record]) => record), by: 'stopped' })
  for (const [id] of removed) consents.delete(id)
  return next
}

/**
 * 用户直发批量（框选「生成 N 个」）：轻确认 + 卡上这一批开出价 + 跑。取消则零调用零扣费。
 * 一张批量卡 = 一份授权，盖住卡上列出的节点（发动机收敛第一刀第 3 步）：点了确认，主进程为其中的每一个媒体节点
 * 开一份出价；排队里被去掉的、整批 × 掉的，主进程收回出价、再也交不出去。
 * 抽到此处而非内联进 GenerationCanvas（巨壳 800 行顶格，不喂）。
 *
 * `onConsented`：出价开好、开始跑的那一刻回调一次（Agent 对文稿方案的 `generate` 据此当场交回，不等整批跑完）。
 */
export async function confirmAndRunPlan(
  plan: GenerationScopePlan,
  options: BatchPlanOptions & { placement: BatchPlacement },
): Promise<GenerationRunOutcome> {
  const held: { card?: CardPrices } = {}
  try { return await runWithPrices(plan, options, held) } finally { held.card?.release() }
}

async function runWithPrices(
  plan: GenerationScopePlan,
  options: BatchPlanOptions & { placement: BatchPlacement },
  held: { card?: CardPrices },
): Promise<GenerationRunOutcome> {
  // 点「生成」即动作起点：签发此刻打开的项目。提交前换了项目 = 取消（没花钱）；提交后整批归原项目。
  const project = withProjectAction((issued) => issued)
  if (!project) return 'unavailable'
  const deferred = options.deferredMaterialization
  let executionPlan = plan
  const admissions = await canvasOpenRuns({ projectId: project.binding.projectId })
  const occupied = new Set(admissions.map(entry => entry.nodeId))
  // 范围缩小一律再问共用主人（不从旧波次里直接删）：被剔掉的上游没结果，下游拦下「等上游」，不裸跑。
  // 还没摆上画布的分镜草稿（确认之后才落地）按草稿问，和它的规划同一份事实。
  const draftGraph = (): ScopeGraph => deferred ? { nodes: deferred.draftNodes, edges: [] } : useGenerationCanvasStore.getState()
  const facts = scopeFactsOf(draftGraph(), { occupied })
  let skippedBeforeStart = 0
  let confirmations = 0
  if (occupied.size) {
    const skipped = new Set([...plan.waves.flat(), ...(options.itemized?.rows.map(row => row.id).filter((id): id is string => Boolean(id)) ?? [])].filter(id => occupied.has(id)))
    skippedBeforeStart = skipped.size
    confirmations = countUnretrieved(admissions, skipped)
    if (plan.members.some(id => occupied.has(id))) executionPlan = narrowGenerationScope(plan, plan.members.filter(id => !occupied.has(id)), facts)
  }
  const priceTargets = options.itemized && options.filterBeforeEnqueue ? new Set(options.filterBeforeEnqueue(options.itemized.rows.flatMap(row => row.id ? [row.id] : []))) : null
  const shown = options.shown
  const quotesOf = (nodeIds: readonly string[]) => planQuotes(executionPlan, useGenerationCanvasStore.getState(), nodeIds)
  const asks = !shown || quotesOf(executionPlan.waves.flat().filter((id) => !options.unsendable?.has(id))).some((now) => !stillAsShown(shown.get(now.rowId), now))
  const itemized = asks && options.itemized ? { rows: options.itemized.rows.filter(row => !row.id || (!occupied.has(row.id) && (!priceTargets || priceTargets.has(row.id)))) } : undefined
  // 逐项勾选时候选 = 行里没锁的全部（含默认没勾的）：托管披露、出价前的输入快照都按这个超集算，勾什么由用户在卡上定。
  const selectableIds = itemized ? itemized.rows.filter((row) => !row.disabled && row.id).map((row) => row.id!) : []
  let toggled = false
  const checkedIds = new Set(itemized ? itemized.rows.filter((row) => planRowTicked(row) && row.id).map((row) => row.id!) : [])
  const preview = itemized && !deferred
    ? previewItemizedScope(plan, selectableIds, checkedIds, facts)
    : { ids: deferred ? deferred.draftNodes.map((node) => node.id) : executionPlan.waves.flat(), blockedPlan: executionPlan }
  // 报价、逐项勾选和授权只认能跑的波次；分镜草稿确认后才落地。
  let ids = preview.ids
  const quotedIds = new Set(ids)
  // 即使只有部分镜头被拦，也在报价前说清原因。候选为空时保留原计划的拦截提示。
  const blockedPlan = !ids.length && !preview.blockedPlan.blocked.length ? executionPlan : preview.blockedPlan
  const reportedBlockedIds = new Set(blockedPlan.blocked.map(item => item.nodeId))
  if (reportedBlockedIds.size) reportBlockedPlan(blockedPlan, project.binding.projectId)
  if (ids.length === 0) {
    if (skippedBeforeStart) reportOpenRunSkips(project.binding.projectId, skippedBeforeStart, confirmations)
    // 无可跑 → 报价前就用人话 toast 报「为什么不能跑」（#277）。零节点也就没有素材要上传。
    return 'nothing-to-run'
  }
  let assertApprovedInputs = deferred ? undefined : captureApprovedGenerationInputs(ids)
  const nodesById = new Map(useGenerationCanvasStore.getState().nodes.map((n) => [n.id, n]))
  // 卡开着时他在节点上单独出过的那一镜（还在出、已经出完都算）归那一次点击：确认后不再发、不再扣。草稿还没有节点，没有这回事。
  const askedRuns = new Map(ids.map((id) => [id, runAtAsk(nodesById.get(id))]))
  const stillThisCard = (id: string) => !askedRuns.has(id) || noRunSinceAsk(useGenerationCanvasStore.getState().nodes.find((node) => node.id === id), askedRuns.get(id) ?? null)
  // 此刻就发不出去的（模型停用、没写提示词……）不上价、不算张数：卡上写明为什么，点头以后也不替他发，节点上照原因记失败。
  // 分镜草稿还没落到画布，到点头时才查；它一次只有一镜。
  const stuck = options.unsendable ?? (asks && !deferred
    ? await unsendableNow({ plan: itemized ? narrowGenerationScope(plan, ids, facts) : executionPlan, graph: useGenerationCanvasStore.getState(), projectTarget: project.binding, unticked: new Set(selectableIds.filter((id) => !checkedIds.has(id))) })
    : new Map<string, Error>())
  const payable = ids.filter((id) => !stuck.has(id))
  let priceCardShown = Boolean(shown)
  const ok = !asks || !payable.length || await askOnCard({
    onPriceConfirmed: card => { priceCardShown = true; held.card = card },
    project, options, stuck, waves: executionPlan.waves,
    ...(deferred ? { nodes: deferred.draftNodes, price: deferred.price } : { nodes: payable.map((id) => nodesById.get(id)), price: quotesOf(payable) }),
    rows: itemized?.rows.filter(row => !row.id || row.disabled || quotedIds.has(row.id)),
    onToggle: (id, checked) => { toggled = true; if (checked) checkedIds.add(id); else checkedIds.delete(id) },
  })
  // **这一行就是那个结局**：2026-09-22 之前它是一个裸 `return`，Agent 那一侧因此读不到
  // 「他点了取消」，`generate` 只好报 `generation_approval_unavailable`（见 `generationRunOutcome.ts`）。
  // 换了项目被收走的卡没有人答过，不能算他取消。
  if (!isProjectExecutionContextCurrent(project)) return 'unavailable'
  if (!ok) return 'declined'
  await options.assertCurrent?.()
  project.assertCurrent()
  if (!isProjectExecutionContextCurrent(project)) return 'unavailable'
  if (itemized) {
    // 按用户在卡上勾的重建执行计划：取消的那一项不进计划、不开出价、不派发。派发前再读一次节点现状，打开卡之后在别处开始生成的不再派。
    // 再问共用主人（按此刻的事实：卡开着时在别处开始生成 / 变成可找回的不进；依赖重算）。
    const chosen = ids.filter((id) => checkedIds.has(id))
    executionPlan = narrowGenerationScope(plan, chosen.filter(stillThisCard), scopeFactsOf(draftGraph(), { occupied }))
    if (executionPlan.members.length === 0) {
      // 用户在卡上亲手去掉了全部 = 他的决定，不吵；没弹卡（不要确认的批）而默认一个都没勾、勾着的全在别处出过了 = 要说一句为什么没动静。
      if (!toggled || chosen.length) reportCanvasFeedback(i18n.t('generationCommon.canvas.group.generateEmpty'), 'warning', { projectId: project.binding.projectId, identity: `batch-plan:itemized-empty:${selectableIds.slice().sort().join(':')}`, reason: 'empty', nodeIds: selectableIds })
      return chosen.length ? 'nothing-to-run' : 'declined'
    }
    ids = executionPlan.waves.flat()
    if (ids.length === 0) {
      reportBlockedPlan(executionPlan, project.binding.projectId)
      return 'nothing-to-run'
    }
  } else if (!ids.every(stillThisCard)) {
    executionPlan = narrowGenerationScope(executionPlan, executionPlan.members.filter(stillThisCard), scopeFactsOf(draftGraph(), { occupied }))
    ids = executionPlan.waves.flat()
    if (ids.length === 0) {
      reportBlockedPlan(executionPlan, project.binding.projectId)
      return 'nothing-to-run'
    }
  }
  const confirmed = held.card ? new Map([...held.card.shown.values()].map(row => [row.rowId, row])) : new Map(shown)
  if (deferred) {
    const landed = (draftId: string, nodeId: string) => {
      const row = confirmed.get(draftId)
      if (row) confirmed.set(nodeId, row)
    }
    executionPlan = await deferred.materialize(landed)
    ids = executionPlan.waves.flat()
    assertApprovedInputs = captureApprovedGenerationInputs(ids)
  }
  const { consents, runIds: consentedRunIds, unsendable } = await consentMediaNodes(executionPlan, project.binding, stuck, confirmed)
  held.card?.release()
  const consentNodeIds = [...consents.keys()]
  // 开出价那一下（一次 IPC）里换了项目：还没交任何东西，收回刚开的出价，这一批算没开始（与提交前换项目 = 取消同一条）。
  if (!isProjectExecutionContextCurrent(project)) {
    withdrawCanvasShots({ projectId: project.binding.projectId, runRecordIds: [...consentRecordIds(consents).values()], by: 'stopped' })
    return 'unavailable'
  }
  // All asynchronous approval and consent work has completed. Nothing may await before enqueue.
  if (options.filterBeforeEnqueue) {
    const kept = new Set(options.filterBeforeEnqueue(ids))
    if (ids.some(id => !kept.has(id))) {
      executionPlan = keepAndWithdrawRest(executionPlan, kept, consents, project.binding.projectId)
      ids = executionPlan.waves.flat()
    }
  }
  if (!ids.length) return 'nothing-to-run'
  options.onConsented?.(consentedRunIds.filter((_, index) => ids.includes(consentNodeIds[index])))
  await runPlanWithToasts(executionPlan, {
    project, placement: options.placement, skippedOpenRuns: skippedBeforeStart, confirmations,
    reportedBlockedIds,
    assertAuthorCurrent: options.assertAuthorCurrent,
    assertApprovedInputs,
    canvasConsents: consents,
    priceCardShown,
    unsendable,
    concurrency: options.concurrency,
    onEditedSkipped: options.onEditedSkipped,
  })
  return 'started'
}

// Admission can fail before there is a batch to settle. Explain the blocker at the point of action.
function reportBlockedPlan(plan: GenerationScopePlan, projectId: string) {
  const notice = describeBlockedNotice(plan)
  reportCanvasFeedback(
    notice
      ? i18n.t('generationCommon.batchPlan.unavailable', { notice })
      : i18n.t('generationCommon.batchPlan.noRunnableNodes'),
    'error',
    { projectId, identity: `batch-plan:${plan.blocked.map((item) => item.nodeId).sort().join(':')}`, reason: 'unavailable', nodeIds: plan.blocked.map((item) => item.nodeId) },
  )
}

/** 按计划真实生成 + 可行动的失败反馈。「全部生成」与 S6b agent 受理路径共用(单一执行口)。
 * canvasConsents：卡上点了确认后每一个要花钱的节点手里的同意；unsendable：点头时就造不出请求的，轮到时照原因记失败。 */
export async function runPlanWithToasts(
  plan: GenerationScopePlan,
  options: {
    placement: BatchPlacement
    reportedBlockedIds?: ReadonlySet<string>
    skippedOpenRuns?: number
    confirmations?: number
    assertAuthorCurrent?: (graph: RunGraph, executingNodeId: string) => Promise<void>
    assertApprovedInputs?: (graph: RunGraph, executingNodeId: string) => void
    canvasConsents?: CanvasConsents
    priceCardShown?: boolean
    unsendable?: ReadonlyMap<string, Error>
    concurrency?: number
    onEditedSkipped?: (nodeIds: readonly string[]) => void | Promise<void>
    project: ProjectExecutionContext
  },
): Promise<void> {
  // 运行属于发起它的项目：身份（target）在这里定死，之后用户切项目也照样落回原项目。
  const target: RunProjectTarget = options.project.binding
  const projectId = target.projectId
  const waves = plan.waves
  if (!waves.some(wave => wave.length)) return
  // 勾选或入队前重算依赖可能产生新的拦截，只补报这些节点。
  const notice = describeBlockedNotice({
    blocked: plan.blocked.filter(item => !options.reportedBlockedIds?.has(item.nodeId)),
  })
  // Progress is already projected by nodes and the task center. Each paid run owns
  // its recovery action; unrelated batches must not overwrite one global slot.
  const consentKey = [...consentRecordIds(options.canvasConsents).values()].sort()[0]
  const notificationId = `${BATCH_RUN_TOAST_ID}:${projectId}:${consentKey ?? waves.flat().slice().sort().map(encodeURIComponent).join(':')}`
  try {
    const result = await runGenerationNodesByPlan(plan, {
      assertAuthorCurrent: options.assertAuthorCurrent,
      assertApprovedInputs: options.assertApprovedInputs,
      target,
      ...(options.canvasConsents?.size ? { canvasConsents: options.canvasConsents } : {}),
      priceCardShown: options.priceCardShown,
      ...(options.unsendable?.size ? { unsendable: options.unsendable } : {}),
      ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    })
    const okCount = result.successes.length
    const changedIds = result.skipped.filter(entry => entry.because === 'changed').map(entry => entry.nodeId)
    if (changedIds.length) await options.onEditedSkipped?.(changedIds)
    const refused = result.failures.filter(failure => requiresResendConfirmation(failure.error))
    const failures = result.failures.filter(failure => !refused.includes(failure) && classifyGenerationError(failure.error.message).kind !== 'local-refusal')
    const skippedOf = (because: (typeof result.skipped)[number]['because']) => result.skipped.filter(entry => entry.because === because).length
    const confirmations = (options.confirmations ?? 0) + skippedOf('confirmation-required') + refused.length
    const openCount = (options.skippedOpenRuns ?? 0) + skippedOf('already-running') + skippedOf('confirmation-required') + result.failures.length - failures.length
    const stoppedCount = skippedOf('stopped')
    const keptCount = skippedOf('text-kept')
    const waitingCount = skippedOf('upstream')
    const failCount = failures.length
    const tail = notice ? i18n.t('generationCommon.batchPlan.blockedTail', { notice }) : ''
    // 停掉的、接在后面没生成的都要说：不说，创作者会以为整批都出完了。
    const unmade = [
      stoppedCount ? i18n.t('generationCommon.batchPlan.stopped', { count: stoppedCount }) : '',
      keptCount ? i18n.t('generationCommon.batchPlan.textKept', { count: keptCount }) : '',
      waitingCount ? i18n.t('generationCommon.batchPlan.upstreamNotMade', { count: waitingCount }) : '',
    ].filter(Boolean).join(' · ')
    const rest = `${unmade ? ` · ${unmade}` : ''}${tail}`
    const summary = failCount
      ? okCount
        ? i18n.t('generationCommon.batchPlan.partiallyCompleted', { successes: okCount, failures: failCount, tail: rest })
        : i18n.t('generationCommon.batchPlan.failed', { count: failCount, tail: rest })
      : okCount || (notice && !unmade) ? i18n.t('generationCommon.batchPlan.completed', { count: okCount, tail: rest })
        : unmade ? `${unmade}${tail}` : ''
    const skipped = describeOpenSkips(openCount, confirmations)
    const skippedCount = openCount + stoppedCount + keptCount + waitingCount
    const message = [summary, skipped].filter(Boolean).join(notice ? ' ' : ' · ')
    if (message) notifyBatchResult(options.placement, {
      identity: notificationId,
      reason: failCount ? 'generation-failed' : skippedCount ? 'generation-skipped' : notice ? 'blocked-nodes' : 'generation-completed',
      type: failCount ? (okCount ? 'warning' : 'error') : skippedCount ? 'info' : notice ? 'warning' : 'success',
      message,
    })
  } catch (error: unknown) {
    notifyBatchResult(options.placement, {
      identity: notificationId,
      reason: 'runner-failed',
      message: error instanceof Error && error.message ? error.message : i18n.t('generationCommon.batchPlan.exception'),
      type: 'error',
    })
  }
}

/**
 * C1 寿命声明：批量计划预览是这个项目画布上的一次待确认动作。
 * `running` 尤其不能留——切过去看到一个「正在跑」而其实什么都没跑。
 */
declareStoreLifetime({
  store: 'useBatchPlanPreviewStore',
  fields: { plan: 'project', running: 'project' },
  releaseProject: () => useBatchPlanPreviewStore.setState({ plan: null, running: false }),
})

export function countUnretrieved(entries: Awaited<ReturnType<typeof canvasOpenRuns>>, targets: ReadonlySet<string | undefined>) {
  return new Set(entries.filter(entry => entry.reason === 'unretrieved' && targets.has(entry.nodeId)).map(entry => entry.nodeId)).size
}

function describeOpenSkips(total: number, confirmations: number) {
  return [
    total > confirmations ? i18n.t('generationCommon.batchPlan.openRunsSkipped', { count: total - confirmations }) : '',
    confirmations ? i18n.t('generationCommon.batchPlan.confirmResend', { count: confirmations }) : '',
  ].filter(Boolean).join(' · ')
}

export function reportOpenRunSkips(projectId: string, count: number, confirmations = 0) {
  reportCanvasFeedback(describeOpenSkips(count, confirmations), 'info', { identity: 'canvas-open-skipped', reason: 'generation-skipped', projectId })
}
