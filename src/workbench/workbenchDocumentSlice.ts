import type { StateCreator } from 'zustand'
import i18n from '../i18n'
import { createEmptyStoryboardPlan, isEmptyStoryboardPlan, isUntouchedStarterPlan, type StoryboardPlan } from './generationCanvas/agent/storyboardPlan'
import { isPreviewAspectRatio } from './preview/previewAspectRatios'
import { applyPlanEdit, type StoryboardPlanEdit } from './generationCanvas/agent/storyboardPlanEdits'
import { planDefaultAspect } from './generationCanvas/agent/storyboardShotScope'
import { selectPrimaryAspect } from './timeline/composition'
import { commitTimelineEdit, type TimelineHost } from './timeline/timelineCommit'
import {
  createDefaultWorkbenchDocument,
  mintStoryboardDesignId,
  normalizeWorkbenchDocument,
  type StoryboardDesign,
  type WorkbenchDocument,
} from './workbenchTypes'
import { isEmptyDocument } from './creation/sameDocumentContent'
import { storyboardDesignIssues } from './creation/storyboard/storyboardDesignSchema'
import { deleteStoryboardRows, restoreStoryboardDeletion, type StoryboardDeletion } from './creation/storyboard/storyboardDeleteUndo'
import { stableShotId } from '../../electron/shared/storyboard/storyboardSubjectIdentity'
import type { StoryboardAsk } from '../../electron/shared/agentCapabilities/generationInvocationContext'
import { reconcilePlanShotDurations } from '../../electron/shared/storyboard/storyboardPlanSchema'
import { logRendererWarn } from '../desktop/rendererLog'

/**
 * 方案进 store 的每一扇门（新建、整份替换、撤销放回、载入）都先把视频镜头的时长收回 `durationSec` 一个家
 * （`reconcileShotDuration`）。载入时只改内存、不标脏：没编辑就关，磁盘上还是旧样子。
 */
function withReconciledDurations(design: StoryboardDesign): StoryboardDesign {
  const plan = reconcilePlanShotDurations(design.plan)
  return plan === design.plan ? design : { ...design, plan }
}

/**
 * 存不下的方案**进不了 store**：写入口自己用草稿面（`storyboardDesignSchema`）校验，不过就不写、状态不变、返回 null。
 * 记日志只记字段路径、不记内容。Agent 写口拿同一份校验回「哪个字段、要什么」（`agentStoryboardDesign` / `applyCanvasToolCall`）。
 * 这样「一处不合格让整份项目存不下」的状态在 store 里写不出来，存盘口的逐项隔离只当兜底。
 */
function designWritable(design: StoryboardDesign, door: string): boolean {
  const issues = storyboardDesignIssues(design)
  if (!issues.length) return true
  logRendererWarn('storyboard-write-rejected', { door, issues: issues.map(issue => issue.path).join('; ') })
  return false
}

/**
 * 谁发起了这次「新建方案」：'user' = 他自己点了「新建方案」「复制」；'agent' = 助手写的。
 * 必须由调用方显式说出来——没有默认值，忘了写编译不过。
 */
export type StoryboardInitiator = 'user' | 'agent'

/** 打开一份分镜 = 选中它并翻到分镜页。全仓库只有这一种写法。 */
function openedStoryboard(documentId: string, designId: string) {
  return { activeDocumentId: documentId, activeStoryboardId: designId, workspaceMode: 'storyboard' as const }
}

/**
 * 左边空着吗：他在创作页、看的就是这篇、纸上没字、光标也不在纸上。只有这时助手写分镜才可以把左边翻过去；
 * 他在写字、在看另一份分镜、在画布或剪辑页，一律不动（2026-12-27）。
 * `askedAt` = 他自己点「拆成镜头」那一刻文稿的版本：纸上当然有字，之后没再改过就算空着。
 */
function leftSideIsFree(state: WorkbenchState, documentId: string, askedAt?: number): boolean {
  if (state.workspaceMode !== 'creation' || state.activeDocumentId !== documentId) return false
  const paper = state.workbenchDocuments.find((item) => item.id === documentId)
  if (!paper) return false
  return askedAt === undefined ? isEmptyDocument(paper.contentJson) && !caretOnPaper() : paper.updatedAt === askedAt
}

const caretOnPaper = (): boolean => typeof document !== 'undefined'
  && Boolean(document.activeElement?.closest('[data-creation-editor] [contenteditable="true"]'))

/**
 * 助手写进了这份分镜，他要不要跟着看到它。**唯一**决定的地方（新建、补镜、改镜共用）。
 * 这句话开始写那一刻判过的照那次的；没判过（外部助手直接写进来）就按此刻。已经打开过、或判成不动的，后面都不再动他。
 */
function followAssistant(state: WorkbenchState, documentId: string, designId: string): Partial<WorkbenchState> {
  const follow = state.storyboardFollow
  if (follow && !follow.waiting) return {}
  return {
    ...(leftSideIsFree(state, documentId, follow?.askedAt) ? openedStoryboard(documentId, designId) : {}),
    ...(follow ? { storyboardFollow: { ...follow, waiting: false } } : {}),
  }
}

