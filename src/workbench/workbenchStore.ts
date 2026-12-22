import type { CategoryViewports } from '../../electron/shared/canvas/canvasViewports'
import type { LibraryPrompt } from './api/promptLibraryApi'
import { applyStoryboardPlanProjection } from './creation/storyboard/exec/applyStoryboardPlanProjection'
import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import { clampAssistantWidth } from './assistantWidthBounds'
import {
  addClipAtFrame,
  applyClipStartFrames,
  duplicateClipById,
  nudgeClipById,
  removeClipById,
  removeClipsByIds,
  detachClipsBySourceNodeIds,
  reattachClips,
  stashDetachedClips,
  takeDetachedClips,
  type DetachedClips,
  resizeClipEdge,
  setTimelineScale,
  splitClipAtFrame,
  updateClipsBySourceNodeId,
} from './timeline/timelineEdit'
import { applyRegeneratedResultToClip } from './generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationNodeResult } from './generationCanvas/model/generationCanvasTypes'
import {
  addTextClip,
  moveTextClip,
  removeTextClip,
  resizeTextClip,
  updateTextClipFont,
  updateTextClipText,
  updateTextClipTransform,
} from './timeline/timelineTextEdit'
import type { Vec2 } from './timeline/overlayTransform'
import {
  createDefaultComposition, normalizeComposition, resolveCompositionAspect,
  type CompositionQuality, type CompositionResolution,
} from './timeline/composition'
import type { TimelineClip, TimelineState, TimelineTextStyle, TimelineTrackType } from './timeline/timelineTypes'
import type { TimelineTransition } from './timeline/timelineTypes'
import { applyTimelineOperation } from './timeline/kernel/timelineKernel'
import { insertInOrder } from './timeline/kernel/timelineInsertInOrder'
import { resolveTimelineFitScale } from './timeline/timelineMath'
import { createTimelineHistory, type HistoryDirection } from './history/historyMiddleware'
import { normalizeWorkbenchDocument, type PreviewAspectRatio, type WorkbenchDocument } from './workbenchTypes'
import type { ComposerAttachment } from './ai/composer/composerAttachmentTypes'
import type { ProjectAgentDraftRecoveryState } from './ai/projectAgentDraftRecovery'
import { createWorkbenchDocumentSlice, type WorkbenchDocumentSlice } from './workbenchDocumentSlice'
import {
  cloneBuiltinCategories,
  createCustomCategory,
  createCustomCategoryId,
  isBuiltinCategoryId,
  normalizeCategories,
  DEFAULT_CATEGORY_ID,
  type ProjectCategory,
} from './project/projectCategories'
import { useGenerationCanvasStore } from './generationCanvas/store/generationCanvasStore'
import { DEFAULT_PROJECT_AGENT_APPROVAL_POLICY, type ProjectAgentApprovalPolicy } from '../../electron/shared/agentCapabilities/capabilityApprovalPolicy';
import { createEditingPanelLayoutSlice, type EditingPanelLayoutSlice } from './preview/editingPanelLayoutSlice'
import { createTimelineClipWritesSlice, type TimelineClipWritesSlice } from './timeline/timelineClipWritesSlice'
import { readDockCollapsed, writeDockCollapsed } from './generation/dockCollapsePrefs'
import { TIMELINE_PANEL_DEFAULT, clampTimelinePanelHeight } from './timeline/timelinePanelBounds'
import { registerTimelineReconciler } from './generationCanvas/store/canvasTimelineBridge'

/** 拖动中临时吸附辅助线（非持久化）。 */
type TimelineSnapGuide = { frame: number; label: string }

export const WORKSPACE_MODES = ['creation', 'storyboard', 'generation', 'preview'] as const

export type WorkspaceMode = (typeof WORKSPACE_MODES)[number]

export type PlayheadUpdateSource = 'seek' | 'playback'

export type GraphViewport = CategoryViewports[string] & { automatic?: true }

export type ProjectAgentReference = Readonly<{
  id: string
  label: string
  kind: 'document' | 'canvas' | 'preview' | 'timeline' | 'browser' | 'asset'
  /** Stable domain identity captured at send time (never a UI-only label). */
  value?: string
}>

