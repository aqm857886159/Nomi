import { useWorkbenchStore } from '../../workbenchStore'
import { itemsOf } from '../kernel/timelineKernel'
import { loadTimeline, type SavedTimeline } from '../kernel/timelineSavedForm'
import { inPresentView, liveTimeline, shownTimeline } from '../timelineCommit'
import { contentIdOf } from './timelineVersionContent'
import { openVersionKeeper } from './timelineVersionKeeper'
import { readVersion, useTimelineVersionStore } from './timelineVersionStore'

async function readSaved(id: string, expectedKeeper = openVersionKeeper()): Promise<SavedTimeline> {
  if (!expectedKeeper || openVersionKeeper() !== expectedKeeper) throw new Error('no open project to read a timeline version from')
  const saved = await readVersion(expectedKeeper.projectId, id)
  if (openVersionKeeper() !== expectedKeeper) throw new Error('project closed while going back')
  return saved
}

/** 打开留过的那一版。它是另存的一份，看它不动现在这条片子。 */
export const readCut = async (id: string, expectedKeeper = openVersionKeeper()): Promise<ReturnType<typeof loadTimeline>> =>
  loadTimeline(await readSaved(id, expectedKeeper))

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
  const saved = await readSaved(id, keeper)
  const [cut, content] = [loadTimeline(saved), await contentIdOf(saved)]
  assertSameProject()
  // 留的那一刻要是又有人动了，再留一次：换掉的一定是留过的那一份。
  let left = await keeper.keepNow()
  while (left.timeline !== useWorkbenchStore.getState().timeline) {
    assertSameProject()
    left = await keeper.keepNow()
  }
  assertSameProject()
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
    if (left.content === content) {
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
  return useTimelineVersionStore.getState().rows?.find((row) => row.content === left.content)?.id
}
