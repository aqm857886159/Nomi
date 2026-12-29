import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
// 导出 MP4 的设置、查看任务和单独取消。R13 零额度真机走查。
// 用法: node tests/ux/preview-export-busy.walk.mjs
// 产出: tests/ux/shots/preview-export-busy/*.png（自己 Read 亲眼看）
//
// 钉死五件事，每件都带阳性对照：
//   ① 空闲态：单胶囊可点，可见文字外显「导出 MP4」，同时 aria-label 保持「导出 MP4」，悬停仅一层应用提示带画幅与分辨率。
//   ② 忙态点原胶囊只打开任务面板，进度留在当次任务行。
//   ③ 单独点击该行取消，主进程终止编码，清理半成品，不弹红报错。
//   ④ 恢复与重导：取消完成后立即恢复空闲「导出 MP4」，再次点击完整导出成功产出 1 个非空 MP4。
//   ⑤ 顶栏和播放器不重复报进度。
//   ⑥ 按钮多宽和它在忙什么无关：在「再窄一点顶栏就收起」的那个宽度上，空闲、导出、送剪映（Mac）三种都不让顶栏收放、按钮宽度一像素不变。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { expectAbsent, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { requireRealMediaAssets } from './fixtures/realMedia.mjs'
import { startPreviewExport } from './_previewExport.mjs'
import { uiText } from './full-walk/invariants.mjs'

const IDLE_LABEL = uiText('zh-CN', 'timelinePreview.exportMp4')

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/preview-export-busy')
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const tempRoot = makeTempDir('nomi-export-busy-')
const settingsDir = path.join(tempRoot, 'settings')
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
for (const dir of [settingsDir, userDataDir, projectsDir]) fs.mkdirSync(dir, { recursive: true })

const { assets: realMediaAssets } = requireRealMediaAssets(['video-canvas-follow-hand-1080p15'])
const realSourceVideo = realMediaAssets.get('video-canvas-follow-hand-1080p15').file
const PROJECT_ID = 'export-busy'
const PROJECT_NAME = '导出忙态验收项目'
const VIDEO_NAME = 'export-busy-source.mp4'
const FPS = 30
const CLIP_FRAMES = 450 // 15 秒真实 1080p 镜头：供真 ffmpeg 编码稳定观测忙态取消与二次完整导出

function seedProject() {
  const projectRoot = path.join(projectsDir, PROJECT_ID)
  const importedDir = path.join(projectRoot, 'assets', 'imported')
  fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
  fs.mkdirSync(importedDir, { recursive: true })
  fs.copyFileSync(realSourceVideo, path.join(importedDir, VIDEO_NAME))
  const url = `nomi-local://asset/${encodeURIComponent(PROJECT_ID)}/assets/imported/${encodeURIComponent(VIDEO_NAME)}`
  const nodeId = `${PROJECT_ID}-source`
  const generationCanvas = {
    nodes: [
      {
        id: nodeId,
        kind: 'asset',
        categoryId: 'assets',
        title: '导出夹具',
        position: { x: 120, y: 120 },
        status: 'success',
        meta: { source: 'local-drop', fileName: VIDEO_NAME, uploadStatus: 'uploaded' },
        result: { id: `${nodeId}-result`, type: 'video', url, createdAt: 1 },
      },
    ],
    edges: [],
    selectedNodeIds: [],
    groups: [],
    canvasZoom: 1,
    canvasPan: { x: 0, y: 0 },
  }
  const timeline = {
    version: 1,
    fps: FPS,
    scale: 4,
    playheadFrame: 0,
    tracks: [
      { id: 'imageTrack', type: 'image', label: 'Image', clips: [] },
      {
        id: 'videoTrack',
        type: 'video',
        label: 'Video',
        clips: [
          {
            id: `${PROJECT_ID}-clip`,
            type: 'video',
            sourceNodeId: nodeId,
            label: '导出夹具',
            startFrame: 0,
            endFrame: CLIP_FRAMES,
            frameCount: CLIP_FRAMES,
            offsetStartFrame: 0,
            offsetEndFrame: CLIP_FRAMES,
            url,
          },
        ],
      },
      { id: 'audioTrack', type: 'audio', label: 'Audio', clips: [] },
    ],
    textClips: [],
    transitions: [],
  }
  const payload = {
    workbenchDocument: null,
    timeline,
    generationCanvas,
    storyboardPlan: null,
    storyboardPlanCommitted: false,
  }
  const record = {
    id: PROJECT_ID,
    name: PROJECT_NAME,
    version: 2,
    createdAt: 1,
    updatedAt: 1,
    savedAt: 1,
    revision: 1,
    lastKnownRootPath: projectRoot,
    workbenchDocument: null,
    timeline,
    generationCanvas,
    payload,
  }
  const serialized = JSON.stringify(record, null, 2)
  fs.writeFileSync(path.join(projectRoot, 'project.json'), serialized)
  fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), serialized)
  return projectRoot
}

