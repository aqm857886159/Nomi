import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { formatV4Cost, formatV4Tokens } from './agentPanelV4UsageFormat'
// The lane owns conversation state; workbenchStore owns unsent input.
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { LanePendingApproval, LaneQueuedMessage, LaneThinking, LaneWorkspaceProjection } from '../../../../electron/shared/agentLane/laneContracts'
import { getCommittedProposal, subscribeCommittedProposal } from '../../generationCanvas/agent/proposalUndo'
import { laneReceiptProposalIds, undoableLaneToolCallId } from '../lane/laneReceiptUndo'
import { laneClient } from '../lane/laneClient'
import { useSentCanvasMedia } from '../resident/sentCanvasMedia'
import { providerFailureText } from '../lane/laneCommandFailure'
import { useLogUnclassifiedProviderFailures } from './useLogUnclassifiedProviderFailures'
import { laneInterventionSource, laneViewModel, showsLaneWaitingRow } from '../lane/laneViewModel'
import { readableToolName, readableToolSummary } from '../resident/residentToolDisplay'
import { laneToolFailureDetail, laneToolFailureSummary } from '../lane/laneToolFailureText'
import { projectV4Intervention, useDeleteTargetSummary } from './agentPanelV4Intervention'
import type { ModelCatalogModelDto } from '../../api/modelCatalogApi'
import { useCatalogStoreState } from '../../../config/useModelOptions'
import { assertNever } from '../../../../electron/shared/contracts/remoteState'
import { presentModelStatus } from '../../../../electron/shared/modelStatusPresentation'
import { pointedAsSent } from '../../../../electron/shared/pointedContext'
import { listWorkbenchSkills, type SkillListItemDto } from '../../api/skillApi'
import { skillForKey, skillLabelForKey } from '../../skillLibrary/skillDisplay'
import { onSkillLibraryChanged } from '../../skillLibrary/skillLibraryChanged'
import { decodeModelIdentity, encodeModelIdentity, filterUsableAssistantTextModels, retainedAssistantTextModels, labelForModel, reconcileAssistantModelPref } from '../assistantModelIdentity'
import { getAssistantModelPref, setAssistantModelPref } from '../assistantModelPref'
import { useWorkbenchStore } from '../../workbenchStore'
import { useLiveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'
import { timelineReceiptFacts } from '../resident/timelineReceipt'
import { useVendorPreferenceOrder } from '../../common/useVendorPreference'
import {
  getGenerationModelDefaults,
  loadGenerationModelDefaults,
  mediaKindForTaskKind,
  saveGenerationModelDefaults,
  subscribeGenerationModelDefaults,
  type GenerationDefaultMediaKind,
  type GenerationDefaultTaskKind,
  type GenerationModelDefault,
  type GenerationModelDefaultMap,
} from '../../generationCanvas/model/generationModelDefaults'
import { collapseV4Flow } from './agentPanelV4Collapse'
import { useAgentPanelSpendCard, type AgentPanelSpendCard } from './useAgentPanelSpendCard'
import { useV4Labels } from './agentPanelV4Labels'
import { replaceEqualDeep } from './shareEqualDeep'
import type { ContextUsage, InterventionData, QueueRowData, V4FlowItem } from './agentPanelV4Types'

type ToolDisplay = Readonly<{ label: string; summary: string | undefined }>

function createToolDisplayCache(t: (key: string, options?: Record<string, unknown>) => string): Readonly<{
  label: (name: string, args: unknown) => string
  summary: (name: string, args: unknown) => string | undefined
}> {
  const objectCache = new WeakMap<object, Map<string, ToolDisplay>>()
  const primitiveCache = new Map<string, ToolDisplay>()
  const get = (name: string, args: unknown): ToolDisplay => {
    const objectKey = args !== null && (typeof args === 'object' || typeof args === 'function') ? args : undefined
    const cache = objectKey
      ? (() => {
        const existing = objectCache.get(objectKey)
        if (existing) return existing
        const created = new Map<string, ToolDisplay>()
        objectCache.set(objectKey, created)
        return created
      })()
      : primitiveCache
    const key = objectKey ? name : `${name}\u0000${typeof args}\u0000${String(args)}`
    const cached = cache.get(key)
    if (cached) return cached
    const display = Object.freeze({
      label: readableToolName(t, name, args),
      summary: readableToolSummary(t, name, args),
    })
    cache.set(key, display)
    return display
  }
  return {
    label: (name, args) => get(name, args).label,
    summary: (name, args) => get(name, args).summary,
  }
}

/** 输入框上面一行里他说的那句话：和发出去的气泡写同样的字、同样的标签。排队的和没发出去的都从这里取。 */
export function spokenRow(said: Readonly<{ displayText?: string | null; text: string; intent?: { contextSnapshot?: Parameters<typeof pointedAsSent>[0] } | null }>, untitled: string): Pick<QueueRowData, 'title' | 'pointed'> {
  return { title: said.displayText || said.text || untitled, pointed: pointedAsSent(said.intent?.contextSnapshot) }
}

/** 助手还在忙时他又说的一句：排在输入框上面，和发出去的气泡写同样的字。 */
export function queuedRow(entry: LaneQueuedMessage, t: TFunction): QueueRowData {
  return {
    ...spokenRow(entry, t('agentPanelV4.queueUntitled')),
    status: 'queued',
    actions: [t('agentPanelV4.queueDelete')],
  }
}

export function shareFlowItems(previous: readonly V4FlowItem[], next: readonly V4FlowItem[]): readonly V4FlowItem[] {
  return replaceEqualDeep(previous, next)
}


export type AgentPanelV4Data = Readonly<{
  connectionFailure: ReturnType<typeof laneClient.connectionFailure>
  snapshot: LaneWorkspaceProjection
  spend: AgentPanelSpendCard
  activeThreadId: string | null
  flow: readonly V4FlowItem[]
  loadOlder?: () => Promise<void>
  slot: InterventionData | undefined
  /**
   * 计划槽的两件交互状态 + 它们的写口。住在读侧，是因为「哪几行还勾着」是**投影的输入**
   * （`uncheckedPlanRows` → `planRowsOf`），不是壳的长相；两份状态放两个地方必然会漂。
   * 换一条待决（`toolCallId` 变）时整体归零：上一张卡取消掉的行，与这一张无关。
   */
  plan: Readonly<{
    /** 被取消勾选的行 label。 */
    unchecked: ReadonlySet<string>
    /** 还勾着的行 label（按清单原序）。全勾时 = 全部行。 */
    kept: readonly string[]
    collapsed: boolean
    toggleRow: (label: string, checked: boolean) => void
    toggleCollapsed: () => void
  }>
  queue: readonly QueueRowData[]
  context: ContextUsage
  /** 当前待决里排第一条的那个（介入槽渲染的就是它）。 */
  primaryPending: LanePendingApproval | undefined
  /** 有回合活着就是 running；composer 换成「停止」、占位文案改「将排队发送」。 */
  running: boolean
  catalogReady: boolean
  toolInterrupted?: boolean
  models: readonly ModelCatalogModelDto[]
  /** 图片 / 视频目录（模型弹层的「图片默认 / 视频默认」两行读它）。 */
  generationModels: readonly ModelCatalogModelDto[]
  /** 供应商排序偏好（PR #535）：同名模型折成一行时留哪一家，按它。 */
  orderedVendorKeys: readonly string[]
  /** 「新建卡片默认模型」的当前值。Agent 帮你生成时用的就是它——弹层改的也是它，不另开一份偏好。 */
  generationDefaults: GenerationModelDefaultMap
  setGenerationDefault: (kind: GenerationDefaultMediaKind | GenerationDefaultTaskKind, identity: GenerationModelDefault | null) => void
  vendors: Readonly<Record<string, string>>
  selectedModel: ModelCatalogModelDto | undefined
  modelLabel: string
  thinking: LaneThinking
  skills: readonly SkillListItemDto[]
  /** 技能 key → 界面上的名字（`skillLabelForKey`）。气泡、composer、恢复草稿行都读它，谁都不另存名字。 */
  skillLabel: (key: string) => string
  selectModel: (model: ModelCatalogModelDto) => void
}>

export function useAgentPanelV4Data(): AgentPanelV4Data {
  const { t, i18n } = useTranslation()
  const [costUnit] = useSendCostUnit()
  const labels = useV4Labels()
  const toolDisplayCache = React.useMemo(() => createToolDisplayCache(t), [t])
  const previousFlowRef = React.useRef<readonly V4FlowItem[]>([])
  const snapshot = React.useSyncExternalStore(laneClient.subscribe, laneClient.workspace, laneClient.workspace)
  const connectionFailure = React.useSyncExternalStore(laneClient.subscribeConnection, laneClient.connectionFailure, laneClient.connectionFailure)
  const committedProposal = React.useSyncExternalStore(subscribeCommittedProposal, getCommittedProposal, getCommittedProposal)
  const undoableToolCallId = undoableLaneToolCallId(snapshot.active.parts, committedProposal)
  const timelineStep = useLiveTimelineAgentStep()
  // 撤销 / 重做 / 手改都会换掉撤销栈顶，回执行上的状态跟着重算。
  const timelineHead = useWorkbenchStore(state => state.timelineHistory.entries.pastStates.at(-1))
  const activeThreadId = snapshot.lanes.find((lane) => lane.laneName === snapshot.active.lane)?.sessionId ?? null
  const spend = useAgentPanelSpendCard(snapshot.spend)
  const primaryPending = snapshot.active.pending
  const catalogState = useCatalogStoreState()
  const { models, retainedModels, vendors, generationModels } = React.useMemo<{
    models: readonly ModelCatalogModelDto[]
    retainedModels: readonly ModelCatalogModelDto[]
    vendors: Readonly<Record<string, string>>
    generationModels: readonly ModelCatalogModelDto[]
  }>(() => {
    const snap = (() => {
      switch (catalogState.status) {
        case 'ready':
          return catalogState.data
        case 'loading':
        case 'failed':
          return catalogState.stale ?? null
        case 'uninitialized':
          return null
        default:
          return assertNever(catalogState)
      }
    })()
    if (!snap) return { models: [], retainedModels: [], vendors: {}, generationModels: [] }
    const enabledModels = snap.models.filter((row) => row.enabled)
    const textRows = enabledModels.filter((row) => row.kind === 'text')
    const genRows = Object.freeze(enabledModels.filter((row) => row.kind === 'image' || row.kind === 'video'))
    return {
      models: filterUsableAssistantTextModels(textRows),
      retainedModels: retainedAssistantTextModels(textRows),
      vendors: Object.fromEntries(snap.vendors.map((row) => [row.key, row.name])),
      generationModels: genRows,
    }
  }, [catalogState])
  const [selectedModelId, setSelectedModelId] = React.useState(() => {
    const pref = getAssistantModelPref()
    return pref ? encodeModelIdentity(pref) : ''
  })
  const [skills, setSkills] = React.useState<readonly SkillListItemDto[]>([])
  const skillLabel = React.useCallback((key: string) => skillLabelForKey(skills, key, i18n.language), [skills, i18n.language])
  const orderedVendorKeys = useVendorPreferenceOrder()
  // 「新建卡片默认模型」已经有一个 owner（`generationModelDefaults`，设置页那四行读写的也是它）。
  // 弹层接的是同一份，不是第二份偏好——否则「Agent 生成时用哪个模型」会有两个答案。
  const generationDefaults = React.useSyncExternalStore(
    subscribeGenerationModelDefaults,
    getGenerationModelDefaults,
    getGenerationModelDefaults,
  )
  React.useEffect(() => {
    void loadGenerationModelDefaults().catch(() => undefined)
  }, [])

  const catalogReady = catalogState.status === 'ready' && catalogState.data.fullModelsLoaded
  const reconcileStoredPref = React.useCallback((usable: readonly ModelCatalogModelDto[], retained: readonly ModelCatalogModelDto[]) => {
    const currentPref = getAssistantModelPref()
    const reconciled = reconcileAssistantModelPref(currentPref, usable, retained)
    if (reconciled.kind === 'clear') {
      // 目录里已经没有这个模型（也没有登记过的后继）：清掉偏好，别让钮上继续显示一个按不动的名字。
      if (currentPref !== null) setAssistantModelPref(null)
      setSelectedModelId('')
    } else {
      // 已下架且后继可用：偏好改写成后继，钮上看得到换成了谁。
      if (reconciled.kind === 'rewrite') {
        setAssistantModelPref({ vendorKey: reconciled.model.vendorKey, modelKey: reconciled.model.modelKey })
      }
      setSelectedModelId(encodeModelIdentity(reconciled.model))
    }
  }, [])

  React.useEffect(() => {
    if (!catalogReady) return
    reconcileStoredPref(models, retainedModels)
    const onPrefChange = (): void => {
      reconcileStoredPref(models, retainedModels)
    }
    window.addEventListener('nomi:assistant-model-changed', onPrefChange)
    return () => {
      window.removeEventListener('nomi:assistant-model-changed', onPrefChange)
    }
  }, [catalogReady, models, retainedModels, reconcileStoredPref])

  const reloadSkills = React.useCallback(() => {
    listWorkbenchSkills()
      .then(setSkills)
      .catch(() => setSkills([]))
  }, [])

  React.useEffect(() => {
    reloadSkills()
    // 技能库是**盘上**的共享状态，这个面板只是它的第二个读者。没有这条失效信号时，
    // 用户在左边技能库里刚导进来的技能，右边 `/` 菜单里一个字都没有——导进来了却用不上。
    return onSkillLibraryChanged(reloadSkills)
  }, [reloadSkills])

  const selectedModel = selectedModelId
    ? [...models, ...retainedModels].find((model) => encodeModelIdentity(model) === selectedModelId)
    : models.find((model) => model.vendorKey === snapshot.active.model?.provider
      && (model.modelKey === snapshot.active.model.modelId || model.modelAlias === snapshot.active.model.modelId))
  const selectedStatus = selectedModel && presentModelStatus(selectedModel)
  const selectedLabel = selectedModel && labelForModel(selectedModel,
    retainedModels.includes(selectedModel) ? [...models, selectedModel] : models, vendors)
  const modelLabel = selectedStatus?.state === 'notConnected'
    ? `${selectedLabel} · ${t(selectedStatus.labelKey)}`
    : selectedLabel ?? t('agentPanelV4.modelUnset')

  const selectedVendorKey = selectedModel?.vendorKey ?? ''
  const selectedModelKey = selectedModel?.modelKey ?? ''
  React.useEffect(() => {
    if (!snapshot.workspaceId || (selectedModelId && !selectedModelKey)) return
    const nextModel = selectedVendorKey && selectedModelKey
      ? { vendorKey: selectedVendorKey, modelKey: selectedModelKey }
      : undefined
    void laneClient.setModel(nextModel).catch(() => undefined)
  }, [snapshot.workspaceId, selectedModelId, selectedVendorKey, selectedModelKey])

  const owner = laneClient.context()
  const projectId = owner && owner.subscriptionId === snapshot.workspaceId ? owner.binding.projectId : undefined
  const canvasMedia = useSentCanvasMedia(snapshot.active.parts, projectId)
  const view = React.useMemo(() => { void timelineHead // 撤销栈顶一变就重算回执状态
    return laneViewModel(snapshot.active, {
    canvasMedia,
    toolLabel: toolDisplayCache.label,
    toolSummary: toolDisplayCache.summary,
    // C5：有结构化信封就按 `code` 查本地词条；没有就不说——**不按正文猜**（2026-11-07 删掉了那条正则老路：
    // 入参失败的信封现在由宿主按入参重推，正文猜法只剩认错的份）。也不 `?? text`：那是模型读的英文散文。
    toolFailure: (_text, failure) => (failure ? laneToolFailureSummary(t, failure) : undefined),
    toolFailureDetail: (failure) => laneToolFailureDetail(t, failure),
    assistantFailure: (text, facts) => providerFailureText(text, t, facts),
    assistantRecovered: t('agentPanelV4.errorRecovered'),
    thinkingLabel: t('agentPanelV4.thinkingLabel'),
    formatTokens: formatV4Tokens,
    formatCost: (usd) => formatV4Cost(usd, i18n.language, costUnit),
    attachmentUnavailable: t('agentPanelV4.attachmentUnavailable'),
    answered: t('agentPanelV4.questionAnswered'),
    interrupted: t('agentPanelV4.toolInterrupted'),
    rereadAfterHandEdit: t('agentPanelV4.rereadAfterHandEdit'),
    // 名字与 `/` 菜单、技能库画廊同一个 owner：菜单里选的是「分镜规划」，气泡上就得也叫「分镜规划」。
    skillLabel,
    // 封面与名字同一份目录、同一次查：气泡里那颗 chip 和 composer 上那颗（`liveChips`）
    // 因此长得一样，用户挂上去看见什么、发出去还是什么。
    skillMedia: (key) => {
      const found = skillForKey(skills, key)
      return found ? { cover: found.cover, preview: found.preview } : undefined
    },
  }, undoableToolCallId, timelineReceiptFacts(laneReceiptProposalIds(snapshot.active.parts), timelineStep?.metadata.receiptProposalId, t)) },
  [snapshot.active, skills, skillLabel, t, i18n.language, costUnit, toolDisplayCache, undoableToolCallId, timelineStep, timelineHead, canvasMedia])
  useLogUnclassifiedProviderFailures(view.items)
  const awaitingUser = Boolean(primaryPending || spend.pending || spend.slot)
  const flow = React.useMemo(() => {
    const items = [...view.items]
    const last = items.at(-1)
    if (showsLaneWaitingRow(last, view, awaitingUser)) {
      // `streaming` = 用组件自带的秒表；固定的 identity 让「正在想」换成「正在重试」时还是同一行、秒数不归零。
      items.push({ kind: 'thinking', identity: 'lane-waiting', label: t('agentPanelV4.thinkingLabel'), meta: '', streaming: true, retry: view.retry })
    }
    const next = collapseV4Flow(items, t, undefined, view.running, awaitingUser)
    const shared = shareFlowItems(previousFlowRef.current, next)
    previousFlowRef.current = shared
    return shared
  }, [view, awaitingUser, t])
  const [planState, setPlanState] = React.useState<{ forCallId: string | null; unchecked: ReadonlySet<string>; collapsed: boolean }>(
    { forCallId: null, unchecked: new Set(), collapsed: false },
  )
  // 归零绑在 `toolCallId` 上而不是「卡消失了就清」：同一张卡在面板/收起坞之间来回换外壳时
  // 组件会重挂，用后者会把用户刚取消掉的几行悄悄勾回来。
  const planCallId = primaryPending?.toolCallId ?? null
  const plan = React.useMemo(() => {
    const fresh = planState.forCallId !== planCallId
    const unchecked: ReadonlySet<string> = fresh ? new Set<string>() : planState.unchecked
    return {
      unchecked,
      collapsed: fresh ? false : planState.collapsed,
      toggleRow: (label: string, checked: boolean) => setPlanState((current) => {
        const base = current.forCallId === planCallId ? current : { forCallId: planCallId, unchecked: new Set<string>(), collapsed: false }
        const next = new Set(base.unchecked)
        if (checked) next.delete(label); else next.add(label)
        return { forCallId: planCallId, unchecked: next, collapsed: base.collapsed }
      }),
      toggleCollapsed: () => setPlanState((current) => {
        const base = current.forCallId === planCallId ? current : { forCallId: planCallId, unchecked: new Set<string>(), collapsed: false }
        return { ...base, forCallId: planCallId, collapsed: !base.collapsed }
      }),
    }
  }, [planCallId, planState])
  const targetSummary = useDeleteTargetSummary(primaryPending?.toolName, primaryPending?.args)
  const slot = primaryPending ? projectV4Intervention({
    ...laneInterventionSource(primaryPending),
    uncheckedPlanRows: plan.unchecked,
    ...(targetSummary ? { targetSummary } : {}),
  }, labels.interventionCopy, t) : undefined
  const queue = view.queues.map((entry) => queuedRow(entry, t))
  // 扫描期间先报未知。全新项目还没有其他对话，别让空圈闪一下。
  const context = view.usage.used === undefined && view.usage.cost === undefined && view.usage.projectCost === 'unknown'
    && !snapshot.lanes.some(lane => lane.laneName !== snapshot.active.lane)
    ? { ...view.usage, projectCost: undefined } : view.usage

  return {
    connectionFailure,
    snapshot,
    spend,
    activeThreadId,
    flow,
    loadOlder: snapshot.active.history?.hasMore ? async () => {
      const result = await laneClient.loadOlder()
      if (!result.ok) throw new Error(result.code)
    } : undefined,
    slot: slot?.kind === 'spend' && primaryPending
      ? { ...slot, spendConfirmationId: JSON.stringify([snapshot.workspaceId, snapshot.active.lane, primaryPending.toolCallId]) }
      : slot,
    plan: { ...plan, kept: (slot?.plan ?? []).filter((row) => row.checked).map((row) => row.label) },
    queue,
    context,
    primaryPending,
    running: view.running,
    catalogReady,
    toolInterrupted: view.toolInterrupted,
    models,
    generationModels,
    orderedVendorKeys,
    generationDefaults,
    setGenerationDefault: (kind, identity) => {
      const mediaKind: GenerationDefaultMediaKind = kind === 'image' || kind === 'video' ? kind : mediaKindForTaskKind(kind)
      const next: GenerationModelDefaultMap = { ...getGenerationModelDefaults() }
      if (identity) next[mediaKind] = identity
      else delete next[mediaKind]
      void saveGenerationModelDefaults(next).catch(() => undefined)
    },
    vendors,
    selectedModel,
    modelLabel,
    thinking: snapshot.active.thinking,
    skills,
    skillLabel,
    selectModel: (model) => {
      const value = encodeModelIdentity(model)
      setSelectedModelId(value)
      const identity = decodeModelIdentity(value)
      if (identity) setAssistantModelPref(identity)
    },
  }
}
