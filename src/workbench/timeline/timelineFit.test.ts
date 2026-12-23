import { describe, expect, it } from 'vitest'
import { fitTimelineScale, timelineRulerStep } from './kernel/timelineGeometry'

describe('timeline fit-to-content default', () => {
  it('fits the content to the available track width with an 8 percent margin', () => {
    expect(fitTimelineScale(270, 600)).toBeCloseTo((600 * 0.92) / 270, 6)
  })

  it('derives a new scale when content duration changes', () => {
    const short = fitTimelineScale(270, 600)
    const long = fitTimelineScale(540, 600)
    expect(long).toBeCloseTo(short / 2, 6)
  })
})

describe('ruler steps', () => {
  const seconds = (scale: number, fps = 30) => {
    const { major, minor } = timelineRulerStep(fps, scale)
    return [major / fps, minor / fps]
  }
  it('labels every half second at full zoom and every half minute for a three-minute film', () => {
    expect(seconds(16)).toEqual([0.5, 0.1])
    expect(seconds(fitTimelineScale(180 * 30, 1100))).toEqual([30, 10])
  })
  it('always leaves room to write the time', () => {
    for (let scale = 0.01; scale <= 16; scale *= 1.3) expect(timelineRulerStep(30, scale).major * scale).toBeGreaterThanOrEqual(84)
  })
})