/** 新建方案之后他看哪份：自己新建的就看那份；助手写的，看左边空不空。 */
function activationAfterCreate(state: WorkbenchState, initiator: StoryboardInitiator, documentId: string, designId: string): Partial<WorkbenchState> {
  return initiator === 'user' ? { activeDocumentId: documentId, activeStoryboardId: designId } : followAssistant(state, documentId, designId)
}

/** 一笔分镜方案改动（手工与助手共用同一条撤销/重做栈，按先后顺序退回）。 */
export type StoryboardHistoryEntry = Readonly<{
  before: StoryboardPlan
  after: StoryboardPlan
  changeId?: string
  deletion?: StoryboardDeletion
}>

export type StoryboardHistoryStack = Readonly<{
  past: readonly StoryboardHistoryEntry[]
  future: readonly StoryboardHistoryEntry[]
}>

type StoryboardDeletionCanvas = Parameters<typeof restoreStoryboardDeletion>[2]

const MAX_STORYBOARD_HISTORY = 50

function pushStoryboardHistory(
  map: Record<string, StoryboardHistoryStack>,
  designId: string,
  entry: StoryboardHistoryEntry,
): Record<string, StoryboardHistoryStack> {
  const prev = map[designId]?.past ?? []
  const past = prev.length >= MAX_STORYBOARD_HISTORY ? [...prev.slice(prev.length - MAX_STORYBOARD_HISTORY + 1), entry] : [...prev, entry]
  return { ...map, [designId]: { past, future: [] } }
}

function dropStoryboardHistory(
  map: Record<string, StoryboardHistoryStack>,
  designIds: readonly string[],
): Record<string, StoryboardHistoryStack> {
  if (!designIds.length) return map
  let changed = false
  const next = { ...map }
  for (const id of designIds) {
    if (id in next) {
      delete next[id]
      changed = true
    }
  }
  return changed ? next : map
}

