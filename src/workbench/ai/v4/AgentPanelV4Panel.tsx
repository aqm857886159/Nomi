import { useSpendEnterConfirmation } from './useAgentPanelSpendCard'
import { NomiAgentFace, NomiWordmark, type NomiAgentPose } from '../../../design/identity'
import type { V4DockStatus } from './agentPanelV4DockStatus'
// Agent 面板 v4 · 整块面板的装配壳
//
// 定稿三张 Flow 板（创作 / 生成 / 预览）+ Rendering + Dark 板画的都是**同一个壳**装不同内容：
//   头部（活形象 NomiAgentFace + Nomi + 实时状态 + Context 环 …… 历史 / 收起）→ 对话流 → 介入槽（永远在 composer 正上方）
//   → 队列（只在运行中还继续输入时）→ composer。
//
// 2026-11-28 方案 A（开合移交舞台 · 一个角色一个真身）：软件标 [N] 留在左上角等应用级位置，退出本面板头；
// 面板打开时唯一活小人坐镇本头部左上角并显示实时状态短句，收起时移交顶栏 ShellNomiEntry 值班。
//
// 这个壳**不**按 view 枚举改形状：它只接一份对话流数据。早先那版把 44 个状态全渲成
// 「整块面板 + 几处 if」，结果接触表三列近乎一样，看不出任何一个积木的状态差别。
//
// 所有交互都从 `handlers` 一个口进来。分散成二十几个 `onXxx` prop 时，容器那边就得逐个
// 记住哪个还没接——而「没接」和「接了但没反应」在界面上长得一模一样。一个对象，
// 缺哪个键就是那件事这里做不了，TypeScript 看得见。
import React, { type JSX } from 'react'
import { useStickToBottom } from 'use-stick-to-bottom'
import { useWorkspacePanelFrame, workspacePanelFrame, workspacePanelHeader } from '../../WorkspacePanelFrame'
import type { LaneLegacyFacts } from '../../../../electron/shared/agentLane/laneLegacyNote'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { AgentPanelV4Composer, type AgentPanelV4ComposerProps } from './AgentPanelV4Composer'
import { V4ContextRing } from './AgentPanelV4Context'
import { V4InterventionSlot, V4Queue, type V4InterventionHandlers } from './AgentPanelV4Cards'
import type { RejectFollowUpState } from './AgentPanelV4SlotShell'
import { V4AssistantMessage, V4Thinking, V4UserBubble } from './AgentPanelV4Message'
import { assistantFaultProblem } from '../lane/laneCommandFailure'
import { V4ChangesUndo, V4ErrorBar, V4Process, V4ReceiptNotice, V4ToolFailureRow, V4ToolGroup, V4ToolReceipt } from './AgentPanelV4Receipt'
import { flowItemNotices } from './useDirectorPatchNotices'
import { useStore } from 'zustand'
import { GenerationReceiptPointers } from '../pointer/GenerationReceiptPointers'
import { createSpendOfferRowsStore, SpendOfferRowsContext } from './spendCardOfferRows'
import { flowWithReceipts } from '../pointer/generationReceiptFacts'
import { V4EmptyState } from './AgentPanelV4Empty'
import { IconHistory, IconLayoutSidebarRightCollapse, IconX } from './AgentPanelV4Icons'
import { V4Row } from './AgentPanelV4Row'
import { AGENT_HEADER_COMPACT_WIDTH, AgentPanelHeaderSlotContext, useDockedHeaderDragAttempt, type AgentPanelHeaderSlot } from '../../../ui/app-shell/shell/agentPanelHeaderSlot'
import { WorkbenchIconButton, WorkbenchMenu, type WorkbenchMenuNode } from '../../../design'
import { IconArrowDown, IconDots } from '@tabler/icons-react'
import type { NomiProblemIdentity } from '../../../../electron/shared/observability/errorTaxonomy'
import { useV4Labels } from './agentPanelV4Labels'
import type { ResidentSurface } from '../resident/residentShellDisplay'
import {
  type ContextUsage,
  InterventionData,
  PermissionTier,
  QueueRowData,
  V4ComposerReference,
  V4FlowItem,
} from './agentPanelV4Types'
import { DEFAULT_PERMISSION_TIER } from './agentPanelV4Types'

export type { V4FlowItem, V4InterventionHandlers }

/** 对话流里某一条的动作。`index` 是流内序号——调用方用它换回宿主的 itemId。 */
export type V4FlowHandlers = Readonly<{
  onCopy?: (text: string) => void
  onRetry?: (index: number) => void
  onContinue?: (index: number) => void
  onUndoTool?: (toolCallId: string) => void
  onShowTool?: (toolCallId: string) => void
  onErrorAction?: (index: number) => void
  /** 失败行上的「反馈」。宿主接了才画那颗钮（#789 的规矩：画出来的必须接得上）。 */
  onFeedback?: (index: number, reason: string, problem: NomiProblemIdentity, turnId?: string) => void
}>

