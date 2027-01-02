import { registerHistoryShortcut, workspaceInputSurfaceIsActive } from '../shortcutSurface'
import { createStore } from 'zustand/vanilla'
import { temporal } from 'zundo'
import type { TimelineReceipt } from '../../../electron/shared/agentCapabilities/timelineWrite'
import type { EditingLayoutNow } from '../preview/panelLayout'
import type { KernelTimeline, UnreadTimelineContent } from '../timeline/kernel/timelineSavedForm'
import { isShortcutTextTarget } from '../../design/textEntry'

export type TimelineAgentUndoMetadata = Readonly<{
  projectId: string
  planId: string
  planSignature: string
  beforeRevision: string
  afterRevision: string
  changeId: string
  /** 改完时给的回执。同一份计划重发，原样再给一次。 */
  receipt: TimelineReceipt
  receiptProposalId: string
  approvalId: string
  actionHash: string
  /** 应用内 Agent 的回合编号。同一轮的几次改动合成一步撤销。 */
  turnId?: string
  /** 合进这一步的更早几次改动的撤销编号（模型手里可能还拿着它们）。 */
  mergedChangeIds?: readonly string[]
}>

/** 这一步一撤就一起退掉的几次改动，按先后。 */
export const changesOf = ({ mergedChangeIds = [], changeId }: TimelineAgentUndoMetadata): readonly string[] => [...mergedChangeIds, changeId]

/** 栈顶就是同一轮 Agent 刚写下的那一步、中间没别人改过时，给出合并后的记录；否则 undefined（照常另起一步）。 */
export function mergeAgentTurn(head: TimelineAgentUndoMetadata | undefined, next: TimelineAgentUndoMetadata): TimelineAgentUndoMetadata | undefined {
  if (!head || !next.turnId || head.turnId !== next.turnId || head.projectId !== next.projectId) return
  if (head.afterRevision !== next.beforeRevision) return
  return { ...next, beforeRevision: head.beforeRevision, mergedChangeIds: changesOf(head) }
}

type Frame<T> = { value?: T; metadata?: TimelineAgentUndoMetadata; unread?: UnreadTimelineContent | null }
export type HistoryDirection = 'undo' | 'redo'

let targetSequence = 0

// Only explicit domain commands record. Before travelling, supply the live value,
// including any untracked playhead, gesture or panel-size writes since the last step.
function createSessionHistory<T>(limit: number) {
  const sessionFrameStore = createStore(temporal<Frame<T>>(() => ({ value: undefined, metadata: undefined }), { limit }))
  let lastTarget = 0
  function activate() { lastTarget = ++targetSequence }
  const journal = sessionFrameStore.temporal
  // 撤掉之后又另起了一步：那几次改动从重做里丢掉了，历史仍记得它们是撤掉的。
  const discarded = new Map<string, readonly string[]>()
  const holds = (frame: Frame<T>, changeId: string) => Boolean(frame.metadata && changesOf(frame.metadata).includes(changeId))
  const unapplied = () => [sessionFrameStore.getState(), ...journal.getState().futureStates as Frame<T>[]]
  function discardRedoFrames() {
    for (const { metadata } of unapplied()) {
      if (metadata) for (const id of changesOf(metadata)) discarded.set(id, changesOf(metadata))
    }
  }
  function sync(value?: T, metadata?: TimelineAgentUndoMetadata, unread?: UnreadTimelineContent | null) {
    const present = sessionFrameStore.getState()
    if (present.value === value && present.metadata === metadata && present.unread === unread) return
    journal.getState().pause()
    try { sessionFrameStore.setState({ value, metadata, unread }, true) } finally { journal.getState().resume() }
  }
  function travelFrame(
    current: T,
    direction: HistoryDirection,
    discardRedo = false,
    currentUnread?: UnreadTimelineContent | null,
  ): { value: T; unread?: UnreadTimelineContent | null } | undefined {
    const history = journal.getState()
    if (!(direction === 'undo' ? history.pastStates : history.futureStates).length) return
    activate()
    const present = sessionFrameStore.getState()
    const unread = currentUnread !== undefined ? currentUnread : present.unread
    // 现值要带着它那一步的记录走，否则撤销再重做之后认不出是哪一次改动。
    sync(current, present.metadata, unread)
    history[direction]()
    if (discardRedo) { discardRedoFrames(); journal.setState({ futureStates: [] }) }
    const landed = sessionFrameStore.getState()
    return landed.value === undefined ? undefined : { value: landed.value, unread: landed.unread }
  }
  return {
    activate,
    release() {
      sync(undefined)
      journal.getState().clear()
      discarded.clear()
      lastTarget = 0
    },
    get lastTarget() { return lastTarget },
    temporal: journal,
    // Enumerable session material for the project asset-liveness scan.
    get entries() { return journal.getState() },
    /**
     * Agent 那一次改动落在哪一步、那一步现在是什么下场；历史里已经没有它（换了项目、超出步数上限）时 undefined。
     * latest = 上面最多只压着创作者自己的步骤。changeIds = 这一步一撤就一起退掉的全部改动。
     */
    stepOf(changeId: string): { state: 'latest' | 'buried' | 'undone'; changeIds: readonly string[] } | undefined {
      const past = journal.getState().pastStates as Frame<T>[]
      const at = past.findIndex(frame => holds(frame, changeId))
      if (at >= 0) return { state: past.slice(at + 1).some(frame => frame.metadata) ? 'buried' : 'latest', changeIds: changesOf(past[at]!.metadata!) }
      const metadata = unapplied().find(frame => holds(frame, changeId))?.metadata
      const changeIds = metadata ? changesOf(metadata) : discarded.get(changeId)
      return changeIds ? { state: 'undone', changeIds } : undefined
    },
    record(
      before: T,
      after: T,
      options: {
        metadata?: TimelineAgentUndoMetadata
        target?: boolean
        beforeUnread?: UnreadTimelineContent | null
        afterUnread?: UnreadTimelineContent | null
      } = {},
    ) {
      if (options.target !== false) activate()
      const { metadata } = options
      const beforeUnread = 'beforeUnread' in options ? options.beforeUnread : sessionFrameStore.getState().unread
      const afterUnread = 'afterUnread' in options ? options.afterUnread : beforeUnread
      discardRedoFrames()
      sync(before, metadata, beforeUnread)
      sessionFrameStore.setState({ value: after, metadata: undefined, unread: afterUnread }, true)
    },
    /** 不新增一步：把栈顶那一步的记录换掉，现值换成 after。撤销仍回到那一步之前。 */
    amend(after: T, metadata: TimelineAgentUndoMetadata) {
      const top = journal.getState().pastStates.at(-1)
      if (!top) return
      activate()
      discardRedoFrames()
      journal.setState(state => ({ pastStates: [...state.pastStates.slice(0, -1), { ...top, metadata }], futureStates: [] }))
      sync(after, undefined, sessionFrameStore.getState().unread)
    },
    travelFrame,
    travel(current: T, direction: HistoryDirection, discardRedo = false): T | undefined {
      return travelFrame(current, direction, discardRedo)?.value
    },
    checkpoint(current: T) {
      // zundo 2.3 mutates the outgoing array during eviction and travel.
      const { pastStates, futureStates } = journal.getState()
      const previousTarget = lastTarget
      const { metadata, unread } = sessionFrameStore.getState()
      const saved = { pastStates: [...pastStates], futureStates: [...futureStates] }
      return () => {
        sync(current, metadata, unread)
        lastTarget = previousTarget
        journal.setState(saved)
      }
    },
  }
}

