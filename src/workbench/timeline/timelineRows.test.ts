import { describe, expect, it } from 'vitest'
import { editTimeline, type TimelineOperation } from './kernel/timelineKernel'
import { loadTimeline, saveTimeline, type KernelTimeline } from './kernel/timelineSavedForm'
import { landingOf, rowTargetAt, type TimelineRowsMeasured } from './timelineLanding'
import { drawnRows, type TimelineClip, type TimelineState } from './timelineTypes'
import { createTimelineLayerReader } from './timelineTransition'

const clip = (id: string, startFrame: number, endFrame: number, type: TimelineClip['type'] = 'video'): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})
const start = (): KernelTimeline => loadTimeline({ tracks: [
  { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120), clip('c', 120, 180)] },
  { id: 'audioTrack', type: 'audio', clips: [clip('song', 0, 180, 'audio')] },
] }).timeline
const edit = (timeline: KernelTimeline, ...operations: TimelineOperation[]): KernelTimeline => {
  const result = editTimeline(timeline, operations)
  expect(result.diagnostics).toEqual([])
  return result.timeline
}
/** 屏上从上到下：第几行、里面有谁、各在哪一帧。 */
const drawn = (timeline: TimelineState) => drawnRows(timeline).map(({ track, layer }) => [layer, ...track.clips.map((item) => `${item.id}@${item.startFrame}`)])
/** 这一帧从下到上看得见谁。 */
const seen = (timeline: TimelineState, frame: number) => createTimelineLayerReader(timeline)(frame).map((layer) => layer.clip.id)

/** 每行 30 高，挨着排：照现在画着的行量一遍。 */
const measured = (timeline: TimelineState): TimelineRowsMeasured => drawnRows(timeline).map(({ role, layer }, index) => ({ kind: role === 'sound' ? 'sound' : 'picture', layer, top: index * 30, bottom: index * 30 + 28, waiting: false }))
/** 拎着一段，停在这个高度、这一帧：屏上亮的那个结果，和松手做出来的结果。 */
function carry(timeline: KernelTimeline, clipId: string, startFrame: number, clientY: number) {
  const operation: TimelineOperation = { kind: 'move', clipId, startFrame, ...rowTargetAt(measured(timeline), 'picture', clientY) }
  return { shown: landingOf(timeline, operation, clipId)!.landed, after: edit(timeline, operation) }
}

describe('往空处拖，多出一行', () => {
  it('拖过最上面：多一行，那一段就在新的一行里，落在亮着的那一帧，盖住下面', () => {
    const { shown, after } = carry(start(), 'c', 30, -10)
    expect(shown).toMatchObject({ opens: true, outermost: true, edge: 'over', layer: 1, clip: { startFrame: 30 } })
    expect(drawn(after)).toEqual([[1, 'c@30'], [0, 'a@0', 'b@60'], [0, 'song@0']])
    expect(seen(after, 40)).toEqual(['a', 'c'])
  })

  it('拖过画面最下面：多一行，垫在下面，上面有画面的地方看不见它', () => {
    const { shown, after } = carry(start(), 'c', 90, 29)
    expect(shown).toMatchObject({ opens: true, outermost: true, edge: 'under', layer: -1, clip: { startFrame: 90 } })
    expect(drawn(after)).toEqual([[0, 'a@0', 'b@60'], [-1, 'c@90'], [0, 'song@0']])
    expect(seen(after, 100)).toEqual(['c', 'b'])
    expect(seen(after, 130)).toEqual(['c'])
  })

  it('两行中间的缝：上面的往上让，下面的往下让', () => {
    const three = edit(start(), { kind: 'move', clipId: 'c', startFrame: 0, layer: 1, insert: true }, { kind: 'move', clipId: 'b', startFrame: 0, layer: -1, insert: true }, { kind: 'place', sequence: [{ clip: clip('d', 0, 60) }], startFrame: 60 })
    expect(drawn(three)).toEqual([[1, 'c@0'], [0, 'a@0', 'd@60'], [-1, 'b@0'], [0, 'song@0']])
    const above = carry(three, 'd', 10, 29), below = carry(three, 'd', 10, 59)
    expect([above.shown.layer, above.shown.outermost, below.shown.layer, below.shown.outermost]).toEqual([1, false, -1, false])
    expect(drawn(above.after)).toEqual([[2, 'c@0'], [1, 'd@10'], [0, 'a@0'], [-1, 'b@0'], [0, 'song@0']])
    expect(drawn(below.after)).toEqual([[1, 'c@0'], [0, 'a@0'], [-1, 'd@10'], [-2, 'b@0'], [0, 'song@0']])
    expect(seen(below.after, 20)).toEqual(['b', 'd', 'a', 'c'])
  })

  it('拖空的那一行跟着没，主行留着', () => {
    const over = carry(start(), 'c', 30, -10).after, under = carry(start(), 'c', 30, 29).after
    for (const timeline of [over, under]) {
      expect(drawn(edit(timeline, { kind: 'move', clipId: 'c', startFrame: 120, layer: 0 }))).toEqual(drawn(start()))
      expect(drawn(edit(timeline, { kind: 'remove', clipIds: ['c'] }))).toEqual([[0, 'a@0', 'b@60'], [0, 'song@0']])
    }
    expect(drawn(edit(over, { kind: 'remove', clipIds: ['a', 'b'] }))).toEqual([[1, 'c@30'], [0], [0, 'song@0']])
  })

  it('声音不进画面行，画面不进声音行', () => {
    const rows = measured(start())
    expect(rowTargetAt(rows, 'sound', 5)).toEqual({ layer: 0 })
    expect(rowTargetAt(rows, 'sound', 100)).toEqual({ layer: 1, insert: true })
    expect(rowTargetAt(rows, 'picture', 100)).toEqual({ layer: -1, insert: true })
  })
})

describe('垫在下面的那一行存得下', () => {
  it('写回老名字，排在主行后面，读回来一样', () => {
    const under = edit(start(), { kind: 'move', clipId: 'c', startFrame: 30, layer: -1, insert: true }, { kind: 'move', clipId: 'b', startFrame: 0, layer: 1, insert: true })
    const saved = saveTimeline(under, null)
    expect(saved.version).toBe(1)
    expect(saved.tracks.map((track) => [track.id, track.type, (track.clips ?? []).map((item) => (item as { id: string }).id)])).toEqual([
      ['imageTrack', 'image', []], ['videoTrack', 'video', ['a']], ['videoTrack-2', 'video', ['b']], ['underTrack', 'video', ['c']], ['audioTrack', 'audio', ['song']],
    ])
    expect(loadTimeline(saved).timeline).toEqual(under)
  })
})
