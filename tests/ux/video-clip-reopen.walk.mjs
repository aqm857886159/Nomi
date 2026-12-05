import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 真实 Electron：剪辑中关窗再开（V-clip1 阻断：重开后新卡永远 running，没有收敛路径）。
// 走生产构建（先 `pnpm run build`），隔离资料目录（两次启动用同一份），窗口在屏幕外，零花费：全程本机 ffmpeg。
//
// 断言：
//   ① 剪辑跑到一半（新卡「剪辑中 · N%」、ffmpeg 正在处理素材）→ 确认退出整个 App；
//   ② 退出后 ffmpeg 归零，磁盘快照保存了这张 running 卡和原视频→新卡的线；
//   ③ 重开同一个项目：那张卡**不再 running**——变成「被打断」的失败卡，只有「重试」没有「换个模型」，原视频→新卡的线还在；
//   ④ 点「重试」→ 同一张卡重新剪（running），再点「取消」→ 卡和线没有、原视频不动。
// 用法：node tests/ux/video-clip-reopen.walk.mjs [--locale en] [--scheme dark]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { launchNomiApp } from './_launchApp.mjs'
import { expect, expectAbsent, proveProbe, screenshotSettled, waitForVisualQuiescence } from './_assert.mjs'
import { findNodeHitPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { canvasResetView } from './_shell.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const argValue = (flag, fallback) => { const index = process.argv.indexOf(flag); return index > 0 ? process.argv[index + 1] : fallback }
const locale = argValue('--locale', 'zh-CN')
const scheme = argValue('--scheme', 'light')
const tag = `${locale === 'en' ? 'en' : 'zh'}${scheme === 'dark' ? '-dark' : ''}`
const evidence = path.join(repoRoot, 'docs/evidence/2026-10-10-video-clip-direct')
fs.mkdirSync(evidence, { recursive: true })
const failShotDir = path.join(repoRoot, '.tmp/walk-fail')
fs.mkdirSync(failShotDir, { recursive: true })

const temp = makeTempDir('nomi-video-clip-reopen-')
const userDataDir = path.join(temp, 'user-data')
const settingsDir = path.join(temp, 'settings')
const projectsDir = path.join(temp, 'projects')
const projectId = 'video-clip-reopen'
const projectRoot = path.join(projectsDir, projectId)
const importedDir = path.join(projectRoot, 'assets/imported')
for (const dir of [userDataDir, settingsDir, importedDir, path.join(projectRoot, '.nomi')]) fs.mkdirSync(dir, { recursive: true })
const sourcePath = path.join(importedDir, 'long.mp4')
// 剪辑面板默认选中整段；用长素材覆盖确认退出和存盘所需的时间。
const durationSeconds = 420
execFileSync(ffmpeg.path, ['-y', '-f', 'lavfi', '-i', `testsrc2=size=1280x720:rate=30:duration=${durationSeconds}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', sourcePath], { stdio: 'pipe' })

const nodes = [{
  id: 'long-video', kind: 'video', categoryId: 'shots', prompt: '', title: zhOrEn(`长镜头 · ${durationSeconds} 秒`, `Long take · ${durationSeconds} s`), position: { x: 200, y: 100 }, size: { width: 340, height: 191 }, status: 'success',
  result: { id: 'long-result', type: 'video', url: `nomi-local://asset/${projectId}/assets/imported/long.mp4`, createdAt: 1, durationSeconds },
  meta: { videoWidth: 1280, videoHeight: 720, videoAspectRatio: 16 / 9, videoDuration: durationSeconds },
}]
function zhOrEn(zhText, enText) { return locale === 'en' ? enText : zhText }
const payload = { workbenchDocument: null, timeline: null, generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] }, storyboardPlan: null, storyboardPlanCommitted: false }
const project = { id: projectId, name: 'Video clip reopen', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projectRoot, ...payload, payload }
for (const name of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(projectRoot, name), JSON.stringify(project))

