import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 图片/视频节点浮条一行放下走查（用户 10-03 拍板）：选中图片/视频/锚卡，断言浮条只有一行，
// 浮条里的次序（交给助手在最前，原动作从生成视频开始，全屏和下载做伴），并展开 更多效果▾ 改图▾ 宫格▾ 抽帧▾ 截图。零额度：本地 SVG/mp4 夹具。
// 用法：pnpm run build && NOMI_WALK_LOCALE=zh|en node tests/ux/node-toolbar-one-row.walk.mjs
import { launchNomiApp } from './_launchApp.mjs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { screenshotSettled, expectVisible, clickOrFail, expectCount, expect } from './_assert.mjs'
import { readProject } from './agent-runtime-walk-support.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { canvasFitViewButton } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const require = createRequire(import.meta.url)
const root = makeTempDir('nomi-toolbar-row-')
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const projectId = 'toolbar-row-walk'
const projectRoot = path.join(projectsDir, `toolbar-${projectId}`)
const outDir = walkEvidenceDir()
process.env.EVIDENCE_DIR = outDir
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })

let passed = 0
function assert(cond, label) {
  if (!cond) throw new Error(`WALK FAIL: ${label}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

// 图片夹具（nomi-local SVG）
const genDir = path.join(projectRoot, 'assets', 'generated')
fs.mkdirSync(genDir, { recursive: true })
const IMAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="#3a5a78"/><circle cx="480" cy="270" r="120" fill="#f0c987"/></svg>`
fs.writeFileSync(path.join(genDir, 'img.svg'), IMAGE_SVG)
const IMAGE_URL = `nomi-local://asset/${encodeURIComponent(projectId)}/assets/generated/img.svg`

// 视频夹具（真 h264 mp4）
const ffmpegPath = require('ffmpeg-static')
const mp4Path = path.join(genDir, 'clip.mp4')
const enc = spawnSync(ffmpegPath, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4Path], { timeout: 120_000 })
if (enc.status !== 0) throw new Error('mp4 夹具失败')
const VIDEO_URL = `nomi-local://asset/${encodeURIComponent(projectId)}/assets/generated/clip.mp4`

const nodes = [
  { id: 'img-node', kind: 'image', categoryId: 'shots', title: 'img', position: { x: 40, y: 440 }, exactPosition: true, size: { width: 240, height: 150 }, status: 'success', result: { id: 'img-r', type: 'image', url: IMAGE_URL, createdAt: 1 }, meta: { imageWidth: 960, imageHeight: 540 } },
  { id: 'vid-node', kind: 'video', categoryId: 'shots', title: 'vid', position: { x: 340, y: 440 }, exactPosition: true, size: { width: 240, height: 150 }, status: 'success', result: { id: 'vid-r', type: 'video', url: VIDEO_URL, createdAt: 1 } },
  { id: 'anchor-node', kind: 'character', categoryId: 'shots', title: 'anchor', position: { x: 640, y: 440 }, exactPosition: true, size: { width: 240, height: 150 }, status: 'success', result: { id: 'a-r', type: 'image', url: IMAGE_URL, createdAt: 1 }, meta: { imageWidth: 960, imageHeight: 540, referenceSheet: true } },
]
const payload = { workbenchDocument: null, timeline: null, generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } }, storyboardPlan: null, storyboardPlanCommitted: false }
const project = { id: projectId, name: '工具栏梳理回归', version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projectRoot, workbenchDocument: null, timeline: null, generationCanvas: payload.generationCanvas, payload }
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project))
fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), JSON.stringify(project))

const LOCALE = process.env.NOMI_WALK_LOCALE === 'en' ? 'en' : 'zh'
const L = LOCALE === 'en'
  ? { img: 'Image actions', vid: 'Video actions', first: 'First frame', last: 'Last frame' }
  : { img: '图片操作', vid: '视频操作', first: '首帧', last: '尾帧' }
