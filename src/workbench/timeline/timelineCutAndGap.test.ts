// Q / W 裁播放头压着的那一段，右键「合上空当」只收一段空当。每一下一步撤销。
import { beforeEach, describe, expect, it } from 'vitest'

import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { applyTimelineOperations, timelineContentOf } from './kernel/timelineKernel'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import type { TimelineClip } from './timelineTypes'

const store = () => useWorkbenchStore.getState()
const spans = () => Object.fromEntries([...store().timeline.tracks.flatMap((track) => track.clips), ...store().timeline.textClips]
  .map((item) => [item.id, [item.startFrame, item.endFrame]]))
const clip = (id: string, startFrame: number, endFrame: number, type: TimelineClip['type'] = 'video'): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})
const caption = (id: string, startFrame: number, endFrame: number) => ({ id, text: id, style: 'caption' as const, startFrame, endFrame })

function open(videos: TimelineClip[], { images = [] as TimelineClip[], sounds = [] as TimelineClip[], captions = [] as ReturnType<typeof caption>[] } = {}) {
  const timeline = createDefaultTimeline()
  const [video, image, audio] = ['video', 'image', 'audio'].map((type) => timeline.tracks.find((track) => track.id === `${type}Track`) ?? timeline.tracks[0])
  video.clips = videos
  if (images.length) image.clips = images
  if (sounds.length) audio.clips = sounds
  timeline.textClips = captions
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], timelinePlayheadFrame: 0 })
}
const at = (frame: number) => useWorkbenchStore.setState({ timelinePlayheadFrame: frame })

/** 做一下：和 Agent 递同样的裁剪结果一致，撤一次回到原样。 */
function cutLikeAgent(side: 'left' | 'right', clipId: string, deltaFrame: number) {
  const before = store().timeline
  store().cutTimelineClipAtPlayhead(side)
  const manual = store().timeline
  const agent = applyTimelineOperations(before, [{ kind: 'trim', clipId, edge: side, deltaFrame, ripple: true }])
  expect(timelineContentOf(agent.timeline)).toEqual(timelineContentOf(manual))
  const after = spans()
  store().undoTimeline()
  expect(timelineContentOf(store().timeline)).toEqual(timelineContentOf(before))
  return after
}

describe('Q / W 裁播放头压着的那一段', () => {
  beforeEach(() => open([clip('a', 0, 90), clip('b', 90, 180)], { captions: [caption('one', 0, 30), caption('two', 30, 60)] }))

  it('Q 裁掉左边，后面合拢，裁掉那部分里的字幕留在这一镜、互不重叠', () => {
    at(45)
    const after = cutLikeAgent('left', 'a', 45)
    expect(after.a).toEqual([0, 45])
    expect(after.b).toEqual([45, 135])
    expect(after.one[1]).toBeLessThanOrEqual(after.two[0])
    expect(after.two[1]).toBeLessThanOrEqual(45)
  })

  it('Q 以后播放头停在裁口上，再按一下不再多裁', () => {
    at(45)
    store().cutTimelineClipAtPlayhead('left')
    expect(store().timelinePlayheadFrame).toBe(0)
    const once = spans()
    store().cutTimelineClipAtPlayhead('left')
    expect(spans()).toEqual(once)
  })

  it('W 裁掉右边，后面合拢', () => {
    at(60)
    const after = cutLikeAgent('right', 'a', -30)
    expect(after.a).toEqual([0, 60])
    expect(after.b).toEqual([60, 150])
  })

  it('播放头正好在片头片尾、或不在任何一段上：什么都不做', () => {
    for (const frame of [0, 90, 500]) {
      at(frame)
      const before = store().timeline
      store().cutTimelineClipAtPlayhead('left')
      store().cutTimelineClipAtPlayhead('right')
      // 工具条和右键是点名裁的：点了名、播放头不压着它，也不许把它拉长或裁掉。
      for (const id of frame === 90 ? ['a', 'b'] : ['a']) {
        store().cutTimelineClipAtPlayhead('left', id)
        store().cutTimelineClipAtPlayhead('right', id)
      }
      expect(store().timeline).toBe(before)
    }
  })

  it('选中的是声音就裁声音，只动它自己', () => {
    open([clip('a', 0, 90), clip('b', 90, 180)], { sounds: [clip('voice', 0, 90, 'audio'), clip('later', 100, 130, 'audio')] })
    useWorkbenchStore.setState({ selectedTimelineClipIds: ['voice'] })
    at(45)
    store().cutTimelineClipAtPlayhead('left')
    expect(spans()).toMatchObject({ voice: [45, 90], later: [100, 130], a: [0, 90], b: [90, 180] })
  })

  it('图片镜头按 Q：播放头后面的字幕跟着画面前移', () => {
    open([clip('a', 90, 120)], { images: [clip('still', 0, 90, 'image')], captions: [caption('one', 0, 30), caption('two', 45, 75)] })
    at(45)
    store().cutTimelineClipAtPlayhead('left')
    expect(spans()).toMatchObject({ still: [0, 45], a: [45, 75], two: [expect.any(Number), expect.any(Number)] })
    expect(spans().two[0]).toBeLessThan(45 - 20)
  })
})