const tr = (key) => uiText(locale, key)
const L = {
  trim: tr('generationCommon.videoTrim.toolbar'),
  confirm: tr('generationCommon.videoTrim.confirm'),
  closeTitle: tr('studio.closeTitle'),
  close: tr('common.close'),
  retry: tr('generationCommon.observability.action.retry.main'),
  switchModel: [tr('generationCommon.observability.action.switchModel.main'), tr('generationCommon.observability.action.switchModel.alt')],
  cancel: tr('generationCommon.card.generationCancelAria'),
  interrupted: tr('generationCommon.localProcessing.interrupted'),
}

const results = []
const launch = () => launchNomiApp({
  name: 'video-clip-reopen', userDataDir, settingsDir, projectsDir, settleMs: 0,
  env: { NOMI_DISABLE_AUTO_UPDATE: '1' },
  mainRequire: [path.join(repoRoot, 'tests/ux/_realCloseConfirmation.cjs')],
  viewportSize: { width: 1680, height: 1050 },
  initialLocalStorage: { 'nomi:locale:v1': locale, 'nomi-color-scheme': scheme, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
})
const nodeSel = (id) => `.react-flow__node[data-id="${id}"]`
let session
let win
const snapshot = () => win.evaluate(() => {
  const state = /** @type {any} */ (window).__nomiCanvasStore.getState()
  return {
    nodes: state.nodes.map((node) => ({ id: node.id, status: node.status, error: node.error, progress: node.progress ?? null, meta: node.meta ?? {} })),
    edges: state.edges.map((edge) => ({ source: edge.source, target: edge.target })),
  }
})
const newCards = (state) => state.nodes.filter((node) => node.id !== 'long-video')
/**
 * 只数读取本次隔离素材、输出 nomi-trim- 文件的 ffmpeg。
 * 以前只有 PowerShell 一种查法，macOS / Linux（夜跑）上三格全是「spawnSync powershell ENOENT」。
 */
function trimProcessCount() {
  const commands = process.platform === 'win32'
    ? execFileSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='ffmpeg.exe'\").CommandLine"], { encoding: 'utf8' })
    : execFileSync('ps', ['-Aww', '-o', 'command='], { encoding: 'utf8' })
  return commands.split('\n').filter((line) => line.includes(sourcePath) && line.includes('nomi-trim-')).length
}
async function task(name, body) {
  try {
    const details = await body()
    results.push({ name, pass: true, ...details })
  } catch (error) {
    results.push({ name, pass: false, error: String(error?.message ?? error).split('\n').filter(Boolean).slice(0, 8).join(' | ') })
    await win?.screenshot({ path: path.join(failShotDir, `FAIL-${name}.png`) }).catch(() => {})
    throw error
  } finally {
    console.log(JSON.stringify(results.at(-1)))
  }
}
async function launchAndOpenProject() {
  session = await launch()
  const { app } = session
  win = session.win
  win.setDefaultTimeout(stationTimeout({ operations: 2 }))
  await win.locator('[data-project-card]', { hasText: project.name }).first().click()
  await expect.poll(() => app.windows().some((page) => /projectId=/.test(page.url())), { timeout: stationTimeout({ operations: 4 }) }).toBe(true)
  win = app.windows().find((page) => /projectId=/.test(page.url()))
  win.setDefaultTimeout(stationTimeout({ operations: 2 }))
  await win.locator('.generation-canvas-v2__stage').waitFor()
  await expect(win.locator('.react-flow__node').first()).toBeVisible()
  await waitForCanvasViewportSettled(win)
  await canvasResetView(win)
  await waitForCanvasViewportSettled(win)
  await waitForVisualQuiescence(win)
}

// 系统关机或安装更新时，shutdownProjectFlush 的 400ms 超时兜底属罕见路径，沿用产品现状。
async function confirmQuit(beforeConfirm) {
  const child = session.app.process()
  await session.app.evaluate(({ app }) => app.quit())
  const dialog = win.getByRole('dialog', { name: L.closeTitle, exact: true })
  const close = dialog.getByRole('button', { name: L.close, exact: true })
  await expect(close).toBeVisible()
  if (beforeConfirm) await beforeConfirm()
  await close.click()
  await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: stationTimeout() }).toBe(0)
}

