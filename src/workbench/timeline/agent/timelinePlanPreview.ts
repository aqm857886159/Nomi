import { itemsOf } from '../kernel/timelineFollow'
import { lastEndOf } from '../kernel/timelineGeometry'
import type { TimelineState } from '../timelineTypes'
import { isClip, type TimelineChange, type TimelineMark } from './timelineChanges'

/** 改动名单上要标出来的地方，从左到右。画在改完以后的时间轴上。 */
export function timelineEditBands(changes: readonly TimelineChange[]): TimelineMark[] {
  return changes.flatMap(({ marks }) => marks).sort((left, right) => left.startFrame - right.startFrame)
}

/** 离这一帧最近、看得见东西的一帧：这一帧有画面或字幕就是它；没有就往前退，前面也没有再往后找。声音不算看得见。 */
function visibleFrame(frame: number, timeline: TimelineState): number {
  const seen = itemsOf(timeline).filter((item) => !isClip(item) || item.type !== 'audio')
  if (seen.some(({ startFrame, endFrame }) => startFrame <= frame && frame < endFrame)) return frame
  const past = lastEndOf(seen.filter(({ endFrame }) => endFrame <= frame))
  return past > 0 ? past - 1 : seen.length > 0 ? Math.min(...seen.map(({ startFrame }) => startFrame)) : 0
}

/** 带创作者去看哪一帧：第一处改动。什么都没改就没有，播放头留在原处。 */
export function landingFrame(changes: readonly TimelineChange[], timeline: TimelineState): number | undefined {
  const first = timelineEditBands(changes)[0]?.startFrame ?? changes[0]?.at
  return first === undefined ? undefined : visibleFrame(first, timeline)
}
