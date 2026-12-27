import { useResidentComposerContext } from './resident/ResidentComposerContext'
import { isPromptCompositionKey } from '../assets/promptSuggestionMenu'
import { useAgentSlashMenu } from './resident/agentSlashMenu'
// 常驻 Agent 面板的容器。
//
// 它现在只做三件事：把宿主接线（读侧 `useAgentPanelV4Data` / 写侧 `useAgentPanelV4Actions`）
// 接到 v4 的积木上、量出面板尺寸、把几个跨面桥（分镜启动器、时间轴计划预览、收起状态）留在原地。
// 长相一件都不在这里——那 9 个积木住在 `src/workbench/ai/v4/`，由 57 张设计实验室基线钉住。
//
// 之前这里是 760 行：投影、嗅探、弹层、队列行、审批按钮全在一个组件里，
// 「宿主真相怎么变成一行收据」这件事只能靠截图证明。拆开之后那部分是纯函数、有单测；
// 这里剩下的都是**只有真实运行时才有的东西**（DOM 尺寸、事件桥、文件选择器）。
import { useOpenProjectId } from '../project/useOpenProjectId'
import { canvasNodeToAssetRefs } from '../assets/assetTypes'
import { listNodeMediaResults } from '../generationCanvas/model/nodeResultLifecycle'
import { machineHold } from '../../ui/app-shell/shell/agentFormStore'
import { enterCanvasPickMode } from '../generationCanvas/store/canvasPickMode'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import React, { type JSX } from 'react'
import type { NomiEditorOwner } from '../common/useNomiRichTextEditor'
import { useTranslation } from 'react-i18next'
import { DesignModal } from '../../design'
import { SystemPromptSection } from './systemPrompt/SystemPromptSection'
import { storyboardLaunchMessage } from '../generationCanvas/agent/storyboardLauncher'
import { useWorkbenchStore } from '../workbenchStore'
import { useAgentReferenceMentions } from './resident/useAgentReferenceMentions'
import { useComposerAttachments, COMPOSER_ATTACHMENT_ACCEPT } from './composer/useComposerAttachments'
import { useResidentActivityStore } from './residentActivity'
import { focusEditorAtEnd, requestResidentComposerFocus, useResidentComposerFocusRequest } from './residentComposerFocus'
import { TimelineAgentReceiptEffect } from './resident/TimelineAgentReceiptEffect'
import { useEditingCard, useTimelineAgentEditHighlight } from './resident/timelineAgentSurface'
import type { ResidentSurface } from './resident/residentShellDisplay'
import { V4ErrorBar } from './v4/AgentPanelV4Receipt'
import { AgentPanelV4Panel, type V4InterventionHandlers } from './v4/AgentPanelV4Panel'
import { planConfirmDecision } from './v4/agentPanelV4Intervention'
import { laneClient } from './lane/laneClient'
import {
  askNewShotForHeldSentence, discardRecoveredAgentDraft, holdProjectAgentDraft, isHeldSentence, settleProjectAgentAttachment, takeHeldSentences, takeRecoveredAgentDraft,
} from './projectAgentDraftRecovery'
import { laneConversationOf } from '../../../electron/shared/agentLane/laneConversation'
import { useV4DockStatus } from './v4/agentPanelV4DockStatus'
import { V4ModelPopover, V4PermissionPopover, V4SkillPopover } from './v4/AgentPanelV4Composer'
import { AgentPanelV4FocusTag } from './v4/AgentPanelV4FocusTag'
import { useDirectorPatchNotices } from './v4/useDirectorPatchNotices'
import { useShotFocusTag } from '../generationCanvas/nodes/director/panels/shotStrip/useShotFocusTag'
import { useAgentPanelV4Data } from './v4/useAgentPanelV4Data'
import { openAgentPanelFeedback, projectActionFailure, useAgentPanelV4Actions } from './v4/useAgentPanelV4Actions'
import { LaneCommandFailure } from './lane/laneCommandFailure'
import { AgentPanelV4SpendCardBody } from './v4/AgentPanelV4SpendCardBody'
import { assertAnnouncedCardRendered } from './v4/missingInterventionCard'
import { useAgentPanelAutoMode } from './v4/useAgentPanelAutoMode'
import { V4AutoModeBanner } from './v4/AgentPanelV4AutoMode'
import { V4SandboxNotice } from './v4/AgentPanelV4SandboxNotice'
import { V4TidyingNotice } from './v4/AgentPanelV4Context'
import { v4SandboxNoticeText } from './v4/agentPanelV4SandboxReason'
import { useShotVerifyFeedback } from './resident/useShotVerifyFeedback'
import { useV4Labels } from './v4/agentPanelV4Labels'
import { usePromptLibrary } from '../promptLibrary/usePromptLibrary'
import { useUserPrompts } from '../promptLibrary/useUserPrompts'
import type { ComposerPopover, QueueRowData } from './v4/agentPanelV4Types'
import { buildV4ModelRows, selectedChatModelIcon } from './v4/agentPanelV4ModelRows'
import { ResidentThreadMenu } from './resident/ResidentThreadMenu'
import { openApimartConnect, openModelSettingsHome } from '../../ui/onboarding/apimartConnectRoute'
import { useHasTextModel } from '../library/useHasTextModel'
import { NoTextModelRecoveryCard } from './NoTextModelRecoveryCard'
import { AskForNewShot } from './firstFilm/AskForNewShot'
import { showEditableWords } from '../onboarding/firstFilmProgress'
import { V4UserBubble } from './v4/AgentPanelV4Message'
import { FIRST_FILM_LANE_NAMES } from '../../../electron/shared/firstFilm'

