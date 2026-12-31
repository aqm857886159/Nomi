import { confirmLockExitSpend } from './_generationLockExitHosting.mjs'
import { stationTimeout } from './_station-budget.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { readProject } from './agent-runtime-walk-support.mjs'
import { switchWorkspace, switchGenerationView, collapseAgentPanel } from './_shell.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { expectAbsent, proveProbe, waitForVisualQuiescence } from './_assert.mjs'
import { prepareLockExitStoryboard } from './_generationLockExitSteps.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { expectFirstFailure } from './_generationFailureSurface.mjs'

function listScreenshot({ page, locale, screenshotDir }, report) {
  return async name => {
    await waitForVisualQuiescence(page)
    fs.mkdirSync(screenshotDir, { recursive: true })
    const file = path.join(screenshotDir, `${locale}-${name}.png`)
    await page.screenshot({ path: file }); report.screenshots.push(file)
  }
}

export const generationFailedToast = page => page.locator('[data-notification-reason="generation-failed"]')

async function openLockExitList(input) {
  const { page, projectId } = input
  const design = await prepareLockExitStoryboard(input)
  await openStoryboardEditor(page, design.id)
  await page.locator('[data-place-storyboard]').click()
  await expect.poll(async () => (await readProject(page, projectId)).payload.generationCanvas.nodes.filter(n => n.meta?.storyboardDesignId === design.id).length).toBe(5)
  await switchWorkspace(page, 'generation'); await switchGenerationView(page, 'list'); await collapseAgentPanel(page)
  await expect(page.locator('[data-list-card]')).toHaveCount(3)
}

// Run separately so the positive control cannot change either journey's request counts or timing.
export async function offscreenBatchFailure(input) {
  const { page, projectId, proxy } = input
  await openLockExitList(input)
  const shots = (await readProject(page, projectId)).payload.generationCanvas.nodes.filter(node => node.meta?.shotId)
  // Selection placement looks for canvas nodes. In list view the failed batch needs a toast.
  proxy.rateLimitNextImages(shots.length)
  assert.equal(await page.evaluate(ids => window.__nomiRunGroupGenerate(ids), shots.map(node => node.id)), 'started')
  const report = { checks: {}, screenshots: [] }
  await confirmLockExitSpend(page, report)
  report.proof = await proveProbe(generationFailedToast(page), '画布节点不在视野内时，批量生成失败会弹出通知')
  assert.ok(proxy.records.some(record => record.rejected))
  // Reuse the first 429s here. ThreePages regenerates completed shots and cannot show these alerts.
  const { locale } = input
  const t = key => uiText(locale, key)
  const shot = listScreenshot(input, report)
  const nodes = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const reason = t('generationCommon.observability.error.quota.reason')
  const failed = shots[0]
  assert.ok(!failed.result)
  const tile = page.locator(`[data-list-card="${failed.id}"]`)
  await expect(tile).toContainText(reason)
  await tile.click()
  const detail = page.locator(`[data-list-detail][data-node-id="${failed.id}"]`)
  const alert = await expectFirstFailure(detail.locator('[data-list-detail-preview]'), locale, reason)
  const current = await page.evaluate(id => {
    const { status, result } = window.__nomiCanvasStore.getState().nodes.find(n => n.id === id)
    return { status, hasResult: Boolean(result) }
  }, failed.id)
  assert.equal(current.status, 'error')
  assert.equal(current.hasResult, false)
  // The alert reads live state. Establish the same first failures on disk before comparing persisted runs.
  assert.equal(shots.length, 3)
  await expect.poll(async () => {
    const saved = await nodes()
    return shots.map(({ id }) => saved.find(node => node.id === id)?.runs?.map(run => run.status))
  }, { message: 'Each shot has exactly one persisted failure before opening the model menu' }).toEqual(shots.map(() => ['error']))
  assert.equal(proxy.records.length, shots.length)
  assert.ok(proxy.records.every(r => r.rejected && !r.forwarded))
  const postsBeforePicker = proxy.records.length
  const runsBeforePicker = JSON.stringify((await nodes()).find(n => n.id === failed.id).runs)
  const modelChip = page.locator('[data-list-detail]').getByRole('button', { name: t('generationCommon.parameters.model'), exact: true }).first()
  await modelChip.evaluate(element => element.addEventListener('click', () => { element.dataset.lockExitModelClicked = 'true' }, { once: true }))
  await alert.getByRole('button', { name: t('generationCommon.observability.action.switchModel.alt'), exact: true }).click()
  await expect(modelChip).toHaveAttribute('data-lock-exit-model-clicked', 'true')
  await expect(modelChip).toHaveAttribute('aria-expanded', 'true')
  const modelMenu = page.locator('[data-nomi-select-dropdown]:visible')
  const modelMenuProof = await proveProbe(modelMenu, 'The model menu opened from the active list detail')
  await shot('429-list-model-open')
  await page.keyboard.press('Escape')
  await expectAbsent(modelMenu, { provenBy: modelMenuProof, message: 'Escape closes the active model menu' })
  await expect(page.locator('[data-list-detail]')).toHaveAttribute('data-node-id', failed.id)
  assert.equal(JSON.stringify((await nodes()).find(n => n.id === failed.id).runs), runsBeforePicker)
  assert.equal(proxy.records.length, postsBeforePicker)
  report.checks.listModelChip = true

  await detail.locator('[data-list-detail-view-canvas]').click()
  await expectFirstFailure(page.locator(`[data-node-id="${failed.id}"][data-kind]`), locale, reason)
  report.checks.firstFailureColors = true
  return report
}

