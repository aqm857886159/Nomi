// 走查：拖多少素材进多少 / 同一张图连第二次只说已经连上了 / 同一条提示换了新话停满时长（2026-12-24）。
//
// 真实 Electron 窗口、真实磁盘文件、真实鼠标。素材只用仓库里登记的公开夹具（夜跑拿得到）：
// 真实镜头 real-shot-640x360.mp4 和从它抽的帧，克隆改名到临时目录。640x360 的小素材，量出来的毫秒数只和同一套素材比。
// 拖入与 canvas-drop-at-cursor.walk 同一种做法：setInputFiles 挂真文件，装进 DataTransfer 派发 drop
// （那条和其它导入走查要本机私有素材、不进夜跑，装不下本条）。
//
// 场景（不带 --scene 时全跑）：
//   import   一次拖 N 个（默认 45）：全部进画布、排开不叠；一步撤销、重做、重开。顺带记「松手→第一张卡」等数字（只记不判）。
//   connect  手动拉线：同一条边再连、同地址另一张卡再连，说「已经连上了」、不多画边。
//   toast    上一条提示还挂着就做下一步：两句都看得见；同一张目标卡又说一次，从头停满。
//   existing 画布上原来有卡时拖入一批：抓一张整批一起走，原来的卡不动。
//   library  从素材库一次上传多个：进来的整批选中。
//
// 用法：node tests/ux/canvas-import-connect.walk.mjs [--scene import] [--count 45] [--locale en] [--theme dark] [--min-window] [--label x]
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { expect, expectAbsent, expectVisible, proveProbe, screenshotSettled } from './_assert.mjs'
import { canvasFitView, newProjectEntry, openRailDrawer, railDrawerPanel, switchWorkspace } from './_shell.mjs'
import { MIN_WINDOW } from './_minWindow.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { deriveRegisteredFrames, requireRealMediaAssets } from './fixtures/realMedia.mjs'
import { makeTempDir } from '../../scripts/_test-temp.mjs'

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : fallback
}
const SCENE = arg('scene', 'all')
const COUNT = Number(arg('count', '45'))
const DRAG = 17
const LOCALE = arg('locale', 'zh') === 'en' ? 'en' : 'zh-CN'
const THEME = arg('theme', 'light')
const LABEL = arg('label', 'run')
const SMALL = process.argv.includes('--min-window')
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const OUT = walkEvidenceDir({ configured: path.join(repoRoot, 'tests/ux/shots/canvas-import-connect', `${LABEL}-${SCENE}-${LOCALE}-${THEME}${SMALL ? '-min' : ''}`) })
fs.mkdirSync(OUT, { recursive: true })

const failures = []
const report = { scene: SCENE, locale: LOCALE, theme: THEME, label: LABEL }
function check(ok, label, detail) {
  const line = `${label} ${JSON.stringify(detail ?? null)}`
  if (ok) console.log(`  PASS ${line}`)
  else { console.error(`  FAIL ${line}`); failures.push(line) }
}

let tempRoot = makeTempDir('canvas-import-connect-')
const mediaDir = makeTempDir('canvas-import-connect-media-')
const video = requireRealMediaAssets(['video-ai-shot-640x360']).assets.get('video-ai-shot-640x360').file
const stills = deriveRegisteredFrames('image-ai-shot-frame-png', path.join(mediaDir, 'frames'),
  ['0.5', '1.0', '1.5', '2.0', '2.5', '3.0'].map((at) => ({ at, name: `frame-${at}.png` })))

let batch = 0
/** 2:1 的图 + 视频，文件名各不相同（去重按 名字 + 类型 + 大小）。 */
function mediaFiles(count) {
  batch += 1
  return Array.from({ length: count }, (_, index) => {
    const isVideo = index % 3 === 2
    const file = path.join(mediaDir, `${isVideo ? 'shot' : 'still'}-${batch}-${String(index + 1).padStart(3, '0')}${isVideo ? '.mp4' : '.png'}`)
    fs.copyFileSync(isVideo ? video : stills[index % stills.length], file, fs.constants.COPYFILE_FICLONE)
    return file
  })
}

