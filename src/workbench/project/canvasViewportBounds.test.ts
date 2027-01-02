import { describe, expect, it } from 'vitest'
import { CANVAS_MAX_ZOOM, CANVAS_MIN_ZOOM, categoryViewportsSchema, persistableCategoryViewports } from '../../../electron/shared/canvas/canvasViewports'
import { createViewportAnimationCoordinator } from '../generationCanvas/components/viewportAnimationCoordinator'

/** 真的那台视口动画：从 from 走到 to，交回最后写进画布的缩放。 */
function animatedZoom(from: number, to: number): number {
  let zoom = from
  const frames: ((ts: number) => void)[] = []
  const coordinator = createViewportAnimationCoordinator({
    requestFrame: (callback) => frames.push(callback),
    cancelFrame: () => {},
    readViewport: () => ({ zoom, offset: { x: 0, y: 0 } }),
    writeViewport: (next) => { zoom = next.zoom },
  })
  coordinator.animateTo(to, { x: 12, y: -34 }, 100)
  for (let ts = 0; frames.length; ts += 60) frames.shift()!(ts)
  return zoom
}

describe('缩到头的视角存得进项目', () => {
  it.each([[1, CANVAS_MIN_ZOOM], [0.4, CANVAS_MAX_ZOOM], [1.3, CANVAS_MAX_ZOOM]])('从 %s 动画走到 %s，差一点点的小数也存得进', (from, to) => {
    const views = persistableCategoryViewports({ shots: { zoom: animatedZoom(from, to), offset: { x: 12, y: -34 } } })
    expect(categoryViewportsSchema.parse(views).shots).toEqual({ zoom: expect.closeTo(to, 10), offset: { x: 12, y: -34 } })
  })
  it.each([0.19999999999999996, 3.0000000000000004])('缩放 %s 夹回上下限', (zoom) => {
    const views = persistableCategoryViewports({ shots: { zoom, offset: { x: 0, y: 0 } } })
    expect(categoryViewportsSchema.safeParse(views).success).toBe(true)
  })
})