type WorkbenchState = WorkbenchDocumentSlice & EditingPanelLayoutSlice & TimelineClipWritesSlice & ProjectAgentDraftRecoveryState & {
  persistRevision: number
  workspaceMode: WorkspaceMode
  /** 生成/预览区右侧助手侧栏宽度（px，可拖宽）。 */
  /** Phase E: which directory-tree category is currently selected */
  activeCategoryId: string
  /** 顶层分类列表（内置 5 + 用户自定义）。单一真相源，持久化随项目。 */
  categories: ProjectCategory[]
  /** Phase E: viewport (zoom + offset) per graph-canvas-type category */
  categoryViewports: Record<string, GraphViewport>
  setActiveCategoryId: (id: string) => void
  /** 读盘恢复整套分类（含自定义）。 */
  setCategories: (categories: unknown) => void
  /** 新建一个自定义顶层分类（通用外观），返回新分类供调用方进入行内改名。 */
  addCategory: (name?: string) => ProjectCategory | null
  /** 改自定义分类名（内置只读，忽略）。 */
  renameCategory: (id: string, name: string) => void
  /** 删自定义分类（内置不可删）：其下节点改派回「分镜」、子组解散，不丢节点。 */
  deleteCategory: (id: string) => void
  rememberCategoryViewport: (categoryId: string, viewport: GraphViewport) => void
  storyboardPlannerLauncher: ((displayPrompt?: string) => void) | null
  creationAiModeId: string
  /**
   * 手动锁定的 active skill（覆盖 mode 推导的 skillKey）。null = 自动（用创作模式默认）。
   * 只存 key（与恢复草稿时钉版本的 contentHash）——**不存名字**：名字由 `skillLabelForKey` 渲染时派生。
   */
  creationActiveSkill: { key: string; contentHash?: string } | null
  /**
   * 「请画布适应视图」一次性信号（nonce，仿 createCategoryNonce）。bump 一次 = 请生成画布平滑 fit 一次（并切到目标分类）。
   * **只许用户显式动作 bump**（2026-09-25 用户拍板「程序不再主动平移 / 缩放画布」）：以前落画布、导入、切图、
   * Agent 批量建卡都会 bump，那就是「画布自己动、找不到东西」。新东西落在屏外改由画布边缘提示指路。
   * 允许 bump 的调用处名单在 generationCanvas/components/canvasViewportMovers.structure.test.ts。
   */
  canvasFitNonce: number
  canvasFitCategoryId: string | null
  timeline: TimelineState
  timelinePlayheadFrame: number
  /** Monotonic epoch incremented only by explicit seeks (scrub/click/step/jump/restore), never by steady playback clock ticks. */
  timelinePlayheadSeekEpoch: number
  persistedTimelineScale: number
  /** 当前 timeline.scale 上一次是按哪个「时长 × 视口宽度」适配出来的（与 scale 同放一处，两个时间轴面板共读；'' = 还没适配过）。 */
  timelineFitKey: string
  timelinePlaying: boolean
  /** 多选：选中 clip id 集合（单一真相源）。单片工具取末位为 primary。 */
  selectedTimelineClipIds: string[]
  /** 选中的文字（字幕/标题卡）clip id。与媒体 clip 选择互斥，避免 Delete 歧义。 */
  selectedTextClipId: string
  /** 拖动中临时吸附辅助线（非持久化，停手即清） */
  timelineSnapGuide: TimelineSnapGuide | null
  /** 剪刀模式：进入后悬停片段出切点线、点击在光标处分割；平时点片段是选中。 */
  timelineSplitMode: boolean
  /** 生成页底部时间轴收起/展开（会话级 UI 态；节点「加入时间轴」成功后会展开它）。 */
  timelinePanelCollapsed: boolean
  setTimelinePanelCollapsed: (collapsed: boolean) => void
  /** 跨生成/预览共享的时间轴高度（会话级 UI 态，不写入项目）。 */
  timelinePanelHeight: number
  setTimelinePanelHeight: (height: number) => void
  setCompositionAspect: (aspect: PreviewAspectRatio, authority?: 'explicit' | 'storyboard') => void
  setCompositionResolution: (resolution: CompositionResolution) => void
  setCompositionQuality: (quality: CompositionQuality) => void
  timelineHistory: ReturnType<typeof createTimelineHistory>
  /** 删节点时摘下的 clip / 转场（按 sourceNodeId），撤销放回节点时凭它放回；会话内存，切项目即清。 */
  detachedTimelineClips: Record<string, DetachedClips>
  setTimelineSplitMode: (on: boolean) => void
  /** 把当前 timeline 压入撤销栈（变更生效前 / 拖拽手势首次移动时调）。 */
  captureTimelineUndo: () => symbol
  /** 弹出上一个 timeline 快照恢复（⌘Z）。 */
  undoTimeline: () => void
  /** 重做（⇧⌘Z）：把撤销掉的编辑再放回。 */
  redoTimeline: () => void
  setWorkspaceMode: (mode: unknown) => void
  setAssistantWidth: (width: number) => void
  setStoryboardPlannerLauncher: (launcher: ((displayPrompt?: string) => void) | null) => void
  setCreationAiModeId: (modeId: string) => void
  setCreationActiveSkill: (skill: { key: string; contentHash?: string } | null) => void
  /** 请生成画布平滑 fit 一次；可显式切到并绑定目标分类。 */
  requestCanvasFit: (categoryId?: string) => void
  /** Resident ProjectAgent composer state. Draft/attachments are ephemeral UI state, not Host history. */
  selectedLibraryPrompt: LibraryPrompt | null
  setSelectedLibraryPrompt: (prompt: LibraryPrompt | null) => void
  projectAgentDraft: string
  projectAgentDraftRevision: number
  projectAgentAttachments: ComposerAttachment[]
  /** Composer-only references. Host remains the sole owner of durable context/history. */
  projectAgentReferences: ProjectAgentReference[]
  /**
   * 授权只有**一根**面板轴：审批与花费策略。工作方式三档（Ask / 编辑选中 / Agent）
   * 于 2026-09-06 拍板 ① 从界面上删除——范围由 composer 的「选中」chip 决定，不再是一个模式。
   * `ProjectAgentWorkMode` 这根轴仍在宿主合同里、仍被宿主执行（`projectAgentWorkModeDecision`），
   * 只是渲染层不再挑它，一律走它自己的默认值 `agent`。所以合同那句
   * 「Changing the work mode never widens approval」照旧成立：我们一根轴都没动。
   */
  projectAgentApprovalPolicy: ProjectAgentApprovalPolicy
  setProjectAgentDraft: (draft: string) => void
  setProjectAgentAttachments: (attachments: ComposerAttachment[] | ((attachments: ComposerAttachment[]) => ComposerAttachment[])) => void
  setProjectAgentReferences: (references: ProjectAgentReference[] | ((references: ProjectAgentReference[]) => ProjectAgentReference[])) => void
  setProjectAgentApprovalPolicy: (policy: ProjectAgentApprovalPolicy) => void
  setTimeline: (timeline: TimelineState) => void
  restoreProjectWorkbenchState: (payload: { workbenchDocument: WorkbenchDocument; timeline: TimelineState }) => void
  setTimelinePlaying: (playing: boolean) => void
  addTimelineClipAtFrame: (clip: TimelineClip, trackType: TimelineTrackType, startFrame: number) => void
  /** 单片拖动：永远从手势开始时的时间轴出发走内核「按序插入」，被推开的片段回拖时复位。拖动中不落盘，松手由 commitTimelineClipDrag 落盘一次。 */
  dragTimelineClipTo: (base: TimelineState, clipId: string, desiredStart: number) => void
  /** 成组移动多选 clip（外部传期望绝对起点）。拖动中 commit:false，松手 commit:true 落盘。 */
  moveTimelineClips: (positions: Record<string, number>, options?: { commit?: boolean }) => void
  setTimelineSnapGuide: (guide: TimelineSnapGuide | null) => void
  removeTimelineClip: (clipId: string) => void
  removeSelectedTimelineClips: () => void
  removeTimelineClips: (clipIds: string[], ripple?: boolean) => void
  // 一条或一批转场。整批走同一次 set，一次 ⌘Z 全撤（「套用到所有接缝」靠这条）。
  setTimelineTransition: (transition: TimelineTransition | readonly TimelineTransition[]) => void
  removeTimelineTransition: (fromClipId: string, toClipId: string) => void
  setTimelineTrackMuted: (trackId: string, muted: boolean) => void
  /**
   * 删画布节点后的时间轴对账：移除所有引用这些 sourceNodeId 的 clip。
   * 由 canvasNodeActions 的 deleteNode/deleteSelectedNodes 删完节点后调用（跨 store 最小耦合）。
   */
  reconcileTimelineForDeletedNodes: (nodeIds: readonly string[]) => void
  /** 节点被放回画布（撤销 / 重做 / 补偿）后的对账，与删除对称：把当初摘下的 clip 与转场放回原轨。 */
  reconcileTimelineForRestoredNodes: (nodeIds: readonly string[]) => void
  /**
   * 节点产物更新后的时间轴回填闸（C0，与删除对账对称）：把引用该 nodeId 的所有 clip
   * 换成新产物——位置不变（startFrame 不动）、URL 走 providerUrl 优先、trim 越界夹取。
   * 由 in-place 重生成完成后调用（见 generationRunController）。
   */
  reconcileTimelineForUpdatedNodes: (nodeId: string, result: GenerationNodeResult | null) => void
  resizeTimelineClip: (clipId: string, edge: 'left' | 'right', deltaFrame: number) => void
  splitTimelineClip: (clipId: string, frame: number) => void
  duplicateTimelineClip: (clipId: string) => void
  nudgeTimelineClip: (clipId: string, deltaFrame: number) => void
  /** additive(shift/⌘)：在集合中切换；否则替换为单选。 */
  selectTimelineClip: (clipId: string, options?: { additive?: boolean }) => void
  deselectTimelineItem: (id: string, kind: 'media' | 'text', isCurrent: () => boolean) => void
  setTimelineSelection: (clipIds: string[]) => void
  setTimelinePlayhead: (frame: number, source?: PlayheadUpdateSource) => void
  setTimelineZoom: (scale: number, source?: 'user' | 'viewport') => void
  /** 按面板自己的时长与视口宽度适配：与 timelineFitKey 一致就跳过；宽度 / 时长不是正数（面板隐藏）不写。 */
  fitTimelineToViewport: (durationFrame: number, viewportWidth: number) => void
  restoreTimeline: (timeline: unknown) => void
  /** 文字轨（字幕/标题卡）。在 playhead 处加一条，选中并返回 id。 */
  addTimelineTextClip: (style: TimelineTextStyle, startFrame: number) => string
  updateTimelineTextClip: (id: string, text: string) => void
  /** 拖动中传 commit:false 不落盘，松手 commit:true 落盘一次。 */
  moveTimelineTextClip: (id: string, startFrame: number, options?: { commit?: boolean }) => void
  resizeTimelineTextClip: (id: string, edge: 'left' | 'right', frame: number, options?: { commit?: boolean }) => void
  removeTimelineTextClip: (id: string) => void
  selectTimelineTextClip: (id: string) => void
  /** 画面内自由拖动/缩放：position(归一化中心)/scale。拖动中 commit:false 不落盘，松手 commit:true。 */
  updateTimelineTextClipTransform: (id: string, patch: { position?: Vec2; scale?: number }, options?: { commit?: boolean }) => void
  /** 文字 clip 换字体（id，见 textFonts.ts）。 */
  updateTimelineTextClipFont: (id: string, fontId: string) => void
}
export function isWorkspaceMode(value: unknown): value is WorkspaceMode {
  return typeof value === 'string' && WORKSPACE_MODES.includes(value as WorkspaceMode)
}

