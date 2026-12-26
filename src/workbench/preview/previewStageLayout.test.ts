import { describe, expect, it } from 'vitest'
import { placePreviewStage } from './previewStageLayout'

const TALL = { width: 9, height: 16 }
const WIDE = { width: 16, height: 9 }
const place = (width: number, ratio = TALL, headInCorner = false) => placePreviewStage({ width, height: 520, headInCorner }, ratio)

describe('片子那张卡：画面多大，按钮放哪', () => {
  it('竖片 692 放两个角上，691 放下面；横片放下面，宽到让出两边也不亏时才上角', () => {
    expect(place(692).controls).toBe('corner')
    expect(place(691).controls).toBe('below')
    for (const width of [480, 692, 992]) expect(place(width, WIDE).controls).toBe('below')
    expect(place(1400, WIDE).controls).toBe('corner')
  })

  it('一排站不开就叠成两排，右下角站着纸人头时早一点叠', () => {
    expect(place(384).controls).toBe('below')
    expect(place(383).controls).toBe('stacked')
    expect(place(431, TALL, true).controls).toBe('stacked')
    expect(place(432, TALL, true).controls).toBe('below')
  })

  it('不管多窄、横的竖的，画面整个在卡里，也不压着下面那排', () => {
    for (let width = 284; width <= 1600; width += 1) for (const ratio of [TALL, WIDE]) {
      const { stage, controls } = place(width, ratio)
      expect(stage.width, String(width)).toBeLessThanOrEqual(width - 24)
      expect(stage.height, String(width)).toBeLessThanOrEqual(520 - 24 - (controls === 'corner' ? 0 : controls === 'below' ? 84 : 116))
      expect(stage.width).toBeGreaterThan(200)
    }
  })
})
