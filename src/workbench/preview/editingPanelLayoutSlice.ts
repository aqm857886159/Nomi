import { createLayoutHistory } from '../history/historyMiddleware'
import type { StateCreator } from 'zustand'
import type { AssetKind } from '../assets/assetTypes'
import { isAgentNarrow, previewCardShown, setPreviewCardFits, showPreviewCard, useAgentFormStore } from '../../ui/app-shell/shell/agentFormStore'
import {
  clampEditingPanelLayout,
  EDITING_PANEL_DEFAULTS,
  EDITING_PANEL_PRESETS,
  restoredEditingLayout,
  type EditingLayoutNow,
  type EditingPanelLayout,
  type SavedEditingPanelLayout,
  type EditingPanelPreset,
  type EditingPanelSizeKey,
  type EditingPanelVisibility,
} from './panelLayout'

// 剪辑页的布局。片库开没开、多宽，时间轴多高随项目存（`editingPanelLayout`）；右边那张卡开没开、多宽跟这台机器走（agentFormStore），
// 这里不留第二份：读此刻的整份用 `editingLayoutNow(state)`，改它一律经 applyNow，各写各的家。
// 打开项目不算改动：docs/engineering/direction-checks/2026-11-13-open-writes-project.md。

/** 片库的两页。收起再展开还在原来那页，所以放在 store；不存盘。 */
export type PreviewSourceTab = 'shots' | 'captions'

export type EditingPanelLayoutPatch = Partial<Omit<EditingLayoutNow, 'visibility'>> & { visibility?: Partial<EditingPanelVisibility> }

export type EditingPanelLayoutSlice = {
  editingPanelLayout: EditingPanelLayout
  editingLegacyCustom: boolean
  /** 此刻这一页的 Nomi 收起没有。外壳从 agentFormStore 的 shownForm 单向同步过来；改它不让项目存盘。 */
  projectAgentDockCollapsed: boolean
  setProjectAgentDockCollapsed: (collapsed: boolean) => void
  /**
   * 「有人要把 Nomi 叫回来」的计数：从收起翻成展开 +1，打开、关掉项目时的还原和重置不算。
   * 外壳（ShellAgentHost）照它决定要不要自己展开。不能看 `projectAgentDockCollapsed` 翻没翻：重开项目也会翻它，没人点就弹出来。
   */
  agentRecallNonce: number
  previewSourceTab: PreviewSourceTab
  /** 时间轴点名要看哪几种素材（「＋ → 声音」只列声音）。每次点名都是一份新的：最左边的「素材」据此打开，并重新筛一次。 */
  previewAssetKinds: readonly AssetKind[] | null
  /** 切 tab；顺带保证片库是展开的——收起时切 tab 等于什么都没发生。 */
  askTimelineAssets: (kinds: readonly AssetKind[] | null) => void
  setPreviewSourceTab: (tab: PreviewSourceTab) => void
  /** 窗口窄到片库自动收起时，人刚点开了它：片子让到 384。窗口宽窄一翻、关掉片库、点开右卡就没了。不存盘。 */
  editingSourceOpenedNow: boolean
  /** 右卡放不放得下并排，由剪辑页量那一排得出；`first` = 刚打开这一页的第一次对齐，不播过渡。 */
  setEditingRightCardFits: (fits: boolean, first?: boolean) => void
  showEditingPanel: (panel: keyof EditingPanelVisibility, visible: boolean) => void
  /** 时间轴吸附开关。预览页和生成页的两个 TimelinePanel 同时挂着、各听一次 N 键，所以只能有这一份。 */
  timelineSnapEnabled: boolean
  setTimelineSnapEnabled: (next: boolean | ((previous: boolean) => boolean)) => void
  editingPanelHistory: ReturnType<typeof createLayoutHistory>
  /** 打开项目时换上存着的那份：不算编辑，不进撤销、不落盘。 */
  restoreEditingPanelLayout: (saved: SavedEditingPanelLayout) => void
  /** Agent 的 `layout.write`：和用户改布局同一套规则，登记成 Agent 动作。 */
  writeEditingPanelLayoutFromAgent: (patch: EditingPanelLayoutPatch) => void
  setEditingPanelPreset: (preset: EditingPanelPreset) => void
  toggleEditingPanel: (panel: keyof EditingPanelVisibility) => void
  undoEditingPanelLayout: () => boolean
  /**
   * 人**亲手拖完**以后记下的宽 / 高。不压撤销栈：拖一下宽度不该占掉一次 ⌘Z。
   * 窗口变窄、开关右卡、约束重算都不走这里——它们改的是这一刻怎么摆，不是人的选择。
   */
  syncEditingPanelSize: (patch: Partial<Record<EditingPanelSizeKey, number>>) => void
}

