import type { useWorkbenchStore } from '../../workbenchStore'
import { sorted, timelineContentText } from '../kernel/timelineKernel'
import { loadTimeline, saveTimeline, type SavedTimeline } from '../kernel/timelineSavedForm'

/**
 * 内容号：剪得一样就是同一个号。全仓只有这一个算法，只收存盘那一份，读回来是什么样就按什么样算：
 * 内存里「写成空的」和「没写」、哪个版本存的，到这里都是同一份，存盘前后不会算出两个号。
 * 缩放、播放头、正在看哪种画幅、清晰度、质量不是怎么剪，不算；选中了什么不在这一份里。
 * 有这一版认不出的内容，就连它们在哪儿一起算：只差在那里的两版不是同一版。
 */
export async function contentIdOf({ scale: _scale, playheadFrame: _playhead, viewAspect: _view, resolution: _resolution, quality: _quality, ...cut }: SavedTimeline): Promise<string> {
  const { timeline, unread } = loadTimeline(JSON.parse(JSON.stringify(cut)))
  const text = unread?.unrecognized || unread?.malformed.length ? JSON.stringify(saveTimeline(timeline, unread), sorted) : timelineContentText(timeline)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest, 0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** 现在这条片子的内容号：按它存下来的样子算。 */
export const contentNow = ({ timeline, unreadTimelineContent }: Pick<ReturnType<typeof useWorkbenchStore.getState>, 'timeline' | 'unreadTimelineContent'>): Promise<string> =>
  contentIdOf(saveTimeline(timeline, unreadTimelineContent))
