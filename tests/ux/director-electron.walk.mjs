// 导演台切换门 · Electron 真机走查（docs/plan/2026-09-03-director-cutover-gate.md §7 C7）。
// 用法: node tests/ux/director-electron.walk.mjs   （隔离 userData + 临时 projects；零额度，不碰任何生成 API）
// 走的是真实用户任务，不是功能探索：
//   ① 项目库「新建空白项目」→ 生成区 → 工具栏加 图片 / 视频 / 导演台 三个节点 → 「进入导演台」→ 全屏壳
//   ② 放一个角色 + 正面中景机位 → Ctrl+Shift+P 截图（真桌面桥落盘 PNG）→ 产出弹层「发送到画布」→ 退出
//      → 磁盘上的项目多一个 image 节点（meta.source=director）+ 一条 director→image reference 边
//   ③ 用 E2E 桥塞一个带 cameraMoveAutoCapture 的 director 节点（模拟 Agent 工具 create_camera_move 的下半场；视频节点上的手动
//      「运镜」芯片 2026-09-12 已删）→ 常驻 CameraMoveCaptureHost 离屏采帧 → ffmpeg 拼 mp4（真 IPC）
//      → director 节点 meta.cameraMoveVideo.url 出现、标志清掉、目标视频节点被喂入（video_ref 或提示词地板）
//      ③b 再塞一个目标是图片节点的运镜参考 → 挂接核说「只能喂给视频镜头」：提示走 Host 的唯一出口（后台档 +「定位节点」，
//          点了画布对准并选中那个目标）；目标节点不被改。以前这句走旧 toast()，只说一句、没有去处（2026-10-24 第 2 轮）
//   ④ 用 E2E 桥往画布塞一个带 stagingAutoCapture 的 director 节点（模拟 create_staging_reference 的下半场）
//      → StagingCaptureHost 离屏出图 → image 节点（stagingComposition）+ reference 边；接目标镜头分两支都走（2026-10-24 走查 ⑤）：
//      ④a 目标是工具栏默认图片模型（只吃文字）→ 不留假的 composition_ref 边，提示「这个镜头的模型不接参考图…」+「定位节点」
//          （点了画布对准并选中那张站位图）；
//      ④b 目标换成能接参考图的模型（经桥写 meta.archetype，模拟用户在节点上换模型）→ composition_ref 边落盘、不再提示
//   ⑤ 关闭 App → 同隔离目录冷启动 → 从项目库重开，核对导演场景、PNG/MP4 引用及连边
// 证据 = 磁盘上的 .nomi/project.json（终态真相源，不信页面自述）+ 截图人眼核对（tests/ux/shots/director/electron/）。
// 项目走真实「新建空白项目」而不是手播种 project.json：新架构下手播种的项目没有 project agent host，打不开（project_agent_unavailable）。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { applyColorSchemeForShot, clickOrFail, expect, expectAbsent, expectHidden, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { addCameraPreset, addTrack, directorText, enterDirectorView, enterRefine, pinCanvasImageModelByCapability } from './_directorLab.mjs'
import { CANVAS_ARRIVAL_HINT_SELECTOR, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { addCanvasNodeFromRail } from './_canvasRail.mjs'
import { bringButtonIntoReach } from './_generateReach.mjs'
import { createBlankProject, prepareIsolation, readProjectPayload } from '../../evals/lib/isoApp.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { backToLibrary, canvasFitViewButton, newProjectEntry } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/director/electron')
fs.mkdirSync(shotsDir, { recursive: true })
// 每次走查一个新隔离目录：上一轮 Electron 若还没完全退出会锁住旧目录（Windows rm EPERM）
const iso = prepareIsolation(path.join(repoRoot, '.tmp', `director-electron-walk-${Date.now().toString(36)}`), { requireCatalog: false })

let projectDir = null
/** 落盘画布（终态真相源）。 */
function readCanvas() {
  const record = projectDir ? readProjectPayload(projectDir) : null
  const canvas = record?.payload?.generationCanvas ?? record?.generationCanvas
  return { nodes: canvas?.nodes ?? [], edges: canvas?.edges ?? [] }
}
const hasEdge = (edges, from, to, mode) => edges.some((edge) => edge.source === from && edge.target === to && (!mode || edge.mode === mode))

