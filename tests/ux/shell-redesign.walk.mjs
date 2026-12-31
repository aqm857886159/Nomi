// 外壳重设计验收截图走查（设计卡 docs/plan/2026-10-08-shell-redesign.md「拍板稿对账」；零额度：只播种已有结果，不触发任何生成）。
// 真 Electron、窗口挪到屏幕外、隔离 profile（userData / 设置 / 项目库都在临时目录），生产构建，没有样张开关。
// 顶栏 Nomi 入口「处理中 / 出错 / 等你确认 N」三态用 E2E 桥写进入口读的那份角标投影（NomiEntryTopbar 板 2026-11-22 取代右下小球）——
// 那份投影平时由 ProjectAgentResidentShell 写；这里不跑真 Agent，见设计卡 unverified。
//
// 用法：pnpm run build && node tests/ux/shell-redesign.walk.mjs <输出目录>
//   环境：WALK_LOCALE=zh-CN|en  WALK_SCHEME=light|dark  WALK_SIZE=1280x800|1000x700|1440x900
//         WALK_SHOTS=逗号分隔的屏名（缺省全拍）：library-empty,library,main,canvas-agent,creation-doc,
//         chrome-assets,chrome-rail-collapsed,chrome-entry-running,chrome-entry-failed,chrome-entry-pending,preview-catalog,
//         persona（Agent 形象：顶栏入口上五副长相 + 未读 + 胶囊 + 减弱动效裁图，及动效断言）
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, DEFAULT_TIMEOUT_MS, screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { addCanvasNodeFromRail } from './_canvasRail.mjs'
import { findCanvasBlankPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { walkAgentPersona } from './_agentPersonaWalk.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CANVAS_ADD_BAR, CANVAS_NAV_STACK, CANVAS_ADD_MORE_MENU, CANVAS_ZOOM_BAR, canvasAddMoreMenu, canvasZoomSlider,
  AGENT_PANEL, NOMI_ENTRY, NOMI_ENTRY_COLLAPSED, backToLibrary, canvasAddBar, canvasFitView, canvasFitViewButton, canvasToggleFrameTool, canvasViewOption, canvasZoomPercent, canvasZoomStep,
  closeCanvasViewOptions, openCanvasViewOptions, openRailDrawer, openShellHelp, canvasResetView, canvasSetZoomPercent,
} from './_shell.mjs'
import { CANVAS_PANEL, COMPOSER_INPUT, clearComposerText, expectComposerFocused, expectComposerText } from './agent-runtime-walk-support.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(here, 'shots/shell-redesign')
fs.mkdirSync(outDir, { recursive: true })
const locale = process.env.WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const scheme = process.env.WALK_SCHEME === 'dark' ? 'dark' : 'light'
const [width, height] = (process.env.WALK_SIZE || '1280x800').split('x').map(Number)
const wanted = process.env.WALK_SHOTS ? new Set(process.env.WALK_SHOTS.split(',').map((value) => value.trim())) : null
const want = (id) => !wanted || wanted.has(id)
const zh = locale !== 'en'
const T = (a, b) => (zh ? a : b)
const tail = `${zh ? 'zh' : 'en'}-${scheme}-${width}`
const shotPath = (name) => path.join(outDir, `${name}-${tail}.png`)

const art = (from, to, w = 320, h = 180) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * 0.66}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.15}" fill="rgba(255,235,192,.28)"/><path d="M0 ${h * 0.78} Q ${w * 0.28} ${h * 0.58}, ${w * 0.54} ${h * 0.78} T ${w} ${h * 0.7} V ${h} H0Z" fill="rgba(16,20,27,.42)"/></svg>`)

function seedProjects(projectsDir) {
  const projectId = 'shell-redesign'
  const projectRoot = path.join(projectsDir, projectId)
  // 项目文件住在 .nomi 里（0.8.1 起）。放在文件夹根上的是更早的老项目，点开过一次才搬进来，搬之前改不了名。
  fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
  const designId = 'design-rain'
  const documentId = 'doc-rain'
  const shots = [
    T('远景，雨后便利店门口，林薇站在雨棚边', 'Wide shot, Lin Wei by the store awning after rain'),
    T('近景，林薇侧脸，水珠沿发梢滑下', 'Close-up, Lin Wei in profile, droplets run from her hair'),
    T('低机位，怀表落在积水里，车灯扫过', 'Low angle, a pocket watch in a puddle as headlights sweep'),
    T('俯拍，霓虹与湿漉漉的车道', 'Top down, neon over the wet lanes'),
    T('中景，林薇转身看向后门', 'Medium shot, Lin Wei turns to the back door'),
    T('特写，手指收紧表链', 'Insert, fingers tighten around the chain'),
  ]
  const tones = [['#384d67', '#111827'], ['#704b45', '#201312'], ['#5d526f', '#1b1726'], ['#506a63', '#162622'], ['#87613e', '#2b1c12'], ['#476274', '#121c26']]
  const titles = zh ? ['雨棚', '侧脸', '怀表', '车道', '转身', '表链'] : ['Awning', 'Profile', 'Watch', 'Lanes', 'Turn', 'Chain']
  const nodes = shots.map((prompt, index) => ({
    id: `shot-${index + 1}`, kind: 'image', title: titles[index], prompt, categoryId: 'shots', shotIndex: index + 1,
    position: { x: 80 + (index % 3) * 420, y: 120 + Math.floor(index / 3) * 360 }, size: { width: 360, height: 203 },
    status: index === 3 ? 'idle' : 'success',
    meta: { storyboardDesignId: designId, shotId: `s${index + 1}`, modelKey: 'gpt-image-2', modelVendor: 'apimart', aspect_ratio: '16:9' },
    ...(index === 3 ? {} : { result: { id: `r${index + 1}`, type: 'image', url: art(...tones[index]), createdAt: index + 1 } }),
  }))
  const design = {
    id: designId, documentId, title: T('雨夜便利店', 'Rainy convenience store'), committed: true, status: 'draft', createdAt: 1, updatedAt: 1, sourceDocumentUpdatedAt: 1,
    plan: { title: T('雨夜便利店', 'Rainy convenience store'), aspectRatio: '16:9', anchors: [], shots: shots.map((prompt, index) => ({ shotId: `s${index + 1}`, index: index + 1, shotKind: 'image', durationSec: 3, anchorIds: [], prompt })) },
  }
  const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  const project = {
    id: projectId, name: T('雨夜来信', 'Rain letter'), version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1,
    lastKnownRootPath: projectRoot,
    payload: {
      workbenchDocuments: [{
        id: documentId, version: 1, title: T('剧本', 'Script'), updatedAt: 1,
        contentJson: { type: 'doc', content: [
          paragraph(T('雨停了，便利店的灯还亮着。林薇站在雨棚下，手里攥着一块旧怀表。', 'The rain has stopped; the store lights are still on. Lin Wei stands under the awning holding an old pocket watch.')),
          paragraph(T('一辆车慢慢驶过，车灯扫过积水，表盘上的指针停在三点十分。', 'A car rolls past; its headlights sweep the puddles. The watch hands are stuck at ten past three.')),
        ] },
      }],
      activeDocumentId: documentId,
      timeline: null,
      generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [] },
      storyboardDesignsByDocumentId: { [documentId]: [design] },
    },
  }
  fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), JSON.stringify(project, null, 2))
  const otherRoot = path.join(projectsDir, 'shell-redesign-other')
  fs.mkdirSync(path.join(otherRoot, '.nomi'), { recursive: true })
  fs.writeFileSync(path.join(otherRoot, '.nomi', 'project.json'), JSON.stringify({ id: 'shell-redesign-other', name: T('天台', 'Rooftop'), version: 2, createdAt: 0, updatedAt: 0, savedAt: 0, revision: 1, lastKnownRootPath: otherRoot, payload: { workbenchDocuments: [], timeline: null, generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] } } }, null, 2))
  return project
}

const measures = {}
const shotsTaken = []

async function launch(label, projectsDir, root) {
  return launchNomiApp({
    name: `shell-redesign-${label}-${tail}`,
    tempRoot: root,
    projectsDir,
    timeout: 300000,
    settleMs: 1200,
    viewportSize: { width, height },
    mainRequire: [path.join(here, '_quietWalk.cjs')],
    initialLocalStorage: {
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
      'nomi-color-scheme': scheme,
      'nomi:locale:v1': locale,
      __nomiE2E: '1',
    },
  })
}

async function box(win, selector) {
  return win.evaluate((sel) => {
    const element = document.querySelector(sel)
    if (!element) return null
    const rect = element.getBoundingClientRect()
    return { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) }
  }, selector)
}

async function shoot(win, name) {
  if (!want(name)) return
  await win.waitForTimeout(400)
  const file = shotPath(name)
  await screenshotSettled(win, { path: file })
  shotsTaken.push(path.basename(file))
}

// ── 1. 空项目库（LibraryEmpty 板）──
if (want('library-empty')) {
  const root = makeTempDir('nomi-shell-redesign-empty-')
  const projectsDir = path.join(root, 'projects')
  fs.mkdirSync(projectsDir, { recursive: true })
  let close
  try {
    const launched = await launch('empty', projectsDir, root)
    close = launched.close
    const win = launched.win
    await expect(win.locator('[data-shell-topbar]'), '空项目库没有 44px 顶栏').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await expect(win.locator('[data-library-first-run]'), '空项目库没有第一屏').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    measures.libraryEmpty = { topbar: await box(win, '[data-shell-topbar]'), rail: await box(win, '[data-shell-rail]') }
    await shoot(win, 'library-empty')
  } finally {
    await close?.().catch(() => {})
    cleanupTestTemp(root)
  }
}

