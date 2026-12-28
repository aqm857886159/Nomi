import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, ACCEPTANCE_WIDE_VIEWPORT, repoRoot } from './_launchApp.mjs'
import { addCanvasNode, canvasFitView, canvasFitViewButton, canvasZoomPercent, canvasZoomStep, newProjectEntry, switchWorkspace } from './_shell.mjs'
import { findCanvasBlankPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { expect } from './_assert.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'

const detailMatrix = [
  { direction: 'out', steps: 3, expectedTier: 'light' },
  { direction: 'in', steps: 3, expectedTier: 'full' },
]

const fixture = makeTempDir('nomi-lod-continuity-')
const out = process.env.NOMI_EVIDENCE_DIR || path.resolve('artifacts/canvas-zoom-media-continuity')
fs.mkdirSync(out, { recursive: true })
const run = await launchNomiApp({ name: 'canvas-zoom-media-continuity', viewportSize: ACCEPTANCE_WIDE_VIEWPORT })
const { win } = run
try {
  await newProjectEntry(win).click()
  await switchWorkspace(win, 'generation')
  // Eight real imports exercise the media scheduler (four image slots), including its cold path.
  const files = Array.from({ length: 8 }, (_, i) => {
    const file = path.join(fixture, `reference-${i}.png`)
    fs.copyFileSync(path.join(repoRoot, 'tests/ux/fixtures/test-upload.png'), file)
    return file
  })
  const chooser = win.waitForEvent('filechooser')
  await addCanvasNode(win, 'import-file')
  await (await chooser).setFiles(files)
  // The empty canvas mounts a disabled fit button. Wait for its live replacement before measuring it.
  await expect(canvasFitViewButton(win)).toBeEnabled()
  await canvasFitView(win)
  await waitForCanvasViewportSettled(win)
  const blank = await findCanvasBlankPoint(win)
  if (!blank) throw new Error('No blank canvas point to clear the selection')
  await win.mouse.click(blank.x, blank.y)
  let startZoom = await canvasZoomPercent(win)
  for (let i = 0; i < 12 && (startZoom < 50 || startZoom > 64); i++) {
    await canvasZoomStep(win, startZoom > 64 ? 'out' : 'in')
    await waitForCanvasViewportSettled(win)
    startZoom = await canvasZoomPercent(win)
  }
  expect(startZoom).toBeGreaterThanOrEqual(50)
  expect(startZoom).toBeLessThanOrEqual(64)
  const images = win.locator('[data-node-id][data-kind=asset] img[src^="nomi-local:"]')
  await expect.poll(() => images.evaluateAll(els => els.filter(el => el.complete && el.naturalWidth > 0).length)).toBeGreaterThanOrEqual(4)
  // Track one specific, already decoded image nearest the stage centre. Switching detail must preserve its pixels.
  const anchor = await images.evaluateAll(els => {
    const stage = document.querySelector('.generation-canvas-v2__stage').getBoundingClientRect()
    const score = el => {
      const rect = el.getBoundingClientRect()
      return Math.hypot(rect.x + rect.width / 2 - stage.x - stage.width / 2, rect.y + rect.height / 2 - stage.y - stage.height / 2)
    }
    const img = els.filter(el => el.complete && el.naturalWidth > 0).sort((a, b) => score(a) - score(b))[0]
    return { id: img.closest('[data-node-id]').dataset.nodeId, src: img.src }
  })
  const sampling = await win.evaluateHandle(({ id, src }) => {
    const state = { samples: 0, blank: 0, missing: 0, tiers: new Set() }
    let frame
    const sample = () => {
      const el = document.querySelector(`[data-node-id="${CSS.escape(id)}"]`)
      const img = [...(el?.querySelectorAll('img') ?? [])].find(item => item.src === src)
      const stage = document.querySelector('.generation-canvas-v2__stage').getBoundingClientRect()
      const r = el?.getBoundingClientRect()
      if (!r || r.right < stage.x || r.left > stage.right || r.bottom < stage.y || r.top > stage.bottom) state.missing++
      else {
        state.samples++
        state.tiers.add(el.getAttribute('data-render-mode') === 'lightweight' ? 'light' : 'full')
        if (!img?.complete || !img.naturalWidth || !img.checkVisibility({ opacityProperty: true, visibilityProperty: true })) state.blank++
      }
      frame = requestAnimationFrame(sample)
    }
    sample()
    return () => {
      cancelAnimationFrame(frame)
      return { ...state, tiers: [...state.tiers] }
    }
  }, anchor)
  const zooms = [await canvasZoomPercent(win)]
  const trackedNode = win.locator(`[data-node-id="${anchor.id}"]`)
  for (const { direction, steps, expectedTier } of detailMatrix) {
    for (let step = 0; step < steps; step++) {
      await canvasZoomStep(win, direction)
      await waitForCanvasViewportSettled(win)
      zooms.push(await canvasZoomPercent(win))
    }
    const tier = await trackedNode.getAttribute('data-render-mode')
    expect(tier === 'lightweight' ? 'light' : 'full', direction).toBe(expectedTier)
  }
  const result = await sampling.evaluate(stop => stop())
  await sampling.dispose()
  fs.writeFileSync(path.join(out, 'zoom.json'), JSON.stringify({ anchor, result, zooms }, null, 2) + '\n')
  expect(result.tiers.sort()).toEqual(['full', 'light'])
  expect(result.samples).toBeGreaterThan(4)
  expect(result.missing, 'The measured node must stay in view throughout').toBe(0)
  expect(result.blank, 'A previously visible image must still be painted at each detail-tier handoff').toBe(0)
} finally {
  await run.close()
  fs.rmSync(fixture, { recursive: true, force: true })
}