type LayoutHostState = { persistRevision: number } & EditingPanelLayoutSlice

type LayoutActionName = {
  [K in keyof EditingPanelLayoutSlice]: EditingPanelLayoutSlice[K] extends (...args: never[]) => unknown ? K : never
}[keyof EditingPanelLayoutSlice]

/**
 * 布局这一片每个动作让不让项目落盘——必须声明，不声明编译不过（表 `satisfies Record<LayoutActionName, …>`，
 * 同画布 CANVAS_ACTION_LAYERS 的做法）。
 * - `user`：人在剪辑页亲手改布局（菜单、收起/展开钮、拖缝、⌘Z、预设）；
 * - `agent`：Agent 的 `layout.write`；
 * - `display`：只改此刻怎么显示，或只是把存着的读回来——**不落盘**。
 * 落盘只有 commitEditingLayout 一个口，它只收非 display 层的动作名；新动作不归类、或拿 display 动作去落盘，都编译不过。
 */
export type LayoutActionLayer = 'user' | 'agent' | 'display'

export const LAYOUT_ACTION_LAYERS = {
  setProjectAgentDockCollapsed: 'display',
  setEditingRightCardFits: 'display',
  setTimelineSnapEnabled: 'display',
  askTimelineAssets: 'display',
  setPreviewSourceTab: 'display',
  restoreEditingPanelLayout: 'display',
  showEditingPanel: 'user',
  toggleEditingPanel: 'user',
  writeEditingPanelLayoutFromAgent: 'agent',
  setEditingPanelPreset: 'user',
  undoEditingPanelLayout: 'user',
  syncEditingPanelSize: 'user',
} as const satisfies Record<LayoutActionName, LayoutActionLayer>

type PersistingLayoutAction = {
  [K in LayoutActionName]: (typeof LAYOUT_ACTION_LAYERS)[K] extends 'display' ? never : K
}[LayoutActionName]

/** 此刻的整份布局：随项目存的那几样 + 这台机器上的右卡。菜单、撤销、Agent 的 `layout.read` 都读这一份。 */
export function editingLayoutNow({ editingPanelLayout: saved }: Pick<EditingPanelLayoutSlice, 'editingPanelLayout'>): EditingLayoutNow {
  return { ...saved, visibility: { source: saved.visibility.source, rightCard: previewCardShown() }, rightCardWidth: useAgentFormStore.getState().previewCardWidth }
}

const sameLayout = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** 布局这一片**唯一**的落盘口：真变了才 bump `persistRevision`。右卡那两样进不来，它们不归项目。 */
function commitEditingLayout(state: LayoutHostState, action: PersistingLayoutAction, next: EditingPanelLayout): Partial<LayoutHostState> {
  const saved = clampEditingPanelLayout(next)
  if (!sameLayout(saved, state.editingPanelLayout)) return { editingPanelLayout: saved, persistRevision: state.persistRevision + 1, editingLegacyCustom: false }
  return state.editingLegacyCustom && action !== 'syncEditingPanelSize' ? { editingLegacyCustom: false } : {}
}

export const createEditingPanelLayoutSlice: StateCreator<
  LayoutHostState,
  [['zustand/subscribeWithSelector', never]],
  [],
  EditingPanelLayoutSlice
