import { beforeEach, describe, expect, it } from 'vitest'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { useWorkbenchStore } from '../../workbenchStore'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { applyTimelineOperation } from './timelineKernel'
import { insertInOrder } from './timelineInsertInOrder'

function clip(id: string, startFrame: number, endFrame: number, type: 'video' | 'audio' = 'video'): TimelineClip {
  return { id, type, sourceNodeId: `source-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0 }
}

function world(video: TimelineClip[], audio: TimelineClip[] = []): TimelineState {
  return {
    version: 1, fps: 30, scale: 1, playheadFrame: 7,
    tracks: [
      { id: 'video', type: 'video', label: 'Video', clips: video },
      { id: 'audio', type: 'audio', label: 'Audio', clips: audio },
    ],
    textClips: [{ id: 'caption', text: 'hello', style: 'caption', startFrame: 100, endFrame: 130 }],
  }
}

function insert(state: TimelineState, clipId: string, startFrame: number): TimelineState {
  const result = insertInOrder(state, clipId, startFrame)
  expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([])
  return result.timeline
}

const spans = (state: TimelineState, trackId = 'video'): Array<[string, number, number]> =>
  [...state.tracks.find((track) => track.id === trackId)!.clips].sort((a, b) => a.startFrame - b.startFrame).map((item) => [item.id, item.startFrame, item.endFrame])

describe('insertInOrder (composed from kernel move / remove(ripple) / ripple)', () => {
  const packed = (): TimelineState => world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90), clip('d', 90, 120)])

  it('packed track: dragging b past d closes its hole and appends, no gap left', () => {
    expect(spans(insert(packed(), 'b', 105))).toEqual([['a', 0, 30], ['c', 30, 60], ['d', 60, 90], ['b', 90, 120]])
  })

  it('packed track: dragging b far past the end appends right after the last clip', () => {
    expect(spans(insert(packed(), 'b', 400))).toEqual([['a', 0, 30], ['c', 30, 60], ['d', 60, 90], ['b', 90, 120]])
  })

  it('packed track: dropping b on the left half of c inserts it before c', () => {
    expect(spans(insert(packed(), 'd', 50))).toEqual([['a', 0, 30], ['b', 30, 60], ['d', 60, 90], ['c', 90, 120]])
  })

  // c① 只补被拖片段自己那段长度；别处已有的空位一帧不动
  it('track with gaps: only the dragged clip length is closed / pushed, other gaps stay exactly as they were', () => {
    const gappy = world([clip('a', 0, 30), clip('b', 40, 70), clip('c', 100, 130), clip('d', 200, 230)])
    // b 拖到 d 后面：b 原位置之后的 c、d 前移 30；a-b、b-c、c-d 之间的空位（10 / 30 / 70）里，b 两侧的 10 + 30 合成 40，其余不变
    expect(spans(insert(gappy, 'b', 215))).toEqual([['a', 0, 30], ['c', 70, 100], ['d', 170, 200], ['b', 200, 230]])
    // a 拖到 c 的左半：补位只补 30 帧，b 前移后与 a 原先留给它的 10 帧空位保持；c 起点之后整体后推 30
    expect(spans(insert(gappy, 'a', 85))).toEqual([['b', 10, 40], ['a', 70, 100], ['c', 100, 130], ['d', 200, 230]])
  })

  it('dropping into a gap just places it and moves nothing else', () => {
    const gappy = world([clip('a', 0, 30), clip('b', 40, 70), clip('d', 200, 230)])
    expect(spans(insert(gappy, 'b', 120))).toEqual([['a', 0, 30], ['b', 120, 150], ['d', 200, 230]])
  })

  it('the last clip dragged right into the free tail is just placed there', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60)])
    expect(spans(insert(state, 'b', 500))).toEqual([['a', 0, 30], ['b', 500, 530]])
  })

  // c④ 别的轨（音频、文字）不联动
  it('leaves the audio track, text clips and playhead untouched', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90)], [clip('m', 0, 90, 'audio')])
    const next = insert(state, 'a', 80)
    expect(spans(next)).toEqual([['b', 0, 30], ['c', 30, 60], ['a', 60, 90]])
    expect(next.tracks[1]).toEqual(state.tracks[1])
    expect(next.textClips).toEqual(state.textClips)
    expect(next.playheadFrame).toBe(7)
  })

  // c③ 跨轨：今天的拖动不跨轨，操作只认被拖片段自己所在的轨
  it('never moves a clip to another track', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60)], [clip('m', 0, 90, 'audio')])
    const next = insert(state, 'a', 45)
    expect(next.tracks[1].clips.map((item) => item.id)).toEqual(['m'])
    expect(next.tracks[0].clips.map((item) => item.id).sort()).toEqual(['a', 'b'])
  })

  it('keeps existing transition records and still rejects move onto another clip', () => {
    const state = { ...packed(), transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'dissolve' as const, durationFrames: 6 }] }
    expect(insert(state, 'c', 5).transitions).toEqual(state.transitions)
    expect(applyTimelineOperation(packed(), { kind: 'move', clipId: 'b', startFrame: 40 }).diagnostics.map((item) => item.code)).toContain('move_overlap')
  })

  it('moving to the same place is a no-op', () => {
    const state = packed()
    expect(spans(insert(state, 'b', 30))).toEqual(spans(state))
  })
})

describe('insert-in-order through the workbench drag action', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({ timeline: world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90)]), timelineHistory: createTimelineHistory() })
  })

  // c② 一次拖动 = 一步撤销，撤销后完全复原
  it('one drag is one undo step and undo restores the whole timeline', () => {
    const original = useWorkbenchStore.getState().timeline
    const store = useWorkbenchStore.getState()
    const token = store.captureTimelineUndo()
    for (const start of [10, 40, 70, 95, 80, 62]) store.dragTimelineClipTo(original, 'a', start)
    store.commitTimelineClipDrag([{ id: 'a', startFrame: 0, endFrame: 30 }], token)
    store.timelineHistory.finishGesture(token)
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual([['b', 0, 30], ['c', 30, 60], ['a', 60, 90]])
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
    useWorkbenchStore.getState().undoTimeline()
    expect(useWorkbenchStore.getState().timeline.tracks).toEqual(original.tracks)
  })

  it('dragging back to the start position restores the original layout (pushed clips return)', () => {
    const original = useWorkbenchStore.getState().timeline
    const store = useWorkbenchStore.getState()
    store.dragTimelineClipTo(original, 'a', 80)
    store.dragTimelineClipTo(original, 'a', 0)
    expect(useWorkbenchStore.getState().timeline.tracks).toEqual(original.tracks)
  })

  // c③ 多选成组拖动今天不走插入，沿用按位置整组平移
  it('group move keeps today\'s behaviour: positions are applied as given, no reorder', () => {
    useWorkbenchStore.getState().moveTimelineClips({ b: 130, c: 160 }, { commit: false })
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual([['a', 0, 30], ['b', 130, 160], ['c', 160, 190]])
  })
})