/** 创作文档 + 分镜方案的状态与 action（P2/P4）。从 workbenchStore 拆出，守 R9/R12 巨壳门。 */
export type WorkbenchDocumentSlice = {
  /** 原稿文档集合（有序，多文档侧栏真相源）。随项目持久化。 */
  workbenchDocuments: WorkbenchDocument[]
  /** 当前激活的原稿文档 id（切换文档 = 切编辑器内容）。随项目持久化。 */
  activeDocumentId: string
  /** 每篇原稿的分镜设计（唯一领域真相源，按 documentId 索引）。随项目持久化。 */
  storyboardDesignsByDocumentId: Record<string, StoryboardDesign[]>
  /** 每份分镜方案的统一撤销/重做栈（手工与助手改动共用，会话级不存盘）。 */
  storyboardHistoryByDesignId: Record<string, StoryboardHistoryStack>
  activeStoryboardId: string | null
  storyboardRowFocus: { designId: string; rowId: string } | null
  setStoryboardRowFocus: (focus: { designId: string; rowId: string } | null) => void
  /**
   * 他这句话（`turnId`）里，左边跟不跟着助手走：开始写那一刻判一次就记住。`waiting` = 左边空着、还不知道写进哪一份，
   * 知道了就打开；false = 已经打开过，或者他在用左边，不动。只在这句话里有用，不存盘。
   */
  storyboardFollow: (StoryboardAsk & Readonly<{ waiting: boolean }>) | null
  /** 助手为他这句话开始写分镜了：判一次左边跟不跟（同一句话再报不重判），能打开就当场打开。 */
  beginStoryboardWriting: (input: StoryboardAsk & { documentId: string }) => void
  /** 这句话做完了，刚才那次判断作废。 */
  endStoryboardWriting: () => void
  /** 助手往已有的一份里写了（补镜、改镜、整份换）：左边该不该跟过去，由这里定。 */
  followStoryboardWrite: (documentId: string, designId: string) => void
  /** 打开一份分镜（选中它、翻到分镜页）。侧栏、文稿菜单、生成页、聊天里的指向都走这里。 */
  openStoryboardDesign: (id: string, documentId: string) => void
  /** 更新某篇文档（按 id 定位），并 bump 持久化。 */
  setWorkbenchDocument: (document: WorkbenchDocument) => void
  /** 新增一篇原稿（默认空白），返回新文档并设为激活。 */
  addWorkbenchDocument: () => WorkbenchDocument
  /** 删除一篇原稿（不可删到 0 篇，至少保留一篇空稿）。 */
  deleteWorkbenchDocument: (id: string) => void
  /** 改名一篇原稿（空名忽略）。 */
  renameWorkbenchDocument: (id: string, title: string) => void
  /** 切换激活文档（id 不存在则忽略）。 */
  setActiveDocumentId: (id: string) => void
  setActiveStoryboardId: (id: string | null, documentId?: string) => void
  /**
   * 新增一条方案。`identity` 只有 Agent 产出那条路会传：它让方案的 id **就是**模型手里那个
   * draft id，于是「模型指名的那份」与「用户在侧栏看到的那一行」是同一个身份，多轮改的是同一份。
   * 传了 identity 就按模型给的标题原样命名（不追加序号——给「海边日落」加个 2 是胡说）；
   * 有一份没人动过的起手式在等，就写进它（`waitingStarter`），正看着它的人跟着看到新的这份。
   *
   * `initiator` 必填：`'user'` 新建了就看那份；`'agent'` 看左边空不空（`followAssistant`）。
   */
  addStoryboardDesign: (input: { initiator: StoryboardInitiator; documentId?: string; source?: StoryboardPlan; identity?: { id: string; title: string }; changeId?: string }) => StoryboardDesign | null
  /** 复制只会由用户的菜单动作发起，所以复制出来的那份会被打开。 */
  duplicateStoryboardDesign: (id: string, documentId?: string) => StoryboardDesign | null
  renameStoryboardDesign: (id: string, title: string) => void
  deleteStoryboardDesign: (id: string, documentId?: string) => void
  /**
   * 把刚删掉的那条方案放回**原来的位置**（撤销那条路）。
   *
   * 为什么不是「再 add 一条」：`addStoryboardDesign` 会发一个新 id、追加到队尾、
   * 重新起标题。用户点「撤销」要的是「刚才那下没发生」，不是「给我一条长得像的」——
   * 位置变了他就得重新找，id 变了画布上已落的节点绑定就断了。
   *
   * 同名 id 已经在表里就**什么都不做**：撤销只负责撤自己那一笔，绝不覆盖别人后来写的。
   */
  restoreStoryboardDesign: (design: StoryboardDesign, documentId: string, index: number) => void
  /** 恢复整套文档集合 + 激活 id（项目载入专用，不标脏）。 */
  hydrateWorkbenchDocuments: (documents: WorkbenchDocument[], activeId: string | null) => void
  /**
   * 改一份**已有的**方案：`edit` 拿此刻存着的那份、交回改好的，当场落下。界面、助手、执行写回都走这一扇门——
   * 渲染时、等待之前读到的方案递不进来，一次动作里连着改两下，第二下看得见第一下。
   * 方案按两个 id 钉死，不猜「正在看的是哪份」。原样返回 = 没有改动：不翻草稿、不存盘。
   * 返回落下后的方案；null = 没写（方案已经不在，或改完存不了）。`syncSource`：这次是照原稿改的（助手写回）。
   */
  editStoryboardPlan: (target: { documentId: string; designId: string; syncSource?: boolean; changeId?: string; deletion?: StoryboardDeletion; recordHistory?: boolean }, edit: StoryboardPlanEdit) => StoryboardDesign | null
  /**
   * 作者交来**一整份**（规划落库、演示与示例落地）：没有「在哪份上改」可言，才走这里。
   * 谁能调它由 `scripts/check-storyboard-owner.mjs` 按文件点名；改已有方案走 `editStoryboardPlan`。
   */
  setStoryboardPlan: (plan: StoryboardPlan | null, documentId?: string, storyboardId?: string, syncSource?: boolean, createNew?: false | StoryboardInitiator, history?: { changeId?: string; recordHistory?: boolean }) => StoryboardDesign | null
  /** 撤销当前分镜方案的最近一步（手工或助手），回到动手之前。 */
  undoStoryboardPlan: (documentId: string, designId: string) => boolean
  /** 重做当前分镜方案刚撤销的一步。 */
  redoStoryboardPlan: (documentId: string, designId: string) => boolean
  /** 助手 `undo` 工具按 changeId 撤回分镜改动：只能撤栈顶那一步，上面压了新改动就报过期。 */
  undoStoryboardChangeId: (changeId: string) => { ok: true } | { ok: false; code: 'undo_token_invalid' | 'undo_stale_revision' }
  /** 首次行内/批量生成把方案「落进画布」后调用：方案保留、转已落画布（卡片留痕）。按 documentId 索引；缺省回退 activeDocumentId。 */
  commitStoryboardPlan: (documentId?: string, storyboardId?: string) => void
  /** 丢弃方案：清空该文档的方案（卡片随之消失）。按 documentId 索引；缺省回退 activeDocumentId。 */
  discardStoryboardPlan: (documentId?: string) => void
  /** 项目载入专用：恢复整套方案映射，不标脏。 */
  hydrateStoryboardDesigns: (entries: Record<string, StoryboardDesign[]>) => void
}

type WorkbenchState = {
  activeDocumentId: string
  workspaceMode: 'creation' | 'storyboard' | 'generation' | 'preview'
} & TimelineHost & WorkbenchDocumentSlice

const planAspect = (plan?: StoryboardPlan) => (plan && !isEmptyStoryboardPlan(plan) ? planDefaultAspect(plan) : undefined)

/** 这份分镜自己的画幅变了，片子才跟着换，⌘Z 能退。改别的（标题、台词、加一镜）不碰片子的画幅。 */
function filmFollowsPlan(state: TimelineHost, plan: StoryboardPlan, before?: StoryboardPlan) {
  const aspectRatio = planAspect(plan)
  if (aspectRatio === planAspect(before) || !isPreviewAspectRatio(aspectRatio)) return null
  return commitTimelineEdit(state, [{ kind: 'aspect', aspectRatio, authority: 'storyboard' }], { byHand: false })
}

/** 已有方案换上新内容：回到草稿、标题跟着方案走。整份替换和「在最新那份上改」共用。 */
function withPlan(state: WorkbenchState, design: StoryboardDesign, plan: StoryboardPlan, syncSource: boolean): StoryboardDesign {
  return {
    ...design,
    plan,
    title: plan.title.trim() || design.title,
    committed: false,
    status: 'draft',
    sourceDocumentUpdatedAt: syncSource
      ? state.workbenchDocuments.find((document) => document.id === design.documentId)?.updatedAt ?? Date.now()
      : design.sourceDocumentUpdatedAt,
    updatedAt: Date.now(),
  }
}