export type V4QueueHandlers = Readonly<{
  onAction?: (rowIndex: number, action: string) => void
  onDestructiveAction?: (rowIndex: number) => void
}>

export type AgentPanelV4PanelProps = {
  flow: readonly V4FlowItem[]
  legacy?: LaneLegacyFacts
  /** Live domain feedback remains outside the conversation transcript. */
  flowTail?: React.ReactNode
  /** 未连文本模型时替代默认起手 chip 的指路 / 一键自愈卡（O1c-agent）。 */
  emptyOverride?: React.ReactNode
  /** 空态从这里派生它那三条起手（哪个面能做什么）。 */
  surface?: ResidentSurface
  /** 点空态起手 chip：把那句话填进 composer 并聚焦，**不发送**。 */
  onStarter?: (prompt: string) => void
  slot?: InterventionData
  /**
   * 介入槽的**卡体**。付费卡放指向元素 + 一行只读摘要 + 说明行（`AgentPanelV4SpendCardBody`，SpendCardQ1 板）。
   * 其余 kind 不传 = 槽照旧渲染它自己的摘要与参数 chip。
   */
  slotBody?: React.ReactNode
  /**
   * 槽里那张卡在不在等用户回答。**缺席 = 在等**，完整推导在 `V4SlotShell` 的 `waiting` 上。
   *
   * 生产侧永远缺席，而且**应该**缺席：这个面板只在 `slot` 在时才挂卡，而 `slot` 正是
   * `LaneProjection.pending` 的投影——「挂着」本身就是「在等」，再传一次等于把同一个事实
   * 说两遍，也就多了一处可以说错的地方。它存在只为让设计实验室画得出「已答 / 已确认」
   * 那一态（静态取景没有宿主投影可翻）。
   */
  slotWaiting?: boolean
  /**
   * 面板级内联错误横幅（UI-3）：住进面板内部、紧贴 composer 正上方，
   * 不再在面板外部顶推 Nomi 头部或用 `size.height - 20` 裁切底部输入栏。
   */
  errorBanner?: React.ReactNode
  /**
   * 压在 composer 上沿那一条微字横条。今天只有「全自动」档的常驻提醒用它
   * （`V4AutoModeBanner`）——它在的地方就是用户打字的地方，所以不该住在面板头上。
   */
  composerBanner?: React.ReactNode
  queue?: readonly QueueRowData[]
  queueHint?: string
  context: ContextUsage
  composer?: Omit<AgentPanelV4ComposerProps, 'panelHeight' | 'onEmptyEnter'> & {
    permission?: PermissionTier
    chips?: readonly V4ComposerReference[]
  }
  width?: number
  height?: number
  darkMode?: boolean
  flowHandlers?: V4FlowHandlers
  /** 介入槽的写口。**必填**：少接一根线，卡上那几颗按钮就是点不动的（R28）。 */
  slotHandlers: V4InterventionHandlers
  queueHandlers?: V4QueueHandlers
  onHistory?: () => void
  /** Workspace/lane/session identity, distinct from remembered reading position. */
  historyIdentity?: string
  historyCursor?: string
  /** Returns the authoritative cursor after loading, even before React commits its projection. */
  onLoadOlder?: () => Promise<string | undefined>
  onCollapse?: () => void
  /**
   * 面板头活形象与实时状态（与顶栏入口共用 useV4DockStatus / useResidentActivityStore 同一份真相）。
   * 不传（独立单测、静态画板）默认空闲。
   */
  persona?: Readonly<{
    status: V4DockStatus
    face: V4DockStatus
    pendingCount: number
  }>
  /**
   * 现在显示的是哪一条对话（宿主给：项目 + 面 + 线程）。它一变就是「进了另一条对话」：落到那条的最新一条。
   * 不给（设计实验室、单测）= 只在挂载时落到底。
   */
  conversationKey?: string
  /** 剪辑页右边那张卡。不给 = 另外三页的样子。 */
  card?: V4PanelCard
}

/**
 * 剪辑页右边只有一张卡：什么都没选，头上写片子多长，下面是对话；选中一段，换成 `side`（那一段的属性，自带头），
 * 对话流和它的头藏在后面不卸载，读到哪、展开了什么都还在，这次说的话在属性下面露着。
 */
export type V4PanelCard = Readonly<{
  title: string
  detail?: string
  /** 头右边那颗「×」：选中好几段时退回整条片子。 */
  close?: Readonly<{ label: string; onClose: () => void }>
  side?: React.ReactNode
  placeholder: string
}>