const projectRoot = seedProject()

const evidence = []
const check = (ok, message, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${message}${detail ? ` — ${detail}` : ''}`)
  if (!ok) throw new Error(`${message}${detail ? ` — ${detail}` : ''}`)
  evidence.push(message)
}

const EXPORT_BUTTON = '[data-shell-topbar] [data-shell-export]'

async function viewExport(win, button, locale) {
  await button.click()
  const row = win.locator('[data-nomi-right-panel="tasks"] [data-preview-export][data-task-id^="export-job:"]')
  await expectVisible(row, '点查看导出，打开当前已受理的任务')
  await expectVisible(row.locator('[role="progressbar"][aria-valuenow]'), '进度在任务行')
  const provenBy = await proveProbe(win.locator('[data-task-center-trigger="true"]:visible'), '任务图标已显示')
  const message = '任务图标不重复报导出进度'
  await expectAbsent(win.locator('[data-task-center-ring]'), { provenBy, message })
  evidence.push(message)
  const cancel = row.getByRole('button', { name: uiText(locale, 'taskCenter.row.cancel'), exact: true })
  await expectVisible(cancel, '取消单独一颗')
  return { row, cancel }
}

function listExportEntries() {
  const dir = path.join(projectRoot, 'exports')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
}

function countFinalMp4Exports() {
  return listExportEntries().filter((name) => name.endsWith('.mp4')).length
}

/** 没做完的那部待在任务自己的 work 目录里，任务一有结局整个目录就没了。 */
function countUnfinishedFilms() {
  const dir = path.join(projectRoot, '.nomi', 'jobs')
  if (!fs.existsSync(dir)) return 0
  return fs.readdirSync(dir).filter((job) => fs.existsSync(path.join(dir, job, 'work'))).length
}

let app = null
/** 从宽往窄找到「再窄一像素顶栏就把导出收起」的那个宽度——不写死像素，文案、字体、顶栏成员变了它跟着走。 */
async function narrowestLabeledWidth(win) {
  const button = win.locator('[data-shell-export]')
  const labeled = async (width) => {
    await win.setViewportSize({ width, height: 800 })
    await win.waitForTimeout(150)
    return await button.getAttribute('data-shell-export-compact') !== 'true'
  }
  let width = 1440
  check(await labeled(width), '⑥阳性对照：1440 宽时导出按钮带字')
  for (const stride of [16, 1]) {
    while (width - stride >= 800 && await labeled(width - stride)) width -= stride
    await labeled(1440)
    await labeled(width)
  }
  check(!(await labeled(width - 1)), '⑥阳性对照：再窄一像素顶栏就把导出收起', `width=${width}`)
  await labeled(1440)
  check(await labeled(width), '⑥回到刚好放得下的宽度', `width=${width}`)
  return width
}

async function widthHolds(locale) {
  const tag = locale === 'en' ? 'en' : 'zh'
  const drafts = path.join(tempRoot, `jianying-${tag}`, 'com.lveditor.draft')
  fs.mkdirSync(drafts, { recursive: true })
  // 每种语言一份新资料目录：沿用上一轮的话界面语言还是上一轮的。
  const [widthSettings, widthUserData] = ['settings', 'user-data'].map((name) => path.join(tempRoot, `${name}-${tag}`))
  for (const dir of [widthSettings, widthUserData]) fs.mkdirSync(dir, { recursive: true })
  const launched = await launchNomiApp({
    name: `export-width-${tag}`,
    settingsDir: widthSettings,
    userDataDir: widthUserData,
    projectsDir,
    env: { NOMI_JIANYING_DRAFTS_DIR: drafts },
    initialLocalStorage: {
      'nomi:locale:v1': locale,
      'nomi-color-scheme': process.env.NOMI_WALK_SCHEME === 'dark' ? 'dark' : 'light',
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
    },
    args: ['--disable-gpu', '--no-proxy-server'],
    settleMs: 1500,
  })
  app = launched.app
  const win = launched.win
  await win.locator('[data-project-card="true"]').filter({ hasText: PROJECT_NAME }).first().click({ timeout: stationTimeout({ operations: 2 }) })
  await win.locator('nav.nomi-stepper [data-mode="preview"]').click({ timeout: stationTimeout({ operations: 2 }) })
  const button = win.locator('[data-shell-export]')
  await expectVisible(button, '顶栏导出按钮出现')
  const width = await narrowestLabeledWidth(win)

  await win.evaluate(() => {
    const header = document.querySelector('[data-shell-topbar]')
    const seen = { moved: [], widths: new Set(), texts: new Set() }
    window.__nomiBar = seen
    const sample = () => {
      const main = header.querySelector('[data-shell-export]')
      seen.widths.add(main.getBoundingClientRect().width)
      seen.texts.add(main.querySelector('[data-shell-export-text]')?.textContent)
    }
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === 'data-shell-yield-step' || record.attributeName === 'data-shell-export-compact') {
          seen.moved.push(`${record.attributeName}:${record.oldValue}`)
        }
      }
      sample()
    }).observe(header, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true })
    const frame = () => { sample(); requestAnimationFrame(frame) }
    frame()
  })
  const busy = (on) => win.waitForFunction(
    (value) => document.querySelector('[data-shell-export]')?.dataset.exportBusy === value,
    String(on),
    { timeout: stationTimeout({ operations: 4 }) },
  )
  const held = async (stage) => {
    await win.waitForTimeout(500)
    const seen = await win.evaluate(() => ({ moved: window.__nomiBar.moved, widths: [...window.__nomiBar.widths] }))
    check(seen.moved.length === 0, `⑥${tag} 宽 ${width}：${stage}，顶栏一次都没收放`, JSON.stringify(seen.moved))
    check(seen.widths.length === 1, `⑥${tag} 宽 ${width}：${stage}，按钮宽度一像素没变`, JSON.stringify(seen.widths))
  }
  const shot = (name) => win.locator('[data-shell-topbar]').screenshot({ path: path.join(shotsDir, `${name}-${tag}.png`) })

  await shot('05-fits-idle')
  await startPreviewExport(win)
  await busy(true)
  await win.waitForTimeout(600)
  await shot('06-fits-exporting')
  const { cancel } = await viewExport(win, button, locale)
  await win.screenshot({ path: path.join(shotsDir, `06-fits-tasks-${tag}.png`) })
  await cancel.click()
  await busy(false)
  await held('空闲、导出、取消')

  // 去剪映只有 Mac 有。编译那一步垫慢几秒，不然送出一闪就过、量不到进行中。
  if (process.platform === 'darwin') {
    await app.evaluate(() => {
      const cp = process.mainModule.require('node:child_process')
      const original = cp.spawn
      cp.spawn = function (command, args, options) {
        if (Array.isArray(args) && args.includes('compile')) return original.call(this, '/bin/sh', ['-c', 'sleep 4; exec "$0" "$@"', command, ...args], options)
        return original.apply(this, arguments)
      }
    })
    await button.click()
    await expectVisible(win.locator('[data-export-card] [data-export-jianying]'), '小卡黑钮下面那一行「去剪映」')
    await win.screenshot({ path: path.join(shotsDir, `08-card-with-jianying-${tag}.png`) })
    await win.locator('[data-export-jianying]').click()
    await win.locator('[data-shell-export-text]', { hasText: uiText(locale, 'timelinePreview.jianying.cancel') }).waitFor()
    await win.waitForTimeout(600)
    await shot('07-fits-sending')
    const receipt = win.locator('[data-jianying-receipt]')
    await receipt.waitFor({ timeout: stationTimeout({ operations: 8 }) })
    check(await receipt.getAttribute('data-jianying-receipt') === 'done', `⑥${tag} 送进剪映了`, await receipt.innerText())
    await win.screenshot({ path: path.join(shotsDir, `09-receipt-${tag}.png`) })
  }
  await held('连送剪映全程')
  const texts = await win.evaluate(() => [...window.__nomiBar.texts])
  const expected = process.platform === 'darwin' ? 3 : 2
  check(texts.length >= expected, `⑥${tag} 阳性对照：按钮上的字确实换过`, JSON.stringify(texts))
  await app.close()
  app = null
}

try {
  const launched = await launchNomiApp({
    name: 'preview-export-busy',
    settingsDir,
    userDataDir,
    projectsDir,
    viewportSize: { width: 1440, height: 900 },
    initialLocalStorage: {
      'nomi:locale:v1': 'zh-CN',
      'nomi-color-scheme': process.env.NOMI_WALK_SCHEME === 'dark' ? 'dark' : 'light',
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
    },
    args: ['--disable-gpu', '--no-proxy-server'],
    settleMs: 1500,
  })
  app = launched.app
  const win = launched.win

  await win.waitForFunction(
    () => document.querySelectorAll('[data-project-card="true"]').length > 0,
    undefined,
    { timeout: stationTimeout({ operations: 2 }) },
  )

  const card = win.locator('[data-project-card="true"]').filter({ hasText: PROJECT_NAME }).first()
  await expectVisible(card, '夹具项目卡出现')
  await card.click()
  await win.waitForFunction(() => /projectId=/.test(location.href), undefined, { timeout: stationTimeout({ operations: 2 }) })
  await win.waitForFunction(
    () => Boolean(document.querySelector('nav.nomi-stepper')),
    undefined,
    { timeout: stationTimeout({ operations: 2 }) },
  )
  const resume = win.getByRole('button', { name: /继续创作/ }).first()
  if (await resume.isVisible().catch(() => false)) {
    await resume.click()
    await win.waitForFunction(
      () => ![...document.querySelectorAll('button')].some((el) => /继续创作/.test(el.textContent ?? '')),
      undefined,
      { timeout: stationTimeout({ operations: 2 }) },
    )
  }

  const previewTab = win.locator('nav.nomi-stepper [data-mode="preview"]').first()
  await expectVisible(previewTab, '预览页 tab 出现')
  await previewTab.click()
  await win.waitForFunction(
    () => document.querySelector('nav.nomi-stepper [data-mode="preview"]')?.getAttribute('aria-current') === 'page'
      && Boolean(document.querySelector('.workbench-preview-player__stage')),
    undefined,
    { timeout: stationTimeout({ operations: 2 }) },
  )

  const exportButton = win.locator(EXPORT_BUTTON).first()
  await expectVisible(exportButton, '顶栏「导出 MP4」按钮出现')

  // ── ① 阳性对照：空闲态外显「导出 MP4」，同时 aria-label 保持「导出 MP4」 ─────────────
  const idleState = await exportButton.evaluate((el) => ({
    count: document.querySelectorAll('[data-shell-topbar] [data-shell-export]').length,
    busy: el.dataset.exportBusy,
    disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
    title: el.closest('span[title]')?.getAttribute('title') ?? null,
    label: el.getAttribute('aria-label'),
    text: el.querySelector('[data-shell-export-text]')?.textContent,
  }))
  check(
    idleState.count === 1 && idleState.busy === 'false' && !idleState.disabled,
    '阳性对照：顶栏仅单颗导出胶囊且空闲可点',
    JSON.stringify(idleState),
  )
  check(
    idleState.title === null && idleState.label === IDLE_LABEL && idleState.text === IDLE_LABEL,
    '阳性对照：空闲可见文字显示「导出 MP4」，aria-label 保持「导出 MP4」零破坏，无原生 title',
    JSON.stringify(idleState),
  )
  await exportButton.hover()
  const tooltip = win.getByRole('tooltip')
  await expectVisible(tooltip, '悬停只显示应用 Tooltip')
  check((await tooltip.textContent())?.includes('16:9 · 1080p'), '空闲提示带导出画幅和分辨率')
  await win.mouse.move(0, 100)
  await screenshotSettled(win, { path: path.join(shotsDir, '01-idle-enabled.png') })

  // ── 全程采样：记录导出请求数、取消请求数与忙态帧 ─────────────────────────────────────────────
  await win.evaluate((selector) => {
    window.__nomiExportSamples = []
    window.__nomiExportRequests = 0
    window.__nomiExportCancelRequests = 0
    window.addEventListener('nomi-preview-export', () => { window.__nomiExportRequests += 1 })
    window.addEventListener('nomi-preview-export-cancel', () => { window.__nomiExportCancelRequests += 1 })
    const snapshot = () => {
      const el = document.querySelector(selector)
      if (!el) return
      const task = document.querySelector('[data-nomi-right-panel="tasks"] [data-task-id^="export-job:"][data-task-group="running"]')
      const bar = task?.querySelector('[role="progressbar"][aria-valuenow]')
      const taskVisible = bar?.checkVisibility() ?? false
      const player = document.querySelector('.workbench-preview-player')
      window.__nomiExportSamples.push({
        at: Date.now(),
        pillCount: document.querySelectorAll('[data-shell-topbar] [data-shell-export]').length,
        busy: el.dataset.exportBusy,
        cancelling: el.dataset.exportCancelling ?? 'false',
        disabled: el.disabled === true,
        ariaBusy: el.getAttribute('aria-busy'),
        title: el.closest('span[title]')?.getAttribute('title') ?? null,
        label: el.getAttribute('aria-label'),
        text: el.querySelector('[data-shell-export-text]')?.textContent ?? '',
        hasSpinMark: Boolean(el.querySelector('.nomi-loading-mark.animate-spin')) && el.dataset.exportBusy === 'true',
        progressNow: taskVisible ? bar.getAttribute('aria-valuenow') : null,
        taskId: task?.getAttribute('data-task-id') ?? null,
        stageText: task?.textContent?.trim() ?? null,
        playerProgress: player?.querySelectorAll('.workbench-preview-player__export-progress, [role="progressbar"]').length ?? null,
      })
    }
    snapshot()
    const observer = new MutationObserver(snapshot)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    window.__nomiExportObserver = observer
  }, EXPORT_BUTTON)

  const exportsBefore = countFinalMp4Exports()

  // ② 关掉设置不启动，忙态只查看，再点任务行的单独取消。
  await exportButton.click()
  await expectVisible(win.locator('[data-export-card] [data-export-start]'), '开始前先让人确认设置')
  await win.keyboard.press('Escape')
  await win.locator('[data-export-card]').waitFor({ state: 'detached' })
  check(await win.evaluate(() => window.__nomiExportRequests === 0), '退出设置未下发导出')
  await startPreviewExport(win)
  await win.waitForFunction(
    (selector) => {
      const el = document.querySelector(selector)
      return el?.dataset.exportBusy === 'true'
    },
    EXPORT_BUTTON,
    { timeout: stationTimeout({ operations: 2 }) },
  )

  const busyBeforeCancel = await exportButton.evaluate((el) => ({
    pillCount: document.querySelectorAll('[data-shell-topbar] [data-shell-export]').length,
    busy: el.dataset.exportBusy,
    disabled: el.disabled === true,
    label: el.getAttribute('aria-label'),
    text: el.querySelector('[data-shell-export-text]')?.textContent,
    hasSpinMark: Boolean(el.querySelector('.nomi-loading-mark.animate-spin')),
  }))
  await win.screenshot({ path: path.join(shotsDir, '02-busy-cancellable.png') })

  check(
    busyBeforeCancel.pillCount === 1 && busyBeforeCancel.busy === 'true' && !busyBeforeCancel.disabled && !busyBeforeCancel.hasSpinMark,
    '②忙态仍是同一颗可点击按钮，不重复转圈',
    JSON.stringify(busyBeforeCancel),
  )
  check(
    busyBeforeCancel.text === uiText('zh-CN', 'timelinePreview.exporting') && busyBeforeCancel.label === uiText('zh-CN', 'timelinePreview.exportBusyReason'),
    '②顶栏说明查看导出，不是取消',
    JSON.stringify(busyBeforeCancel),
  )

  const { row, cancel } = await viewExport(win, exportButton, 'zh-CN')
  await row.locator('[data-task-progress-percent]').click()
  check(await win.evaluate(() => window.__nomiExportRequests === 1 && window.__nomiExportCancelRequests === 0),
    '③点导出和任务行进度都不取消，也不再导一次')
  await win.screenshot({ path: path.join(shotsDir, '02-progress-before-cancel.png') })
  const cancelClickStartedAt = Date.now()
  await cancel.click()

  await win.waitForFunction(
    (selector) => document.querySelector(selector)?.dataset.exportBusy === 'false',
    EXPORT_BUTTON,
    { timeout: stationTimeout({ operations: 2 }) },
  )
  const cancelSettledMs = Date.now() - cancelClickStartedAt
  // 短暂稳定窗口确认被杀进程绝不补写文件
  await win.waitForTimeout(300)

  const afterCancel = await win.evaluate((selector) => {
    const el = document.querySelector(selector)
    return {
      busy: el?.dataset.exportBusy,
      disabled: el?.disabled === true,
      label: el?.getAttribute('aria-label'),
      text: el?.querySelector('[data-shell-export-text]')?.textContent,
      exportRequests: window.__nomiExportRequests,
      cancelRequests: window.__nomiExportCancelRequests,
      errorBanner: document.querySelector('[data-preview-export-error]')?.textContent ?? null,
    }
  }, EXPORT_BUTTON)

  check(
    afterCancel.exportRequests === 1 && afterCancel.cancelRequests === 1,
    '③只有点本次任务的取消才发一次请求',
    JSON.stringify(afterCancel),
  )
  check(
    countFinalMp4Exports() === exportsBefore && countUnfinishedFilms() === 0,
    '③真实中止子进程并清理半截文件：取消后 exports 目录 0 新增成片、任务目录里 0 个没做完的',
    `entries=${JSON.stringify(listExportEntries())} settleMs=${cancelSettledMs}`,
  )
  check(
    afterCancel.busy === 'false' && !afterCancel.disabled && afterCancel.label === IDLE_LABEL
      && afterCancel.text === IDLE_LABEL && afterCancel.errorBanner === null,
    '③取消完成后干净回到空闲「导出 MP4」，不弹红报错条',
    JSON.stringify(afterCancel),
  )
  await screenshotSettled(win, { path: path.join(shotsDir, '03-cancelled-back-to-idle.png') })

  // ── ④ 取消后再次点击导出 → 正常完整跑完并产出有效 MP4 ───────────────────────────────────────
  await startPreviewExport(win)
  await win.waitForFunction(
    (selector) => document.querySelector(selector)?.dataset.exportBusy === 'true',
    EXPORT_BUTTON,
    { timeout: stationTimeout({ operations: 2 }) },
  )
  await viewExport(win, exportButton, 'zh-CN')
  await expectVisible(win.locator('[data-nomi-right-panel="tasks"]'), '打开任务列表查看第二次导出')
  await win.waitForFunction(
    (selector) => document.querySelector(selector)?.dataset.exportBusy === 'false',
    EXPORT_BUTTON,
    { timeout: stationTimeout({ operations: 16 }) },
  )
  const deadline = Date.now() + 60_000
  while (countFinalMp4Exports() <= exportsBefore && Date.now() < deadline) {
    await win.waitForTimeout(300)
  }

  const { samples, exportRequests, cancelRequests } = await win.evaluate(() => {
    window.__nomiExportObserver?.disconnect()
    return {
      samples: window.__nomiExportSamples ?? [],
      exportRequests: window.__nomiExportRequests,
      cancelRequests: window.__nomiExportCancelRequests,
    }
  })
  fs.writeFileSync(path.join(shotsDir, 'busy-samples.json'), JSON.stringify(samples, null, 2))
  const busySamples = samples.filter((sample) => sample.busy === 'true')

  check(
    exportRequests === 2 && cancelRequests === 1 && countFinalMp4Exports() === exportsBefore + 1 && countUnfinishedFilms() === 0,
    '④取消后二次导出完整成功：产出一个非空 MP4，没有没做完的留下',
    `exports=${JSON.stringify(listExportEntries())}`,
  )
  const mp4Name = listExportEntries().find((name) => name.endsWith('.mp4'))
  const mp4Size = mp4Name ? fs.statSync(path.join(projectRoot, 'exports', mp4Name)).size : 0
  check(mp4Size > 0, '④二次导出的 MP4 文件字节数 > 0', `${mp4Name} (${mp4Size} bytes)`)

  const reporting = busySamples.filter(sample => sample.cancelling !== 'true')
  const busyLabel = uiText('zh-CN', 'timelinePreview.exportBusyReason')
  const busyFace = uiText('zh-CN', 'timelinePreview.exporting')
  check(
    reporting.length > 0 && reporting.every(sample => sample.label === busyLabel && sample.text === busyFace && !sample.hasSpinMark),
    '⑤顶栏始终只提示查看导出，阶段和百分比在任务内',
    JSON.stringify(reporting.at(-1) ?? null),
  )
  const withProgress = busySamples.filter(sample => sample.progressNow !== null)
  check(
    withProgress.length > 0 && withProgress.every(sample => sample.progressNow.trim() !== ''
      && Number(sample.progressNow) >= 0 && Number(sample.progressNow) <= 100)
      && withProgress.some(sample => ['rendering', 'encoding', 'muxing', 'finalizing'].some(stage =>
        sample.stageText?.includes(uiText('zh-CN', `taskCenter.exportJob.statuses.${stage}`)))),
    '⑤运行中的导出任务有阶段文案和可读进度',
    JSON.stringify(withProgress[0] ?? null),
  )
  check(
    busySamples.length > 0 && busySamples.every(sample => sample.playerProgress === 0),
    '⑤播放器在忙态期间不再覆盖第二条导出进度',
  )

  const idleAfterSecond = await exportButton.evaluate((el) => ({
    busy: el.dataset.exportBusy,
    disabled: el.disabled === true,
    label: el.getAttribute('aria-label'),
    text: el.querySelector('[data-shell-export-text]')?.textContent,
  }))
  check(
    idleAfterSecond.busy === 'false' && !idleAfterSecond.disabled
      && idleAfterSecond.label === IDLE_LABEL && idleAfterSecond.text === IDLE_LABEL,
    '④二次导出结束后按钮恢复「导出 MP4」可点态',
    JSON.stringify(idleAfterSecond),
  )
  await screenshotSettled(win, { path: path.join(shotsDir, '04-second-export-complete.png') })

  // ── ⑥ 刚好放得下的那个宽度：忙什么都不许改按钮的宽 ─────────────────────────────────────────
  await app.close()
  app = null
  for (const locale of ['zh-CN', 'en']) await widthHolds(locale)

  console.log(`\n证据 ${evidence.length} 条，取消收尾耗时 ${cancelSettledMs}ms，截图在 ${shotsDir}`)
} finally {
  if (app) await app.close().catch(() => {})
  cleanupTestTemp(tempRoot)
}