type WorkbenchSliceCreator<T> = StateCreator<
  WorkbenchState,
  [['zustand/subscribeWithSelector', never]],
  [],
  T
>

/** 初始文档（模块级单例）：保证 workbenchDocuments[0] 与 activeDocumentId 指向同一篇。 */
const INITIAL_DOCUMENT = createDefaultWorkbenchDocument()

function resolveTargetDocumentId(documentId: string | undefined, get: () => WorkbenchState): string | null {
  const target = typeof documentId === 'string' && documentId.trim() ? documentId.trim() : get().activeDocumentId
  return target || null
}

function findDesign(state: WorkbenchState, id: string | null | undefined, documentId: string): StoryboardDesign | undefined {
  return state.storyboardDesignsByDocumentId[documentId]?.find((design) => design.id === id)
}

/**
 * 侧栏上那一行叫什么。**同一篇原稿里两行不许同名**——同名的两行在用户眼里就是「同一个」，
 * 而空白新建的 plan.title 本来就是空串，于是第二次新建看起来和第一次一模一样
 * （2026-09-21 真机截图：左栏两行都写着「分镜方案」）。
 *
 * 规则：基名没被占就用基名，占了就取**最小可用**序号（不是「已有几个 + 1」——删掉中间一个之后
 * 那个算法会重新发出一个已经在用的号）。
 */
function uniqueDesignTitle(existing: readonly StoryboardDesign[], base: string): string {
  const taken = new Set(existing.map((design) => design.title.trim()).filter(Boolean))
  if (!taken.has(base)) return base
  for (let index = 2; ; index += 1) {
    const candidate = `${base} ${index}`
    if (!taken.has(candidate)) return candidate
  }
}

/**
 * 这篇原稿里等人来写的那份起手式。交来一整份（助手写、「拆成镜头」）就写进它，项目里不多出一份空的；
 * 他正看着的那份优先。他动过的不算（`isUntouchedStarterPlan`），放上过画布的也不算。
 */
function waitingStarter(state: WorkbenchState, documentId: string): StoryboardDesign | undefined {
  const waiting = (state.storyboardDesignsByDocumentId[documentId] ?? []).filter(design => !design.committed && isUntouchedStarterPlan(design.plan))
  return waiting.find(design => design.id === state.activeStoryboardId) ?? waiting[0]
}

/** 这篇原稿里已经有写过的方案：助手这次可能接着写它、也可能另写一份，落下来以前不猜是哪份。 */
export const hasWrittenStoryboard = (state: Pick<WorkbenchState, 'storyboardDesignsByDocumentId'>, documentId: string): boolean =>
  (state.storyboardDesignsByDocumentId[documentId] ?? []).some((design) => !isUntouchedStarterPlan(design.plan))

/** 交来的一份没说画幅时用哪个：他在等着的起手式上选过就跟他选的，否则跟项目预览。 */
export function defaultAspectOfWrittenPlan(state: WorkbenchState, documentId: string): string {
  const chosen = waitingStarter(state, documentId)?.plan.aspectRatio
  return chosen !== undefined && chosen !== createEmptyStoryboardPlan().aspectRatio ? chosen : selectPrimaryAspect(state)
}

function createDesign(documentId: string, plan: StoryboardPlan, sourceDocumentUpdatedAt: number, title?: string): StoryboardDesign {
  const now = Date.now()
  return {
    id: mintStoryboardDesignId(),
    documentId,
    title: title?.trim() || plan.title.trim(),
    plan,
    committed: false,
    status: 'draft',
    sourceDocumentUpdatedAt,
    createdAt: now,
    updatedAt: now,
  }
}