/** 对话流里的一条 = 一个积木；哪个积木由 kind 决定，壳不认识内容。 */
function V4FlowRowImpl({
  item,
  index,
  darkMode,
  inProcess,
  handlers,
}: {
  item: V4FlowItem
  index?: number
  darkMode: boolean
  inProcess?: boolean
  handlers?: V4FlowHandlers
}): JSX.Element {
  const labels = useV4Labels()
  const at = index ?? 0
  if (item.kind === 'user') return <V4UserBubble text={item.text} chips={item.chips} aboutClipId={item.aboutClipId} darkMode={darkMode} />
  if (item.kind === 'assistant') {
    // 每个动作**接了才画钮**：没有 handler 的钮和能用的钮长得一模一样，而按下去一个有事、
    // 一个没事（2026-09-14 用户报的「重试点了没反应」）。「继续」还要多一个条件——
    // 没有 `continuationEntryId` 就是没有半句话可接，宿主那边本来也会原地返回。
    return (
      <V4AssistantMessage
        text={item.text}
        status={item.status}
        {...(item.skill ? { skill: item.skill } : {})}
        labels={labels.assistant}
        {...(handlers?.onCopy ? { onCopy: handlers.onCopy } : {})}
        {...(handlers?.onRetry ? { onRetry: () => handlers.onRetry?.(at) } : {})}
        {...(handlers?.onContinue && item.continuationEntryId
          ? { onContinue: () => handlers.onContinue?.(at) } : {})}
      />
    )
  }
  if (item.kind === 'thinking') return <V4Thinking label={item.label} meta={item.meta} text={item.text} streaming={item.streaming} />
  if (item.kind === 'tool') {
    return (
      <V4ToolReceipt
        receipt={item.receipt}
        statusLabel={labels.toolStatus[item.receipt.status]}
        undoLabel={labels.task.undo}
        onUndo={() => { if (item.receipt.toolCallId) handlers?.onUndoTool?.(item.receipt.toolCallId) }}
        viewLabel={labels.task.view}
        onView={() => { if (item.receipt.toolCallId) handlers?.onShowTool?.(item.receipt.toolCallId) }}
      />
    )
  }
  if (item.kind === 'tool-group') {
    return <V4ToolGroup group={item} statusLabel={labels.toolStatus[item.status]} undoLabel={labels.task.undo} onUndo={handlers?.onUndoTool} viewLabel={labels.task.view} onView={handlers?.onShowTool} />
  }
  if (item.kind === 'process') return <V4Process {...item}>{item.details?.map((detail, position) => (
    <V4FlowRow key={position} item={detail.item} index={detail.index} darkMode={darkMode} inProcess handlers={handlers} />
  ))}</V4Process>
  if (item.recovered) {
    return <div className="px-2.5 text-caption text-nomi-ink-40" data-v4-block="error-recovered">{item.reason}</div>
  }
  if (inProcess) {
    return (
      <V4ToolFailureRow
        reason={item.reason}
        raw={item.raw}
        localizedReason={item.fault || item.failure ? item.reason : undefined}
        failure={item.failure}
        identity={assistantFaultProblem(item.fault)}
        action={item.action}
        onAction={handlers?.onErrorAction ? () => handlers.onErrorAction?.(at) : undefined}
        onFeedback={handlers?.onFeedback ? (problem, summary) => handlers.onFeedback?.(at, summary, problem, item.turnId) : undefined}
      />
    )
  }
  return (
    <V4ErrorBar
      reason={item.reason}
      raw={item.raw}
      transient={item.transient}
      localizedReason={item.fault || item.failure ? item.reason : undefined}
      failure={item.failure}
      identity={assistantFaultProblem(item.fault)}
      action={item.action}
      onAction={handlers?.onErrorAction ? () => handlers.onErrorAction?.(at) : undefined}
      onFeedback={handlers?.onFeedback ? (problem, summary) => handlers.onFeedback?.(at, summary, problem, item.turnId) : undefined}
    />
  )
}

export const V4FlowRow = React.memo(V4FlowRowImpl)

