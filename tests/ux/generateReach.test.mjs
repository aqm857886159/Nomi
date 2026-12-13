// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { getViewportForBounds } from '@xyflow/react'
import { CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM, fitPaddingFromRatio, unionCanvasFitBounds } from '../../src/workbench/generationCanvas/model/canvasFitBounds'
import { composerCanvasPlacement, composerInitialFootprint } from '../../src/workbench/generationCanvas/nodes/composerCanvasPlacement'
import { bringButtonIntoReach } from './_generateReach.mjs'
import { CANVAS_STAGE_SELECTOR, CANVAS_VIEWPORT_SELECTOR } from './_canvasHit.mjs'

vi.mock('./_shell.mjs', () => ({
  collapseAgentPanel: async () => {},
  canvasZoomPercent: async () => 75,
  canvasFitViewButton: win => win.fit,
}))

afterEach(() => {
  document.body.replaceChildren()
  delete document.elementFromPoint
})

// JSDOM supplies the composer DOM. Model only the stage rectangle, hit testing and the
// viewport translation from a middle drag. The walk runs its own reach and pan math.
function canvas(y) {
  const stage = document.body.appendChild(document.createElement('div'))
  const pane = stage.appendChild(document.createElement('div'))
  pane.className = 'react-flow__pane'
  const el = stage.appendChild(document.createElement('button'))
  const icon = el.appendChild(document.createElement('span'))
  const bounds = new DOMRect(0, 0, 960, 640)
  stage.getBoundingClientRect = () => bounds
  pane.getBoundingClientRect = () => bounds
  stage.className = CANVAS_STAGE_SELECTOR.slice(1)
  el.getBoundingClientRect = () => new DOMRect(420, y, 30, 30)
  const hit = (x, py) => {
    if (x < 0 || x >= bounds.right || py < 0 || py >= bounds.bottom) return null
    return x >= 420 && x < 450 && py >= y && py < y + 30 ? icon : pane
  }
  document.elementFromPoint = hit
  let pointerY
  let downY
  const mouse = {
    move: async (_x, nextY) => { pointerY = nextY },
    down: vi.fn(async ({ button }) => { expect(button).toBe('middle'); downY = pointerY }),
    up: async () => { y += pointerY - downY },
  }
  const button = {
    evaluateAll: async fn => fn(el.isConnected ? [el] : []),
    first: () => button,
    boundingBox: async () => el.getBoundingClientRect(),
  }
  const win = {
    mouse,
    fit: {
      evaluateAll: async fn => fn([pane]),
      click: vi.fn(async () => stage.append(el)),
    },
    locator: () => ({ first: () => ({ boundingBox: async () => bounds }) }),
    evaluate: async (fn, arg) => arg === CANVAS_VIEWPORT_SELECTOR ? { x: 0, y, zoom: 0.75 } : fn(arg),
  }
  return { win, button, el, mouse }
}

it('preserves the editing viewport when the selected button already receives pointer hits', async () => {
  const { win, button, mouse } = canvas(400)
  expect(await bringButtonIntoReach(win, button, 'Kling')).toMatchObject({ hitIsButton: true, steps: [] })
  expect(mouse.down).not.toHaveBeenCalled()
})

it('pans the selected composer into the stage without using the covered zoom dock', async () => {
  // Act 2 world coordinates, with fixture card sizes. Manual fit includes all five
  // cards. The editor below Kling retains its height in screen pixels.
  const kling = { x: 0, y: 260, width: 320, height: 180 }
  const bounds = unionCanvasFitBounds([
    kling, { ...kling, y: -200 }, { ...kling, x: -560, y: -160, height: 320 },
    { ...kling, x: -560, y: 160 }, { ...kling, x: -560, y: 420, height: 72 },
  ])
  const fit = getViewportForBounds(bounds, 960, 640, CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM, fitPaddingFromRatio(0.12))
  const anchor = composerCanvasPlacement(kling, fit.zoom)
  const buttonY = fit.y + (kling.y + anchor.top) * fit.zoom + composerInitialFootprint('video').height - 30
  expect(buttonY).toBeGreaterThan(640)
  const { win, button, mouse } = canvas(buttonY)
  const result = await bringButtonIntoReach(win, button, 'Kling')
  expect(result.hitIsButton).toBe(true)
  expect(result.rect.y + result.rect.h).toBeLessThanOrEqual(640)
  expect(mouse.down).toHaveBeenCalled()
})

it('rejects a disabled control even when its center hits the icon', async () => {
  const { win, button, el, mouse } = canvas(400)
  el.disabled = true
  await expect(bringButtonIntoReach(win, button, 'Kling')).rejects.toThrow(/禁用/)
  expect(mouse.down).not.toHaveBeenCalled()
})

it('fits once for an unmounted node and measures the remounted control', async () => {
  const { win, button, el } = canvas(400)
  el.remove()
  expect(await bringButtonIntoReach(win, button, 'Kling')).toMatchObject({ hitIsButton: true, steps: ['fit-view'] })
  expect(win.fit.click).toHaveBeenCalledOnce()
})

it('reports the covering element when a button inside the stage still cannot receive the click', async () => {
  const { win, button } = canvas(400)
  document.elementFromPoint = () => document.body
  await expect(bringButtonIntoReach(win, button, 'Kling')).rejects.toThrow(/body/)
})