function snapshotTimelineWithPlayhead(state: { timeline: TimelineState; timelinePlayheadFrame: number }): TimelineState {
  return state.timeline.playheadFrame === state.timelinePlayheadFrame
    ? state.timeline
    : { ...state.timeline, playheadFrame: state.timelinePlayheadFrame }
}

function recordTimelineChange(
  state: { timeline: TimelineState; timelinePlayheadFrame: number; timelineHistory: ReturnType<typeof createTimelineHistory> },
  next: TimelineState,
): TimelineState {
  const before = snapshotTimelineWithPlayhead(state)
  const after = next.playheadFrame === state.timelinePlayheadFrame ? next : { ...next, playheadFrame: state.timelinePlayheadFrame }
  state.timelineHistory.record(before, after)
  return after
}

function travelTimeline(state: WorkbenchState, direction: HistoryDirection): Partial<WorkbenchState> {
  const traveled = state.timelineHistory.travel(snapshotTimelineWithPlayhead(state), direction)
  if (!traveled) return state
  const timeline = resolveCompositionAspect({ kind: 'travel', current: state.timeline, traveled })
  const liveIds = new Set(timeline.tracks.flatMap(track => track.clips.map(clip => clip.id)))
  return {
    timeline,
    timelinePlayheadFrame: timeline.playheadFrame,
    timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
    selectedTimelineClipIds: state.selectedTimelineClipIds.filter(id => liveIds.has(id)),
    selectedTextClipId: timeline.textClips.some(clip => clip.id === state.selectedTextClipId) ? state.selectedTextClipId : '',
    timelinePlaying: false,
    persistRevision: state.persistRevision + 1,
  }
}

