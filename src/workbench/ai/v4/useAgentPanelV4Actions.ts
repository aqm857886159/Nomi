import { captureResidentSendContext } from '../resident/ResidentComposerContext'
import { createResidentCanvasDraft, type ResidentCanvasDraft } from '../resident/residentContextSnapshot'
import { mentionUrlsInOrder } from '../../assets/promptMentions'
import { storyboardShotIdsForTarget, isStoryboardReference } from '../resident/residentReferences'
// Composer intent and input remain local; the lane owns execution, model catalog resolution, and approvals.
import { requestResidentComposerFocus } from '../residentComposerFocus'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { LaneThinkingLevel } from '../../../../electron/shared/agentLane/laneContracts'
import { LANE_COMPOSER_CONTEXT_LIMITS, truncateUtf8ToBytes, type LaneComposerContext } from '../../../../electron/shared/agentLane/laneDesktopContracts'
import { projectDomainProblem, type NomiProblemIdentity } from '../../../../electron/shared/observability/errorTaxonomy'
import type { PreconditionSet } from '../../../../electron/shared/capabilityTargeting'
import { laneClient, type LaneCommandResult } from '../lane/laneClient'
import { deleteLaneWithUndo } from '../lane/pendingLaneDeletes'
import { permissionPending, writePermission } from '../lane/pendingLanePermissions'
import { openFeedbackFor } from '../../../ui/community/FeedbackButton'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../../workbenchStore'
import { projectAgentAttachmentClaims } from '../projectAgentAttachments'
import { restoreProjectAgentInputs } from '../projectAgentDraftRecovery'
import { FIRST_FILM_LANE_NAMES } from '../../../../electron/shared/firstFilm'
import { composeResidentSystemPrompt } from '../resident/residentPromptSelection'
import type { ResidentSurface } from '../resident/residentShellDisplay'
import { LaneCommandFailure, projectLaneCommandFailure, type ProjectedLaneFailure } from '../lane/laneCommandFailure'
import { buildStaticAgentSystemPrompt } from '../../generationCanvas/agent/canvasSystemPrompt'
import { getCreationAiMode } from '../../creation/creationAiModes'
import { runProposalUndo, getCommittedProposal } from '../../generationCanvas/agent/proposalUndo'
import { laneReceiptProposalIds, undoableLaneToolCallId } from '../lane/laneReceiptUndo'
import { timelineAgentEditOf } from '../../timeline/agent/timelineAgentEdits'
import { showTimelineReceiptChange, undoTimelineReceipt } from '../resident/timelineReceipt'
import type { StarterVideoResolution } from '../../generationCanvas/model/generationModelDefaults'
import type { PermissionTier } from './agentPanelV4Types'
import { answerToolResult, type V4QuestionReply } from './agentPanelV4Question'
import { approvalPolicyForTier } from './agentPanelV4Logic'
import { attachmentNames } from './agentPanelV4Intervention'
import type { V4TidyControls } from './AgentPanelV4Context'
import type { AgentPanelV4Data } from './useAgentPanelV4Data'
import { getAssistantModelPref } from '../assistantModelPref'
import type { LibraryPrompt } from '../../api/promptLibraryApi'
import type { StoryboardRequestTarget } from '../../../../electron/shared/agentCapabilities/generationInvocationContext'
import { laneConversationOf, laneSwitchStillCurrent } from '../../../../electron/shared/agentLane/laneConversation'
import { confirmDialog } from '../../../design/confirmDialogStore'

export type AgentPanelV4ActionFailure = ProjectedLaneFailure

type FailureTranslate = (key: string, options?: Record<string, unknown>) => string

export function projectActionFailure(caught: unknown, t: FailureTranslate, attachments: Parameters<typeof attachmentNames>[1] = []): AgentPanelV4ActionFailure {
  return projectLaneCommandFailure(caught, t, caught instanceof LaneCommandFailure ? attachmentNames(caught.assetIds, attachments, t) : undefined)
}

/** 面板顶部错误条与对话流水错误行共用同一个反馈入口：项目身份在点击当下由唯一签发口 withProjectAction 给出。 */
export function openAgentPanelFeedback(
  reason: string,
  problem: NomiProblemIdentity,
  laneName: string,
  turnId?: string,
): void {
  const request = {
    intent: 'problem' as const,
    surface: 'agent' as const,
    stage: 'generation' as const,
    summary: reason,
    errorKind: problem.code,
    problem,
    turnId,
    laneName,
  }
  withProjectAction(
    (project) => openFeedbackFor({ ...request, projectId: project.binding.projectId }),
    () => openFeedbackFor(request),
  )
}

