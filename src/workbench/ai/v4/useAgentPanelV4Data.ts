import { formatV4Tokens } from './agentPanelV4UsageFormat'
// The lane owns conversation state; workbenchStore owns unsent input.
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { LanePendingApproval, LaneThinking, LaneWorkspaceProjection } from '../../../../electron/shared/agentLane/laneContracts'
import { getCommittedProposal, subscribeCommittedProposal } from '../../generationCanvas/agent/proposalUndo'
import { undoableLaneToolCallId } from '../lane/laneReceiptUndo'
import { laneClient } from '../lane/laneClient'
import { providerFailureText } from '../lane/laneCommandFailure'
import { useLogUnclassifiedProviderFailures } from './useLogUnclassifiedProviderFailures'
import { laneInterventionSource, laneViewModel } from '../lane/laneViewModel'
import { readableToolName, readableToolSummary } from '../resident/residentToolDisplay'
import { laneToolFailureDetail, laneToolFailureSummary } from '../lane/laneToolFailureText'
import { projectV4Intervention } from './agentPanelV4Intervention'
import { useWorkbenchStore } from '../../workbenchStore'
import { listWorkbenchModelCatalogModels, listWorkbenchModelCatalogVendors, type ModelCatalogModelDto, type ModelCatalogVendorDto } from '../../api/modelCatalogApi'
import { listWorkbenchSkills, type SkillListItemDto } from '../../api/skillApi'
import { skillForKey, skillLabelForKey } from '../../skillLibrary/skillDisplay'
import { onSkillLibraryChanged } from '../../skillLibrary/skillLibraryChanged'
import { decodeModelIdentity, encodeModelIdentity, filterUsableAssistantTextModels, labelForModel, reconcileAssistantModelPref } from '../assistantModelIdentity'
import { getAssistantModelPref, setAssistantModelPref } from '../assistantModelPref'
import { useTimelinePlanRows } from '../resident/timelineAgentSurface'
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
  pendingRecords: readonly { call: LanePendingApproval }[]
  /** 有回合活着就是 running；composer 换成「停止」、占位文案改「将排队发送」。 */
  running: boolean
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
  reloadModels: () => void
  selectModel: (model: ModelCatalogModelDto) => void
}>