let app
let win
const getWin = () => {
  if (!app) return win
  const live = app.windows().filter((candidate) => !candidate.isClosed())
  win = live.find((candidate) => /projectId=/.test(candidate.url())) || live[live.length - 1] || win
  return win
}
const pageErrors = []
async function boot() {
  const launched = await launchNomiApp({
    name: 'canvas-import-connect',
    tempRoot,
    args: ['--no-proxy-server'],
    settleMs: 0,
    initialLocalStorage: {
      'nomi:locale:v1': LOCALE,
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
      'nomi-color-scheme': THEME,
      __nomiE2E: '1',
    },
  })
  app = launched.app
  win = launched.win
  win.on('pageerror', (error) => pageErrors.push(String(error?.message || error)))
  win.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text().slice(0, 500)) })
  app.on('window', (next) => next.on('pageerror', (error) => pageErrors.push(String(error?.message || error))))
  await getWin().waitForLoadState('domcontentloaded')
  if (SMALL) {
    await (await app.browserWindow(getWin())).evaluate((bw, size) => bw.setContentSize(size.width, size.height), MIN_WINDOW)
    await getWin().setViewportSize(MIN_WINDOW)
  }
}

async function enterNewProject() {
  const entry = newProjectEntry(getWin())
  await expect(entry).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
  await entry.click()
  await expect.poll(() => /projectId=/.test(getWin().url()), { timeout: stationTimeout({ operations: 2 }) }).toBe(true)
  await switchWorkspace(getWin(), 'generation')
  await expect(getWin().locator('[data-nomi-generation-canvas-import-target="true"]').first()).toBeVisible({ timeout: stationTimeout() })
}

const projectId = () => new URL(getWin().url()).searchParams.get('projectId')
    || /projectId=([^&#]+)/.exec(getWin().url())?.[1]
const canvasOnDisk = async (id) => (await getWin().evaluate((pid) => window.nomiDesktop.projects.readAsync(pid), id))?.payload?.generationCanvas ?? { nodes: [], edges: [] }
const stageBox = () => getWin().evaluate(() => {
  const r = document.querySelector('.react-flow').getBoundingClientRect()
  return { x: r.left, y: r.top, width: r.width, height: r.height }
})

async function dropFiles(files, point) {
  const page = getWin()
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.setAttribute('data-walk-drop-source', 'true')
    input.style.display = 'none'
    document.body.appendChild(input)
  })
  await page.locator('input[data-walk-drop-source="true"]').setInputFiles(files)
  await page.evaluate(({ x, y }) => {
    const input = document.querySelector('input[data-walk-drop-source="true"]')
    const hit = document.elementFromPoint(x, y)
    const dt = new DataTransfer()
    for (const file of input.files) dt.items.add(file)
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }
    // 松手时刻与第一张卡出现的时刻都在页面里记，不受走查往返耗时影响。
    const probe = window.__importProbe = { t0: 0, firstCard: 0, frames: [], longTasks: 0, running: true }
    new MutationObserver((_, observer) => {
      if (document.querySelector('.react-flow__node')) { probe.firstCard = performance.now() - probe.t0; observer.disconnect() }
    }).observe(document.body, { childList: true, subtree: true })
    new PerformanceObserver((list) => { probe.longTasks += list.getEntries().length }).observe({ type: 'longtask' })
    let last = 0
    const tick = (now) => { if (last) probe.frames.push(now - last); last = now; if (probe.running) requestAnimationFrame(tick) }
    hit.dispatchEvent(new DragEvent('dragenter', init))
    hit.dispatchEvent(new DragEvent('dragover', init))
    probe.t0 = performance.now()
    requestAnimationFrame(tick)
    hit.dispatchEvent(new DragEvent('drop', init))
    input.remove()
  }, point)
}

const shot = (name) => screenshotSettled(getWin(), { path: path.join(OUT, `${name}.png`) })
const filled = (canvas) => canvas.nodes.filter((node) => node.result?.url && node.status === 'success').length
const fitView = () => canvasFitView(getWin())
const nodeCount = async (id) => (await canvasOnDisk(id)).nodes.length
const settleNodes = async (id, total, done, operations = 4) => {
  await expect.poll(async () => { const canvas = await canvasOnDisk(id); return `${canvas.nodes.length}/${filled(canvas)}` },
    { timeout: stationTimeout({ operations }) }).toBe(`${total}/${done}`)
}