export type AgentPanelV4Actions = Readonly<{
  canvasDraft: ResidentCanvasDraft
  reconnect: () => Promise<boolean>
  error: string
  failure: AgentPanelV4ActionFailure | null
  clearError: () => void
  /** True means the lane accepted the input, not that the model or generation succeeded. */
  send: (text: string, options?: { skillKey?: string; displayText?: string; continueFromEntryId?: string; retryFromEntryId?: string; choice?: 'primary' | 'secondary'; openStoryboardResult?: true }) => Promise<boolean>
  stop: () => void
  /** 用量弹窗里能点的：现在就整理（可以带一句要记住的话），和装到多少自动整理（整台机器一份，不跟项目走）。 */
  tidy: Pick<V4TidyControls, 'failed' | 'onTidy' | 'onTidyAt'>
  /** 他点的那次整理还没回话。 */
  tidying: boolean
  /** 刚才没整理成：写在输入框上面的那一句。再整理、再发话、换对话就没了。 */
  tidyFailure?: string
  /** 存他改过的要点；没存成返回 false，他写的还在框里。 */
  editNotes: (entryId: string, text: string) => Promise<boolean>
  approve: () => void
  reject: (reason?: string) => void
  /** Allow this capability for this lane session; never widens project policy. */
  stopAsking: () => void
  /**
   * 回答上面那张反问卡。
   *
   * 它以前叫 `answerOption`，做的事是 `setDraft(option)`——**把标签填进下方输入框**。
   * 那不是提交：卡上没有第二颗按钮能完成这件事，用户点完 chip 只看见自己的话被打了出来，
   * 而那张卡还在等。定稿⑤ 写的是「选项本身就是回答」，所以这一层现在真的把答案发回去。
   *
   * 载体：`laneClient.deny(toolCallId, text)`。lane 的审批协议只有准 / 不准两个答复，
   * 带话的那一支会把那句话**一字不改**变成模型看到的 tool result（计划卡的「只留这几条」
   * 走的也是它）。主进程 lane 接上真正的提问工具之后，只需要换掉这里这一行。
   */
  answerQuestion: (reply: V4QuestionReply, questions: readonly string[]) => void
  queueAction: (rowIndex: number, action: string) => void
  queueInterrupt: (rowIndex: number) => void
  newThread: (onCreated?: () => void) => void
  activateThread: (threadId: string) => void
  removeThread: (threadId: string) => void
  undoTool: (toolCallId: string) => void
  /** 去剪辑面看这一次时间轴改动。 */
  showTool: (toolCallId: string) => void
  selectedLibraryPrompt: LibraryPrompt | null
  setSelectedLibraryPrompt: (prompt: LibraryPrompt | null) => void
  permission: PermissionTier
  setPermission: (tier: PermissionTier, expectedResolution?: StarterVideoResolution | null) => void
  setThinkingLevel: (level: LaneThinkingLevel) => void
}>

const encoder = new TextEncoder()
const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength

