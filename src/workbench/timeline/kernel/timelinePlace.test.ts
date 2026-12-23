import { describe, it, expect } from 'vitest'
import type { TimelineClip } from '../timelineTypes'
import { appendFrame, insertionFrame } from './timelineGeometry'
import { editTimeline, type TimelineOperation } from './timelineKernel'
import { loadTimeline, type KernelTimeline } from './timelineSavedForm'

// L0-b/L3 回归锁：拖放插入与移动共用同一碰撞模型——期望位被占滑入最近空位，
// 插入永不静默失败（旧行为：canPlaceClip 拒收 + toast 让用户自己找空位）。

function clip(id: string, start: number, end: number): TimelineClip {
  return {
    id, type: 'video', sourceNodeId: `node-${id}`, label: id,
    startFrame: start, endFrame: end, frameCount: end - start,
    offsetStartFrame: 0, offsetEndFrame: 0,
  }
}

const timeline = (videoClips: TimelineClip[]): KernelTimeline =>
  loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', label: '媒体轨', clips: videoClips }] }).timeline
const videoTrack = (state: KernelTimeline) => state.tracks.find((track) => track.id === 'videoTrack')!
type Place = Extract<TimelineOperation, { kind: 'place' }>
const place = (state: KernelTimeline, startFrame: number, options: Partial<Place> & { trackId?: string } = {}) => {
  const { trackId, ...rest } = options
  return editTimeline(state, [{ kind: 'place', clips: [{ clip: clip('n', 0, 120), startFrame, trackId }], ...rest }])
}
const spans = (state: KernelTimeline) => videoTrack(state).clips.map((item) => [item.id, item.startFrame, item.endFrame])

describe('place：默认滑到最近的空位', () => {
  it('空轨：期望位原样通过', () => {
    expect(spans(place(timeline([]), 90).timeline)).toEqual([['n', 90, 210]])
  })

  it('期望位被占：滑入最近能放下的空位（不拒收）', () => {
    // 120 帧长的新 clip 落在 a 中间 → 最近合法位是 a 的尾部 240
    expect(spans(place(timeline([clip('a', 0, 240)]), 100).timeline)).toEqual([['a', 0, 240], ['n', 240, 360]])
  })

  it('两段之间的空隙够长时优先就近落隙', () => {
    expect(spans(place(timeline([clip('a', 0, 100), clip('b', 300, 400)]), 130).timeline)).toEqual([['a', 0, 100], ['n', 130, 250], ['b', 300, 400]])
  })

  it('没点名放哪条轨：放到收它的那一条；点名的轨收不下就拒绝，时间轴不动', () => {
    const state = timeline([])
    expect(spans(place(state, 0).timeline)).toEqual([['n', 0, 120]])
    const refused = place(state, 0, { trackId: 'imageTrack' })
    expect(refused.ok).toBe(false)
    expect(refused.timeline).toBe(state)
  })

  it('没有画面的零长片段、已经在轨上的编号都不收，说清原因', () => {
    const state = timeline([clip('a', 0, 30)])
    const put = (item: TimelineClip) => editTimeline(state, [{ kind: 'place', clips: [{ clip: item, startFrame: 60 }] }])
    expect(put(clip('empty', 0, 0)).diagnostics[0].code).toBe('end_frame_invalid')
    expect(put(clip('a', 0, 30)).diagnostics[0].code).toBe('clip_id_duplicate')
  })
})

describe('place：位置被占时不滑走的两种放法', () => {
  const state = timeline([clip('a', 0, 100), clip('b', 100, 200), clip('c', 260, 300)])

  it('refuse：只放指定那一帧，被占就拒绝', () => {
    const refused = place(state, 50, { whenOccupied: 'refuse' })
    expect(refused.ok).toBe(false)
    expect(refused.timeline).toBe(state)
    expect(refused.diagnostics[0].code).toBe('place_occupied')
    expect(spans(place(state, 300, { whenOccupied: 'refuse' }).timeline).at(-1)).toEqual(['n', 300, 420])
  })

  it('插进次序：后面的只往后推到刚好放得下，彼此间隔不变', () => {
    const insert = (startFrame: number) => editTimeline(state, [{ kind: 'place', sequence: [{ clip: clip('n', 0, 120) }], startFrame }]).timeline
    expect(spans(insert(100))).toEqual([['a', 0, 100], ['n', 100, 220], ['b', 220, 320], ['c', 380, 420]])
    expect(spans(insert(200))).toEqual([['a', 0, 100], ['b', 100, 200], ['n', 200, 320], ['c', 320, 360]])
  })
})

describe('insertionFrame（插在哪一帧）', () => {
  it('落在片段上插到近的那条边，落在空白就是那一帧', () => {
    const clips = [{ startFrame: 0, endFrame: 100 }, { startFrame: 100, endFrame: 200 }]
    expect([20, 80, 130, 190, 450].map((frame) => insertionFrame(clips, frame))).toEqual([0, 100, 100, 200, 450])
    expect(insertionFrame([], -5)).toBe(0)
  })
})

describe('appendFrame（加到末尾）', () => {
  const lanes = loadTimeline({ tracks: [
    { id: 'imageTrack', type: 'image', clips: [{ ...clip('still', 400, 460), type: 'image' }] },
    { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 240), clip('b', 300, 400)] },
    { id: 'audioTrack', type: 'audio', clips: [{ ...clip('music', 0, 900), type: 'audio' }] },
  ] }).timeline

  it('画面不分图片和视频，接在最后一个画面后面；声音接在声音后面', () => {
    expect((['image', 'video', 'audio'] as const).map((type) => appendFrame(lanes, type))).toEqual([460, 460, 900])
  })

  it('还没有画面、没有声音：都从第 0 帧起', () => {
    expect((['image', 'video', 'audio'] as const).map((type) => appendFrame(timeline([]), type))).toEqual([0, 0, 0])
  })
})
