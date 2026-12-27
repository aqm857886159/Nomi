import { describe, expect, it } from 'vitest'
import { placePreviewStage } from './previewStageLayout'

const TALL = { width: 9, height: 16 }
const WIDE = { width: 16, height: 9 }
/** 按钮在角上时画面那一块就是整张卡（去掉四边 12）；在下面时少掉那一排。 */
const place = (width: number, ratio = TALL, headInCorner = false, row = 0) => placePreviewStage({ card: { width, height: 520 }, room: { width: width - 24, height: 496 - row }, headInCorner, ratio })

describe('片子那张卡：画面多大，按钮放哪', () => {
  it('竖片 692 放两个角上，691 放下面；横片放下面，宽到让出两边也不亏时才上角', () => {
    expect(place(692).controls).toBe('corner')
    expect(place(691).controls).toBe('below')
    for (const width of [480, 692, 992]) expect(place(width, WIDE).controls).toBe('below')
    expect(place(1400, WIDE).controls).toBe('corner')
  })

  it('在角上时两边各空出 200，右下角站着纸人头时 248；在下面时画面不出量到的那一块', () => {
    for (let width = 284; width <= 1600; width += 1) for (const ratio of [TALL, WIDE]) for (const head of [false, true]) for (const row of [72, 140]) {
      const { stage, controls } = place(width, ratio, head, row)
      if (controls === 'corner') expect((width - stage.width) / 2, String(width)).toBeGreaterThanOrEqual(head ? 248 : 200)
      else expect(stage.width, String(width)).toBeLessThanOrEqual(width - 24)
      expect(stage.height, String(width)).toBeLessThanOrEqual(496 - row)
    }
  })
})