let cardId
try {
  await task('01-close-the-app-in-the-middle-of-a-trim', async () => {
    await launchAndOpenProject()
    let point = null
    await expect.poll(async () => { point = await findNodeHitPoint(win, { nodeSelector: nodeSel('long-video') }); return point !== null }).toBe(true)
    await win.mouse.click(point.x, point.y)
    await win.locator('[data-node-floating-toolbar]').getByRole('button', { name: L.trim, exact: true }).first().click()
    await expect(win.locator('[data-video-clip-panel]')).toBeVisible()
    await win.getByRole('button', { name: L.confirm, exact: true }).click()
    await expect.poll(async () => newCards(await snapshot())[0]?.status, { timeout: stationTimeout({ operations: 1 }) }).toBe('running')
    await expect.poll(async () => newCards(await snapshot())[0]?.progress?.percent ?? 0, { timeout: stationTimeout({ operations: 2 }) }).toBeGreaterThan(0)
    const [card] = newCards(await snapshot())
    cardId = card.id
    await confirmQuit(async () => {
      expect((await snapshot()).nodes.find((node) => node.id === cardId)?.status).toBe('running')
      expect(trimProcessCount()).toBeGreaterThan(0)
    })
    await expect.poll(trimProcessCount, { timeout: stationTimeout() }).toBe(0)
    const disk = JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi/project.json'), 'utf8')).payload.generationCanvas
    const diskCards = newCards(disk)
    expect(diskCards.map((node) => node.id)).toEqual([cardId])
    expect(disk.edges).toMatchObject([{ source: 'long-video', target: cardId }])
    const diskCardStatus = diskCards[0].status
    expect(diskCardStatus).toBe('running')
    await session.close()
    session = null
    return { cardId, diskCardStatus }
  })

  await task('02-reopen-converges-the-card-to-an-interrupted-failure-with-retry-only', async () => {
    await launchAndOpenProject()
    await expect.poll(async () => (await snapshot()).nodes.find((node) => node.id === cardId)?.status, { timeout: stationTimeout({ operations: 1 }) }).toBe('error')
    const state = await snapshot()
    expect(newCards(state).map((node) => node.id)).toEqual([cardId])
    const card = newCards(state)[0]
    expect(state.edges).toEqual([{ source: 'long-video', target: card.id }])
    expect(card.progress).toBeNull()
    const alert = win.locator(`${nodeSel(card.id)} [role="alert"]`)
    const retry = alert.getByRole('button', { name: L.retry, exact: true })
    await expect(retry).toBeVisible()
    const proof = await proveProbe(retry, '被打断的剪辑卡上有「重试」')
    await expect(win.locator(nodeSel(card.id))).toContainText(L.interrupted)
    for (const label of L.switchModel) await expectAbsent(alert.getByText(label, { exact: true }), { provenBy: proof, message: `本机处理失败卡不该有「${label}」` })
    expect(trimProcessCount()).toBe(0)
    await canvasResetView(win)
    await waitForCanvasViewportSettled(win)
    await screenshotSettled(win, { path: path.join(evidence, `15-trim-interrupted-${tag}.png`) })
    return { reopenedCardStatus: card.status, interrupted: L.interrupted }
  })

  await task('03-retry-restarts-the-same-card-and-cancel-removes-it', async () => {
    await win.locator(`${nodeSel(cardId)} [role="alert"]`).getByRole('button', { name: L.retry }).click()
    await expect.poll(async () => (await snapshot()).nodes.find((node) => node.id === cardId)?.status, { timeout: stationTimeout({ operations: 1 }) }).toBe('running')
    await expect.poll(async () => (await snapshot()).nodes.find((node) => node.id === cardId)?.progress?.percent ?? 0, { timeout: stationTimeout({ operations: 2 }) }).toBeGreaterThan(0)
    await win.locator(nodeSel(cardId)).getByRole('button', { name: L.cancel }).click()
    await expect.poll(async () => newCards(await snapshot()).length, { timeout: stationTimeout({ operations: 1 }) }).toBe(0)
    const state = await snapshot()
    expect(state.nodes.map((node) => node.id)).toEqual(['long-video'])
    expect(state.edges).toEqual([])
    await expect.poll(() => trimProcessCount(), { timeout: stationTimeout({ operations: 1 }) }).toBe(0)
    await confirmQuit()
  })
} finally {
  await session?.close()
  console.log(`\n${results.filter((result) => result.pass).length}/3 passed`)
}