// 读真实窗口截图中的 PiP 画面，不能以 DOM 可见或主视口骨骼就绪代替小窗已渲染。
async function countPipCharacterPixels(page, surface = page.getByTestId('director-pip').locator(':scope > div').nth(1)) {
  const bytes = await surface.screenshot()
  return page.evaluate(async (base64) => {
    const shot = new Image()
    shot.src = `data:image/png;base64,${base64}`
    await shot.decode()
    const canvas = document.createElement('canvas')
    canvas.width = shot.width; canvas.height = shot.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(shot, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let characterPixels = 0
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] > 50 && data[index] > data[index + 1] * 1.4 && data[index] > data[index + 2] * 1.2) characterPixels += 1
    }
    return characterPixels
  }, bytes.toString('base64'))
}

let shotIndex = 0
const failures = []
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(label)
  return ok
}
const consoleErrors = []
const { app, win } = await launchNomiApp({ name: 'director-electron', userDataDir: iso.chromiumDir, settingsDir: iso.settingsDir, projectsDir: iso.projectsDir })
const snap = async (label) => {
  shotIndex += 1
  const file = path.join(shotsDir, `${String(shotIndex).padStart(2, '0')}-${label}.png`)
  await screenshotSettled(win, { path: file })
  console.log(`  · shot ${path.relative(repoRoot, file)}`)
}
win.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
win.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.stack || error.message}`))
// 半路断言失败：把渲染层 console error 一起吐出来并关掉 App（别留孤儿 Electron 占单实例锁，下一次走查会被它顶回项目库）
process.on('unhandledRejection', async (error) => {
  console.error(error?.stack || String(error))
  if (consoleErrors.length) console.error(`renderer console errors (${consoleErrors.length}):\n  ${consoleErrors.slice(0, 8).join('\n  ')}`)
  await app.close().catch(() => {})
  process.exit(1)
})
await win.evaluate(() => {
  for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) window.localStorage.setItem(key, 'seen')
  window.localStorage.setItem('__nomiE2E', '1')
})
await win.reload()
await expectVisible(newProjectEntry(win), '项目库没起来', stationTimeout({ operations: 4 }))
const libraryEntry = newProjectEntry(win)
const libraryProof = await proveProbe(libraryEntry, '项目库的新建入口')
await snap('library')

// ① 新建空白项目 → 生成区 → 工具栏三个节点
projectDir = await createBlankProject(win, iso.projectsDir)
console.log(`  · project ${path.relative(repoRoot, projectDir)}`)
// createBlankProject 在项目目录落盘那一刻就返回，工作台可能还没渲染：先等「生成」页签真出现再点，别把点击吞掉
const generateTab = win.getByRole('button', { name: '生成', exact: true }).first()
await expectVisible(generateTab, '新建项目后工作台没打开（没有「生成」页签）', stationTimeout({ operations: 4 }))
await clickOrFail(generateTab, '顶栏·生成页签')
const boardCta = win.locator('button[aria-label^="新建一个"][aria-label$="节点"]').first()
if (await boardCta.count()) await boardCta.click({ timeout: stationTimeout() }).catch(() => {})
await win.keyboard.press('Escape').catch(() => {})
await win.mouse.click(60, 520).catch(() => {}) // 收起「上手 4 步」浮层
// 点法收口在 _canvasRail：加号自 2026-09-06「第三档」起 5 常驻 + 「更多」，导演台住「更多」里；找不到当场抛（不再按 aria-label 直点）
await addCanvasNodeFromRail(win, 'image')
await addCanvasNodeFromRail(win, 'video')
const directorPlacement = await addCanvasNodeFromRail(win, 'director')
check('① 导演台节点在左缘「更多」里上架', directorPlacement === 'more', directorPlacement)
const directorCard = win.locator('[data-testid="director-node"]').first()
await expectVisible(directorCard, '点了添加，画布上没出 director 节点卡')
// 三个节点是连点三下加出来的，落盘节奏不定：轮询磁盘直到三种节点都在（不拿 revision 静默当完成）
let seeded = []
await expect.poll(() => {
  seeded = readCanvas().nodes
  return [...new Set(seeded.map((node) => node.kind))].sort()
}, { timeout: stationTimeout({ operations: 2 }), intervals: [1000] }).toEqual(['director', 'image', 'video'])
const IMAGE_ID = seeded.find((node) => node.kind === 'image')?.id ?? null
const VIDEO_ID = seeded.find((node) => node.kind === 'video')?.id ?? null
const DIRECTOR_ID = seeded.find((node) => node.kind === 'director')?.id ?? null
check('① 三个节点落盘（image / video / director）', Boolean(IMAGE_ID && VIDEO_ID && DIRECTOR_ID), seeded.map((node) => node.kind).join(','))
await snap('canvas')

// 进导演台
const arrivalHint = win.locator(CANVAS_ARRIVAL_HINT_SELECTOR).first()
if (await arrivalHint.isVisible().catch(() => false)) {
  await arrivalHint.click()
  await waitForCanvasViewportSettled(win)
}
const openButton = win.locator('[data-testid="director-node-open"]').first()
await bringButtonIntoReach(win, openButton, '节点卡·进入导演台')
await clickOrFail(openButton, '节点卡·进入导演台')
const editor = win.locator('[data-testid="director-editor"]')
await expectVisible(editor, '全屏导演台没打开', stationTimeout({ operations: 2 }))
await win.waitForFunction(() => Boolean(window.__nomiDirectorE2E), null, { timeout: stationTimeout({ operations: 4 }) })
await expectVisible(win.getByTestId('director-pip'), '导演台画中画没渲染出来', stationTimeout({ operations: 4 }))
// 3D-BOX 打开先落在导演视图（2026-10-16 起唯一的导演台）
await expectVisible(win.getByTestId('director-3dbox-view'), '进导演台没落在导演视图')
check('① 进入全屏导演台（落在导演视图）', true)
await snap('editor-open')
// 空场用导演页的真实入口；主体预设、大纲、截图留在精修。

// ② 放角色 + 机位 → 截图 → 发送到画布 → 退出
const lab = {
  page: win,
  bridge: (method, ...args) => win.evaluate(([name, list]) => {
    const bridge = window.__nomiDirectorE2E
    return bridge && typeof bridge[name] === 'function' ? bridge[name](...list) : null
  }, [method, args]),
}
// 刚进编辑器视口要过几帧才能投影：等取证桥真能把世界原点投到画布像素（不是 sleep）
await win.waitForFunction(() => {
  const bridge = window.__nomiDirectorE2E
  const point = bridge && typeof bridge.projectPoint === 'function' ? bridge.projectPoint(0, 0, 0) : null
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y))
}, null, { timeout: stationTimeout({ operations: 2 }) })
const emptyStrip = win.getByTestId('director-shot-strip')
await expect(emptyStrip.getByRole('button')).toHaveCount(2)
const placePerson = emptyStrip.getByRole('button', { name: await directorText(win, 'view.placePerson'), exact: true })
const placeCamera = emptyStrip.getByRole('button', { name: await directorText(win, 'view.placeCamera'), exact: true })
await expect(placePerson).toBeEnabled()
await expect(placeCamera).toBeEnabled()
const ground = await lab.bridge('projectPoint', 0, 0, 0)
for (const cancel of ['Escape', 'right']) {
  await clickOrFail(placePerson, '空场·放一个人')
  await expectVisible(win.getByText(await directorText(win, 'hud.placementHint'), { exact: true }), '缺少落点提示')
  if (cancel === 'Escape') await win.keyboard.press('Escape')
  else await win.mouse.click(ground.x, ground.y, { button: 'right' })
  await expect(placePerson).toBeEnabled()
  await expect(win.getByTestId('director-view-history-cluster').getByRole('button').first()).toBeDisabled()
}
await clickOrFail(placePerson, '取消后重新放人')
await win.mouse.click(ground.x, ground.y)
await expect(placeCamera).toBeEnabled()
await enterRefine(win)
// 2026-10-04 起大纲住顶栏「▤ 图层名 ▾」浮层（精修「选中才出」），先打开再找行
await clickOrFail(win.getByTestId('director-scene-menu'), '顶栏·▤ 图层名 ▾（大纲）')
const characterRow = win.locator('[data-testid="director-outliner-row"]', { hasText: '角色' })
await expect(characterRow).toHaveCount(1)
await expectVisible(characterRow, '大纲里没出现放下的角色')
// 名字趁浮层开着读：大纲行只在「▤ 图层名 ▾」浮层开着时才在 DOM 里，后面收起浮层再读会干等到超时
const characterName = (await characterRow.innerText()).trim()
await clickOrFail(characterRow, '大纲·角色行（机位预设相对选中主体）')
await addCameraPreset(lab, '正面中景')
await clickOrFail(win.getByTestId('director-scene-menu'), '顶栏·▤ 图层名 ▾（大纲）')
await expectVisible(win.locator('[data-testid="director-outliner-row"]', { hasText: '正面中景' }).first(), '大纲里没出现机位（预设机位叫预设名）')
await clickOrFail(win.getByTestId('director-scene-menu'), '顶栏·▤ 图层名 ▾（收起大纲）')

await expect.poll(() => countPipCharacterPixels(win), { timeout: stationTimeout() }).toBeGreaterThan(100)
await snap('scene-built')
// 本次生成的真实 Electron renderer：新建路径片段后检查双主题下的选中配色，避免只在 devlab 验样式。
await addTrack(lab, characterName)
const pathClip = win.locator('[data-clip-id][title^="路径片段"]').first()
await expectVisible(pathClip, '给角色添加轨道后没有路径片段')
await pathClip.click()
const originalTheme = await win.evaluate(() => document.documentElement.getAttribute('data-mantine-color-scheme'))
// 浏览器可以把白色序列化为 OKLCH；以最终像素通道断言，不依赖颜色字符串格式。
const readPathClipColors = () => pathClip.evaluate(element => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const rgba = value => {
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = value
    context.fillRect(0, 0, 1, 1)
    return Array.from(context.getImageData(0, 0, 1, 1).data)
  }
  return {
    label: rgba(getComputedStyle(element.querySelector('span')).color),
    border: rgba(getComputedStyle(element).borderTopColor),
    background: rgba(getComputedStyle(element).backgroundColor),
  }
})
const selectedPathColors = { label: [255, 255, 255, 255], border: [255, 255, 255, 255], background: [0, 132, 209, 255] }
for (const theme of ['light', 'dark']) {
  await applyColorSchemeForShot(win, theme)
  await win.mouse.move(0, 0)
  await expect.poll(readPathClipColors).toEqual(selectedPathColors)
  await pathClip.hover()
  await expect.poll(readPathClipColors).toEqual(selectedPathColors)
  await snap(`clip-colors-${theme}`)
  check(`② ${theme} 主题：选中片段白字白边、悬停保持不透明底色`, true)
}
await applyColorSchemeForShot(win, originalTheme)
await win.keyboard.press('ControlOrMeta+Shift+P')
const screenshotToast = win.locator('[role="alert"], [role="status"]', { hasText: '已截图' }).first()
await expectVisible(screenshotToast, '按 Ctrl+Shift+P 后没有「已截图」提示（桌面落盘桥没工作？）', stationTimeout({ operations: 2 }))
check('② 截图经桌面桥落盘', true)
await clickOrFail(win.getByRole('button', { name: /^产出 1$/ }), '时间轴·产出 1')
await snap('outputs-open')
// Wait for the earlier screenshot toast to dismiss before triggering the next toast so staggered
// fixed-position toast reflows do not keep shifting layout across the 5s visual-quiescence window.
await expectHidden(screenshotToast, '截图提示未自动收起', stationTimeout({ operations: 2 }))
await clickOrFail(win.locator('[aria-label="发送到画布"]').first(), '产出弹层·发送到画布')
await expectVisible(win.locator('[role="alert"], [role="status"]', { hasText: '已发送到画布' }).first(), '没有「已发送到画布」提示')
await snap('outputs-sent')
// 同一静态机位，精修小窗在标题下，导演小窗在标题上。检查实际图像区域，不能拿标题文字充数。
await enterDirectorView(win)
const monitor = win.locator('[data-testid="director-pip"][data-pip-presentation="director"] > div').first()
await expect.poll(() => countPipCharacterPixels(win, monitor), { timeout: stationTimeout() }).toBeGreaterThan(100)
await screenshotSettled(win, { path: path.join(shotsDir, 'director-before-return.png') })
await clickOrFail(win.locator('[data-testid="director-exit"]').first(), '顶栏·退出')
await expectHidden(editor, '点退出后全屏壳还在')
// 检查刚才那张导演卡本身，旁边「发送到画布」生成的独立图片不算。
const cover = win.locator(`[data-node-id="${DIRECTOR_ID}"][data-testid="director-node"] [data-testid="director-node-frame"] img`)
await expectVisible(cover, '返回画布后原导演卡没有机位画面', stationTimeout({ operations: 2 }))
await expect.poll(() => countPipCharacterPixels(win, cover), { timeout: stationTimeout() }).toBeGreaterThan(100)
await snap('back-to-canvas')
const sent = await expect.poll(() => {
  const { nodes, edges } = readCanvas()
  const shot = nodes.find((node) => node.kind === 'image' && node.meta?.source === 'director')
  return Boolean(shot && shot.result?.url && hasEdge(edges, DIRECTOR_ID, shot.id, 'reference'))
}, { timeout: stationTimeout({ operations: 2 }), intervals: [1000] }).toBe(true).then(() => true, () => false)
check('② 截图落成画布 image 节点 + reference 边（磁盘）', sent)

// ③ 运镜参考：常驻 Host 出 mp4 + 喂目标镜头
// 视频节点上的手动「运镜」芯片 2026-09-12 已删（c1b1c9e02），现在建运镜参考的入口只剩 Agent 工具 create_camera_move（要真凭据，
// 走查覆盖在 camera-move-render-e2e）。这里和 ④ 一样模拟它的下半场：经 E2E 桥塞一个带 cameraMoveAutoCapture 的 director 节点
// （工程借 ② 搭好的那份），验常驻 CameraMoveCaptureHost 离屏采帧 → ffmpeg 拼 mp4 → 写回 → 喂目标视频镜头这条零额度链路。
const cameraMoveNodeId = await win.evaluate(({ directorId, videoId, title }) => {
  const store = window.__nomiCanvasStore
  if (!store) return null
  const state = store.getState()
  const source = state.nodes.find((node) => node.id === directorId)
  if (!source?.meta?.directorProject) return null
  const created = state.addNode({
    kind: 'director',
    title,
    prompt: '',
    position: { x: 120, y: 380 },
    meta: { directorProject: source.meta.directorProject, cameraMoveAutoCapture: { targetNodeId: videoId, fps: 24, frameCount: 48, move: 'push_in' } },
  })
  return created.id
}, { directorId: DIRECTOR_ID, videoId: VIDEO_ID, title: uiText('zh-CN', 'director.agent.cameraMoveReference') })
check('③ E2E 桥能塞入待出片的「运镜参考」director 节点', Boolean(cameraMoveNodeId))
// 新节点常在视口外（React Flow 只渲染视口内节点）→ 以磁盘为准
const applied = await expect.poll(() => readCanvas().nodes.filter((node) => node.kind === 'director').length >= 2, { timeout: stationTimeout({ operations: 2 }), intervals: [1000] }).toBe(true).then(() => true, () => false)
check('③ 多出一个「运镜参考」director 节点（磁盘）', applied)
await snap('camera-move-applied')
const moved = await expect.poll(() => {
  const { nodes } = readCanvas()
  const reference = nodes.find((node) => node.kind === 'director' && node.meta?.cameraMoveVideo?.url)
  const target = nodes.find((node) => node.id === VIDEO_ID)
  // 目标有 video_ref 槽（Seedance 全能参考）→ 填 referenceVideoUrls；工具栏默认模型没有槽 → 降级成提示词地板「镜头运动：」
  const fed = (Array.isArray(target?.meta?.referenceVideoUrls) && target.meta.referenceVideoUrls.length > 0) || /镜头运动/.test(target?.prompt ?? '')
  return Boolean(reference && !reference.meta?.cameraMoveAutoCapture && fed)
}, { timeout: stationTimeout({ operations: 16 }), intervals: [3000] }).toBe(true).then(() => true, () => false)
check('③ 运镜小片离屏出片 → mp4 落盘 → 喂进视频镜头（磁盘）', moved, moved ? '' : JSON.stringify(readCanvas().nodes.map((node) => [node.kind, Object.keys(node.meta || {})])))
await snap('camera-move-done')

// Host 的提示是一条 8 秒的后台 toast：先在真实 DOM 上架通知观察者再塞节点，不和它的自动消失赛跑
// （与 agent-spend-confirm-executes.walk.mjs 同一手法）。③b 和 ④ 共用这一份记录。
await win.evaluate(() => {
  window.__nomiToastLog = []
  const record = () => {
    for (const node of document.querySelectorAll('[class*="mantine-Notification-root"]')) {
      const text = (node.textContent ?? '').trim()
      if (text && !window.__nomiToastLog.includes(text)) window.__nomiToastLog.push(text)
    }
  }
  record()
  new MutationObserver(record).observe(document.body, { childList: true, subtree: true })
})
/** 记下来的通知里说了这几句（词典键）之一的那些。 */
const noticesSaying = async (...keys) => (await win.evaluate(() => window.__nomiToastLog ?? []))
  .filter((text) => keys.some((key) => text.includes(uiText('zh-CN', key))))
/** 点说了这句（词典键）的那条通知上的「定位节点」（toast 只活 8 秒，拍完立刻点）。 */
const clickLocateOn = (key, label) => clickOrFail(
  win.locator('[class*="mantine-Notification-root"]', { hasText: uiText('zh-CN', key) })
    .getByRole('button', { name: uiText('zh-CN', 'generationCommon.node.locateNode'), exact: true }),
  label,
)
/** 画布对准并选中了这个节点：它在视口里、在选中集里。 */
const locatedOnCanvas = (id) => expect.poll(() => win.evaluate((nodeId) => {
  const box = document.querySelector(`[data-node-id="${nodeId}"]`)?.getBoundingClientRect()
  const onScreen = Boolean(box) && box.right > 0 && box.bottom > 0 && box.left < window.innerWidth && box.top < window.innerHeight
  return onScreen && window.__nomiCanvasStore.getState().selectedNodeIds.includes(nodeId)
}, id), { timeout: stationTimeout({ operations: 2 }) }).toBe(true).then(() => true, () => false)

// ③b 运镜小片的目标不是视频镜头（拿 ① 那个图片节点当目标）：挂接核说「只能喂给视频镜头」，目标不动。
// 这句以前走旧 toast()：只说一句、没有去处，用户不知道说的是哪个镜头。现在和站位提示同一个出口（agent/hostNotice.ts）：
// 后台档 +「定位节点」，点了画布对准并选中那个目标。
const imageTargetMoveId = await win.evaluate(({ imageId, title }) => {
  const store = window.__nomiCanvasStore
  if (!store) return null
  const state = store.getState()
  const source = state.nodes.find((node) => node.kind === 'director' && node.meta?.directorProject && node.meta?.cameraMoveVideo)
  if (!source) return null
  const created = state.addNode({
    kind: 'director',
    title,
    prompt: '',
    position: { x: 520, y: 380 },
    meta: { directorProject: source.meta.directorProject, cameraMoveAutoCapture: { targetNodeId: imageId, fps: 24, frameCount: 24, move: 'push_in' } },
  })
  return created.id
}, { imageId: IMAGE_ID, title: uiText('zh-CN', 'director.agent.cameraMoveReference') })
check('③b E2E 桥能塞入目标是图片节点的「运镜参考」', Boolean(imageTargetMoveId))
const moveNotified = await expect.poll(async () => (await noticesSaying('director.agent.videoTargetRequired')).length, { timeout: stationTimeout({ operations: 16 }), intervals: [1000] }).toBeGreaterThan(0).then(() => true, () => false)
const [moveNotice] = await noticesSaying('director.agent.videoTargetRequired')
check('③b 目标不是视频镜头：提示「运镜参考只能喂给视频镜头节点…」并带「定位节点」（board:Director3dbox/notice.camera-move-attach）', moveNotified && moveNotice.includes(uiText('zh-CN', 'generationCommon.node.locateNode')), moveNotice ?? '（一个字都没说）')
await snap('camera-move-image-target-notice')
await clickLocateOn('director.agent.videoTargetRequired', '运镜挂接提示·定位节点')
check('③b 点「定位节点」：画布对准并选中那个目标节点（board:Director3dbox/notice.camera-move-attach）', await locatedOnCanvas(IMAGE_ID))
await snap('camera-move-image-target-located')
const skippedTarget = readCanvas().nodes.find((node) => node.id === IMAGE_ID)
check('③b 目标没被改：没有参考视频、提示词里没有运镜句（磁盘）', Boolean(skippedTarget) && !(skippedTarget.meta?.referenceVideoUrls?.length) && !/镜头运动/.test(skippedTarget.prompt ?? ''), JSON.stringify(skippedTarget?.meta ?? null).slice(0, 300))

// ④ 站位参考：塞带 stagingAutoCapture 的 director 节点（工程直接借运镜参考那份），Host 出图 + 经 attachStagingReference 接目标镜头。
// 目标 IMAGE_ID 是从工具栏加的图片节点，用的是默认模型（只有文生图、没有参考槽）：2026-10-24 前这里照连不误、被写边总闸静默拒掉，
// 盘上没有 composition_ref 边，Agent 回执却说「已连到镜头」。现在两支都要对：只吃文字 → 不留假边 + 提示；能接 → 边落盘、不提示。
const stagingNotices = () => noticesSaying('director.agent.stagingTextOnly', 'director.agent.stagingNotConnected')
const injectStaging = (y) => win.evaluate(({ targetId, y: top, title }) => {
  const store = window.__nomiCanvasStore
  if (!store) return null
  const state = store.getState()
  const source = state.nodes.find((node) => node.kind === 'director' && node.meta?.directorProject && node.meta?.cameraMoveVideo)
  if (!source) return null
  const created = state.addNode({
    kind: 'director',
    title,
    prompt: '',
    position: { x: 120, y: top },
    meta: { directorProject: source.meta.directorProject, stagingAutoCapture: { targetNodeId: targetId } },
  })
  return created.id
}, { targetId: IMAGE_ID, y, title: uiText('zh-CN', 'director.agent.stagingReference') })
/** 这个站位节点出的图（Host 给图打 sourceNodeId）落盘、标志清掉、director→图的 reference 边在；返回图节点 id。 */
const stagedImageOf = (stagingId) => expect.poll(() => {
  const { nodes, edges } = readCanvas()
  const shot = nodes.find((node) => node.kind === 'image' && node.meta?.stagingComposition === true && node.meta?.sourceNodeId === stagingId)
  const staging = nodes.find((node) => node.id === stagingId)
  return shot && staging && !staging.meta?.stagingAutoCapture && hasEdge(edges, stagingId, shot.id, 'reference') ? shot.id : null
}, { timeout: stationTimeout({ operations: 8 }), intervals: [2000] }).not.toBeNull().then(() => {
  const { nodes } = readCanvas()
  return nodes.find((node) => node.kind === 'image' && node.meta?.sourceNodeId === stagingId)?.id ?? null
}, () => null)

const textOnlyModel = await pinCanvasImageModelByCapability(win, IMAGE_ID, 'text-only')
console.log(`  · ④ 目标镜头的模型：${JSON.stringify(textOnlyModel)}`)
const stagingTextOnly = await injectStaging(620)
check('④ E2E 桥能塞入待出图的 director 节点', Boolean(stagingTextOnly))
const notified = await expect.poll(async () => (await stagingNotices()).length, { timeout: stationTimeout({ operations: 8 }), intervals: [500] }).toBeGreaterThan(0).then(() => true, () => false)
const [notice] = await stagingNotices()
check('④a 目标只吃文字：提示「这个镜头的模型不接参考图…」并带「定位节点」（board:Director3dbox/notice.staging-attach）', notified && notice.includes(uiText('zh-CN', 'director.agent.stagingTextOnly')) && notice.includes(uiText('zh-CN', 'generationCommon.node.locateNode')), notice ?? '（一个字都没说）')
await snap('staging-text-only-notice')
// 提示上的「定位节点」：站位图常落在视口外，点了画布要对准并选中那张图
await clickLocateOn('director.agent.stagingTextOnly', '站位提示·定位节点')
const textOnlyImage = await stagedImageOf(stagingTextOnly)
check('④a 站位图照样落盘 + director→图 reference 边，图→镜头没有假的 composition_ref 边（磁盘）', Boolean(textOnlyImage) && !hasEdge(readCanvas().edges, textOnlyImage, IMAGE_ID))
check('④a 点「定位节点」：画布对准并选中那张站位图（board:Director3dbox/notice.staging-attach）', textOnlyImage ? await locatedOnCanvas(textOnlyImage) : false)
await snap('staging-located')

// ④b 用户把这个镜头换成能接参考图的模型（默认文生图模式、「改图」模式有参考图槽）→ 再出一张 → composition_ref 边落盘、不再提示
const referenceImageModel = await pinCanvasImageModelByCapability(win, IMAGE_ID, 'reference-image')
console.log(`  · ④b 目标镜头的模型：${JSON.stringify(referenceImageModel)}`)
const stagingConnected = await injectStaging(860)
const connectedImage = stagingConnected ? await stagedImageOf(stagingConnected) : null
const wired = connectedImage
  ? await expect.poll(() => hasEdge(readCanvas().edges, connectedImage, IMAGE_ID, 'composition_ref'), { timeout: stationTimeout({ operations: 2 }), intervals: [1000] }).toBe(true).then(() => true, () => false)
  : false
check('④b 目标能接参考图：站位图 → 镜头 composition_ref 边落盘（磁盘）', wired)
check('④b 接上了就不提示', (await stagingNotices()).length === 1, (await stagingNotices()).join(' | '))
await snap('staging-done')

// 真锁把保存保持在途；连续返回不能绕过第一次正在等待的持久化回执。
const { acquireWorkspaceManifestLock, releaseWorkspaceManifestLock } = createRequire(import.meta.url)(path.join(repoRoot, 'dist-electron/workspace/workspaceManifestLock.js'))
const beforeLeaveIds = readCanvas().nodes.map((node) => node.id)
const heldLease = await acquireWorkspaceManifestLock(projectDir, { ownerId: 'director-walk-leave-proof' })
try {
  await clickOrFail(win.locator('[data-node-kind="image"]').first(), '返回前添加待保存图片节点')
  await expect.poll(() => win.evaluate(() => window.__nomiCanvasStore?.getState().nodes.length)).toBe(beforeLeaveIds.length + 1)
  await backToLibrary(win, { repeat: 2 })
  await expectAbsent(libraryEntry, { provenBy: libraryProof, message: '保存持锁等待时双击返回不能提前进入项目库' })
  await expectVisible(win.getByRole('button', { name: '生成', exact: true }), '保存等待期间工作台应保持打开')
} finally {
  releaseWorkspaceManifestLock(heldLease)
}
await expectVisible(libraryEntry, '锁释放且保存完成后没有返回项目库', stationTimeout({ operations: 2 }))
const afterLeave = readCanvas()
expect(afterLeave.nodes).toHaveLength(beforeLeaveIds.length + 1)
expect(afterLeave.nodes.map((node) => node.id)).toEqual(expect.arrayContaining(beforeLeaveIds))
check('⑤ 保存等待期间双击返回仍保留工作台，释放锁后保存完成再返回库', true)

// 冷启动从磁盘恢复，不能用同一个 store 的内存证明保存成功。
const savedCanvas = readCanvas()
await app.close()
const restarted = await launchNomiApp({ name: 'director-electron-reopen', userDataDir: iso.chromiumDir, settingsDir: iso.settingsDir, projectsDir: iso.projectsDir })
try {
  const reopened = restarted.win
  reopened.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  reopened.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.stack || error.message}`))
  const projectCard = reopened.locator('[data-project-card="true"]')
  await expect(projectCard).toHaveCount(1, { timeout: stationTimeout({ operations: 2 }) })
  await projectCard.press('Enter')
  await clickOrFail(reopened.getByRole('button', { name: '生成', exact: true }), '冷启动重开生成区')
  const expectedNodes = savedCanvas.nodes.map((node) => expect.objectContaining({
    id: node.id,
    kind: node.kind,
    ...(node.kind === 'director' ? { meta: expect.objectContaining({
      directorProject: node.meta.directorProject,
      ...(node.meta.cameraMoveVideo ? { cameraMoveVideo: node.meta.cameraMoveVideo } : {}),
    }) } : {}),
    ...(node.result?.url ? { result: expect.objectContaining({ url: node.result.url }) } : {}),
  }))
  let restored = null
  await expect.poll(async () => {
    restored = await reopened.evaluate(() => {
      const state = window.__nomiCanvasStore?.getState()
      return { nodes: state?.nodes ?? [], edges: state?.edges ?? [] }
    })
    return restored
  }, { timeout: stationTimeout({ operations: 2 }) }).toEqual({ nodes: expect.arrayContaining(expectedNodes), edges: savedCanvas.edges })
  expect(restored.nodes).toHaveLength(savedCanvas.nodes.length)
  await clickOrFail(canvasFitViewButton(reopened), '冷启动画布适应视图')
  const sentImageId = savedCanvas.nodes.find((node) => node.meta?.source === 'director' && node.kind === 'image').id
  const restoredImage = reopened.locator(`[data-node-id="${sentImageId}"] img`).first()
  await expectVisible(restoredImage, '冷启动后导演截图没有在画布显示')
  await expect.poll(() => restoredImage.evaluate((element) => element.complete && element.naturalWidth > 0)).toBe(true)
  await screenshotSettled(reopened, { path: path.join(shotsDir, '13-saved-reopened.png') })
  // 适应视图可能落在细节线（40%）以下：远看的卡是轻量卡，「打开」在整卡上，先点一下选中（人也是这么做）。
  const reopenedDirector = reopened.locator(`[data-node-id="${DIRECTOR_ID}"]`)
  if (await reopenedDirector.getAttribute('data-render-mode') === 'lightweight') await clickOrFail(reopenedDirector, '冷启动选中导演卡')
  await clickOrFail(reopenedDirector.getByTestId('director-node-open'), '冷启动重开原导演场景')
  await enterRefine(reopened)
  await clickOrFail(reopened.getByTestId('director-scene-menu'), '冷启动·顶栏·▤ 图层名 ▾（大纲）')
  await expectVisible(reopened.getByTestId('director-outliner-row').filter({ hasText: '角色' }).first(), '冷启动后导演角色未恢复')
  await expectVisible(reopened.getByTestId('director-outliner-row').filter({ hasText: '正面中景' }).first(), '冷启动后机位未恢复')
  const savedCharacter = savedCanvas.nodes.find((node) => node.id === DIRECTOR_ID).meta.directorProject.scenes
    .flatMap((scene) => scene.objects).find((object) => object.type === 'character')
  await reopened.waitForFunction((id) => {
    const extent = window.__nomiDirectorE2E?.boneExtentByEntity(id)
    return extent && extent.maxY - extent.minY > 1
  }, savedCharacter.id)
  await expect.poll(() => countPipCharacterPixels(reopened), { timeout: stationTimeout() }).toBeGreaterThan(100)
  await screenshotSettled(reopened, { path: path.join(shotsDir, '14-director-reopened.png') })
  check('⑤ 冷启动重开保留导演场景、PNG/MP4引用与连边', true)
} finally {
  await restarted.app.close()
}
check('无 console error', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '))
console.log(`\n截图在 ${shotsDir}`)
if (failures.length) {
  console.error(`✗ director-electron：${failures.length} 项失败 —— ${failures.join(' / ')}`)
  process.exit(1)
}
console.log('✓ director-electron：全部通过')