> = (set, get) => {
  /** 换成这一份：片库和时间轴随项目落盘，右卡写进这台机器。真变了就记一步撤销。 */
  const applyNow = (action: PersistingLayoutAction, next: EditingLayoutNow, sourceOpenedNow = false) => {
    const before = editingLayoutNow(get())
    showPreviewCard(next.visibility.rightCard)
    useAgentFormStore.getState().setPreviewCardWidth(next.rightCardWidth)
    set((state) => ({ ...commitEditingLayout(state, action, next), editingSourceOpenedNow: sourceOpenedNow }))
    const after = editingLayoutNow(get())
    if (!sameLayout(after, before)) get().editingPanelHistory.record(before, after, { target: LAYOUT_ACTION_LAYERS[action] === 'user' })
  }

  const applyPatch = (action: PersistingLayoutAction, patch: EditingPanelLayoutPatch) => {
    const now = editingLayoutNow(get())
    const visibility = { ...now.visibility, ...patch.visibility }
    // 放不下时片库和右卡只能看一样：这一下点开的是片库，就把右卡收起来，点了一定看得见。
    const opensSource = patch.visibility?.source === true
    if (opensSource && patch.visibility?.rightCard === undefined && isAgentNarrow('preview')) visibility.rightCard = false
    applyNow(action, { ...now, ...patch, visibility }, opensSource)
  }

  return {
    editingPanelLayout: EDITING_PANEL_DEFAULTS,
    editingLegacyCustom: false,
    projectAgentDockCollapsed: false,
    agentRecallNonce: 0,
    setProjectAgentDockCollapsed: (collapsed) => set((state) => (
      state.projectAgentDockCollapsed === Boolean(collapsed)
        ? state
        : { projectAgentDockCollapsed: Boolean(collapsed), ...(collapsed ? {} : { agentRecallNonce: state.agentRecallNonce + 1 }) }
    )),
    editingPanelHistory: createLayoutHistory(),
    previewSourceTab: 'shots',
    previewAssetKinds: null,
    editingSourceOpenedNow: false,

    setEditingRightCardFits: (fits, first = false) => {
      if (isAgentNarrow('preview') === !fits) return
      setPreviewCardFits(fits, { animate: !first })
      set({ editingSourceOpenedNow: false })
    },

    showEditingPanel: (panel, visible) => applyPatch('showEditingPanel', { visibility: { [panel]: visible } }),
    toggleEditingPanel: (panel) => get().showEditingPanel(panel, !editingLayoutNow(get()).visibility[panel]),

    askTimelineAssets: (kinds) => set({ previewAssetKinds: kinds && [...kinds] }),
    setPreviewSourceTab: (previewSourceTab) => set({ previewSourceTab }),

    timelineSnapEnabled: true,
    setTimelineSnapEnabled: (next) => set((state) => ({
      timelineSnapEnabled: typeof next === 'function' ? next(state.timelineSnapEnabled) : next,
    })),

    restoreEditingPanelLayout: (saved) => set({
      editingPanelLayout: clampEditingPanelLayout(restoredEditingLayout(saved)),
      editingLegacyCustom: saved.preset === 'custom',
      editingSourceOpenedNow: false,
    }),

    writeEditingPanelLayoutFromAgent: (patch) => applyPatch('writeEditingPanelLayoutFromAgent', patch),

    // 预设只摆剪辑页：另外三页的 Nomi 多宽、右卡拖过的宽都不动。
    setEditingPanelPreset: (preset) => applyNow('setEditingPanelPreset', { ...editingLayoutNow(get()), ...EDITING_PANEL_PRESETS[preset] }),

    undoEditingPanelLayout: () => {
      const next = get().editingPanelHistory.travel(editingLayoutNow(get()), 'undo', true)
      if (!next) return false
      showPreviewCard(next.visibility.rightCard)
      useAgentFormStore.getState().setPreviewCardWidth(next.rightCardWidth)
      set((state) => ({ ...commitEditingLayout(state, 'undoEditingPanelLayout', next), editingSourceOpenedNow: next.visibility.source }))
      return true
    },

    syncEditingPanelSize: (patch) => set((state) => commitEditingLayout(state, 'syncEditingPanelSize', { ...state.editingPanelLayout, ...patch })),
  }
}