async function sceneImport() {
  const files = mediaFiles(COUNT)
  await boot()
  await enterNewProject()
  const id = projectId()
  const stage = await stageBox()
  const started = Date.now()
  await dropFiles(files, { x: Math.round(stage.x + stage.width * 0.2), y: Math.round(stage.y + stage.height * 0.2) })
  // 导入进行中真鼠标拖画布（空白处按下来回拖），帧间隔由页面里的 rAF 记。
  const from = { x: Math.round(stage.x + stage.width * 0.92), y: Math.round(stage.y + stage.height * 0.12) }
  for (let index = 0; index < 6; index += 1) {
    await getWin().mouse.move(from.x, from.y)
    await getWin().mouse.down({ button: 'middle' })
    await getWin().mouse.move(from.x - 120, from.y + 60, { steps: 20 })
    await getWin().mouse.move(from.x, from.y, { steps: 20 })
    await getWin().mouse.up({ button: 'middle' })
  }
  await settleNodes(id, COUNT, COUNT, 12)
  const allFilledMs = Date.now() - started
  const probe = await getWin().evaluate(() => {
    const p = window.__importProbe
    p.running = false
    const sorted = [...p.frames].sort((a, b) => a - b)
    const at = (q) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] || 0)
    return { firstCardMs: Math.round(p.firstCard), frames: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1), longTasks: p.longTasks }
  })
  const placed = (await canvasOnDisk(id)).nodes.map((node) => ({ ...node.position, w: node.size?.width ?? 320, h: node.size?.height ?? 240 }))
  const overlaps = placed.flatMap((a, i) => placed.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)).length
  report.import = { dropped: COUNT, allFilledMs, ...probe, overlaps }
  check(overlaps === 0, `拖 ${COUNT} 个全部进画布且填好、排开不叠`, report.import)
  await fitView()
  await shot(`01-after-drop-${COUNT}`)

  await getWin().keyboard.press(`${MOD}+z`)
  await settleNodes(id, 0, 0)
  check(true, '一步撤销把这次拖进来的卡全收回', 0)
  await shot('02-after-one-undo')
  await getWin().keyboard.press(`${MOD}+Shift+z`)
  await settleNodes(id, COUNT, COUNT)
  check(true, '重做全回来', COUNT)

  await app.close()
  await boot()
  await settleNodes(id, COUNT, COUNT)
  check(await nodeCount(id) === COUNT, '关掉重开还在', COUNT)
  await shot('03-reopened')
}

/** 预先写好一个项目（真图落在项目素材目录里），connect 场景从项目库打开它。 */
const SEED_ID = 'import-connect-seed'
const SEED_NAME = 'Import connect'
function seedProject(projectsDir, buildNodes) {
  const root = path.join(projectsDir, SEED_ID)
  const assetsDir = path.join(root, 'assets/generated')
  fs.mkdirSync(assetsDir, { recursive: true })
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  fs.copyFileSync(stills[0], path.join(assetsDir, 'still.png'), fs.constants.COPYFILE_FICLONE)
  const result = (id) => ({ id: `${id}-result`, type: 'image', url: `nomi-local://asset/${SEED_ID}/assets/generated/still.png`, createdAt: 1 })
  const image = (id, title, x, y) => ({ id, kind: 'image', categoryId: 'shots', prompt: '', title, position: { x, y }, size: { width: 300, height: 169 }, status: 'success', result: result(id), history: [result(id)], meta: { imageWidth: 640, imageHeight: 360, previewHeight: 169 } })
  const nodes = buildNodes(image)
  const payload = { workbenchDocument: null, timeline: null, generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] }, storyboardPlan: null, storyboardPlanCommitted: false }
  const project = { id: SEED_ID, name: SEED_NAME, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: root, ...payload, payload }
  for (const name of ['project.json', '.nomi/project.json']) fs.writeFileSync(path.join(root, name), JSON.stringify(project))
  return nodes
}

