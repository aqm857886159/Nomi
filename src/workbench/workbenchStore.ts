import type { CategoryViewports } from '../../electron/shared/canvas/canvasViewports'
import type { LibraryPrompt } from './api/promptLibraryApi'
import { applyStoryboardPlanProjection } from './creation/storyboard/exec/applyStoryboardPlanProjection'
import equal from 'fast-deep-equal'
import { create } from 'zustand'
import { subscribeWithSelector } from 'zustand/middleware'
import i18n from '../i18n'
import { clampAssistantWidth } from './assistantWidthBounds'
import { commitTimelineEdit, inPresentView, isLookingBack, liveTimeline, shownTimeline, type TimelineHost } from './timeline/timelineCommit'
import { clipsOfNodes, stashDetachedClips, takeDetachedClips, type DetachedClips } from './timeline/timelineDetachedClips'
import { applyRegeneratedResultToClip } from './generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationNodeResult } from './generationCanvas/model/generationCanvasTypes'
import { clampCenter, clampScale, type Vec2 } from './timeline/overlayTransform'
import type { CaptionEdit } from './timeline/kernel/timelineOperationRules'
import { DEFAULT_TEXT_CLIP_SECONDS } from './timeline/textLayout'
import type { TextFontId } from './timeline/textFonts'
import type { CompositionQuality, CompositionResolution } from './timeline/composition'
import type { TimelineClip, TimelineState, TimelineTextStyle, TimelineTransition } from './timeline/timelineTypes'
import { copyOf, cutOf, cutSideOperation, itemsOf, withTimelineProfile, withTimelineView, type TimelineClipboard } from './timeline/kernel/timelineKernel'
import { clampInteger, clipUnderFrame, fitTimelineScale, minTimelineScale, primaryClipIdOf } from './timeline/kernel/timelineGeometry'
import { createDefaultTimeline, loadTimeline, type KernelTimeline, type UnreadTimelineContent } from './timeline/kernel/timelineSavedForm'
import { clampTimelinePlayhead, computeTimelineDuration } from './timeline/timelineMath'
import { createTimelineHistory, type HistoryDirection } from './history/historyMiddleware'
import { normalizeWorkbenchDocument, type PreviewAspectRatio, type WorkbenchDocument } from './workbenchTypes'
import type { ComposerAttachment } from './ai/composer/composerAttachmentTypes'
import type { ProjectAgentDraftRecoveryState } from './ai/projectAgentDraftRecovery'
import { createWorkbenchDocumentSlice, type WorkbenchDocumentSlice } from './workbenchDocumentSlice'
import { copyStoryboardPlan } from './creation/storyboard/exec/storyboardNodeBinding'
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
import { createTimelineVersionViewSlice, type TimelineVersionViewSlice } from './timeline/versions/timelineVersionViewSlice'
import { readDockCollapsed, writeDockCollapsed } from './generation/dockCollapsePrefs'
import { clampTimelinePanelHeight } from './timeline/timelinePanelBounds'
import { registerTimelineReconciler, travelPrimaryChange } from './generationCanvas/store/canvasTimelineBridge'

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

