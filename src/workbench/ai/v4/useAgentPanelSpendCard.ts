// Agent 面板付费卡的接线（D2 第③步，SpendCardQ1 板）：宿主推过来的那一次出价 ↔ 画布节点此刻的样子 ↔ 介入槽。
//
// ── 卡上没有第二份数据 ──
//
// 旧卡有自己的一本账（localStorage 卡账本、卡上的写口、确认前逐镜改候选、本地重算报价），节点与卡两边各存一份，
// 两边拉锯。这一版卡上的每一个字都从节点现读——只订这几镜自己的节点，不随整个画布重渲——按下「生成」就是把这几镜
// 照节点当前的样子交给画布（主进程记交接，渲染层走画布单节点提交那一条路：`production.hand-over-shots`）。想改就点指向
// 元素去节点里改。新装用户也能在卡上切换清晰度，仍只改节点。旧卡账本的 nomi:spend-draft:* 键这里一个都不读。
//
// ── 这里只做三件事 ──
//
//   ① 读：出价（对话投影推过来）+ 每一镜节点此刻的事实（模型名、比例、时长、清晰度、分镜号、本机预检）+ 每一镜要发的那份请求的约价
//      （价目主人，和发送键同一条 IPC）→ 纯投影
//      `projectSpendCard`；读不到出价时是一张会说话的缺卡（`missingInterventionCard`），不是「没有」；
//   ② 主按钮那一下：生成 / 再试一次（交给画布）、去改 / 去看（定位到节点）；
//   ③ 「取消」/「先不发了」：任何时候立刻送到宿主，不排在卡上别的动作后面（正在发出时它就是「停下剩下的」）。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { productionRunApi, type ProductionActionResult } from '../../production/productionRunApi'
import { captureApprovedGenerationInputs, type RunGraph } from '../../generationCanvas/runner/runProjectDelivery'
import { graphAwaiting, upstreamInBatch } from '../../generationCanvas/runner/approvedCanvasRequest'
import { planCanvasGenerationScope } from '../../generationCanvas/runner/generationScopeFacts'
import { handOverPrecheck } from '../../production/handOverPrecheck'
import { toast, useToastStore } from '../../../ui/toast'
import { logRendererWarn } from '../../../desktop/rendererLog'
import type { GenerationHandOverFailure, PendingSpendActionIdentity, PendingSpendConfirm, PendingSpendRead } from '../../../desktop/productionRunBridgeTypes'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useNodeExternalHighlightStore } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { useSpendCardPrices } from '../../generationCanvas/spend/useNodePricePreview'
import { prepareCardPrices } from '../../generationCanvas/spend/spendConfirm'
import { ledgerShotPriceOf, priceStillApproved } from '../../../../electron/shared/contracts/shotPricingRule'
import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { starterResolutionOfNode, switchStarterResolution } from '../../generationCanvas/spend/starterResolutionOfNode'
import { resolveQuoteVendorDisplayName } from '../../generationCanvas/spend/useSendCost'
import { useVendorBalance } from '../../generationCanvas/spend/useVendorBalance'
import { openVendorTopUp } from '../../observability/failureActionPorts'
import {
  getUnpickedVideoResolution,
  loadGenerationModelDefaults,
  rememberStarterVideoResolution,
  subscribeGenerationModelDefaults,
} from '../../generationCanvas/model/generationModelDefaults'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { nodeSelectedModelAddress } from '../../generationCanvas/nodes/controls/parameterControlModel'
import { useWorkbenchStore } from '../../workbenchStore'
import { formatStoryboardShotLabel, storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { requestedDurationSeconds } from '../../generation/list/generationListMediaFacts'
import { useCatalogModelName } from '../../generation/list/generationListModelLabels'
import { resolveStoryboardShotLabel } from '../../../../electron/shared/canvas/storyboardShotLabel'
import { nodePointerSummaryFacts } from '../pointer/nodePointerFace'
import { revealNodeFromChat } from '../pointer/revealNodeFromChat'
import { remadeShotNumber } from '../../generationCanvas/nodes/shotTable/remadeShots'
import { setShotDropped } from '../../generationCanvas/nodes/shotTable/shotTableActions'
import { droppedNodeIds, shotLearnedFrom } from '../../../../electron/shared/canvas/remake'
import { projectSpendCard, spendCardBatchNodeIds, spendCardPayeeKey, spendCardStoppedMessage, type SpendCardModel, type SpendCardShotFacts } from './agentPanelSpendCard'
import { spendActionFailureCopy, type SpendActionOutcome } from './spendCardFailure'
import { missingCardReasonOfUnreadable, missingInterventionCard } from './missingInterventionCard'
import type { InterventionData } from './agentPanelV4Types'
import type { SpendCardBodyProps } from './AgentPanelV4SpendCardBody'
import { selectFilmOffer, type FilmOffer } from './remakeSpendCard'

/**
 * 推过来的那份读结果 → 此刻卡上那一笔。`off`（本会话按配置没装这条面 / 还在起 / 已停）**不是失败**：
 * 这种相下没有任何一面能 announce「有一笔在等你」，所以没有卡可画，也没有错可报。
 * `unreadable` 不在这里：它是一张会说话的卡（见 `slot`），不是「没有」。
 */
export function pendingSpendOfRead(read: PendingSpendRead | undefined): PendingSpendConfirm | undefined {
  if (read?.surface === 'ready') return read.rows[0]
  return read?.surface === 'unreadable' ? read.card : undefined
}

export type AgentPanelSpendCard = Readonly<{
  /** 此刻卡上那一笔（介入槽的优先序、收起后小球的待确认计数都读它）。 */
  pending: PendingSpendConfirm | undefined
  slot: InterventionData | undefined
  /** 确认条体（共同参数 + 说明行）+ 交给对话那一组的行数据；缺卡 / 没有卡时缺席。 */
  body: SpendCardBodyProps | undefined
  /** 主按钮那一下（卡上那颗按钮的字也是投影定的）。 */
  primary: () => void
  /** 「取消」/「先不发了」：任何时候立刻送到宿主。 */
  discard: () => void
  /** 卡上此刻停在哪一格；没有两格、或几镜不在同一格上 = null。 */
  resolution: StarterVideoResolution | null
  /** 切成「直接生成」时调：卡上停着的那一格就是他定的那一格。 */
  settleTier: () => Promise<StarterVideoResolution | null | false | undefined>
}>

/** 卡上这一镜已经交出去了（在交 / 交到了 / 节点上自己拿走了）：卡自己关掉时它在画布上闪一下。 */
const HANDED_OFFERS: ReadonlySet<PendingSpendConfirm['shots'][number]['offer']> = new Set(['handing_over', 'sent', 'taken_by_canvas'])

const cardIdentity = (card: PendingSpendConfirm): PendingSpendActionIdentity => ({
  ...(card.presentationId ? { presentationId: card.presentationId } : {}),
  ...(card.presentationEpoch !== undefined ? { presentationEpoch: card.presentationEpoch } : {}),
  planVersion: card.planVersion,
})

export type CanvasTables = Pick<GenerationCanvasState, 'nodes' | 'edges'>
export type SignatureMemo = { nodes: unknown; edges: unknown; ids: string; value: string }

/** 只跟着画布两张表和这几个 id 变的一个字符串：表没换（只改了选区之类）就不重算，结论不变就不重渲。 */
export function memoSignature(state: CanvasTables, ids: string, memo: { current: SignatureMemo | null }, read: () => string): string {
  const cached = memo.current
  if (cached && cached.nodes === state.nodes && cached.edges === state.edges && cached.ids === ids) return cached.value
  const value = read()
  memo.current = { nodes: state.nodes, edges: state.edges, ids, value }
  return value
}

/** 还没决定的那几镜此刻本机判得出发不出去的那些（`handOverPrecheck`，和交接那一步同一个判据），压成一个字符串给订阅比对。 */
function precheckSignature(state: CanvasTables, ids: string, memo: { current: SignatureMemo | null }): string {
  return memoSignature(state, ids, memo, () => {
    const failures = handOverPrecheck(ids.split('\n'), state)
    return failures.size ? JSON.stringify([...failures]) : ''
  })
}

/** 他在拆解表里说了「不拍了」的那几个节点，和只给它们用的静帧。 */
function droppedSignature(state: CanvasTables, ids: string, memo: { current: SignatureMemo | null }): string {
  return memoSignature(state, ids, memo, () => {
    const dropped = droppedNodeIds(state.nodes, state.edges)
    return ids.split('\n').filter((id) => dropped.has(id)).join('\n')
  })
}

/** 这一批和照片子拍的那条新片是什么关系（第几镜、还剩几镜、谁没带产品图）。 */
function filmSignature(state: CanvasTables, ids: string, memo: { current: SignatureMemo | null }): string {
  return memoSignature(state, ids, memo, () => {
    const film = selectFilmOffer(ids.split('\n'), state.nodes, state.edges)
    return film ? JSON.stringify(film) : ''
  })
}

/**
 * @param read 这个项目此刻的待决出价——**对话投影推过来的那一份**（`LaneWorkspaceProjection.spend`）。
 *   这个钩子不拉、不轮询：Run 账本一变，主进程就推一份新的过来（`electron/agentLane/laneDesktopSpend.ts`）。
 */
export function useAgentPanelSpendCard(read: PendingSpendRead | undefined): AgentPanelSpendCard {
  const { t, i18n } = useTranslation()
  const pending = pendingSpendOfRead(read)
  const readFailure = read?.surface === 'unreadable' ? missingCardReasonOfUnreadable(read.reason) : undefined

  // ── 读节点：只订这几镜自己的节点 ──
  const shots = pending?.shots
  const nodeIds = React.useMemo(() => (shots ?? []).map((shot) => shot.nodeId ?? ''), [shots])
  const nodes = useGenerationCanvasStore(useShallow((state) => nodeIds.map((id) => selectCanvasNodeById(state, id))))
  const projectId = pending?.projectId
  const canvasReady = useGenerationCanvasStore((state) => Boolean(projectId) && state.isReady && state.projectId === projectId)
  const undecidedIds = React.useMemo(() => (shots ?? []).filter((shot) => shot.offer === 'undecided' && shot.nodeId).map((shot) => shot.nodeId!).join('\n'), [shots])
  const precheckMemo = React.useRef<SignatureMemo | null>(null)
  const precheckKey = useGenerationCanvasStore((state) => (canvasReady && undecidedIds ? precheckSignature(state, undecidedIds, precheckMemo) : ''))
  const blocked = React.useMemo(() => new Map<string, GenerationHandOverFailure>(precheckKey ? JSON.parse(precheckKey) as Array<[string, GenerationHandOverFailure]> : []), [precheckKey])
  const filmMemo = React.useRef<SignatureMemo | null>(null)
  const filmKey = useGenerationCanvasStore((state) => (canvasReady && undecidedIds ? filmSignature(state, undecidedIds, filmMemo) : ''))
  const film = React.useMemo(() => (filmKey ? JSON.parse(filmKey) as FilmOffer : null), [filmKey])
  const shotNodeIds = nodeIds.filter(Boolean).join('\n')
  const droppedMemo = React.useRef<SignatureMemo | null>(null)
  const droppedKey = useGenerationCanvasStore((state) => (canvasReady && shotNodeIds ? droppedSignature(state, shotNodeIds, droppedMemo) : ''))
  const droppedIds = React.useMemo(() => new Set(droppedKey.split('\n').filter(Boolean)), [droppedKey])
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const modelName = useCatalogModelName()
  // 没定过默认视频模型的新装的人才有两格；老用户是 null，下面问的价、画的卡都和以前一样。
  const unpicked = React.useSyncExternalStore(subscribeGenerationModelDefaults, getUnpickedVideoResolution, getUnpickedVideoResolution)
  React.useEffect(() => { void loadGenerationModelDefaults() }, [])
  const [priceUnit] = useSendCostUnit()

  const rows = React.useMemo<readonly SpendCardShotFacts[]>(() => (shots ?? []).map((shot, index) => {
    const node = nodes[index]
    const label = node ? resolveStoryboardShotLabel(node, storyboardLabelSource(designs)) : null
    const summary = nodePointerSummaryFacts(node, modelName(node) ?? '', requestedDurationSeconds)
    const address = node ? nodeSelectedModelAddress(node.meta || {}) : null
    const precheck = shot.offer === 'undecided' && shot.nodeId ? blocked.get(shot.nodeId) : undefined
    return {
      // 画布还没载入完 / 不是这个项目的画布：不知道就不说已删除（按「在」算，交接那一步会再判一遍）。
      present: canvasReady ? Boolean(node) : true,
      shotRef: label ? formatStoryboardShotLabel(t, label) : t('generationCommon.agentRuntime.shotTitle', { index: shot.index }),
      model: summary.model,
      aspect: summary.aspect,
      durationSec: summary.durationSec,
      resolution: summary.resolution,
      selected: address?.modelKey ? { providerId: address.vendorKey, modelId: address.modelKey } : null,
      price: null,
      ...(precheck ? { blocked: precheck } : {}),
      ...(shot.nodeId && droppedIds.has(shot.nodeId) ? { dropped: true } : {}),
    }
  }), [shots, nodes, canvasReady, designs, modelName, blocked, droppedIds, t])
  // 和交接共用同批上游。两档只排一次，旧图不能代替这次要重拍的图。
  const priceBatch = React.useMemo(() => {
    const ids = spendCardBatchNodeIds(shots ?? [], rows)
    return {
      ids,
      prepare(canvas: RunGraph) {
        const plan = planCanvasGenerationScope('hand-over', ids, canvas, { busy: 'status' })
        return (id: string, graph: RunGraph) => graphAwaiting(graph, upstreamInBatch(plan, id))
      },
    }
  }, [shots, rows])
  const { prices, settled, currentFor, refreshPrices } = useSpendCardPrices(nodeIds, unpicked !== null, priceBatch)
  const filmNumbers = useGenerationCanvasStore(useShallow(state => canvasReady
    ? nodeIds.map(id => remadeShotNumber(selectCanvasNodeById(state, id), state.nodes))
    : []))
  const facts = React.useMemo<readonly (SpendCardShotFacts & { request?: VendorPriceRequest | null })[]>(() => rows.map((row, index) => {
    const node = nodes[index]
    const priced = node ? prices?.[index] : undefined
    const resolution = unpicked ? starterResolutionOfNode(node) : null
    // 归两格管的那一镜两档都问了：此刻的价就是停着的那一格的价。份数对不上 = 节点刚换过出法、新价还没回来，不拿旧数充数。
    const [cheap, sharp] = resolution && priced?.length === 2 ? priced : []
    const pricedItem = resolution ? (resolution === '720p' ? sharp : cheap) : priced?.length === 1 ? priced[0] : undefined
    return {
      ...row,
      ...(filmNumbers[index] ? { shotRef: t('shotTable.remade.shotNumber', { shot: filmNumbers[index] }) } : {}),
      ...(pricedItem?.vendorKey ? { vendorKey: pricedItem.vendorKey } : {}),
      ...(pricedItem ? { request: pricedItem.request } : {}),
      price: pricedItem?.price ?? null,
      ...(resolution ? { starter: { resolution, prices: { '480p': cheap?.price ?? null, '720p': sharp?.price ?? null } } } : {}),
    }
  }), [nodes, rows, prices, unpicked, filmNumbers, t])

  // ── 卡上这一下的状态（只有「在路上」与「正在停」两样，其余全读宿主与节点）──
  const [busy, setBusy] = React.useState(false)
  const busyRef = React.useRef(false)
  // 卡上一下动作在路上时点了「取消」的那一次出价：那一下随后的失败不再弹提示，结局由取消那一句说。
  const stoppedDuringAction = React.useRef<string | null>(null)
  const [stoppingFor, setStoppingFor] = React.useState<string | null>(null)
  const sendingNow = Boolean(shots?.some((shot) => shot.offer === 'handing_over'))
  React.useEffect(() => { if (!sendingNow && stoppingFor) setStoppingFor(null) }, [sendingNow, stoppingFor])

  // 带两格的卡说清钱从谁的账户扣：这一批只有一家收钱时才说得出。
  const payeeKey = React.useMemo(() => spendCardPayeeKey(shots ?? [], facts), [facts, shots])
  const balance = useVendorBalance(payeeKey)
  const payeeName = payeeKey ? resolveQuoteVendorDisplayName(payeeKey, undefined) : undefined

  // 读不到的卡（缺卡那一张：读口装配抛了 / 投影抛了）没有卡体、没有主按钮可交：投影只给读得到的那一张算。
  const readable = pending && !readFailure && !pending.error ? pending : undefined
  const model = React.useMemo<SpendCardModel | undefined>(() => (readable
    ? projectSpendCard(readable, facts, {
      busy,
      stopping: stoppingFor === readable.operationId && sendingNow,
      film,
      repricing: !settled,
    }, t, {
      locale: i18n.language, unit: priceUnit,
      ...(payeeKey && payeeName ? { payee: { vendorKey: payeeKey, vendorName: payeeName, topUpUrl: balance?.topUpUrl ?? null, balance } } : {}),
    })
    : undefined), [readable, facts, busy, stoppingFor, sendingNow, film, settled, t, i18n.language, priceUnit, payeeKey, payeeName, balance])

  // 「完成时各亮一下」（SpendCardQ1 板 card.done）：卡自己关掉（每一镜都定了）那一刻，交出去的那几镜在画布上一起闪一下。
  // 用户点「取消」关掉的不闪（那是停下，不是完成）；卡换成了另一笔也不闪。只认这个会话里亲眼看着关掉的那一次，重开不补闪。
  // 交出去的那几镜 = 最后一份卡上「在交 / 交到了 / 节点上拿走了」的，加上这张卡上亲手按下去、宿主没说不行的那几镜：
  // 宿主交得快时，「在交」那一份投影可能根本没推到这边（卡从「等你确认」直接没了），只看投影就一下都不闪。
  const lastPendingRef = React.useRef<PendingSpendConfirm | null>(null)
  const pressedRef = React.useRef<{ operationId: string; shotIds: Set<string> } | null>(null)
  const discardedRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (pending) {
      if (lastPendingRef.current?.operationId !== pending.operationId) pressedRef.current = null
      lastPendingRef.current = pending
      return
    }
    const last = lastPendingRef.current
    const pressed = pressedRef.current?.operationId === last?.operationId ? pressedRef.current?.shotIds : undefined
    lastPendingRef.current = null
    pressedRef.current = null
    if (!last || discardedRef.current === last.operationId) return
    const nodeIds = last.shots.flatMap((shot) => (shot.nodeId && (HANDED_OFFERS.has(shot.offer) || pressed?.has(shot.shotId)) ? [shot.nodeId] : []))
    if (nodeIds.length > 0) useNodeExternalHighlightStore.getState().flashNodes(nodeIds)
  }, [pending])

  const pendingRef = React.useRef(pending)
  pendingRef.current = pending
  const modelRef = React.useRef(model)
  modelRef.current = model
  // 卡上此刻摆着的那几镜节点（按下那一刻拿来和画布比：卡上看到的 = 交出去的）。
  const shownCard = React.useRef({ nodes, currentFor, canvasReady, facts, settled, refreshPrices })
  shownCard.current = { nodes, currentFor, canvasReady, facts, settled, refreshPrices }

  const slot = React.useMemo<InterventionData | undefined>(() => {
    // 读不到的时候**先**出那张会说话的卡：此刻我们并不知道有没有待确认的一笔，而「不知道」正是必须说出口的那一种。
    if (readFailure) {
      return missingInterventionCard({ reason: readFailure, announcer: 'spend-confirm', detail: `pending spend unreadable: ${read?.surface === 'unreadable' ? read.reason : 'unknown'}` }, t)
    }
    if (!pending) return undefined
    // 主进程投影这一次出价时抛了（它把那一笔带着原因推过来，卡的身份照旧是那一次出价）：说读不到，不是「没有」。
    if (pending.error) {
      return missingInterventionCard({ reason: missingCardReasonOfUnreadable('projection-failed'), announcer: 'spend-confirm', detail: `pending spend projection failed: ${pending.error.code}` }, t)
    }
    if (!canvasReady && (model?.primary.kind === 'generate' || model?.primary.kind === 'retry')) {
      return { ...model.slot, actionsDisabled: true, confirmLabel: t('studio.generationCanvasLoading') }
    }
    if (!settled && (model?.primary.kind === 'generate' || model?.primary.kind === 'retry')) {
      return { ...model.slot, actionsDisabled: true }
    }
    return model?.slot ?? missingInterventionCard({ reason: 'unknown-kind', announcer: 'spend-confirm', detail: `pending spend projected no card: ${pending.operationId}` }, t)
  }, [readFailure, read, pending, model, canvasReady, settled, t])

  /**
   * 卡上一下动作（交给画布 / 不生成 / 恢复）。**宿主说不行就必须让用户看见**：按了没反应是最贵的一种沉默。
   * 用户看到的永远是 i18n 的那一句（R15），宿主原话只进日志；说哪一句由事实决定（`spendActionFailureCopy`）。
   */
  const act = React.useCallback((target: PendingSpendConfirm, run: () => Promise<ProductionActionResult>): void => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const failed = (reason: unknown, outcome: SpendActionOutcome | undefined): void => {
      logRendererWarn('spend-confirm-refused', { code: outcome?.message ?? outcome?.code, failure: outcome?.failure, reason: outcome?.reason }, reason)
      if (stoppedDuringAction.current === target.operationId) return
      toast(t(spendActionFailureCopy(outcome), { field: outcome?.field ?? '' }), 'error')
    }
    void run()
      .then((result) => { if (!result.ok) failed(result, result) })
      .catch((error: unknown) => failed(error, undefined))
      // 不补刷：动作改的是 Run 账本，账本一变主进程就推一份新的卡过来。
      .finally(() => {
        if (stoppedDuringAction.current === target.operationId) stoppedDuringAction.current = null
        busyRef.current = false
        setBusy(false)
      })
  }, [t])

  /** 按下那一刻，卡上画着的那几镜节点和画布上此刻的是不是同一份（模型 / 参数 / 提示词 / 种类）。不是就不交：卡刚变了，看一眼再按。 */
  const shownInputs = (target: PendingSpendConfirm, shotIds: readonly string[]): Record<string, string> | undefined => {
    const state = useGenerationCanvasStore.getState()
    if (!shownCard.current.canvasReady || !state.isReady || state.projectId !== target.projectId) return
    const selected = new Set<string>()
    const matches = target.shots.every((shot, index) => {
      if (!shotIds.includes(shot.shotId) || !shot.nodeId) return true
      selected.add(shot.nodeId)
      const shown = shownCard.current.nodes[index]
      const now = selectCanvasNodeById(state, shot.nodeId)
      if (!shown || !now) return shown === now
      return shown.meta === now.meta && shown.prompt === now.prompt && shown.kind === now.kind
    })
    if (!matches || !shownCard.current.currentFor(selected)) return
    // 同步取下点击当时的批准输入。IPC 等待期间用户仍可编辑，回到画布后只比摘要。
    try {
      const approved = captureApprovedGenerationInputs([...selected])
      const stamps = new Map<string, string>()
      for (const shot of target.shots) {
        if (!shotIds.includes(shot.shotId)) continue
        const value = shot.nodeId && approved.inputStamp(shot.nodeId)
        if (!value) return
        stamps.set(shot.shotId, value)
      }
      return stamps.size === shotIds.length ? Object.fromEntries(stamps) : undefined
    } catch {
      return undefined
    }
  }

  const primary = React.useCallback((): void => {
    const target = pendingRef.current
    const card = modelRef.current
    if (!target || !card || busyRef.current) return
    const action = card.primary
    if (action.kind === 'none' || (action.kind === 'retry' && card.slot.actionsDisabled)) return
    if (action.kind === 'locate') {
      if (action.nodeId) void revealNodeFromChat({ nodeId: action.nodeId, label: action.label })
      return
    }
    if (action.kind === 'topUp') {
      openVendorTopUp(action.vendorKey, action.url)
      return
    }
    if (!shownCard.current.canvasReady || action.shotIds.length === 0) return
    const inputStamps = shownInputs(target, action.shotIds)
    if (!inputStamps) {
      toast(t('agentPanelV4.spendActionCardChanged'), 'error')
      return
    }
    const { facts: shown, settled: priced, refreshPrices: refresh } = shownCard.current
    if (!priced) return
    const rows = target.shots.flatMap(({ shotId, nodeId }, index) => {
      const item = shown[index]
      return nodeId && action.shotIds.includes(shotId) && item?.request !== undefined
        ? [{ shotId, rowId: nodeId, request: item.request, price: item.price }] : []
    })
    const handOver = async (): Promise<ProductionActionResult> => {
      // 卡的 quoteId 只标识出价。以卡上选中档的原问价单向主进程封价，按镜核，不能只比总额。
      const requote = (): ProductionActionResult => {
        refresh()
        return { ok: false, code: 'failed', message: 'generation_requote_required' }
      }
      if (rows.length !== action.shotIds.length) return requote()
      const locked = await prepareCardPrices(target.projectId, rows).catch(() => undefined)
      if (!locked) return requote()
      try {
        const ids = new Map<string, string>()
        for (const [index, row] of rows.entries()) {
          const line = locked.quoted?.[index]
          if (!line) return requote()
          const before = ledgerShotPriceOf(row.price)
          const after = ledgerShotPriceOf(line.price)
          if (before.known !== after.known || !priceStillApproved(before, after) || (before.known && !line.quoteId)) return requote()
          if (line.quoteId) ids.set(row.shotId, line.quoteId)
        }
        // 封价期间能改镜头、切项目或取消。仍然认点击的那一份输入，过期的价号由主进程拒绝。
        const current = pendingRef.current
        const stamps = shownInputs(target, action.shotIds)
        if (current?.quoteId !== target.quoteId || current.handOverRevision !== target.handOverRevision ||
            stoppedDuringAction.current === target.operationId || action.shotIds.some(id => stamps?.[id] !== inputStamps[id])) {
          return { ok: false, code: 'failed', message: 'generation_quote_changed' }
        }
        const pressed = pressedRef.current?.operationId === target.operationId ? pressedRef.current.shotIds : new Set<string>()
        action.shotIds.forEach(shotId => pressed.add(shotId))
        pressedRef.current = { operationId: target.operationId, shotIds: pressed }
        return await productionRunApi.handOverSpend({
          projectId: target.projectId, operationId: target.operationId, quoteId: target.quoteId,
          handOverRevision: target.handOverRevision, shotIds: action.shotIds, inputStamps, ...cardIdentity(target),
          ...(ids.size ? { priceQuoteIds: Object.fromEntries(ids) } : {}),
        })
      } finally {
        locked.release()
      }
    }
    // 宿主说不行 / 没送到（一镜都没交出去）：这几镜不算按下去了，卡之后为别的原因关掉也不闪它们。
    const unpress = (): void => {
      if (pressedRef.current?.operationId === target.operationId) action.shotIds.forEach((shotId) => pressedRef.current?.shotIds.delete(shotId))
    }
    act(target, () => handOver().then((result) => {
      if (!result.ok) unpress()
      // 点了「生成」才算他定了这一格：以后「自动」和「直接生成」都按它出。换了又取消走不到这里。
      else if (card.tier?.selected) void rememberStarterVideoResolution(card.tier.selected).then(saved => {
        if (!saved) toast(t('agentPanelV4.spendTierNotSaved'), 'error')
      })
      return result
    }, (error: unknown) => {
      unpress()
      throw error
    }))
  }, [act, t])

  /**
   * 「取消」/「先不发了」= 收回这一次出价，节点与参数都留着。**任何时候都直接送到宿主**（不排在卡上别的动作后面）：
   * 正在发出时就是停下剩下的（已经交出去的照常生成），别的一下在路上时那一下的结局由这一句说。
   */
  const discard = React.useCallback((): void => {
    const target = pendingRef.current
    if (!target) return
    discardedRef.current = target.operationId
    if (target.shots.some((shot) => shot.offer === 'handing_over')) setStoppingFor(target.operationId)
    const ownsBusy = !busyRef.current
    if (ownsBusy) {
      busyRef.current = true
      setBusy(true)
    } else {
      stoppedDuringAction.current = target.operationId
    }
    void productionRunApi.discardSpend(target.projectId, target.operationId, target.quoteId, cardIdentity(target))
      .then((result) => {
        if (result.ok) {
          // 宿主数着交出去几段、没发几段：卡这时已经关了，这一句是唯一说这件事的地方，留 8 秒。
          if (result.batchStopped) {
            useToastStore.getState().push({ message: spendCardStoppedMessage(target.shots, result.batchStopped, t), type: 'info', ttl: 8000, reason: 'spend-batch-stopped' })
          }
          return
        }
        // 卡已经被别处关了（交完了 / 宿主收回了）：没有要收回的，不弹。
        if (result.message === 'no pending generation to discard') return
        logRendererWarn('spend-confirm-refused', { code: result.message ?? result.code, reason: result.reason })
        toast(t(spendActionFailureCopy(result), { field: result.field ?? '' }), 'error')
      })
      .catch((error: unknown) => logRendererWarn('spend-confirm-refused', { code: 'discard-ipc' }, error))
      .finally(() => {
        if (!ownsBusy) return
        busyRef.current = false
        setBusy(false)
      })
  }, [t])

  // 照着片子拍的镜，「拍不拍」只有拆解表里那一份名单说了算；宿主那本账跟着它改（助手读到的回执、「生成剩下 N 段」都读那本账）。
  // 出价来之前就划掉的、卡开着的时候在表里划掉 / 找回的，走的都是这一处。宿主不收就留个日志：卡上已经不数它，交接那一步也不发它。
  // 一份出价里每一镜只问一次：改成了主进程会推一份新的来，没改成也不追着问。
  const mirrored = React.useRef(new WeakMap<PendingSpendConfirm, Set<string>>())
  // 静帧跟着它那一镜去掉、跟着找回；他自己在卡上去掉的静帧不替他放回来。
  const followed = React.useRef(new Set<string>())
  React.useEffect(() => {
    if (!pending || !canvasReady || busy) return
    const card = pending.shots.find((shot, index) => {
      const node = nodes[index]
      if (!node) return false
      const behind = droppedIds.has(node.id)
        ? shot.offer === 'undecided' || shot.offer === 'not_sent'
        : shot.offer === 'removed' && (Boolean(shotLearnedFrom(node.meta)) || followed.current.has(shot.shotId))
      return behind && !mirrored.current.get(pending)?.has(shot.shotId)
    })
    if (!card) return
    const removing = card.offer !== 'removed'
    followed.current[removing ? 'add' : 'delete'](card.shotId)
    mirrored.current.set(pending, (mirrored.current.get(pending) ?? new Set()).add(card.shotId))
    void (removing ? productionRunApi.removeSpendShot : productionRunApi.restoreSpendShot)(pending.projectId, pending.operationId, pending.quoteId, card.shotId, cardIdentity(pending))
      .then((result) => { if (!result.ok) logRendererWarn('spend-drop-not-mirrored', { code: result.message ?? result.code, reason: result.reason }) })
      .catch((error: unknown) => logRendererWarn('spend-drop-not-mirrored', { code: 'ipc' }, error))
  }, [pending, nodes, droppedIds, canvasReady, busy])

  const exclusion = React.useCallback((shotId: string, restore: boolean): void => {
    const target = pendingRef.current
    if (!target) return
    const shotNodeId = target.shots.find((shot) => shot.shotId === shotId)?.nodeId
    if (shotNodeId && shotLearnedFrom(shownCard.current.nodes.find((node) => node?.id === shotNodeId)?.meta)) {
      setShotDropped(shotNodeId, !restore)
      return
    }
    act(target, () => (restore ? productionRunApi.restoreSpendShot : productionRunApi.removeSpendShot)(target.projectId, target.operationId, target.quoteId, shotId, cardIdentity(target)))
  }, [act])

  // 同一张卡重推不打断切档。换出价、换交接批次或换了可改的镜，就不再执行上一批等收据的动作。
  const tierTargets = React.useMemo(() => readable?.shots.flatMap(shot =>
    (shot.offer === 'undecided' || shot.offer === 'removed') && shot.nodeId ? [[shot.shotId, shot.nodeId] as const] : []) ?? [], [readable])
  const tierKey = canvasReady && readable && model?.tier && !busy
    ? JSON.stringify([readable.projectId, readable.operationId, readable.quoteId, cardIdentity(readable), readable.handOverRevision, tierTargets])
    : null
  const tierOwner = React.useRef<{ key: string; intent: number } | null>(null)
  React.useLayoutEffect(() => {
    tierOwner.current = tierKey ? { key: tierKey, intent: 0 } : null
    return () => { tierOwner.current = null }
  }, [tierKey])
  const switchTier = React.useCallback((resolution: StarterVideoResolution): void => {
    const owner = tierOwner.current
    if (!owner || owner.key !== tierKey || !readable || busyRef.current) return
    const intent = ++owner.intent
    // 去掉的镜仍跟档。旧动作等候期间又点了另一格，只认最后一次。
    switchStarterResolution(readable.projectId, tierTargets.map(([, id]) => id), resolution,
      () => tierOwner.current === owner && owner.intent === intent && !busyRef.current)
  }, [readable, tierKey, tierTargets])

  // 他把权限切成「直接生成」的那一刻：卡上停在哪一格，以后就按哪一格出。之后点「取消」只取消这一批，记住的不退。
  const settleTier = React.useCallback(async () => {
    const owner = tierOwner.current
    const intent = owner?.intent
    const selected = modelRef.current?.tier?.selected
    const expected = selected ?? getUnpickedVideoResolution()
    const saved = await rememberStarterVideoResolution(expected)
    // 更新卡片、改选、交接或关闭时，先前菜单上的选择不再代表现在这一批。
    if (tierOwner.current !== owner || owner?.intent !== intent || selected !== modelRef.current?.tier?.selected || busyRef.current) return
    return saved ? expected : false
  }, [])

  const operationId = pending?.operationId
  const presentationId = pending?.presentationId
  const body = React.useMemo<SpendCardBodyProps | undefined>(() => (model && operationId
    ? {
      operationId,
      ...(presentationId ? { presentationId } : {}),
      pointers: model.pointers,
      ...(model.asking ? { asking: model.asking } : {}),
      ...(model.summary ? { summary: model.summary } : {}),
      ...(canvasReady && model.tier ? { tier: model.tier } : {}),
      onTier: switchTier,
      notices: model.notices,
      busy,
      onExclude: (shotId: string) => exclusion(shotId, false),
      onRestore: (shotId: string) => exclusion(shotId, true),
    }
    : undefined), [model, operationId, presentationId, busy, exclusion, switchTier, canvasReady])

  return { pending, slot, body, primary, discard, resolution: model?.tier?.selected ?? null, settleTier }
}