/** Never truncate an ID, a precondition or an asset claim to fit optional descriptive context. */
function boundComposerContext(context: LaneComposerContext): LaneComposerContext {
  const limits = LANE_COMPOSER_CONTEXT_LIMITS
  const boundText = (text?: string) => text === undefined ? undefined : truncateUtf8ToBytes(text, limits.maxTextBytes)
  const restored = context.restoredIntent
  // Only the original template overrides the current admission in withRestoredTemplate.
  // Historical snapshots and storyboard plans are already superseded by the live selection.
  if (restored) context.restoredIntent = { target: restored.target, systemPrompt: boundText(restored.systemPrompt) }
  context.systemPrompt = restored?.systemPrompt === undefined ? boundText(context.systemPrompt) : undefined
  context.displayText = boundText(context.displayText)
  if (context.contextSnapshot) context.contextSnapshot = {
    ...context.contextSnapshot, handles: context.contextSnapshot.handles.slice(0, limits.maxContextHandles),
  }
  if (context.target?.kind === 'canvas') {
    const subjects = new Set(context.contextSnapshot?.handles
      .filter(handle => handle.kind === 'canvasNode' && handle.intentRole === 'subject')
      .map(handle => handle.targetId))
    if (context.target.nodeIds?.some(id => !subjects.has(id))) {
      throw new LaneCommandFailure('agent_lane_invalid_command', 'canvas_context_handles_exceeded')
    }
  }
  if (jsonBytes(context) <= limits.maxBytes) return context

  if (context.restoredIntent?.target) {
    delete context.restoredIntent.target
    if (jsonBytes(context) <= limits.maxBytes) return context
  }
  const plans = context.storyboardTarget?.plans ?? []
  // Even a large embedded prompt cannot evict the exact version or an explicit @ source.
  const handles = context.contextSnapshot?.handles ?? []
  const required = handles.filter(handle => handle.kind === 'canvasNode')
  const optional = handles.filter(handle => handle.kind !== 'canvasNode')
  const display = context.displayText
  const template = context.restoredIntent?.systemPrompt !== undefined ? context.restoredIntent : context
  const prompt = template.systemPrompt
  // Reserve the exact JSON envelope first, including quotes and every authority-bearing field.
  if (context.storyboardTarget) context.storyboardTarget = { ...context.storyboardTarget, plans: [] }
  if (context.contextSnapshot) context.contextSnapshot = { ...context.contextSnapshot, handles: required }
  if (display !== undefined) context.displayText = ''
  if (prompt !== undefined) template.systemPrompt = ''
  const fixed = jsonBytes(context)
  if (fixed > limits.maxBytes) {
    throw new LaneCommandFailure('agent_lane_invalid_command', `context_bytes_exceeded:${fixed}>${limits.maxBytes}`)
  }

  // Only oversized drafts take this path. Share the remaining bytes proportionally, counting
  // JSON escapes as well as UTF-8. Array prefixes keep complete references in capture order.
  const costs = [prompt ?? '', display ?? '', plans, optional].map(value => jsonBytes(value) - 2)
  const total = costs.reduce((sum, size) => sum + size, 0)
  const budget = (index: number) => Math.floor(costs[index] * Math.min(1, (limits.maxBytes - fixed) / total))
  const fitText = (value: string, bytes: number) => {
    let low = 0, high = Math.min(bytes, limits.maxTextBytes)
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (jsonBytes(truncateUtf8ToBytes(value, mid)) - 2 <= bytes) low = mid
      else high = mid - 1
    }
    return truncateUtf8ToBytes(value, low)
  }
  const fitList = <T,>(items: readonly T[], bytes: number) => {
    const end = items.findIndex((item, index) => (bytes -= jsonBytes(item) + (index ? 1 : 0)) < 0)
    return end < 0 ? items : items.slice(0, end)
  }
  if (prompt !== undefined) template.systemPrompt = fitText(prompt, budget(0))
  if (display !== undefined) context.displayText = fitText(display, budget(1))
  if (context.storyboardTarget) context.storyboardTarget = { ...context.storyboardTarget, plans: fitList(plans, budget(2)) }
  if (context.contextSnapshot) {
    const kept = new Set(fitList(optional, budget(3) - (required.length ? 1 : 0)))
    context.contextSnapshot = { ...context.contextSnapshot, handles: handles.filter(handle => handle.kind === 'canvasNode' || kept.has(handle)) }
  }
  return context
}