describe('拖边裁短', () => {
  it.each([['left', 30, 30], ['right', -30, 60]] as const)('%s 和工具条一样，只收裁掉的时间，原有空当跟着走', (edge, delta, frame) => {
    open([clip('a', 0, 90), clip('b', 90, 180), clip('c', 210, 270)], {
      captions: [caption('onB', 100, 130)], sounds: [clip('music', 0, 270, 'audio')],
    })
    at(frame)
    const before = store().timeline
    const token = store().captureTimelineUndo()
    store().resizeTimelineClip('a', edge, delta)
    expect(store().timelinePlayheadFrame).toBe(frame)
    store().commitTimelineGesture(token)
    store().timelineHistory.finishGesture(token)
    const dragged = store().timeline
    expect(spans()).toEqual({ a: [0, 60], b: [60, 150], c: [180, 240], onB: [70, 100], music: [0, 270] })
    store().undoTimeline()
    expect(timelineContentOf(store().timeline)).toEqual(timelineContentOf(before))
    store().cutTimelineClipAtPlayhead(edge, 'a')
    expect(timelineContentOf(dragged)).toEqual(timelineContentOf(store().timeline))
  })

  it('拖过头也保留一帧，裁声音不移动镜头', () => {
    open([clip('a', 0, 90), clip('b', 90, 180)], { sounds: [clip('music', 0, 180, 'audio')] })
    store().resizeTimelineClip('music', 'right', -30)
    expect(spans()).toEqual({ a: [0, 90], b: [90, 180], music: [0, 150] })
    store().resizeTimelineClip('a', 'right', -200)
    expect(spans()).toEqual({ a: [0, 1], b: [1, 91], music: [0, 150] })
  })
})

describe('合上空当', () => {
  beforeEach(() => open([clip('a', 0, 30), clip('b', 60, 90), clip('c', 120, 150)], { captions: [caption('onB', 60, 90), caption('onC', 130, 140)] }))

  it('只收右键点的那一段，后面连同字幕一起前移，一步撤销', () => {
    const before = store().timeline
    store().closeTimelineGap(45)
    expect(spans()).toEqual({ a: [0, 30], b: [30, 60], c: [90, 120], onB: [30, 60], onC: [100, 110] })
    store().undoTimeline()
    expect(timelineContentOf(store().timeline)).toEqual(timelineContentOf(before))
  })

  it('点在镜头上或片尾以后：什么都不做', () => {
    const before = store().timeline
    store().closeTimelineGap(10)
    store().closeTimelineGap(400)
    expect(store().timeline).toBe(before)
  })
})