/** The list header's own entry, plus readable small-card/queue receipts. No blocked retry-policy assertion. */
export async function listEntryLockExitJourney(input) {
  const { page, projectId, proxy, locale } = input
  const t = key => uiText(locale, key)
  const report = { locale, checks: {}, screenshots: [], heartbeat: [] }
  const timer = setInterval(() => { const began = Date.now(); void page.evaluate(() => document.readyState).then(() => report.heartbeat.push(Date.now() - began)).catch(() => {}) }, 1000)
  const nodes = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const dialog = page.locator('[data-spend-confirm-dialog]')
  const shot = listScreenshot(input, report)
  try {
    await openLockExitList(input)
    await page.locator('[data-section-generate]').first().click()
    await expect(dialog).toBeVisible()
    assert.equal(await dialog.locator('input[type="checkbox"]:checked').count(), 3)
    await shot('list-entry-confirm')
    proxy.rateLimitNextImages(1, { after: 2 })
    await confirmLockExitSpend(page, report, { shot })
    await expect.poll(() => proxy.records.length).toBe(3)
    await expect.poll(async () => (await nodes()).filter(n => n.status === 'error').length).toBe(1)
    const failedNode = (await nodes()).find(n => n.status === 'error')
    await expect(page.locator(`[data-list-card="${failedNode.id}"] [data-list-media-failed]`)).toBeVisible()
    await expect(page.locator(`[data-list-card="${failedNode.id}"]`)).toContainText(t('generationCommon.observability.error.quota.reason'))
    await shot('list-small-classified-429')
    await expect.poll(async () => (await nodes()).filter(n => n.status === 'success').length, { timeout: stationTimeout({ operations: 3 }) }).toBe(2)
    assert.equal(new Set(proxy.records.map(r => r.prompt)).size, 3)
    report.checks.listHeaderOncePerNode = true
    report.checks.classifiedSmallCard = true

    const header = page.locator('[data-section-header]').first()
    const failedToast = generationFailedToast(page)
    const started = Date.now()
    await expect(header).toContainText(locale === 'en' ? 'Done 2 · 1 failed' : '已完成 2 · 失败 1', { timeout: 1000 })
    await expect(failedToast).toHaveCount(0, { timeout: 250 })
    await header.locator('[data-section-generate]').click({ timeout: 2000 })
    await expect(dialog).toBeVisible({ timeout: 2000 })
    report.checks.secondClickMs = Date.now() - started
    assert.ok(report.checks.secondClickMs < 3000)
    await expectAbsent(failedToast, { provenBy: input.failureProof, message: '列表已显示失败数，再次打开确认卡不应重复通知' })
    await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(1)
    await page.evaluate(() => window.__nomiSetBatchConcurrency(1))
    for (const checkbox of await dialog.locator('input[type="checkbox"]').all()) if (!(await checkbox.isDisabled())) await checkbox.check()
    await shot('list-queue-confirm')
    await confirmLockExitSpend(page, report, { shot })
    const queued = page.locator('[data-list-card]:has([data-list-status="queued"])').first()
    await expect(queued).toBeVisible()
    const queuedId = await queued.getAttribute('data-list-card')
    await expect(queued).toContainText(t('generationCommon.observability.progress.queued'))
    await expect(queued).not.toContainText(t('generationList.notGenerated'))
    await expect(page.locator('[data-section-generate]').first()).toBeDisabled()
    await shot('list-small-queued-readable')
    await queued.click()
    await expect(page.locator(`[data-list-detail-row="${queuedId}"]`)).toContainText(t('generationCommon.observability.progress.queued'))
    await shot('list-rail-queued-readable')
    await expect.poll(async () => (await nodes()).filter(n => n.meta?.shotId && n.status === 'success').length, { timeout: stationTimeout({ operations: 5 }) }).toBe(3)
    assert.equal(proxy.records.length, 6)
    report.checks.actualQueue = true
    report.imagesForwarded = proxy.records.filter(r => r.forwarded).length
    report.maxUnresponsiveMs = Math.max(0, ...report.heartbeat)
    return report
  } catch (error) { error.report = report; throw error }
  finally { clearInterval(timer) }
}