const REVIEW_MS = 500

/** Empty Enter targets the primary button only while the displayed offer can be reviewed. */
export function useSpendEnterConfirmation(quote: string | undefined, expanded: boolean) {
  const [button, buttonRef] = React.useState<HTMLButtonElement | null>(null)
  const confirmed = React.useRef(new Set<string>())
  const needsReview = React.useRef(false)
  const reviewUntil = React.useRef(Infinity)

  React.useLayoutEffect(() => {
    reviewUntil.current = Infinity
    if (!quote) return
    if (!expanded) { needsReview.current = true; return }
    if (!button) return

    const doc = button.ownerDocument
    let observer: IntersectionObserver | undefined
    const observe = () => {
      observer?.disconnect()
      observer = undefined
      reviewUntil.current = Infinity
      if (doc.visibilityState !== 'visible') { needsReview.current = true; return }
      const current = new IntersectionObserver(entries => {
        if (observer !== current || doc.visibilityState !== 'visible') return
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 1) {
            reviewUntil.current = Infinity
          } else if (reviewUntil.current === Infinity) {
            reviewUntil.current = performance.now() + (needsReview.current ? REVIEW_MS : 0)
          }
          needsReview.current = true
        }
      }, { threshold: 1 })
      observer = current
      observer.observe(button)
    }
    observe()
    doc.addEventListener('visibilitychange', observe)
    return () => {
      doc.removeEventListener('visibilitychange', observe)
      observer?.disconnect()
      observer = undefined
      reviewUntil.current = Infinity
    }
  }, [button, expanded, quote])

  const confirmDisplayedSpend = () => {
    if (!quote || !expanded || !button || button.disabled || button.ownerDocument.visibilityState !== 'visible'
      || confirmed.current.has(quote) || performance.now() < reviewUntil.current) return
    confirmed.current.add(quote)
    button.click()
  }
  return { buttonRef, confirmDisplayedSpend }
}
