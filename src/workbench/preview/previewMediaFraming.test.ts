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
})
