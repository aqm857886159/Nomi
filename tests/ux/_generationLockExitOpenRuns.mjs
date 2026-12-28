import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { prepareLockExitStoryboard } from './_generationLockExitSteps.mjs'
import { readProject } from './agent-runtime-walk-support.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { canvasFitView, collapseAgentPanel, closeRailDrawer, switchWorkspace, switchGenerationView } from './_shell.mjs'
import { waitForVisualQuiescence } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { confirmLockExitSpend } from './_generationLockExitHosting.mjs'
import { uiText } from './full-walk/invariants.mjs'

/** The reviewer's real slow-provider route, with the approved cancel/retrieve/send-again expectations. */
export async function lateResultOpenRunsJourney(input, resend = false) {
  const { page, projectId, fixture, proxy, locale, screenshotDir } = input
  const text = key => uiText(locale, key)
  const report = { checks: {}, screenshots: [], slowWaitStartedAt: Date.now(), pages: [], feedback: [] }
  const confirmClick = async (button, surface) => {
    await button.evaluate(element => element.addEventListener('pointerdown', () => {
      const began = performance.now()
      window.__lockExitFeedbackMs = null
      const observer = new MutationObserver(() => {
        if (![...document.querySelectorAll('[data-spend-confirm-dialog]')].some(bar => bar.getClientRects().length && getComputedStyle(bar).visibility !== 'hidden')) return
        observer.disconnect()
        requestAnimationFrame(() => { window.__lockExitFeedbackMs = performance.now() - began })
      })
      observer.observe(document.body, { subtree: true, childList: true, attributes: true })
      setTimeout(() => observer.disconnect(), 2000)
    }, { once: true }))
    await button.click()
    await page.waitForFunction(() => typeof window.__lockExitFeedbackMs === 'number')
    const ms = await page.evaluate(() => window.__lockExitFeedbackMs)
    report.feedback.push({ surface, ms })
    assert.ok(ms <= 100, `${surface}: arrow to visible feedback ${ms}ms exceeds 100ms`)
  }
  const nodes = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const shot = async name => {
    await waitForVisualQuiescence(page)
    fs.mkdirSync(screenshotDir, { recursive: true })
    const file = path.join(screenshotDir, `${locale}-${resend ? 'i5b' : 'i5'}-${name}.png`)
    await page.screenshot({ path: file });report.screenshots.push(file)
  }
  try {
    const design = await prepareLockExitStoryboard(input)
    await openStoryboardEditor(page, design.id);await page.locator('[data-place-storyboard]').click()
    await expect.poll(async () => (await nodes()).length).toBe(5)
    const asset = (await nodes()).find(node => node.meta?.anchorId)
    const current = async () => (await nodes()).find(node => node.id === asset.id)
    const waitForSavedTask = async (count) => {
      // 代理会先压住图片回包。拿到上游任务号后才读项目，沿用原总时限，核对同一笔任务。
      await expect.poll(async () => {
        const taskId = proxy.records[count - 1]?.providerTaskId
        if (!taskId) return 'waiting-for-provider-id'
        const saved = (await current())?.runs?.[0]?.taskId
        if (!saved) return 'waiting-for-persisted-id'
        return saved === taskId ? 'same-task' : 'different-task'
      }, { intervals: [100, 250] }).toBe('same-task')
      assert.equal(proxy.records.length, count)
      return proxy.records[count - 1].providerTaskId
    }
    const canvas = async () => {
      await switchWorkspace(page, 'generation');await switchGenerationView(page, 'canvas');await collapseAgentPanel(page)
      await page.waitForFunction(() => Boolean(window.__nomiCanvasStore))
      await page.evaluate(id => window.__nomiCanvasStore.getState().selectNode(id), asset.id);await canvasFitView(page)
      await page.evaluate(id => window.dispatchEvent(new CustomEvent('nomi-focus-generation-node', { detail: { nodeId: id } })), asset.id)
      return page.locator(`[data-node-id="${asset.id}"]`).first()
    }
    const arrow = host => host.locator('[data-bar-segment="generate"]').first()
    fixture.holdTasks(true);proxy.setLimit(5)
    let host = await canvas();await arrow(host).click()
    const originalTask = await waitForSavedTask(1)
    report.slowWaitStartedAt = Date.now()
    await expect.poll(async () => (await current())?.status, { timeout: stationTimeout({ turns: 1 }) }).toBe('recoverable')
    report.slowWaitMs = Date.now() - report.slowWaitStartedAt
    const runs = JSON.stringify((await current()).runs)
    assert.equal(proxy.records.length, 1)
    for (const surface of ['canvas', 'list', 'storyboard']) {
      if (surface === 'canvas') { host = await canvas();await confirmClick(arrow(host), surface) }
      else if (surface === 'list') {
        await switchWorkspace(page, 'generation');await switchGenerationView(page, 'list')
        if (await page.locator('[data-list-detail-back]').isVisible()) await page.locator('[data-list-detail-back]').click()
        await page.locator(`[data-list-anchor="${design.id}:${asset.meta.anchorId}"], [data-list-unreferenced-asset="${asset.id}"]`).first().click()
        host = page.locator('[data-list-detail-preview]');await confirmClick(page.locator('[data-composer-host="inline"] [data-bar-segment="generate"]').first(), surface)
      } else {
        await openStoryboardEditor(page, design.id);await closeRailDrawer(page, 'docs');await collapseAgentPanel(page)
        if (await page.locator('[data-storyboard-anchors]').getAttribute('data-storyboard-anchors-expanded') !== 'true') await page.locator('[data-storyboard-anchors-toggle]').click()
        host = page.locator(`[data-storyboard-anchor-row="${asset.meta.anchorId}"]`);await host.scrollIntoViewIfNeeded()
        await confirmClick(host.getByRole('button', { name: text('generationCommon.observability.action.releaseRegenerate.main'), exact: true }), surface)
      }
      await expect(page.locator('[data-spend-confirm-dialog]:visible').first()).toBeVisible()
      assert.equal(JSON.stringify((await current()).runs), runs, 'F12: confirmation does not replace the original Run')
      assert.equal(proxy.records.length, 1)
      await shot(`${surface}-confirm`)
      await page.locator('[data-spend-confirm-dialog]:visible').getByRole('button', { name: text('common.cancel'), exact: true }).click()
      await expect(host.getByRole('button', { name: text('generationCommon.production.runAction.retry-retrieval'), exact: true }).first()).toBeVisible()
      await shot(`${surface}-after-cancel`)
      report.pages.push(surface)
    }
    host = await canvas()
    if (resend) {
      // 只读现场（2026-12-17）：夜跑 49820308325 在这一步等不到可确认的卡，日志分不清「卡没出」还是「卡出了但确认 / 收起卡住」。
      // 点之前、超时后各记一次进 report；红了再打一行进日志。不改通过判据和等待时长；读现场最多等 5 秒，读不到就记原因。
      const readScene = async () => {
        const node = await current()
        const scene = await page.evaluate(async ({ projectId, nodeId }) => ({
          clicked: window.__lockExitResendClicked ?? null,
          cardSeenMs: window.__lockExitResendCardSeenMs ?? null,
          open: (await window.nomiDesktop.tasks.canvasOpenRuns({ projectId, nodeId })).map(entry => `${entry.runId}:${entry.reason}:${entry.hasTaskId}`).join(' | '),
          cards: document.querySelectorAll('[data-spend-confirm-dialog]').length,
          toasts: [...document.querySelectorAll('[data-toast-message]')].map(item => item.textContent).join(' | '),
        }), { projectId, nodeId: asset.id })
        return { posts: proxy.records.length, status: node?.status, runs: (node?.runs ?? []).map(run => `${run.id}:${run.status}:${run.taskId ?? ''}`).join(' | '), ...scene, msSinceSlowWait: Date.now() - report.slowWaitStartedAt }
      }
      const scene = () => Promise.race([readScene(), new Promise(resolve => setTimeout(() => resolve('读现场 5 秒没回'), 5000))]).catch(error => String(error))
      report.beforeResend = await scene()
      await page.evaluate(() => {
        const began = performance.now()
        // 点击实际落在哪一颗上（capture 阶段，先于产品自己的处理）。
        document.addEventListener('click', event => {
          const target = event.target instanceof Element ? event.target.closest('button, [role="button"], [data-bar-segment]') ?? event.target : null
          window.__lockExitResendClicked = target ? [target.tagName.toLowerCase(), ...['data-bar-segment', 'aria-label'].map(name => target.getAttribute(name) ? `${name}=${target.getAttribute(name)}` : '')].filter(Boolean).join(' ') : 'none'
        }, { capture: true, once: true })
        // 卡第一次出现在点击后多少毫秒（没出现就一直是 null）。
        const observer = new MutationObserver(() => {
          if (!document.querySelector('[data-spend-confirm-dialog]')) return
          window.__lockExitResendCardSeenMs = Math.round(performance.now() - began);observer.disconnect()
        })
        observer.observe(document.body, { subtree: true, childList: true })
      })
      await arrow(host).click()
      try { await confirmLockExitSpend(page, report, { shot, context: 'late-resend' }) }
      catch (error) {
        report.afterResend = await scene()
        console.error(`[late-resend] 重发那一步的现场 ${JSON.stringify({ before: report.beforeResend, after: report.afterResend })}`)
        throw error
      }
      await expect.poll(() => proxy.records.length).toBe(2)
      const newTask = await waitForSavedTask(2)
      assert.notEqual(newTask, originalTask)
      report.oldStillPendingWhenResent = true
      fixture.holdTasks(false)
      await expect.poll(async () => (await current())?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
      assert.equal((await current()).result.taskId, newTask)
      assert.equal(proxy.records.length, 2)
    } else {
      const queries = () => fixture.taskPolls(originalTask)
      report.queries = { beforeClick: queries() }
      await host.getByRole('button', { name: text('generationCommon.production.runAction.retry-retrieval'), exact: true }).first().click()
      // 后台也会轮询，放行前要同时看到画布进入取回中、夹具收到原任务的新查询。
      await expect.poll(async () => {
        report.queries.whileHeld = queries()
        return { status: await host.getAttribute('data-status'), queried: report.queries.whileHeld > report.queries.beforeClick }
      }, { message: '重新取回应在结果放行前查询原任务' }).toEqual({ status: 'running', queried: true })
      // 让下一次查询带回新的进度，证明手动取回确实读到了夹具的回包。
      fixture.setTaskProgress(originalTask, 75)
      await expect(host.locator('[data-generation-status]')).toContainText('75%', { timeout: stationTimeout({ operations: 1 }) })
      report.queries.beforeRelease = queries()
      fixture.holdTasks(false)
      await expect.poll(async () => (await current())?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
      report.queries.atSuccess = queries()
      assert.equal((await current()).result.taskId, originalTask)
      assert.equal(proxy.records.length, 1)
    }
    report.checks = { allThreePages: report.pages.length === 3, cancelPreservesRuns: true, noPreconfirmationPost: true, freeRetrieval: !resend, confirmedResend: resend }
    report.finalNode = await current();report.posts = proxy.records.length
    await shot(resend ? 'new-result' : 'free-result')
    return report
  } catch (error) { error.report = report;throw error } finally { fixture.holdTasks(false) }
}
