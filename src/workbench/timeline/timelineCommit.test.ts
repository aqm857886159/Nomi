import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import { loadTimeline } from './kernel/timelineSavedForm'
import type { TimelineClip } from './timelineTypes'

const store = useWorkbenchStore.getState
const clips = (): TimelineClip[] => store().timeline.tracks.flatMap((track) => track.clips)

let changed: string[][] = []
let stop: () => void

beforeEach(() => {
  const saved = Array.from({ length: 6 }, (_, index) => ({
    id: `c${index}`, type: 'video', sourceNodeId: `n${index}`, label: `S${index}`, url: `nomi-local://asset/p/${index}.mp4`,
    startFrame: index * 100, endFrame: index * 100 + 100, frameCount: 300, offsetStartFrame: 50, offsetEndFrame: 150,
  }))
  useWorkbenchStore.setState({
    timeline: loadTimeline({
      version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks: [{ id: 'videoTrack', type: 'video', label: 'V', clips: saved }],
      textClips: [{ id: 't0', text: 'a', style: 'subtitle', startFrame: 0, endFrame: 50 }],
    }).timeline,
    selectedTimelineClipIds: ['c1'],
  })
  changed = []
  stop = useWorkbenchStore.subscribe((next, previous) => {
    changed.push((['timeline', 'selectedTimelineClipIds'] as const).filter((key) => next[key] !== previous[key]))
  })
  store().captureTimelineUndo()
  changed = []
})
afterEach(() => { stop(); store().cancelTimelineGesture() })

const drags: Record<string, (amount: number) => void> = {
  '裁': (amount) => store().resizeTimelineClip('c1', 'right', -amount),
  '拖': (amount) => store().dragTimelineClipTo('c1', 100 + (amount - 6) * 150),
  '几段一起移': (amount) => store().shiftTimelineClips(['c5'], amount),
  '取景': (amount) => store().setTimelineClipFraming(['c1'], { scale: 1 + amount / 100 }),
  '音量': (amount) => store().setTimelineClipAudio(['c1'], { gainDb: -amount }),
  '字幕时间': (amount) => store().retimeTimelineTextClip('t0', 0, 50 + amount),
}

describe('拖动时，值没变就不写；没动的片段还是原来那个对象', () => {
  for (const [name, drag] of Object.entries(drags)) {
    it(`${name}：鼠标在同一帧里动 20 次，时间轴只换一次`, () => {
      for (let move = 0; move < 20; move += 1) drag(7)
      expect(changed.filter((keys) => keys.length > 0)).toEqual([['timeline']])
      drag(8)
      expect(changed.filter((keys) => keys.length > 0)).toHaveLength(2)
    })
  }

  it('吸附线没变就不通知：不然每动一下，每个片段都要重新算一遍自己变没变', () => {
    let notified = 0
    const off = useWorkbenchStore.subscribe(() => { notified += 1 })
    store().setTimelineSnapGuide(null)
    store().setTimelineSnapGuide({ frame: 10, label: '起点' })
    store().setTimelineSnapGuide({ frame: 10, label: '起点' })
    off()
    store().setTimelineSnapGuide(null)
    expect(notified).toBe(1)
  })

  it('往后又拖过一段：只有手里那段和刚被挡到的那段换对象，早就让开的不换', () => {
    store().dragTimelineClipTo('c1', 330)
    const order = [...clips()].map((entry) => entry.id)
    expect(order).toEqual(['c0', 'c2', 'c3', 'c1', 'c4', 'c5'])
    const shown = clips()
    store().dragTimelineClipTo('c1', 430)
    expect(clips().map((entry) => entry.id)).toEqual(['c0', 'c2', 'c3', 'c4', 'c1', 'c5'])
    expect(clips().filter((entry) => !shown.includes(entry)).map((entry) => entry.id)).toEqual(['c4', 'c1'])
  })

  it('拖出去再拖回原位，松手后不留撤销', () => {
    const steps = store().timelineHistory.temporal.getState().pastStates.length
    const token = store().captureTimelineUndo()
    store().dragTimelineClipTo('c1', 430)
    store().dragTimelineClipTo('c1', 100)
    store().commitTimelineGesture(token)
    expect(store().timelineHistory.temporal.getState().pastStates).toHaveLength(steps - 1)
  })
})

describe('手动改：没变就不算改过，上一步真改动还能撤', () => {
  const steps = () => store().timelineHistory.entries.pastStates.length
  /** 按下、动几下、松手。 */
  const gesture = (...moves: (() => void)[]) => {
    const token = store().captureTimelineUndo()
    moves.forEach((move) => move())
    store().commitTimelineGesture(token)
  }
  const audio = (gainDb: number) => () => store().setTimelineClipAudio(['c1'], { gainDb })
  const trimmed = (amount: number) => () => store().resizeTimelineClip('c1', 'right', amount)
  const joined = { fromClipId: 'c0', toClipId: 'c1', type: 'dissolve' as const, durationFrames: 15 }

  beforeEach(() => {
    store().cancelTimelineGesture()
    store().setTimelineTransition(joined)
  })

  it.each<[string, () => void]>([
    ['拖出去又放回原位', () => gesture(() => store().dragTimelineClipTo('c4', 700), () => store().dragTimelineClipTo('c4', 400))],
    ['裁短又拉回', () => gesture(trimmed(-20), trimmed(0))],
    ['音量推走又推回', () => gesture(audio(-9), audio(0))],
    ['音量直接写成同一个值', audio(0)],
    ['取景写成同一个值', () => store().setTimelineClipFraming(['c1'], { scale: 1 })],
    ['同一个转场再点一次', () => store().setTimelineTransition(joined)],
    ['去掉本来就没有的转场', () => store().removeTimelineTransition('c3', 'c4')],
  ])('%s：撤销步数不变，按一下撤掉的是上一步', (_name, act) => {
    const [before, timeline] = [steps(), store().timeline]
    act()
    expect(steps()).toBe(before)
    expect(store().timeline.tracks).toEqual(timeline.tracks)
    expect(store().timeline.transitions).toEqual(timeline.transitions)
    store().undoTimeline()
    expect(store().timeline.transitions ?? []).toEqual([])
  })

  it.each<[string, () => void]>([
    ['裁短 1 帧', () => gesture(trimmed(-1))],
    ['往后挪 1 帧', () => gesture(() => store().shiftTimelineClips(['c5'], 1))],
    ['音量小 1 dB', audio(-1)],
    ['转场短 1 帧', () => store().setTimelineTransition({ ...joined, durationFrames: 14 })],
  ])('%s：真改了就留一步，撤得回来', (_name, act) => {
    const [before, timeline] = [steps(), store().timeline]
    act()
    expect(steps()).toBe(before + 1)
    store().undoTimeline()
    expect(store().timeline.tracks).toEqual(timeline.tracks)
    expect(store().timeline.transitions).toEqual(timeline.transitions)
  })
})
