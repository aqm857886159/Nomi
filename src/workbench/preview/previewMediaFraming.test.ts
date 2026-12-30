import { describe, expect, it } from 'vitest'
import { computeFramedRect, type ClipFraming } from '../timeline/clipFraming'
import { framingToMediaStyle } from './previewMediaFraming'

const STAGE = { width: 270, height: 480 }

/** 浏览器照这份样式把 object-cover 的图画在舞台的哪里。 */
function drawnRect(framing: ClipFraming, sourceW: number, sourceH: number) {
  const style = framingToMediaStyle(framing, STAGE) ?? {}
  const [dx, dy] = [...String(style.objectPosition ?? 'calc(50% + 0px) calc(50% + 0px)').matchAll(/calc\(50% \+ (-?[\d.e-]+)px\)/g)].map((match) => Number(match[1]))
  const scale = Number(/scale\(([\d.]+)\)/.exec(String(style.transform ?? ''))?.[1] ?? 1)
  expect(String(style.transform ?? '')).not.toContain('translate')
  const cover = Math.max(STAGE.width / sourceW, STAGE.height / sourceH)
  const inBox = { x: (STAGE.width - sourceW * cover) / 2 + dx, y: (STAGE.height - sourceH * cover) / 2 + dy }
  return {
    x: STAGE.width / 2 + (inBox.x - STAGE.width / 2) * scale, y: STAGE.height / 2 + (inBox.y - STAGE.height / 2) * scale,
    width: sourceW * cover * scale, height: sourceH * cover * scale,
  }
}

describe('铺满的画面挪位置，预览和导出画在同一处', () => {
  it.each([
    [{ fit: 'cover', scale: 1, offsetX: 0.4, offsetY: 0 }, 4000, 3000],
    [{ fit: 'cover', scale: 1.5, offsetX: -0.6, offsetY: 0.2 }, 4000, 3000],
    [{ fit: 'cover', scale: 1, offsetX: 0, offsetY: 0.1 }, 1000, 3000],
  ] as const)('%o', (framing, width, height) => {
    const exported = computeFramedRect(framing, STAGE.width, STAGE.height, width, height)
    const shown = drawnRect(framing, width, height)
    for (const side of ['x', 'y', 'width', 'height'] as const) expect(shown[side]).toBeCloseTo(exported[side], 4)
  })

  it('没动过的不写样式；留黑边的照旧整张挪', () => {
    expect(framingToMediaStyle({ fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 }, STAGE)).toBeUndefined()
    expect(framingToMediaStyle({ fit: 'contain', scale: 1, offsetX: 0.1, offsetY: 0 }, STAGE)).toEqual({ transform: 'translate(27px, 0px) scale(1)' })
  })

  it.each([
    [4000, 3000, 0.25, 0, 0],
    [4000, 3000, 0.5, 0, 0],
    [4000, 3000, 0.5, 0.08, -0.1],
    [1000, 3000, 0.75, -0.1, 0.1],
    [4000, 3000, 0.99, 0.2, 0],
  ])(
    'cover %i×%i at %f keeps the full fitted media box',
    (width, height, scale, offsetX, offsetY) => {
      const framing: ClipFraming = { fit: 'cover', scale, offsetX, offsetY }
      const style = framingToMediaStyle(framing, STAGE, width / height)!
      const rect = computeFramedRect(framing, STAGE.width, STAGE.height, width, height)
      expect(style.left).toBeCloseTo(rect.x, 6)
      expect(style.top).toBeCloseTo(rect.y, 6)
      expect(style.width).toBeCloseTo(rect.width, 6)
      expect(style.height).toBeCloseTo(rect.height, 6)
      expect(style.maxWidth).toBe('none')
      expect(style.maxHeight).toBe('none')
      expect(style.transform).toBeUndefined()
    },
  )

  it('does not clip a 320px fitted picture to a 135px transformed box', () => {
    const style = framingToMediaStyle(
      { fit: 'cover', scale: 0.5, offsetX: 0, offsetY: 0 },
      STAGE,
      4 / 3,
    )!
    expect(style.width).toBeCloseTo(320)
    expect(style.height).toBeCloseTo(240)
    expect(style.left).toBeCloseTo(-25)
    expect(style.top).toBeCloseTo(120)
    const visibleWidth = Math.min(STAGE.width, Number(style.left) + Number(style.width))
      - Math.max(0, Number(style.left))
    expect(visibleWidth).toBeCloseTo(270)
  })

  it.each([1, 1.5, 4])('keeps object-position panning at scale %f', (scale) => {
    const framing: ClipFraming = { fit: 'cover', scale, offsetX: 0.4, offsetY: 0 }
    const style = framingToMediaStyle(framing, STAGE, 4 / 3)!
    expect(style.objectPosition).toBe(`calc(50% + ${108 / scale}px) calc(50% + 0px)`)
    expect(style.width).toBeUndefined()
    const rect = computeFramedRect(framing, 270, 480, 4000, 3000)
    expect(rect.x).toBeLessThanOrEqual(0)
    expect(rect.x + rect.width).toBeGreaterThanOrEqual(270)
    expect(rect.y).toBeLessThanOrEqual(0)
    expect(rect.y + rect.height).toBeGreaterThanOrEqual(480)
  })
})
