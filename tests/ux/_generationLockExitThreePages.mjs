import { generationFailedToast } from './_generationLockExitListChecks.mjs'
import { confirmLockExitSpend } from './_generationLockExitHosting.mjs'
import { expectCssColor, expectToken } from './_generationLockExitApprovedCard.mjs'
import { findCanvasBlankPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { GROUP_FRAME_SELECTOR, groupFrameGenerateAll } from './_groupFrame.mjs'
import { stationTimeout } from './_station-budget.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { readProject } from './agent-runtime-walk-support.mjs'
import { canvasFitView, collapseAgentPanel, switchGenerationView, switchWorkspace } from './_shell.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { prepareLockExitStoryboard } from './_generationLockExitSteps.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { waitForVisualQuiescence, expectAbsent, proveProbe } from './_assert.mjs'
import { closeRailDrawer } from './_shell.mjs'

/** Independent queue/refusal/recovery walk; it does not rerun the four-stage rehearsal. */
export async function threePageLockExitJourney(input) {
  let { page } = input
  const { projectId, proxy, locale, screenshotDir, restart } = input
  const t = key => uiText(locale, key)
  const dialog = '[data-spend-confirm-dialog]'
  // 框头「生成全部」从主人 _groupFrame.mjs 拿；这份旅程点它时框没被选中，框头不会被组工具条压住。
  const generateGroup = () => groupFrameGenerateAll(page.locator(GROUP_FRAME_SELECTOR).first()).click()
  const report = { locale, checks: {}, screenshots: [] }
  const nodes = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const shot = async name => { await waitForVisualQuiescence(page); fs.mkdirSync(screenshotDir, { recursive: true }); const file = path.join(screenshotDir, `${locale}-${name}.png`); await page.screenshot({ path: file }); report.screenshots.push(file) }
  const storyboard = async (designId, node) => {
    await openStoryboardEditor(page, designId); await closeRailDrawer(page, 'docs'); await collapseAgentPanel(page)
    if (node?.meta?.shotId) {
      const row = await page.evaluate(({ nodeId }) => window.__nomiCanvasStore.getState().nodes.find(n => n.id === nodeId)?.meta?.shotId, { nodeId: node.id })
      const index = report.shotIndices[row]
      await page.locator(`[data-storyboard-row="${index}"]`).scrollIntoViewIfNeeded()
    }
  }
  const expandAnchors = async () => {
    const toggle = page.locator('[data-storyboard-anchors-toggle="true"]')
    await expect(toggle).toBeVisible()
    if (await toggle.getAttribute('aria-expanded') === 'true') return
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  }
  const canvas = async id => {
    await switchWorkspace(page, 'generation')
    await switchGenerationView(page, 'canvas'); await collapseAgentPanel(page)
    await page.waitForFunction(() => Boolean(window.__nomiCanvasStore))
    if (id) await page.evaluate(id => window.__nomiCanvasStore.getState().selectNode(id), id)
    await canvasFitView(page)
    if (id) {
      await page.evaluate(id => window.dispatchEvent(new CustomEvent('nomi-focus-generation-node', { detail: { nodeId: id } })), id)
      await expect(page.locator(`[data-node-id="${id}"]`).first()).toBeVisible()
      await waitForCanvasViewportSettled(page, { holdMs: 400 })
    }
  }
  const list = async (id, detail = true) => {
    await switchGenerationView(page, 'list')
    if (await page.locator('[data-list-detail-back]').isVisible()) await page.locator('[data-list-detail-back]').click()
    if (detail) await page.locator(`[data-list-card="${id}"]`).click()
  }
  const confirm = async () => { await page.locator(dialog).waitFor(); await confirmLockExitSpend(page, report, { shot }) }
  const submit = async (expectCard = false) => { const before = proxy.records.length; await page.locator('[data-composer-host="canvas"] [data-bar-segment="generate"]').first().click(); if (!expectCard) await confirmLockExitSpend(page, report, { shot, until: () => proxy.records.length > before }) }
  const loseReply = async id => {
    // 在已有 429 的卡上再试，旧状态也是 error。等这次的回执落盘才可比较下一笔确认前后的历史。
    const snapshot = async () => (await nodes()).find(node => node.id === id)
    const previous = new Set(((await snapshot()).runs ?? []).map(run => run.id))
    const before = proxy.records.length
    proxy.dropNextReply()
    await submit()
    await expect.poll(async () => {
      const node = await snapshot()
      const added = (node.runs ?? []).filter(run => !previous.has(run.id))
      return [node.status, ...added.map(run => run.status)]
    }, { timeout: stationTimeout({ operations: 5 }) }).toEqual(['error', 'error'])
    assert.deepEqual(proxy.records.slice(before).map(request => request.dropped), [true])
  }
  try {
    const design = await prepareLockExitStoryboard(input)
    report.shotIndices = Object.fromEntries(design.plan.shots.map(s => [s.shotId, s.index]))
    await openStoryboardEditor(page, design.id)
    await page.locator('[data-place-storyboard]').click()
    await expect.poll(async () => (await nodes()).filter(n => n.meta?.storyboardDesignId === design.id).length).toBe(5)
    const bound = (await nodes()).filter(n => n.meta?.storyboardDesignId === design.id)
    await canvas()
    await page.evaluate(() => window.__nomiSetBatchConcurrency(1))
    await generateGroup(); await shot('queue-confirm'); await confirm()
    const last = bound.at(-1)
    await canvas(last.id); await shot('queue-canvas')
    await list(last.id, false); await shot('queue-list-small')
    await page.locator(`[data-list-card="${last.id}"]`).click(); await shot('queue-list-rail')
    const railText = await page.locator(`[data-list-detail-row="${last.id}"]`).innerText()
    assert.ok(railText.includes(t('generationCommon.observability.progress.queued')), 'E4: the narrow rail reads the actual queue')
    await openStoryboardEditor(page, design.id); await shot('queue-storyboard')
    await expect.poll(async () => (await nodes()).filter(n => bound.some(b => b.id === n.id) && n.status === 'success').length, { timeout: stationTimeout({ operations: 5 }) }).toBe(5)
    report.checks.queue = true
    assert.equal(proxy.records.filter(r => r.forwarded).length, 5)

    await canvas(); await page.evaluate(() => window.__nomiSetBatchConcurrency(null)); proxy.setLimit(1)
    await generateGroup()
    const checks = page.locator(`${dialog} input[type="checkbox"]`)
    for (const checkbox of await checks.all()) if (!(await checkbox.isDisabled())) await checkbox.check()
    await confirm()
    await expect.poll(async () => (await nodes()).filter(n => n.status === 'error').length, { timeout: stationTimeout({ operations: 5 }) }).toBe(4)
    // Refusals can arrive before the one accepted shot. Observe settlement with the original frame in view.
    const frameCounts = page.locator(GROUP_FRAME_SELECTOR).first().locator('[data-batch-counts]')
    await expect(frameCounts).toBeInViewport()
    await expect(frameCounts).toHaveText(locale === 'en' ? 'Done 1 · 4 failed' : '已完成 1 · 失败 4', { timeout: stationTimeout({ operations: 5 }) })
    await expectAbsent(generationFailedToast(page), { provenBy: input.failureProof, message: '组框已显示失败数，不应重复通知' })
    proxy.setLimit(2)
    const failed = (await nodes()).find(n => n.status === 'error' && n.meta?.shotId)
    assert.ok(failed)
    await canvas(failed.id)
    // board:UnknownResultCard/other-failures.red — retain the actual danger token on all three surfaces.
    await expectCssColor(page.locator(`[data-node-id="${failed.id}"] [role="alert"]`).first(), 'background-color', 'color-mix(in oklch,var(--workbench-danger) 5%,var(--nomi-paper))')
    await shot('429-canvas')
    await list(failed.id, false); await shot('429-list-small')
    await page.locator(`[data-list-card="${failed.id}"]`).click()
    await expectCssColor(page.locator('[data-list-detail-preview] [role="alert"]').first(), 'background-color', 'color-mix(in oklch,var(--workbench-danger) 5%,var(--nomi-paper))')
    await shot('429-list-detail')
    assert.ok(!(await page.locator('[data-list-detail]').innerText()).includes('Error invoking remote method'))
    await expect(page.locator('[data-list-detail]')).toHaveAttribute('data-node-id', failed.id)
    const postsBeforePicker = proxy.records.length
    const runsBeforePicker = JSON.stringify((await nodes()).find(n => n.id === failed.id).runs)
    const modelChip = page.locator('[data-list-detail]').getByRole('button', { name: t('generationCommon.parameters.model'), exact: true }).first()
    await modelChip.evaluate(element => element.addEventListener('click', () => { element.dataset.lockExitModelClicked = 'true' }, { once: true }))
    await page.locator('[data-list-detail-preview]').getByRole('button', { name: t('generationCommon.observability.action.switchModel.alt'), exact: true }).click()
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
    await storyboard(design.id, failed)
    const failedRowIndex = design.plan.shots.find(value => value.shotId === failed.meta.shotId).index
    await expectToken(page.locator(`[data-storyboard-row="${failedRowIndex}"] [data-storyboard-visual-box]`).first(), 'background-color', 'workbench-danger-soft')
    await shot('429-storyboard')
    const failedAsset = (await nodes()).find(n => n.status === 'error' && n.meta?.anchorId)
    assert.ok(failedAsset, 'E2 includes an asset refusal as well as a shot refusal')
    await expandAnchors()
    await expect(page.locator(`[data-storyboard-anchor-row="${failedAsset.meta.anchorId}"]`)).toContainText(t('generationCommon.observability.error.quota.reason'))
    await shot('429-storyboard-asset')
    await expect.poll(async () => (await nodes()).filter(n => n.status === 'running').length).toBe(0)
    report.checks.quota = true

    await canvas(failed.id)
    await loseReply(failed.id)
    await expect(page.locator(`[data-node-id="${failed.id}"]`).getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.alt'), exact: true })).toBeVisible()
    const count = proxy.records.length
    const runsBeforePermission = JSON.stringify((await nodes()).find(n => n.id === failed.id).runs)
    await submit(true)
    await expect(page.locator('[data-spend-confirm-dialog]:visible')).toBeVisible()
    assert.equal(JSON.stringify((await nodes()).find(n => n.id === failed.id).runs), runsBeforePermission)
    await page.locator('[data-spend-confirm-dialog]:visible').getByRole('button', { name: t('common.cancel'), exact: true }).click()
    assert.equal(proxy.records.length, count)
    // board:UnknownResultCard/restart.card — these checks also run in the final three-page journey.
    const unknown = { name: t('generationCommon.observability.error.submissionUnknown.reason'), exact: true }
    await expectToken(page.locator(`[data-node-id="${failed.id}"]`).getByRole('status', unknown), 'background-color', 'nomi-paper')
    await shot('unknown-canvas-light')
    await list(failed.id)
    const listWarning = page.locator('[data-list-detail-preview]').getByRole('status', unknown)
    await expectToken(listWarning, 'background-color', 'nomi-paper')
    await shot('unknown-list-detail-light')
    await expect(listWarning).toBeVisible()
    await storyboard(design.id, failed)
    // board:UnknownResultCard/restart.storyboard-cell — use the shot cell as well as the asset-cell audit.
    await expectToken(page.locator(`[data-storyboard-row="${failedRowIndex}"] [data-storyboard-visual-box]`).first(), 'background-color', 'nomi-paper')
    report.checks.approvedPalette = true
    await shot('unknown-storyboard-shot')
    await expect(page.locator(`[data-storyboard-row="${failedRowIndex}"]`).getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.alt'), exact: true })).toBeVisible()
    report.checks.refusedClickAndSameExit = true

    const asset = bound.find(n => n.meta?.anchorId)
    await canvas(asset.id); await loseReply(asset.id)
    await openStoryboardEditor(page, design.id)
    await expandAnchors()
    const assetRow = page.locator(`[data-storyboard-anchor-row="${asset.meta.anchorId}"]`)
    await expect(assetRow.getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.alt'), exact: true })).toBeVisible()
    await shot('unknown-storyboard-anchor')
    await assetRow.getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.alt'), exact: true }).click()
    await shot('unknown-storyboard-anchor-confirm')
    const cancelledAt = proxy.records.length
    await page.locator('[data-spend-confirm-dialog]:visible').getByRole('button', { name: t('common.cancel'), exact: true }).click()
    assert.equal(proxy.records.length, cancelledAt)
    await canvas(asset.id)
    const assetRuns = (await nodes()).find(n => n.id === asset.id).runs.length
    await submit(true); await expect(page.locator('[data-spend-confirm-dialog]:visible')).toBeVisible(); assert.equal((await nodes()).find(n => n.id === asset.id).runs.length, assetRuns)
    await page.locator('[data-spend-confirm-dialog]:visible').getByRole('button', { name: t('common.cancel'), exact: true }).click()
    assert.equal(proxy.records.length, cancelledAt, 'C3: cancelling did not release the original occupancy')
    report.checks.anchorHasExit = true

    page = await restart()
    await canvas(failed.id); await shot('restart-unknown-canvas')
    await list(failed.id); await shot('restart-unknown-list')
    await openStoryboardEditor(page, design.id); await shot('restart-unknown-storyboard')
    report.checks.restart = true
    await canvas(failed.id); await list(failed.id)
    await page.locator('[data-list-detail-preview]').getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.alt'), exact: true }).click()
    await shot('list-release-confirm')
    await confirmLockExitSpend(page, report, { shot })
    await expect.poll(async () => (await nodes()).find(n => n.id === failed.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
    assert.equal(proxy.records.length, count + 2)
    report.checks.releaseTargetsOriginalRun = true
    await shot('list-released-result')
    await expect(page.locator(dialog)).not.toBeVisible()
    report.checks.singleReleaseWithoutExtraDialog = true
    await openStoryboardEditor(page, design.id)
    await expandAnchors()
    await page.locator(`[data-storyboard-anchor-row="${asset.meta.anchorId}"]`).getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.alt'), exact: true }).click()
    await confirmLockExitSpend(page, report, { shot })
    await expect.poll(async () => (await nodes()).find(n => n.id === asset.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
    report.checks.anchorRelease = true
    await shot('storyboard-anchor-released-result')
    const canvasNode = bound.find(n => n.meta?.shotId && n.id !== failed.id)
    await canvas(canvasNode.id); await loseReply(canvasNode.id)
    await page.locator(`[data-node-id="${canvasNode.id}"]`).getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.alt'), exact: true }).click()
    await shot('canvas-release-confirm')
    await confirmLockExitSpend(page, report, { shot })
    await expect.poll(async () => (await nodes()).find(n => n.id === canvasNode.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
    report.checks.canvasRelease = true
    await shot('canvas-released-result')
    await loseReply(canvasNode.id)
    const occupied = await page.evaluate(({ projectId, nodeId }) => window.nomiDesktop.tasks.canvasOpenRuns({ projectId, nodeId }), { projectId, nodeId: canvasNode.id })
    assert.ok(occupied.length)
    const beforeTaskCenter = proxy.records.length
    const blank = await findCanvasBlankPoint(page)
    assert.ok(blank)
    await page.mouse.click(blank.x, blank.y)
    await expect.poll(() => page.evaluate(() => window.__nomiCanvasStore.getState().selectedNodeIds.length)).toBe(0)
    await page.locator('[data-task-center-trigger]').click()
    if (!(await page.locator('[data-production-task-card]').isVisible())) {
      await page.locator(`[data-task-id="production-run:${occupied[0].runId}"]`).click()
      await page.locator('[data-task-center-trigger]').click()
    }
    await expect(page.locator('[data-production-task-card]')).toBeVisible()
    await shot('task-center-unknown')
    const taskCardProbe = await proveProbe(page.locator('[data-production-task-card]'), 'The host-owned unknown Run still exposes its checked-release action')
    const unknownRows = page.locator(`[data-task-node-id="${canvasNode.id}"]`)
    await expect(unknownRows.first()).toBeVisible()
    await expectAbsent(unknownRows.locator('[data-task-action="retry_generation"]'), { provenBy: taskCardProbe })
    report.checks.taskCenterNoDeadRetry = true
    await page.locator('[data-production-task-card] [data-production-primary-action]').click()
    await expect(page.locator('[data-spend-confirm-action="confirm"]')).toBeVisible()
    await shot('task-center-release-confirm')
    await confirmLockExitSpend(page, report, { shot })
    await expect.poll(async () => (await nodes()).find(n => n.id === canvasNode.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
    assert.equal(proxy.records.length, beforeTaskCenter + 1)
    assert.ok(await page.evaluate(id => window.__nomiCanvasStore.getState().selectedNodeIds.includes(id), canvasNode.id))
    report.checks.taskCenterRelease = true
    await shot('task-center-released')
    return report
  } catch (error) { error.report = report; throw error }
}
