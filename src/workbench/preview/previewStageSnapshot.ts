import type { TimelineState } from '../timeline/timelineTypes'
import { resolveActiveClipsAtFrame, resolveActiveTextClipsAtFrame } from '../timeline/timelineMath'
import { resolveTimelineTransitionsAtFrame } from '../timeline/timelineTransition'

type StageSnapshot = { timeline: TimelineState } & (
  | { playheadFrame: number; seekEpoch: number; playing: boolean }
  | { timelinePlayheadFrame: number; timelinePlayheadSeekEpoch: number; timelinePlaying: boolean }
)

const intervals = new WeakMap<TimelineState, { start: number; end: number; seekEpoch: number; key: string }>()

// 播放头独立于不可变的 timeline。区间内只让时码、音量和转场属性跟帧。
export function buildPreviewStageRenderKey(state: StageSnapshot): string {
  const { timeline } = state
  const store = 'timelinePlaying' in state
  const frame = store ? state.timelinePlayheadFrame : state.playheadFrame
  const seekEpoch = store ? state.timelinePlayheadSeekEpoch : state.seekEpoch
  const playing = store ? state.timelinePlaying : state.playing
  if (!playing) return `paused|${seekEpoch}|${frame}`

  const cached = intervals.get(timeline)
  if (cached && cached.seekEpoch === seekEpoch && frame >= cached.start && frame < cached.end) return cached.key
  return cacheStageInterval(timeline, frame, seekEpoch)
}

function cacheStageInterval(timeline: TimelineState, frame: number, seekEpoch: number): string {
  let end = Infinity
  const include = (clip: { startFrame: number; endFrame: number }) => {
    if (clip.startFrame > frame) end = Math.min(end, clip.startFrame)
    if (clip.endFrame > frame) end = Math.min(end, clip.endFrame)
  }
  for (const track of timeline.tracks) track.clips.forEach(include)
  timeline.textClips?.forEach(include)

  // 转场始于入片起点，只需额外纳入当前转场的结束帧。
  const transitions = timeline.transitions?.length ? resolveTimelineTransitionsAtFrame(timeline, frame) : []
  for (const transition of transitions) end = Math.min(end, transition.endFrame)
  const clips = resolveActiveClipsAtFrame(timeline, frame).map(clip => `${clip.type}:${clip.id}`).join(',')
  const text = resolveActiveTextClipsAtFrame(timeline, frame).map(clip => clip.id).join(',')
  const effects = transitions.map(({ transition: t }) => `${t.fromClipId}>${t.toClipId}:${t.type}`).join(',')
  const key = `playing|${seekEpoch}|${clips}|${effects}|${text}`
  intervals.set(timeline, { start: frame, end, seekEpoch, key })
  return key
}
