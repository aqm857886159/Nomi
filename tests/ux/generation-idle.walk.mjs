import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, closeNomiApp } from './_launchApp.mjs'
import { createCanvasPerformanceFixture } from './fixtures/canvas-performance-fixture.mjs'
import { prepareGenerationIdle, ensureGenerationIdle, assertGenerationIdleWindow } from '../perf/canvas-scale/generationIdleScenario.mjs'
import { canvasFitViewButton, canvasSetZoomPercent, canvasTidy } from './_shell.mjs'
import { waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { expect, proveProbe, expectAbsent } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { prepareWaitingFx, sampleWaitingFx, cleanupWaitingFx } from './canvas-perf/waitingFxScenario.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const repoRoot = process.cwd()
const out = walkEvidenceDir({ configured: process.env.GENERATION_IDLE_OUT })
const locale = process.argv.includes('--en') ? 'en' : 'zh-CN'
const tempRoot = fs.mkdtempSync(path.join(out, `${locale}-profile-`))
const projectsDir = path.join(tempRoot, 'projects')
const fixture = createCanvasPerformanceFixture({ projectsDir, scale: 'I60', withProjectIdentity: true })
const extras = await prepareGenerationIdle({ fixture, root: tempRoot, repoRoot })
const report = { locale, screenshots: [], checks: [], errors: [] }
let app
let page
async function open() {
  report.conditions = assertGenerationIdleWindow()
  const launched = await launchNomiApp({ name: 'generation-idle', tempRoot, projectsDir, ...extras.launch,
    settleMs: 0, viewportSize: { width: 1600, height: 1000 },
    args: ['--no-proxy-server', '--disable-features=CalculateNativeWinOcclusion'],
    initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', '__nomiE2E': '1' } })
  app = launched.app
  page = launched.win
  page.on('pageerror', error => report.errors.push(String(error)))
  await page.locator('[data-project-card]', { hasText: fixture.record.name }).first().click()
  await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: stationTimeout({ operations: 4 }) })
  await page.waitForFunction(() => Boolean(window.__nomiCanvasStore))
  return launched
}
async function shot(name) {
  const file = path.join(out, 'waiting-now', `${locale}-${name}.png`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  // Paint the committed store/zoom state before capturing its pixels.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.screenshot({ path: file })
  report.screenshots.push(file)
}
try {
  await open()
  const ids = await ensureGenerationIdle(page, { app, extras, fixture, state: {} })
  await canvasSetZoomPercent(page, 60)
  await expect(page.locator('[data-process-static-grid]')).toHaveCount(12)
  const waitingProof = await proveProbe(page.locator('[data-generation-waiting]'), '12 live waiting cards are observable')
  await expectAbsent(page.locator('[data-process-fx]'), { provenBy: waitingProof, message: 'Waiting cards have no shader surface' })
  await canvasSetZoomPercent(page, 100)
  await expect(page.locator(`.react-flow__node[data-id="${ids[0]}"] [data-generation-waiting]`)).toHaveAttribute('data-process-zoom', '1')
  await shot('no-percent')
  // 供应商报 75%（回环替身的查询回包带 progress，同真 APIMart 的 data.progress）：由产品自己的轮询读出、写进节点。
  // 不往节点里直接写进度——这个节点还在被轮询，下一圈会整份盖掉（12-17 夜跑 run 50084827270 就红在这：写进去的 75% 被盖成只剩「已等 43 秒」）。
  const firstTaskId = await page.evaluate(id => window.__nomiCanvasStore.getState().nodes.find(node => node.id === id)?.runs?.[0]?.taskId, ids[0])
  const firstJob = extras.provider.jobs.find(job => job.id === firstTaskId)
  if (!firstJob) throw new Error(`回环替身里找不到节点 ${ids[0]} 的任务 ${firstTaskId}`)
  firstJob.progress = 75
  // 视频走慢道，每 3 秒左右查一次（±30% 抖动）；等两圈以上。
  await expect(page.locator(`.react-flow__node[data-id="${ids[0]}"] [data-process-progress]`)).toBeVisible({ timeout: stationTimeout({ operations: 1 }) })
  const progressFill = page.locator(`.react-flow__node[data-id="${ids[0]}"] [data-process-progress] > div`)
  await expect(progressFill).toHaveAttribute('style', 'width: 75%;', { timeout: stationTimeout({ operations: 1 }) })
  // 供应商报的数是轮询自己一直带着的：再过两圈仍是 75%，没有被下一圈盖掉。
  const queriesAt75 = firstJob.queries
  await expect.poll(() => firstJob.queries, { timeout: stationTimeout({ operations: 1 }) }).toBeGreaterThanOrEqual(queriesAt75 + 2)
  await expect(progressFill).toHaveAttribute('style', 'width: 75%;')
  report.percentProbe = await progressFill.evaluate(element => ({ width: element.getBoundingClientRect().width, color: getComputedStyle(element).backgroundColor, style: element.getAttribute('style') }))
  await shot('percent')
  report.checks.push('12 real loopback tasks, static grey grid, visible progress with and without percent')
  const submissions = extras.provider.jobs.length
  const taskIds = await page.evaluate(ids => ids.map(id => window.__nomiCanvasStore.getState().nodes.find(node => node.id === id)?.runs?.[0]?.taskId), ids)
  await closeNomiApp(app)
  app = null
  // 开项自动续查遇到查询断连会安全退回可找回（零重交），进而覆盖「重新取回」入口。
  extras.provider.setQueryFault(true)
  await open()
  await expect.poll(() => page.evaluate(ids => ids.map(id => window.__nomiCanvasStore.getState().nodes.find(node => node.id === id)?.runs?.[0]?.taskId), ids)).toEqual(taskIds)
  expect(extras.provider.jobs.length).toBe(submissions)
  await expect.poll(() => page.evaluate(ids => ids.filter(id => window.__nomiCanvasStore.getState().nodes.find(node => node.id === id)?.status === 'recoverable').length, ids), { timeout: stationTimeout({ operations: 8 }) }).toBe(12)
  expect(extras.provider.jobs.length).toBe(submissions)
  // Resume through the existing retrieval entry, never the generate button.
  await canvasFitViewButton(page).click()
  await waitForCanvasViewportSettled(page)
  await canvasSetZoomPercent(page, 60)
  extras.provider.setQueryFault(false)
  for (const job of extras.provider.jobs) job.done = true
  for (const id of ids) {
    const node = page.locator(`.react-flow__node[data-id="${id}"]`)
    const retrieve = node.getByRole('button', { name: uiText(locale, 'generationCommon.production.runAction.retry-retrieval'), exact: true }).first()
    // 前面取回的方形结果把下方卡往下让，可能把这一张顶出当前 60% 视口而被 React Flow 卸载；先把它带回视口再点。
    if (!(await retrieve.isVisible().catch(() => false))) {
      await page.evaluate(nodeId => window.dispatchEvent(new CustomEvent('nomi-focus-generation-node', { detail: { nodeId } })), id)
      await waitForCanvasViewportSettled(page)
    }
    report.retrieval ??= []
    report.retrieval.push({ id, before: await page.evaluate(id => window.__nomiCanvasStore.getState().nodes.find(node => node.id === id)?.status, id), buttons: await retrieve.count() })
    await expect(retrieve).toBeVisible()
    await retrieve.click()
    // A real click must be acknowledged before proceeding; never silently skip an unmounted control.
    await expect.poll(async () => {
      const status = await page.evaluate(id => window.__nomiCanvasStore.getState().nodes.find(node => node.id === id)?.status, id)
      return ['queued', 'running', 'success'].includes(status) || await retrieve.isDisabled().catch(() => false)
    }).toBe(true)
  }
  await expect.poll(() => page.evaluate(ids => ids.filter(id => window.__nomiCanvasStore.getState().nodes.find(node => node.id === id)?.status === 'success').length, ids), { timeout: stationTimeout({ operations: 8 }) }).toBe(12)
  expect(extras.provider.jobs.length).toBe(submissions)
  await expectAbsent(page.locator('[data-generation-waiting]'), { provenBy: waitingProof, message: 'Original waiting surfaces leave after retrieved results land' })
  // The certification video is square; use the existing Tidy action after its real dimensions land.
  await canvasTidy(page)
  await waitForCanvasViewportSettled(page)
  await canvasFitViewButton(page).click()
  await waitForCanvasViewportSettled(page)
  await shot('restarted-results')
  await expect.poll(() => {
    const record = JSON.parse(fs.readFileSync(path.join(fixture.projectRoot, '.nomi/project.json'), 'utf8'))
    return ids.filter(id => {
      const node = record.payload.generationCanvas.nodes.find(node => node.id === id)
      return node?.status === 'success' && node.kind === 'video' && node.result?.type === 'video' && Boolean(node.result.url)
    }).length
  }, { timeout: stationTimeout({ operations: 4 }) }).toBe(12)
  report.checks.push('all 12 successful results persisted in the real isolated project file')
  report.checks.push('restart retained all original taskIds, retrieved original tasks, zero resubmissions, all results landed')
  report.submissions = { beforeRestart: submissions, afterResults: extras.provider.jobs.length }
  report.queries = extras.provider.jobs.map(job => ({ id: job.id, queries: job.queries }))
  // Exercise the changed legacy waiting-performance steps in both locale tracks.
  await prepareWaitingFx(page)
  report.legacyWaitingSample = await sampleWaitingFx(page)
  await shot('legacy-waiting')
  await cleanupWaitingFx(page)
  report.checks.push('legacy waiting performance: eight static cards, 30s sample, terminal handover and unmount')
  expect(report.errors).toEqual([])
} catch (error) {
  report.failure = String(error?.stack || error)
  report.mockJobs = extras.provider.jobs.map(({ id, done, queries }) => ({ id, done, queries }))
  if (page && !page.isClosed()) {
    report.failureNodes = await page.evaluate(() => window.__nomiCanvasStore.getState().nodes.filter(node => node.title?.startsWith('Waiting')).map(({ id, title, kind, status, error, progress, runs, result }) => ({ id, title, kind, status, error, progress, runs, result }))).catch(() => null)
    await shot('failure').catch(() => {})
  }
  throw error
} finally {
  if (app) await closeNomiApp(app)
  await extras.close()
  fs.writeFileSync(path.join(out, `${locale}-report.json`), JSON.stringify(report, null, 2))
}