// ── 2. 有项目的一轮 ──
const root = makeTempDir('nomi-shell-redesign-')
const projectsDir = path.join(root, 'projects')
fs.mkdirSync(projectsDir, { recursive: true })
const project = seedProjects(projectsDir)
let close
try {
  const launched = await launch('full', projectsDir, root)
  close = launched.close
  const win = launched.win
  const card = win.locator('[data-project-card]', { hasText: project.name }).first()
  await expect(card, '项目卡没有出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  measures.library = { topbar: await box(win, '[data-shell-topbar]'), main: await box(win, '.nomi-library-page__main') }
  await shoot(win, 'library')

  // 功能全表 #47（#1136 验收复核）：项目卡的删除入口、行内改名、打开项目文件夹，在新项目库页原样可用。
  if (want('check-parity')) {
    // 按身份定位（改名时名字变成输入框的值，按文字找会丢）。
    const other = win.locator('[data-project-card][data-project-id="shell-redesign-other"]')
    await other.hover()
    // 板 Library：library.card.delete（卡片上的删除钮）+ library.delete.confirm（确认框正文）。名字和正文都从词典读，不在走查里另抄一份原话。
    const deleteName = uiText(locale, 'library.deleteNamedProject').replace('{{name}}', T('天台', 'Rooftop'))
    await clickOrFail(other.getByRole('button', { name: deleteName, exact: false }).first(), '#47 项目卡悬停出删除钮 · board:Library/library.card.delete')
    const confirmCancel = win.locator('[data-confirm-dialog-cancel]').first()
    await expect(confirmCancel, '#47 删除要先出确认卡').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    // ⑭ 起确认框说「移到这台电脑的回收站 / 废纸篓、可还原」：正文 = 词典里的那句。只看、不点「删除」——走查不往真回收站里放东西。
    const trashBin = uiText(locale, { win32: 'studio.trashBinWindows', darwin: 'studio.trashBinMac' }[process.platform] ?? 'studio.trashBinLinux')
    const deleteMessage = uiText(locale, 'studio.deleteProjectMessage').replaceAll('{{name}}', T('天台', 'Rooftop')).replaceAll('{{bin}}', trashBin)
    await expect(win.locator('[data-confirm-dialog-surface]').first(), '#47 删除确认框正文不是词典里那句（回收站叫法 / 还原说明） · board:Library/library.delete.confirm').toContainText(deleteMessage, { timeout: DEFAULT_TIMEOUT_MS })
    await clickOrFail(confirmCancel, '#47 确认卡取消（不真删）')
    const renameButton = other.locator('[data-project-rename]')
    await renameButton.click()
    const renameInput = other.locator('input[type="text"]').first()
    await expect(renameInput, '#47 点铅笔没进改名').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await renameInput.fill(T('天台·改名', 'Rooftop renamed'))
    await renameInput.press('Enter')
    // 按回车存完，光标有时不回到铅笔，0.26.1 修。那份修法把这里的光标检查加回来。
    await expect(other, '#47 改名没生效').toContainText(T('天台·改名', 'Rooftop renamed'), { timeout: DEFAULT_TIMEOUT_MS })
    await renameButton.press('Enter')
    await renameInput.fill(T('取消改名', 'Cancelled rename'))
    await renameInput.press('Escape')
    await expect(renameButton).toBeFocused()
    await expect(other).toContainText(T('天台·改名', 'Rooftop renamed'))
    const mainCard = win.locator('[data-project-card][data-project-id="shell-redesign"]')
    await mainCard.hover()
    await expect(mainCard.getByRole('button', { name: uiText(locale, 'library.openProjectFolder').replace('{{name}}', '').trim(), exact: false }).first(), '#48 打开项目文件夹入口不在').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    measures.parity = { ...(measures.parity ?? {}), projectCard: 'delete-confirm, rename-button, reveal-folder' }
    await shoot(win, 'check-parity-project-card')
    await win.mouse.move(5, 300)
  }

  await card.hover()
  await clickOrFail(card.getByRole('button', { name: /继续创作|Continue/ }).first(), '打开走查项目')
  await win.waitForFunction(() => /projectId=/.test(location.href), undefined, { timeout: DEFAULT_TIMEOUT_MS })
  await expect(win.locator(NOMI_ENTRY_COLLAPSED), '画布页默认不是收着（顶栏 Nomi 入口没在「收着」）').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await win.waitForTimeout(1200)

  // 回项目库再开同一个项目：收着的 Nomi 不许自己弹成浮窗。2026-10-09 评测 j5 栽过——重开项目时投影 projectAgentDockCollapsed
  // 被「关项目重置 / 开项目还原」翻了一下，误读成「有人叫回 Nomi」，浮窗盖住了节点的生成钮。
  await backToLibrary(win, { label: '回项目库再重开（收着的 Nomi 不许自己弹开）' })
  await card.hover()
  await clickOrFail(card.getByRole('button', { name: /继续创作|Continue/ }).first(), '重开走查项目')
  await win.waitForFunction(() => /projectId=/.test(location.href), undefined, { timeout: DEFAULT_TIMEOUT_MS })
  await expect(win.locator(NOMI_ENTRY_COLLAPSED), '重开项目后 Nomi 不再收着（被弹成了浮窗 / 停靠）').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await win.waitForTimeout(1200)
  const reopenedBall = await proveProbe(win.locator(NOMI_ENTRY_COLLAPSED), '重开后收着的顶栏入口在场（判面板没弹开之前先证探针活着）')
  await expectAbsent(win.locator(AGENT_PANEL), { provenBy: reopenedBall, message: '重开项目后 Agent 自己弹开了' })

  // Main 板：画布 + 顶栏 Nomi 入口 + 底边时间轴窄条
  measures.main = {
    topbar: await box(win, '[data-shell-topbar]'),
    rail: await box(win, '[data-shell-rail]'),
    canvas: await box(win, '.workbench-generation__canvas'),
    strip: await box(win, '[data-timeline-strip]'),
    nomiEntry: await box(win, NOMI_ENTRY),
  }
  await shoot(win, 'main')

  // 拍板稿 Main 板对账（用户 10-10 看真 App 指出三处没对齐）：
  //   ① 加节点条在内容区底部正中、横排；② 缩放收成「⛶ | − 100% + | ⋯」放左下，其余控件一个不丢收在 ⋯；
  //   ③ 创作 | 生成 | 预览 按整个窗口宽度居中（生成页右边那个槽不参与居中）。
  if (want('check-canvas-chrome')) {
    const rect = (selector) => win.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height, cx: b.left + b.width / 2 } }, selector)
    const windowWidth = await win.evaluate(() => document.documentElement.clientWidth)
    // ③ 居中：分段中心与窗口中心偏差 ≤ 1px；往槽里塞一个宽元素（列表线的 icon 位）之后仍然 ≤ 1px。
    const stepperBefore = await rect('[data-shell-stage-center] .nomi-stepper')
    expect(Math.abs(stepperBefore.cx - windowWidth / 2), `分段中心 ${stepperBefore.cx} 偏离窗口中心 ${windowWidth / 2}`).toBeLessThanOrEqual(1)
    await win.evaluate(() => { const slot = document.querySelector('[data-shell-view-switcher-slot]'); const probe = document.createElement('span'); probe.id = 'walk-slot-probe'; probe.style.cssText = 'display:inline-block;width:96px;height:26px;background:#888'; slot?.appendChild(probe) })
    const stepperAfter = await rect('[data-shell-stage-center] .nomi-stepper')
    const probeBox = await rect('#walk-slot-probe')
    expect(Math.abs(stepperAfter.cx - windowWidth / 2), `槽里放了东西，分段被推歪了：${stepperAfter.cx}`).toBeLessThanOrEqual(1)
    expect(probeBox.left, '槽没挂在分段右边').toBeGreaterThan(stepperAfter.right)
    await shoot(win, 'check-topbar-slot')
    await win.evaluate(() => document.getElementById('walk-slot-probe')?.remove())
    // ① 底边永远一排（#222）：画布 700 / 814 / 1100 三档，看画布（缩放条 + 帮助）和往画布加东西同一条底边、互不压住；
    //    加东西那条放得下就在正中，放不下就贴着帮助往右排。
    const browserWindow = await launched.app.browserWindow(win)
    const resizeContent = async (next) => {
      await browserWindow.evaluate((w, size) => w.setContentSize(size.width, size.height), { width: next, height })
      await win.setViewportSize({ width: next, height })
    }
    const startWidth = await win.evaluate(() => window.innerWidth)
    for (const canvasWidth of [700, 814, 1100]) {
      const current = await rect('.workbench-generation__canvas')
      await resizeContent(Math.round((await win.evaluate(() => window.innerWidth)) + canvasWidth - current.width))
      await expect.poll(async () => Math.round((await rect('.workbench-generation__canvas')).width), { message: `画布没调到 ${canvasWidth}`, timeout: DEFAULT_TIMEOUT_MS }).toBe(canvasWidth)
      const stage = await rect('.workbench-generation__canvas')
      const addBar = await rect(CANVAS_ADD_BAR)
      const zoomBar = await rect(CANVAS_ZOOM_BAR)
      const help = await rect('[data-view-option="controls-help"]')
      expect(Boolean(addBar?.width && zoomBar?.width) && !help, `${canvasWidth}: 底边缩放条与加节点条应可见且左下旧问号已删`).toBe(true)
      const buttons = await win.evaluate((bar) => [...document.querySelectorAll(`${bar} [data-add-intent]`)].map((el) => ({ intent: el.getAttribute('data-add-intent'), top: Math.round(el.getBoundingClientRect().top) })), CANVAS_ADD_BAR)
      expect(buttons.map((b) => b.intent), '常驻位：图片 视频 声音 文字 剪辑 导入').toEqual(['image', 'video', 'audio', 'text', 'clip', 'import-file'])
      expect(new Set(buttons.map((b) => b.top)).size, `${canvasWidth}: 加节点条不是一条横排`).toBe(1)
      expect(Math.abs(zoomBar.bottom - addBar.bottom), `${canvasWidth}: 两组不在同一排`).toBeLessThanOrEqual(1)
      expect(stage.bottom - addBar.bottom, `${canvasWidth}: 加节点条没贴着底`).toBeLessThanOrEqual(24)
      expect(zoomBar.left - stage.left, `${canvasWidth}: 缩放簇不在左下`).toBeLessThanOrEqual(24)
      expect(addBar.left, `${canvasWidth}: 加节点条压住缩放簇`).toBeGreaterThanOrEqual(zoomBar.right)
      const corner = await rect('[data-generation-agent-corner-slot] button')
      if (corner) {
        const fits = stage.right - 12 - corner.width >= addBar.right + 8
        expect(Math.abs(corner.bottom - (fits ? stage.bottom : addBar.top - 8)), `${canvasWidth}: Nomi 未按右侧空当落位`).toBeLessThanOrEqual(1)
        expect(corner.left >= addBar.right + 8 || corner.bottom <= addBar.top - 8, `${canvasWidth}: 加节点条压住右下角的 Nomi`).toBe(true)
      }
      const stageCenter = stage.left + stage.width / 2
      if (stageCenter - addBar.width / 2 >= zoomBar.right + 8) expect(Math.abs(addBar.cx - stageCenter), `${canvasWidth}: 放得下却没在正中`).toBeLessThanOrEqual(2)
      else expect(Math.abs(addBar.left - zoomBar.right - 8), `${canvasWidth}: 放不下时没贴着缩放簇`).toBeLessThanOrEqual(1)
      measures.bottomRow = { ...(measures.bottomRow ?? {}), [canvasWidth]: { zoomBar: [zoomBar.left, zoomBar.right], addBar: [addBar.left, addBar.right], corner: corner ? [corner.left, corner.right] : null } }
      await shoot(win, 'check-canvas-chrome')
    }
    await resizeContent(startWidth)
    const stage = await rect('.workbench-generation__canvas')
    const addBar = await rect(CANVAS_ADD_BAR)
    const zoomBar = await rect(CANVAS_ZOOM_BAR)
    const zoomBefore = await canvasZoomPercent(win)
    await canvasZoomStep(win, 'in')
    await expect.poll(() => canvasZoomPercent(win), { message: '点 + 没放大', timeout: DEFAULT_TIMEOUT_MS }).toBeGreaterThan(zoomBefore)
    await canvasZoomStep(win, 'out')
    for (const option of ['minimap', 'tidy', 'frame-tool', 'fit-view']) {
      await expect(canvasViewOption(win, option), `1 键导航少了「${option}」`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    }
    await expect(win.locator('[data-shell-help]').first(), '顶栏右上少了「？」帮助入口').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await openCanvasViewOptions(win)
    for (const option of ['fit-view', 'reset-view', 'zoom-50', 'zoom-200']) {
      await expect(win.locator(`[data-canvas-view-options] [data-view-option="${option}"]`).first(), `缩放浮层里少了「${option}」`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    }
    await expect(win.locator('[data-canvas-view-options] input[type="range"]'), '缩放浮层里少了缩放滑块').toBeVisible()
    await shoot(win, 'check-canvas-view-options')
    await closeCanvasViewOptions(win)
    await canvasSetZoomPercent(win, 60)
    await expect.poll(() => canvasZoomPercent(win), { message: '滑块没把缩放调到 60%', timeout: DEFAULT_TIMEOUT_MS }).toBe(60)
    await canvasResetView(win)
    await expect.poll(() => canvasZoomPercent(win), { message: '重置视图没回到 100%', timeout: DEFAULT_TIMEOUT_MS }).toBe(100)
    // 滑块值也要是 100（deconstruction 走查用同一组出口读它；那条走查在本机停在更早一步，这里先证出口可用）。
    await expect(await canvasZoomSlider(win), '重置后缩放浮层里的滑块不是 100').toHaveValue('100')
    await closeCanvasViewOptions(win)
    await canvasToggleFrameTool(win)
    await expect(canvasViewOption(win, 'frame-tool'), '画框没进入就绪态').toHaveAttribute('aria-pressed', 'true')
    await canvasToggleFrameTool(win)
    // 「+」：空间一组（导演台 / 3D 模型 / 全景 / 白板），向上展开。
    await canvasAddBar(win).locator('[data-canvas-add-more="true"]').click()
    const moreMenu = canvasAddMoreMenu(win)
    await expect(moreMenu, '「+」没展开空间一组').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    expect(await moreMenu.locator('[data-node-kind]').evaluateAll((els) => els.map((el) => el.getAttribute('data-node-kind'))), '「+」里的分法').toEqual(['director', 'model3d', 'panorama', 'whiteboard'])
    const menuBox = await rect(CANVAS_ADD_MORE_MENU)
    expect(menuBox.bottom, '「+」菜单没往上展开').toBeLessThanOrEqual(addBar.top)
    await shoot(win, 'check-canvas-add-more')
    await win.keyboard.press('Escape')
    await expect(canvasFitViewButton(win), '适应视图钮不在').toBeVisible()
    // 生成框永远在外框控件之上（协调会话 10-10 验收规则）：适应视图后选中底行的节点，生成框与加节点条 / 缩放簇相交的地方，
    // 最顶层必须是生成框。相交面积为 0 不算过——那说明复现场景没了、断言空转。
    await canvasFitViewButton(win).click()
    // 适应视图是动画：等视口停稳再选节点、再量（夜跑 2026-12-17 红在量得太早，面积 0/0）。
    await waitForCanvasViewportSettled(win)
    await expect.poll(async () => win.evaluate(() => document.querySelectorAll('.generation-canvas-v2-node').length), { message: '画布上没有节点', timeout: DEFAULT_TIMEOUT_MS }).toBeGreaterThan(3)
    const lowNode = await win.evaluate(() => {
      const cards = [...document.querySelectorAll('.generation-canvas-v2-node')].map((el) => { const b = el.getBoundingClientRect(); return { id: el.getAttribute('data-node-id'), left: b.left, top: b.top } })
      cards.sort((a, b) => b.top - a.top || a.left - b.left)
      return cards[0]
    })
    await win.mouse.click(lowNode.left + 10, lowNode.top + 10)
    const composerSelector = '.generation-canvas-v2-node__composer'
    await expect(win.locator(composerSelector).first(), '选中底行节点后没有生成框').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const measureOverlaps = () => win.evaluate(({ composerSel, docks }) => {
      const composer = document.querySelector(composerSel)
      const c = composer.getBoundingClientRect()
      return docks.map((sel) => {
        const dock = document.querySelector(sel)
        const d = dock.getBoundingClientRect()
        const left = Math.max(c.left, d.left); const right = Math.min(c.right, d.right)
        const top = Math.max(c.top, d.top); const bottom = Math.min(c.bottom, d.bottom)
        if (right - left < 1 || bottom - top < 1) return { sel, area: 0 }
        const x = (left + right) / 2; const y = (top + bottom) / 2
        const hit = document.elementFromPoint(x, y)
        return { sel, area: (right - left) * (bottom - top), x: Math.round(x), y: Math.round(y), inComposer: !!hit?.closest(composerSel), hit: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 60)}` : null }
      })
    }, { composerSel: composerSelector, docks: [CANVAS_ADD_BAR, CANVAS_ZOOM_BAR] })
    // 外框控件的裁剪按帧更新：若 fitView 留够了底部安全余量使默认位置未相交，先平移视口让生成框正压在加节点条上，拒绝断言空转。
    await waitForCanvasViewportSettled(win)
    if ((await measureOverlaps()).every((o) => o.area === 0)) {
      const panForOverlap = await findCanvasBlankPoint(win)
      expect(panForOverlap, '找不到画布空白处，没法把生成框移到外框控件上方验证遮挡').not.toBeNull()
      const cBox = await rect(composerSelector)
      const dBox = await rect(CANVAS_ADD_BAR)
      const dx = Math.round(dBox.cx - cBox.cx)
      const dy = Math.round((dBox.top + dBox.bottom) / 2 - (cBox.top + cBox.bottom) / 2)
      await win.mouse.move(panForOverlap.x, panForOverlap.y)
      await win.mouse.down()
      await win.mouse.move(panForOverlap.x + dx, panForOverlap.y + dy, { steps: 10 })
      await win.mouse.up()
      await waitForCanvasViewportSettled(win)
    }
    // 一次 poll 里同时要求：量到真实相交（面积 > 0 的外框控件至少一个）且这些相交处最顶层都是生成框。面积全为 0 不放行，红在「没量到」；
    // 判据与后面的断言用同一份最后一次的样本，不再另量。
    let overlaps = []
    try {
      await expect.poll(async () => {
        overlaps = await measureOverlaps()
        const hit = overlaps.filter((o) => o.area > 0)
        return hit.length > 0 && hit.every((o) => o.inComposer)
      }, { timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
    } catch (error) {
      // 红在哪一步说清：面积全 0 = 没量到（断言空转）；量到了却不是生成框 = 遮挡真坏。样本是 poll 里最后一次量的。
      throw new Error(`${overlaps.some((o) => o.area > 0) ? '生成框与外框控件相交处最顶层始终不是生成框' : '视口静止后没量到生成框与任何外框控件的相交面积（没量到，断言空转）'}：${JSON.stringify(overlaps)}`, { cause: error })
    }
    for (const o of overlaps.filter((x) => x.area > 0)) expect(o.inComposer, `生成框与 ${o.sel} 相交处（${o.x},${o.y}）最顶层是 ${o.hit}，不是生成框`).toBe(true)
    await shoot(win, 'check-composer-over-docks')
    // 静止时不再每帧量：给两块外框控件的 getBoundingClientRect 装计数器，选中状态下静置 600ms 必须是 0 次；
    // 然后平移一下视口，必须量到（证明计数器和触发都是活的），且平移后相交处仍是生成框。
    await win.evaluate(({ sels }) => {
      const original = Element.prototype.getBoundingClientRect
      window.__dockRectCalls = 0
      Element.prototype.getBoundingClientRect = function patched(...args) {
        if (sels.some((sel) => this.matches(sel))) window.__dockRectCalls += 1
        return original.apply(this, args)
      }
      window.__restoreRect = () => { Element.prototype.getBoundingClientRect = original }
    }, { sels: [CANVAS_ADD_BAR, CANVAS_NAV_STACK] })
    await win.waitForTimeout(150)
    await win.evaluate(() => { window.__dockRectCalls = 0 })
    await win.waitForTimeout(600)
    const idleCalls = await win.evaluate(() => window.__dockRectCalls)
    expect(idleCalls, `选中节点静置 600ms，外框控件仍被量了 ${idleCalls} 次（应为 0：只在事件触发时量）`).toBe(0)
    const blank = await findCanvasBlankPoint(win)
    expect(blank, '找不到画布空白处，没法平移验证触发').not.toBeNull()
    await win.mouse.move(blank.x, blank.y)
    await win.mouse.wheel(0, 40)
    await expect.poll(() => win.evaluate(() => window.__dockRectCalls), { message: '平移视口后外框控件没被重新量（触发断了）', timeout: DEFAULT_TIMEOUT_MS }).toBeGreaterThan(0)
    await win.evaluate(() => window.__restoreRect())
    await expect.poll(async () => (await measureOverlaps()).every((o) => o.area === 0 || o.inComposer), { message: '平移后生成框与外框控件相交处最顶层不是生成框', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
    measures.canvasChrome = { ...measures.canvasChrome, composerOverlaps: overlaps }
    measures.canvasChrome = { ...measures.canvasChrome, stepperCenter: stepperBefore.cx, windowCenter: windowWidth / 2, addBar, zoomBar, stage }
  }

  // Chrome 板：顶栏 Nomi 入口三态（显示态注入，见文件头）。脸的状态不算待确认（等你确认时脸照常、另出胶囊 / 角标，NomiEntryTopbar 板 B5）。
  const setBadge = (status, pending, unread = 0) => win.evaluate(([s, n, u]) => window.__nomiResidentActivityStore?.getState().setResidentDockBadge(s, s === 'needs-confirm' ? 'idle' : s, n, u), [status, pending, unread])
  for (const [name, status, pending] of [['chrome-entry-running', 'running', 0], ['chrome-entry-failed', 'failed', 0], ['chrome-entry-pending', 'needs-confirm', 2]]) {
    if (!want(name)) continue
    await setBadge(status, pending)
    const wanted = status === 'needs-confirm' ? `${NOMI_ENTRY}[data-shape="toggle"][data-status="needs-confirm"][data-pending="2"]` : `${NOMI_ENTRY}[data-status="${status}"]`
    await expect(win.locator(wanted), `顶栏 Nomi 入口没有进入 ${status}`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await expect(win.locator(`[data-shell-agent-collapsed-capsule][data-status="${status}"]`), `右下收起胶囊没有进入 ${status}`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await shoot(win, name)
  }
  // 未读点（10-08 协调拍板：旧顶栏角标的未读数不能丢）：空闲 + 3 条未读 = 右上强调色小点，悬停 / 读屏那句带「3 条新消息」。
  if (want('chrome-entry-unread')) {
    await setBadge('idle', 0, 3)
    const unreadEntry = win.locator(`${NOMI_ENTRY}[data-status="unread"]`)
    await expect(unreadEntry, '顶栏 Nomi 入口没有接住未读').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const unreadDot = unreadEntry.locator('[data-nomi-entry-dot="unread"]')
    await expect(unreadDot, '有未读却没冒点').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const unreadDotProof = await proveProbe(unreadDot, '未读时顶栏入口挂着 unread 点')
    await expect(unreadEntry, '悬停 / 读屏那句没说有几条新消息').toHaveAttribute('aria-label', zh ? /3 条新消息/ : /New messages: 3/)
    await shoot(win, 'chrome-entry-unread')
    // 等你确认优先（#1773 D7）：同时在时顶栏开关与右下胶囊均显示 needs-confirm，不叠未读点。
    await setBadge('needs-confirm', 1, 4)
    await expect(win.locator(`${NOMI_ENTRY}[data-status="needs-confirm"] [data-nomi-entry-dot="needs-confirm"]`), '等你确认没有压过未读').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await expect(win.locator('[data-shell-agent-collapsed-capsule][data-status="needs-confirm"]'), '右下胶囊没有进入等你确认态').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await expectAbsent(win.locator(`${NOMI_ENTRY} [data-nomi-entry-dot="unread"]`), { provenBy: unreadDotProof, message: '等你确认时还叠了未读点' })
  }
  await setBadge('idle', 0)

  // AgentPersona 板（2026-10-27 形象拍板）：五副长相 + 未读点逐格量、裁图对样张；只换脸不换行为；空闲不动、减弱动效（_agentPersonaWalk.mjs）。
  if (want('persona')) {
    measures.persona = await walkAgentPersona(win, { locale, zh, scheme, shotPath, setBadge, onShot: (file) => shotsTaken.push(path.basename(file)) })
    await setBadge('idle', 0)
  }

  // 事实测量（协调 10-08 问）：靠底节点的生成框和底边时间轴窄条重叠多少像素。
  // 新外壳里窄条是画布下面独立的一格，画布元素到窄条顶边为止；生成框伸出画布下沿的部分被画布裁掉，不会画到窄条上。
  if (want('check-bottom-composer')) {
    const rects = () => win.evaluate(() => {
      const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), h: Math.round(b.height) } }
      const composer = [...document.querySelectorAll('[data-composer-host="node"], [data-composer-host]')].find((el) => el.getClientRects().length > 0 && el.closest('.workbench-generation__canvas'))
      const node = document.querySelector('.react-flow__node[data-id="shot-5"]')
      const strip = document.querySelector('[data-timeline-strip]')
      const canvas = document.querySelector('.workbench-generation__canvas')
      const cr = r(composer); const sr = r(strip); const cv = r(canvas)
      // 视觉上压到窄条的像素 = 生成框可见部分（被画布裁剪后）与窄条的交叠；被藏在画布下沿以下的像素另记。
      const visibleBottom = cr && cv ? Math.min(cr.bottom, cv.bottom) : null
      return {
        node: r(node), composer: cr, strip: sr, canvas: cv,
        overlapWithStripPx: cr && sr ? Math.max(0, Math.min(visibleBottom, sr.bottom) - Math.max(cr.top, sr.top)) : null,
        hiddenBelowCanvasPx: cr && cv ? Math.max(0, cr.bottom - cv.bottom) : null,
      }
    })
    await clickOrFail(win.locator('.react-flow__node[data-id="shot-5"]'), '选中第 5 镜（下排）')
    await expect(win.locator('.workbench-generation__canvas [data-composer-host]').first(), '选中后生成框没出来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await win.waitForTimeout(400)
    const asIs = await rects()
    // 把这镜拖到靠底：节点下沿离窄条 24px（左键拖空白处平移画布）。
    const dy = (asIs.canvas?.bottom ?? 0) - (asIs.node?.bottom ?? 0) - 24
    const from = { x: (asIs.canvas?.left ?? 0) + 330, y: (asIs.canvas?.top ?? 0) + 40 }
    await win.mouse.move(from.x, from.y)
    await win.mouse.down()
    await win.mouse.move(from.x, from.y + dy, { steps: 10 })
    await win.mouse.up()
    await win.waitForTimeout(500)
    const nearBottom = await rects()
    measures.bottomComposer = { asIs, nearBottom }
    expect(nearBottom.overlapWithStripPx ?? 0, '生成框画到了时间轴窄条上').toBe(0)
    await shoot(win, 'check-bottom-composer')
    await win.keyboard.press('Escape')
  }

  // UxU1AgentTopbar / CanvasAgent 板：生成页点顶栏 Nomi 入口默认右侧停靠，可一键切紧凑小窗再切回停靠
  if (want('canvas-agent') || want('chrome-assets') || want('chrome-rail-collapsed')) {
    await clickOrFail(win.locator(NOMI_ENTRY_COLLAPSED), '点顶栏 Nomi 入口打开右侧停靠面板')
    await expect(win.locator('[data-shell-agent-layer][data-agent-form="dock"]'), '右侧停靠没有打开').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    await expectComposerFocused(win, CANVAS_PANEL, '点顶栏入口打开后焦点不在 Agent 输入框', stationTimeout())
    await clickOrFail(win.locator(`${AGENT_PANEL} [data-agent-form-to="float"]`).first(), '停靠切到小窗')
    await expect(win.locator('[data-agent-float="generation"] [data-v4-panel]'), '浮窗没有打开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await win.waitForTimeout(700)
    measures.float = await box(win, '[data-agent-float="generation"]')
    await shoot(win, 'canvas-agent')
    await clickOrFail(win.locator(`${AGENT_PANEL} [data-agent-form-to="dock"]`).first(), '小窗切回停靠')
    await clickOrFail(win.locator('[data-agent-form-to="collapse"]').first(), '面板收起（入口回到顶栏）')

    // Chrome 板：素材抽屉
    await clickOrFail(win.locator('[data-shell-rail-item="assets"]'), '点左栏素材')
    await expect(win.locator('[data-shell-drawer="assets"]'), '素材抽屉没打开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await win.waitForTimeout(600)
    measures.assetDrawer = await box(win, '[data-shell-drawer="assets"]')
    await shoot(win, 'chrome-assets')
    await win.keyboard.press('Escape')
    await win.waitForTimeout(300)

    // Chrome 板：左栏收起
    await clickOrFail(win.locator('[data-shell-rail-collapse]'), '#rail 收起')
    await expect(win.locator('[data-shell-rail-expand]'), '收起后顶栏没有「展开左栏」').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await shoot(win, 'chrome-rail-collapsed')
    await clickOrFail(win.locator('[data-shell-rail-expand]'), '#rail 展开')
  }

  // 协调裁决第 11 项：抽屉右边缘拖宽（键盘同一个把手：→ 每次 +16，宽度记在 shellLayoutStore）。
  if (want('check-drawer-resize')) {
    await clickOrFail(win.locator('[data-shell-rail-item="assets"]'), '点左栏素材（量拖宽）')
    await expect(win.locator('[data-shell-drawer="assets"]'), '素材抽屉没打开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await win.waitForTimeout(400)
    const before = await box(win, '[data-shell-drawer="assets"]')
    const handle = win.locator('[data-shell-drawer-resize]')
    const grip = await handle.boundingBox()
    if (!grip) throw new Error('抽屉右缘没有拖宽把手')
    await win.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await win.mouse.down()
    await win.mouse.move(grip.x + grip.width / 2 + 80, grip.y + grip.height / 2, { steps: 8 })
    await win.mouse.up()
    await win.waitForTimeout(400)
    const after = await box(win, '[data-shell-drawer="assets"]')
    measures.drawerResize = { before: before?.w, after: after?.w }
    expect((after?.w ?? 0) - (before?.w ?? 0), '拖抽屉右缘 80px，抽屉没变宽').toBeGreaterThan(60)
    await shoot(win, 'check-drawer-resize')
    await win.keyboard.press('Escape')
    await win.waitForTimeout(300)
  }

  // 协调裁决第 37 项：Mod+J 打开 Agent 并聚焦输入框；Mod+\ 收起 / 展开 Nomi（收着时打开到上次选的摆法，和点顶栏 Nomi 入口同一个动作；2026-11-15 改，不再是选停靠）。
  if (want('check-shortcuts')) {
    await expect(win.locator(NOMI_ENTRY_COLLAPSED), '快捷键前 Nomi 应是收着').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await win.locator('.workbench-generation__canvas').click({ position: { x: 500, y: 60 } })
    await win.keyboard.press('ControlOrMeta+J')
    await expect(win.locator('[data-shell-agent-layer][data-agent-form="dock"]'), 'Mod+J 没有打开右侧停靠 Agent').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    await expectComposerFocused(win, CANVAS_PANEL, 'Mod+J 打开后焦点不在 Agent 输入框', stationTimeout())
    // 用户按完 Mod+J 直接打字：字得落进输入框（键盘打，不经输入框的 locator——那会先替它点一下）。
    const input = win.locator(`${CANVAS_PANEL} ${COMPOSER_INPUT}`)
    const typed = T('把第三镜的光调暗一点', 'Dim the light on shot three')
    await win.keyboard.type(typed)
    await expectComposerText(input, typed, 'Mod+J 后直接打字，字没进 Agent 输入框')
    await shoot(win, 'check-mod-j')
    // 已经开着再按一次：不重开、不丢字，焦点还在输入框里。
    await win.keyboard.press('ControlOrMeta+J')
    await expectComposerFocused(win, CANVAS_PANEL, '开着时再按 Mod+J，焦点离开了 Agent 输入框', stationTimeout())
    await expectComposerText(input, typed, '开着时再按 Mod+J，输入框里的字变了')
    await clearComposerText(input)
    await win.keyboard.press('Control+\\')
    await expect(win.locator(NOMI_ENTRY_COLLAPSED), 'Ctrl+\\ 没把面板收起').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const entryProof = await proveProbe(win.locator(NOMI_ENTRY), '再展开前顶栏 Nomi 入口确实在')
    await win.keyboard.press('Control+\\')
    // 上次选的是停靠：展开回到停靠。
    await expect(win.locator('[data-shell-agent-layer][data-agent-form="dock"]'), 'Ctrl+\\ 没把收着的 Nomi 展开回上次选的停靠').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    await expectAbsent(win.locator(NOMI_ENTRY_COLLAPSED), { provenBy: entryProof, message: '展开后顶栏入口还是「收着」' })
    await shoot(win, 'check-mod-backslash-reopen')
    await win.keyboard.press('Control+\\')
    await expect(win.locator(NOMI_ENTRY_COLLAPSED), '再按 Ctrl+\\ 没收回去').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  }

  // 协调裁决第 57 项：浮窗窄时头部按钮收进「⋯」（线程 / 历史与形态三选一都在里面）。
  if (want('check-float-compact')) {
    await win.evaluate(() => {
      window.__nomiAgentFormStore?.getState().setFloatRect('generation', { x: 600, y: 200, width: 320, height: 460 })
      window.__nomiAgentForm?.chooseAgentPlacement('generation', 'float')
    })
    await expect(win.locator('[data-agent-float="generation"] [data-v4-panel]'), '窄浮窗没有打开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const more = win.locator('[data-agent-float="generation"] [data-v4-control="more"]')
    await expect(more, '浮窗 320 宽时头部没有收进「⋯」').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await clickOrFail(more, '点「⋯」')
    await expect(win.getByRole('menuitem').first(), '「⋯」菜单没有展开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await shoot(win, 'check-float-compact')
    await win.keyboard.press('Escape')
    await win.evaluate(() => {
      window.__nomiAgentForm?.collapseAgent('generation')
    })
  }

  // CreationDoc 板：创作页 + 文稿抽屉 + 停靠 Agent
  if (want('creation-doc')) {
    await clickOrFail(win.locator('.nomi-stepper__step[data-mode="creation"]'), '切到创作')
    await expect(win.locator('[data-creation-document-switcher]'), '编辑器工具条没有文稿名 ▾').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await clickOrFail(win.locator('[data-shell-rail-item="docs"]'), '点左栏文稿')
    await expect(win.locator('[data-creation-resource-tree="true"]'), '文稿抽屉里没有文稿树').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await win.waitForTimeout(800)
    measures.creation = { drawer: await box(win, '[data-shell-drawer="docs"]'), agent: await box(win, '[data-v4-panel]') }
    await shoot(win, 'creation-doc')
    await win.keyboard.press('Escape')
  }

  // 剪辑页「目录」抽屉：镜头可拖进时间轴 / 点击追加（协调裁决第 32 项）
  if (want('preview-catalog')) {
    await clickOrFail(win.locator('.nomi-stepper__step[data-mode="preview"]'), '切到预览')
    await win.waitForTimeout(1200)
    await clickOrFail(win.locator('[data-shell-rail-item="catalog"]'), '点左栏目录')
    await expect(win.locator('[data-shell-drawer-shots]'), '剪辑页目录抽屉没有镜头格').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await win.waitForTimeout(800)
    await shoot(win, 'preview-catalog')
    // 点抽屉镜头的「加入」= 追加到时间轴末尾（原 PreviewSourcePanel「镜头」页签同一个动作）。
    if (want('check-preview-append')) {
      const clips = win.locator('[data-testid="timeline-clip"]')
      const before = await clips.count()
      await clickOrFail(win.locator('[data-shell-drawer-shots] [data-add-to-timeline]').first(), '加入抽屉里的镜头 1')
      await expect.poll(() => clips.count(), { message: '点加入后时间轴没多一段', timeout: stationTimeout() }).toBe(before + 1)
      measures.previewAppend = { before, after: await clips.count() }
      await shoot(win, 'check-preview-append')
    }
  }

  // Electron（尤其 macOS 后台 UIElement 进程）里原生拖放由系统接管，Playwright dragTo 只触发 dragstart 而不把 drop 送进 DOM（同 clip-drop-zoom.walk.mjs）：
  // 按真实屏幕坐标做 elementFromPoint 命中检查（被遮挡照样失败），由源元素真 onDragStart 写出 DataTransfer 载荷后在目标命中点派发 dragenter/dragover/drop/dragend。
  const html5Drag = async (source, target, { targetPosition, dropClientPoint } = {}) => {
    await source.scrollIntoViewIfNeeded()
    await expect.poll(async () => (await source.boundingBox())?.x ?? -1, { message: 'html5Drag：等源元素滑入视口' }).toBeGreaterThanOrEqual(0)
    if (!dropClientPoint) await target.scrollIntoViewIfNeeded()
    const sb = await source.boundingBox()
    const tb = dropClientPoint ? { x: 0, y: 0, width: 1, height: 1 } : await target.boundingBox()
    if (!sb || !tb) throw new Error('html5Drag：源或目标没有几何尺寸')
    const sx = sb.x + sb.width / 2
    const sy = sb.y + sb.height / 2
    const tx = dropClientPoint ? dropClientPoint.x : targetPosition ? tb.x + targetPosition.x : tb.x + tb.width / 2
    const ty = dropClientPoint ? dropClientPoint.y : targetPosition ? tb.y + targetPosition.y : tb.y + tb.height / 2
    await source.evaluate((el, { sx: startX, sy: startY, tx: dropX, ty: dropY }) => {
      const startHit = document.elementFromPoint(startX, startY)
      if (!startHit || (startHit !== el && !el.contains(startHit) && !startHit.contains(el))) {
        throw new Error(`html5Drag：源点 (${Math.round(startX)},${Math.round(startY)}) 被遮挡，命中 ${startHit?.tagName ?? 'null'}`)
      }
      const dt = new DataTransfer()
      el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, clientX: startX, clientY: startY, dataTransfer: dt }))
      const dropHit = document.elementFromPoint(dropX, dropY)
      if (!dropHit) throw new Error(`html5Drag：落点 (${Math.round(dropX)},${Math.round(dropY)}) 无元素`)
      for (const kind of ['dragenter', 'dragover', 'drop']) {
        dropHit.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, clientX: dropX, clientY: dropY, dataTransfer: dt }))
      }
      el.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, clientX: dropX, clientY: dropY, dataTransfer: dt }))
    }, { sx, sy, tx, ty })
  }

  // ── #1136 验收复核：其余 5 行（中文轨跑，文案按中文找）──
  if (want('check-parity') && zh) {
    const parity = measures.parity ?? (measures.parity = {})
    // #35 剪辑页布局菜单：顶栏右簇「剪辑布局」图标钮（窄于 1440 只剩图标 + ▾）。
    await clickOrFail(win.locator('.nomi-stepper__step[data-mode="preview"]'), '#35 切到剪辑页')
    await win.waitForTimeout(800)
    const layoutTitle = uiText(locale, 'timelinePreview.previewLayout.title')
    const layoutTrigger = win.locator('[data-shell-topbar]').getByRole('button', { name: layoutTitle, exact: true }).first()
    await clickOrFail(layoutTrigger, '#35 顶栏剪辑布局菜单')
    const layoutMenu = win.getByRole('menu', { name: layoutTitle, exact: true })
    await expect(layoutMenu, '#35 布局菜单没打开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await expect(layoutMenu.locator('[role="menuitemcheckbox"]').first(), '#35 面板显隐项不在').toBeVisible()
    await expect(layoutMenu.locator('[role="menuitemradio"]').first(), '#35 布局预设不在').toBeVisible()
    const panelToggles = await layoutMenu.locator('[role="menuitemcheckbox"]').count()
    const presets = await layoutMenu.locator('[role="menuitemradio"]').count()
    const defaultLayout = uiText(locale, 'timelinePreview.previewLayout.presets.default')
    const focusLayout = uiText(locale, 'timelinePreview.previewLayout.presets.focus')
    await expect(layoutMenu.getByRole('menuitemradio'), '#35 布局只有两种预设').toHaveText([defaultLayout, focusLayout])
    // 面板开关和互斥预设以外没有单独的重置命令，避免绑定另一处菜单的同名文案。
    await expect(layoutMenu.locator('[role^="menuitem"]'), '#35 只有面板开关与两项布局，无额外重置命令').toHaveCount(panelToggles + 2)
    const firstToggle = layoutMenu.locator('[role="menuitemcheckbox"]').first()
    const checkedBefore = await firstToggle.getAttribute('aria-checked')
    await clickOrFail(firstToggle, '#35 切一个面板显隐')
    await expect(firstToggle, '#35 面板显隐点了没变').not.toHaveAttribute('aria-checked', checkedBefore ?? '')
    await shoot(win, 'check-parity-layout-menu')
    await clickOrFail(layoutMenu.getByRole('menuitemradio', { name: defaultLayout, exact: true }), '#35 回到默认布局')
    parity.layoutMenu = { panelToggles, presets }

    // #44 / #45 时间轴：回生成页点窄条 ^ 展开，工具条、右键、拖播放头都在（上一步剪辑页已追加了一段）。
    await clickOrFail(win.locator('.nomi-stepper__step[data-mode="generation"]'), '#44 回生成页')
    // 时间轴有片段后可能已经是展开态（窄条只在收起时出现）；收起着就点窄条 ^ 展开。
    const strip = win.locator('[data-timeline-strip]')
    await win.waitForTimeout(600)
    if (await strip.isVisible().catch(() => false)) await clickOrFail(strip, '#44 点窄条展开时间轴')
    const panel = win.locator('.workbench-generation__timeline .workbench-timeline').first()
    await expect(panel, '#44 窄条展开后没有时间轴面板').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const toolbar = panel.locator('[data-timeline-toolbar-row]')
    const tools = await panel.locator('[data-toolbar-item]').evaluateAll((nodes) => nodes.map((node) => node.dataset.toolbarItem))
    for (const want of ['undo', 'redo', 'split', 'trim-left', 'trim-right', 'delete', 'snap', 'zoom-out', 'zoom-in', 'fit', 'more']) {
      expect(tools, `#44 时间轴工具条缺「${want}」`).toContain(want)
    }
    const clip = panel.locator('[data-testid="timeline-clip"]').first()
    await clickOrFail(clip, '#44 选中片段')
    await expect(toolbar.locator('[data-toolbar-item="delete"]'), '#44 选中片段后删除仍不可用').toBeEnabled({ timeout: DEFAULT_TIMEOUT_MS })
    await clip.click({ button: 'right' })
    const contextMenu = win.locator('[data-testid="timeline-context-menu"]')
    await expect(contextMenu, '#45 片段右键菜单没出来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const contextItems = await contextMenu.getByRole('menuitem').count()
    await shoot(win, 'check-parity-timeline')
    await win.keyboard.press('Escape')
    const playhead = panel.locator('.workbench-timeline__playhead').first()
    const before = await playhead.evaluate((node) => Math.round(node.getBoundingClientRect().left))
    const ruler = await panel.locator('.workbench-timeline__ruler-content').first().boundingBox()
    if (!ruler) throw new Error('#45 时间轴标尺不在')
    // 按住 Shift 拖（关吸附）：只有一段片段时吸附会把播放头吸回片段边，量不出「拖得动」。
    await win.keyboard.down('Shift')
    await win.mouse.move(ruler.x + 40, ruler.y + ruler.height / 2)
    await win.mouse.down()
    await win.mouse.move(ruler.x + 220, ruler.y + ruler.height / 2, { steps: 8 })
    await win.mouse.up()
    await win.keyboard.up('Shift')
    const after = await playhead.evaluate((node) => Math.round(node.getBoundingClientRect().left))
    expect(Math.abs(after - before), `#45 拖标尺播放头没动（before=${before} after=${after} ruler=${JSON.stringify(ruler)}）`).toBeGreaterThan(40)
    parity.timeline = { toolbar: tools.length, contextItems, playheadMoved: after - before }
    await clickOrFail(panel.locator('[data-timeline-collapse]').first(), '#44 收起时间轴')

    // #11 抽屉右缘拖宽：六个抽屉都能拖，关掉再开宽度还在。
    const drawerWidths = {}
    for (const item of ['docs', 'catalog', 'assets', 'flows', 'skills', 'prompts']) {
      await clickOrFail(win.locator(`[data-shell-rail-item="${item}"]`), `#11 打开 ${item} 抽屉`)
      const drawer = win.locator(`[data-shell-drawer="${item}"]`)
      await expect(drawer, `#11 ${item} 抽屉没打开`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      await win.waitForTimeout(250)
      const w0 = (await drawer.boundingBox())?.width ?? 0
      const grip = await win.locator('[data-shell-drawer-resize]').boundingBox()
      if (!grip) throw new Error(`#11 ${item} 抽屉右缘没有拖宽把手`)
      await win.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
      await win.mouse.down()
      await win.mouse.move(grip.x + grip.width / 2 + 48, grip.y + grip.height / 2, { steps: 6 })
      await win.mouse.up()
      await win.waitForTimeout(200)
      const w1 = (await drawer.boundingBox())?.width ?? 0
      await clickOrFail(win.locator(`[data-shell-rail-item="${item}"]`), `#11 关掉 ${item} 抽屉`)
      await win.waitForTimeout(300)
      await clickOrFail(win.locator(`[data-shell-rail-item="${item}"]`), `#11 再开 ${item} 抽屉`)
      await expect(drawer, `#11 ${item} 抽屉没再打开`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      await win.waitForTimeout(250)
      const w2 = (await drawer.boundingBox())?.width ?? 0
      drawerWidths[item] = { w0: Math.round(w0), w1: Math.round(w1), reopened: Math.round(w2) }
      expect(w1 - w0, `#11 ${item} 拖右缘没变宽`).toBeGreaterThan(30)
      expect(Math.abs(w2 - w1), `#11 ${item} 关掉再开宽度没记住`).toBeLessThan(2)
      await clickOrFail(win.locator(`[data-shell-rail-item="${item}"]`), `#11 收起 ${item} 抽屉`)
      await win.waitForTimeout(250)
    }
    parity.drawerWidths = drawerWidths

    // #13 目录里的拖拽：节点拖进分组、分组重排（抽屉是浮层，拖动不能被「点外面收起」打断）。
    await win.evaluate(() => {
      const store = window.__nomiCanvasStore?.getState()
      store?.createGroup('shots', '走查组甲', { nodeIds: ['shot-1'] })
      store?.createGroup('shots', '走查组乙')
    })
    await clickOrFail(win.locator('[data-shell-rail-item="catalog"]'), '#13 打开目录抽屉')
    const catalog = win.locator('[data-shell-drawer="catalog"]')
    await expect(catalog.locator('button[title="走查组乙"]'), '#13 目录里没有走查组').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const groupIds = () => win.evaluate(() => (window.__nomiCanvasStore?.getState().groups ?? []).filter((group) => group.name.startsWith('走查组')).map((group) => ({ name: group.name, nodeIds: group.nodeIds })))
    await html5Drag(catalog.locator('button[data-node-id="shot-2"]'), catalog.locator('button[title="走查组乙"]'))
    await expect.poll(async () => JSON.stringify(await groupIds()), { message: '#13 节点拖进分组没生效', timeout: stationTimeout() }).toContain('"name":"走查组乙","nodeIds":["shot-2"]')
    await expect(catalog, '#13 拖动时抽屉被「点外面收起」关掉了').toBeVisible()
    const orderBefore = (await groupIds()).map((group) => group.name).join(',')
    await html5Drag(catalog.locator('button[title="走查组乙"]'), catalog.locator('button[title="走查组甲"]'))
    await expect.poll(async () => (await groupIds()).map((group) => group.name).join(','), { message: '#13 分组重排没生效', timeout: stationTimeout() }).not.toBe(orderBefore)
    parity.catalogDnD = { groups: await groupIds() }
    await shoot(win, 'check-parity-catalog-dnd')
    await clickOrFail(win.locator('[data-shell-rail-item="catalog"]'), '#13 收起目录抽屉')

    // #16 素材文件夹：项目素材页签里新建 / 拖进 / 打开 / 删除文件夹。
    await clickOrFail(win.locator('[data-shell-rail-item="assets"]'), '#16 打开素材抽屉')
    const assets = win.locator('[data-shell-drawer="assets"]')
    await clickOrFail(assets.getByRole('tab', { name: uiText('zh-CN', 'browserAssets.projectAssets') }), '#16 切到项目素材页')
    await clickOrFail(assets.locator('button[aria-label="新建文件夹"]'), '#16 新建文件夹')
    const nameInput = assets.locator('input[aria-label="新文件夹名称"]')
    await nameInput.fill('走查文件夹')
    await nameInput.press('Enter')
    const folderTile = assets.locator('[role="button"][aria-label="打开文件夹 走查文件夹"]')
    await expect(folderTile, '#16 新建的文件夹没出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const assetTile = assets.locator('div[draggable="true"]').first()
    await expect(assetTile, '#16 项目素材里没有可拖的素材').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await html5Drag(assetTile, folderTile)
    await expect(folderTile, '#16 拖进文件夹后计数没变').toContainText('1', { timeout: stationTimeout() })
    await clickOrFail(folderTile, '#16 打开文件夹')
    const back = assets.locator('button[aria-label="返回全部项目素材"]')
    await expect(back, '#16 进文件夹后没有返回钮').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await shoot(win, 'check-parity-asset-folder')
    await clickOrFail(back, '#16 回到全部项目素材')
    await folderTile.hover()
    await clickOrFail(assets.locator('button[aria-label="删除 走查文件夹"]'), '#16 删除文件夹')
    await clickOrFail(win.locator('[data-confirm-dialog-confirm]').first(), '#16 确认删除文件夹')
    const folderProof = await proveProbe(assets.getByRole('tab', { name: uiText('zh-CN', 'browserAssets.projectAssets') }), '素材抽屉还开着（判文件夹没了之前先证探针活着）')
    await expectAbsent(folderTile, { provenBy: folderProof, message: '#16 删除后文件夹还在' })
    await expect(assets, '#16 确认卡关掉后素材抽屉被收起了').toBeVisible()
    parity.assetFolders = 'create, drag-in, open, back, delete'
    await clickOrFail(win.locator('[data-shell-rail-item="assets"]'), '#16 收起素材抽屉')
  }

  // ── #1136 重验「看不出」的行：补夹具、真点通（中文轨）──
  if (want('check-parity2') && zh) {
    const parity2 = measures.parity2 = {}
    const nodeCount = () => win.evaluate(() => window.__nomiCanvasStore?.getState().nodes.length ?? -1)
    const rectOf = (locator) => locator.evaluate((node) => { const r = node.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom) } })
    const viewport = await win.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
    await clickOrFail(win.locator('.nomi-stepper__step[data-mode="generation"]'), '回生成页')
    await win.waitForTimeout(600)

    // #2 顶栏浏览器：打开、浮层从顶栏下开始、关掉。
    await clickOrFail(win.locator('[data-shell-browser]'), '#2 顶栏 · 浏览器')
    const browser = win.locator('.nomi-browser-dialog__panel').first()
    await expect(browser, '#2 浏览器没打开').toBeVisible({ timeout: stationTimeout() })
    const browserRect = await rectOf(browser)
    expect(browserRect.top >= 44 - 1, `#2 浏览器浮层压住了顶栏（${JSON.stringify(browserRect)}）`).toBe(true)
    await clickOrFail(browser.getByRole('button', { name: uiText('zh-CN', 'browserAssets.closeBrowser') }), '#2 关掉浏览器')
    const canvasForBrowser = await proveProbe(win.locator('.workbench-generation__canvas'), '画布在（判浏览器关掉之前先证探针活着）')
    await expectAbsent(browser, { provenBy: canvasForBrowser, message: '#2 浏览器关不掉' })
    parity2.browser = browserRect

    // #6 图 35：六张教程的次序、实图和版本回看都由同一个问号入口负责。
    const helpMenu = await openShellHelp(win, '#6 右上问号')
    const tutorials = helpMenu.locator('[data-shell-help-tutorial]')
    const tutorialKeys = ['firstFilm', 'cutFilm', 'remakeFilm', 'changeArea', 'samePerson', 'makeMove']
    await expect(tutorials, '#6 教程的顺序和名称').toHaveText(tutorialKeys.map((key) => uiText('zh-CN', `appShell.help.tutorials.${key}`)))
    await expect.poll(() => tutorials.evaluateAll((buttons, expected) => buttons.length === expected && buttons.every((button) => {
      const image = button.querySelector('img')
      return image?.complete && image.naturalWidth > 0
    }), tutorialKeys.length), { message: '#6 每张教程封面都要加载完成', timeout: stationTimeout() }).toBe(true)
    const installedVersion = await win.evaluate(async () => (await window.nomiDesktop.update.appInfo()).version)
    await clickOrFail(helpMenu.locator('[data-shell-help-whats-new]'), '#6 这一版更新了什么')
    const replay = win.locator('[data-testid="whats-new-dialog"]')
    await expect(replay, '#6 回看弹窗可见').toBeVisible()
    await expect(replay, '#6 打开的确实是当前版本的亮点').toContainText(installedVersion)
    await win.keyboard.press('Escape')
    await expect(replay, '#6 关闭回看').toBeHidden()
    await expect(win.locator('.workbench-generation__canvas'), '#6 回到画布').toBeVisible()
    parity2.onboarding = { tutorials: tutorialKeys, replay: installedVersion }

    // #43 底边窄条 ^ 展开时间轴、再收回窄条。
    const strip = win.locator('[data-timeline-strip]')
    const timelinePanel = win.locator('.workbench-generation__timeline .workbench-timeline').first()
    if (await timelinePanel.isVisible().catch(() => false)) await clickOrFail(timelinePanel.locator('[data-timeline-collapse]').first(), '#43 先收起时间轴')
    await clickOrFail(strip, '#43 点窄条 ^ 展开时间轴')
    await expect(timelinePanel, '#43 窄条展开后没有时间轴面板').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await clickOrFail(timelinePanel.locator('[data-timeline-collapse]').first(), '#43 收起时间轴')
    await expect(strip, '#43 收起后窄条没回来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    parity2.timelineStrip = 'expand → collapse'

    // #39 加节点、#40 更多菜单、#42 缩放。
    const before39 = await nodeCount()
    await addCanvasNodeFromRail(win, 'image')
    await expect.poll(nodeCount, { message: '#39 左栏加图片节点没生效', timeout: stationTimeout() }).toBe(before39 + 1)
    await win.keyboard.press('Escape')
    await clickOrFail(win.locator('[data-canvas-add-more="true"]').first(), '#40 打开「更多」')
    const moreMenu = canvasAddMoreMenu(win).first()
    await expect(moreMenu, '#40 「更多」菜单没展开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const moreKinds = await moreMenu.locator('[data-node-kind]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-node-kind')))
    expect(moreKinds.includes('director'), `#40 「更多」里没有导演台（${moreKinds.join(',')}）`).toBe(true)
    await shoot(win, 'check-parity2-canvas-more')
    await win.keyboard.press('Escape')
    await win.mouse.click(700, 80)
    const scaleOf = () => win.evaluate(() => { const t = getComputedStyle(document.querySelector('.react-flow__viewport')).transform; const m = /matrix\(([^,]+)/.exec(t); return m ? Number(m[1]) : 1 })
    const scale0 = await scaleOf()
    const zoomRange = await canvasZoomSlider(win)
    await zoomRange.focus()
    for (let i = 0; i < 4; i += 1) await win.keyboard.press('ArrowRight')
    await expect.poll(scaleOf, { message: '#42 缩放滑杆没改变画布缩放', timeout: stationTimeout() }).not.toBe(scale0)
    await closeCanvasViewOptions(win)
    await clickOrFail(canvasFitViewButton(win), '#42 适应全部')
    parity2.canvas = { added: 'image', moreKinds, zoomFrom: scale0, zoomTo: await scaleOf() }

    // #14 素材拖进画布、双击全屏预览；#50 素材全屏预览不被外壳裁切。
    await clickOrFail(win.locator('[data-shell-rail-item="assets"]'), '#14 打开素材抽屉')
    const assets = win.locator('[data-shell-drawer="assets"]')
    const tile = assets.locator('div[draggable="true"]').first()
    await expect(tile, '#14 素材抽屉里没有可拖的素材').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await expect.poll(async () => (await tile.boundingBox())?.x ?? -1, { message: '#14 等素材抽屉滑入到位' }).toBeGreaterThanOrEqual(60)
    const before14 = await nodeCount()
    const dropBlank14 = await findCanvasBlankPoint(win)
    if (!dropBlank14) throw new Error('#14 画布上找不到未被抽屉/浮窗遮挡的空白落点')
    await html5Drag(tile, win.locator('.react-flow__pane').first(), { dropClientPoint: dropBlank14 })
    await expect.poll(nodeCount, { message: '#14 素材拖进画布没有落成节点', timeout: stationTimeout() }).toBe(before14 + 1)
    await tile.dblclick()
    const preview = win.locator('[data-asset-preview-dialog="true"]').first()
    await expect(preview, '#14 双击素材没打开全屏预览').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const previewRect = await rectOf(preview)
    expect(previewRect.top >= 44 - 1 && previewRect.bottom >= viewport.height - 1, `#50 素材全屏预览被裁切或压住顶栏（${JSON.stringify(previewRect)}）`).toBe(true)
    // 全屏预览要压在抽屉上面：在抽屉占的那块点一下，命中的必须是预览（层级合同：applicationModal 9000 > floatingPanel 4000）。
    const previewOnTop = await win.evaluate(() => Boolean(document.elementFromPoint(160, 300)?.closest('[data-asset-preview-dialog]')))
    expect(previewOnTop, '#50 素材全屏预览被左栏抽屉压在下面').toBe(true)
    await shoot(win, 'check-parity2-asset-preview')
    await win.keyboard.press('Escape')
    const previewProof = await proveProbe(assets, '素材抽屉还在（判预览关掉之前先证探针活着）')
    await expectAbsent(preview, { provenBy: previewProof, message: '#14 Esc 关不掉素材预览' })
    parity2.assets = { dragToCanvas: true, previewRect }
    await clickOrFail(win.locator('[data-shell-rail-item="assets"]'), '#14 收起素材抽屉')

    // #50 导演台是生成页里的一块（2026-10-29 起：经 GenerationPageLayer 挂进画布那一格，不再是盖住整窗的 body 层）：
    // 它的矩形 = 页格矩形，所以不压顶栏、不盖左栏；点左栏照样点得到。（旧断言是 left <= 1 且铺到窗底——正是「盖住左栏、点创作出不去」的旧行为。）
    await addCanvasNodeFromRail(win, 'director')
    await canvasFitView(win, '#50 适应视图露出新建的导演台节点')
    await clickOrFail(win.locator('[data-testid="director-node-open"]').first(), '#50 进入导演台')
    const director = win.locator('[data-testid="director-editor"]')
    await expect(director, '#50 导演台没打开').toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
    const directorRect = await rectOf(director)
    const cellRect = await rectOf(win.locator('.workbench-generation__canvas').first())
    const sameBox = ['top', 'left', 'right', 'bottom'].every((side) => Math.abs(directorRect[side] - cellRect[side]) <= 1.5)
    expect(sameBox && directorRect.top >= 44 - 1, `#50 导演台不是生成页那一格（${JSON.stringify({ directorRect, cellRect })}）`).toBe(true)
    const railHit = await win.evaluate(() => {
      const rail = document.querySelector('[data-shell-rail-item="docs"]')
      if (!rail) return false
      const box = rail.getBoundingClientRect()
      return Boolean(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('[data-shell-rail-item="docs"]'))
    })
    expect(railHit, '#50 导演台开着时左栏「文稿」被盖住点不到').toBe(true)
    await shoot(win, 'check-parity2-director')
    await clickOrFail(win.locator('[data-testid="director-exit"]').first(), '#50 导演台左上「退出」')
    // 保存成功直接回画布。导演层未卸载或留下确认框，都没有完成返回。
    const canvasProof = await proveProbe(win.locator('.workbench-generation__canvas'), '画布在（判导演台关掉之前先证探针活着）')
    await expectAbsent(director.or(win.locator('[data-confirm-dialog-surface]')), { provenBy: canvasProof, message: '#50 点一次返回后导演台或确认框还在' })
    parity2.director = directorRect

    // #3 顶栏项目菜单改名：Enter 生效、Esc 放弃。
    const projectMenu = win.locator('[data-shell-project-menu]')
    await clickOrFail(projectMenu, '#3 打开项目菜单')
    await clickOrFail(win.getByRole('menuitem', { name: '重命名' }), '#3 菜单 · 重命名')
    const nameInput = win.locator('[data-shell-topbar] input[aria-label]').first()
    await nameInput.fill('雨夜来信·改名')
    await nameInput.press('Enter')
    await expect(projectMenu, '#3 Enter 改名没生效').toHaveAttribute('title', '雨夜来信·改名', { timeout: stationTimeout() })
    await clickOrFail(projectMenu, '#3 再开项目菜单')
    await clickOrFail(win.getByRole('menuitem', { name: '重命名' }), '#3 菜单 · 重命名（这次 Esc）')
    await win.locator('[data-shell-topbar] input[aria-label]').first().fill('不该生效的名字')
    await win.locator('[data-shell-topbar] input[aria-label]').first().press('Escape')
    await expect(projectMenu, '#3 Esc 没有放弃改名').toHaveAttribute('title', '雨夜来信·改名')
    parity2.projectRename = 'enter-commits, escape-cancels'

    // #22 / #23 文稿与方案：新建、改名、删除、复制、从文稿建方案。
    await openRailDrawer(win, 'docs', '#22 打开文稿抽屉')
    const docs = win.locator('[data-shell-drawer="docs"]')
    const docRows = docs.locator('[data-document-row]')
    await expect(docRows.first(), '#22 初始至少有一篇文稿').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    // 抽屉「选中即收」：新建 / 复制 / 删除会换当前文稿或方案，抽屉随之让开；要继续点里面的东西就再开一次（走真左栏钮）。
    const reopenDocs = async (label) => {
      await docs.waitFor({ state: 'hidden', timeout: 600 }).catch(() => {})
      await openRailDrawer(win, 'docs', label)
    }
    const docs0 = await docRows.count()
    await clickOrFail(docs.getByRole('button', { name: uiText('zh-CN', 'creationAi.documentList.newDocumentAria') }), '#22 新建文稿')
    await reopenDocs('#22 新建文稿后重开文稿抽屉')
    await expect.poll(() => docRows.count(), { message: '#22 新建文稿没多一行', timeout: stationTimeout() }).toBe(docs0 + 1)
    const newDoc = docRows.last()
    // 抽屉「选中即收」：双击行标题的第一下就是选中，抽屉会让开、改名框出不来；走查改用行菜单的「重命名」（现役的另一条改名入口）。
    await newDoc.locator('[data-document-id]').first().click({ button: 'right' })
    await clickOrFail(win.locator('[data-creation-resource-menu="document"] [data-resource-action="rename"]'), '#22 右键 · 重命名文稿')
    const docRename = newDoc.getByRole('textbox', { name: uiText(locale, 'creationAi.documentList.renameAria'), exact: true })
    await docRename.fill('走查文稿')
    await docRename.press('Enter')
    await expect(newDoc, '#22 文稿改名没生效').toContainText('走查文稿', { timeout: stationTimeout() })
    await newDoc.locator('[data-document-id]').first().click({ button: 'right' })
    await clickOrFail(win.locator('[data-creation-resource-menu="document"] [data-resource-action="delete"]'), '#22 右键 · 删除文稿')
    await clickOrFail(win.locator('[data-confirm-dialog-confirm]').first(), '#22 确认删除文稿')
    await reopenDocs('#22 删除文稿后重开文稿抽屉')
    await expect.poll(() => docRows.count(), { message: '#22 删除文稿没少一行', timeout: stationTimeout() }).toBe(docs0)
    const plans = docs.locator('[data-storyboard-row]')
    await expect(plans.first(), '#23 初始至少有一个分镜方案').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    const plans0 = await plans.count()
    await docs.locator('[data-storyboard-id="design-rain"]').click({ button: 'right' })
    await clickOrFail(win.locator('[data-creation-resource-menu="storyboard"] [data-resource-action="duplicate"]'), '#23 右键 · 复制方案')
    await reopenDocs('#23 复制方案后重开文稿抽屉')
    await expect.poll(() => plans.count(), { message: '#23 复制方案没多一行', timeout: stationTimeout() }).toBe(plans0 + 1)
    const copy = plans.last()
    await copy.locator('[data-storyboard-id]').click({ button: 'right' })
    await clickOrFail(win.locator('[data-creation-resource-menu="storyboard"] [data-resource-action="rename"]'), '#23 右键 · 改名方案')
    const planRename = copy.locator('input').first()
    await planRename.fill('走查方案')
    await planRename.press('Enter')
    await expect(copy, '#23 方案改名没生效').toContainText('走查方案', { timeout: stationTimeout() })
    await copy.locator('[data-storyboard-id]').click({ button: 'right' })
    await clickOrFail(win.locator('[data-creation-resource-menu="storyboard"] [data-resource-action="delete"]'), '#23 右键 · 删除方案')
    // 删方案走「撤销 toast」不弹确认卡（现役行为）；万一弹了也点掉——下面的行数断言才是判据。
    const planConfirm = win.locator('[data-confirm-dialog-confirm]').first()
    if (await planConfirm.isVisible().catch(() => false)) await clickOrFail(planConfirm, '#23 确认删除方案')
    await reopenDocs('#23 删除方案后重开文稿抽屉')
    await expect.poll(() => plans.count(), { message: '#23 删除方案没少一行', timeout: stationTimeout() }).toBe(plans0)
    await clickOrFail(docs.locator('[data-add-storyboard]').first(), '#23 从文稿新建方案')
    await reopenDocs('#23 从文稿新建方案后重开文稿抽屉')
    await expect.poll(() => plans.count(), { message: '#23 从文稿新建方案没多一行', timeout: stationTimeout() }).toBe(plans0 + 1)
    await shoot(win, 'check-parity2-docs')
    parity2.docs = { newDoc: true, renameDoc: true, deleteDoc: true, duplicatePlan: true, renamePlan: true, deletePlan: true, newPlan: true }
    if (await docs.isVisible().catch(() => false)) await clickOrFail(win.locator('[data-shell-rail-item="docs"]'), '#22 收起文稿抽屉')

    // #37 只改一次布局。片库收起后整个不占地方，展开钮在播放栏最左边。
    await clickOrFail(win.locator('.nomi-stepper__step[data-mode="preview"]'), '#37 切到剪辑页')
    const sourcePanel = win.locator('[data-testid="editing-surface-source"]')
    const sourceCollapse = sourcePanel.locator('[data-preview-source-collapse]')
    const sourceCollapseSeen = await proveProbe(sourceCollapse, '#37 收起前片库应展开')
    const layoutTitle = uiText(locale, 'timelinePreview.previewLayout.title')
    const layoutTrigger = win.locator('[data-shell-topbar]').getByRole('button', { name: layoutTitle, exact: true }).first()
    const layoutMenu = win.getByRole('menu', { name: layoutTitle, exact: true })
    const toggle = layoutMenu.getByRole('menuitemcheckbox', { name: uiText(locale, 'timelinePreview.previewLayout.panels.source'), exact: true })
    await clickOrFail(layoutTrigger, '#37 打开布局菜单')
    await expect(toggle, '#37 初始片库应已勾选').toHaveAttribute('aria-checked', 'true')
    await clickOrFail(toggle, '#37 收起片库')
    await expect(toggle, '#37 片库菜单项应已取消勾选').toHaveAttribute('aria-checked', 'false')
    await win.keyboard.press('Escape')
    await expect(layoutTrigger, '#37 布局菜单还没关').toHaveAttribute('aria-expanded', 'false')
    await expect(win.locator('[data-testid="editing-surface-preview"] [data-preview-source-expand]'), '#37 片库未收起（播放栏最左边应露出展开钮）').toBeVisible()
    await expectAbsent(sourceCollapse, { provenBy: sourceCollapseSeen, message: '#37 片库内容未收走' })
    await win.keyboard.press('ControlOrMeta+z')
    await expect(sourceCollapse, '#37 一次撤销后片库没有展开').toBeVisible()
    await clickOrFail(layoutTrigger, '#37 再开布局菜单看')
    await expect(toggle, '#37 撤销后布局菜单未恢复勾选').toHaveAttribute('aria-checked', 'true')
    await win.keyboard.press('Escape')
    parity2.layoutUndo = 'source open → collapsed → Mod+Z restored'

    // #33 播放控件：播放 / 暂停、逐帧、静音、全屏。
    await expect(layoutTrigger, '#33 再看布局后菜单仍未收起').toHaveAttribute('aria-expanded', 'false')
    const bar = win.locator('[data-preview-controls]').first()
    // 单跑 check-parity2 时没经过 #32 的「加入」。从刚恢复的片库加入种子成图一次，不重加已有片段。
    const movieClips = win.locator('.workbench-preview [data-testid="timeline-clip"]')
    const beforePlay = await movieClips.count()
    if (!beforePlay) {
      const shot = sourcePanel.locator('[data-testid="preview-source-shot"][data-node-id="shot-1"]')
      await expect(shot, '#33 片库没有原项目里已出图的第 1 镜').toBeVisible()
      await clickOrFail(shot.locator('..').locator('button[data-add-to-timeline]'), '#33 加入第 1 镜')
      await expect(movieClips, '#33 点一次加入应恰好落一段').toHaveCount(1, { timeout: stationTimeout() })
    }
    parity2.playbackClips = { before: beforePlay, after: await movieClips.count() }
    await expect(bar.locator('[data-preview-play]'), '#33 有片段后播放仍不可用').toBeEnabled()
    await clickOrFail(bar.getByRole('button', { name: '播放' }), '#33 播放')
    await expect(bar.getByRole('button', { name: '暂停' }), '#33 播放后没变暂停').toBeVisible({ timeout: stationTimeout() })
    await clickOrFail(bar.getByRole('button', { name: '暂停' }), '#33 暂停')
    const timeText = () => bar.locator('[data-preview-timecode] > span').first().innerText()
    const t0 = await timeText()
    await clickOrFail(bar.getByRole('button', { name: '下一帧' }), '#33 下一帧')
    await clickOrFail(bar.getByRole('button', { name: '下一帧' }), '#33 下一帧')
    await clickOrFail(bar.getByRole('button', { name: '上一帧' }), '#33 上一帧')
    // 静音在喇叭小条里。
    await clickOrFail(bar.locator('[data-preview-volume]'), '#33 点喇叭')
    await clickOrFail(win.getByRole('button', { name: uiText('zh-CN', 'timelinePreview.mute'), exact: true }), '#33 静音')
    await expect(win.getByRole('button', { name: uiText('zh-CN', 'timelinePreview.unmute'), exact: true }), '#33 静音后按钮没翻面').toBeVisible()
    await clickOrFail(win.getByRole('button', { name: uiText('zh-CN', 'timelinePreview.unmute'), exact: true }), '#33 解除静音')
    await clickOrFail(bar.locator('[data-preview-volume]'), '#33 收起喇叭')
    await clickOrFail(bar.getByRole('button', { name: '全屏' }), '#33 全屏')
    await expect.poll(() => win.evaluate(() => {
      const stage = document.querySelector('.workbench-preview-player__stage')
      const room = document.fullscreenElement
      if (!stage || !room || stage.parentElement !== room) return false
      const rect = stage.getBoundingClientRect()
      const [w, h] = (stage.getAttribute('data-aspect-ratio') ?? '').split(':').map(Number)
      const width = Math.min(room.clientWidth, room.clientHeight * w / h)
      return Math.abs(rect.width - width) <= 1 &&
        Math.abs(rect.height - width * h / w) <= 1 &&
        getComputedStyle(room).backgroundColor === 'rgb(0, 0, 0)'
    }), { message: '#33 全屏预览须按房间尺寸保持画幅', timeout: stationTimeout() }).toBe(true)
    expect(await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((one) => one.isFullScreen())), '#33 走查占走了整块屏幕（_quietWalk.cjs 该拦住）').toBe(false)
    // 不等 exitFullscreen 的承诺（它可能永远不回来），按「退没退出来」判，到点就红。
    await expect.poll(() => win.evaluate(() => { if (document.fullscreenElement) void document.exitFullscreen(); return Boolean(document.fullscreenElement) }), { message: '#33 全屏退不出来', timeout: stationTimeout() }).toBe(false)
    await expect(bar.getByRole('button', { name: uiText('zh-CN', 'timelinePreview.fullscreen'), exact: true }), '#33 退出全屏后按钮没翻回来').toBeVisible({ timeout: stationTimeout() })
    parity2.player = { timeBeforeStep: t0, timeAfterStep: await timeText() }

    // #34 文字层：加一条字幕、在画面上拖动、双击改字。
    // 预览条窄时文字组移入更多，里面同时有「自动字幕」和手动字幕。只点手动那一项。
    const textTrigger = await bar.locator('[data-overflow-item="text"][data-overflowing]').count()
      ? bar.locator('[data-overflow-trigger]')
      : bar.getByRole('button', { name: uiText(locale, 'timelinePreview.addText'), exact: true })
    await clickOrFail(textTrigger, '#34 打开「文字」')
    await clickOrFail(win.getByRole('menuitem', { name: uiText(locale, 'timelinePreview.caption'), exact: true }), '#34 加字幕')
    // 新加的字幕直接进编辑态（现役：addText 后立刻 setEditingTextId），先写一句再拖。
    const firstEditor = win.locator('.workbench-preview-player textarea').first()
    await expect(firstEditor, '#34 加字幕后没进编辑').toBeVisible({ timeout: stationTimeout() })
    await firstEditor.fill('第一句字幕')
    await firstEditor.press('Enter')
    // 刚加的字幕是选中态（带四角框，内层 title=拖动移动 · 四角缩放 · 双击改字）；没选中时是 __text-box。
    const target = win.locator('.workbench-preview-player [title="拖动移动 · 四角缩放 · 双击改字"], .workbench-preview-player__text-box').first()
    await expect(target, '#34 加字幕后画面上没有文字层').toBeVisible({ timeout: stationTimeout() })
    const box0 = await target.boundingBox()
    if (!box0) throw new Error('#34 文字层没有几何')
    await win.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 2)
    await win.mouse.down()
    await win.mouse.move(box0.x + box0.width / 2 + 60, box0.y + box0.height / 2 - 40, { steps: 8 })
    await win.mouse.up()
    const box1 = await target.boundingBox()
    expect(Math.abs((box1?.x ?? 0) - box0.x) + Math.abs((box1?.y ?? 0) - box0.y), '#34 文字层拖不动').toBeGreaterThan(20)
    // 选中态（四角框）里双击才改字：先确保是选中态那一格，再双击它的文字。
    const selectedText = win.locator('.workbench-preview-player [title="拖动移动 · 四角缩放 · 双击改字"]').first()
    if (!(await selectedText.isVisible().catch(() => false))) await target.click()
    await expect(selectedText, '#34 点文字层没进选中态').toBeVisible({ timeout: stationTimeout() })
    await selectedText.dblclick()
    const textEditor = win.locator('.workbench-preview-player textarea').first()
    await expect(textEditor, '#34 双击文字层没进编辑').toBeVisible({ timeout: stationTimeout() })
    await textEditor.fill('走查字幕')
    await textEditor.press('Enter')
    await expect(selectedText, '#34 画面上的已提交字幕没有改成新内容').toHaveAttribute('data-text-lines', '走查字幕')
    await expect(win.locator('.workbench-preview-player').getByText('走查字幕').first(), '#34 改字没生效').toBeVisible({ timeout: stationTimeout() })
    await shoot(win, 'check-parity2-preview-text')
    parity2.textLayer = { moved: { dx: Math.round((box1?.x ?? 0) - box0.x), dy: Math.round((box1?.y ?? 0) - box0.y) }, edited: '走查字幕' }
  }

  console.log(JSON.stringify({ tail, measures, shots: shotsTaken }))
} finally {
  await close?.().catch(() => {})
  cleanupTestTemp(root)
}