/**
 * 面板尺寸只有真实 DOM 知道。v4 的积木按面板高度 derive composer 上限，所以必须量。
 *
 * 挂点是 **callback ref**，不是 `useRef` + `useEffect([ref])`。后者量的是「首次挂载时
 * `ref.current` 指的那个节点」，而这个组件收起时整棵子树换成另一棵（收起态的外壳没有这个挂点），
 * 展开时再换回来——ref 对象本身没变，effect 因此**永远不会重跑**，观察器一直盯着那个已经
 * 从文档里摘掉的旧节点。摘掉的节点浏览器报 0×0，于是收起那一刻 size 被写成 `{0,0}`；
 * 再展开时没有任何东西重新量它，面板就以 0×0 渲染——**一块空白的 Agent 面板**。
 * （2026-09-06 真机走查实测：外壳 339×745，面板 2×2，只剩两条边框。）
 *
 * callback ref 在节点每次换人时都跑一遍，观察器跟着换到新节点上——这才是「量的是当下这个盒子」。
 * 0×0 另外直接丢掉：一个真实布局里的面板不会是 0 宽 0 高，那个数只可能来自已经摘掉的节点。
 */
/** 流末尾那一条是「还没解决的失败」。已被自动重试化解的错误（灰字一行）不算——否则收起的 logo 会为一件已经好了的事挂红点。 */
function lastFlowFailed(flow: readonly { kind: string; recovered?: true }[]): boolean {
  const last = flow[flow.length - 1]
  return last?.kind === 'error' && !last.recovered
}

function usePanelSize(): Readonly<{ width: number; height: number; measure: (node: HTMLElement | null) => void }> {
  const [size, setSize] = React.useState({ width: 390, height: 620 })
  const [node, measure] = React.useState<HTMLElement | null>(null)
  React.useLayoutEffect(() => {
    if (!node) return
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (!box || box.width === 0 || box.height === 0) return
      setSize({ width: Math.round(box.width), height: Math.round(box.height) })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])
  return { ...size, measure }
}