const nodeSel = (id) => `.react-flow__node[data-id="${id}"]`
async function openSeeded(cards) {
  await getWin().locator('[data-project-card]', { hasText: SEED_NAME }).first().click()
  await expect.poll(() => /projectId=/.test(getWin().url()), { timeout: stationTimeout({ operations: 4 }) }).toBe(true)
  await expect(getWin().locator('.react-flow__node')).toHaveCount(cards, { timeout: stationTimeout({ operations: 2 }) })
  await fitView()
}
const blank = async () => {
  const pane = await stageBox()
  await getWin().keyboard.press('Escape')
  await getWin().mouse.click(pane.x + pane.width * 0.96, pane.y + pane.height * 0.55)
}
/** 四张卡的连线场：左两张同地址的图，右边一个视频节点一个图片节点。 */
async function openWireBoard() {
  const video = { id: 'n-video', kind: 'video', categoryId: 'shots', prompt: '', title: 'V', position: { x: 760, y: 200 }, size: { width: 340, height: 191 }, status: 'idle', meta: {} }
  const picture = { id: 'n-picture', kind: 'image', categoryId: 'shots', prompt: '', title: 'P', position: { x: 760, y: 500 }, size: { width: 340, height: 191 }, status: 'idle', meta: {} }
  seedProject(path.join(tempRoot, 'projects'), (image) => [image('n-a', 'A', 220, 120), image('n-b', 'B', 220, 420), video, picture])
  await boot()
  await openSeeded(4)
}
const storeState = () => getWin().evaluate(() => {
  const state = window.__nomiCanvasStore?.getState()
  return state ? { nodes: state.nodes.map((node) => ({ id: node.id, x: Math.round(node.position.x), y: Math.round(node.position.y) })), edges: state.edges.map((edge) => ({ source: edge.source, target: edge.target, mode: edge.mode })) } : null
})
async function dragWire(sourceId, targetId) {
  const handle = getWin().locator(`${nodeSel(sourceId)} .react-flow__handle[data-handleid="source-right"]`)
  await getWin().locator(nodeSel(sourceId)).hover()
  const icon = handle.locator('.generation-canvas-react-flow__handle-icon')
  await expect(icon).toBeVisible()
  const from = await icon.boundingBox()
  const to = await getWin().locator(nodeSel(targetId)).boundingBox()
  await getWin().mouse.move(from.x + from.width / 2, from.y + from.height / 2, { steps: 6 })
  await getWin().mouse.down()
  await getWin().mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 })
  await getWin().mouse.up()
}

const toasts = () => getWin().locator('.mantine-Notification-root')
const edgeCount = async () => (await storeState()).edges.length

async function sceneConnect() {
  await openWireBoard()
  const already = uiText(LOCALE, 'connection.alreadyConnectedImage')
  report.connect = []
  for (const [step, source, target, added] of [
    ['first', 'n-a', 'n-picture', 1], ['same-edge', 'n-a', 'n-picture', 0], ['twin-url', 'n-b', 'n-picture', 0],
    ['video-first', 'n-a', 'n-video', 1], ['video-same', 'n-a', 'n-video', 0], ['video-third', 'n-a', 'n-video', 0], ['video-twin', 'n-b', 'n-video', 0],
  ]) {
    const before = await edgeCount()
    await dragWire(source, target)
    const said = getWin().getByText(already).first()
    let proof = null
    if (added) await expect.poll(edgeCount, { timeout: stationTimeout() }).toBe(before + 1)
    else {
      await expectVisible(said, `${step}：说已经连上了`)
      proof = await proveProbe(toasts(), `${step} 的提示`)
    }
    const after = await edgeCount()
    check(after === before + added, `${step}：${added ? '连上一条' : '说已经连上了、不多画边'}`, { before, after })
    await shot(`connect-${report.connect.length + 1}-${step}`)
    report.connect.push({ step, before, after })
    await blank()
    // 上一条提示先自己收掉，下一步读到的话才是下一步说的。
    if (proof) await expectAbsent(toasts(), { provenBy: proof, message: '提示到点收掉' }, stationTimeout({ operations: 2 }))
  }
}

