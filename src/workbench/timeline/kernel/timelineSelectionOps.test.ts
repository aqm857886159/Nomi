// shift 和 remove 认同一个选区：镜头、图片、声音、字幕的编号一次算完。
import { describe, expect, it } from 'vitest'

import { timelineOperationSchema } from '../../../../electron/shared/timeline/timelineOperations'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { useWorkbenchStore } from '../../workbenchStore'
import type { TimelineState } from '../timelineTypes'
import { applyTimelineOperations, editTimeline, type TimelineOperation } from './timelineKernel'
import { createDefaultTimeline, type KernelTimeline } from './timelineSavedForm'

// s1 [30,90) 名下 c1；s2 [120,180) 名下 c2。
function timeline(): KernelTimeline {
  const value = createDefaultTimeline()
  value.tracks.find((track) => track.id === 'videoTrack')!.clips = [30, 120].map((startFrame, index) => ({
    id: `s${index + 1}`, type: 'video', sourceNodeId: `node-${index}`, label: `s${index + 1}`,
    startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
  }))
  value.textClips = [
    { id: 'c1', text: 'one', style: 'caption', startFrame: 40, endFrame: 70 },
    { id: 'c2', text: 'two', style: 'caption', startFrame: 130, endFrame: 160 },
  ]
  return value
}
const spans = (value: TimelineState) => Object.fromEntries([...value.tracks.flatMap((track) => track.clips), ...value.textClips]
  .map((item) => [item.id, [item.startFrame, item.endFrame]]))
const run = (operation: TimelineOperation) => {
  const result = editTimeline(timeline(), [operation])
  expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([])
  return spans(result.timeline)
}

describe('a selection is one operation', () => {
  it('moves a picked caption once when its shot is picked too', () => {
    expect(run({ kind: 'shift', clipIds: ['s1', 'c1'], deltaFrame: 10 })).toEqual({ s1: [40, 100], s2: [120, 180], c1: [50, 80], c2: [130, 160] })
  })

  it('moves a shot and another shot\'s caption by the same amount', () => {
    expect(run({ kind: 'shift', clipIds: ['s1', 'c2'], deltaFrame: 10 })).toEqual({ s1: [40, 100], s2: [120, 180], c1: [50, 80], c2: [140, 170] })
  })

  it('moves captions alone and stops at frame zero', () => {
    expect(run({ kind: 'shift', clipIds: ['c1', 'c2'], deltaFrame: -500 })).toEqual({ s1: [30, 90], s2: [120, 180], c1: [0, 30], c2: [90, 120] })
  })

  it('removes a shot together with its picked caption', () => {
    expect(run({ kind: 'remove', clipIds: ['s1', 'c1'] })).toEqual({ s2: [120, 180], c2: [130, 160] })
    expect(run({ kind: 'remove', clipIds: ['s1', 'c1'], ripple: true })).toEqual({ s2: [60, 120], c2: [70, 100] })
  })

  it('gives the model the same result as a hand delete, clip by clip', () => {
    for (const ripple of [false, true]) {
      const clipIds = ['s1', 'c1', 'c2']
      const model = timelineOperationSchema.parse({ kind: 'remove', clipIds, ripple })
      const agent = applyTimelineOperations(timeline(), [model as TimelineOperation])
      expect(agent.ok).toBe(true)
      useWorkbenchStore.setState({ timeline: timeline(), timelineHistory: createTimelineHistory(), selectedTimelineClipIds: clipIds })
      useWorkbenchStore.getState().removeTimelineClips(clipIds, ripple)
      expect(spans(useWorkbenchStore.getState().timeline)).toEqual(spans(agent.timeline))
      useWorkbenchStore.getState().undoTimeline()
      expect(spans(useWorkbenchStore.getState().timeline)).toEqual(spans(timeline()))
    }
  })
})