export default function ProjectAgentResidentShell({ surface }: { surface: ResidentSurface }): JSX.Element {
  const { t } = useTranslation()
  const openProjectId = useOpenProjectId()
  const labels = useV4Labels()
  const size = usePanelSize()
  const collapsed = useWorkbenchStore((state) => state.projectAgentDockCollapsed)
  const setCollapsed = useWorkbenchStore((state) => state.setProjectAgentDockCollapsed)
  const draft = useWorkbenchStore((state) => state.projectAgentDraft)
  const setDraft = useWorkbenchStore((state) => state.setProjectAgentDraft)
  const attachments = useWorkbenchStore((state) => state.projectAgentAttachments)
  const setAttachments = useWorkbenchStore((state) => state.setProjectAgentAttachments)
  const activeSkill = useWorkbenchStore((state) => state.creationActiveSkill)
  const setActiveSkill = useWorkbenchStore((state) => state.setCreationActiveSkill)
  const setStoryboardPlannerLauncher = useWorkbenchStore((state) => state.setStoryboardPlannerLauncher)

  const data = useAgentPanelV4Data()
  const { hasTextModel } = useHasTextModel()
  const actions = useAgentPanelV4Actions(surface, data)
  const connectionFailure = data.connectionFailure && !data.connectionFailure.ok
    ? projectActionFailure(new LaneCommandFailure(data.connectionFailure.code, data.connectionFailure.diagnostic), t)
    : null
  const panelFailure = connectionFailure ?? actions.failure
  const recoveredDrafts = useWorkbenchStore(state => state.projectAgentRecoveredDrafts)
  const admitting = useWorkbenchStore(state => Boolean(state.projectAgentAdmissionId))
  const conversation = laneConversationOf(data.snapshot)
  const project = laneClient.context()
  const inConversation = recoveredDrafts.filter(entry => entry.projectUuid === project?.binding.immutableProjectUuid
    && entry.conversation.sessionId === conversation?.sessionId && entry.conversation.laneName === conversation.laneName)
  const held = inConversation.filter(isHeldSentence)
  const recovered = inConversation.filter(entry => !isHeldSentence(entry))
  const queue: readonly QueueRowData[] = [...data.queue, ...recovered.map(entry => ({
    title: entry.displayText || entry.text || (entry.skill ? data.skillLabel(entry.skill.key) : '') || t('agentPanelV4.queueUntitled'), status: 'draft' as const,
    actions: [t('agentPanelV4.recoveredDraftTakeBack')], destructiveAction: t('agentPanelV4.recoveredDraftDiscard'),
    actionsDisabled: admitting,
  }))]
  const recoveryAction = (index: number, discard: boolean) => {
    const entry = recovered[index - data.queue.length]
    const current = laneClient.conversation()
    if (!entry || !project || !conversation || !current || current.workspaceId !== data.snapshot.workspaceId
      || current.laneName !== conversation.laneName || current.sessionId !== conversation.sessionId) return
    if (discard) discardRecoveredAgentDraft(entry.id, project.binding.immutableProjectUuid, conversation)
    else takeRecoveredAgentDraft(entry.id, project.binding.immutableProjectUuid, conversation)
  }
  const queueHandlers = {
    onAction: (index: number, action: string) => index < data.queue.length ? actions.queueAction(index, action) : recoveryAction(index, false),
    onDestructiveAction: (index: number) => index < data.queue.length ? actions.queueInterrupt(index) : recoveryAction(index, true),
  }
  // 付费确认卡（2026-09-11 P1）。lane 的工具审批答的是「要不要让我做这件事」，这一张答的是
  // 「要不要花这笔钱」——后者住在 ProductionRun 域里，`LanePendingApproval` 上根本没有报价字段。
  // 两张卡读的是**同一份推过来的投影**（2026-10-05 起付费卡不再轮询：`data.snapshot.spend`）。
  // 两者同时在时钱优先：钱撤不回来。
  const { spend } = data
  // 卡体 = 指向元素 + 一行只读摘要 + 说明行（D2 第③步，SpendCardQ1 板）。卡上没有可改的东西：
  // 想改点指向元素去节点里改，按「生成」就是照节点此刻的样子交给画布（和节点上点 ↑ 同一条路）。
  // 面板拖到最窄（320px）时指向元素标题行只留镜号（NodePointer 板 A4）。
  const spendBody = spend.body ? <AgentPanelV4SpendCardBody {...spend.body} narrow={size.width <= 320} /> : null
  // 切到「全自动」要先问一句（换档本身可撤销，所以它就是介入槽的可撤销档）。
  const autoMode = useAgentPanelAutoMode(actions.permission, actions.setPermission)
  // 三个数据源同时有卡时的优先序：**换档 > 钱 > lane 的工具审批**。
  //
  // 换档卡排第一不是因为它更重要，是因为它是**用户刚刚那一下点击的直接回应**——
  // 点了「全自动」却什么都没出现，只会被读成「点坏了」，于是他再点一次。
  // 付费卡让位不会丢：它没有倒计时、永不因空闲超时（同行一致 + 09-01 定稿），
  // 答完档位它就回到原处，价格一个字都没变。
  // lane 的工具审批排最后，因为档位恰恰决定它以后还问不问。
  const activeSlot = autoMode.slot ?? spend.slot ?? data.slot
  // 三条 announce 面各自都说得出「我这里有没有一条在等」。任何一条说有、而槽里最终什么都没画，
  // 在开发/测试里当场抛（`missingInterventionCard.ts`）；打包版里那条链已各自渲成会说话的卡。
  // 它拦的是**下一条**静默分支：新接一个 announce 面而忘了接渲染，CI 当场红。
  assertAnnouncedCardRendered({ announcer: 'agent-panel-intervention-slot', announced: Boolean(data.primaryPending) || Boolean(spend.pending), rendered: activeSlot })
  // 主按钮那一下由投影定（生成 / 再试一次 / 去改镜 N）；「取消」/「先不发了」任何时候立刻送到宿主。
  // 「不生成 ×」/「恢复」长在卡体的指向元素上，不占决定栏。
  const spendSlotHandlers = { onConfirm: spend.primary, onReject: spend.discard }
  const autoModeSlotHandlers = { onConfirm: autoMode.confirm, onReject: autoMode.cancel }
  // 计划行的两根线（勾选 / 收起）与「这张卡是谁给的」无关——三个数据源都可能带清单，
  // 所以在最外层一次补齐。它们在 `V4Intervention` 上是**必填 prop**：以前是可选的，
  // 宿主一根都没接，用户点了半天以为界面坏了（2026-09-11 实测）。
  const planSlotHandlers = {
    onPlanToggle: data.plan.toggleRow,
    onCollapsePlan: data.plan.toggleCollapsed,
    planCollapsed: data.plan.collapsed,
  }
  /**
   * 计划卡的「确认」。
   *
   * 卡标题上印着的承诺是「不勾就是不做」，但 lane 的审批协议只有准 / 不准两个答案，
   * 没有「按这份清单改一改再准」。所以取消过勾选之后的确认 = 一次带话的 deny：
   * 那句话一字不改成为模型看到的 tool result（见 `laneClient.deny` 注释），
   * 模型据此重开一张只含留下那几条的计划。一条都不留 = 整张不要，那就是不带话的 deny。
   *
   * 不做成「照样全批」——那才是真正的欺骗：用户明明取消了三镜，钱照花。
   */
  const confirmLaneSlot = (): void => {
    const decision = planConfirmDecision(data.plan.unchecked, data.plan.kept)
    if (decision.action === 'approve') { actions.approve(); return }
    actions.reject(decision.keptRows.length
      ? t('agentPanelV4.planKeepOnly', { kept: decision.keptRows.map((row) => `\n· ${row}`).join('') })
      : undefined)
  }
  // 面板与收起坞共用同一份写口。两处各抄一遍的代价已经付过：收起坞那份长期少了 onAlternate。
  const slotHandlers: V4InterventionHandlers = autoMode.slot
    ? { ...autoModeSlotHandlers, ...planSlotHandlers }
    : spend.slot
      ? { ...spendSlotHandlers, ...planSlotHandlers }
      : {
        onConfirm: confirmLaneSlot,
        onReject: actions.reject,
        onRejectFollowUp: (note) => { void actions.send(note) },
        onEscalate: actions.stopAsking,
        onAnswer: actions.answerQuestion,
        onAlternate: () => openApimartConnect(),
        ...planSlotHandlers,
      }
  const autoModeBanner = autoMode.bannerVisible ? (
    <V4AutoModeBanner
      label={t('agentPanelV4.permission.direct')}
      note={t('agentPanelV4.autoModeBannerNote')}
      revertLabel={t('agentPanelV4.autoModeBannerRevert')}
      dismissLabel={t('agentPanelV4.autoModeBannerDismiss')}
      onRevert={() => actions.setPermission('request')}
      onDismiss={autoMode.dismissBanner}
    />
  ) : null
  // 命令沙箱没起来时的那一行交代。它和「全自动」提醒共用 composer 上沿那一格：
  // 两条同时在的时候先印沙箱那条——它解释的是**另一条为什么不作数**（开着全自动仍逐条问），
  // 顺序反过来读起来就是自相矛盾。
  const sandboxInactive = data.snapshot.active.sandboxInactive
  const compacting = data.snapshot.active.compacting === true
  const composerBanner = compacting || sandboxInactive || autoModeBanner ? (
    <>
      {compacting ? <V4TidyingNotice text={t('agentPanelV4.tidying')} /> : null}
      {sandboxInactive ? <V4SandboxNotice text={v4SandboxNoticeText(sandboxInactive, t)} /> : null}
      {autoModeBanner}
    </>
  ) : null
  const shotVerifyFeedback = useShotVerifyFeedback(surface, actions.send)
  // 面板据它判断「进了另一条对话」→ 落到那条的最新一条（换项目 / 换面 / 切线程都算）。
  const conversationKey = JSON.stringify([data.snapshot.workspaceId ?? null, surface, data.activeThreadId ?? null])
  const historyConversation = laneConversationOf(data.snapshot)
  const historyIdentity = data.snapshot.workspaceId && historyConversation
    ? JSON.stringify([data.snapshot.workspaceId, historyConversation.laneName, historyConversation.sessionId, surface]) : undefined
  const cancelReferencePick = React.useRef<(() => void) | undefined>(undefined)
  const [pendingReferencePick, setPendingReferencePick] = React.useState<{ projectId:string | null; threadId:string | null } | null>(null)
  const [referenceError, setReferenceError] = React.useState('')
  const [popover, setPopover] = React.useState<ComposerPopover | null>(null)
  // 3D-BOX：导演台里选中了计划镜头 → 输入框上「正在改：镜头 N」（画布面才有导演台）
  const shotFocusTag = useShotFocusTag()
  // 3D-BOX：补丁覆盖了用户手调的那一笔，工具行下面确定性地说一句（不靠模型复述）
  const flow = useDirectorPatchNotices(data.flow, data.snapshot.active.parts)
  const focusTag = surface === 'generation' && shotFocusTag ? <AgentPanelV4FocusTag {...shotFocusTag} /> : undefined
  // 系统提示词编辑器（2026-09-14 从设置 → AI 策略搬来）：权限弹层底部那一行打开，Mantine 弹窗承载。
  const [systemPromptOpen, setSystemPromptOpen] = React.useState(false)
  const [threadsOpen, setThreadsOpen] = React.useState(false)
  const promptLibrary = usePromptLibrary(popover === 'skill')
  const userPromptLibrary = useUserPrompts(popover === 'skill')
  const slashMenu = useAgentSlashMenu({
    popover,
    setPopover,
    skills: data.skills,
    promptItems: promptLibrary.items,
    userPromptItems: userPromptLibrary.items,
    activeSkillKey: activeSkill?.key ?? null,
    selectedPromptId: actions.selectedLibraryPrompt?.id ?? null,
    getDraft: () => useWorkbenchStore.getState().projectAgentDraft,
    clearSlashDraft: () => setDraft(''),
    focusComposer: requestResidentComposerFocus,
    onSelectSkill: (key) => {
      // 技能与提示词互斥：一次对话只装一套说法。
      actions.setSelectedLibraryPrompt(null)
      setActiveSkill(activeSkill?.key === key ? null : { key })
    },
    onSelectPrompt: (prompt) => actions.setSelectedLibraryPrompt(prompt),
  })
  // 2026-09-10 走查反馈：弹层只有 Escape 和原按钮 toggle 两条关闭路径，点面板其他地方
  // 不关。补 outside-close：pointerdown 落在弹层本体 / 触发钮 / NomiSelect 传送门之外
  // 即收起。触发钮要豁免——否则「pointerdown 先关 + click 再 toggle」会把它重新打开。
  React.useEffect(() => {
    if (!popover) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null
      if (!target) return
      if (target.closest('[data-v4-popover-anchor]')) return
      if (target.closest('[data-v4-control="model"], [data-v4-control="skill"], [data-v4-control="permission"]')) return
      if (slashMenu.openedBySlash && target.closest('[data-v4-control="input"]')) return
      // 下拉整块（含推理行那句共用提示，它在 listbox 外面）都算弹层内。
      if (target.closest('[data-nomi-select-dropdown], [role="listbox"], [data-radix-popper-content-wrapper]')) return
      slashMenu.dismissPopover()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [popover, slashMenu])
  const attachmentApi = useComposerAttachments({ attachments, setAttachments, settleAttachment: settleProjectAgentAttachment, onError: setReferenceError })
  const conversationId = `${openProjectId}:${data.activeThreadId}`
  const mentions = useAgentReferenceMentions({ projectId: openProjectId, conversationKey: conversationId, attachments, api:attachmentApi, draft, setDraft, onError:setReferenceError })
  // 草稿一个项目一份，换对话照旧跟着；身份带上对话，换了对话撤销从头记，退不出别的对话已经发出去的话。
  // 输入框的 owner：store 里此刻的草稿（不是渲染时的 draft），编辑经 mentions.onChange 写回（它顺带删掉被删 @ 的附件），并同步「/」弹层状态。
  const mentionsOnChange = mentions.onChange
  const handleSlashDraftWrite = slashMenu.handleDraftWrite
  const draftOwner = React.useMemo<NomiEditorOwner<string>>(() => ({
    id: conversationId,
    subscribe: useWorkbenchStore.subscribe,
    getSnapshot: () => useWorkbenchStore.getState().projectAgentDraft,
    write: (next, previous) => {
      mentionsOnChange(next, previous())
      handleSlashDraftWrite(next)
    },
  }), [conversationId, handleSlashDraftWrite, mentionsOnChange])
  const addInlineReference = mentions.addReference
  const pickReferenceOnCanvas = () => {
    setPopover(null)
    setPendingReferencePick({ projectId:openProjectId, threadId:data.activeThreadId })
    // 挑图要看得见对话（收着时挑图模式会被收起取消）：机器把生成页的 Nomi 临时摆出来，不改人存的收没收起。
    machineHold('generation', 'open')
    useWorkbenchStore.getState().setWorkspaceMode('generation')
  }
  React.useEffect(() => {
    setReferenceError('')
    return () => { cancelReferencePick.current?.(); cancelReferencePick.current = undefined }
  }, [openProjectId, data.activeThreadId, surface, collapsed])
  React.useEffect(() => {
    if (!pendingReferencePick) return
    if (pendingReferencePick.projectId !== openProjectId || pendingReferencePick.threadId !== data.activeThreadId) {
      setPendingReferencePick(null)
      return
    }
    if (surface !== 'generation') return
    setPendingReferencePick(null)
    const candidate = (nodeId: string) => {
      const node = useGenerationCanvasStore.getState().nodes.find(item => item.id === nodeId)
      return node && canvasNodeToAssetRefs(node).slice(0, 1).find(asset => asset.kind !== 'model3d' && listNodeMediaResults(node).some(result=>result.url===asset.renderUrl))
    }
    cancelReferencePick.current = enterCanvasPickMode({ resident: true, eligible: nodeId => Boolean(candidate(nodeId)), onPick: nodeId => {
      const asset = candidate(nodeId)
      if (asset) addInlineReference(asset)
    } })
  }, [pendingReferencePick, surface, openProjectId, data.activeThreadId, addInlineReference])
  const timelineEditHighlight = useTimelineAgentEditHighlight(surface, t('agentResident.timelineEditHighlight'))

  // 常驻 Agent 是分镜启动器的**唯一** owner。桥只在创作面活着，切面时立刻摘掉，
  // 免得一个隐藏的创作坞在之后接到点击。
  React.useEffect(() => {
    if (surface !== 'creation') return
    // 这是用户亲手点「拆分镜」：挂分镜规划技能，结果方案照常替他打开（Agent 自己决定建的方案才不打开）。
    const launch = (displayPrompt?: string): void => {
      const { text, options } = storyboardLaunchMessage(t('agentResident.storyboardRequest'), displayPrompt)
      void actions.send(text, options)
    }
    setStoryboardPlannerLauncher(launch)
    return () => setStoryboardPlannerLauncher(null)
  }, [actions, setStoryboardPlannerLauncher, surface, t])

  // 收起后那颗状态点读的是同一份判据（`residentActivity` 只是它的投影口，
  // 图标条不在这棵子树里，够不着回合状态）。
  const publishActivity = useResidentActivityStore((state) => state.setResidentActivity)
  const activityTone = data.running
    ? 'bg-nomi-accent'
    : data.primaryPending ? 'bg-nomi-warning' : 'bg-nomi-ink-30'
  const activityLabel = data.running
    ? labels.queue.running
    : data.primaryPending ? t('agentPanelV4.waitingApproval') : t('agentPanelV4.ready')
  React.useEffect(() => {
    publishActivity(activityTone, activityLabel)
  }, [activityLabel, activityTone, publishActivity])

  /**
   * 收起后 logo 上叠的那一格（2026-09-06 用户改）。
   *
   * 三个事实都从**已有的宿主投影**取，不新开一条真相：等待条数就是介入槽读的那批待决，
   * 失败看「最后一件事是不是坏的」——面板级错误带，或者流末尾那条 error。翻历史找旧失败
   * 会让一个早就被绕过去的错误永远在 logo 上挂着，那是假报警。
   */
  // 付费卡也算一条在等你的（Q5：顶栏入口的待确认计数读同一份 spend，不另开一条真相）。
  const dockPendingCount = (data.primaryPending?.pendingCount ?? 0) + (spend.pending ? 1 : 0)
  const dockFailed = Boolean(actions.error) || lastFlowFailed(data.flow)
  // 合并状态和脸的状态（脸不算待确认，NomiEntryTopbar 板 B5）由同一个 hook 一次求出，宿主只读这一处。
  const { status: dockStatus, faceStatus: dockFaceStatus } = useV4DockStatus({
    running: data.running,
    pendingCount: dockPendingCount,
    failed: dockFailed,
  })

  /**
   * 收起期间攒下的**未读条数**（定稿 §11.2：数字徽标 = 未读条数）。
   *
   * 「未读」只能从**收起那一刻**起算，所以要记一个锚：收起时流里已经有多少条。
   * 锚在渲染中调整（React 官方那条「渲染期调整 state」的写法）而不是放进 effect——
   * effect 晚一帧，那一帧里锚还是 0，未读会先闪一个「整段对话都是新的」的大数字。
   *
   * 只数**新回复**和**工具跑完**两种：用户自己在下沿 composer 里敲的那句不算未读（他刚写的），
   * 思考条、任务卡这些是同一件事的过程，数进去只会把「有几件事等你」变成「界面动了几次」。
   * 待决另算一份加上去——它不在流里，而它恰恰是最该被数出来的那种未读。
   */
  const [unreadAnchor, setUnreadAnchor] = React.useState({ collapsed, at: data.flow.length })
  if (unreadAnchor.collapsed !== collapsed) setUnreadAnchor({ collapsed, at: data.flow.length })
  const dockUnreadCount = collapsed
    ? data.flow.slice(unreadAnchor.at).filter((item) => item.kind === 'assistant' || item.kind === 'tool').length + dockPendingCount
    : 0

  /**
   * 把这几样投到顶栏最右的 Nomi 入口去（NomiEntryTopbar 板：入口住在外壳顶栏，不在这棵子树里）。
   * 入口一直在，面板开着也报（按下底色的脸照样显示状态、待确认照样出角标）；卸载时报 `null`，
   * 否则关掉项目后入口还挂着上一个项目的未读。
   */
  const publishDockBadge = useResidentActivityStore((state) => state.setResidentDockBadge)
  const e2eProjectionEnabled = typeof window !== 'undefined' && (() => {
    try { return window.localStorage?.getItem('__nomiE2E') === '1' } catch { return false }
  })()
  const projectedStatus = useResidentActivityStore((state) => (e2eProjectionEnabled ? state.dockStatus : null))
  const projectedFace = useResidentActivityStore((state) => (e2eProjectionEnabled ? state.dockFaceStatus : null))
  const projectedPending = useResidentActivityStore((state) => (e2eProjectionEnabled ? state.dockPendingCount : 0))
  const useProjectedOverride = e2eProjectionEnabled
    && dockStatus === 'idle'
    && dockFaceStatus === 'idle'
    && dockPendingCount === 0
    && projectedStatus !== null
  React.useEffect(() => {
    publishDockBadge(dockStatus, dockFaceStatus, dockPendingCount, dockUnreadCount)
  }, [dockFaceStatus, dockPendingCount, dockStatus, dockUnreadCount, publishDockBadge])
  React.useEffect(() => () => useResidentActivityStore.getState().setResidentDockBadge(null, null, 0, 0), [])

  /**
   * 错误条 / 失败任务卡上那个动作钮。
   *
   * 旧面板走的是一个自定义事件（`nomi-agent-write-retry`）：异常卡派发、常驻壳监听、
   * 监听里把重试那句话填进 composer。异常卡随 v4 接线删掉之后，那个事件就只剩监听方——
   * 一个永远打不开的入口。这里把同一件事改成**直接调用**：动作就长在渲染它的那一行旁边，
   * 没有中间人，也就不会有「监听还在、派发没了」这种半截接线。
   * 有 `turnId` 时直接按原输入重放（与回复气泡上的重试同一个原语；文本回合重放不会绕过
   * `spendConfirmGrant`）。没有 `turnId` 时退回把上一句填进 composer 并聚焦，交给用户发送。
   */
  const recoverFromFailure = React.useCallback((index: number) => {
    const target = flow[index]
    actions.clearError()
    if (target?.kind === 'error' && target.turnId) {
      void actions.send(t('agentPanelV4.retry'), { retryFromEntryId: target.turnId })
      return
    }
    const previousUser = flow.slice(0, index).reverse().find(row => row.kind === 'user')
    setDraft(previousUser?.kind === 'user' ? previousUser.text : t('agentResident.editPlanPrompt'))
    requestResidentComposerFocus()
  }, [actions, flow, setDraft, t])

  // 随包片子那段对话里点了「说一个」：下一句说的就是新画面，不再先指他改字。
  const inFirstFilm = FIRST_FILM_LANE_NAMES.has(data.snapshot.active.lane)
  const [askingShot, setAskingShot] = React.useState(false)
  const projectUuid = project?.binding.immutableProjectUuid
  const heldCount = held.length
  const submit = React.useCallback((choice: 'primary' | 'secondary' = 'primary') => {
    const text = draft.trim()
    if (!text) return
    if (hasTextModel === false && projectUuid && conversation) {
      holdProjectAgentDraft(projectUuid, conversation, inFirstFilm && askingShot ? 'new-shot' : 'words')
      if (inFirstFilm && !askingShot) showEditableWords()
      setAskingShot(false)
      return
    }
    void actions.send((heldCount && projectUuid && conversation && takeHeldSentences(projectUuid, conversation)) || text, { choice })
  }, [actions, draft, hasTextModel, projectUuid, conversation, inFirstFilm, askingShot, heldCount])
  // 「连上了我就接着拍」：留着的话在连上模型的那一刻替他发出去。他正写着别的就不抢，等他这句一起走。
  const composerBusy = admitting || data.running || Boolean(draft.trim())
  React.useEffect(() => {
    if (hasTextModel !== true || !heldCount || composerBusy || !projectUuid || !conversation) return
    const text = takeHeldSentences(projectUuid, conversation)
    if (text) void actions.send(text)
  }, [actions, composerBusy, conversation, hasTextModel, heldCount, projectUuid])

  const askForNewShot = <AskForNewShot
    held={held}
    onAsk={() => { setAskingShot(true); requestResidentComposerFocus() }}
    onWantShot={() => { const last = held.at(-1); if (last) askNewShotForHeldSentence(last.id) }}
  />
  // 留着的话一直照气泡摆着；底下回他的那一段只在没连模型时有（随包片子那段对话里，他还没说话时先递一句）。
  const answer = hasTextModel === false && (heldCount || !inFirstFilm)
    ? <NoTextModelRecoveryCard {...(inFirstFilm ? { pointer: askForNewShot } : {})} />
    : inFirstFilm && !heldCount ? askForNewShot : null
  const ownTail = heldCount || answer ? <>
    {held.map(sentence => <V4UserBubble key={sentence.id} text={sentence.displayText || sentence.text}
      chips={sentence.attachments.map(item => ({ id: item.id, kind: 'file', label: item.fileName }))} />)}
    {answer}
  </> : null

  /**
   * 输入框的焦点只在这里落（residentComposerFocus）：外壳的 Mod+J / 顶栏入口 / 形态切换、下面的起手句都只发请求。
   * 已经在框里就不动光标；否则放到句末。返回的是焦点真的进了编辑器没有——收起时面板还在看不见的容器里，
   * 这一帧落空，请求留到下一帧。
   */
  const focusComposer = React.useCallback(() => focusEditorAtEnd(mentions.editorRef.current), [mentions.editorRef])
  useResidentComposerFocusRequest(focusComposer)

  /**
   * 空态起手 chip：把那句话填进 composer 并把光标交给用户——**不发送**。
   *
   * 发送要花钱、要动项目，第一句话该由他自己按下去；chip 只负责替他省掉「不知道该说什么」。
   * 聚焦是请求而不是在回调里直接 `focus()`：那一刻 `value` 还是旧的，光标会落在字符串开头，
   * 用户接着打字就插在句首。请求在这次提交之后才取，新句子已经在框里，插入点放到末尾。
   */
  const startFromStarter = React.useCallback((prompt: string) => {
    setDraft(prompt)
    requestResidentComposerFocus()
  }, [setDraft])

  /**
   * 模型弹层 = **每类一行**，不是「每个型号一行」（2026-09-06 定稿 ⑤ + 打包版实测）。
   *
   * 生产版此前把整个文本模型目录摊成 17 行、每行标签都写「对话」、一个下拉都没有，
   * 也没有图片/视频那两行——等于把「选型」这件事整个推回给用户，还顺手把
   * `key={row.slot}` 全撞在一起。
   *
   * 各行接**已有的** owner，不新开偏好：
   *   对话 → `assistantModelPref`（`data.selectModel`）
   *   推理 → 这条对话的档位（`actions.setThinkingLevel`，lane 投影 `thinking` 只读；模型没得选就没有这一行）
   *   图片 → `generationModelDefaults.text_to_image`
   *   视频 → `generationModelDefaults.text_to_video`
   * 「音频默认」定稿里有、仓库里没有：`GENERATION_DEFAULT_TASK_KINDS` 只有图/视频四个 taskKind，
   * 也没有任何 audio 生成节点或解析器。画一个存不下去的下拉，比少画一行更糟——
   * 这一格待用户拍板（PR 正文里单独标出）。
   */
  const setThinkingLevel = actions.setThinkingLevel
  const modelRows = React.useMemo(() => buildV4ModelRows(data, t, setThinkingLevel), [data, t, setThinkingLevel])
  const activeModelIcon = React.useMemo(
    () => selectedChatModelIcon(data.selectedModel, data.modelLabel),
    [data.selectedModel, data.modelLabel],
  )
  const panelErrorBanner = referenceError || panelFailure ? (
    <div className="flex flex-col gap-1.5">
      {referenceError ? (
        <div role="alert" className="rounded-nomi-sm border border-nomi-danger-edge bg-nomi-danger-soft px-3 py-1.5 text-caption text-nomi-danger-ink">
          {referenceError}
        </div>
      ) : null}
      {panelFailure ? (
        <div role="alert" data-agent-error="true">
          <V4ErrorBar
            reason={panelFailure.localizedReason}
            localizedReason={panelFailure.localizedReason}
            raw={panelFailure.raw}
            identity={panelFailure.identity}
            action={connectionFailure ? t('agentPanelV4.reconnect') : t('agentPanelV4.retry')}
            onAction={connectionFailure ? () => { void actions.reconnect() } : () => {
              actions.clearError()
              if (draft.trim()) submit()
              else requestResidentComposerFocus()
            }}
            onDismiss={!connectionFailure ? actions.clearError : undefined}
            onFeedback={(problem, summary) => openAgentPanelFeedback(summary, problem, data.snapshot.active.lane)}
          />
        </div>
      ) : null}
    </div>
  ) : undefined

  const composerPopover = popover === 'model'
    ? (
      <V4ModelPopover
        rows={modelRows}
        onOpenLibrary={() => { openApimartConnect(); setPopover(null) }}
        onOpenAssisted={() => { openModelSettingsHome(); setPopover(null) }}
      />
    )
    : popover === 'skill'
      ? (
        <V4SkillPopover
          rows={slashMenu.commandRows}
          categories={slashMenu.categories}
          query={slashMenu.commandQuery}
          loading={promptLibrary.loading || userPromptLibrary.loading}
          autoFocus={!slashMenu.openedBySlash}
          pickerRef={slashMenu.pickerRef}
          onQueryChange={slashMenu.setCommandQuery}
          onSelect={slashMenu.selectRow}
          onClose={slashMenu.dismissPopover}
          onManage={() => { window.dispatchEvent(new Event('nomi-focus-skill-library')); slashMenu.dismissPopover() }}
        />
      )
      : popover === 'permission'
        ? <V4PermissionPopover permission={actions.permission} onSelect={(tier) => { autoMode.request(tier); setPopover(null) }} onEditSystemPrompt={() => { setPopover(null); setSystemPromptOpen(true) }} />
        : undefined

  const card = useEditingCard(surface, data.running)
  // 选中的就是上面摆着属性的那一段，输入框上不再写一遍它的名字；选了好几段才写。
  const liveChips = useResidentComposerContext(surface, data.skills, data.skillLabel, attachmentApi.removeAttachment)
    .filter((chip) => !card?.side || chip.kind !== 'clip')
  const attachmentInput = <input ref={attachmentApi.inputRef} type="file" multiple accept={COMPOSER_ATTACHMENT_ACCEPT}
    className="hidden" tabIndex={-1} aria-hidden="true" onChange={attachmentApi.onInputChange} />
  // 收起 = 外壳把面板收起、入口在顶栏最右（NomiEntryTopbar 板 2026-11-22：收起 / 浮窗 / 停靠三形态，src/ui/app-shell/shell/ShellAgentHost.tsx）。
  // 收起时**不换一棵树**：同一个面板原样挂着，只是外壳把它的 DOM 挪进看不见的容器——待确认卡的勾选与折叠、
  // 滚动、历史分页、线程菜单、草稿都不丢（#1136 评审阻断 1）。时间轴回执、计划预览、附件选择器照常跑。
  return (
    <div
      ref={size.measure}
      id="project-agent-resident"
      className="relative isolate flex h-full min-h-0 w-full min-w-0 flex-col text-nomi-ink"
      aria-label={t('agentResident.aria')}
      data-agent-resident="true"
      data-agent-panel={collapsed ? undefined : 'true'}
      data-agent-collapsed={collapsed ? 'true' : undefined}
      data-agent-surface={surface}
      data-agent-approval-mode={actions.permission}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape' && !isPromptCompositionKey(event.nativeEvent)) {
          const target = event.target as HTMLElement | null
          if (target instanceof HTMLInputElement && target.closest('[data-v4-model-search="true"]') && target.value.length > 0) {
            return
          }
          slashMenu.dismissPopover()
          setThreadsOpen(false)
        }
      }}
    >
      <TimelineAgentReceiptEffect />
      {timelineEditHighlight}
      {attachmentInput}
      <AgentPanelV4Panel
        conversationKey={conversationKey}
        width={size.width}
        height={size.height}
        legacy={data.snapshot.active.legacy}
        flow={flow}
        historyIdentity={historyIdentity}
        historyCursor={data.snapshot.active.history?.before}
        onLoadOlder={historyIdentity && data.loadOlder ? async () => {
          await data.loadOlder!()
          return laneClient.projection().history?.before
        } : undefined}
        flowTail={flow.length > 0 ? <>{shotVerifyFeedback}{ownTail}</> : shotVerifyFeedback}
        {...(ownTail ? { emptyOverride: ownTail } : {})}
        surface={surface}
        card={card}
        onStarter={startFromStarter}
        slot={activeSlot}
        {...(!autoMode.slot && spend.slot && spendBody ? { slotBody: spendBody } : {})}
        {...(panelErrorBanner ? { errorBanner: panelErrorBanner } : {})}
        {...(composerBanner ? { composerBanner } : {})}
        queue={queue}
        queueHint={t(recovered.length ? 'agentPanelV4.recoveredDraftHint' : 'agentPanelV4.queueHint')}
        context={data.context}
        tidy={{ busy: compacting, disabled: data.running, onTidy: actions.tidy }}
        persona={useProjectedOverride
          ? { status: projectedStatus, face: projectedFace ?? 'idle', pendingCount: projectedPending }
          : { status: dockStatus, face: dockFaceStatus, pendingCount: dockPendingCount }}
        onHistory={() => setThreadsOpen((value) => !value)}
        onCollapse={() => setCollapsed(true)}
        flowHandlers={{
          // 把写剪贴板的**结果**交回去：组件那颗 ✓ 只在真的写进去之后才打。
          // `navigator.clipboard` 缺席（非安全上下文）或写入被拒时这里 reject，界面上就不打勾。
          onCopy: (text) => navigator.clipboard
            ? navigator.clipboard.writeText(text)
            : Promise.reject(new Error('clipboard_unavailable')),
          // Replay addresses the original pi input; the composer keeps the user's next draft.
          onRetry: (index) => {
            const target = data.flow[index]
            if (target?.kind !== 'assistant' || !target.retryInputEntryId) return
            void actions.send(t('agentPanelV4.retry'), { retryFromEntryId: target.retryInputEntryId })
          },
          onContinue: (index) => {
            const item = data.flow[index]
            if (item?.kind !== 'assistant' || !item.continuationEntryId) return
            void actions.send(t('agentPanelV4.continue'), { continueFromEntryId: item.continuationEntryId })
          },
          onUndoTool: actions.undoTool,
          onShowTool: actions.showTool,
          onErrorAction: recoverFromFailure,
          // 失败面之一（四处共用同一张卡）。那句人话**已经是** Agent 域自己 owner 的产物：
          // `laneFailureText()` 按码取的本地化文案，走投影落到了 `item.reason`。
          // 反馈这一侧不再翻一次码，也不做第六张码表（src/ui/community/feedbackSummary.ts）。
          // 项目身份在**点下去那一刻**由唯一签发口给出（withProjectAction），不是去读「当前项目」——
          // 主进程侧那种读法 2026-09-17 起已清零。没有打开项目时就不带（清单里写明轨迹缺席的 why）。
          onFeedback: (_index, reason, problem, turnId) => openAgentPanelFeedback(reason, problem, data.snapshot.active.lane, turnId),
        }}
        slotHandlers={slotHandlers}
        queueHandlers={queueHandlers}
        composer={{
          admitting,
          mode: data.running ? 'running' : liveChips.length ? 'reference' : 'idle',
          permission: actions.permission,
          chips: liveChips.filter(chip => !mentions.hiddenAttachmentIds.has(chip.id)),
          focusTag,
          draft: draftOwner,
          onEditorReady: mentions.onReady,
          mentionReferences: mentions.references,
          mentionSearch: mentions.mentionSearch,
          onMentionSelect: mentions.onMentionSelect,
          onSubmit: submit,
          ...(inFirstFilm && askingShot ? { placeholder: t('firstFilm.newShot.placeholder') } : {}),
          onStop: actions.stop,
          onAddFile: () => attachmentApi.inputRef.current?.click(),
          onAddReference: pickReferenceOnCanvas,
          modelLabel: hasTextModel === false && !data.selectedModel
            ? t('onboardingProviders.entries.modelChipEmpty')
            : data.modelLabel,
          modelIcon: hasTextModel === false && !data.selectedModel ? undefined : activeModelIcon,
          thinking: data.thinking,
          skillSelected: Boolean(activeSkill || actions.selectedLibraryPrompt),
          // 上面那张卡是在**问**用户（不是在求批准）时，composer 降一档（2026-09-21 拍板）。
          // 降的是注意力不是能力：淡下去、占位改口，仍然能用——用户本来就可以不理那个问题、
          // 先说别的。判据只有一个（槽的 kind），和卡自己画不画那一行自由输入同源。
          awaitingAnswer: activeSlot?.kind === 'question',
          openPopover: popover,
          onTogglePopover: slashMenu.togglePopover,
          onPopoverKeyDown: slashMenu.handleComposerKeyDown,
          ...(composerPopover ? { popover: composerPopover } : {}),
        }}
      />
      <DesignModal
        opened={systemPromptOpen}
        onClose={() => setSystemPromptOpen(false)}
        title={t('settings.ai.systemPrompt.title')}
        centered
        size={640}
        closeOnClickOutside
        returnFocus
      >
        {systemPromptOpen ? <SystemPromptSection /> : null}
      </DesignModal>
      {threadsOpen ? (
        <ResidentThreadMenu
          lanes={data.snapshot.lanes}
          activeLane={data.snapshot.active.lane}
          onNewThread={actions.newThread}
          onActivateThread={actions.activateThread}
          onRemoveThread={actions.removeThread}
          onClose={() => setThreadsOpen(false)}
        />
      ) : null}
    </div>
  )
}
