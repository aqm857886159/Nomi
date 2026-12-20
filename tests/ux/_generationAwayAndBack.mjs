import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { prepareLockExitStoryboard } from './_generationLockExitSteps.mjs'
import { readProject } from './agent-runtime-walk-support.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { canvasFitView, collapseAgentPanel, switchWorkspace, switchGenerationView } from './_shell.mjs'
import { waitForVisualQuiescence } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'

/** 离开多久：越过这条路上最长的 5 分钟计时（单镜查结果的一轮时限），多 1 秒。 */
export const AWAY_MS = 301_000
/**
 * 回来以后给多久真实时间让界面落定：一个站点操作的预算（15 秒）。远小于路上任何一个计时（最短的是图片查结果的 120 秒总时限），
 * 所以回来看到的状态只可能是「离开的那 5 分钟」造成的；钩子换成空操作，这里必然等不到。
 */
const BACK_SETTLE_MS = stationTimeout({ operations: 1 })

/**
 * 用户原话「然后我就去忙去了，回来一看还是卡的」（计划 2026-11-02 生成锁出口 3b）：
 * 点了生成、供应商还没出结果，人走开 5 分钟（窗口被切走），回来接着用。
 * 判据：回来时节点不是假的「生成中」而是诚实的「可找回」；免费取回拿到结果、不多发一次付费请求；
 * 再点生成照常下单出图，没有任何一步被离开期间过期的东西卡住。
 */
export async function awayAndBackJourney(input) {
  const { page, projectId, fixture, proxy, locale, screenshotDir, away } = input
  assert.equal(typeof away, 'function', 'away-and-back needs the walk clock (runLockExitRehearsal walkClock option)')
  const text = key => uiText(locale, key)
  const report = { checks: {}, screenshots: [], simulated: ['away: window hidden, main + renderer clocks fast-forwarded'] }
  const nodes = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const shot = async name => {
    await waitForVisualQuiescence(page)
    fs.mkdirSync(screenshotDir, { recursive: true })
    const file = path.join(screenshotDir, `${locale}-away-${name}.png`)
    await page.screenshot({ path: file }); report.screenshots.push(file)
  }
  try {
    const design = await prepareLockExitStoryboard(input)
    await openStoryboardEditor(page, design.id); await page.locator('[data-place-storyboard]').click()
    await expect.poll(async () => (await nodes()).length).toBe(5)
    const asset = (await nodes()).find(node => node.meta?.anchorId)
    const current = async () => (await nodes()).find(node => node.id === asset.id)
    const canvas = async () => {
      await switchWorkspace(page, 'generation'); await switchGenerationView(page, 'canvas'); await collapseAgentPanel(page)
      await page.waitForFunction(() => Boolean(window.__nomiCanvasStore))
      await page.evaluate(id => window.__nomiCanvasStore.getState().selectNode(id), asset.id); await canvasFitView(page)
      await page.evaluate(id => window.dispatchEvent(new CustomEvent('nomi-focus-generation-node', { detail: { nodeId: id } })), asset.id)
      return page.locator(`[data-node-id="${asset.id}"]`).first()
    }
    const arrow = host => host.locator('[data-bar-segment="generate"]').first()
    const retrieve = host => host.getByRole('button', { name: text('generationCommon.production.runAction.retry-retrieval'), exact: true }).first()

    // 供应商收下任务但一直不出结果：Run 在观察中，人走开。
    fixture.holdTasks(true); proxy.setLimit(5)
    let host = await canvas(); await arrow(host).click()
    await expect.poll(async () => (await current())?.runs?.[0]?.taskId).toBeTruthy()
    const originalTask = (await current()).runs[0].taskId
    report.leaving = { status: (await current()).status, posts: proxy.records.length }
    assert.equal(report.leaving.status, 'running', 'leaving while the provider is still working')
    await shot('leaving')

    report.away = await away(AWAY_MS)

    // 回来：只给远小于任何计时的真实时间。节点必须已经落到「可找回」，不是一直转圈的「生成中」。
    await expect.poll(async () => (await current())?.status, { timeout: BACK_SETTLE_MS }).toBe('recoverable')
    host = await canvas()
    await expect(retrieve(host)).toBeVisible({ timeout: BACK_SETTLE_MS })
    assert.equal(proxy.records.length, 1, 'leaving must not send another paid request')
    await shot('back')

    // 供应商这时出了结果：免费取回，不多发付费请求。
    fixture.holdTasks(false)
    await retrieve(host).click()
    await expect.poll(async () => (await current())?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
    assert.equal((await current()).result.taskId, originalTask)
    assert.equal(proxy.records.length, 1, 'retrieval is free')
    await shot('retrieved')

    // 接着用：再生成一次照常下单出图。
    host = await canvas(); await arrow(host).click()
    await expect.poll(() => proxy.records.length).toBe(2)
    await expect.poll(async () => { const node = await current(); return node?.status === 'success' && node.result?.taskId !== originalTask },
      { timeout: stationTimeout({ operations: 5 }) }).toBe(true)
    await shot('regenerated')

    report.checks = { honestOnReturn: true, freeRetrieval: true, keepsWorking: true }
    report.finalNode = await current(); report.posts = proxy.records.length
    return report
  } catch (error) { error.report = report; throw error } finally { fixture.holdTasks(false) }
}
