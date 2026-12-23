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
  proxy.setLimit(0)
  assert.equal(await page.evaluate(ids => window.__nomiRunGroupGenerate(ids), shots.map(node => node.id)), 'started')
  const report = {}
  await confirmLockExitSpend(page, report)
  report.proof = await proveProbe(generationFailedToast(page), '画布节点不在视野内时，批量生成失败会弹出通知')
  assert.ok(proxy.records.some(record => record.rejected))
  return report
}

/** The list header's own entry, plus readable small-card/queue receipts. No blocked retry-policy assertion. */
export async function listEntryLockExitJourney(input) {
  const { page, projectId, proxy, locale, screenshotDir } = input
  const t = key => uiText(locale, key)
  const report = { locale, checks: {}, screenshots: [], heartbeat: [] }
  const timer = setInterval(() => { const began = Date.now(); void page.evaluate(() => document.readyState).then(() => report.heartbeat.push(Date.now() - began)).catch(() => {}) }, 1000)
  const nodes = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const dialog = page.locator('[data-spend-confirm-dialog]')
  const shot = async name => {
    await waitForVisualQuiescence(page)
    fs.mkdirSync(screenshotDir, { recursive: true })
    const file = path.join(screenshotDir, `${locale}-${name}.png`)
    await page.screenshot({ path: file }); report.screenshots.push(file)
  }
  try {
    await openLockExitList(input)
    await page.locator('[data-section-generate]').first().click()
    await expect(dialog).toBeVisible()
    assert.equal(await dialog.locator('input[type="checkbox"]:checked').count(), 3)
    await shot('list-entry-confirm')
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
