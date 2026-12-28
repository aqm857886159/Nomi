// 镜头和字幕是同一个选区：一起删、一起挪，各只记一步撤销。
import { beforeEach, describe, expect, it } from 'vitest'

import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from './kernel/timelineSavedForm'

const store = () => useWorkbenchStore.getState()
const spans = () => Object.fromEntries([...store().timeline.tracks.flatMap((track) => track.clips), ...store().timeline.textClips]
  .map((item) => [item.id, [item.startFrame, item.endFrame]]))

beforeEach(() => {
  const timeline = createDefaultTimeline()
  timeline.tracks.find((track) => track.id === 'videoTrack')!.clips = ['a', 'b'].map((id, index) => ({
    id, type: 'video', sourceNodeId: `node-${id}`, label: id,
    startFrame: index * 90, endFrame: index * 90 + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
  }))
  // own 归镜头 b；loose 在片尾空当里，没有主。
  timeline.textClips = [
    { id: 'own', text: 'own', style: 'caption', startFrame: 90, endFrame: 120 },
    { id: 'loose', text: 'loose', style: 'caption', startFrame: 200, endFrame: 230 },
  ]
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [] })
})

describe('one selection for shots and captions', () => {
  it('adds a caption to a selected shot instead of replacing it', () => {
    store().selectTimelineClip('b')
    store().selectTimelineClip('loose', { additive: true })
    expect(store().selectedTimelineClipIds).toEqual(['b', 'loose'])
  })

  it('deletes the shot and the captions in one undo step', () => {
    const before = spans()
    store().setTimelineSelection(['b', 'own', 'loose'])
    store().removeTimelineClips(store().selectedTimelineClipIds, false)
    expect(Object.keys(spans())).toEqual(['a'])
    store().undoTimeline()
    expect(spans()).toEqual(before)
  })

  it('moves a shot, its own caption and a picked loose caption by the same amount, once', () => {
    store().setTimelineSelection(['b', 'own', 'loose'])
    store().dragTimelineClipTo('own', 100, undefined, store().selectedTimelineClipIds)
    expect(spans()).toMatchObject({ a: [0, 60], b: [100, 160], own: [100, 130], loose: [210, 240] })
  })

  it('moves captions alone and never before the start', () => {
    store().shiftTimelineClips(['own', 'loose'], -500)
    expect(spans()).toMatchObject({ b: [90, 150], own: [0, 30], loose: [110, 140] })
  })

  it('does not drag captions along when the picked shot cannot move', () => {
    store().shiftTimelineClips(['a', 'loose'], -10)
    expect(spans()).toMatchObject({ a: [0, 60], loose: [200, 230] })
  })
})
