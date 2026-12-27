// Seedance 2.5 real composer → mention picker → isolated loopback APIMart request. No live service.
import fs from 'node:fs'
import path from 'node:path'
import { expect } from './_assert.mjs'
import { uiTextWith } from './full-walk/invariants.mjs'
import { modeName, pickMode, readModeCell } from './_modeMenu.mjs'
import { collapseAgentPanel } from './_shell.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { createRuntimeWalk, openCanvas } from './agent-runtime-walk-support.mjs'

const walk = await createRuntimeWalk('frame-reference-mode', { generationProvider: 'apimart', trustFixtureOrigin: true })
walk.fixture.setMediaBehavior(({ kind }) => kind === 'video'
  ? { reject: { status: 400, json: { error: { message: 'Reference request recorded by local fixture.' } } } } : undefined)
const timeout = stationTimeout({ operations: 4 })
let failure
try {
  const { win } = await walk.start({ first: true })
  await win.evaluate(() => localStorage.setItem('__nomiE2E', '1'))
  await win.reload({ waitUntil: 'domcontentloaded' })
  const { projectId, projectRoot } = await walk.newProject()
  await openCanvas(win)
  await collapseAgentPanel(win)
  const dir = path.join(projectRoot, 'assets', 'imported')
  fs.mkdirSync(dir, { recursive: true })
  const materials = [['coffee', 'curated-coffee-pour-640.webp'], ['candle', 'curated-candle-mood-640.webp']]
  for (const [name, file] of materials) fs.copyFileSync(new URL('../../marketing/assets/library/' + file, import.meta.url), path.join(dir, name + '.webp'))
  const id = await win.evaluate(({ projectId, names }) => {
    const canvas = window.__nomiCanvasStore.getState()
    const [first, last] = names.map((title, i) => {
      const node = canvas.addNode({ kind: 'image', title, position: { x: -500, y: i * 350 } })
      const result = { id: node.id, type: 'image', url: `nomi-local://asset/${projectId}/assets/imported/${title}.webp`, createdAt: 1 }
      canvas.updateNode(node.id, { result, status: 'success', history: [result] })
      return node.id
    })
    const target = canvas.addNode({ kind: 'video', title: 'Reference mode', prompt: 'Use ', position: { x: 0, y: 0 }, meta: {
      modelKey: 'doubao-seedance-2.5', modelVendor: 'apimart', vendor: 'apimart', archetype: { id: 'seedance-2.5-apimart', modeId: 'firstlast' },
    } })
    canvas.connectNodes(last, target.id, 'last_frame')
    canvas.connectNodes(first, target.id, 'first_frame')
    canvas.selectNode(target.id)
    return target.id
  }, { projectId, names: materials.map(([name]) => name) })
  const composer = win.locator(`[data-node-id="${id}"] .generation-canvas-v2-node__composer`)
  await expect.poll(() => readModeCell(composer, 'zh'), { timeout }).toBe(modeName('zh', 'firstLast'))
  await pickMode(win, composer, 'zh', 'reference')
  await expect.poll(() => readModeCell(composer, 'zh'), { timeout }).toBe(modeName('zh', 'reference'))
  await walk.snap('converted')
  const editor = composer.locator('[contenteditable="true"]')
  await editor.click()
  await editor.press('End')
  await win.keyboard.type(' @candle')
  const current = win.locator(`[data-mention-item="current:nomi-local://asset/${projectId}/assets/imported/candle.webp"]`)
  await expect(current).toBeVisible({ timeout })
  const label = uiTextWith('zh-CN', 'generationList.shot', { index: '02' }) + ' · candle'
  const secondImage = uiTextWith('zh-CN', 'assetLibrary.referenceImageIndexed', { index: 2 })
  await expect(current).toHaveAttribute('aria-label', label)
  await expect(current).toHaveAttribute('title', label)
  await expect(current.getByText(label, { exact: true })).toBeVisible()
  await expect(current.getByText(secondImage, { exact: true })).toBeVisible()
  await current.click()
  await expect(editor.locator('[data-asset-mention]')).toHaveCount(1)
  await expect.poll(() => win.evaluate(id => window.__nomiCanvasStore.getState().edges.filter(e => e.target === id).length, id)).toBe(2)
  await walk.snap('mention')
  const generate = composer.locator('button[data-bar-segment="generate"]')
  await bringButtonIntoReach(win, generate, '生成')
  await generate.click()
  const confirm = win.locator('[data-spend-confirm-action="confirm"]')
  if (await confirm.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 1 }) }).then(() => true, () => false)) await confirm.click()
  await expect.poll(() => walk.fixture.videos.length, { timeout }).toBe(1)
  const body = walk.fixture.videos[0].body
  const byUrl = new Map(walk.fixture.uploads.map(upload => [upload.uploadUrl, upload.uploadFileNames?.[0]]))
  expect(body.image_urls.map(url => byUrl.get(url))).toEqual(['coffee.webp', 'candle.webp'])
  expect(body.prompt).toContain('@image2')
  expect(body.image_with_roles).toBeUndefined()
  walk.report.verified = ['frame conversion', 'mention on existing reference', 'ordered image_urls and @image2 in loopback body']
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