function projectTimeline(timeline: TimelineState) {
  return { timeline, timelinePlayheadFrame: timeline.playheadFrame, persistedTimelineScale: timeline.scale }
}

export const useWorkbenchStore = create<WorkbenchState>()(subscribeWithSelector((set, get, store) => ({
  ...createWorkbenchDocumentSlice(set, get, store, design => applyStoryboardPlanProjection(
    () => get().storyboardDesignsByDocumentId[design.documentId]?.find(current => current.id === design.id),
    useGenerationCanvasStore.getState,
  )),
  persistRevision: 0,
  workspaceMode: 'generation',
  activeCategoryId: 'shots',
  categories: cloneBuiltinCategories(),
  categoryViewports: {},
  setActiveCategoryId: (id) => {
    if (typeof id !== 'string' || !id.trim()) return
    set({ activeCategoryId: id })
  },
  setCategories: (categories) => {
    set({ categories: normalizeCategories(categories) })
  },
  addCategory: (name) => {
    const current = get().categories
    const id = createCustomCategoryId(current.map((c) => c.id))
    const order = current.reduce((max, c) => Math.max(max, c.order), 0) + 1
    const category = createCustomCategory({ id, name: (name || '').trim() || '新分组', order })
    set((state) => ({
      categories: [...state.categories, category],
      persistRevision: state.persistRevision + 1,
    }))
    return category
  },
  renameCategory: (id, name) => {
    const trimmed = (name || '').trim()
    if (!trimmed || isBuiltinCategoryId(id)) return // 空名或内置 → 忽略
    set((state) => {
      if (!state.categories.some((c) => c.id === id && !c.isBuiltin)) return state
      return {
        categories: state.categories.map((c) => (c.id === id ? { ...c, name: trimmed } : c)),
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  deleteCategory: (id) => {
    if (isBuiltinCategoryId(id)) return // 内置不可删
    if (!get().categories.some((c) => c.id === id && !c.isBuiltin)) return
    // 节点回家：其下节点改派回「分镜」，子组解散（保留节点）——用户拍板「节点回家」。
    const canvas = useGenerationCanvasStore.getState()
    canvas.nodes
      .filter((n) => (n.categoryId || DEFAULT_CATEGORY_ID) === id)
      .forEach((n) => canvas.reassignNodeCategory(n.id, DEFAULT_CATEGORY_ID))
    canvas.groups
      .filter((g) => g.categoryId === id)
      .forEach((g) => canvas.deleteGroup(g.id, false))
    set((state) => ({
      categories: state.categories.filter((c) => c.id !== id),
      activeCategoryId: state.activeCategoryId === id ? DEFAULT_CATEGORY_ID : state.activeCategoryId,
      persistRevision: state.persistRevision + 1,
    }))
  },
  rememberCategoryViewport: (categoryId, viewport) => {
    if (!categoryId) return
    set((state) => ({
      categoryViewports: {
        ...state.categoryViewports,
        [categoryId]: viewport,
      },
    }))
  },
  storyboardPlannerLauncher: null,
  creationAiModeId: 'general',
  creationActiveSkill: null,
  canvasFitNonce: 0,
  canvasFitCategoryId: null,
  selectedLibraryPrompt: null,
  setSelectedLibraryPrompt: (selectedLibraryPrompt) => set(state => ({ selectedLibraryPrompt, creationActiveSkill: null,
    projectAgentDraftRevision: state.projectAgentDraftRevision + 1,
    projectAgentDraftIntent: state.projectAgentDraftIntent ? { ...state.projectAgentDraftIntent, systemPrompt: undefined } : null })),
  projectAgentDraft: '',
  projectAgentDraftRevision: 0,
  projectAgentRecoveredDrafts: [], projectAgentDraftIntent: null, projectAgentDraftDisplayText: null, projectAgentAdmissionId: null,
  projectAgentAttachments: [],
  projectAgentReferences: [],
  projectAgentApprovalPolicy: DEFAULT_PROJECT_AGENT_APPROVAL_POLICY,
  setProjectAgentDraft: (projectAgentDraft) => set(state => ({ projectAgentDraft, projectAgentDraftDisplayText: null,
    ...(!projectAgentDraft.trim() ? { projectAgentDraftIntent: null } : {}), projectAgentDraftRevision: state.projectAgentDraftRevision + 1 })),
  setProjectAgentAttachments: (attachments) => set((state) => ({
    projectAgentDraftRevision: state.projectAgentDraftRevision + 1,
    projectAgentAttachments: typeof attachments === 'function' ? attachments(state.projectAgentAttachments) : attachments,
  })),
  setProjectAgentReferences: (references) => set((state) => ({
    projectAgentDraftRevision: state.projectAgentDraftRevision + 1,
    projectAgentReferences: typeof references === 'function' ? references(state.projectAgentReferences) : references,
  })),
  setProjectAgentApprovalPolicy: (projectAgentApprovalPolicy) => set({ projectAgentApprovalPolicy: Object.freeze({ mode: projectAgentApprovalPolicy.mode }) }),
  ...projectTimeline(createDefaultComposition()),
  timelineFitKey: '',
  timelinePlayheadSeekEpoch: 0,
  timelinePlaying: false,
  selectedTimelineClipIds: [],
  selectedTextClipId: '',
  timelineSnapGuide: null,
  timelineSplitMode: false,
  // 默认折叠以保持最小窗口的 composer 可用空间；用户仍可拖拽展开。
  timelinePanelCollapsed: readDockCollapsed('timelinePanel'),
  setTimelinePanelCollapsed: (collapsed) => {
    writeDockCollapsed('timelinePanel', Boolean(collapsed))
    set({ timelinePanelCollapsed: Boolean(collapsed) })
  },
  timelinePanelHeight: TIMELINE_PANEL_DEFAULT,
  setTimelinePanelHeight: (height) => set({ timelinePanelHeight: clampTimelinePanelHeight(height) }),
  ...createEditingPanelLayoutSlice(set, get, store),
  timelineHistory: createTimelineHistory(),
  detachedTimelineClips: {},
  setWorkspaceMode: (mode) => {
    if (!isWorkspaceMode(mode)) return
    set({ workspaceMode: mode })
  },
  // 只有人亲手拖 / 按键走这扇门（AssistantPane），上限按当下视口算、手柄跟手；别的写入口经 clampEditingPanelLayout 不读窗口。
  // 视口从 store 里读不到，只能问 window；非 DOM 环境（单测、node）落回 0 → `assistantWidthMaxFor` 报满上限。
  setAssistantWidth: (width) => get().syncEditingPanelSize({
    assistantWidth: clampAssistantWidth(width, typeof window === 'undefined' ? 0 : window.innerWidth),
  }),
  setStoryboardPlannerLauncher: (storyboardPlannerLauncher) => set({ storyboardPlannerLauncher }),
  setCreationAiModeId: (creationAiModeId) => {
    set({ creationAiModeId })
  },
  setCreationActiveSkill: (creationActiveSkill) => {
    set(state => ({ creationActiveSkill, selectedLibraryPrompt: null,
      projectAgentDraftRevision: state.projectAgentDraftRevision + 1,
      projectAgentDraftIntent: state.projectAgentDraftIntent ? { ...state.projectAgentDraftIntent, systemPrompt: undefined } : null }))
  },
  requestCanvasFit: (categoryId) => {
    // 一次性信号：目标分类与 nonce 原子更新。显式目标立即切过去，延迟消费时若用户又手动切走则跳过。
    set((state) => {
      const target = typeof categoryId === 'string' && categoryId.trim() ? categoryId.trim() : state.activeCategoryId
      return { activeCategoryId: target, canvasFitCategoryId: target, canvasFitNonce: state.canvasFitNonce + 1 }
    })
  },
  // Project hydration is a read. Only edits to the restored composition mark it dirty.
  setTimeline: (timeline) => set(state => ({
    ...projectTimeline(normalizeComposition(timeline)),
    timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
  })),
  restoreProjectWorkbenchState: ({ workbenchDocument, timeline }) => {
    // 兼容旧调用方：单文档包装成集合。activeDocumentId 指向它。
    const doc = normalizeWorkbenchDocument(workbenchDocument)
    set((state) => ({
      workbenchDocuments: [doc],
      activeDocumentId: doc.id,
      storyboardDesignsByDocumentId: {},
      activeStoryboardId: null,
      ...projectTimeline(normalizeComposition(timeline)),
      timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
      timelinePlaying: false,
      selectedTimelineClipIds: [],
      timelineSnapGuide: null,
    }))
  },
  setTimelinePlaying: (timelinePlaying) => {
    set({ timelinePlaying: Boolean(timelinePlaying) })
  },
  setCompositionAspect: (aspectRatio, kind = 'explicit') => set(state => {
    const timeline = resolveCompositionAspect({ kind, current: state.timeline, aspectRatio })
    return timeline === state.timeline ? state : { timeline, persistRevision: state.persistRevision + 1 }
  }),
  setCompositionResolution: resolution => set(state => state.timeline.resolution === resolution ? state
    : { timeline: { ...state.timeline, resolution }, persistRevision: state.persistRevision + 1 }),
  setCompositionQuality: quality => set(state => state.timeline.quality === quality ? state
    : { timeline: { ...state.timeline, quality }, persistRevision: state.persistRevision + 1 }),
  addTimelineClipAtFrame: (clip, trackType, startFrame) => {
    set((state) => {
      const nextTimeline = addClipAtFrame(state.timeline, clip, trackType, startFrame)
      const inserted = nextTimeline !== state.timeline
        && nextTimeline.tracks.some((track) => track.clips.some((current) => current.id === clip.id))
      if (!inserted) return state
      const next = resolveCompositionAspect({ kind: 'visual-commit', previous: state.timeline, next: nextTimeline })
      return {
        timeline: recordTimelineChange(state, next),
        selectedTimelineClipIds: [clip.id],
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  dragTimelineClipTo: (base, clipId, desiredStart) => {
    set((state) => {
      const result = insertInOrder(base, clipId, Math.max(0, Math.floor(desiredStart)))
      if (!result.ok) return state
      return { timeline: { ...result.timeline, playheadFrame: state.timeline.playheadFrame }, selectedTimelineClipIds: [clipId] }
    })
  },
  moveTimelineClips: (positions, options) => {
    const commit = options?.commit !== false
    set((state) => {
      const nextTimeline = applyClipStartFrames(state.timeline, positions)
      const changed = nextTimeline !== state.timeline
      return {
        timeline: nextTimeline,
        persistRevision: commit && changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  setTimelineSnapGuide: (guide) => {
    set({ timelineSnapGuide: guide })
  },
  setTimelineSplitMode: (on) => {
    set({ timelineSplitMode: Boolean(on) })
  },
  captureTimelineUndo: () => {
    const state = get()
    const token = state.timelineHistory.capture(snapshotTimelineWithPlayhead(state))
    set({})
    return token
  },
  undoTimeline: () => set(state => travelTimeline(state, 'undo')),
  redoTimeline: () => set(state => travelTimeline(state, 'redo')),
  removeTimelineClip: (clipId) => {
    set((state) => {
      const id = String(clipId || '').trim()
      const hasClip = state.timeline.tracks.some((track) => track.clips.some((clip) => clip.id === id))
      return {
        timeline: hasClip ? removeClipById(state.timeline, id) : state.timeline,
        selectedTimelineClipIds: state.selectedTimelineClipIds.filter((current) => current !== id),
        timelinePlaying: false,
        persistRevision: hasClip ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  removeSelectedTimelineClips: () => {
    set((state) => {
      const ids = state.selectedTimelineClipIds
      if (ids.length === 0) return state
      const nextTimeline = removeClipsByIds(state.timeline, ids)
      const changed = nextTimeline !== state.timeline
      const timeline = changed ? recordTimelineChange(state, nextTimeline) : state.timeline
      return {
        timeline,
        selectedTimelineClipIds: [],
        timelinePlaying: false,
        persistRevision: changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  removeTimelineClips: (clipIds, ripple = false) => {
    set((state) => {
      const ids = Array.from(new Set(clipIds.map((id) => String(id).trim()).filter(Boolean)))
      if (ids.length === 0) return state
      const result = applyTimelineOperation(state.timeline, { kind: 'remove', clipIds: ids, ripple })
      if (!result.ok || !result.diff.changed) return state
      return {
        timeline: recordTimelineChange(state, result.timeline),
        selectedTimelineClipIds: [],
        timelinePlaying: false,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  setTimelineTransition: (transition) => {
    set((state) => {
      const transitions = [...(state.timeline.transitions ?? [])]
      for (const entry of Array.isArray(transition) ? transition : [transition as TimelineTransition]) {
        const index = transitions.findIndex((item) => item.fromClipId === entry.fromClipId && item.toClipId === entry.toClipId)
        if (index >= 0) transitions[index] = entry
        else transitions.push(entry)
      }
      if (JSON.stringify(transitions) === JSON.stringify(state.timeline.transitions ?? [])) return state
      return {
        timeline: recordTimelineChange(state, { ...state.timeline, transitions }),
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  removeTimelineTransition: (fromClipId, toClipId) => {
    set((state) => {
      const transitions = state.timeline.transitions ?? []
      const next = transitions.filter((item) => item.fromClipId !== fromClipId || item.toClipId !== toClipId)
      if (next.length === transitions.length) return state
      return {
        timeline: recordTimelineChange(state, { ...state.timeline, transitions: next }),
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  setTimelineTrackMuted: (trackId, muted) => {
    set((state) => {
      const track = state.timeline.tracks.find((item) => item.id === trackId)
      if (!track || track.type === 'image' || track.clips.length === 0) return state
      const tracks = state.timeline.tracks.map((item) => item.id === trackId
        ? { ...item, clips: item.clips.map((clip) => ({ ...clip, audio: { ...clip.audio, muted } })) }
        : item)
      return {
        timeline: recordTimelineChange(state, { ...state.timeline, tracks }),
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  reconcileTimelineForDeletedNodes: (nodeIds) => {
    set((state) => {
      const { timeline: nextTimeline, detached } = detachClipsBySourceNodeIds(state.timeline, nodeIds)
      if (!detached) return state // 无悬空 clip → 不动、不触发自动保存
      // 被移除的 clip 可能正被选中/正在播 → 一并收口，避免选区指向已删 clip
      const liveClipIds = new Set(nextTimeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id)))
      return {
        timeline: nextTimeline,
        detachedTimelineClips: stashDetachedClips(state.detachedTimelineClips, detached),
        selectedTimelineClipIds: state.selectedTimelineClipIds.filter((id) => liveClipIds.has(id)),
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  reconcileTimelineForRestoredNodes: (nodeIds) => {
    set((state) => {
      const taken = takeDetachedClips(state.detachedTimelineClips, nodeIds)
      if (!taken) return state
      const timeline = reattachClips(state.timeline, taken.detached)
      return { timeline, detachedTimelineClips: taken.remaining, persistRevision: state.persistRevision + (timeline === state.timeline ? 0 : 1) }
    })
  },
  reconcileTimelineForUpdatedNodes: (nodeId, result) => {
    set((state) => {
      const id = String(nodeId || '').trim()
      if (!id) return state
      const nextTimeline = updateClipsBySourceNodeId(state.timeline, id, (clip) =>
        applyRegeneratedResultToClip(clip, result, state.timeline.fps),
      )
      if (nextTimeline === state.timeline) return state // 无引用该节点的 clip → 不动、不触发自动保存
      return {
        timeline: nextTimeline,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  resizeTimelineClip: (clipId, edge, deltaFrame) => {
    set((state) => {
      const nextTimeline = resizeClipEdge(state.timeline, clipId, edge, deltaFrame)
      return {
        timeline: nextTimeline,
        selectedTimelineClipIds: [String(clipId || '').trim()].filter(Boolean),
        persistRevision: nextTimeline !== state.timeline ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  splitTimelineClip: (clipId, frame) => {
    set((state) => {
      const nextTimeline = splitClipAtFrame(state.timeline, clipId, frame)
      const changed = nextTimeline !== state.timeline
      const timeline = changed ? recordTimelineChange(state, nextTimeline) : state.timeline
      return {
        timeline,
        selectedTimelineClipIds: [String(clipId || '').trim()].filter(Boolean),
        persistRevision: changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  duplicateTimelineClip: (clipId) => {
    set((state) => {
      const nextTimeline = duplicateClipById(state.timeline, clipId)
      const changed = nextTimeline !== state.timeline
      const timeline = changed ? recordTimelineChange(state, nextTimeline) : state.timeline
      return {
        timeline,
        selectedTimelineClipIds: [String(clipId || '').trim()].filter(Boolean),
        persistRevision: changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  nudgeTimelineClip: (clipId, deltaFrame) => {
    set((state) => {
      const nextTimeline = nudgeClipById(state.timeline, clipId, deltaFrame)
      const changed = nextTimeline !== state.timeline
      const timeline = changed ? recordTimelineChange(state, nextTimeline) : state.timeline
      return {
        timeline,
        selectedTimelineClipIds: [String(clipId || '').trim()].filter(Boolean),
        persistRevision: changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  selectTimelineClip: (clipId, options) => {
    const id = String(clipId || '').trim()
    if (!id) return
    set((state) => {
      if (options?.additive) {
        const exists = state.selectedTimelineClipIds.includes(id)
        return {
          selectedTimelineClipIds: exists
            ? state.selectedTimelineClipIds.filter((current) => current !== id)
            : [...state.selectedTimelineClipIds, id],
          selectedTextClipId: '',
        }
      }
      return { selectedTimelineClipIds: [id], selectedTextClipId: '' }
    })
  },
  deselectTimelineItem: (id, kind, isCurrent) => set(state => {
    if (!isCurrent()) return state
    if (kind === 'text') return state.selectedTextClipId === id ? { selectedTextClipId: '' } : state
    return state.selectedTimelineClipIds.includes(id)
      ? { selectedTimelineClipIds: state.selectedTimelineClipIds.filter(current => current !== id) } : state
  }),
  setTimelineSelection: (clipIds) => {
    const ids = Array.from(new Set((clipIds || []).map((id) => String(id || '').trim()).filter(Boolean)))
    set({ selectedTimelineClipIds: ids, selectedTextClipId: '' })
  },
  setTimelinePlayhead: (frame, source = 'seek') => {
    const next = Math.max(0, Number.isFinite(frame) ? Math.floor(frame) : 0)
    set((state) => {
      if (state.timelinePlayheadFrame === next) return state
      return source === 'playback'
        ? { timelinePlayheadFrame: next }
        : { timelinePlayheadFrame: next, timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1 }
    })
  },
  setTimelineZoom: (scale, source = 'user') => {
    set((state) => {
      const timeline = setTimelineScale(state.timeline, scale)
      if (source === 'viewport' || timeline.scale === state.persistedTimelineScale) return { timeline }
      return { ...projectTimeline(timeline), persistRevision: state.persistRevision + 1 }
    })
  },
  fitTimelineToViewport: (durationFrame, viewportWidth) => {
    if (durationFrame <= 0 || viewportWidth <= 0) return
    const key = `${durationFrame}x${viewportWidth}`
    set((state) => (state.timelineFitKey === key
      ? state
      : { timeline: setTimelineScale(state.timeline, resolveTimelineFitScale(durationFrame, viewportWidth)), timelineFitKey: key }))
  },
  restoreTimeline: (timeline) => {
    set((state) => ({
      ...projectTimeline(normalizeComposition(timeline)),
      timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
      persistRevision: state.persistRevision + 1,
    }))
  },
  addTimelineTextClip: (style, startFrame) => {
    const { timeline, id } = addTextClip(get().timeline, style, startFrame)
    set((state) => ({
      timeline: recordTimelineChange(state, timeline),
      selectedTextClipId: id,
      selectedTimelineClipIds: [],
      persistRevision: state.persistRevision + 1,
    }))
    return id
  },
  updateTimelineTextClip: (id, text) => {
    set((state) => {
      const next = updateTextClipText(state.timeline, id, text)
      if (next === state.timeline) return state
      return { timeline: recordTimelineChange(state, next), persistRevision: state.persistRevision + 1 }
    })
  },
  moveTimelineTextClip: (id, startFrame, options) => {
    const commit = options?.commit !== false
    set((state) => {
      const next = moveTextClip(state.timeline, id, startFrame)
      const changed = next !== state.timeline
      return {
        timeline: next,
        selectedTextClipId: String(id || '').trim(),
        selectedTimelineClipIds: [],
        persistRevision: commit && changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  resizeTimelineTextClip: (id, edge, frame, options) => {
    const commit = options?.commit !== false
    set((state) => {
      const next = resizeTextClip(state.timeline, id, edge, frame)
      const changed = next !== state.timeline
      return {
        timeline: next,
        persistRevision: commit && changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  removeTimelineTextClip: (id) => {
    set((state) => {
      const next = removeTextClip(state.timeline, id)
      const changed = next !== state.timeline
      const timeline = changed ? recordTimelineChange(state, next) : state.timeline
      return {
        timeline,
        selectedTextClipId: state.selectedTextClipId === id ? '' : state.selectedTextClipId,
        timelinePlaying: false,
        persistRevision: changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  selectTimelineTextClip: (id) => {
    const next = String(id || '').trim()
    set({ selectedTextClipId: next, selectedTimelineClipIds: [] })
  },
  updateTimelineTextClipTransform: (id, patch, options) => {
    const commit = options?.commit !== false
    set((state) => {
      const next = updateTextClipTransform(state.timeline, id, patch)
      const changed = next !== state.timeline
      return {
        timeline: next,
        persistRevision: commit && changed ? state.persistRevision + 1 : state.persistRevision,
      }
    })
  },
  ...createTimelineClipWritesSlice(set, get, store),
  updateTimelineTextClipFont: (id, fontId) => {
    set((state) => {
      const next = updateTextClipFont(state.timeline, id, fontId)
      if (next === state.timeline) return state
      return { timeline: recordTimelineChange(state, next), persistRevision: state.persistRevision + 1 }
    })
  },
})))

registerTimelineReconciler(useWorkbenchStore)
