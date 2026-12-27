import { unwrapIpcResult } from '../../../../electron/shared/contracts/ipcResult'
import { useWorkbenchStore } from '../../workbenchStore'
import { selectViewedAspect } from '../composition'
import { itemsOf, withTimelineProfile, withTimelineView } from '../kernel/timelineKernel'
import { loadTimeline, type UnreadTimelineContent } from '../kernel/timelineSavedForm'
import { liveTimeline } from '../timelineCommit'
import { openVersionKeeper } from './timelineVersionKeeper'
import { timelineVersionBridge } from './timelineVersionStore'

/** 打开留过的那一版。它是另存的一份，看它不动现在这条片子。 */
export async function readCut(id: string): Promise<ReturnType<typeof loadTimeline>> {
  const [keeper, bridge] = [openVersionKeeper(), timelineVersionBridge()]
  if (!keeper || !bridge) throw new Error('no open project to read a timeline version from')
  return loadTimeline(unwrapIpcResult(await bridge.read(keeper.projectId, id), 'nomi:projects:timeline-version-read').timeline)
}

const allRecognized = (unread: UnreadTimelineContent | null) => !unread || (!unread.unrecognized && unread.malformed.length === 0)

/**
 * 回到这一版。先把现在这版留好（留不成就停住，一处不动），再换上那一版。
 * 换的只有怎么剪：清晰度、质量、缩放、正在看哪种画幅、播放头都留在原处，和撤销一个分法。
 * 在撤销看来这是普通的一步，⌘Z 也退得回来。
 */
export async function goBackToCut(id: string): Promise<void> {
  const keeper = openVersionKeeper()
  const cut = await readCut(id)
  // 留的那一刻要是又有人动了，再留一次：换掉的一定是留过的那一份。
  while (keeper && await keeper.keepNow() !== useWorkbenchStore.getState().timeline);
  if (!keeper || openVersionKeeper() !== keeper) throw new Error('project closed while going back')
  useWorkbenchStore.setState((state) => {
    const { resolution, quality, scale } = state.timeline
    const timeline = withTimelineView(withTimelineProfile(cut.timeline, { resolution, quality }), {
      scale, viewAspect: selectViewedAspect(state), playheadFrame: state.timelinePlayheadFrame,
    })
    // 文件里有这一版 Nomi 认不出的内容时，那些内容跟着各自那一版走：撤销只搬片子搬不动它，所以从这里重新开始记，回头路走列表。
    if (allRecognized(state.unreadTimelineContent) && allRecognized(cut.unread)) state.timelineHistory.record(liveTimeline(state), timeline)
    else state.timelineHistory.release()
    const there = new Set(itemsOf(timeline).map((item) => item.id))
    return {
      timeline,
      unreadTimelineContent: cut.unread,
      timelinePlayheadFrame: timeline.playheadFrame,
      timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
      selectedTimelineClipIds: state.selectedTimelineClipIds.filter((clipId) => there.has(clipId)),
      timelinePlaying: false,
      persistRevision: state.persistRevision + 1,
    }
  })
}