type WorkbenchState = WorkbenchDocumentSlice & EditingPanelLayoutSlice & TimelineClipWritesSlice & TimelineVersionViewSlice & Pick<TimelineHost, 'timelineVersionsOpen'> & ProjectAgentDraftRecoveryState & {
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
  timeline: KernelTimeline
  /** 项目文件里这一版认不出的时间轴内容：界面不显示，存盘时原样放回。只有载入项目会写它。 */
  unreadTimelineContent: UnreadTimelineContent | null
  timelinePlayheadFrame: number
  /** Monotonic epoch incremented only by explicit seeks (scrub/click/step/jump/restore), never by steady playback clock ticks. */
  timelinePlayheadSeekEpoch: number
  persistedTimelineScale: number
  /** 当前 timeline.scale 上一次是按多长的片、多宽的面板适配出来的（与 scale 同放一处，两个时间轴面板共读；0 = 还没适配过）。 */
  timelineFit: { auto: boolean; viewportWidth: number }
  timelinePlaying: boolean
  /** 多选：选中 clip id 集合（单一真相源）。单片工具取末位为 primary。 */
  selectedTimelineClipIds: string[]
  /** 时间轴复制下来的那几段。只在当前项目里有效，换项目清空。 */
  timelineClipboard: TimelineClipboard | null
  /** 选中的文字（字幕/标题卡）clip id。与媒体 clip 选择互斥，避免 Delete 歧义。 */
  /** 拖动中临时吸附辅助线（非持久化，停手即清） */
  timelineSnapGuide: TimelineSnapGuide | null
  /** 剪刀模式：进入后悬停片段出切点线、点击在光标处分割；平时点片段是选中。 */
  timelineSplitMode: boolean
  /** 生成页底部时间轴收起/展开（会话级 UI 态；节点「加入时间轴」成功后会展开它）。 */
  timelinePanelCollapsed: boolean
  setTimelinePanelCollapsed: (collapsed: boolean) => void
  /** 生成页时间轴拖到的高度，没拖过是 null（会话级 UI 态，不写入项目）；真画多高见 generationTimelineHeight。 */
  timelinePanelHeight: number | null
  setTimelinePanelHeight: (height: number | null) => void
  /** 片子要这种画幅：没有就加一种，已经留着就切过去看。 */
  setCompositionAspect: (aspect: PreviewAspectRatio, authority?: 'explicit' | 'storyboard') => void
  /** 不要这种画幅了，它的黑边、大小、位置一起去掉。 */
  dropCompositionAspect: (aspect: PreviewAspectRatio) => void
  /** 换着看片子留着的几种画幅。只是看，不记撤销。 */
  viewCompositionAspect: (aspect: PreviewAspectRatio) => void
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
  /** 载入项目文件里的时间轴（存盘那份的写法）。 */
  setTimeline: (saved: unknown) => void
  restoreProjectWorkbenchState: (payload: { workbenchDocument: WorkbenchDocument; timeline: unknown }) => void
  setTimelinePlaying: (playing: boolean) => void
  addTimelineClipAtFrame: (clip: TimelineClip, startFrame: number) => void
  /** 单片拖动 / 成组拖动 / 裁边：拖动中每次都从按下之前的时间轴重算，deltaFrame 是从按下算起的总位移。 */
  dragTimelineClipTo: (clipId: string, startFrame: number) => void
  shiftTimelineClips: (clipIds: string[], deltaFrame: number) => void
  resizeTimelineClip: (clipId: string, edge: 'left' | 'right', deltaFrame: number, options?: { keepGap?: boolean }) => void
  setTimelineSnapGuide: (guide: TimelineSnapGuide | null) => void
  /** 裁掉播放头左边或右边（Q / W）。给了 clipId 只认那一段。 */
  cutTimelineClipAtPlayhead: (side: 'left' | 'right', clipId?: string) => void
  /** 只收这一帧所在的那一段空当。 */
  closeTimelineGap: (atFrame: number) => void
  /** ripple：后面的合拢。 */
  removeTimelineClips: (clipIds: string[], ripple: boolean) => void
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
  splitTimelineClip: (clipId: string, frame: number) => void
  duplicateTimelineClips: (clipIds: string[]) => void
  copyTimelineClips: (clipIds: string[]) => void
  cutTimelineClips: (clipIds: string[]) => void
  /** 不给帧就贴在播放头。贴完选中的是新的那几段。 */
  pasteTimelineClips: (atFrame?: number) => void
  /** ⌥ 拖：原来那几段不动，拖走的是新的一份。 */
  dragCopyTimelineClips: (clipIds: string[], deltaFrame: number) => void
  nudgeTimelineClip: (clipId: string, deltaFrame: number) => void
  /** additive(shift/⌘)：在集合中切换；否则替换为单选。 */
  selectTimelineClip: (clipId: string, options?: { additive?: boolean }) => void
  deselectTimelineItem: (id: string, isCurrent: () => boolean) => void
  setTimelineSelection: (clipIds: string[]) => void
  setTimelinePlayhead: (frame: number, source?: PlayheadUpdateSource) => void
  setTimelineZoom: (scale: number, source?: 'user' | 'viewport') => void
  /** 自动时按面板的时长与宽度适配；缩放过就不动，reset（「看全片」）回到自动。宽度 / 时长不是正数（面板隐藏）不写。 */
  fitTimelineToViewport: (durationFrame: number, viewportWidth: number, reset?: boolean) => void
  /** 文字轨（字幕/标题卡）。在 playhead 处加一条，选中并返回 id。 */
  addTimelineTextClip: (style: TimelineTextStyle, startFrame: number) => string
  updateTimelineTextClip: (id: string, text: string) => void
  /** 字幕改时间：两头都变是整条挪走，只变一头是改长短。 */
  retimeTimelineTextClip: (id: string, startFrame: number, endFrame: number) => void
  /** 画面内自由拖动/缩放：position(归一化中心)/scale。 */
  updateTimelineTextClipTransform: (id: string, patch: { position?: Vec2; scale?: number }) => void
  /** 文字 clip 换字体（id，见 textFonts.ts）。 */
  updateCaptions: (id: string, applyToAll: boolean, edit: CaptionEdit) => void
  updateTimelineTextClipFont: (id: string, fontId: TextFontId) => void
}
export function isWorkspaceMode(value: unknown): value is WorkspaceMode {
  return typeof value === 'string' && WORKSPACE_MODES.includes(value as WorkspaceMode)
}

