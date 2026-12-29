import equal from 'fast-deep-equal'
import { unwrapIpcResult } from '../../../../electron/shared/contracts/ipcResult'
import { useWorkbenchStore } from '../../workbenchStore'
import { itemsOf } from '../kernel/timelineKernel'
import { loadTimeline, saveTimeline, type KernelTimeline, type UnreadTimelineContent } from '../kernel/timelineSavedForm'
import { inPresentView, liveTimeline, sameTimelineContent, shownTimeline } from '../timelineCommit'
import { contentIdOf, openVersionKeeper } from './timelineVersionKeeper'
import { timelineVersionBridge, useTimelineVersionStore } from './timelineVersionStore'

const sameSavedUnread = (
  base: KernelTimeline,
  left: UnreadTimelineContent | null | undefined,
  right: UnreadTimelineContent | null | undefined,
): boolean =>
  (left ?? null) === (right ?? null) ||
  equal(
    JSON.parse(JSON.stringify(saveTimeline(base, left ?? null))),
    JSON.parse(JSON.stringify(saveTimeline(base, right ?? null))),
  )

/** 打开留过的那一版。它是另存的一份，看它不动现在这条片子。 */
export async function readCut(id: string, expectedKeeper = openVersionKeeper()): Promise<ReturnType<typeof loadTimeline>> {
  const bridge = timelineVersionBridge()
  if (!expectedKeeper || openVersionKeeper() !== expectedKeeper || !bridge) {
    throw new Error('no open project to read a timeline version from')
  }
  const raw = unwrapIpcResult(await bridge.read(expectedKeeper.projectId, id), 'nomi:projects:timeline-version-read').timeline
  if (openVersionKeeper() !== expectedKeeper) throw new Error('project closed while going back')
  return loadTimeline(raw)
}

/**
 * 回到这一版。先把现在这版留好（留不成就停住，一处不动），再换上那一版。
 * 换的只有怎么剪：清晰度、质量、缩放都留在原处，和撤销一个分法；播放头也留在原处，那一版短就停在片尾。
 * 在撤销看来这是普通的一步，⌘Z 也退得回来。他正看着的是另一版（助手替他回的），眼前就不动。
 * 给回换掉的那一版是哪一行：回到它就是退之前。原来是空片子就没有。
 */
export async function goBackToCut(id: string): Promise<string | undefined> {
  const keeper = openVersionKeeper()
  if (!keeper) throw new Error('no open project to read a timeline version from')
  const assertSameProject = () => {
    if (openVersionKeeper() !== keeper) throw new Error('project closed while going back')
  }
  const cut = await readCut(id, keeper)
  assertSameProject()
  // 留的那一刻要是又有人动了，再留一次：换掉的一定是留过的那一份。
  while (true) {
    assertSameProject()
    const kept = await keeper.keepNow()
    assertSameProject()
    if (kept === useWorkbenchStore.getState().timeline) break
  }
  const { timeline: left } = useWorkbenchStore.getState()
  useWorkbenchStore.setState((state) => {
    const { timelineVersionsOpen: open } = state
    const another = Boolean(open?.viewed && open.viewed.id !== id)
    const livePlayhead = open?.viewed?.from ?? state.timelinePlayheadFrame
    const resetView = (timeline: typeof state.timeline) => {
      const there = new Set(itemsOf(timeline).map((item) => item.id))
      return {
        timelineVersionsOpen: open && { viewed: null },
        timelinePlayheadFrame: timeline.playheadFrame,
        timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
        selectedTimelineClipIds: state.selectedTimelineClipIds.filter((clipId) => there.has(clipId)),
        timelinePlaying: false,
        timelineSplitMode: false,
        timelineSnapGuide: null,
        timelineLanding: null,
        timelineTrimFrame: null,
        timelineCaptionRowsHeld: 0,
      }
    }
    const equivalent = sameTimelineContent(state.timeline, cut.timeline) && sameSavedUnread(cut.timeline, state.unreadTimelineContent, cut.unread)
    if (equivalent) {
      if (another || !open?.viewed) return state
      const timeline = inPresentView(shownTimeline(state), state.timeline, state.timelinePlayheadFrame)
      return { timeline, ...resetView(timeline) }
    }
    const before = liveTimeline(state)
    const timeline = inPresentView(
      another ? state.timeline : shownTimeline(state),
      cut.timeline,
      another ? livePlayhead : state.timelinePlayheadFrame,
    )
    state.timelineHistory.record(before, timeline, { beforeUnread: state.unreadTimelineContent, afterUnread: cut.unread })
    const landed = { timeline, unreadTimelineContent: cut.unread, persistRevision: state.persistRevision + 1 }
    if (another) return landed
    return { ...landed, ...resetView(timeline) }
  })
  const content = await contentIdOf(left)
  if (openVersionKeeper() !== keeper) return undefined
  return useTimelineVersionStore.getState().rows?.find((row) => row.content === content)?.id
}