export function createTimelineHistory() {
  const history = createSessionHistory<KernelTimeline>(30)
  let gesture: { token: symbol; base: KernelTimeline; restore: () => void; head: object } | undefined
  const isLive = () => gesture?.head === history.entries.pastStates.at(-1)
  const releaseFrames = history.release
  return Object.assign(history, {
    release() { gesture = undefined; releaseFrames() },
    /** 正在拖：按下之前的时间轴，每次移动都从它重算。null = 拖到一半别处改过时间轴，这次手势作废。undefined = 没在拖（或在拖的不是这一次）。 */
    gestureBase(token = gesture?.token) { return gesture && gesture.token === token ? (isLive() ? gesture.base : null) : undefined },
    /** 拖动当中画布换了产物或删了节点：按下之前的那一份也跟着改，接着拖不会把它盖回去。 */
    rebaseGesture(change: (base: KernelTimeline) => KernelTimeline) { if (gesture && isLive()) gesture.base = change(gesture.base) },
    travelWithUnread(current: KernelTimeline, direction: HistoryDirection, currentUnread?: UnreadTimelineContent | null) {
      return history.travelFrame(current, direction, false, currentUnread)
    },
    capture(base: KernelTimeline, unread?: UnreadTimelineContent | null) {
      if (gesture?.base === base && isLive()) return gesture.token
      const restore = history.checkpoint(base)
      history.record(base, base, unread !== undefined ? { beforeUnread: unread } : undefined)
      const token = Symbol('timeline gesture')
      gesture = { token, base, restore, head: history.entries.pastStates.at(-1)! }
      return token
    },
    finishGesture(token: symbol | undefined) {
      if (gesture?.token === token) gesture = undefined
    },
    cancelGesture(token = gesture?.token) {
      if (!gesture || token !== gesture.token || !isLive()) return
      const { base, restore } = gesture
      gesture = undefined
      restore()
      return base
    },
  })
}
export const createLayoutHistory = () => createSessionHistory<EditingLayoutNow>(20)

type PreviewHistory = {
  editingPanelHistory: ReturnType<typeof createLayoutHistory>
  timelineHistory: ReturnType<typeof createTimelineHistory>
  undoEditingPanelLayout(): boolean
}

export function registerPreviewLayoutHistoryShortcut(host: { current: Element | null }, read: () => PreviewHistory) {
  return registerHistoryShortcut('layout', () => {
    const { editingPanelHistory, timelineHistory } = read()
    return workspaceInputSurfaceIsActive(host.current) && editingPanelHistory.lastTarget > timelineHistory.lastTarget
  }, (direction, event) => {
    if (isShortcutTextTarget(event.target)) return false
    // Layout is undo-only. Its redo chord must not reach the timeline.
    if (direction === 'undo') read().undoEditingPanelLayout()
  })
}