/** 编号里现在还在的那些：选区可能留着刚被别处删掉的。 */
function stillThere(timeline: TimelineState, ids: readonly string[]): string[] {
  const live = new Set([...timeline.tracks.flatMap(track => track.clips), ...timeline.textClips].map(clip => clip.id))
  return ids.filter(id => live.has(id))
}

function travelTimeline(state: WorkbenchState, direction: HistoryDirection): Partial<WorkbenchState> {
  const traveled = state.timelineHistory.travel(liveTimeline(state), direction)
  if (!traveled) return state
  const timeline = inPresentView(state.timeline, traveled)
  // 看着留过的一版时助手撤了一步：退的是现在这条，眼前不动。
  if (isLookingBack(state)) return { timeline, persistRevision: state.persistRevision + 1 }
  return {
    timeline,
    timelinePlayheadFrame: timeline.playheadFrame,
    timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
    selectedTimelineClipIds: stillThere(timeline, state.selectedTimelineClipIds),
    timelinePlaying: false,
    persistRevision: state.persistRevision + 1,
  }
}

/** 复制、粘贴多出来的那几段：贴完选中的就是它们。 */
const selectAdded = (before: TimelineState, edit: ReturnType<typeof commitTimelineEdit>) => {
  if (!edit) return null
  const had = new Set(itemsOf(before).map((item) => item.id))
  return { ...edit, selectedTimelineClipIds: itemsOf(edit.timeline).filter((item) => !had.has(item.id)).map((item) => item.id) }
}

/** 已经只选着它，就沿用原来那个数组：拖动每次都会来说一遍。 */
const onlySelect = ({ selectedTimelineClipIds: ids }: WorkbenchState, clipId: string): string[] => ids.length === 1 && ids[0] === clipId ? ids : [clipId]

function projectTimeline(timeline: KernelTimeline) {
  return { timeline, timelineVersionsOpen: null, timelinePlayheadFrame: timeline.playheadFrame, persistedTimelineScale: timeline.scale }
}