/** `onFull` = 选了不自动、又装满了，他还按发送：这句不发、草稿留着，请他先整理。 */
export function useAgentPanelV4Actions(surface: ResidentSurface, data: AgentPanelV4Data, onFull: () => void): AgentPanelV4Actions {
  const { t } = useTranslation()
  const [reported, setFailure] = React.useState<AgentPanelV4ActionFailure | 'attachments_too_many' | null>(null)
  // 超额只记发生过，数量随草稿实时变化。别的失败回执不能被删附件抹掉。
  const limit = LANE_COMPOSER_CONTEXT_LIMITS.maxAttachments
  const excess = useWorkbenchStore(state => reported === 'attachments_too_many' ? state.projectAgentAttachments.length - limit : 0)
  const failure: AgentPanelV4ActionFailure | null = reported !== 'attachments_too_many' ? reported
    : excess > 0 ? { localizedReason: t('runtime.attachments.sendLimit', { limit, excess }), raw: reported } : null
  /** 他点的那次整理。写着原因 = 没整理成；没写 = 还在等回话。 */
  const [tidyRun, setTidyRun] = React.useState<Readonly<{ sessionId: string; reason?: string }> | null>(null)
  const error = failure?.localizedReason ?? ''
  const pendingAdmission = React.useRef<{ id: string; address: ReturnType<typeof laneClient.conversation>; dispatched: boolean } | null>(null)
  const releaseAdmission = React.useCallback((id: string) => {
    if (pendingAdmission.current?.id === id) pendingAdmission.current = null
    if (useWorkbenchStore.getState().projectAgentAdmissionId === id) {
      useWorkbenchStore.setState({ projectAgentAdmissionId: null })
    }
  }, [])
  React.useEffect(() => () => {
    const pending = pendingAdmission.current
    if (!pending || useWorkbenchStore.getState().projectAgentAdmissionId !== pending.id) return
    releaseAdmission(pending.id)
    if (pending.dispatched && pending.address) void laneClient.abort(pending.address).catch(() => undefined)
  }, [releaseAdmission])
  const selectedLibraryPrompt = useWorkbenchStore((state) => state.selectedLibraryPrompt)
  const setSelectedLibraryPrompt = useWorkbenchStore((state) => state.setSelectedLibraryPrompt)
  const approvalPolicy = useWorkbenchStore((state) => state.projectAgentApprovalPolicy)
  const owner = laneClient.context()
  const mounted = React.useRef(true)
  React.useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const visibleConversation = laneConversationOf(data.snapshot)
  // No draft exclusions cross a conversation, project or surface boundary.
  const canvasScope = React.useMemo(() => ({
    surface, workspaceId: data.snapshot.workspaceId, laneName: visibleConversation?.laneName,
    sessionId: visibleConversation?.sessionId, draft: createResidentCanvasDraft(),
  }), [surface, data.snapshot.workspaceId, visibleConversation?.laneName, visibleConversation?.sessionId])
  const visibleAddress = React.useMemo(() => owner && visibleConversation && data.snapshot.workspaceId === owner.subscriptionId
    ? { ...visibleConversation, workspaceId: owner.subscriptionId } : undefined, [owner, visibleConversation, data.snapshot.workspaceId])
  const ownTidy = tidyRun && tidyRun.sessionId === visibleAddress?.sessionId ? tidyRun : null
  const untidied = ownTidy?.reason
  const checked = React.useCallback(async (command: Promise<LaneCommandResult>, switching = false) => {
    const draftRevision = useWorkbenchStore.getState().projectAgentDraftRevision
    const result = await command
    if ((result.ok || switching) && result.restoredInput?.length && visibleAddress && owner) {
      const current = laneClient.conversation()
      // 切换的回执可以先于新投影送达。原话始终放回原会话的草稿列表，不进入新输入框。
      const origin = switching ? { ...visibleAddress, binding: owner.binding } : visibleAddress
      restoreProjectAgentInputs(owner.binding.immutableProjectUuid, origin, result.restoredInput,
        !switching && current?.workspaceId === visibleAddress.workspaceId
        && current.laneName === visibleAddress.laneName && current.sessionId === visibleAddress.sessionId
        && useWorkbenchStore.getState().projectAgentDraftRevision === draftRevision)
    }
    if (!result.ok) throw new LaneCommandFailure(result.code, result.diagnostic, result.assetIds)
    return result
  }, [owner, visibleAddress])
  const run = React.useCallback((command: () => Promise<unknown>) => {
    void command().catch((caught: unknown) => setFailure(projectActionFailure(caught, t)))
  }, [t])
  const thinkingLevel = data.thinking?.level ?? data.snapshot.active.thinking?.level
  const newLaneName = React.useCallback(() => {
    const names = new Set(laneClient.lanes().map((lane) => lane.laneName))
    let number = names.size + 1
    while (names.has(t('agentPanelV4.newConversation', { number }))) number += 1
    return t('agentPanelV4.newConversation', { number })
  }, [t])
  /** 整理和改要点都用他现在选着的模型和档位。 */
  const modelForRequest = React.useCallback(() => {
    const pref = getAssistantModelPref()
    const selected = data.selectedModel
    if (pref && (!data.catalogReady || !selected || selected.vendorKey !== pref.vendorKey || selected.modelKey !== pref.modelKey)) {
      throw new LaneCommandFailure('agent_lane_model_unconfigured', 'agent_lane_model_unconfigured')
    }
    return selected && { vendorKey: selected.vendorKey, modelKey: selected.modelKey }
  }, [data.catalogReady, data.selectedModel])
  const chosen = () => {
    const model = modelForRequest()
    return {
      ...(model ? { model } : {}),
      ...(thinkingLevel ? { thinkingLevel } : {}),
      approvalPolicy,
    }
  }
  // 助手还在说话时不拦：那句是排队的，轮到它时可能已经整理过了。
  const full = data.context.full === true && !data.running

  const send = React.useCallback(async (rawText: string, options?: { skillKey?: string; displayText?: string; continueFromEntryId?: string; retryFromEntryId?: string; choice?: 'primary' | 'secondary'; openStoryboardResult?: true }) => {
    const text = rawText.trim()
    if (!text || permissionPending() || laneClient.projection().readError) return false
    if (full) {
      onFull()
      return false
    }
    setFailure(null)
    setTidyRun((now) => (now?.reason === undefined ? now : null))
    const state = useWorkbenchStore.getState()
    if (state.projectAgentAdmissionId || state.projectAgentApprovalPolicy.mode !== approvalPolicy.mode) return false
    const replaying = Boolean(options?.retryFromEntryId || options?.continueFromEntryId)
    const capturedDraftRevision = state.projectAgentDraftRevision
    const capturedSkill = replaying ? null : state.creationActiveSkill
    const capturedPrompt = replaying ? null : state.selectedLibraryPrompt
    const capturedAttachments = replaying ? [] : state.projectAgentAttachments
    if (capturedAttachments.length > limit) {
      setFailure('attachments_too_many')
      return false
    }
    const capturedIntent = replaying ? null : state.projectAgentDraftIntent
    if (capturedAttachments.some((attachment) => attachment.status === 'uploading')) {
      setFailure({ localizedReason: t('creationAi.attachmentsUploading'), raw: 'attachments_uploading' })
      return false
    }
    if (capturedAttachments.some((attachment) => attachment.status === 'error')) {
      setFailure({
        localizedReason: t('agentLaneError.agent_lane_original_media_unavailable'),
        raw: 'agent_lane_original_media_unavailable',
        identity: projectDomainProblem('lane', 'agent_lane_original_media_unavailable'),
      })
      return false
    }
    const admissionId = crypto.randomUUID()
    useWorkbenchStore.setState({ projectAgentAdmissionId: admissionId })
    pendingAdmission.current = { id: admissionId, address: laneClient.conversation(), dispatched: false }
    try {
      const model = modelForRequest()
      const canvasDraft = canvasScope.draft
      const now = laneClient.conversation()
      if (canvasScope.surface === 'generation' && now && (now.workspaceId !== canvasScope.workspaceId
        || now.laneName !== canvasScope.laneName || now.sessionId !== canvasScope.sessionId)) return false
      const omitted = canvasDraft.getState()
      const captured = captureResidentSendContext(surface, text, capturedAttachments, omitted)
      if (captured.canvasBlocked) return false
      const projectId = laneClient.context()?.binding.projectId
      // 这份文稿现有方案的清单随请求一起走：模型**指名**要改哪一份（决策 2），
      // 宿主不替它按「当前打开的是哪份」猜——猜错就是悄悄覆盖用户另一份方案。
      // 选中的镜头 chip 自带它所属的方案 id，所以它也是「用户指名的」，不是推断。
      const storyboardSurface = surface === 'creation' || surface === 'storyboard'
      const designsForDocument = storyboardSurface && captured.activeDocumentId
        ? state.storyboardDesignsByDocumentId[captured.activeDocumentId] ?? [] : []
      const capturedReferences = state.projectAgentReferences.filter(isStoryboardReference).slice(0, LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardShotIds)
      const referenceDesignId = designsForDocument.find(design => design.id === state.activeStoryboardId)?.id
      const selectedShotIds = capturedReferences.length && referenceDesignId
        ? storyboardShotIdsForTarget(capturedReferences, {documentId:captured.activeDocumentId,designId:referenceDesignId}) : undefined
      const storyboardTarget: StoryboardRequestTarget | undefined = storyboardSurface && projectId && captured.activeDocumentId ? Object.freeze({
        projectId, sourceDocumentId: captured.activeDocumentId,
        sourceDocumentRevision: captured.documentState.revision,
        sourceDocumentContentHash: captured.documentState.contentHash,
        targetKind: 'storyboard', requestId: admissionId,
        plans: Object.freeze(
          designsForDocument
            .slice(0, LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlans)
            .map(design => Object.freeze({
              id: design.id,
              title: design.title.slice(0, LANE_COMPOSER_CONTEXT_LIMITS.maxStoryboardPlanTitleLength).replace(/[\uD800-\uDBFF]$/, ''),
            })),
        ),
        ...(selectedShotIds?.length && referenceDesignId ? { designId: referenceDesignId, shotIds: selectedShotIds } : {}),
        ...(options?.openStoryboardResult ? { openResult: true as const } : {}),
      }) : undefined
      // 随包片子那段对话是给他看的：他自己说的话另起一段，别人那款护手霜的事不带进来。
      if (!replaying && FIRST_FILM_LANE_NAMES.has(laneClient.conversation()?.laneName ?? '')) {
        const own = { project: laneClient.context()?.subscriptionId, lane: newLaneName() }
        await checked(laneClient.createLane(own.lane))
        // 等的这一下他换了项目、换了对话或按了停：不替他发到别处去，字还在输入框里。
        if (laneClient.context()?.subscriptionId !== own.project || laneClient.conversation()?.laneName !== own.lane
          || pendingAdmission.current?.id !== admissionId) return false
      }
      // Start input preparation in this synchronous input turn; prepareInput binds its own
      // opening epoch before the promise settles or the user can switch projects.
      // Available models are resolved directly in Electron main from the authoritative catalog.
      const conversation = await laneClient.prepareInput().then(address => {
        if (pendingAdmission.current?.id === admissionId) pendingAdmission.current.address = address
        return address
      })
      const stillCurrent = () => {
        const current = laneClient.conversation()
        return current !== null && current.laneName === conversation.laneName
          && current.sessionId === conversation.sessionId && current.workspaceId === conversation.workspaceId
      }
      if (!stillCurrent() || useWorkbenchStore.getState().projectAgentAdmissionId !== admissionId) return false
      // 文稿前提永远带上（owner 给的）；target 仍按「用户此刻站在哪个面」选。
      const preconditions: PreconditionSet = { document: {
        revision: captured.documentState.revision, contentHash: captured.documentState.contentHash,
      } }
      const surfacePrompt = surface === 'generation' ? buildStaticAgentSystemPrompt('agent')
        : surface === 'preview' ? buildStaticAgentSystemPrompt('agent', 'timeline')
          : !capturedSkill ? getCreationAiMode(state.creationAiModeId).prompt : undefined
      const context = boundComposerContext({
        ...(model ? { model } : {}),
        ...(thinkingLevel ? { thinkingLevel } : {}),
        approvalPolicy: state.projectAgentApprovalPolicy,
        documentId: captured.activeDocumentId,
        ...(storyboardTarget ? { storyboardTarget } : {}),
        ...captured.context, preconditions,
        ...(capturedIntent ? { restoredIntent: capturedIntent } : {}),
        attachments: projectAgentAttachmentClaims(capturedAttachments),
        systemPrompt: composeResidentSystemPrompt(surfacePrompt, capturedSkill ? null : capturedPrompt),
        skillKey: options?.skillKey ?? capturedSkill?.key,
        ...(capturedSkill?.contentHash ? { expectedSkillHash: capturedSkill.contentHash } : {}),
        displayText: options?.displayText ?? (replaying ? undefined : state.projectAgentDraftDisplayText ?? undefined),
        ...(options?.retryFromEntryId ? { retryFromEntryId: options.retryFromEntryId } : {}),
        ...(options?.continueFromEntryId ? { continueFromEntryId: options.continueFromEntryId } : {}),
      })
      const pending = pendingAdmission.current
      if (pending?.id !== admissionId) return false
      // 输入准备期间也可能切档。保留原稿，由用户在已确认的权限下重新发送。
      if (permissionPending() || useWorkbenchStore.getState().projectAgentApprovalPolicy.mode !== approvalPolicy.mode) return false
      pending.dispatched = true
      await checked(laneClient.say(text, options?.choice ?? 'primary', context, conversation))
      if (!stillCurrent() || useWorkbenchStore.getState().projectAgentAdmissionId !== admissionId) return false
      if (replaying) return true
      if (omitted && canvasDraft.getState() === omitted) canvasDraft.setState(null, true)
      const sentReferences = new Set(capturedReferences)
      const sentAttachments = new Set(capturedAttachments)
      // Commit one cleanup after the ACK. Its own attachment changes must not
      // advance the revision before checking whether the user edited the buffer.
      useWorkbenchStore.setState(current => {
        const clearDraft = current.projectAgentDraftRevision === capturedDraftRevision && current.projectAgentDraft.trim() === text
        const retainedUrls = new Set(clearDraft ? [] : mentionUrlsInOrder(current.projectAgentDraft))
        return {
          projectAgentReferences: current.projectAgentReferences.filter(reference => !sentReferences.has(reference)),
          projectAgentAttachments: current.projectAgentAttachments.filter(attachment =>
            !sentAttachments.has(attachment) || (attachment.url && retainedUrls.has(attachment.url))),
          ...(current.creationActiveSkill === capturedSkill && current.selectedLibraryPrompt === capturedPrompt
            ? { creationActiveSkill: null, selectedLibraryPrompt: null } : {}),
          ...(clearDraft ? { projectAgentDraft: '', projectAgentDraftDisplayText: null, projectAgentDraftIntent: null } : {}),
          projectAgentDraftRevision: current.projectAgentDraftRevision + 1,
        }
      })
      return true
    } catch (caught) {
      if (pendingAdmission.current?.id === admissionId
        && !(caught instanceof LaneCommandFailure && caught.laneCode === 'agent_lane_input_cancelled')) {
        setFailure(projectActionFailure(caught, t, capturedAttachments))
      }
      return false
    }
    finally {
      releaseAdmission(admissionId)
    }
  }, [canvasScope, checked, modelForRequest, thinkingLevel, surface, t, releaseAdmission, newLaneName, full, onFull, limit, approvalPolicy.mode])

  const answer = (action: 'allow-once' | 'allow-session' | 'deny' | 'answer', reason?: string) => {
    const pending = data.primaryPending
    if (!pending || !visibleAddress) return
    run(() => checked(
      // 回答一张提问卡走它自己那条 action：用户做的是「我告诉你」，不是「别做这个」。
      // 借 deny 送答案的那一版会在转录里留下一条他从没做过的拒绝（`laneClient.answer` 的注释）。
      action === 'answer' ? laneClient.answer(pending.toolCallId, reason ?? '', visibleAddress)
        : action === 'deny' ? laneClient.deny(pending.toolCallId, reason, visibleAddress)
          : action === 'allow-session' ? laneClient.approveForSession(pending.toolCallId, visibleAddress)
            : laneClient.approve(pending.toolCallId, visibleAddress)))
  }
  const switchingThread = React.useRef(false)
  const switchThread = (name?: string, onCreated?: () => void) => {
    const { active, lanes } = data.snapshot
    if (!mounted.current || switchingThread.current || name === active.lane) return
    const { running, operationId } = laneClient.projection()
    // 眼前这段一句都没说过，它就是新对话。打开失败时仍允许另建一段走开。
    if (name === undefined && visibleAddress && !data.connectionFailure && !active.readError && !running && !active.parts.length && !active.queues.length) return
    const from = visibleConversation ? {
      ...visibleConversation,
      ...(operationId ? { operationId } : {}),
      ...(name === undefined ? {} : { targetSessionId: lanes.find(lane => lane.laneName === name)?.sessionId }),
    } : undefined
    const stillCurrent = () => mounted.current && visibleAddress && from
      && laneClient.context()?.subscriptionId === visibleAddress.workspaceId
      && laneSwitchStillCurrent(laneClient.workspace(), from, name)
    if (from && !stillCurrent()) return
    if (!from && (running || laneClient.conversation())) return
    switchingThread.current = true
    run(async () => {
      try {
        if (running) {
          const confirmed = await confirmDialog({
            title: t('agentResident.interruptReply'),
            confirmLabel: name === undefined ? t('agentResident.startThread') : t('agentResident.switchThread'),
          })
          if (!confirmed || !stillCurrent()) return
        }
        // 点下去就把键盘交给输入框：切换要读盘，这段时间里打的字进这个项目的草稿，不落在刚点过的按钮上。
        requestResidentComposerFocus()
        await checked(name === undefined
          ? laneClient.createLane(newLaneName(), from)
          : laneClient.selectLane(name, from), true)
        if (mounted.current && laneClient.context()?.subscriptionId === owner?.subscriptionId) onCreated?.()
      } finally {
        switchingThread.current = false
      }
    })
  }
  const cancelQueued = async (rowIndex: number) => {
    const queued = data.snapshot.active.queues[rowIndex]
    if (!queued || !visibleAddress) return
    const result = await checked(laneClient.cancelQueued(queued.entryId, visibleAddress))
    if (result.cancelQueued !== 'cancelled') {
      throw new Error(t(result.cancelQueued === 'already_consumed'
        ? 'agentPanelV4.queueAlreadyConsumed' : 'agentPanelV4.queueNotFound'))
    }
  }
  return {
    canvasDraft: canvasScope.draft,
    reconnect: async () => {
      const ok = await laneClient.retryOpen()
      if (!ok) {
        setFailure({
          localizedReason: t('agentPanelV4.reconnect'),
          raw: 'agent_lane_closed',
          identity: projectDomainProblem('lane', 'agent_lane_closed'),
        })
      } else {
        setFailure(null)
      }
      return ok
    },
    error, failure, clearError: () => setFailure(null), send,
    stop: () => {
      if (!visibleAddress) return
      const pending = pendingAdmission.current
      if (pending?.address?.workspaceId === visibleAddress.workspaceId && pending.address.laneName === visibleAddress.laneName
        && pending.address.sessionId === visibleAddress.sessionId) {
        releaseAdmission(pending.id)
      }
      run(() => checked(laneClient.abort(visibleAddress)))
    },
    tidy: {
      failed: untidied !== undefined,
      onTidy: (remember) => {
        if (!visibleAddress) return
        setFailure(null)
        const { sessionId } = visibleAddress
        const mine = { sessionId }
        setTidyRun(mine)
        const settle = (next: typeof tidyRun) => setTidyRun((now) => (now === mine ? next : now))
        const compact = async () => checked(laneClient.compact(remember, chosen(), visibleAddress))
        void compact().then(() => settle(null),
          (caught: unknown) => settle({ sessionId, reason: projectActionFailure(caught, t).localizedReason }))
      },
      onTidyAt: (at) => run(() => checked(laneClient.setTidyAt(at))),
    },
    tidying: ownTidy !== null && untidied === undefined,
    ...(untidied === undefined ? {} : { tidyFailure: untidied }),
    editNotes: async (entryId, text) => {
      if (!visibleAddress) return false
      try {
        await checked(laneClient.editSummary(entryId, text, chosen(), visibleAddress))
        return true
      } catch (caught) {
        setFailure(projectActionFailure(caught, t))
        return false
      }
    },
    approve: () => answer('allow-once'),
    reject: (reason) => answer('deny', reason),
    stopAsking: () => answer('allow-session'),
    // 一次答复带的是**一张卡上所有题**：答了的 + 明说跳过的。写成字的那一步归 owner。
    answerQuestion: (reply, questions) => answer('answer', answerToolResult(questions, reply)),
    queueAction: (index) => run(() => cancelQueued(index)),
    queueInterrupt: (index) => run(() => cancelQueued(index)),
    newThread: (onCreated) => switchThread(undefined, onCreated),
    activateThread: (name) => switchThread(name),
    removeThread: (name) => deleteLaneWithUndo({
      name, client: laneClient, newLaneName, checked,
      onError: error => setFailure(projectActionFailure(error, t)),
    }),
    undoTool: (toolCallId) => {
      const current = laneClient.context()
      if (!owner || current?.subscriptionId !== owner.subscriptionId
        || laneClient.projection().lane !== data.snapshot.active.lane) return
      const receiptId = laneReceiptProposalIds(laneClient.projection().parts).get(toolCallId)
      // 只有本次会话里记过改动的时间轴回执才走时间轴撤销；别的回执照旧走补偿事务。
      if (receiptId && timelineAgentEditOf(receiptId)) {
        undoTimelineReceipt(receiptId)
        return
      }
      const record = getCommittedProposal()
      if (record && undoableLaneToolCallId(laneClient.projection().parts, record) === toolCallId) {
        run(() => runProposalUndo(record))
      }
    },
    showTool: (toolCallId) => {
      const receiptId = laneReceiptProposalIds(laneClient.projection().parts).get(toolCallId)
      if (receiptId) showTimelineReceiptChange(receiptId)
    },
    selectedLibraryPrompt, setSelectedLibraryPrompt,
    permission: approvalPolicy.mode,
    setPermission: (tier, expectedResolution) => {
      if (!owner || !mounted.current) return
      const current = () => owner.subscriptionId === laneClient.context()?.subscriptionId
      void writePermission(tier, async () => {
        // 授权必须来自当前面板。撤回是全局意愿，切换期间由 laneClient 等待当前会话就绪。
        if (tier === 'direct' && (!current() || !mounted.current)) return
        const policy = approvalPolicyForTier(tier)
        await checked(laneClient.setPolicy(policy, expectedResolution))
        if (current() || (tier === 'request' && laneClient.context())) {
          useWorkbenchStore.getState().setProjectAgentApprovalPolicy(policy)
        }
      }).catch((caught: unknown) => {
        if (mounted.current && current()) setFailure(projectActionFailure(caught, t))
      })
    },
    setThinkingLevel: (level) => {
      if (!visibleAddress) return
      run(() => checked(laneClient.setThinkingLevel(level, visibleAddress)))
    },
  }
}