export function AgentPanelV4Panel({
  flow,
  legacy,
  flowTail,
  emptyOverride,
  surface = 'creation',
  onStarter,
  slot,
  slotBody,
  slotWaiting,
  errorBanner,
  composerBanner,
  queue,
  queueHint,
  context,
  composer,
  width = 390,
  height = 620,
  darkMode = false,
  flowHandlers,
  slotHandlers,
  queueHandlers,
  onHistory,
  onLoadOlder,
  historyIdentity,
  historyCursor,
  onCollapse,
  persona,
  conversationKey,
  card,
}: AgentPanelV4PanelProps): JSX.Element {
  const { t } = useTranslation()
  const workspaceFrame = useWorkspacePanelFrame()
  const headerSlot = React.useContext(AgentPanelHeaderSlotContext)
  const onDockedHeaderDragAttempt = !headerSlot?.dragHandleClassName ? headerSlot?.onDockedHeaderDragAttempt : undefined
  const dockedHeaderDragProps = useDockedHeaderDragAttempt(onDockedHeaderDragAttempt)
  const personaStatus: V4DockStatus = persona?.status ?? 'idle'
  const personaPending = persona?.pendingCount ?? 0
  const personaFace: NomiAgentPose = personaStatus === 'needs-confirm' || personaPending > 0
    ? 'needs-confirm'
    : persona?.face === 'running' || persona?.face === 'done' || persona?.face === 'failed'
      ? persona.face
      : 'idle'
  const showLivePersona = !headerSlot?.collapsed
  const { buttonRef: spendConfirmButton, confirmDisplayedSpend } = useSpendEnterConfirmation(
    slot?.spendConfirmationId, !headerSlot?.collapsed,
  )
  const labels = useV4Labels()
  const flowHandlersRef = React.useRef(flowHandlers)
  flowHandlersRef.current = flowHandlers
  const flowHandlerKeys = flowHandlers
    ? Object.keys(flowHandlers).filter((key) => typeof flowHandlers[key as keyof V4FlowHandlers] === 'function').sort().join('\u0000')
    : ''
  const stableFlowHandlers = React.useMemo(() => {
    if (!flowHandlerKeys) return undefined
    const stable: { -readonly [K in keyof V4FlowHandlers]?: V4FlowHandlers[K] } = {}
    const stableByKey = stable as unknown as Record<string, ((...args: never[]) => void) | undefined>
    for (const keyText of flowHandlerKeys.split('\u0000')) {
      const key = keyText as keyof V4FlowHandlers
      stableByKey[keyText] = (...args: never[]) => {
        const latest = flowHandlersRef.current?.[key] as ((...values: never[]) => void) | undefined
        latest?.(...args)
      }
    }
    return stable
  }, [flowHandlerKeys])
  const legacyNotice = legacy ? [t('agentPanelV4.legacyNotice'),
    ...(legacy.arrayOrder ? [t('agentPanelV4.legacyArrayOrder')] : []),
    ...(legacy.summaries ? [t('agentPanelV4.legacySummaries')] : []),
    ...(legacy.archivedItems ? [t('agentPanelV4.legacyArchived')] : []),
    ...(legacy.missingToolArguments ? [t('agentPanelV4.legacyMissingArguments')] : []),
  ].join(t('agentPanelV4.legacySeparator')) : undefined
  // 付费确认拆开（2026-11-15）：确认条体把这一次出价的行放进来，对话里那一组读出来（每面板一份，见 spendCardOfferRows.ts）。
  const [spendOfferRows] = React.useState(createSpendOfferRowsStore)
  const offerId = useStore(spendOfferRows, state => state.offer?.operationId)
  const rows = React.useMemo(() => flowWithReceipts(flow, offerId), [flow, offerId])
  // 选中一段时，属性下面只露这次说的那一问一答；打开项目前的旧话不露，点「×」回到对话才看得到。
  const quiet = Boolean(card?.side)
  const running = composer?.mode === 'running'
  const [spokenIn, setSpokenIn] = React.useState<Readonly<{ key?: string }> | null>(null)
  React.useEffect(() => {
    if (running) setSpokenIn({ key: conversationKey })
  }, [conversationKey, running])
  const lastAskAt = quiet && spokenIn && spokenIn.key === conversationKey ? rows.map((row) => 'item' in row && row.item.kind).lastIndexOf('user') : -1
  const drawRow = (row: (typeof rows)[number]): JSX.Element => {
    if ('operationId' in row) return <GenerationReceiptPointers key={`receipt-${row.operationId}`} operationId={row.operationId} />
    const { item, index } = row
    return (
      <React.Fragment key={item.identity ?? `${item.kind}-${index}`}>
        <V4FlowRow item={item} index={index} darkMode={darkMode} handlers={stableFlowHandlers} />
        {/* 宿主提示跟着原行，收起过程行也看得见。 */}
        {flowItemNotices(item).map((notice, position) => <V4ReceiptNotice key={position} text={notice} />)}
      </React.Fragment>
    )
  }
  // 那一问一答里只留说的话：做完的过程不露，刚改的那几处收成最后一行「撤销」（设计图 06）；没做成的、还在做的照原样。
  const drawLastExchange = (): JSX.Element[] => {
    const undo: JSX.Element[] = []
    const said = rows.slice(lastAskAt).filter((row) => {
      if (!('item' in row)) return true
      const { item } = row
      if (item.kind === 'tool' && item.receipt.changes && (item.receipt.undoable || item.receipt.undone)) {
        const { receipt } = item
        undo.push(<V4ChangesUndo key={`undo-${receipt.toolCallId}`} receipt={receipt} onUndo={() => { if (receipt.toolCallId) stableFlowHandlers?.onUndoTool?.(receipt.toolCallId) }} />)
        return false
      }
      return item.kind !== 'process' || Boolean(item.running || item.failed || flowItemNotices(item).length)
    })
    return [...said.map(drawRow), ...undo]
  }
  // 跟到底交给现成库 use-stick-to-bottom（StackBlitz，MIT）：它看的是**内容高度**——流式长字、卡片展开、
  // 图片撑高都算，不看条目数；人往上翻（滚轮 / 拖滚动条 / 拖选文字）就松开不拽他，滚回离底 70px 以内自己重新跟上。
  // 这里只留两件本来就属于我们的事：「加载更早」时钉住他读到的那一行；收起 / 换形态回来时回到原处（定稿 §11.2）。
  const stick = useStickToBottom({ initial: 'instant', resize: 'instant' })
  const { scrollRef, contentRef, scrollToBottom, stopScroll, state: stuck } = stick
  // 上一次渲染时「在不在跟着底」。收起那一刻库自己会因为高度归零重新挂上跟随，所以记的是这里，不是那一刻的库状态。
  const followingRef = React.useRef(true)
  followingRef.current = stuck.isAtBottom
  const lastScrollTopRef = React.useRef(0)
  /** 对话流看不见的时候（收起、换形态、剪辑页选中一段）记着的读到哪；看得见时是 null。 */
  const frozenRef = React.useRef<{ top: number; following: boolean } | null>(null)
  /** 落到最新一条并接着跟。此刻看不见的话，等看得见那一刻再落。 */
  const followLatest = React.useCallback(() => {
    if (frozenRef.current) frozenRef.current.following = true
    void scrollToBottom('instant')
  }, [scrollToBottom])

  const syncStickToBottomNow = React.useCallback(() => {
    const node = scrollRef.current
    if (!node || node.clientHeight === 0 || !followingRef.current) return
    if (node.scrollTop < lastScrollTopRef.current - 1) return
    const gap = stick.state.scrollDifference
    if (gap > 1) {
      if (typeof globalThis.getComputedStyle === 'function') {
        stick.state.scrollTop = stick.state.calculatedTargetScrollTop
      } else {
        node.scrollTop = stick.state.calculatedTargetScrollTop
      }
      lastScrollTopRef.current = node.scrollTop
    }
  }, [scrollRef, stick.state])
  const paging = React.useRef<{ settled: boolean } | null>(null)
  const pageOwner = React.useRef<object>({})
  const pageAnchor = React.useRef<{ owner: object; request: object; height: number; top: number; first?: string; cursor?: string } | null>(null)
  const [pageCompletion, setPageCompletion] = React.useState(0)
  const [historyError, setHistoryError] = React.useState(false)
  React.useLayoutEffect(() => {
    const owner = {}
    pageOwner.current = owner
    paging.current = null
    pageAnchor.current = null
    setHistoryError(false)
    return () => {
      if (pageOwner.current === owner) {
        pageOwner.current = {}
        paging.current = null
        pageAnchor.current = null
      }
    }
  }, [historyIdentity])
  React.useLayoutEffect(() => {
    const node = scrollRef.current
    if (node && pageAnchor.current && (flow[0]?.identity !== pageAnchor.current.first || historyCursor !== pageAnchor.current.cursor)) {
      // A reset/compaction is not a prepend. Only preserve an existing row's position.
      // 跟着底的时候不钉：底由跟到底那一路管（一页旧消息插在上面，他看的还是最新一条），这里只钉往上翻着读的人。
      if (!stuck.isAtBottom && flow[0]?.identity !== pageAnchor.current.first && pageAnchor.current.owner === pageOwner.current && flow.some(item => item.identity === pageAnchor.current?.first)) {
        node.scrollTop = pageAnchor.current.top + node.scrollHeight - pageAnchor.current.height
      }
      pageAnchor.current = null
      if (paging.current?.settled) paging.current = null
    }
  }, [flow, historyCursor, scrollRef, stuck])
  React.useLayoutEffect(() => {
    syncStickToBottomNow()
  }, [flow, syncStickToBottomNow])
  // 进了另一条对话（切线程 / 换面 / 换项目）：落到它的最新一条。这是一个明确的动作，不靠记忆、不看条目数。
  React.useLayoutEffect(() => { followLatest() }, [conversationKey, followLatest])
  /**
   * 收起成小球、换停靠 / 浮窗：同一棵面板的 DOM 被挪进隐藏容器或别的挂点（`ShellAgentHost` 的 reverse portal，
   * 不卸载），浏览器把滚动位置清零、库也因为高度归零重新挂上跟随。回来时照收起前那一刻还原：
   * 在跟着底就到**当下**的底（收起期间来的也看得见）；翻在半路就回那个像素，并且不跟（他在读）。
   * 对话流这块地方变矮（输入框长高、介入槽冒出来）也走这里：跟着底的人照样看得见最后一行。
   */
  React.useLayoutEffect(() => {
    const node = scrollRef.current
    if (!node) return undefined
    const content = contentRef.current
    lastScrollTopRef.current = node.scrollTop
    const remember = (): void => {
      if (!frozenRef.current && node.clientHeight > 0) lastScrollTopRef.current = node.scrollTop
    }
    const observer = new ResizeObserver((entries) => {
      const containerEntry = entries.find(entry => entry.target === node)
      if (containerEntry) {
        if (containerEntry.contentRect.height === 0) {
          frozenRef.current ??= { top: lastScrollTopRef.current, following: followingRef.current }
          return
        }
        const back = frozenRef.current
        frozenRef.current = null
        const following = back ? back.following : followingRef.current
        const top = back ? back.top : lastScrollTopRef.current
        if (following) {
          syncStickToBottomNow()
          void scrollToBottom('instant')
        } else if (back || Math.abs(node.scrollTop - top) > 1) {
          stopScroll()
          node.scrollTop = top
        }
        return
      }
      if (!frozenRef.current) syncStickToBottomNow()
    })
    node.addEventListener('scroll', remember, { passive: true })
    observer.observe(node)
    if (content) observer.observe(content)
    return () => {
      observer.disconnect()
      node.removeEventListener('scroll', remember)
    }
  }, [contentRef, scrollRef, scrollToBottom, stopScroll, syncStickToBottomNow])
  React.useEffect(() => {
    const node = scrollRef.current
    if (!node) return
    const onScroll = (): void => {
      if (node.scrollTop <= 24 && historyIdentity && onLoadOlder && !paging.current) {
        const owner = pageOwner.current
        const request = { settled: false }
        paging.current = request
        pageAnchor.current = { owner, request, height: node.scrollHeight, top: node.scrollTop, first: flow[0]?.identity, cursor: historyCursor }
        const current = () => pageOwner.current === owner && paging.current === request
        setHistoryError(false)
        let advanced = false
        void onLoadOlder().then(cursor => {
          advanced = cursor !== undefined && cursor !== historyCursor
          // The host has completed its read. An unchanged cursor proves no prepend;
          // a changed cursor retains the anchor until React commits that projection.
          if (current() && cursor === historyCursor && pageAnchor.current?.request === request) pageAnchor.current = null
        }).catch(() => {
          if (!current()) return
          pageAnchor.current = null
          setHistoryError(true)
        }).finally(() => {
          if (!current()) return
          request.settled = true
          // ACK is not a React commit. Keep the lock while this page still owns
          // an anchor, so another scroll cannot overwrite its pending geometry.
          if (pageAnchor.current?.request !== request) {
            paging.current = null
            // Commit may precede ACK; let a short filtered page continue only
            // after actual cursor progress, never retry an empty page in a loop.
            if (advanced) setPageCompletion(value => value + 1)
          }
        })
      }
    }
    node.addEventListener('scroll', onScroll, { passive: true })
    if (node.scrollHeight <= node.clientHeight) onScroll()
    return () => node.removeEventListener('scroll', onScroll)
  }, [onLoadOlder, flow, historyIdentity, historyCursor, pageCompletion, scrollRef])
  const [rejectFollowUp, setRejectFollowUp] = React.useState<RejectFollowUpState>(null)
  React.useEffect(() => {
    if (!rejectFollowUp) return
    if (rejectFollowUp.conversationKey !== conversationKey || (slot && slot !== rejectFollowUp.fromSlot)) {
      setRejectFollowUp(null)
    }
  }, [conversationKey, rejectFollowUp, slot])
  const onComposerSubmit = composer?.onSubmit
  const submitAndFollow = React.useCallback((choice?: 'primary' | 'secondary') => {
    setRejectFollowUp(null)
    // 发出去的那句永远要看得见：他刚才翻在半路也拉回最新一条，接着跟（拍板 2）。
    followLatest()
    onComposerSubmit?.(choice)
  }, [followLatest, onComposerSubmit])
  return (
    <SpendOfferRowsContext.Provider value={spendOfferRows}>
      <section
        // `overflow-clip` 而不是 `overflow-hidden`：hidden 仍然是一个**可以被程序滚动**的
        // 滚动容器，浏览器把新内容 scrollIntoView 时会把 scrollLeft 推走，而用户没有任何手段
        // 拖回来——一次溢出就变成永久裁切。面板自身在两个方向上都不该滚（对话流有自己的
        // `overflow-y-auto`），所以直接 clip：把「溢出」留在能看见的地方，不留一个静默的坏状态。
        className={cn('flex flex-col', workspacePanelFrame)}
        style={{ width, height }}
        data-v4-panel="true"
      >
        {card?.side}
        <header
          className={cn('flex shrink-0 select-none items-center gap-2 text-body-sm font-semibold', workspaceFrame ? workspacePanelHeader : 'h-12 border-b border-nomi-line-soft px-3', headerSlot?.dragHandleClassName,
            card && 'border-b-0 pl-4 pr-2.5 text-body', quiet && 'hidden')}
          data-board="agent.header.crisp-single-tier"
          {...dockedHeaderDragProps}
        >
          {card ? <h3 className="m-0 shrink-0 text-body font-semibold text-nomi-ink">{card.title}</h3> : (
          <span className="inline-flex shrink-0 items-center gap-2" data-v4-header-identity="">
            {showLivePersona ? (
              <span className="relative block size-[38px] shrink-0" aria-hidden="true">
                <NomiAgentFace
                  pose={personaFace}
                  size={38}
                  className="[&_[data-nomi-agent-body]]:shadow-none"
                  ringProps={{ 'data-v4-header-progress': true }}
                />
              </span>
            ) : null}
            <NomiWordmark fontSize={14} className="shrink-0 text-nomi-ink" />
          </span>
          )}
          {personaStatus === 'needs-confirm' && personaPending > 0 ? (
            <span
              className="inline-flex h-[22px] shrink-0 items-center whitespace-nowrap rounded-pill bg-nomi-warning-soft px-2 text-caption font-medium tabular-nums leading-none text-nomi-warning-ink ring-1 ring-inset ring-nomi-warning-edge"
              data-v4-header-status="needs-confirm"
              data-v4-header-pending={personaPending}
            >
              {labels.headerStatus.needsConfirm(personaPending)}
            </span>
          ) : personaStatus === 'running' ? (
            <span className="truncate text-caption font-normal text-nomi-accent" data-v4-header-status="running">
              {labels.headerStatus.running}
            </span>
          ) : personaStatus === 'done' ? (
            <span className="whitespace-nowrap text-caption font-normal text-nomi-ink-60" data-v4-header-status="done">
              {labels.headerStatus.done}
            </span>
          ) : personaStatus === 'failed' ? (
            <span className="whitespace-nowrap text-caption font-medium text-nomi-danger" data-v4-header-status="failed">
              {labels.headerStatus.failed}
            </span>
          ) : card?.detail ? <span className="truncate font-normal tabular-nums text-nomi-ink-60">{card.detail}</span> : null}
          <span className="flex-1" />
          {card?.close ? (
            <WorkbenchIconButton size="sm" icon={<IconX />} label={card.close.label} onClick={card.close.onClose} />
          ) : headerSlot ? (
            <V4HeaderShellActions slot={headerSlot} compact={!card && width < AGENT_HEADER_COMPACT_WIDTH} onHistory={onHistory} historyLabel={t('agentPanelV4.history')} moreLabel={t('agentPanelV4.headerMore')} />
          ) : (
          <span className="flex shrink-0 items-center gap-0.5 text-nomi-ink-60">
            <button type="button" className="grid size-7 shrink-0 place-items-center rounded-nomi-sm hover:bg-nomi-ink-05 hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink" aria-label={t('agentPanelV4.history')} onClick={onHistory} data-v4-control="history">
              <IconHistory size={16} stroke={1.5} />
            </button>
            <button type="button" className="grid size-7 shrink-0 place-items-center rounded-nomi-sm hover:bg-nomi-ink-05 hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink" aria-label={t('agentPanelV4.collapsePanel')} onClick={onCollapse} data-v4-control="collapse">
              <IconLayoutSidebarRightCollapse size={16} stroke={1.5} />
            </button>
          </span>
          )}
        </header>
        {headerSlot?.dockDragHint && !quiet ? (
          <V4Row
            as="div"
            role="status"
            aria-live="polite"
            data-agent-dock-drag-hint="true"
            className="shrink-0 gap-2 border-b border-nomi-line-soft bg-nomi-info-soft px-3 py-1.5 text-caption leading-snug text-nomi-info-ink"
          >
            <span className="min-w-0 flex-1">{headerSlot.dockDragHint.text}</span>
            <WorkbenchIconButton
              size="sm"
              iconTier="corner"
              icon={<IconX />}
              label={headerSlot.dockDragHint.dismissLabel}
              onClick={headerSlot.dockDragHint.onDismiss}
              data-agent-dock-drag-hint-dismiss="true"
              className="size-5 shrink-0 text-nomi-info-ink opacity-80 hover:bg-nomi-ink-05 hover:text-nomi-info-ink hover:opacity-100"
            />
          </V4Row>
        ) : null}
        {legacyNotice && !quiet ? <p className="shrink-0 truncate px-3 pt-2 text-micro text-nomi-ink-60" title={legacyNotice} data-v4-legacy="true">{legacyNotice}</p> : null}
        <div className={cn('relative flex min-h-0 flex-1 flex-col', quiet && 'hidden')}>
          <div
            ref={scrollRef}
            className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 py-3', card && 'px-4 pt-2 [mask-image:linear-gradient(transparent,#000_22px)]')}
            data-v4-flow="true"
          >
            {/* 跟到底量的是这一层的高度；`grow` 让空态在内容不满时照样垂直居中。 */}
            <div ref={contentRef} className="flex shrink-0 grow flex-col gap-3 [&>*]:shrink-0" data-v4-flow-rows="true">
              {/* 空态只在**流为空**时占这块地方：来了第一条消息它就永远不再出现，
                  所以它不是常驻件、不参与控件预算（设计系统 §1.5）。 */}
              {historyError ? <div role="alert">{t('agentPanelV4.historyLoadFailed')}</div> : null}
              {flow.length === 0 ? (emptyOverride ?? <V4EmptyState surface={surface} onStarter={onStarter} />) : null}
              {rows.map(drawRow)}
              {flowTail}
            </div>
          </div>
          {/* 往上翻着读时才出现（ConversationJumpToLatest 板）：点一下回到最新一条并接着跟；回到底就消失。 */}
          {stick.isAtBottom ? null : (
            <WorkbenchIconButton
              size="sm"
              icon={<IconArrowDown />}
              label={t('agentPanelV4.jumpToLatest')}
              onClick={() => void scrollToBottom('instant')}
              className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-nomi-line bg-nomi-paper text-nomi-ink-60 shadow-nomi-sm hover:bg-nomi-paper hover:text-nomi-ink"
              data-v4-control="jump-latest"
            />
          )}
        </div>
        {lastAskAt < 0 ? null : (
          <div className="flex max-h-[50%] shrink-0 flex-col gap-3 overflow-y-auto border-t border-nomi-line-soft px-4 pb-2.5 pt-2 [&>*]:shrink-0" data-v4-last-exchange="true">
            {drawLastExchange()}
          </div>
        )}
        <V4InterventionSlot
          slot={slot}
          slotBody={slotBody}
          slotWaiting={slotWaiting}
          slotHandlers={slotHandlers}
          spendConfirmRef={spendConfirmButton}
          labels={labels.intervention}
          rejectFollowUp={rejectFollowUp}
          conversationKey={conversationKey}
          setRejectFollowUp={setRejectFollowUp}
        />
        {queue?.length ? (
          <div className="shrink-0 px-2.5 pb-2">
            <V4Queue rows={queue} labels={labels.queue} {...queueHandlers} />
            {queueHint ? <p className="px-1 pt-1 text-micro text-nomi-ink-60">{queueHint}</p> : null}
          </div>
        ) : null}
        <div className={cn('flex shrink-0 flex-col px-2 pb-2.5', errorBanner ? 'gap-1.5' : 'gap-1', !slot && !rejectFollowUp && !queue?.length && 'pt-1.5', card && 'px-2.5')}>
          {card ? null : (
          <div className="flex items-center justify-end px-1 empty:hidden">
            <V4ContextRing usage={context} labels={labels.context} />
          </div>
          )}
          {errorBanner}
          {composerBanner}
          <AgentPanelV4Composer
            panelHeight={height}
            {...composer}
            onEmptyEnter={confirmDisplayedSpend}
            onSubmit={onComposerSubmit ? submitAndFollow : undefined}
            mode={composer?.mode ?? 'idle'}
            permission={composer?.permission ?? DEFAULT_PERMISSION_TIER}
            card={card && {
              placeholder: card.placeholder,
              brief: quiet,
              // 有事等人答、或者刚没做成，位置让给那张卡，形象不再占一格。
              face: slot || personaStatus === 'failed' ? undefined : (
                <span className="relative block size-10 shrink-0" aria-hidden="true">
                  <NomiAgentFace pose={personaFace} size={40} className="[&_[data-nomi-agent-body]]:shadow-none" ringProps={{ 'data-v4-header-progress': true }} />
                </span>
              ),
              ring: <V4ContextRing usage={context} labels={labels.context} ringOnly />,
            }}
          />
        </div>
      </section>
    </SpendOfferRowsContext.Provider>
  )
}

/**
 * 外壳插口给了形态切换时的头部右端（10-08 外壳拍板稿 CanvasAgent / CreationDoc）：历史 · 小球 / 浮窗 / 停靠。
 * 浮窗被拖窄（< AGENT_HEADER_COMPACT_WIDTH）时两样一起收进一颗「⋯」，菜单里是同几件事（协调裁决第 57 项）。
 */
function V4HeaderShellActions({ slot, compact, onHistory, historyLabel, moreLabel }: {
  slot: AgentPanelHeaderSlot
  compact: boolean
  onHistory?: () => void
  historyLabel: string
  moreLabel: string
}): JSX.Element {
  const [menu, setMenu] = React.useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const iconButton = 'grid size-7 shrink-0 place-items-center rounded-nomi-sm text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink'
  if (compact) {
    const items: WorkbenchMenuNode[] = [
      { id: 'history', label: historyLabel, icon: IconHistory, onSelect: () => onHistory?.() },
      { kind: 'separator', id: 'sep' },
      ...(slot.menuItems ?? []).map((item) => ({ id: item.id, label: item.label, onSelect: item.onSelect, disabled: item.disabled, disabledReason: item.disabledReason })),
    ]
    return (
      <>
        <button
          type="button"
          className={iconButton}
          aria-label={moreLabel}
          title={moreLabel}
          aria-haspopup="menu"
          data-v4-control="more"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            setMenu(menu ? null : { left: box.left, top: box.top, width: box.width, height: box.height })
          }}
        >
          <IconDots size={16} stroke={1.5} />
        </button>
        <WorkbenchMenu open={menu !== null} onOpenChange={(next) => { if (!next) setMenu(null) }} anchorRect={menu ?? { left: 0, top: 0, width: 0, height: 0 }} items={items} ariaLabel={moreLabel} />
      </>
    )
  }
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <button type="button" className={iconButton} aria-label={historyLabel} title={historyLabel} onClick={onHistory} data-v4-control="history">
        <IconHistory size={16} stroke={1.5} />
      </button>
      {slot.actions}
    </span>
  )
}