/** 看到多大，眼前这份和现在这条是同一个数：看完回来不跳。 */
function atScale(state: WorkbenchState, scale: number): Pick<WorkbenchState, 'timeline' | 'timelineVersionsOpen'> {
  const { timeline, timelineVersionsOpen: open } = state
  return {
    timeline: withTimelineView(timeline, { scale }),
    timelineVersionsOpen: open?.viewed ? { viewed: { ...open.viewed, timeline: withTimelineView(open.viewed.timeline, { scale }) } } : open,
  }
}

function openTimeline(saved: unknown) {
  const { timeline, unread } = loadTimeline(saved)
  return { ...projectTimeline(withTimelineView(timeline, {})), unreadTimelineContent: unread }
}

export const useWorkbenchStore = create<WorkbenchState>()(subscribeWithSelector((set, get, store) => ({
  ...createWorkbenchDocumentSlice(set, get, store, design => applyStoryboardPlanProjection(
    () => get().storyboardDesignsByDocumentId[design.documentId]?.find(current => current.id === design.id),
    useGenerationCanvasStore.getState,
  ), design => copyStoryboardPlan(design, useGenerationCanvasStore.getState())),
  persistRevision: 0,
  workspaceMode: 'generation',
  activeCategoryId: 'shots',
  categories: cloneBuiltinCategories(),
  categoryViewports: {},
  setActiveCategoryId: (id) => {
    if (typeof id !== 'string') return
    const trimmed = id.trim()
    if (!trimmed) return
    set((state) => (state.categories.some((c) => c.id === trimmed) ? { activeCategoryId: trimmed } : state))
  },
  setCategories: (categories) => {
    const next = normalizeCategories(categories)
    set((state) => ({
      categories: next,
      activeCategoryId: next.some((c) => c.id === state.activeCategoryId)
        ? state.activeCategoryId
        : DEFAULT_CATEGORY_ID,
    }))
  },
  addCategory: (name) => {
    const current = get().categories
    const id = createCustomCategoryId(current.map((c) => c.id))
    const order = current.reduce((max, c) => Math.max(max, c.order), 0) + 1
    const category = createCustomCategory({ id, name: (name || '').trim(), order })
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
  ...projectTimeline(createDefaultTimeline()),
  unreadTimelineContent: null,
  timelineFit: { auto: true, viewportWidth: 0 },
  timelinePlayheadSeekEpoch: 0,
  timelinePlaying: false,
  selectedTimelineClipIds: [],
  timelineClipboard: null,
  timelineSnapGuide: null,
  timelineSplitMode: false,
  // 默认折叠以保持最小窗口的 composer 可用空间；用户仍可拖拽展开。
  timelinePanelCollapsed: readDockCollapsed('timelinePanel'),
  setTimelinePanelCollapsed: (collapsed) => {
    writeDockCollapsed('timelinePanel', Boolean(collapsed))
    set({ timelinePanelCollapsed: Boolean(collapsed) })
  },
  timelinePanelHeight: null,
  setTimelinePanelHeight: (height) => set({ timelinePanelHeight: clampTimelinePanelHeight(height) }),
  ...createEditingPanelLayoutSlice(set, get, store),
  timelineHistory: createTimelineHistory(),
  detachedTimelineClips: {},
  setWorkspaceMode: (mode) => {
    if (!isWorkspaceMode(mode)) return
    if (mode !== 'preview') get().closeTimelineVersions()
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
    // 一次性信号：目标分类与 nonce 原子更新。显式目标先校验存在于当前项目再切过去，延迟消费时若用户又手动切走则跳过。
    set((state) => {
      const trimmed = typeof categoryId === 'string' ? categoryId.trim() : ''
      const target = trimmed && state.categories.some((c) => c.id === trimmed) ? trimmed : state.activeCategoryId
      return { activeCategoryId: target, canvasFitCategoryId: target, canvasFitNonce: state.canvasFitNonce + 1 }
    })
  },
  // Project hydration is a read. Only edits to the restored composition mark it dirty.
  setTimeline: (timeline) => set(state => ({
    ...openTimeline(timeline),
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
      ...openTimeline(timeline),
      timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
      timelinePlaying: false,
      selectedTimelineClipIds: [],
      timelineClipboard: null,
      timelineSnapGuide: null,
    }))
  },
  setTimelinePlaying: (timelinePlaying) => {
    set({ timelinePlaying: Boolean(timelinePlaying) })
  },
  setCompositionAspect: (aspectRatio, authority = 'explicit') => {
    // 看着留过的一版：它有这种画幅就只是换着看，没有才是要加一种。
    if (!isLookingBack(get()) || !shownTimeline(get()).aspects?.includes(aspectRatio)) set(state => commitTimelineEdit(state, [{ kind: 'aspect', aspectRatio, authority }]) ?? state)
    if (authority === 'explicit') get().viewCompositionAspect(aspectRatio)
  },
  dropCompositionAspect: aspectRatio => set(state => commitTimelineEdit(state, [{ kind: 'aspect-away', aspectRatio }]) ?? state),
  viewCompositionAspect: viewAspect => set(state => {
    const viewed = state.timelineVersionsOpen?.viewed
    if (viewed) return { timelineVersionsOpen: { viewed: { ...viewed, timeline: withTimelineView(viewed.timeline, { viewAspect }) } } }
    const timeline = withTimelineView(state.timeline, { viewAspect })
    return timeline === state.timeline ? state : { timeline, persistRevision: state.persistRevision + 1 }
  }),
  setCompositionResolution: resolution => set(state => state.timeline.resolution === resolution ? state
    : { timeline: withTimelineProfile(state.timeline, { resolution }), persistRevision: state.persistRevision + 1 }),
  setCompositionQuality: quality => set(state => state.timeline.quality === quality ? state
    : { timeline: withTimelineProfile(state.timeline, { quality }), persistRevision: state.persistRevision + 1 }),
  addTimelineClipAtFrame: (clip, startFrame) => set(state => {
    const edit = commitTimelineEdit(state, [{ kind: 'place', clips: [{ clip, startFrame: clampInteger(startFrame, 0) }] }])
    return edit ? { ...edit, selectedTimelineClipIds: [clip.id] } : state
  }),
  dragTimelineClipTo: (clipId, startFrame) => set(state => {
    const edit = commitTimelineEdit(state, [{ kind: 'move', clipId, startFrame: clampInteger(startFrame, 0) }], { whileDragging: true })
    return edit ? { ...edit, selectedTimelineClipIds: onlySelect(state, clipId) } : state
  }),
  shiftTimelineClips: (ids, deltaFrame) => set(state => {
    const clipIds = stillThere(state.timelineHistory.gestureBase() ?? state.timeline, ids)
    const edit = commitTimelineEdit(state, [{ kind: 'shift', clipIds, deltaFrame }], { whileDragging: true })
    if (!edit) return state
    // ⌥ 拖到一半松开：选中的副本随这一步没了，换回原来那几段。
    const left = new Set(itemsOf(edit.timeline).map((item) => item.id))
    return state.selectedTimelineClipIds.every((id) => left.has(id)) ? edit : { ...edit, selectedTimelineClipIds: clipIds }
  }),
  resizeTimelineClip: (clipId, edge, deltaFrame, options) => set(state => {
    const pressed = state.timelineHistory.gestureBase() ?? state.timeline
    const cut = cutSideOperation(pressed, clipId, { deltaFrame, keepGap: options?.keepGap }, edge)
    if (!cut) return state
    const edit = commitTimelineEdit(state, [cut], { whileDragging: true })
    const selectedTimelineClipIds = onlySelect(state, clipId)
    return edit || selectedTimelineClipIds !== state.selectedTimelineClipIds ? { ...edit, selectedTimelineClipIds } : state
  }),
  setTimelineSnapGuide: guide => set(state => equal(state.timelineSnapGuide, guide) ? state : { timelineSnapGuide: guide }),
  setTimelineSplitMode: (on) => {
    set({ timelineSplitMode: Boolean(on) })
  },
  captureTimelineUndo: () => {
    const state = get()
    const token = state.timelineHistory.capture(liveTimeline(state))
    set({})
    return token
  },
  undoTimeline: () => travelPrimaryChange(
    'undo',
    () => set(state => travelTimeline(state, 'undo')),
    () => useGenerationCanvasStore.getState().undo(),
  ),
  redoTimeline: () => travelPrimaryChange(
    'redo',
    () => set(state => travelTimeline(state, 'redo')),
    () => useGenerationCanvasStore.getState().redo(),
  ),
  cutTimelineClipAtPlayhead: (side, clipId) => set(state => {
    const { timeline, timelinePlayheadFrame: frame } = state
    const target = clipId ?? clipUnderFrame(timeline.tracks, frame, primaryClipIdOf(state.selectedTimelineClipIds, timeline.tracks))
    const cut = target ? cutSideOperation(timeline, target, frame, side) : null
    if (!cut) return state
    // 裁左边合拢以后，播放头下的那一帧挪到了片段开头，播放头跟过去。
    const playheadFrame = side === 'left' && cut.ripple ? frame - cut.deltaFrame : frame
    const edit = commitTimelineEdit(state, [cut], { playheadFrame })
    return edit ? { ...edit, selectedTimelineClipIds: [cut.clipId], timelinePlaying: false } : state
  }),
  closeTimelineGap: (atFrame) => set(state => commitTimelineEdit(state, [{ kind: 'close-gap', atFrame }]) ?? state),
  removeTimelineClips: (clipIds, ripple) => set(state => {
    const edit = commitTimelineEdit(state, [{ kind: 'remove', clipIds: stillThere(state.timeline, clipIds), ripple }])
    return edit ? { ...edit, selectedTimelineClipIds: [], timelinePlaying: false } : state
  }),
  setTimelineTransition: (transition) => set(state => {
    const transitions: readonly TimelineTransition[] = 'fromClipId' in transition ? [transition] : transition
    return commitTimelineEdit(state, transitions.map(entry => ({ kind: 'transition', action: 'set', ...entry }))) ?? state
  }),
  removeTimelineTransition: (fromClipId, toClipId) =>
    set(state => commitTimelineEdit(state, [{ kind: 'transition', action: 'remove', fromClipId, toClipId }]) ?? state),
  setTimelineTrackMuted: (trackId, muted) =>
    set(state => commitTimelineEdit(state, [{ kind: 'mute-track', trackId, muted }]) ?? state),
  reconcileTimelineForDeletedNodes: (nodeIds) => set(state => {
    const detached = clipsOfNodes(state.timeline, nodeIds)
    if (!detached) return state // 没有片段引用这些节点 → 不动、不触发自动保存
    const clipIds = detached.clips.map(({ clip }) => clip.id)
    const edit = commitTimelineEdit(state, [{ kind: 'remove', clipIds }], { undoable: false })
    // 被移除的片段可能正被选中 → 一并收口，避免选区指向已删片段
    return edit ? {
      ...edit,
      detachedTimelineClips: stashDetachedClips(state.detachedTimelineClips, detached),
      selectedTimelineClipIds: state.selectedTimelineClipIds.filter(id => !clipIds.includes(id)),
    } : state
  }),
  reconcileTimelineForRestoredNodes: (nodeIds) => set(state => {
    const taken = takeDetachedClips(state.detachedTimelineClips, nodeIds)
    if (!taken) return state
    const live = new Set(state.timeline.tracks.flatMap(track => track.clips.map(clip => clip.id)))
    const clips = taken.detached.clips.filter(({ clip }) => !live.has(clip.id)).map(({ clip, trackId }) => ({ clip, trackId, startFrame: clip.startFrame }))
    const { transitions } = taken.detached
    return { ...commitTimelineEdit(state, [{ kind: 'place', clips, transitions }], { undoable: false }), detachedTimelineClips: taken.remaining }
  }),
  reconcileTimelineForUpdatedNodes: (nodeId, result) => set(state => {
    const id = String(nodeId || '').trim()
    const operations = (id ? state.timeline.tracks.flatMap(track => track.clips) : []).flatMap((current) => {
      const clip = current.sourceNodeId === id ? applyRegeneratedResultToClip(current, result, state.timeline.fps) : current
      return clip === current ? [] : [{ kind: 'replace' as const, clipId: current.id, clip, regenerated: true as const }]
    })
    return commitTimelineEdit(state, operations, { byHand: false }) ?? state
  }),
  splitTimelineClip: (clipId, frame) => {
    set(state => commitTimelineEdit(state, [{ kind: 'split', clipId, atFrame: clampInteger(frame, 0) }]) ?? state)
    get().setTimelineSelection([clipId])
  },
  duplicateTimelineClips: (clipIds) => set(state => selectAdded(state.timeline,
    commitTimelineEdit(state, [{ kind: 'duplicate', clipId: clipIds[0], clipIds }])) ?? state),
  copyTimelineClips: (clipIds) => set(state => ({ timelineClipboard: copyOf(state.timeline, clipIds) })),
  cutTimelineClips: (clipIds) => {
    const before = get().timeline
    get().removeTimelineClips(clipIds, true)
    const clipboard = cutOf(before, get().timeline)
    if (clipboard) set({ timelineClipboard: clipboard })
  },
  pasteTimelineClips: (atFrame) => set(state => (state.timelineClipboard && selectAdded(state.timeline, commitTimelineEdit(
    state, [{ kind: 'paste', clipboard: state.timelineClipboard, atFrame: atFrame ?? state.timelinePlayheadFrame }]))) || state),
  dragCopyTimelineClips: (clipIds, deltaFrame) => set(state => {
    const pressed = state.timelineHistory.gestureBase() ?? state.timeline
    const clipboard = copyOf(pressed, clipIds)
    if (!clipboard) return state
    const atFrame = Math.max(0, clipboard.span.startFrame + deltaFrame)
    return selectAdded(pressed, commitTimelineEdit(state, [{ kind: 'paste', clipboard, atFrame }], { whileDragging: true })) ?? state
  }),
  nudgeTimelineClip: (clipId, deltaFrame) => {
    const clip = get().timeline.tracks.flatMap(track => track.clips).find(item => item.id === clipId)
    if (!clip) return
    const startFrame = clampInteger(clip.startFrame + deltaFrame, 0)
    set(state => commitTimelineEdit(state, [{ kind: 'move', clipId, startFrame }]) ?? state)
    get().setTimelineSelection([clipId])
  },
  selectTimelineClip: (clipId, options) => {
    const id = String(clipId || '').trim()
    if (!id) return
    set((state) => {
      if (isLookingBack(state)) return state // 选中说的是现在这条片子里的哪几段：右边的属性、助手听到的「这一段」都照它
      if (!options?.additive) return { selectedTimelineClipIds: [id] }
      const ids = state.selectedTimelineClipIds
      return { selectedTimelineClipIds: ids.includes(id) ? ids.filter((current) => current !== id) : [...ids, id] }
    })
  },
  deselectTimelineItem: (id, isCurrent) => set(state => {
    if (!isCurrent()) return state
    return state.selectedTimelineClipIds.includes(id)
      ? { selectedTimelineClipIds: state.selectedTimelineClipIds.filter(current => current !== id) } : state
  }),
  setTimelineSelection: (clipIds) => {
    const ids = Array.from(new Set((clipIds || []).map((id) => String(id || '').trim()).filter(Boolean)))
    set(state => isLookingBack(state) ? state : { selectedTimelineClipIds: ids })
  },
  setTimelinePlayhead: (frame, source = 'seek') => {
    set((state) => {
      const next = clampTimelinePlayhead(shownTimeline(state), frame)
      if (state.timelinePlayheadFrame === next) return state
      return source === 'playback'
        ? { timelinePlayheadFrame: next }
        : { timelinePlayheadFrame: next, timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1 }
    })
  },
  setTimelineZoom: (scale, source = 'user') => {
    set((state) => {
      const shown = shownTimeline(state)
      const smallest = minTimelineScale(computeTimelineDuration(shown), state.timelineFit.viewportWidth, shown.fps)
      const scaled = atScale(state, Math.max(smallest, scale))
      const { scale: next } = scaled.timeline
      // 亲手改过比例：之后编辑不再重新适配。
      const timelineFit = source === 'user' && next !== state.timeline.scale ? { ...state.timelineFit, auto: false } : state.timelineFit
      if (source === 'viewport' || next === state.persistedTimelineScale) return { ...scaled, timelineFit }
      // 只记下缩放；播放头另有主人（timelinePlayheadFrame），这里不许拿时间轴里那份旧的盖回去。
      return { ...scaled, timelineFit, persistedTimelineScale: next, persistRevision: state.persistRevision + 1 }
    })
  },
  fitTimelineToViewport: (durationFrame, viewportWidth, reset) => {
    if (durationFrame <= 0 || viewportWidth <= 0) return
    set((state) => {
      const auto = reset || state.timelineFit.auto
      const scale = auto ? fitTimelineScale(durationFrame, viewportWidth) : state.timeline.scale
      const persist = Boolean(reset) && scale !== state.persistedTimelineScale
      if (scale === state.timeline.scale && auto === state.timelineFit.auto && viewportWidth === state.timelineFit.viewportWidth && !persist) return state
      const scaled = atScale(state, scale)
      const timelineFit = { auto, viewportWidth }
      return persist
        ? { ...scaled, timelineFit, persistedTimelineScale: scale, persistRevision: state.persistRevision + 1 }
        : { ...scaled, timelineFit }
    })
  },
  addTimelineTextClip: (style, startFrame) => {
    // 编号必须跨会话唯一：自增序列每次加载归零，会撞上存盘里的旧字幕，改一条变成改两条。
    const id = `text-${crypto.randomUUID()}`
    set((state) => {
      const start = clampInteger(startFrame, 0)
      const endFrame = start + Math.max(1, Math.round(DEFAULT_TEXT_CLIP_SECONDS * state.timeline.fps))
      const text = i18n.t(style === 'title' ? 'timelineEditor.defaultTitleText' : 'timelineEditor.defaultSubtitleText')
      const edit = commitTimelineEdit(state, [{ kind: 'text', action: 'add', id, text, style, startFrame: start, endFrame }])
      return edit ? { ...edit, selectedTimelineClipIds: [id] } : state
    })
    return id
  },
  updateTimelineTextClip: (id, text) =>
    set(state => commitTimelineEdit(state, [{ kind: 'text', action: 'edit', clipId: id, text }]) ?? state),
  retimeTimelineTextClip: (id, startFrame, endFrame) =>
    set(state => commitTimelineEdit(state, [{ kind: 'text', action: 'edit', clipId: id, startFrame, endFrame }], { whileDragging: true }) ?? state),
  updateTimelineTextClipTransform: (id, { position, scale }) => set(state => {
    const layout = { ...(position ? { position: clampCenter(position) } : {}), ...(scale === undefined ? {} : { scale: clampScale(scale) }) }
    return commitTimelineEdit(state, [{ kind: 'text', action: 'edit', clipId: id, ...layout }], { whileDragging: true }) ?? state
  }),
  updateCaptions: (clipId, applyToAll, edit) =>
    set(state => commitTimelineEdit(state, [{ kind: 'caption-look', clipId, applyToAll, edit }], { whileDragging: true }) ?? state),
  updateTimelineTextClipFont: (id, fontFamily) =>
    set(state => commitTimelineEdit(state, [{ kind: 'text', action: 'edit', clipId: id, fontFamily }]) ?? state),
  ...createTimelineClipWritesSlice(set, get, store),
  ...createTimelineVersionViewSlice(set, get, store),
})))

registerTimelineReconciler(useWorkbenchStore)
