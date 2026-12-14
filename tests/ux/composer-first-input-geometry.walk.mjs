import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, ACCEPTANCE_WIDE_VIEWPORT } from './_launchApp.mjs'
import { expect } from './_assert.mjs'
import { addCanvasNode, newProjectEntry, switchWorkspace } from './_shell.mjs'
import { waitForCanvasViewportSettled } from './_canvasHit.mjs'

const out = process.env.NOMI_EVIDENCE_DIR || path.resolve('artifacts/composer-first-input-geometry')
fs.mkdirSync(out, { recursive: true })
const run = await launchNomiApp({ name: 'composer-first-input-geometry', viewportSize: ACCEPTANCE_WIDE_VIEWPORT })
const { win } = run
const rows = []
const drift = []

// Measure the real composer and footer relative to one another; viewport translations must not masquerade as a resize.
function readGeometry(card) {
  return card.evaluate(element => {
    const bounds = element.getBoundingClientRect()
    const footer = element.querySelector('[data-node-composer-footer]')
    if (!footer) throw new Error('Composer footer missing')
    return { height: bounds.height, width: bounds.width, footerTop: footer.getBoundingClientRect().top - bounds.top }
  })
}

try {
  await newProjectEntry(win).click()
  await switchWorkspace(win, 'generation')
  for (const kind of ['image', 'video', 'audio']) {
    await addCanvasNode(win, kind)
    const node = win.locator(`[data-node-id][data-kind="${kind}"][data-selected="true"]`)
    const card = node.locator('.generation-canvas-v2-node__composer-card')
    const editor = card.locator('[contenteditable="true"]')
    const starters = card.locator('[data-effect-chip]')
    await expect(editor).toHaveText('')
    if (kind === 'image') await expect(starters).toHaveCount(4)
    await waitForCanvasViewportSettled(win)
    await editor.click()
    await expect(editor).toBeFocused()
    const empty = await readGeometry(card)
    const row = { kind, empty }
    rows.push(row)
    for (const [state, text] of [['first', '窗'], ['next', '窗边'], ['cleared', '']]) {
      if (state === 'cleared') {
        await editor.press('ControlOrMeta+A')
        await editor.press('Backspace')
      } else {
        await win.keyboard.insertText(state === 'first' ? '窗' : '边')
      }
      await expect(editor).toHaveText(text)
      await expect(editor).toBeFocused()
      await expect(card.locator('[data-node-effect-chips="empty"]')).toHaveCount(text ? 0 : 1)
      if (kind === 'image') await expect(starters).toHaveCount(text ? 0 : 4)
      const geometry = await readGeometry(card)
      row[state] = geometry
      for (const axis of Object.keys(empty)) {
        if (Math.abs(geometry[axis] - empty[axis]) > 1) drift.push({ kind, state, axis, empty: empty[axis], measured: geometry[axis] })
      }
    }
  }
  expect(drift, 'First keystroke, continued input and clearing must preserve the card and footer geometry').toEqual([])
} finally {
  fs.writeFileSync(path.join(out, 'geometry.json'), JSON.stringify({ rows, drift }, null, 2) + '\n')
  await run.close()
}
