import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import { fitTimelineScale, minTimelineScale } from './kernel/timelineGeometry'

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
    useWorkbenchStore.setState({ timelineFit: { auto: true, viewportWidth: 0 } })
  })

  // 预览（宽）与生成（窄）两个面板共用一份 scale：切到另一个面板、宽度变了就必须重新适配
  it.each([[75 * 30], [30 * 30]])('switching panels refits to the new width (%i frames)', (frames) => {
    fit(frames, PREVIEW_WIDTH)
    expect(scale()).toBe(fitTimelineScale(frames, PREVIEW_WIDTH))
    fit(frames, 0) // 隐藏的面板宽度是 0：不写
    expect(scale()).toBe(fitTimelineScale(frames, PREVIEW_WIDTH))
    fit(frames, COMPACT_WIDTH)
    expect(scale()).toBe(fitTimelineScale(frames, COMPACT_WIDTH))
    fit(frames, 0)
    fit(frames, PREVIEW_WIDTH)
    expect(scale()).toBe(fitTimelineScale(frames, PREVIEW_WIDTH))
  })

  it('manual zoom is not bounced back by a repeat fit with the same inputs', () => {
    fit(2250, COMPACT_WIDTH)
    useWorkbenchStore.getState().setTimelineZoom(4)
    fit(2250, COMPACT_WIDTH)
    expect(scale()).toBe(4)
  })

  // 三分钟的片以前最多缩到 0.35，横着要滚两屏；缩到最小就该是「看全片」。
  it('zooming out stops exactly where the whole film fits', () => {
    const film = 180 * 30
    const store = useWorkbenchStore.getState()
    store.setTimeline({ ...store.timeline, textClips: [{ id: 'end', style: 'caption', text: '', startFrame: 0, endFrame: film }] })
    fit(film, COMPACT_WIDTH)
    useWorkbenchStore.getState().setTimelineZoom(0)
    expect(scale()).toBe(fitTimelineScale(film, COMPACT_WIDTH))
    expect(film * scale()).toBeLessThanOrEqual(COMPACT_WIDTH)
  })

  it('a film shorter than a minute can still zoom out to a minute', () => {
    expect(minTimelineScale(90, COMPACT_WIDTH, 30)).toBe(fitTimelineScale(60 * 30, COMPACT_WIDTH))
  })

  it('never zoomed: a changed total length refits', () => {
    fit(900, COMPACT_WIDTH)
    fit(1200, COMPACT_WIDTH)
    expect(scale()).toBe(fitTimelineScale(1200, COMPACT_WIDTH))
  })

  it('never zoomed: an edit that still fits on screen leaves every clip where it is', () => {
    fit(900, COMPACT_WIDTH)
    const pressed = scale()
    for (const film of [780, 940, 500]) {
      fit(film, COMPACT_WIDTH)
      expect(scale()).toBe(pressed)
    }
    fit(300, COMPACT_WIDTH)
    expect(scale()).toBe(fitTimelineScale(300, COMPACT_WIDTH))
  })

  it('after a manual zoom, edits, panel width and undo leave the scale alone until fit is pressed', () => {
    const store = () => useWorkbenchStore.getState()
    fit(900, COMPACT_WIDTH)
    store().addTimelineTextClip('caption', 0)
    store().setTimelineZoom(4)
    fit(1200, PREVIEW_WIDTH)
    expect(scale()).toBe(4)
    store().addTimelineTextClip('caption', 900)
    store().undoTimeline()
    expect(scale()).toBe(4)
    // 再撤一步退到缩放之前的那次编辑：内容退回去，比例还是现在看的这个。
    store().undoTimeline()
    expect(store().timeline.textClips).toHaveLength(1)
    expect(scale()).toBe(4)
    store().fitTimelineToViewport(1200, PREVIEW_WIDTH, true)
    expect(scale()).toBe(fitTimelineScale(1200, PREVIEW_WIDTH))
    fit(1500, PREVIEW_WIDTH)
    expect(scale()).toBe(fitTimelineScale(1500, PREVIEW_WIDTH))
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