const { app, win } = await launchNomiApp({
  name: 'node-toolbar-one-row',
  userDataDir: settingsDir,
  settingsDir,
  projectsDir,
  settleMs: 2000,
  initialLocalStorage: { 'nomi:locale:v1': LOCALE === 'en' ? 'en' : 'zh-CN', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', 'nomi-onboarding-checklist:v1': 'seen' },
})
let bar
async function select(id, label) {
  const node = win.locator(`[data-node-id="${id}"]`)
  await node.click()
  bar = node.getByRole('toolbar', { name: label, exact: true })
  await expectVisible(bar, `浮条出现：${label}`)
  return bar.evaluate((el) => {
    const btns = Array.from(el.querySelectorAll('button'))
    const tops = new Set(btns.map((b) => (() => { const q = b.getBoundingClientRect(); return Math.round((q.top + q.bottom) / 2 / 6) })()))
    return { rows: tops.size, labels: btns.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()), width: Math.round(el.getBoundingClientRect().width), vw: innerWidth }
  })
}
const text = (key) => uiText(LOCALE === 'en' ? 'en' : 'zh-CN', key)
/** 全屏和下载挨着。 */
function assertFullscreenBesideDownload(order, fullscreen, download, where) {
  const fullscreenAt = order.indexOf(fullscreen)
  const downloadAt = order.indexOf(download)
  assert(fullscreenAt >= 0 && downloadAt >= 0 && Math.abs(fullscreenAt - downloadAt) === 1, `${where}：全屏与下载相邻（${fullscreenAt}, ${downloadAt}）`)
}
async function openMenu(action, shot, inspect) {
  await bar.locator(`[data-toolbar-action-menu="${action}"]`).click()
  const menu = win.getByTestId(`toolbar-action-menu-${action}`)
  await expectVisible(menu, `浮条菜单已打开：${action}`)
  if (inspect) inspect(await menu.locator('[role="menuitem"]').evaluateAll((items) => items.map((item) => item.getAttribute('data-menu-item'))))
  await screenshotSettled(win, { path: path.join(outDir, `${LOCALE}-${shot}.png`) })
  await win.keyboard.press('Escape')
  await expect(menu).toBeHidden()
}
async function extractAndCheck(which) {
  await bar.locator('[data-toolbar-action-menu="capture-frame"]').click()
  await win.getByRole('menuitem', { name: L[which] }).click()
  // 聚焦新卡会平移画布，旧卡可能随即卸载。按来源核对成品和选中态，错误卡也不能算抽帧成功。
  const frames = async () => {
    const saved = await readProject(win, projectId)
    return saved.payload.generationCanvas.nodes.filter((n) => n.meta?.sourceVideoNodeId === 'vid-node' && n.meta.sourceFrame === which)
  }
  await expect.poll(frames, { timeout: stationTimeout(), message: `${which} frame persisted` }).toHaveLength(1)
  const [card] = await frames()
  expect(card).toMatchObject({ kind: 'image', status: 'success', result: { type: 'image', url: expect.stringMatching(/\S/) } })
  const focused = win.locator(`[data-node-id="${card.id}"][data-selected="true"]`)
  await expectVisible(focused, `${which} frame produced and focused a new image node`)
  await expect(focused).toBeInViewport()
  return card.id
}
try {
  await win.getByText('工具栏梳理回归').first().hover()
  await clickOrFail(win.getByText(/继续创作|Continue/).first(), '打开项目', { force: true })
  await win.waitForTimeout(2000)
  let r = await select('img-node', L.img)
  console.log('image', JSON.stringify(r))
  await screenshotSettled(win, { path: path.join(outDir, `${LOCALE}-1-image-bar.png`) })
  assert(r.rows === 1, `图片浮条一行（${r.rows} 行，${r.width}px / 窗口 ${r.vw}）`)
  assert(!r.labels.some((x) => /建参考卡|AI 编辑|AI edit|Create reference/.test(x)), '图片浮条没有建参考卡 / AI 编辑')
  // 与 u2CanvasToolbar.test.tsx 一致。此图有成品且可抠图，助手之后的六项应全部可见。
  const imageActions = [
    'generationCommon.selection.askNomi', 'creationAi.selection.video', 'generationCommon.imageToolbar.removeBackground',
    'generationCommon.quickActions.refine', 'generationCommon.quickActions.multiAngleAndGrid',
    'generationCommon.imageToolbar.more', 'agentResident.toolTimelineAdd',
  ].map(text)
  expect(r.labels, '助手在最左，创作动作从生成视频开始，时间轴在末尾').toEqual(imageActions)
  for (const label of imageActions) await expectVisible(bar.getByRole('button', { name: label, exact: true }), label)
  await openMenu('more-effects', '2-presets-menu')
  await openMenu('refine', '3-refine-menu')
  await openMenu('more-actions', '8-more-menu', (items) => assertFullscreenBesideDownload(items, 'fullscreen', 'download', '图片「更多」菜单'))
  await bar.locator('[data-toolbar-action-menu="more-effects"]').click()
  await win.locator('[data-toolbar-grid-entry]').first().click()
  const gridPicker = win.locator('[data-grid-split-picker]').first()
  await expectVisible(gridPicker, '宫格面板已打开')
  await screenshotSettled(win, { path: path.join(outDir, `${LOCALE}-8-grid-picker.png`) })
  await win.keyboard.press('Escape')
  await expect(gridPicker).toBeHidden()
  r = await select('anchor-node', L.img)
  console.log('anchor', JSON.stringify(r))
  assert(r.rows === 1, '锚卡浮条一行')
  assert(!r.labels.some((x) => /定妆|Confirm look/.test(x)), '锚卡浮条不再摆突出「定妆」钮（定稿收进 ⋯ 菜单，#277）')
  await screenshotSettled(win, { path: path.join(outDir, `${LOCALE}-7-anchor-bar.png`) })
  r = await select('vid-node', L.vid)
  console.log('video', JSON.stringify(r))
  assert(r.rows === 1, `视频浮条一行（${r.rows} 行，${r.width}px / 窗口 ${r.vw}）`)
  const fullscreen = text('generationCommon.videoToolbar.fullscreenAria')
  assert(r.labels.indexOf(fullscreen) > 0, `视频浮条的全屏不在最左（${r.labels.join(' | ')}）`)
  assertFullscreenBesideDownload(r.labels, fullscreen, text('generationCommon.imageToolbar.download'), '视频浮条')
  await openMenu('capture-frame', '4-extract-menu')
  await openMenu('break-down', '5-breakdown-menu')
  const before = await win.locator('[data-node-id]').count()
  const first = await extractAndCheck('first')
  assert(!nodes.some((node) => node.id === first), 'first frame produced and focused a new image node')
  await screenshotSettled(win, { path: path.join(outDir, `${LOCALE}-6-after-extract.png`) })
  await canvasFitViewButton(win).click()
  await select('vid-node', L.vid)
  const last = await extractAndCheck('last')
  const afterLastIds = await win.locator('[data-node-id]').evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id')).filter(Boolean))
  assert(afterLastIds.includes(last) && first !== last && !nodes.some((node) => node.id === last), 'last frame produced and focused a new image node')
  const afterLast = afterLastIds.length
  await screenshotSettled(win, { path: path.join(outDir, `${LOCALE}-7-after-last-extract.png`) })
  console.log(`\n✅ 一行浮条走查通过（${passed} 项）截图：${outDir}`)
} finally {
  await app.close().catch(() => {})
}