export const createWorkbenchDocumentSlice = (
  set: Parameters<WorkbenchSliceCreator<WorkbenchDocumentSlice>>[0],
  get: Parameters<WorkbenchSliceCreator<WorkbenchDocumentSlice>>[1],
  _store: Parameters<WorkbenchSliceCreator<WorkbenchDocumentSlice>>[2],
  projectPlan: (design: StoryboardDesign) => void,
  copyPlan: (source: StoryboardDesign) => StoryboardPlan | null,
  readCanvas: () => StoryboardDeletionCanvas,
): WorkbenchDocumentSlice => ({
  workbenchDocuments: [INITIAL_DOCUMENT],
  activeDocumentId: INITIAL_DOCUMENT.id,
  storyboardDesignsByDocumentId: {},
  storyboardHistoryByDesignId: {},
  activeStoryboardId: null,
  storyboardRowFocus: null,
  setStoryboardRowFocus: (storyboardRowFocus) => set({ storyboardRowFocus }),
  storyboardFollow: null,
  beginStoryboardWriting: ({ turnId, documentId, askedAt }) => {
    const state = get()
    if (state.storyboardFollow?.turnId === turnId) return
    const free = leftSideIsFree(state, documentId, askedAt)
    set({ storyboardFollow: { turnId, waiting: free, ...(askedAt === undefined ? {} : { askedAt }) } })
    if (!free || hasWrittenStoryboard(state, documentId)) return
    const paper = waitingStarter(state, documentId) ?? get().addStoryboardDesign({ initiator: 'user', documentId })
    if (paper) set((current) => followAssistant(current, documentId, paper.id))
  },
  endStoryboardWriting: () => { if (get().storyboardFollow) set({ storyboardFollow: null }) },
  followStoryboardWrite: (documentId, designId) => set((state) => followAssistant(state, documentId, designId)),
  openStoryboardDesign: (id, documentId) => set((state) => (findDesign(state, id, documentId) ? openedStoryboard(documentId, id) : state)),
  setWorkbenchDocument: (workbenchDocument) => {
    const normalized = normalizeWorkbenchDocument(workbenchDocument)
    set((state) => {
      const exists = state.workbenchDocuments.some((d) => d.id === normalized.id)
      return {
        workbenchDocuments: exists
          ? state.workbenchDocuments.map((d) => (d.id === normalized.id ? normalized : d))
          : [...state.workbenchDocuments, normalized],
        activeDocumentId: exists ? state.activeDocumentId : normalized.id,
        activeStoryboardId: exists ? state.activeStoryboardId : null,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  addWorkbenchDocument: () => {
    const doc = createDefaultWorkbenchDocument()
    set((state) => ({
      workbenchDocuments: [...state.workbenchDocuments, doc],
      activeDocumentId: doc.id,
      activeStoryboardId: null,
      persistRevision: state.persistRevision + 1,
    }))
    return doc
  },
  deleteWorkbenchDocument: (id) => {
    if (typeof id !== 'string' || !id.trim()) return
    set((state) => {
      if (state.workbenchDocuments.length <= 1) return state // 至少保留一篇
      const target = state.workbenchDocuments.find((d) => d.id === id)
      if (!target) return state
      const next = state.workbenchDocuments.filter((d) => d.id !== id)
      const nextActive = state.activeDocumentId === id ? next[0].id : state.activeDocumentId
      const removedDesignIds = (state.storyboardDesignsByDocumentId[id] ?? []).map((design) => design.id)
      const nextDesigns = { ...state.storyboardDesignsByDocumentId }
      delete nextDesigns[id]
      const activeStoryboardId = state.activeDocumentId === id ? null : state.activeStoryboardId
      return {
        workbenchDocuments: next,
        activeDocumentId: nextActive,
        storyboardDesignsByDocumentId: nextDesigns,
        storyboardHistoryByDesignId: dropStoryboardHistory(state.storyboardHistoryByDesignId, removedDesignIds),
        activeStoryboardId,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  renameWorkbenchDocument: (id, title) => {
    const trimmed = (title || '').trim()
    if (!trimmed) return
    set((state) => {
      if (!state.workbenchDocuments.some((d) => d.id === id)) return state
      return {
        workbenchDocuments: state.workbenchDocuments.map((d) => (d.id === id ? { ...d, title: trimmed, updatedAt: Date.now() } : d)),
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  setActiveDocumentId: (id) => {
    if (typeof id !== 'string' || !id.trim()) return
    set((state) => {
      if (!state.workbenchDocuments.some((d) => d.id === id)) return state
      if (state.activeDocumentId === id) return state
      return { activeDocumentId: id, activeStoryboardId: null }
    })
  },
  hydrateWorkbenchDocuments: (documents, activeId) => {
    const normalized = documents.map(normalizeWorkbenchDocument)
    const safe = normalized.length ? normalized : [createDefaultWorkbenchDocument()]
    const active = safe.some((d) => d.id === activeId) ? (activeId as string) : safe[0].id
    set({ workbenchDocuments: safe, activeDocumentId: active, activeStoryboardId: null, storyboardRowFocus: null })
  },
  setActiveStoryboardId: (id, documentId) => {
    if (id === null) {
      set({ activeStoryboardId: null })
      return
    }
    const target = resolveTargetDocumentId(documentId, get)
    if (!target) return
    set((state) => {
      const design = findDesign(state, id, target)
      if (!design) return state
      return {
        activeDocumentId: target,
        activeStoryboardId: id,
      }
    })
  },
  addStoryboardDesign: ({ initiator, documentId, source, identity, changeId }) => {
    const target = resolveTargetDocumentId(documentId, get)
    if (!target) return null
    const state = get()
    const document = state.workbenchDocuments.find((item) => item.id === target)
    if (!document) return null
    if (identity && findDesign(state, identity.id, target)) return null
    const plan = source ? reconcilePlanShotDurations(source) : createEmptyStoryboardPlan(selectPrimaryAspect(state))
    const starter = identity ? waitingStarter(state, target) : undefined
    const existing = (state.storyboardDesignsByDocumentId[target] ?? []).filter((design) => design !== starter)
    const fallback = i18n.t('storyboardEditor.planCard.defaultTitle')
    // 模型给了名字就用模型的（2026-09-21 拍板：Agent 方案标题 = 模型给的）；
    // 没给、或者是手动新建 / 复制，就沿用同一套编号，两条路一个 owner。
    const title = identity?.title.trim() || uniqueDesignTitle(existing, (source ? plan.title.trim() : '') || fallback)
    // 空白新建**只给行一个名字，不写进 plan**：往 plan 里写了名字，它就不再是没人动过的起手式
    // （`isUntouchedStarterPlan`），Agent 下一份方案会**再开一份**，而不是写进它。
    const nextPlan = source ? { ...plan, title } : plan
    const design = { ...createDesign(target, nextPlan, document.updatedAt, title), ...(identity ? { id: identity.id } : {}) }
    if (!designWritable(design, 'addStoryboardDesign')) return null
    set((current) => {
      const designs = current.storyboardDesignsByDocumentId[target] ?? []
      const history = source && changeId
        ? pushStoryboardHistory(current.storyboardHistoryByDesignId, design.id, {
          before: starter?.plan ?? createEmptyStoryboardPlan(nextPlan.aspectRatio),
          after: design.plan,
          changeId,
        })
        : current.storyboardHistoryByDesignId
      return {
        storyboardDesignsByDocumentId: {
          ...current.storyboardDesignsByDocumentId,
          [target]: starter ? designs.map((item) => (item.id === starter.id ? design : item)) : [...designs, design],
        },
        storyboardHistoryByDesignId: history,
        ...(starter && current.activeStoryboardId === starter.id ? { activeStoryboardId: design.id } : {}),
        ...activationAfterCreate(current, initiator, target, design.id),
        ...filmFollowsPlan(current, plan),
        persistRevision: current.persistRevision + 1,
      }
    })
    if (source) projectPlan(design)
    return design
  },
  duplicateStoryboardDesign: (id, documentId) => {
    const target = resolveTargetDocumentId(documentId, get)
    if (!target) return null
    const source = findDesign(get(), id, target)
    if (!source) return null
    const plan = copyPlan(source)
    return plan ? get().addStoryboardDesign({ initiator: 'user', documentId: target, source: plan }) : null
  },
  renameStoryboardDesign: (id, title) => {
    const trimmed = title.trim()
    if (!trimmed) return
    set((state) => {
      for (const [documentId, designs] of Object.entries(state.storyboardDesignsByDocumentId)) {
        const currentDesign = designs.find((design) => design.id === id)
        if (!currentDesign) continue
        const renamedDesign = { ...currentDesign, title: trimmed, updatedAt: Date.now(), plan: { ...currentDesign.plan, title: trimmed } }
        return {
          storyboardDesignsByDocumentId: {
            ...state.storyboardDesignsByDocumentId,
            [documentId]: designs.map((design) => (design.id === id ? renamedDesign : design)),
          },
          storyboardHistoryByDesignId: pushStoryboardHistory(state.storyboardHistoryByDesignId, id, { before: currentDesign.plan, after: renamedDesign.plan }),
          persistRevision: state.persistRevision + 1,
        }
      }
      return state
    })
  },
  deleteStoryboardDesign: (id, documentId) => {
    const target = resolveTargetDocumentId(documentId, get)
    if (!target) return
    set((state) => {
      const designs = state.storyboardDesignsByDocumentId[target] ?? []
      if (!designs.some((design) => design.id === id)) return state
      const nextDesigns = designs.filter((design) => design.id !== id)
      const deletingVisibleDesign = state.activeDocumentId === target && state.activeStoryboardId === id
      const nextActive = deletingVisibleDesign ? nextDesigns[0]?.id ?? null : state.activeStoryboardId
      return {
        storyboardDesignsByDocumentId: { ...state.storyboardDesignsByDocumentId, [target]: nextDesigns },
        storyboardHistoryByDesignId: dropStoryboardHistory(state.storyboardHistoryByDesignId, [id]),
        activeStoryboardId: nextActive,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  restoreStoryboardDesign: (restored, documentId, index) => {
    const design = withReconciledDurations(restored)
    if (!designWritable(design, 'restoreStoryboardDesign')) return
    set((state) => {
      const designs = state.storyboardDesignsByDocumentId[documentId] ?? []
      // 已经在了 = 这一笔撤过了，或者别人把同一个 id 写回来了。两种情况都不该再插一遍。
      if (designs.some((item) => item.id === design.id)) return state
      const next = [...designs]
      next.splice(Math.max(0, Math.min(index, next.length)), 0, design)
      return {
        storyboardDesignsByDocumentId: { ...state.storyboardDesignsByDocumentId, [documentId]: next },
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  editStoryboardPlan: ({ documentId, designId, syncSource = false, changeId, deletion, recordHistory = true }, edit) => {
    let landed: StoryboardDesign | null = null
    let changed = false
    set((state) => {
      const current = findDesign(state, designId, documentId)
      if (!current) return state
      const edited = applyPlanEdit(current.plan, edit)
      if (edited === current.plan) {
        landed = current
        return state
      }
      const next = withPlan(state, current, reconcilePlanShotDurations(edited), syncSource)
      if (!designWritable(next, 'editStoryboardPlan')) return state
      landed = next
      changed = true
      const entry: StoryboardHistoryEntry = {
        before: current.plan,
        after: next.plan,
        ...(changeId ? { changeId } : {}),
        ...(deletion ? { deletion } : {}),
      }
      return {
        storyboardDesignsByDocumentId: {
          ...state.storyboardDesignsByDocumentId,
          [documentId]: state.storyboardDesignsByDocumentId[documentId]!.map((design) => (design === current ? next : design)),
        },
        ...(recordHistory ? { storyboardHistoryByDesignId: pushStoryboardHistory(state.storyboardHistoryByDesignId, designId, entry) } : {}),
        ...filmFollowsPlan(state, next.plan, current.plan),
        persistRevision: state.persistRevision + 1,
      }
    })
    if (landed && changed) projectPlan(landed)
    return landed
  },
  setStoryboardPlan: (incoming, documentId, storyboardId, syncSource = false, createNew: false | StoryboardInitiator = false, history) => {
    // P0-6:方案是 per-project 持久化产物 → bump persistRevision 触发防抖落盘(否则用户手改的方案不保存)。
    // 写/改方案一律置草稿态(被编辑即与画布上旧节点不一致)。P4:按 documentId 索引（缺省回退激活文档）。
    const storyboardPlan = incoming && reconcilePlanShotDurations(incoming)
    const target = resolveTargetDocumentId(documentId, get)
    if (!target) return null
    let appliedDesign: StoryboardDesign | null = null
    set((state) => {
      const designs = state.storyboardDesignsByDocumentId[target] ?? []
      // A new planner run must not reuse a design the user selected while the
      // async result was in flight. Ordinary UI and compatibility calls keep
      // updating the currently visible design.
      const active = storyboardId
        ? findDesign(state, storyboardId, target)
        : createNew !== false
          ? waitingStarter(state, target)
          : findDesign(state, state.activeStoryboardId, target)
      // A revision whose target was deleted while the planner was running is
      // obsolete. Do not resurrect it as a new design.
      if (storyboardId && !active) return state
      if (storyboardPlan === null) {
        if (!active) return state
        const nextDesigns = designs.filter((design) => design.id !== active.id)
        const deletingVisibleDesign = state.activeDocumentId === target && state.activeStoryboardId === active.id
        const nextActive = deletingVisibleDesign ? nextDesigns[0]?.id ?? null : state.activeStoryboardId
        return {
          storyboardDesignsByDocumentId: { ...state.storyboardDesignsByDocumentId, [target]: nextDesigns },
          storyboardHistoryByDesignId: dropStoryboardHistory(state.storyboardHistoryByDesignId, [active.id]),
          activeStoryboardId: nextActive,
          persistRevision: state.persistRevision + 1,
        }
      }
      const nextDesign = active
        ? withPlan(state, active, storyboardPlan, syncSource)
        : createDesign(target, storyboardPlan, state.workbenchDocuments.find((document) => document.id === target)?.updatedAt ?? Date.now())
      if (!designWritable(nextDesign, 'setStoryboardPlan')) return state
      appliedDesign = nextDesign
      const nextDesigns = active ? designs.map((design) => (design.id === active.id ? nextDesign : design)) : [...designs, nextDesign]
      const recordHistory = history?.recordHistory !== false
      const nextHistory = active && recordHistory && active.plan !== nextDesign.plan
        ? pushStoryboardHistory(state.storyboardHistoryByDesignId, nextDesign.id, {
          before: active.plan,
          after: nextDesign.plan,
          ...(history?.changeId ? { changeId: history.changeId } : {}),
        })
        : state.storyboardHistoryByDesignId
      // 助手写的（新建、或写进起手式）看左边空不空；没说发起人 = 他在编辑器里直接动手，新建了就看那份，改已有的不动。
      const reveal = createNew === 'agent' || (!active && state.activeDocumentId === target && state.activeStoryboardId === null)
      return {
        storyboardDesignsByDocumentId: { ...state.storyboardDesignsByDocumentId, [target]: nextDesigns },
        storyboardHistoryByDesignId: nextHistory,
        ...filmFollowsPlan(state, storyboardPlan, active?.plan),
        ...(reveal ? activationAfterCreate(state, createNew || 'user', target, nextDesign.id) : {}),
        persistRevision: state.persistRevision + 1,
      }
    })
    if (appliedDesign) projectPlan(appliedDesign)
    return appliedDesign
  },
  undoStoryboardPlan: (documentId, designId) => {
    const state = get()
    const design = findDesign(state, designId, documentId)
    const stack = state.storyboardHistoryByDesignId[designId]
    if (!design || !stack?.past.length) return false
    const entry = stack.past.at(-1)!
    if (entry.deletion) restoreStoryboardDeletion(design.plan, entry.deletion, readCanvas())
    let landed: StoryboardDesign | null = null
    set((current) => {
      const liveDesign = findDesign(current, designId, documentId)
      const liveStack = current.storyboardHistoryByDesignId[designId]
      if (!liveDesign || !liveStack?.past.length) return current
      const top = liveStack.past.at(-1)!
      const next = withPlan(current, liveDesign, reconcilePlanShotDurations(top.before), false)
      if (!designWritable(next, 'undoStoryboardPlan')) return current
      landed = next
      return {
        storyboardDesignsByDocumentId: {
          ...current.storyboardDesignsByDocumentId,
          [documentId]: current.storyboardDesignsByDocumentId[documentId]!.map((item) => (item === liveDesign ? next : item)),
        },
        storyboardHistoryByDesignId: {
          ...current.storyboardHistoryByDesignId,
          [designId]: { past: liveStack.past.slice(0, -1), future: [...liveStack.future, top] },
        },
        ...filmFollowsPlan(current, next.plan, liveDesign.plan),
        persistRevision: current.persistRevision + 1,
      }
    })
    if (landed) projectPlan(landed)
    return Boolean(landed)
  },
  redoStoryboardPlan: (documentId, designId) => {
    const state = get()
    const design = findDesign(state, designId, documentId)
    const stack = state.storyboardHistoryByDesignId[designId]
    if (!design || !stack?.future.length) return false
    const entry = stack.future.at(-1)!
    let nextDeletion = entry.deletion
    if (entry.deletion?.canvas?.nodes.length) {
      const removedIds = new Set([...entry.deletion.removed].map(stableShotId))
      const removedRows = design.plan.shots.filter((shot) => removedIds.has(stableShotId(shot)))
      if (removedRows.length) {
        const nodeIds = entry.deletion.canvas.nodes.map((node) => node.id)
        nextDeletion = deleteStoryboardRows(design.plan, removedRows, nodeIds, readCanvas()).undo
      }
    }
    let landed: StoryboardDesign | null = null
    set((current) => {
      const liveDesign = findDesign(current, designId, documentId)
      const liveStack = current.storyboardHistoryByDesignId[designId]
      if (!liveDesign || !liveStack?.future.length) return current
      const top = liveStack.future.at(-1)!
      const next = withPlan(current, liveDesign, reconcilePlanShotDurations(top.after), false)
      if (!designWritable(next, 'redoStoryboardPlan')) return current
      landed = next
      const reapplied: StoryboardHistoryEntry = nextDeletion ? { ...top, deletion: nextDeletion } : top
      return {
        storyboardDesignsByDocumentId: {
          ...current.storyboardDesignsByDocumentId,
          [documentId]: current.storyboardDesignsByDocumentId[documentId]!.map((item) => (item === liveDesign ? next : item)),
        },
        storyboardHistoryByDesignId: {
          ...current.storyboardHistoryByDesignId,
          [designId]: { past: [...liveStack.past, reapplied], future: liveStack.future.slice(0, -1) },
        },
        ...filmFollowsPlan(current, next.plan, liveDesign.plan),
        persistRevision: current.persistRevision + 1,
      }
    })
    if (landed) projectPlan(landed)
    return Boolean(landed)
  },
  undoStoryboardChangeId: (changeId) => {
    const state = get()
    for (const [designId, stack] of Object.entries(state.storyboardHistoryByDesignId)) {
      if (stack.past.at(-1)?.changeId === changeId) {
        for (const [documentId, designs] of Object.entries(state.storyboardDesignsByDocumentId)) {
          if (designs.some((design) => design.id === designId)) {
            return get().undoStoryboardPlan(documentId, designId) ? { ok: true } : { ok: false, code: 'undo_stale_revision' }
          }
        }
        return { ok: false, code: 'undo_token_invalid' }
      }
      if (stack.past.some((entry) => entry.changeId === changeId)) return { ok: false, code: 'undo_stale_revision' }
    }
    return { ok: false, code: 'undo_token_invalid' }
  },
  commitStoryboardPlan: (documentId, storyboardId) => {
    // v5 起没有「确认落画布」按钮:首次行内/批量生成即落画布并调用本方法。方案保留(卡片留痕)、转已落画布,bump 落盘 committed 状态。
    const target = resolveTargetDocumentId(documentId, get)
    if (!target) return
    set((state) => {
      const designs = state.storyboardDesignsByDocumentId[target] ?? []
      // An explicit id is an exact commit contract. If that design disappeared
      // while canvas landing was in flight, committing a sibling is corruption.
      const active = storyboardId === undefined
        ? findDesign(state, state.activeStoryboardId, target) ?? designs[0]
        : findDesign(state, storyboardId, target)
      if (storyboardId !== undefined && !active) return state
      if (!active || active.committed) return state
      const nextDesigns = active ? designs.map((design) => design.id === active.id ? { ...design, committed: true, status: 'committed' as const, updatedAt: Date.now() } : design) : designs
      return {
        storyboardDesignsByDocumentId: { ...state.storyboardDesignsByDocumentId, [target]: nextDesigns },
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  discardStoryboardPlan: (documentId) => {
    const target = resolveTargetDocumentId(documentId, get)
    if (!target) return
    set((state) => {
      const designs = state.storyboardDesignsByDocumentId[target] ?? []
      const active = findDesign(state, state.activeStoryboardId, target) ?? designs[0]
      const nextDesigns = active ? designs.filter((design) => design.id !== active.id) : []
      const deletingVisibleDesign = state.activeDocumentId === target && state.activeStoryboardId === active?.id
      const nextActive = deletingVisibleDesign ? nextDesigns[0]?.id ?? null : state.activeStoryboardId
      return {
        storyboardDesignsByDocumentId: { ...state.storyboardDesignsByDocumentId, [target]: nextDesigns },
        storyboardHistoryByDesignId: active ? dropStoryboardHistory(state.storyboardHistoryByDesignId, [active.id]) : state.storyboardHistoryByDesignId,
        activeStoryboardId: nextActive,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  hydrateStoryboardDesigns: (entries) => {
    const safeEntries: Record<string, StoryboardDesign[]> = {}
    for (const [documentId, designs] of Object.entries(entries)) {
      const safe = designs.filter((design) => design && design.documentId === documentId && design.plan).map(withReconciledDurations)
      if (!safe.length) continue
      safeEntries[documentId] = safe
    }
    const activeDocumentId = get().activeDocumentId
    const activeStoryboardId = safeEntries[activeDocumentId]?.[0]?.id ?? null
    set({ storyboardDesignsByDocumentId: safeEntries, storyboardHistoryByDesignId: {}, activeStoryboardId })
  },
})
