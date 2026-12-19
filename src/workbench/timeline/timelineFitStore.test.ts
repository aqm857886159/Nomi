import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import { resolveTimelineFitScale } from './timelineMath'

const PREVIEW_WIDTH = 1180
const COMPACT_WIDTH = 760

function scale(): number {
  return useWorkbenchStore.getState().timeline.scale
}

function fit(durationFrame: number, width: number): void {
  useWorkbenchStore.getState().fitTimelineToViewport(durationFrame, width)
}

describe('timeline fit lives in the store next to scale', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({ timelineFitKey: '' })
  })

  // 预览（宽）与生成（窄）两个面板共用一份 scale：切到另一个面板、宽度变了就必须重新适配
  it.each([[75 * 30], [30 * 30]])('switching panels refits to the new width (%i frames)', (frames) => {
    fit(frames, PREVIEW_WIDTH)
    expect(scale()).toBe(resolveTimelineFitScale(frames, PREVIEW_WIDTH))
    fit(frames, 0) // 隐藏的面板宽度是 0：不写
    expect(scale()).toBe(resolveTimelineFitScale(frames, PREVIEW_WIDTH))
    fit(frames, COMPACT_WIDTH)
    expect(scale()).toBe(resolveTimelineFitScale(frames, COMPACT_WIDTH))
    fit(frames, 0)
    fit(frames, PREVIEW_WIDTH)
    expect(scale()).toBe(resolveTimelineFitScale(frames, PREVIEW_WIDTH))
  })

  it('manual zoom is not bounced back by a repeat fit with the same inputs', () => {
    fit(2250, COMPACT_WIDTH)
    useWorkbenchStore.getState().setTimelineZoom(4)
    fit(2250, COMPACT_WIDTH)
    expect(scale()).toBe(4)
  })

  it('a changed total length refits once', () => {
    fit(900, COMPACT_WIDTH)
    useWorkbenchStore.getState().setTimelineZoom(4)
    fit(1200, COMPACT_WIDTH)
    expect(scale()).toBe(resolveTimelineFitScale(1200, COMPACT_WIDTH))
  })

  it('two hidden / visible panels switching writes the store once per real change', () => {
    let writes = 0
    const stop = useWorkbenchStore.subscribe((state) => state.timeline.scale, () => { writes += 1 })
    fit(2250, PREVIEW_WIDTH)
    fit(2250, 0)
    fit(2250, PREVIEW_WIDTH)
    fit(2250, 0)
    fit(2250, PREVIEW_WIDTH)
    stop()
    expect(writes).toBe(1)
  })
})