export function useAgentPanelV4Data(): AgentPanelV4Data {
  const { t, i18n } = useTranslation()
  const labels = useV4Labels()
  const toolDisplayCache = React.useMemo(() => createToolDisplayCache(t), [t])
  const previousFlowRef = React.useRef<readonly V4FlowItem[]>([])
  const snapshot = React.useSyncExternalStore(laneClient.subscribe, laneClient.workspace, laneClient.workspace)
  const connectionFailure = React.useSyncExternalStore(laneClient.subscribeConnection, laneClient.connectionFailure, laneClient.connectionFailure)
  const committedProposal = React.useSyncExternalStore(subscribeCommittedProposal, getCommittedProposal, getCommittedProposal)
  const undoableToolCallId = undoableLaneToolCallId(snapshot.active.parts, committedProposal)
  const activeThreadId = snapshot.lanes.find((lane) => lane.laneName === snapshot.active.lane)?.sessionId ?? null
  const spend = useAgentPanelSpendCard(snapshot.spend)
  const primaryPending = snapshot.active.pending
  const pendingRecords = React.useMemo(() => primaryPending ? [{ call: primaryPending }] : [], [primaryPending])
  const [models, setModels] = React.useState<readonly ModelCatalogModelDto[]>([])
  const [vendors, setVendors] = React.useState<Readonly<Record<string, string>>>({})
  const [selectedModelId, setSelectedModelId] = React.useState(() => {
    const pref = getAssistantModelPref()
    return pref ? encodeModelIdentity(pref) : ''
  })
  const reloadSeqRef = React.useRef(0)
  const mountedRef = React.useRef(true)
  const modelsRef = React.useRef<readonly ModelCatalogModelDto[]>([])
  const modelsLoadedRef = React.useRef(false)
  const [skills, setSkills] = React.useState<readonly SkillListItemDto[]>([])
  const skillLabel = React.useCallback((key: string) => skillLabelForKey(skills, key, i18n.language), [skills, i18n.language])
  const [generationModels, setGenerationModels] = React.useState<readonly ModelCatalogModelDto[]>([])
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

  const reconcileStoredPref = React.useCallback((usable: readonly ModelCatalogModelDto[]) => {
    const currentPref = getAssistantModelPref()
    const reconciled = reconcileAssistantModelPref(currentPref, usable)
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

  const reloadModels = React.useCallback(() => {
    const seq = ++reloadSeqRef.current
    void Promise.all([
      listWorkbenchModelCatalogVendors(),
      listWorkbenchModelCatalogModels({ kind: 'text', enabled: true }),
      listWorkbenchModelCatalogModels({ kind: 'image', enabled: true }),
      listWorkbenchModelCatalogModels({ kind: 'video', enabled: true }),
    ])
      .then(([vendorRows, modelRows, imageRows, videoRows]: [ModelCatalogVendorDto[], ModelCatalogModelDto[], ModelCatalogModelDto[], ModelCatalogModelDto[]]) => {
        if (!mountedRef.current || reloadSeqRef.current !== seq) return
        setGenerationModels(Object.freeze([...imageRows, ...videoRows]))
        const usable = filterUsableAssistantTextModels(modelRows)
        modelsRef.current = usable
        modelsLoadedRef.current = true
        setModels(usable)
        setVendors(Object.fromEntries(vendorRows.map((row) => [row.key, row.name])))
        reconcileStoredPref(usable)
      })
      .catch(() => {
        // 读失败保留上一份模型列表：清空会让模型钮变成一个空壳，看起来像「模型没了」，
        // 而真相是「这一次没读到」（2026-09-21 同形横扫，配置不许静默消失）。
        if (!mountedRef.current || reloadSeqRef.current !== seq) return
      })
    return () => {
      if (reloadSeqRef.current === seq) reloadSeqRef.current += 1
    }
  }, [reconcileStoredPref])

  React.useEffect(() => {
    mountedRef.current = true
    const cancel = reloadModels()
    const onChange = (): void => {
      reloadModels()
    }
    const onPrefChange = (): void => {
      if (!modelsLoadedRef.current) return
      reconcileStoredPref(modelsRef.current)
    }
    window.addEventListener('nomi-model-catalog-changed', onChange)
    window.addEventListener('nomi:assistant-model-changed', onPrefChange)
    return () => {
      mountedRef.current = false
      cancel?.()
      window.removeEventListener('nomi-model-catalog-changed', onChange)
      window.removeEventListener('nomi:assistant-model-changed', onPrefChange)
    }
  }, [reconcileStoredPref, reloadModels])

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

  const selectedModel = models.find((model) => encodeModelIdentity(model) === selectedModelId)
    ?? models.find((model) => model.vendorKey === snapshot.active.model?.provider
      && (model.modelKey === snapshot.active.model.modelId || model.modelAlias === snapshot.active.model.modelId))
  const modelLabel = selectedModel
    ? labelForModel(selectedModel, [...models], vendors)
    // 没选模型时说实话。写一个型号名当占位是最糟的一种「默认」：用户以为已经在用它了。
    : t('agentPanelV4.modelUnset')

  const selectedVendorKey = selectedModel?.vendorKey ?? ''
  const selectedModelKey = selectedModel?.modelKey ?? ''
  React.useEffect(() => {
    if (!snapshot.workspaceId) return
    const nextModel = selectedVendorKey && selectedModelKey
      ? { vendorKey: selectedVendorKey, modelKey: selectedModelKey }
      : undefined
    void laneClient.setModel(nextModel).catch(() => undefined)
  }, [snapshot.workspaceId, selectedVendorKey, selectedModelKey])

  const timeline = useWorkbenchStore((state) => state.timeline)
  const view = React.useMemo(() => laneViewModel(snapshot.active, {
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
    formatCost: (amount) => t('agentPanelV4.costUsd', { amount: amount.toFixed(2) }),
    retryLabel: (attempt, maxAttempts) => t('agentPanelV4.retrying', { attempt, maxAttempts }),
    unknown: t('agentPanelV4.contextUnknown'),
    taskTitle: t('agentPanelV4.taskRun'),
    formatStages: (done, total) => t('agentPanelV4.taskStages', { done, total }),
    taskUnknown: t('agentPanelV4.taskUnknown'),
    attachmentUnavailable: t('agentPanelV4.attachmentUnavailable'),
    answered: t('agentPanelV4.questionAnswered'),
    // 名字与 `/` 菜单、技能库画廊同一个 owner：菜单里选的是「分镜规划」，气泡上就得也叫「分镜规划」。
    skillLabel,
    // 封面与名字同一份目录、同一次查：气泡里那颗 chip 和 composer 上那颗（`liveChips`）
    // 因此长得一样，用户挂上去看见什么、发出去还是什么。
    skillMedia: (key) => {
      const found = skillForKey(skills, key)
      return found ? { cover: found.cover, preview: found.preview } : undefined
    },
  }, undoableToolCallId), [snapshot.active, skills, skillLabel, t, toolDisplayCache, undoableToolCallId])
  useLogUnclassifiedProviderFailures(view.items)
  const flow = React.useMemo(() => {
    const items = [...view.items]
    const last = items.at(-1)
    if (view.retry || (view.running && !primaryPending && (!last || last.kind === 'user'))) {
      items.push({ kind: 'thinking', label: view.retry ?? t('agentPanelV4.thinkingLabel'), meta: '' })
    }
    const next = collapseV4Flow(items, t, undefined, view.running)
    const shared = shareFlowItems(previousFlowRef.current, next)
    previousFlowRef.current = shared
    return shared
  }, [view.items, view.retry, view.running, primaryPending, t])
  const planRows = useTimelinePlanRows(primaryPending?.toolName, primaryPending?.args, timeline, t)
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
  const slot = primaryPending ? projectV4Intervention({
    ...laneInterventionSource(primaryPending),
    ...(planRows.length ? { planLines: planRows } : {}),
    uncheckedPlanRows: plan.unchecked,
  }, labels.interventionCopy, t) : undefined
  const queue = view.queues.map((entry) => ({
    title: entry.text || t('agentPanelV4.queueUntitled'),
    status: 'queued' as const,
    actions: [t('agentPanelV4.queueDelete')],
  }))
  const context = view.usage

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
    pendingRecords,
    running: view.running,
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
    reloadModels,
    selectModel: (model) => {
      const value = encodeModelIdentity(model)
      setSelectedModelId(value)
      const identity = decodeModelIdentity(value)
      if (identity) setAssistantModelPref(identity)
    },
  }
}
