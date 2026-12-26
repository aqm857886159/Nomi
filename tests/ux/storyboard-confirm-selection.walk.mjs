// Real isolated App: retain the approved controls at minimum size, then exclude two shots before any POST.
import path from 'node:path'
import { createRuntimeWalk, readProject } from './agent-runtime-walk-support.mjs'
import { FIXTURE_APIMART_MODEL, FIXTURE_APIMART_VENDOR } from './agent-runtime-fixture.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { collapseAgentPanel } from './_shell.mjs'
import { DEFAULT_TIMEOUT_MS, expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

const walk = await createRuntimeWalk('storyboard-confirm-selection', { generationProvider: 'apimart', trustFixtureOrigin: true })
const designId = 'storyboard-selection-contract'
let failure
try {
  const { win } = await walk.start({ first: true })
  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1'))
  await win.reload()
  const { projectId } = await walk.newProject()
  const documentId = (await readProject(win, projectId)).payload.workbenchDocuments[0].id
  // A row keeps its duration when switching kinds. Five seconds is valid for Seedance 2.0 text-to-video.
  const shots = [1, 2, 3, 4].map(index => ({ index, shotId: `selection-shot-${index}`, shotKind: 'image',
    durationSec: 5, anchorIds: [], prompt: `A bookshop window, shot ${index}`,
    modelKey: FIXTURE_APIMART_MODEL, modelVendor: FIXTURE_APIMART_VENDOR }))
  // Shot 5 needs a reference card that has no picture yet.
  shots.push({ ...shots[3], index: 5, shotId: 'selection-shot-5', anchorIds: ['shopkeeper'], prompt: 'The shopkeeper opens the door, shot 5' })
  const anchors = [{ id: 'shopkeeper', kind: 'character', name: 'Shopkeeper', description: 'Grey cardigan, round glasses', carrier: 'visual' }]
  await expect.poll(() => win.evaluate(() => typeof window.__nomiCapabilityApply)).toBe('function')
  const saved = await win.evaluate(({ projectId, documentId, designId, shots, anchors }) =>
    window.__nomiCapabilityApply('storyboard.upsert-design', { projectId, documentId, designId,
      initiator: 'agent', plan: { title: 'Bookshop', anchors, shots } }), { projectId, documentId, designId, shots, anchors })
  expect(saved).toMatchObject({ status: 'saved', designId })
  await expect.poll(async () => Object.values((await readProject(win, projectId)).payload.storyboardDesignsByDocumentId)
    .flat().find(design => design.id === designId)?.plan.shots.length).toBe(5)
  await walk.resizeWindow(1100, 720)
  for (const locale of ['zh-CN', 'en']) for (const scheme of ['light', 'dark']) {
    await win.evaluate(({ locale, scheme }) => {
      localStorage.setItem('nomi:locale:v1', locale)
      localStorage.setItem('nomi-color-scheme', scheme)
    }, { locale, scheme })
    await win.reload()
    await openStoryboardEditor(win, designId, 'Open original storyboard after settings reload')
    await collapseAgentPanel(win, 'Minimum-window storyboard')
    await expect(win.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme)
    const editor = win.locator('[data-storyboard-editor]:visible')
    for (const index of [1, 2, 3]) await editor.getByRole('checkbox', {
      name: uiTextWith(locale, 'storyboardEditor.selection.rowAria', { index }), exact: true,
    }).check()
    await editor.locator('[data-storyboard-scroll]').evaluate(element => { element.scrollTop = 0 })
    const film = editor.locator('[data-storyboard-aspect-default]')
    const toolbar = editor.locator('[data-storyboard-selection-toolbar]')
    await expect(film).toBeVisible()
    await expect(toolbar).toBeVisible()
    for (const control of [film, toolbar]) {
      const box = await control.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(1100)
      expect(box.y + box.height).toBeLessThanOrEqual(720)
    }
    const screenshot = path.join(walk.outputDir, `${locale}-${scheme}-app-minimum.png`)
    await screenshotSettled(win, { path: screenshot })
    walk.report.screenshots.push(screenshot)
  }
  const editor = win.locator('[data-storyboard-editor]:visible')
  await editor.locator('[data-storyboard-batch]').click()
  const dialog = win.locator('[data-spend-confirm-dialog]')
  await expect(dialog).toBeVisible()
  const checkboxes = dialog.locator('[data-v4-block="plan-rows"] input[type="checkbox"]')
  await expect(checkboxes).toHaveCount(6)
  expect(walk.fixture.images).toHaveLength(0)
  // Unticking the card shot 5 waits for: that row goes grey and says why, and comes back when the card is ticked again.
  const card = checkboxes.nth(0)
  const waiting = checkboxes.nth(5)
  const reason = uiTextWith('en', 'storyboardEditor.batch.needsReference', { name: 'Shopkeeper' })
  await expect(waiting).toBeChecked()
  await card.uncheck()
  await expect(waiting).not.toBeChecked()
  await expect(waiting).toBeDisabled()
  const needsCard = dialog.getByText(reason, { exact: true })
  const needsCardProof = await proveProbe(needsCard, 'the row that waits for the unticked card says what it is missing')
  const greyed = path.join(walk.outputDir, 'needs-reference-greyed.png')
  await screenshotSettled(win, { path: greyed })
  walk.report.screenshots.push(greyed)
  await card.check()
  await expect(waiting).toBeChecked()
  await expectAbsent(needsCard, { provenBy: needsCardProof, message: 'ticking the card again clears the reason' })
  await card.uncheck()
  await checkboxes.nth(1).uncheck()
  await checkboxes.nth(2).uncheck()
  await dialog.locator('[data-spend-confirm-action="confirm"]').click()
  await expect.poll(() => walk.fixture.images.length, { message: 'Shots 1 and 2 are unticked and shot 5 has no card to use, so exactly two POSTs go out' }).toBe(2)
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes
    .filter(node => node.meta?.storyboardDesignId === designId && node.result?.url).length).toBe(2)
  const nodes = (await readProject(win, projectId)).payload.generationCanvas.nodes
    .filter(node => node.meta?.storyboardDesignId === designId && node.result?.url)
  expect(nodes.map(node => node.meta.shotId).sort()).toEqual(['selection-shot-3', 'selection-shot-4'])
  expect(walk.fixture.images).toHaveLength(2)
  walk.report.selection = { candidates: 6, excluded: 4, posts: 2, generatedShotIds: nodes.map(node => node.meta.shotId).sort() }
  const firstRow = editor.locator('[data-storyboard-row="1"]')
  const model = firstRow.getByRole('button', { name: uiText('en', 'generationCommon.parameters.model'), exact: true })
  const imageSummary = await firstRow.locator('[data-parameter-summary]').innerText()
  await model.click()
  await win.getByRole('option', { name: /Seedance 2\.0/ }).first().click()
  await expect(firstRow.locator('[data-storyboard-composer-params="video"]')).toBeVisible()
  expect(await firstRow.locator('[data-parameter-summary]').innerText()).not.toBe(imageSummary)
  await firstRow.getByRole('button', { name: uiTextWith('en', 'storyboardEditor.frame.generateAria', { index: 1 }), exact: true }).click()
  await expect.poll(() => walk.fixture.videos.length, { message: 'An image row explicitly switched to a video model must issue one video POST' }).toBe(1)
  walk.fixture.releaseVideos()
  await expect.poll(async () => (await readProject(win, projectId)).payload.generationCanvas.nodes
    .find(node => node.meta?.storyboardDesignId === designId && node.meta?.shotId === 'selection-shot-1')?.result?.type, {
    timeout: DEFAULT_TIMEOUT_MS,
  }).toBe('video')
  expect(walk.fixture.images).toHaveLength(2)
  await model.click()
  const dropdown = win.locator('[data-nomi-select-dropdown]:visible')
  await expect(dropdown).toBeVisible()
  await expect(dropdown).toHaveCSS('opacity', '1')
  const dropdownBox = await dropdown.boundingBox()
  expect(dropdownBox, 'Model dropdown must remain inside the 1100x720 viewport').toBeTruthy()
  expect(dropdownBox.y).toBeGreaterThanOrEqual(0)
  expect(dropdownBox.y + dropdownBox.height).toBeLessThanOrEqual(720)
  const defaultOption = dropdown.getByRole('option').first()
  const optionBox = await defaultOption.boundingBox()
  expect(optionBox, 'Default model option must remain inside the 1100x720 viewport').toBeTruthy()
  expect(optionBox.y).toBeGreaterThanOrEqual(0)
  expect(optionBox.y + optionBox.height).toBeLessThanOrEqual(720)
  const dropdownShot = path.join(walk.outputDir, 'model-dropdown-open.png')
  await screenshotSettled(win, { path: dropdownShot })
  walk.report.screenshots.push(dropdownShot)
  await defaultOption.click()
  await expect.poll(async () => Object.values((await readProject(win, projectId)).payload.storyboardDesignsByDocumentId)
    .flat().find(design => design.id === designId)?.plan.shots[0].shotKind).toBe('video')
  walk.report.crossKind = { imagePosts: 2, videoPosts: 1, defaultPreservesKind: true }
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure, { unscriptedFixture: true }) }
