import { generationFailureActions } from '../../observability/generationFailureActions'
import React, { type JSX } from 'react'
import { deleteStoryboardRows, useStoryboardDeletionFocus, withoutStoryboardRows } from './storyboardDeleteUndo'
import { isCanvasTextEditingContext } from '../../generationCanvas/components/useCanvasShortcuts'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconArrowLeft, IconPlayerPlay, IconPlus } from '@tabler/icons-react'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { parseNomiLocalAssetUrl } from '../../../media/nomiLocalAssetUrl'
import { StoryboardBatchButton, StoryboardPlanEditorFooter } from './StoryboardPlanEditorFooter'
import { notify } from '../../../ui/notificationPolicy'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../../generationCanvas/store/canvasNodeProjection'
import { useModelOptionsState } from '../../../config/useModelOptions'
import {
  addAnchor,
  addShot,
  changeAnchorKind,
  editAnchor,
  removeAnchor,
  updateTitle,
  validatePlan,
  type EditStoryboardPlan,
  type PlanIssue,
} from '../../generationCanvas/agent/storyboardPlanEdits'
import { isEmptyStoryboardPlan, stableShotId, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { hasOpeningGeneratedFrame } from '../../../../electron/shared/storyboard/shotFrames'
import { isPreviewAspectRatio } from '../../preview/previewAspectRatios'
import { planDefaultAspect } from '../../generationCanvas/agent/storyboardShotScope'
import StoryboardAnchorZone from './anchorZone/StoryboardAnchorZone'
import StoryboardFilmAspect from './StoryboardFilmAspect'
import StoryboardFilmFirstFrameSwitch, { StoryboardAnchorFilterBar } from './StoryboardFilmFirstFrameSwitch'
import { NodePointerReturnDock } from '../../ai/pointer/NodePointerReturnDock'
import { requestResidentComposerFocus } from '../../ai/residentComposerFocus'
import StoryboardShotTable from './StoryboardShotTable'
import { StoryboardShotCount, StoryboardWritingRows } from './StoryboardWritingPreview'
import { useStoryboardBeingWritten } from './storyboardWriting'
import { ACTIVE_PLAN_SOURCE, selectActiveStoryboardDesign } from './activeStoryboardDesign'
import {
  deriveAnchorCardRuntimes,
  deriveStoryboardBatch,
  deriveStoryboardRowRuntimes,
  type AnchorCardRuntime,
  type StoryboardRowRuntime,
} from './exec/storyboardRowStatus'
import {
  generateAnchorCard,
  generateShotFrame,
  generateShotRow,
  regenerateAnchorCard,
  regenerateShotRow,
  rerunShotRowWithFreshRefs,
  runStoryboardBatch,
  toggleNodeFrozen,
  type RowActionContext,
} from './exec/storyboardRowActions'
import { isStoryboardPlaced } from './exec/storyboardRowDrafts'
import { resolveStoryboardBatchPlanMode } from './exec/storyboardFrameActions'
import { StoryboardRowPricesProvider } from './StoryboardRowPricesProvider'
import { recoverNodeResult } from '../../generationCanvas/runner/recoverTaskActions'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import { runStoryboardAction, syncCanvasAutoReferences } from './exec/storyboardActionGuard'
import { canvasNodeToAssetRefs } from '../../assets/assetTypes'
import { AssetPreviewDialog } from '../../assets/AssetPreviewDialog'
import type { AssetRef } from '../../assets/assetTypes'
import { buildStoryboardPlaybackQueue, hiddenGeneratingCount, positionsForAnchorFilter, storyboardPlaybackSequence } from './storyboardDInteractions'
import { buildStoryboardReference, isStoryboardReference } from '../../ai/resident/residentReferences'
import StoryboardPlanStrategyPanel from './StoryboardPlanStrategyPanel'
import { resolveGeneratableGate, type StoryboardResolveClient } from './strategyGate'
import { useStoryboardStrategy } from './useStoryboardStrategy'
import { describeBlocker, describeIssue } from './strategyText'
import { storyboardShotId } from '../../generationCanvas/agent/storyboardStrategy'
import { FOCUS_GENERATION_NODE_EVENT } from '../../generationCanvas/nodes/nodeSizing'
import { getDesktopBridge } from '../../../desktop/bridge'

/**
 * 分镜方案编辑器（v5 B：执行面）。表 = 画布节点的表格表示版——行内/批量直接生成，
 * 节点作为副作用按需长到画布（画布=旁路视图）。「确认落画布」及其守卫已删（P1）：
 * 没有单向门，行状态/计数全部从「plan × 画布节点」实时 derive（exec/storyboardRowStatus）。
 * 执行只有 canvas runner 一条通路（exec/storyboardRowActions），spendConfirm/波次/undo 全沿用。
 */

/** 还没有方案时喂给执行计划 hook 的空方案（hook 顺序不能因方案有无而变；空方案 → idle，不发 IPC）。 */
const EMPTY_STRATEGY_PLAN: StoryboardPlan = { title: '', anchors: [], shots: [] }

export default function StoryboardPlanEditor({ projectId }: { projectId?: string | null }): JSX.Element | null {
  const { t } = useTranslation()
  const activeDesign = useWorkbenchStore(selectActiveStoryboardDesign)
  const writing = useStoryboardBeingWritten(activeDesign)
  const saved = activeDesign?.plan ?? null
  // 助手往起手式里写头几镜时，那两行空镜让位：这一刻它就是一份还没有镜头的方案，顺播、放入画布、生成都没有东西可动。
  const plan = React.useMemo(() => (saved && writing?.starting ? { ...saved, shots: [] } : saved), [saved, writing?.starting])
  const designId = activeDesign?.id ?? ''
  const designDocumentId = activeDesign?.documentId ?? ''
  // 整个编辑器唯一的写口：只收「怎么改」，落在此刻存着的那份上。`plan` 是画面用的，不拿它算要写回去的内容。
  const editPlan = React.useCallback<EditStoryboardPlan>(
    (edit) => useWorkbenchStore.getState().editStoryboardPlan({ documentId: designDocumentId, designId }, edit)?.plan ?? null,
    [designDocumentId, designId],
  )
  const setWorkspaceMode = useWorkbenchStore((s) => s.setWorkspaceMode)
  const setActiveStoryboardId = useWorkbenchStore((s) => s.setActiveStoryboardId)
  const activeDocumentId = useWorkbenchStore((s) => s.activeDocumentId)
  const setProjectAgentReferences = useWorkbenchStore((s) => s.setProjectAgentReferences)
  const canvasNodes = useGenerationCanvasStore(selectStableCanvasNodes)
  // 图片/视频模型清单各拉一次，按镜头种类传给镜行的模型选择器 + 参数控件（完整 option 供解析 archetype 参数）。
  const videoModelOptions = useModelOptionsState('video', 'any-published').options
  const imageModelOptions = useModelOptionsState('image', 'any-published').options
  // 行内/批量生成的重入闸（生成本身异步、确认卡在别处；按钮点两下不重复 materialize）。
  const actionKeys = React.useRef(new Set<string>())
  const [pendingActions, setPendingActions] = React.useState<ReadonlySet<string>>(new Set())
  const busy = pendingActions.has('table')
  // 表上报的「勾选 = 选中」镜（表是唯一 owner，这里只是页脚入口读的镜像，不另存一份选择）。
  const [actionFeedback, setActionFeedback] = React.useState<{ designId: string | null; message: string } | null>(null)
  const reportFailure = (message: string): void => {
    notify({ identity: `storyboard:${activeDocumentId}:${designId}`, reason: 'edit-action', level: 'inline', type: 'error', message,
      present: (value) => setActionFeedback({ designId, message: value }),
    })
  }
  // 放大预览：存 nodeId（不存快照），渲染时从画布节点现取结果——重生成后再开永远是最新图。
  const [previewNodeId, setPreviewNodeId] = React.useState<string | null>(null)
  const [filterAnchorId, setFilterAnchorId] = React.useState<string | null>(null)
  const storyboardRowFocus = useWorkbenchStore((state) => state.storyboardRowFocus)
  React.useEffect(() => {
    if (storyboardRowFocus?.designId === designId) setFilterAnchorId(null)
  }, [storyboardRowFocus, designId])
  const [playbackOpen, setPlaybackOpen] = React.useState(false)
  const [playbackRows, setPlaybackRows] = React.useState<StoryboardRowRuntime[] | null>(null)
  const [mentionPreviewAsset, setMentionPreviewAsset] = React.useState<AssetRef | null>(null)
  // 锚区两态（v6 §2.2）：一次切全部，不做逐张展开（那会多出"哪几张是展开的"这个状态）。
  const [anchorsExpanded, setAnchorsExpanded] = React.useState(false)
  const storyboardHistory = useWorkbenchStore((s) => (designId ? s.storyboardHistoryByDesignId[designId] : undefined))
  const { editorRef, lastEditorFocusRef, onFocusCapture, captureDeletedFocus } = useStoryboardDeletionFocus(plan)
  // 分镜页的滚动区：镜头表按它的视口只挂看得见的行（StoryboardShotTable 窗口化）。
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const appendRevealRef = React.useRef<(shotId: string) => void>(null)
  const currentTargetRef = React.useRef({ projectId, activeDocumentId, designId, plan })
  currentTargetRef.current = { projectId, activeDocumentId, designId, plan }
  const onUndoRedo = (event: React.KeyboardEvent<HTMLElement>): void => {
    const root = editorRef.current
    const key = event.key.toLowerCase()
    const isUndo = !event.shiftKey && key === 'z'
    const isRedo = (event.shiftKey && key === 'z') || (!event.shiftKey && event.ctrlKey && !event.metaKey && key === 'y')
    if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)
      || (!isUndo && !isRedo) || !plan
      || !root || root.offsetParent === null || !(event.target instanceof Node)
      || !(root.contains(event.target) || event.target === lastEditorFocusRef.current)
      || isCanvasTextEditingContext(event.target, document.activeElement)) return
    const store = useWorkbenchStore.getState()
    const stack = store.storyboardHistoryByDesignId[designId]
    if (isUndo && !stack?.past.length) return
    if (isRedo && !stack?.future.length) return
    event.preventDefault()
    try {
      if (isUndo) store.undoStoryboardPlan(designDocumentId, designId)
      else store.redoStoryboardPlan(designDocumentId, designId)
    } catch { reportFailure(t('storyboardEditor.exec.actionFailed')) }
  }

  const firstIssueLabel = (issue: PlanIssue): string => {
    if (issue.kind === 'anchor-not-consumable') return issue.correction
    switch (issue.kind) {
      case 'no-shots': return t('storyboardEditor.issue.noShots')
      case 'empty-shot-prompt': return t('storyboardEditor.issue.emptyPrompt', { index: issue.shotIndex })
      case 'anchor-no-name': return t('storyboardEditor.issue.anchorNoName')
    }
  }

  // 行执行态：plan × 画布节点的实时 derive（F2：组头/标题/footer 计数同一份，禁静态快照）。
  const rows = React.useMemo(
    () => (plan ? deriveStoryboardRowRuntimes({ plan, designId, imageModelOptions, videoModelOptions, nodes: canvasNodes, past: storyboardHistory?.past }) : []),
    [plan, designId, imageModelOptions, videoModelOptions, canvasNodes, storyboardHistory?.past],
  )
  const batch = React.useMemo(() => deriveStoryboardBatch(rows), [rows])
  // 参考卡执行态（B3 图卡）：与行同一份 derive（生成态 / 是否出图）。
  const anchorCards = React.useMemo(
    () => (plan ? deriveAnchorCardRuntimes({ plan, designId, nodes: canvasNodes, projectId }) : []),
    [plan, designId, canvasNodes, projectId],
  )

  // 自动引用（设计卡 §B，owner = `insertAutoMentions`，画布调同一个函数）：参考卡出图 → 提示词里出现它名字的镜头，
  // 在名字后面补一枚 @、参考框绑上这张图。只在「出图的那几张」变化时跑（含打开方案时补一次），
  // 用户打字时不跑——打着字突然冒出一枚芯片会抢光标；名字是之后才写进去的，用户自己 @ 一下即可。
  const readyAnchorSignature = anchorCards
    .filter((card) => card.node && card.visual && card.resultUrl && !card.generating)
    .map((card) => `${card.anchor.id}=${card.resultUrl}`)
    .join('|')
  const enabledKeyframeSignature = plan?.shots.filter(hasOpeningGeneratedFrame).map(stableShotId).join('|')
  React.useEffect(() => {
    // 只认出图签名、首帧启用状态与方案身份：方案由写口现取，每次编辑都不重跑；自动补 @ 不占创作者撤销栈。
    if (!readyAnchorSignature) return
    let live = true
    const editWithoutHistory: EditStoryboardPlan = (edit) =>
      useWorkbenchStore.getState().editStoryboardPlan({ documentId: designDocumentId, designId, recordHistory: false }, edit)?.plan ?? null
    void syncCanvasAutoReferences(designId, currentTargetRef.current.plan, editWithoutHistory, () => live)
    return () => { live = false }
  }, [readyAnchorSignature, enabledKeyframeSignature, designDocumentId, designId])

  React.useEffect(() => {
    const onMentionPreview = (event: Event): void => {
      const detail = (event as CustomEvent<{ url?: string; kind?: AssetRef['kind']; label?: string }>).detail
      const url = detail?.url?.trim()
      if (!url) return
      const matched = canvasNodes.find((node) => canvasNodeToAssetRefs(node).some((asset) => asset.renderUrl === url))
      if (matched) {
        setMentionPreviewAsset(null)
        setPreviewNodeId(matched.id)
        return
      }
      const kind = detail.kind === 'video' || detail.kind === 'audio' || detail.kind === 'model3d' ? detail.kind : 'image'
      setPreviewNodeId(null)
      setMentionPreviewAsset({ id: url, kind, name: detail.label || url, renderUrl: url, source: 'project', origin: { source: 'project', projectId: '', relativePath: '' } })
    }
    window.addEventListener('nomi:asset-mention-preview', onMentionPreview)
    return () => window.removeEventListener('nomi:asset-mention-preview', onMentionPreview)
  }, [canvasNodes])

  const visiblePositions = React.useMemo(() => positionsForAnchorFilter(plan ?? { title: '', anchors: [], shots: [] }, filterAnchorId), [filterAnchorId, plan])
  const visibleRows = React.useMemo(
    () => visiblePositions.map((position) => rows[position]).filter((row): row is StoryboardRowRuntime => Boolean(row)),
    [rows, visiblePositions],
  )
  const playbackQueue = React.useMemo(() => buildStoryboardPlaybackQueue(playbackRows ?? rows), [playbackRows, rows])
  const playbackSequence = React.useMemo(() => storyboardPlaybackSequence(playbackQueue, t), [playbackQueue, t])

  // 执行计划（Generation Strategy Resolver）：**查一次**，面板、行内警示、闸各取所需。
  // hook 必须在 `if (!plan) return null` 之前（React hook 顺序），所以没方案时喂空方案 → idle。
  const strategyClient = React.useMemo<StoryboardResolveClient | null>(
    () => getDesktopBridge()?.generationStrategy ?? null,
    [],
  )
  const strategyState = useStoryboardStrategy(plan ?? EMPTY_STRATEGY_PLAN, projectId, strategyClient)
  // 行内警示（D1，返工 7）：超上限 / 低于下限在**表格行上**就看得见，不用点开面板才知道。
  // 句子与面板同源（strategyText），行上只放最短的一句 + 完整理由挂 title。
  const durationWarnings = React.useMemo(() => {
    if (strategyState.status !== 'ready') return undefined
    const rendered = new Map<string, { kind: 'overflow' | 'underflow'; text: string; detail: string }>()
    for (const [shotId, warning] of strategyState.warnings) {
      rendered.set(shotId, {
        kind: warning.kind,
        text: warning.kind === 'overflow' ? t('storyboardEditor.strategy.rowOverflow') : t('storyboardEditor.strategy.rowUnderflow'),
        detail: describeIssue(t, warning.issue),
      })
    }
    return rendered
  }, [strategyState, t])

  if (!plan) return null

  const reservedShotIds = storyboardHistory?.past.length
    ? Array.from(new Set(storyboardHistory.past.flatMap((entry) => entry.before.shots.map(stableShotId))))
    : undefined
  const onAddShot = (): void => {
    const shot = editPlan(latest => addShot(latest, reservedShotIds))?.shots.at(-1)
    if (!shot) return
    setFilterAnchorId(null)
    appendRevealRef.current?.(stableShotId(shot))
  }

  const issues = validatePlan(plan).filter(issue => issue.kind !== 'anchor-not-consumable')
  // 刚建出来、一个字都还没写的空白起手式**不报错**（2026-09-21 真机截图：新建方案一落地，
  // 底栏立刻红着「2 处待处理」、两行也带红边）。那两条「提示词为空」说的是真的，但此刻它们
  // 不是「你做错了」，而是「你还没开始」——在用户动手之前先给一片红，是把起点说成了失败。
  // 拦截不变：`issues` 仍然拦住生成（下面的生成动作照读它），只是**不在这一刻冲他喊**。
  const untouched = isEmptyStoryboardPlan(plan)
  const visibleIssues = untouched || writing ? [] : issues
  const emptyPromptShots = new Set(visibleIssues.filter((i) => i.kind === 'empty-shot-prompt').map((i) => i.shotIndex))
  const noNameAnchorIds = new Set(visibleIssues.filter((i) => i.kind === 'anchor-no-name').map((i) => i.anchorId))

  // 批量与单行分别去重；输入和项目核对交给共享动作守卫。
  const runAction = async (action: (context: RowActionContext) => Promise<unknown>, shotIds = rows.map(row => stableShotId(row.shot)), rowKey?: string): Promise<void> => {
    await runStoryboardAction({ ...execCtx, projectId, shotIds, action,
      actionKey: rowKey ?? 'table', activeKeys: actionKeys.current, onPendingChange: setPendingActions,
      onStart: () => setActionFeedback(null),
      onFailure: error => reportFailure(error instanceof Error && error.message ? generationFailureActions(error.message).reason : t('storyboardEditor.exec.actionFailed')),
      unavailable: () => { throw new Error(t('storyboardEditor.exec.actionFailed')) },
    })
  }

  /**
   * 落画布/生成前的执行计划闸（D3 B 段，切片 4）：真正会 materialize 新节点的动作（单镜 / 多选 / 整批）
   * 先过 resolve——存在「原样生成即截断/无模型」的阻断（超上限未拆、低于下限未并、模型缺失）就拦下，
   * 给出第一条机器理由；效率合并（建议式）不拦。
   *
   * **作用域 = 本次真的要 materialize 的那些镜头**（返工 1）：resolve 照旧按整份方案算（合并建议
   * 依赖真实相邻关系），但判断只看 `shotIds`。第 7 镜超限拦不住单点第 3 镜——上一版把整份方案的
   * 任意一条阻断套在单镜生成上，用户会被一条与他无关的镜头挡住。
   *
   * resolve 通道不可用（无 bridge/能力核未起）→ fail-open 放行（生成合法性另有 main 侧契约钳值兜底；
   * 本闸是建议级拦截，不是安全边界）。
   */
  const resolveClient = (): StoryboardResolveClient | null => getDesktopBridge()?.generationStrategy ?? null
  const guardMaterialize = async (
    scope: readonly StoryboardRowRuntime[],
    action: (context: RowActionContext) => Promise<unknown>,
    rowKey?: string,
  ): Promise<void> => {
    await runAction(async context => {
      const shotIds = scope.map((runtime) => storyboardShotId(runtime.shot))
      const blocker = await resolveGeneratableGate(plan, projectId, resolveClient(), shotIds)
      if (blocker) {
        reportFailure(describeBlocker(t, blocker))
        return
      }
      await action(context)
    }, scope.map(row => stableShotId(row.shot)), rowKey)
  }

  const execCtx = { documentId: activeDocumentId, designId, plan }
  const onStoryboardShotSelect = (shot: StoryboardPlan['shots'][number]): void => {
    const reference = buildStoryboardReference(t('storyboardEditor.row.selectAria', { index: shot.index }), {documentId:activeDocumentId,designId,shot})
    setProjectAgentReferences((current) => [
      ...current.filter((item) => !isStoryboardReference(item)),
      reference,
    ])
  }
  const placed = isStoryboardPlaced(rows, anchorCards)
  const onPlaceOnCanvas = (): void => {
    if (placed) {
      flushSync(() => setWorkspaceMode('generation'))
      // 「查看画布」= 带我去看**这一批**落在哪儿，不是「打开第 1 镜开始改」。
      // 所以只跳不选（`select: false`）：选中第 1 镜会浮出它那张 composer，
      // 而 composer 比卡本身宽，正好盖住紧挨着的第 2 镜——用户点「查看」却看不见第二个。
      if (rows[0]) onLocateInCanvasRow(rows[0])
      return
    }
    void runAction(context => runStoryboardBatch(context, rows, { groupTitle: plan.title, placementOnly: true }))
  }
  const onLocateInCanvasRow = (runtime: StoryboardRowRuntime): void => {
    const nodeId = runtime.exec.node?.id
    if (nodeId) window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId, select: false } }))
  }
  const onGenerateRow = (runtime: StoryboardRowRuntime): void => {
    if (runtime.exec.status !== 'missing-required') void guardMaterialize([runtime], context => generateShotRow(context, runtime.shot, runtime.mode), `shot:${stableShotId(runtime.shot)}`)
  }
  const onGenerateFrameRow = (runtime: StoryboardRowRuntime, frameId: string): void => {
    void runAction(context => generateShotFrame(context, runtime.shot, frameId), [stableShotId(runtime.shot)], `shot:${stableShotId(runtime.shot)}:frame:${frameId}`)
  }
  const batchMode = resolveStoryboardBatchPlanMode(plan, designId, batch.runnable, t)
  const onRunBatch = (): void => {
    const running = batch.runnable
    void guardMaterialize(
      running,
      context => runStoryboardBatch(context, running, batchMode.firstFramesOnly ? { firstFramesOnly: true } : undefined),
    )
  }
  const onGenerateSelected = (selected: StoryboardRowRuntime[]): void => {
    const running = deriveStoryboardBatch(selected).runnable
    if (running.length === 0) return
    void guardMaterialize(running, (context) => runStoryboardBatch(context, running))
  }
  /**
   * 「交给 Agent 改」（§2.7）：把选中的镜头挂成常驻 Agent 的引用，用户接着用人话说要改什么。
   * 改表本身：软件里的助手走 `update_shots`，外部助手走 `patch_shots`。
   * 「就地预览 + 确认卡」的交互语义在 Agent 侧，本合同只保证入口可见。
   */
  const onAgentHandoff = (runtimes: StoryboardRowRuntime[]): void => {
    if (runtimes.length === 0) return
    setProjectAgentReferences((current) => [
      ...current.filter((item) => !isStoryboardReference(item)),
      ...runtimes.map((runtime) => buildStoryboardReference(
        t('storyboardEditor.row.selectAria', { index: runtime.shot.index }),
        {documentId:activeDocumentId,designId,shot:runtime.shot},
      )),
    ])
    useWorkbenchStore.getState().setProjectAgentDockCollapsed(false)
    requestResidentComposerFocus()
  }
  const onRegenerateRow = (runtime: StoryboardRowRuntime): void => {
    const node = runtime.exec.node
    if (node) void runAction(context => regenerateShotRow(context, runtime.shot, node, runtime.mode), [stableShotId(runtime.shot)], `shot:${stableShotId(runtime.shot)}`)
  }
  /**
   * 可找回行的**免费**续查：走画布同一条 `recoverNodeResult`（query IPC，不开新的一单、不弹花费确认）。
   * 刻意**不**包进 `runAction`——那一层是给付费执行用的（busy 闸 + 原地错误），而找回要轮询到十分钟，
   * 把整张表锁住十分钟是另一个 bug；节点自己会翻 running / 出片 / 退回可找回，行状态跟着 derive 回来。
   */
  const onRecoverRow = (runtime: StoryboardRowRuntime): void => {
    const node = runtime.exec.recoverableNode
    if (node) withProjectAction((project) => { void recoverNodeResult(node.id, project) })
  }
  // 锁定开关：同步写 meta（不花钱不确认）；状态经 derive 立刻回流行/组头/footer。
  const onToggleFrozenRow = (runtime: StoryboardRowRuntime): void => {
    if (runtime.exec.node) toggleNodeFrozen(runtime.exec.node.id)
  }
  // 参考已变「用新图重跑」：一键补跑（花钱确认照过；首帧行按波次连跑），绝不自动跑。
  const onRerunFreshRefsRow = (runtime: StoryboardRowRuntime): void => {
    void runAction(context => rerunShotRowWithFreshRefs(context, runtime.shot, runtime.exec, runtime.mode), [stableShotId(runtime.shot)], `shot:${stableShotId(runtime.shot)}`)
  }
  // 参考卡就地生成/重生成/锁定（B3）：同一执行通路；重生成后引用镜经「参考已变」提示补跑。
  const onGenerateAnchor = (runtime: AnchorCardRuntime): void => {
    void runAction(context => generateAnchorCard(context, runtime.anchor), [], `anchor:${runtime.anchor.id}`)
  }
  const onRegenerateAnchor = (runtime: AnchorCardRuntime): void => {
    const node = runtime.node
    if (!node) return onGenerateAnchor(runtime)
    void runAction(context => regenerateAnchorCard(context, runtime.anchor, node), [], `anchor:${runtime.anchor.id}`)
  }
  const onRecoverAnchor = (runtime: AnchorCardRuntime): void => {
    const node = runtime.node
    if (node) withProjectAction((project) => { void recoverNodeResult(node.id, project) })
  }
  const onToggleFrozenAnchor = (runtime: AnchorCardRuntime): void => {
    if (runtime.node) toggleNodeFrozen(runtime.node.id)
  }
  const onOpenPreviewRow = (runtime: StoryboardRowRuntime): void => {
    if (runtime.exec.node && runtime.exec.resultUrl) {
      setMentionPreviewAsset(null)
      setPreviewNodeId(runtime.exec.node.id)
    }
  }
  const onOpenPreviewAnchor = (runtime: AnchorCardRuntime): void => {
    const url = runtime.resultUrl
    if (!url) return
    if (runtime.node) {
      setMentionPreviewAsset(null)
      setPreviewNodeId(runtime.node.id)
      return
    }
    // 副本只看点击时这张原图，不能按 URL 反查到已换过主图的源节点。
    const target = parseNomiLocalAssetUrl(url)
    if (!target || target.projectId !== projectId) return
    setPreviewNodeId(null)
    setMentionPreviewAsset({ id: url, name: runtime.anchor.name, kind: 'image', renderUrl: url,
      source: 'project', origin: { source: 'project', ...target } })
  }
  const onStartPlayback = (selectedRows: StoryboardRowRuntime[] = rows): void => {
    if (selectedRows.length === 0) return
    setPlaybackRows(selectedRows)
    setPreviewNodeId(null)
    setPlaybackOpen(true)
  }
  const previewNode = previewNodeId ? canvasNodes.find((node) => node.id === previewNodeId) ?? null : null
  const previewAsset = previewNode ? canvasNodeToAssetRefs(previewNode)[0] ?? null : null
  // 不进批量的原因摘要（footer 写明原因，与批次判定同一份 derive）。
  const excludedReasons: string[] = []
  if (batch.excluded.missingRequired > 0) excludedReasons.push(t('storyboardEditor.footer.reasonMissing', { count: batch.excluded.missingRequired }))
  if (batch.excluded.generating > 0) excludedReasons.push(t('storyboardEditor.footer.reasonGenerating', { count: batch.excluded.generating }))
  if (batch.excluded.recoverable > 0) excludedReasons.push(t('storyboardEditor.footer.reasonRecoverable', { count: batch.excluded.recoverable }))
  if (batch.excluded.locked > 0) excludedReasons.push(t('storyboardEditor.footer.reasonFrozen', { count: batch.excluded.locked }))

  return (
    <section
      // `grid-cols-1` 不是装饰，是 W-03 的根因修法（2026-09-17 实测）：这张 grid 从来没写过列模板，
      // 于是浏览器给它一条**隐式 `auto` 列 = max-content**——最长的那一行（页脚 min-content 702px、
      // 批量条那句提示 max-content 795px）把整列撑到 707px，五个行块连同分镜表全被一起拉宽，
      // 再被这里的 `overflow-hidden` 从右边剪掉：1280 视口 + Agent 面板展开时 29–33 个叶子越界。
      // 表格自己的 min-content 只有 417px，完全装得下 —— 它是被撑的，不是撑人的那个。
      // `grid-cols-1` = `repeat(1, minmax(0,1fr))`，把列钉回容器宽，各行自己去 truncate / 滚动。
      className="relative w-full h-full min-h-0 grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] rounded-panel bg-workbench-surface-solid ring-1 ring-nomi-line-soft overflow-hidden"
      ref={editorRef}
      tabIndex={-1}
      onKeyDown={onUndoRedo}
      onFocusCapture={onFocusCapture}
      onBlurCapture={(event) => {
        if (!designId || !isCanvasTextEditingContext(event.target, event.target instanceof Element ? event.target : null)) return
        const next = event.relatedTarget
        if (!(next instanceof Node) || !(event.target instanceof Node) || !event.target.contains(next)) {
          useWorkbenchStore.getState().sealStoryboardHistory(designId)
        }
      }}
      data-storyboard-editor="true"
      data-storyboard-design={designId}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 min-h-12 px-4 py-1.5 border-b border-nomi-line" data-storyboard-plan-header="true">
        <div className="flex items-center gap-2 min-w-0 grow basis-40">
          <WorkbenchIconButton
            size="sm"
            className="shrink-0"
            icon={<IconArrowLeft aria-hidden />}
            label={t('storyboardEditor.backToCreation')}
            onClick={() => { setActiveStoryboardId(null); setWorkspaceMode('creation') }}
          />
          <input
            value={plan.title}
            onChange={(event) => { const title = event.target.value; editPlan(latest => updateTitle(latest, title)) }}
            aria-label={t('storyboardEditor.titleAria')}
            placeholder={t('storyboardEditor.titlePlaceholder')}
            className="min-w-0 max-w-[260px] text-ellipsis focus:text-clip text-title font-medium text-nomi-ink bg-transparent outline-none focus:bg-nomi-ink-05 rounded-nomi-sm px-1"
          />
          <StoryboardShotCount writing={writing} count={plan.shots.length} />
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          <WorkbenchButton size="sm" onClick={onAddShot} data-storyboard-add-shot="true">
            <IconPlus />
            {t('storyboardEditor.addShot')}
          </WorkbenchButton>
          <WorkbenchButton size="sm" disabled={busy || rows.length === 0} onClick={onPlaceOnCanvas} data-place-storyboard={designId}>
            {t(placed ? 'storyboardEditor.viewOnCanvas' : 'storyboardEditor.placeOnCanvas')}
          </WorkbenchButton>
          <StoryboardBatchButton label={batchMode.generateLabel} disabled={busy || batch.runnable.length === 0} onGenerate={onRunBatch} />
        </div>
      </header>

      {/* 分镜行按**这块**的可用宽度分档（容器查询），不按视口宽——Agent 面板开/关才是真正的变量，
          视口宽只是它的一个远因。`container-type:inline-size` 同时把"内容反过来撑宽容器"这条路堵死，
          于是上面那条 `grid-cols-1` 有了第二道保险。容器起名 `storyboard`，免得被别处的容器截胡。 */}
      <StoryboardRowPricesProvider documentId={activeDocumentId} designId={designId} plan={plan} rows={rows} cards={anchorCards}>
      <div ref={scrollRef} className="overflow-y-auto p-4 flex flex-col gap-4 [container-name:storyboard] [container-type:inline-size]" data-storyboard-scroll="true">
        {/* 执行计划审阅条（切片 3）：主进程同源 resolve 的合并/拆条建议 + 阻断问题，逐条采纳即改方案。
            同一份 resolve 结果还喂给表格行的行内警示（D1：摩擦在行上，提示就在行上）。 */}
        <StoryboardPlanStrategyPanel plan={plan} state={strategyState} onChange={editPlan} reservedShotIds={reservedShotIds} />
        <StoryboardAnchorZone
          // 正在写的参考卡只进收起条：它还不能改、不能生成。
          cards={writing && !anchorsExpanded ? [...anchorCards, ...writing.cards] : anchorCards}
          pendingActions={pendingActions}
          aspect={planDefaultAspect(plan)}
          imageModelOptions={imageModelOptions}
          noNameAnchorIds={noNameAnchorIds}
          filterAnchorId={filterAnchorId}
          expanded={anchorsExpanded}
          onToggleExpanded={setAnchorsExpanded}
          onUpdateAnchor={(anchorId, edit) => editPlan(latest => editAnchor(latest, anchorId, edit))}
          onChangeKind={(anchorId, kind) => editPlan(latest => changeAnchorKind(latest, anchorId, kind))}
          onRemoveAnchor={(anchorId) => editPlan(latest => removeAnchor(latest, anchorId))}
          onGenerateAnchor={onGenerateAnchor}
          onRegenerateAnchor={onRegenerateAnchor}
          onRecoverAnchor={onRecoverAnchor}
          onToggleFrozenAnchor={onToggleFrozenAnchor}
          onOpenPreviewAnchor={onOpenPreviewAnchor}
          onFilterByAnchor={(anchorId) => { if (plan.anchors.some((anchor) => anchor.id === anchorId)) setFilterAnchorId(anchorId) }}
          onAddAnchor={() => editPlan(latest => addAnchor(latest))?.anchors.at(-1)?.id}
        />

        <section>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <div className="text-body-sm font-medium text-nomi-ink-80">{t('storyboardEditor.storyboardHeading', { count: filterAnchorId ? visibleRows.length : plan.shots.length + (writing?.shots.length ?? 0) })}</div>
            <button
              type="button"
              onClick={() => onStartPlayback(rows)}
              disabled={rows.length === 0}
              aria-label={t('storyboardEditor.playback.aria')}
              data-storyboard-play-all="true"
              className="h-6 px-2.5 rounded-full border border-nomi-line text-caption text-nomi-ink-60 inline-flex items-center gap-1 hover:border-nomi-ink-30 hover:text-nomi-accent disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <IconPlayerPlay size={12} stroke={1.8} />
              {t('storyboardEditor.playback.start')}
            </button>
            <StoryboardFilmAspect plan={plan} imageModelOptions={imageModelOptions} videoModelOptions={videoModelOptions} onChange={edit => {
              const next = editPlan(edit)
              const aspect = next && planDefaultAspect(next)
              if (isPreviewAspectRatio(aspect)) useWorkbenchStore.getState().setCompositionAspect(aspect, 'storyboard')
              return next
            }} />
            <StoryboardFilmFirstFrameSwitch plan={plan} rows={rows} onChange={editPlan} />
          </div>
          {filterAnchorId ? (
            <StoryboardAnchorFilterBar
              anchorName={plan.anchors.find((candidate) => candidate.id === filterAnchorId)?.name ?? ''}
              visibleCount={visibleRows.length}
              hiddenGenerating={hiddenGeneratingCount(rows, visiblePositions)}
              onClear={() => setFilterAnchorId(null)}
            />
          ) : null}
          {filterAnchorId && visibleRows.length === 0 ? <div className="mb-2 text-caption text-nomi-ink-40">{t('storyboardEditor.filter.empty')}</div> : null}
          <div className="flex flex-col gap-2">
            {writing && plan.shots.length === 0 ? null : <StoryboardShotTable
              plan={plan}
              appendRevealRef={appendRevealRef}
              reservedShotIds={reservedShotIds}
              planSource={ACTIVE_PLAN_SOURCE}
              projectId={projectId}
              rows={rows}
              pendingActions={pendingActions}
              anchorCards={anchorCards}
              imageModelOptions={imageModelOptions}
              videoModelOptions={videoModelOptions}
              emptyPromptShots={emptyPromptShots}
              durationWarnings={durationWarnings}
              onChange={editPlan}
              onStoryboardShotSelect={onStoryboardShotSelect}
              onAgentHandoff={onAgentHandoff}
              onGenerateRow={onGenerateRow}
              onGenerateFrameRow={onGenerateFrameRow}
              onGenerateSelected={onGenerateSelected}
              onRegenerateRow={onRegenerateRow}
              onRecoverRow={onRecoverRow}
              onToggleFrozenRow={onToggleFrozenRow}
              onOpenPreviewRow={onOpenPreviewRow}
              onLocateInCanvasRow={onLocateInCanvasRow}
              onRerunFreshRefsRow={onRerunFreshRefsRow}
              onDeleteSelected={(selected) => {
                const current = currentTargetRef.current
                if (current.plan !== plan || current.projectId !== projectId || current.activeDocumentId !== activeDocumentId
                  || current.designId !== designId || !editorRef.current || editorRef.current.offsetParent === null) {
                  reportFailure(t('storyboardEditor.exec.actionFailed'))
                  return
                }
                try {
                  const ids = Array.from(new Set(selected.flatMap((runtime) => [
                    runtime.exec.node?.id,
                    runtime.exec.keyframeNode?.id,
                    ...Object.values(runtime.exec.frameStates ?? {}).map((state) => state.nodeId),
                  ]).filter((id): id is string => Boolean(id))))
                  const removed = selected.map(runtime => runtime.shot)
                  const deletion = deleteStoryboardRows(plan, removed, ids, useGenerationCanvasStore.getState())
                  captureDeletedFocus(editorRef.current)
                  useWorkbenchStore.getState().editStoryboardPlan(
                    { documentId: designDocumentId, designId, deletion: deletion.undo },
                    latest => withoutStoryboardRows(latest, removed),
                  )
                } catch { reportFailure(t('storyboardEditor.exec.actionFailed')) }
              }}
              onPlayGroup={onStartPlayback}
              filterAnchorId={filterAnchorId}
              scrollRef={scrollRef}
            />}
            {writing ? <StoryboardWritingRows writing={writing} plan={plan} /> : null}
          </div>
        </section>
      </div>
      </StoryboardRowPricesProvider>

      <StoryboardPlanEditorFooter
        done={batch.countByStatus.done + batch.countByStatus.locked}
        failed={batch.countByStatus.failed}
        progress={excludedReasons.length > 0 ? `${excludedReasons.join(t('storyboardEditor.footer.reasonSeparator'))}${t('storyboardEditor.footer.excludedSuffix')}` : ''}
        issueLabel={visibleIssues.length > 0 ? t('storyboardEditor.issuesSummary', { count: visibleIssues.length, issue: firstIssueLabel(visibleIssues[0]) }) : undefined}
        summary={batchMode.summary}
      />
      {/* 只占中间那一行：「回到对话」浮在镜头上面，不压底栏。 */}
      <NodePointerReturnDock surface="storyboard" className="row-start-2 row-end-3" />

      {actionFeedback?.designId === designId ? <p role="status" data-storyboard-action-feedback className="px-3 py-2 text-caption text-workbench-danger">{actionFeedback.message}</p> : null}

      {/* 放大预览：素材库同一 body-portal lightbox（NodeMediaPreviewDialog 挂画布容器在分镜页不可见）。 */}
      {playbackOpen && playbackSequence.length > 0 ? (
        <AssetPreviewDialog asset={playbackSequence[0].asset!} sequence={playbackSequence} onClose={() => { setPlaybackOpen(false); setPlaybackRows(null) }} />
      ) : previewAsset ? <AssetPreviewDialog asset={previewAsset} onClose={() => setPreviewNodeId(null)} /> : mentionPreviewAsset ? <AssetPreviewDialog asset={mentionPreviewAsset} onClose={() => setMentionPreviewAsset(null)} /> : null}
    </section>
  )
}