/** 画面上此刻每一条提示的原话，以及它是不是真看得见（中心点没被别的东西压住）。 */
const notices = () => getWin().evaluate(() => [...document.querySelectorAll('.mantine-Notification-root')].map((element) => {
  const rect = element.getBoundingClientRect()
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
  return { text: element.innerText.replace(/\s+/g, ' ').trim(), top: Math.round(rect.top), visible: element.contains(hit) && Number(getComputedStyle(element).opacity) > 0.5 }
}))

/** 上一条提示还挂着就做下一步：两句都看得见；同一张目标卡又说一次，从头停满。 */
async function sceneToast() {
  await openWireBoard()
  const already = uiText(LOCALE, 'connection.alreadyConnectedImage')
  const connect = async (source, target) => {
    const before = await edgeCount()
    await dragWire(source, target)
    await expect.poll(edgeCount, { timeout: stationTimeout() }).toBe(before + 1)
    await blank()
  }
  await connect('n-a', 'n-picture')
  await connect('n-a', 'n-video')
  // 刚拖完素材：混进一个画布不收的文件，让导入自己挂一条提示，紧接着连第二次。
  const junk = path.join(mediaDir, 'notes.txt')
  fs.writeFileSync(junk, 'x')
  const stage = await stageBox()
  await dropFiles([...mediaFiles(1), junk], { x: Math.round(stage.x + stage.width * 0.5), y: Math.round(stage.y + stage.height * 0.85) })
  await expectVisible(toasts().first(), '拖入自己的提示')
  await dragWire('n-a', 'n-picture')
  await expectVisible(getWin().getByText(already).first(), '第二句出来了')
  // 第二条是淡入的：按「两条都看得见」这个条件等，等不到就把最后一眼记下来判红。
  let stacked = []
  await expect.poll(async () => {
    stacked = await notices()
    return stacked.length === 2 && stacked.every((item) => item.visible)
  }, { timeout: stationTimeout() }).toBe(true).catch(() => {})
  check(stacked.length === 2 && stacked.every((item) => item.visible), '两句同时看得见', stacked)
  await shot('toast-1-stacked')
  await blank()
  const proof = await proveProbe(toasts(), '挂着的提示')
  await expectAbsent(toasts(), { provenBy: proof, message: '提示到点收掉' }, stationTimeout({ operations: 2 }))

  // 带按钮的提示停 8 秒。第一次之后过 5 秒再说一次：从头停满就还能看约 8 秒，沿用旧计时只剩约 3 秒。
  await dragWire('n-a', 'n-picture')
  await expectVisible(getWin().getByText(already).first(), '第一次')
  const first = Date.now()
  await blank()
  await expect.poll(() => Date.now() - first, { timeout: stationTimeout({ operations: 2 }) }).toBeGreaterThan(5000)
  await dragWire('n-b', 'n-picture')
  const second = Date.now()
  await blank()
  await toasts().first().waitFor({ state: 'detached', timeout: stationTimeout({ operations: 4 }) })
  report.secondNoticeLivesMs = Date.now() - second
  check(report.secondNoticeLivesMs >= 7000, '同一张目标卡又说一次，停满它该停的时长', report.secondNoticeLivesMs)
}

