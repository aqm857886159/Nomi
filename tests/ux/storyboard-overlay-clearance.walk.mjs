// K2: hit-test the model before any post-selection scroll or Playwright action can reveal it.
import path from 'node:path'
import { expect, expectAbsent, expectHittable, proveProbe, screenshotSettled } from './_assert.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { collapseAgentPanel, switchWorkspace } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { launchCoreSmoke } from './core-smoke/fixture.mjs'
import { uiText } from './full-walk/invariants.mjs'

const viewport = { width: 700, height: 720 }
const output = walkEvidenceDir()
const documentId = 'doc-1'
const designId = 'selection-clearance'
const shots = Array.from({ length: 6 }, (_, i) => ({
  index: i + 1, shotId: `shot-${i + 1}`, shotKind: 'video', durationSec: 5, anchorIds: [],
  prompt: `Rainy street, shot ${i + 1}`, modelKey: 'doubao-seedance-2.5', modelVendor: 'apimart',
}))
const seed = () => ({
  nodes: [], groups: [], edges: [],
  payload: {
    workbenchDocuments: [{ id: documentId, version: 1, title: 'Street', updatedAt: 10,
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rain' }] }] } }],
    activeDocumentId: documentId,
    storyboardDesignsByDocumentId: { [documentId]: [{ id: designId, documentId, title: 'Street shots',
      plan: { title: 'Street shots', anchors: [], shots }, committed: false, status: 'draft',
      sourceDocumentUpdatedAt: 10, createdAt: 11, updatedAt: 12 }] },
  },
})

for (const locale of ['zh-CN', 'en']) {
  const smoke = await launchCoreSmoke({ name: `storyboard-overlay-clearance-${locale}`, seed, locale, emptyViewport: viewport })
  try {
    const win = await smoke.openProject()
    await switchWorkspace(win, 'creation')
    await openStoryboardEditor(win, designId)
    await collapseAgentPanel(win)
    expect(await win.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual(viewport)
    const scroll = win.locator('[data-storyboard-editor]:visible [data-storyboard-scroll]')
    const row = scroll.locator(`[data-storyboard-row="${shots.length}"]`)
    const model = row.getByRole('button', { name: uiText(locale, 'generationCommon.parameters.model'), exact: true })
    const toolbar = win.locator('[data-storyboard-editor]:visible [data-storyboard-selection-toolbar]')
    const toEnd = () => scroll.evaluate(el => { el.scrollTop = el.scrollHeight })
    const capture = phase => screenshotSettled(win, { path: path.join(output, `${locale}-${phase}.png`) })

    // Get the last virtual row mounted and measured before positioning it at the lower edge.
    await toEnd()
    await expect(model).toBeVisible()
    await toEnd()
    await expectAbsent(toolbar, { provenBy: await proveProbe(row, 'Unselected final shot') })
    const beforeRow = await row.boundingBox()
    await expectHittable(model, 'Last shot before selection')
    // Selecting the preceding shot must not clip the last one while both fit.
    // Check before clicking the last row, which could scroll it back into view.
    const previous = scroll.locator(`[data-storyboard-row="${shots.length - 1}"]`)
    const checkbox = previous.locator('input[type="checkbox"][data-storyboard-select]')
    await checkbox.check()
    const selectedProof = await proveProbe(toolbar, 'Selection actions for the preceding shot')
    const viewportBox = await scroll.boundingBox()
    const previousBox = await previous.boundingBox()
    const lastBox = await row.boundingBox()
    const modelBox = await model.boundingBox()
    expect(previousBox.y).toBeGreaterThanOrEqual(viewportBox.y)
    expect(modelBox.y + modelBox.height).toBeLessThanOrEqual(viewportBox.y + viewportBox.height)
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(viewportBox.y + viewportBox.height)
    await expectHittable(model, 'Last model while the preceding shot is selected')
    await checkbox.uncheck()
    await expectAbsent(toolbar, { provenBy: selectedProof })
    await toEnd()

    await row.locator('input[type="checkbox"][data-storyboard-select]').check()
    await expect(row).toHaveAttribute('data-selected', 'true')
    await expectHittable(toolbar, 'Selection actions')
    await expectHittable(model, 'Last shot immediately after selection')
    const afterRow = await row.boundingBox()
    const pill = await model.boundingBox()
    const bar = await toolbar.boundingBox()
    expect(beforeRow.y + beforeRow.height, 'Fixture must put the last row in the incoming toolbar area').toBeGreaterThan(bar.y)
    expect(afterRow.y + afterRow.height, 'Selected row must clear the toolbar before manual scroll').toBeLessThanOrEqual(bar.y)
    expect(pill.y + pill.height).toBeLessThanOrEqual(bar.y)
    await capture('selected')

    await toEnd()
    // scrollHeight 和 clientHeight 取整，scrollTop 可停在半个 CSS 像素上。
    await expect.poll(() => scroll.evaluate(el => Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop))).toBeLessThanOrEqual(1)
    const last = await row.boundingBox()
    const dock = await toolbar.boundingBox()
    console.log({ locale, pillBottom: pill.y + pill.height, selectedTop: bar.y, lastBottom: last.y + last.height, dockTop: dock.y })
    expect(last.y + last.height).toBeLessThan(dock.y)
    await expectHittable(model, 'Last shot at maximum scroll')
    await capture('end')

    // Keep the selection alive while other model controls pass through the viewport.
    for (const index of [1, Math.ceil(shots.length / 2), shots.length]) {
      await scroll.evaluate((el, fraction) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction }, (index - 1) / (shots.length - 1))
      const target = scroll.locator(`[data-storyboard-row="${index}"]`)
      const trigger = target.getByRole('button', { name: uiText(locale, 'generationCommon.parameters.model'), exact: true })
      await expect(trigger).toBeVisible()
      await trigger.scrollIntoViewIfNeeded()
      await expectHittable(trigger, `Model for shot ${index}`)
      const visible = await scroll.boundingBox()
      const actions = await toolbar.boundingBox()
      expect(visible.y + visible.height).toBeLessThanOrEqual(actions.y)
      await expectHittable(toolbar, `Actions at shot ${index}`)
    }
  } finally {
    await smoke.close()
  }
}