/** 画布上原来就有卡：在空白处拖进一批，看新卡有没有压到老卡。 */
async function sceneExisting() {
  seedProject(path.join(tempRoot, 'projects'), (image) => [image('old-1', 'old 1', 220, 120), image('old-2', 'old 2', 600, 120), image('old-3', 'old 3', 220, 420)])
  const files = mediaFiles(DRAG)
  await boot()
  await openSeeded(3)
  const at = arg('at', 'below')
  const box = await getWin().evaluate(() => {
    const rects = [...document.querySelectorAll('.react-flow__node')].map((node) => node.getBoundingClientRect())
    return { left: Math.min(...rects.map((r) => r.left)), top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) }
  })
  const point = at === 'left' ? { x: Math.round(box.left - 90), y: Math.round(box.top + 60) } : { x: Math.round(box.left + 100), y: Math.round(box.bottom + 110) }
  await dropFiles(files, point)
  await expect.poll(async () => filled(await canvasOnDisk(SEED_ID)), { timeout: stationTimeout({ operations: 6 }) }).toBe(DRAG + 3)
  const all = (await canvasOnDisk(SEED_ID)).nodes.map((node) => ({ old: node.id.startsWith('old-'), ...node.position, w: node.size?.width ?? 320, h: node.size?.height ?? 240 }))
  const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  report.existing = {
    at, count: DRAG,
    newOverOld: all.filter((node) => !node.old && all.some((old) => old.old && hits(node, old))).length,
    newOverNew: all.filter((node, i) => !node.old && all.slice(i + 1).some((other) => !other.old && hits(node, other))).length,
    columns: new Set(all.filter((node) => !node.old).map((node) => node.x)).size,
  }
  await fitView()
  await shot(`existing-${at}-${DRAG}`)
  // 整批选中：抓其中一张拖开，这批一起走，原来三张不动、露出来。
  const before = (await canvasOnDisk(SEED_ID)).nodes
  const grab = await getWin().evaluate(() => {
    const inOld = (element) => element.getAttribute('data-id').startsWith('old-')
    for (const element of [...document.querySelectorAll('.react-flow__node')].reverse()) {
      if (inOld(element)) continue
      const rect = element.getBoundingClientRect()
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
      if (element.contains(document.elementFromPoint(x, y))) return { x, y }
    }
    return null
  })
  await getWin().mouse.move(grab.x, grab.y)
  await getWin().mouse.down()
  await getWin().mouse.move(grab.x + 420, grab.y + 40, { steps: 20 })
  await getWin().mouse.up()
  await expect.poll(async () => (await canvasOnDisk(SEED_ID)).nodes.filter((node) => !node.id.startsWith('old-') && node.position.x !== before.find((b) => b.id === node.id).position.x).length,
    { timeout: stationTimeout() }).toBe(DRAG)
  const after = (await canvasOnDisk(SEED_ID)).nodes
  const delta = (node) => { const b = before.find((item) => item.id === node.id); return `${Math.round(node.position.x - b.position.x)},${Math.round(node.position.y - b.position.y)}` }
  report.existing.moved = [...new Set(after.filter((node) => !node.id.startsWith('old-')).map(delta))]
  report.existing.oldMoved = after.filter((node) => node.id.startsWith('old-') && delta(node) !== '0,0').length
  check(report.existing.moved.length === 1 && report.existing.oldMoved === 0, '整批一起走、原来三张没动', report.existing)
  await shot(`existing-${at}-${DRAG}-dragged`)
}

/** 素材库的上传钮一次选多个。 */
async function sceneLibrary() {
  const files = mediaFiles(3)
  await boot()
  await enterNewProject()
  await openRailDrawer(getWin(), 'assets')
  await railDrawerPanel(getWin(), 'assets').locator('input[type="file"]').first().setInputFiles(files)
  await settleNodes(projectId(), 3, 3)
  const selected = await getWin().evaluate(() => window.__nomiCanvasStore.getState().selectedNodeIds.length)
  check(selected === 3, '素材库一次上传 3 个，整批选中', selected)
  await shot('library-selected')
}

const SCENES = { import: sceneImport, connect: sceneConnect, toast: sceneToast, existing: sceneExisting, library: sceneLibrary }
try {
  for (const [name, run] of Object.entries(SCENES)) {
    if (SCENE !== 'all' && SCENE !== name) continue
    console.log(`== ${name}`)
    await app?.close().catch(() => {})
    app = undefined
    // 每个场景一套干净的项目库。existing 拖的张数单独定（默认 17）。
    fs.rmSync(tempRoot, { recursive: true, force: true })
    tempRoot = makeTempDir('canvas-import-connect-')
    await run()
  }
} catch (error) {
  failures.push(`走查中途异常：${String(error?.stack || error).slice(0, 1200)}`)
  console.error(failures.at(-1))
  await getWin()?.screenshot({ path: path.join(OUT, 'zz-error.png') }).catch(() => {})
} finally {
  report.pageErrors = pageErrors.slice(0, 10)
  report.failures = failures
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  await app?.close().catch(() => {})
  fs.rmSync(mediaDir, { recursive: true, force: true })
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
process.exit(failures.length ? 1 : 0)
