import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 真实项目形状的时间轴手势量具：预览页全局时间轴上 ≥4 段、首尾相接、没有转场的真实视频轨（真实 AI 镜头，不是纯色合成），
// 真鼠标（CDP 输入）逐项真拖，量「拖不动」的几条判据。零模型额度；隔离临时资料；素材用仓库登记过的真实镜头
// （tests/ux/real-media-fixtures.json 的 video-canvas-follow-hand-1080p15），四段各一份拷贝 = 四个不同的 src，切点真换源。
// 为什么有它：clip-gesture-ownership 的全局时间轴夹具只有一段图片，没有相邻片段、没有邻居可越过，还专门断言「丢捕获 → 回滚」，
// 量不到换序与越过邻居；feel / perf 夹具没有拖动结果这一项。
// 用法：pnpm run build && node tests/ux/timeline-drag-real-shape.walk.mjs
//   环境：NOMI_WALK_LOCALE=zh-CN|en  NOMI_WALK_SCHEME=light|dark  TLDRAG_ONLY=<项目编号,逗号分隔>
// 判据编号对应 docs 里 L-preview-repro 报告 §3：
//   3.2b 有空位时向右越过邻居：换序成功、拖动中不丢 pointer capture
//   3.2c 拖末段向左进片头空位：换序成功、拖动中比例不变
//   3.2+ 正例：不越过邻居进空位成功；向左越过邻居进空位成功
//   3.3  拖完片段播放头不动（进空位 / 越过邻居 / 被拒，三种松手都一样）
//   row- 往最上面、画面最下面、两行中间拖：亮出一条，松手真多一行，落点和亮着的那个框分毫不差；拖空的行自己收；撤销一次退干净
//   3.4  播放中连续拖时间刻度 10 次（每次跨切点），松手 1.5s 后仍在播、舞台 video 没停
import { launchNomiApp } from './_launchApp.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stationTimeout } from './_station-budget.mjs'
import { buildWorld } from './_world.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { expectAbsent, proveProbe } from './_assert.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const LOCALE = process.env.NOMI_WALK_LOCALE ?? 'zh-CN'
const SCHEME = process.env.NOMI_WALK_SCHEME ?? 'light'
const SHOT_DIR = walkEvidenceDir()
const ONLY = process.env.TLDRAG_ONLY ? new Set(process.env.TLDRAG_ONLY.split(',')) : null

const SOURCE_VIDEO = path.join(repoRoot, 'tests/ux/fixtures/canvas-follow-hand-1080p15.mp4')
const FPS = 30
const CLIP_FRAMES = 150 // 5 秒一段
const CLIP_COUNT = 4
const SCRUB_ROUNDS = 10
// 长短不一、带空位的几种排法（帧）：等长紧排照不到「长的挪到短的前面」和「换过去停在哪」。
const SHAPES = {
  'edge-long': [[0, 150], [150, 450]],
  'edge-when': [[0, 30], [30, 330], [330, 480], [480, 630]],
  'edge-min': [[0, 30], [30, 330]],
  'gap-line': [[0, 120], [120, 240], [300, 420]],
  'line-true': [[0, 150], [150, 450], [450, 600]],
  'line-name': [[30, 150], [150, 270], [330, 450]],
}
const spansOf = (point) => SHAPES[point] ?? Array.from({ length: CLIP_COUNT }, (_, index) => [index * CLIP_FRAMES, (index + 1) * CLIP_FRAMES])

const results = []
// 「不存在」类判据只认带基线的断言：先 proveProbe 证明这个探针在这一屏测得到东西，再 expectAbsent；红了记成假，不抛（走查要把后面几项跑完）。
const holdsAbsent = async (locator, proof, message) => {
  try {
    await expectAbsent(locator, { provenBy: proof, message }, 3000)
    return true
  } catch {
    return false
  }
}
const record = (point, name, pass, detail = {}) => {
  const item = { point, name, pass: Boolean(pass), ...detail }
  results.push(item)
  console.log(`${item.pass ? 'PASS' : 'FAIL'} ${point} ${name} ${JSON.stringify(detail)}`)
}
const wanted = (point) => !ONLY || ONLY.has(point)

function buildTimeline(projectId, point = '') {
  const clips = spansOf(point).map(([startFrame, endFrame], index) => {
    const offsetStartFrame = index * 100
    return {
      id: `clip-${index + 1}`, type: 'video', sourceNodeId: `node-${index + 1}`, label: `S${index + 1}`,
      startFrame, endFrame,
      frameCount: 450, offsetStartFrame, offsetEndFrame: Math.max(0, 450 - offsetStartFrame - (endFrame - startFrame)),
      url: `nomi-local://asset/${encodeURIComponent(projectId)}/assets/generated/shot-${index + 1}.mp4`,
    }
  })
  const voices = point !== 'row-voice' ? [] : clips.map((clip, index) => ({ ...clip, id: `voice-${index + 1}`, type: 'audio', sourceNodeId: `voice-node-${index + 1}`, startFrame: clip.startFrame + 10, endFrame: clip.endFrame - 10, offsetEndFrame: clip.offsetEndFrame + 20 }))
  return { version: 1, fps: FPS, scale: 1.5, playheadFrame: 0, tracks: [
    { id: 'imageTrack', type: 'image', label: 'Image', clips: [] },
    { id: 'videoTrack', type: 'video', label: 'Video', clips },
    { id: 'audioTrack', type: 'audio', label: 'Audio', clips: voices },
  ], textClips: [], transitions: point === 'trans-orphan' ? [{ fromClipId: 'clip-2', toClipId: 'clip-3', type: 'dissolve', durationFrames: 12 }] : [] }
}

/** 中断那一刻：留图，说清「预览」那个点上最上面是谁、页面多久才答话、之前被占住过多久。页面不答话也要把这几样写出来。 */
async function sayWhereItStuck(win, point) {
  const asked = Date.now()
  const answer = (work) => Promise.race([work.catch((error) => error.message), new Promise((resolve) => setTimeout(resolve, stationTimeout({ operations: 1 }), '15 秒没答话'))])
  const seen = await answer(win.evaluate(() => {
    const button = document.querySelector('nav.nomi-stepper [data-mode="preview"]')
    const { x, y, width, height } = button?.getBoundingClientRect() ?? {}
    const top = button && document.elementFromPoint(x + width / 2, y + height / 2)
    const busy = []
    new PerformanceObserver((list) => {
      for (const { startTime, duration } of list.getEntries()) busy.push([Math.round(startTime), Math.round(duration)])
    }).observe({ type: 'longtask', buffered: true })
    return new Promise((resolve) => setTimeout(() => {
      resolve({ onTop: top?.outerHTML.slice(0, 240) ?? null, isPreview: Boolean(button?.contains(top)), now: Math.round(performance.now()), busiest: busy.sort((a, b) => b[1] - a[1]).slice(0, 5) })
    }, 200))
  }))
  const answeredMs = Date.now() - asked
  await answer(win.screenshot({ path: path.join(SHOT_DIR, `${LOCALE}-${SCHEME}-${point}-stuck.png`) }))
  console.log(`STUCK ${point} ${JSON.stringify({ answeredMs, seen })}`)
}

async function withProject(point, body) {
  const projectId = `tldrag-${point}`
  const root = makeTempDir('nomi-tldrag-')
  const world = buildWorld({
    rootDir: root,
    projects: [{
      id: projectId, name: projectId,
      payload: { timeline: buildTimeline(projectId, point), generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } } },
    }],
  })
  const projectRoot = world.projects[0].lastKnownRootPath ?? world.projects[0].rootPath
  const generatedDir = path.join(projectRoot, 'assets', 'generated')
  fs.mkdirSync(generatedDir, { recursive: true })
  for (let index = 0; index < CLIP_COUNT; index += 1) fs.copyFileSync(SOURCE_VIDEO, path.join(generatedDir, `shot-${index + 1}.mp4`))
  const launched = await launchNomiApp({
    name: `timeline-drag-${point}`, world,
    settleMs: 1200, args: ['--disable-gpu'], viewportSize: { width: 1280, height: 933 },
    mainRequire: [path.join(repoRoot, 'tests/ux/_quietWalk.cjs')],
    initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi-color-scheme': SCHEME, 'nomi:locale:v1': LOCALE },
  })
  const { app, win } = launched
  win.setDefaultTimeout(stationTimeout({ operations: 1 }))
  await (await app.browserWindow(win)).evaluate((window) => window.setIgnoreMouseEvents(true))
  try {
    await win.waitForLoadState('domcontentloaded')
    const card = win.locator('[data-project-card]', { hasText: projectId }).first()
    await card.waitFor({ state: 'visible' })
    await card.dblclick()
    await win.locator('nav.nomi-stepper [data-mode="preview"]').first().click()
    const panel = win.locator('[data-shortcut-surface="timeline"]:visible').first()
    await panel.locator('[data-testid="timeline-clip"]').first().waitFor({ state: 'visible' })
    await win.waitForTimeout(600)
    await body(makeKit(win, panel, point))
  } catch (error) {
    await sayWhereItStuck(win, point)
    throw error
  } finally {
    await app.close().catch(() => {})
  }
}

const timelineText = (key) => uiText(LOCALE === 'en' ? 'en' : 'zh-CN', key)
const addSeams = (panel) => panel.locator(`button[data-timeline-seam="add"][aria-label="${timelineText('timelinePreview.previewInspector.addTransition')}"]`)

function makeKit(win, panel, point) {
  const clipLoc = (index) => panel.locator(`[data-testid="timeline-clip"][data-clip-id="clip-${index}"]`)
  const box = (loc) => loc.boundingBox()
  const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
  // 每帧多少像素：用一段没裁过的片段的宽度反算（不读 store，只看屏幕上看得到的）。
  const pxPerFrame = async (index) => ((await box(clipLoc(index))).width + 1) / (spansOf(point)[index - 1][1] - spansOf(point)[index - 1][0])
  const shot = (name) => win.screenshot({ path: path.join(SHOT_DIR, `${LOCALE}-${SCHEME}-${point}-${name}.png`) })
  return { point, win, panel, clipLoc, box, center, pxPerFrame, shot }
}

// 屏幕上从左到右的片段顺序（clip id 列表）：量「顺序变没变」只看用户看得到的东西。
async function visualOrder(kit) {
  const items = []
  for (let index = 1; index <= CLIP_COUNT; index += 1) {
    const loc = kit.clipLoc(index)
    if (await loc.count()) items.push({ index, x: (await kit.box(loc)).x })
  }
  return items.sort((a, b) => a.x - b.x).map((item) => item.index)
}

// 播放头所在的帧：播放头横坐标减去标尺 0 刻度的横坐标，再除以每帧像素。
// 不能只比像素：松手后时间轴会按新总时长重新适配比例，同一帧的像素位置会变。
async function playheadFrameNow(kit) {
  const ph = (await kit.box(kit.panel.locator('.workbench-timeline__playhead').first())).x
  const origin = (await kit.box(kit.panel.locator('.workbench-timeline__ruler-tick[data-origin="true"]').first())).x
  return (ph - origin) / (await anyPxPerFrame(kit))
}
async function anyPxPerFrame(kit) {
  for (let index = 1; index <= CLIP_COUNT; index += 1) {
    if (await kit.clipLoc(index).count()) return kit.pxPerFrame(index)
  }
  throw new Error('没有片段')
}

async function dragClip(kit, index, dxPx, { watchCapture = false, midSample = null } = {}) {
  const loc = kit.clipLoc(index)
  const b = await kit.box(loc)
  // 抓片段中间偏上，避开两端 16px 的裁剪把手。
  const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  if (watchCapture) {
    await loc.evaluate((el) => {
      el.__lostCapture = 0
      el.addEventListener('lostpointercapture', () => { el.__lostCapture += 1 })
    })
  }
  await kit.win.mouse.move(from.x, from.y)
  await kit.win.mouse.down()
  const steps = 24
  const samples = []
  for (let step = 1; step <= steps; step += 1) {
    await kit.win.mouse.move(from.x + (dxPx * step) / steps, from.y)
    if (midSample && step % 6 === 0) samples.push(await midSample())
    await kit.win.waitForTimeout(16)
  }
  await kit.win.waitForTimeout(80)
  const lostBeforeUp = watchCapture ? await loc.evaluate((el) => el.__lostCapture).catch(() => -1) : 0
  const draggingBeforeUp = await loc.getAttribute('data-dragging').catch(() => null)
  await kit.win.mouse.up()
  await kit.win.waitForTimeout(250)
  return { lostBeforeUp, draggingBeforeUp, samples }
}

/** 按住一段，一个像素一个像素推出去，再原路推回来：每次换位发生在推了多少像素的时候。 */
async function pushAndBack(kit, index, dxPx, { free = false } = {}) {
  const b = await kit.box(kit.clipLoc(index))
  const from = kit.center(b)
  const orderNow = () => kit.panel.locator('[data-testid="timeline-clip"]').evaluateAll((nodes) => nodes.map((node) => [node.dataset.clipId, node.getBoundingClientRect().x]).sort((a, c) => a[1] - c[1]).map(([id]) => id).join())
  await kit.win.mouse.move(from.x, from.y)
  await kit.win.mouse.down()
  const tempKey = process.platform === 'darwin' ? 'Meta' : 'Control'
  if (free) await kit.win.keyboard.down(tempKey) // 按下之后再按住 ⌘ / Ctrl 拖，不吸附
  const turns = { out: [], back: [] }
  let last = await orderNow()
  const step = Math.sign(dxPx)
  const push = async (leg, px) => {
    await kit.win.mouse.move(from.x + px, from.y)
    const order = await orderNow()
    if (order !== last) turns[leg].push(Math.abs(px))
    last = order
  }
  for (let px = step; Math.abs(px) <= Math.abs(dxPx); px += step) await push('out', px)
  await panelShot(kit, `push-${index}-far`)
  for (let px = dxPx - step; px * step >= 0; px -= step) await push('back', px)
  await kit.win.mouse.up()
  if (free) await kit.win.keyboard.up(tempKey)
  await kit.win.waitForTimeout(250)
  return turns
}

/** 拖到吸附线亮着就松手，返回最后一次看到的线在哪。 */
async function dragToLine(kit, index, dxPx) {
  const guide = kit.panel.locator('.workbench-timeline__snap-guide')
  const seen = []
  await dragClip(kit, index, dxPx, { midSample: async () => {
    seen.push(await guide.count() ? (await kit.box(guide)).x : null)
    await panelShot(kit, `f${seen.length}`)
  } })
  await panelShot(kit, 'release')
  return seen.at(-1)
}

async function panelShot(kit, name) {
  const b = await kit.box(kit.panel)
  await kit.win.screenshot({ path: path.join(SHOT_DIR, `${LOCALE}-${SCHEME}-${kit.point}-${name}.png`), clip: { x: b.x, y: b.y, width: b.width, height: Math.min(b.height, 260) } })
}

async function removeClip(kit, index) {
  await kit.clipLoc(index).click({ position: { x: 40, y: 12 } })
  await kit.win.keyboard.press('Shift+Delete') // ⌫ 会让后面靠上来；这里要的是空位
  await kit.win.waitForTimeout(300)
  if (await kit.clipLoc(index).count()) throw new Error(`clip-${index} 没删掉`)
}

async function clickRulerAtFrame(kit, frame) {
  const ruler = kit.panel.locator('.workbench-timeline__ruler-content').first()
  const rb = await kit.box(ruler)
  const ppf = await kit.pxPerFrame(1)
  await kit.win.mouse.click(rb.x + frame * ppf, rb.y + rb.height / 2)
  await kit.win.waitForTimeout(200)
}

/** 屏上从上到下每一行：是画面还是声音、第几层、里面有谁。 */
const rowsNow = (kit) => kit.panel.locator('[data-testid="timeline-track"][data-row-layer]').evaluateAll((nodes) => nodes
  .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
  .map((row) => `${row.dataset.rowKind} ${row.dataset.rowLayer}: ${[...row.querySelectorAll('[data-testid="timeline-clip"]')].map((clip) => [clip.dataset.clipId.replace('clip-', ''), clip.getBoundingClientRect().x]).sort((a, b) => a[1] - b[1]).map(([id]) => id).join(' ')}`))

/**
 * 按住一段，拖到某一行的上面、下面、紧贴着它下沿的缝，或它里面，停住看一眼，松手。
 * 只认屏幕：亮着的那条写着什么、落点的框在哪、别的行在按住期间有没有上下跳、松手以后那一段在哪。
 */
async function carryToEdge(kit, index, { layer, side, dxPx = 0 }) {
  const loc = kit.clipLoc(index)
  const from = kit.center(await kit.box(loc))
  const still = kit.clipLoc(1)
  await kit.win.mouse.move(from.x, from.y)
  await kit.win.mouse.down()
  await kit.win.mouse.move(from.x + 8, from.y, { steps: 3 })
  const top = (await kit.box(still)).y
  const row = await kit.box(kit.panel.locator(`[data-row-kind="picture"][data-row-layer="${layer}"]`))
  await kit.win.mouse.move(from.x + dxPx, { top: row.y - 8, bottom: row.y + row.height + 10, seam: row.y + row.height + 1, middle: row.y + row.height / 2 }[side], { steps: 24 })
  await kit.win.waitForTimeout(200)
  const lit = kit.panel.locator('[data-timeline-new-row="lit"], [data-timeline-new-row="between"]')
  const said = await lit.count() ? (await lit.first().innerText()).trim() : null
  const outline = kit.panel.locator('[data-timeline-outline="landing"]')
  const shown = await outline.count() ? await kit.box(outline.first()) : null
  const jumped = Math.round(Math.abs((await kit.box(still)).y - top) * 10) / 10
  const strip = await lit.count() ? (await kit.box(lit.first())).height : 0
  const between = await lit.count() > 0 && await lit.first().getAttribute('data-timeline-new-row') === 'between'
  await kit.shot(`hold-${index}`)
  const held = (await kit.box(still)).y
  await kit.win.mouse.up()
  await kit.win.waitForTimeout(400)
  const landed = await kit.box(loc)
  await kit.shot(`drop-${index}`)
  // 松手那一下：落下的在亮着的框里，别的行一像素不动，上下左右都算。插在两行中间时亮的是一条线：新的一行从线往上长，下沿贴着线。
  const offBy = shown && Math.round(Math.max(Math.abs(shown.x - landed.x), between ? Math.abs(shown.y - landed.y - landed.height) : Math.abs(shown.y - landed.y), Math.abs((await kit.box(still)).y - held)) * 10) / 10
  return { said, jumped, strip, offBy, rows: await rowsNow(kit) }
}
const says = (key) => uiText(LOCALE === 'en' ? 'en' : 'zh-CN', `timelineEditor.track.${key}`)
const undo = async (kit) => { await kit.win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z'); await kit.win.waitForTimeout(300) }

const points = {
  async 'row-over'(kit) {
    const before = await rowsNow(kit)
    const up = await carryToEdge(kit, 3, { layer: 0, side: 'top', dxPx: -120 })
    record('row-over', '拖过最上面：亮着「盖在上面一行」，松手真多一行，落点和亮着的框分毫不差，按住期间别的行不跳', Boolean(up.said?.startsWith(says('newRowOver'))) && up.offBy !== null && up.offBy < 1 && up.jumped < 1 && up.rows.join() === 'picture 1: 3,picture 0: 1 2 4', up)
    const back = await carryToEdge(kit, 3, { layer: 0, side: 'middle', dxPx: 0 })
    record('row-over', '拖回主行：不亮新行那条，拖空的那一行自己收了', back.said === null && back.rows.length === before.length, back)
    await undo(kit)
    await undo(kit)
    const undone = await rowsNow(kit)
    record('row-over', '两次撤销回到最初', undone.join() === before.join(), { undone })
  },
  async 'row-voice'(kit) {
    const before = await rowsNow(kit)
    const up = await carryToEdge(kit, 3, { layer: 0, side: 'top', dxPx: -120 })
    record('row-voice', '有配音的一镜拖过最上面：配音要另开的那一行按住时就画出来，把上面的行顶上来，落点也不掉回主行；松手一像素不动', Boolean(up.said?.startsWith(says('newRowOver'))) && up.offBy !== null && up.offBy < 1 && up.rows.join() === 'picture 1: 3,picture 0: 1 2 4,sound 0: voice-1 voice-2 voice-4,sound 1: voice-3', up)
    await undo(kit)
    const undone = await rowsNow(kit)
    record('row-voice', '撤销一次就回到最初', undone.join() === before.join(), { undone })
  },
  async 'row-under'(kit) {
    const before = await rowsNow(kit)
    const down = await carryToEdge(kit, 3, { layer: 0, side: 'bottom', dxPx: 60 })
    record('row-under', '拖过画面最下面：亮着「垫在下面一行」，松手真多一行，落点分毫不差；亮出那一条时画面行最多往上让它那么高，松手一像素不动', Boolean(down.said?.startsWith(says('newRowUnder'))) && down.offBy !== null && down.offBy < 1 && down.jumped <= down.strip + 2 && down.rows.join() === 'picture 0: 1 2 4,picture -1: 3', down)
    await undo(kit)
    const undone = await rowsNow(kit)
    record('row-under', '撤销一次就回到最初', undone.join() === before.join(), { undone })
  },
  async 'row-between'(kit) {
    await carryToEdge(kit, 4, { layer: 0, side: 'top', dxPx: -200 })
    const between = await carryToEdge(kit, 3, { layer: 1, side: 'seam', dxPx: -60 })
    record('row-between', '两行中间的缝也插得进一行：上面那行往上让', Boolean(between.said) && between.offBy !== null && between.offBy < 1 && between.rows.join() === 'picture 2: 4,picture 1: 3,picture 0: 1 2', between)
  },
  async '3.2b'(kit) {
    // D 形状：删第 3 段造出空位，第 1 段向右拖进空位（越过第 2 段）。
    await removeClip(kit, 3)
    const ppf = await kit.pxPerFrame(1)
    const before = await visualOrder(kit)
    const { lostBeforeUp } = await dragClip(kit, 1, 2 * CLIP_FRAMES * ppf, { watchCapture: true })
    const after = await visualOrder(kit)
    await kit.shot('after')
    // 交接：时间轴改完马上在预览里正确出画——播放头放进被拖到 300–450 帧的第 1 段（拖前这里是空位），舞台 video 的源是它（shot-1）。
    await clickRulerAtFrame(kit, 350)
    await kit.win.waitForTimeout(800)
    const stageSrc = await kit.win.locator('video.workbench-preview-player__video').first().evaluate((v) => v.currentSrc || v.src).catch(() => '')
    record('3.2b', '拖进空位的第 1 段马上在预览舞台出画（shot-1）', stageSrc.includes('shot-1'), { stageSrc: stageSrc.slice(-60) })
    record('3.2b', '有空位时第 1 段向右越过第 2 段：顺序变化，拖动中不丢 pointer capture',
      after.join() !== before.join() && after.indexOf(1) > after.indexOf(2) && lostBeforeUp === 0, { before, after, lostBeforeUp })
  },
  async '3.2c'(kit) {
    // 删第 1 段在片头造空位，末段向左越过两段拖进片头：顺序变化，且全程比例不变。
    await removeClip(kit, 1)
    const ppf0 = await kit.pxPerFrame(2)
    const before = await visualOrder(kit)
    const { lostBeforeUp, samples } = await dragClip(kit, 4, -3 * CLIP_FRAMES * ppf0, {
      watchCapture: true,
      midSample: async () => (await kit.box(kit.clipLoc(2))).width,
    })
    const after = await visualOrder(kit)
    // 拖动过程中的比例：只看按住期间（松手后按新总时长重新适配是对的，不算）。
    const widths = [ppf0 * CLIP_FRAMES - 1, ...samples] // 段右边留 1 像素的缝
    const scaleStable = Math.max(...widths) - Math.min(...widths) < 0.5
    await kit.shot('after')
    record('3.2c', '末段向左越过两段进片头空位：顺序变化、全程比例不变、不丢 pointer capture',
      after.join() !== before.join() && after[0] === 4 && scaleStable && lostBeforeUp === 0,
      { before, after, lostBeforeUp, widths: widths.map((w) => Math.round(w * 10) / 10) })
  },
  async '3.2+'(kit) {
    // 正例 1：删第 3 段，第 2 段右移 60px 进空位，不越过邻居 → 成功。
    await removeClip(kit, 3)
    const b2 = await kit.box(kit.clipLoc(2))
    await dragClip(kit, 2, 60)
    const a2 = await kit.box(kit.clipLoc(2))
    record('3.2+', '正例：第 2 段右移 60px 进空位（不越过邻居）成功', a2.x - b2.x > 40, { dx: Math.round(a2.x - b2.x) })
  },
  async '3.2+left'(kit) {
    // 正例 2：删第 1 段在片头造空位，第 3 段（不是末段，总时长不变）向左越过第 2 段进空位 → 成功（今天就绿）。
    await removeClip(kit, 1)
    const ppf = await kit.pxPerFrame(2)
    const before = await visualOrder(kit)
    const { lostBeforeUp } = await dragClip(kit, 3, -2 * CLIP_FRAMES * ppf, { watchCapture: true })
    const after = await visualOrder(kit)
    record('3.2+', '正例：第 3 段向左越过第 2 段进片头空位成功', after.indexOf(3) < after.indexOf(2) && lostBeforeUp === 0, { before, after, lostBeforeUp })
  },
  async '3.3'(kit) {
    // 播放头放在第 2 段中部（264 帧），再做三种松手。
    await removeClip(kit, 4)
    await clickRulerAtFrame(kit, 264)
    const startFrame = await playheadFrameNow(kit)
    const drift = []
    const sample = async () => drift.push(Math.abs((await playheadFrameNow(kit)) - startFrame))
    await dragClip(kit, 3, 25) // 进空位
    await sample()
    await dragClip(kit, 1, 2 * CLIP_FRAMES * (await kit.pxPerFrame(1))) // 向右越过邻居（成不成功都不许动播放头）
    await sample()
    await dragClip(kit, (await visualOrder(kit))[0], -3000) // 向左拖到头（钳在 0，同样不许动播放头）
    await sample()
    record('3.3', `播放头起点 ${Math.round(startFrame)} 帧：拖完片段（进空位 / 越过邻居 / 钳到片头）播放头都不动（±1 帧）`, drift.every((d) => d <= 1.5), { driftFrames: drift.map((d) => Math.round(d * 10) / 10) })
  },
  async 'handle'(kit) {
    // 正例：播放头把手照样能拖（手势期间冻结自动适配不能误伤它）。
    const startFrame = await playheadFrameNow(kit)
    const hb = await kit.box(kit.panel.locator('.workbench-timeline__playhead-handle').first())
    const from = kit.center(hb)
    await kit.win.mouse.move(from.x, from.y)
    await kit.win.mouse.down()
    for (let step = 1; step <= 12; step += 1) {
      await kit.win.mouse.move(from.x + 20 * step, from.y)
      await kit.win.waitForTimeout(16)
    }
    await kit.win.mouse.up()
    await kit.win.waitForTimeout(250)
    const moved = (await playheadFrameNow(kit)) - startFrame
    record('handle', '正例：播放头把手拖 240px，播放头跟着走', moved > 100, { movedFrames: Math.round(moved) })
  },
  async seam(kit) {
    // 点空接缝只打开选择器，选了叠化才落到这两段之间。
    const seam = addSeams(kit.panel).first()
    const sb = await kit.box(seam)
    const c = kit.center(sb)
    await kit.win.mouse.move(c.x, c.y)
    await kit.win.mouse.click(c.x, c.y)
    const picker = kit.win.getByRole('dialog', { name: timelineText('timelineEditor.transition.pickerTitle'), exact: true })
    await picker.getByRole('button', { name: timelineText('timelineEditor.transition.types.dissolve'), exact: true }).click()
    await kit.win.waitForTimeout(400)
    const count = await kit.panel.locator('[data-timeline-transition="ready"][data-transition-from="clip-1"][data-transition-to="clip-2"][data-transition-type="dissolve"]').count()
    record('seam', '正例：点首个接缝并选叠化，第一、二段间出现生效的转场', count === 1, { transitions: count })
  },
  async zoom(kit) {
    // 正例：手动放大后拖播放头 / 拖片段，松手不会被自动适配弹回（手势结束只在时长或视口真变时才重新适配）。
    await clickRulerAtFrame(kit, 20)
    await kit.win.keyboard.press('=')
    await kit.win.waitForTimeout(300)
    const zoomed = await kit.pxPerFrame(1)
    const hb = await kit.box(kit.panel.locator('.workbench-timeline__playhead-handle').first())
    const from = kit.center(hb)
    await kit.win.mouse.move(from.x, from.y)
    await kit.win.mouse.down()
    for (let step = 1; step <= 6; step += 1) { await kit.win.mouse.move(from.x + 10 * step, from.y); await kit.win.waitForTimeout(16) }
    await kit.win.mouse.up()
    await kit.win.waitForTimeout(400)
    const afterScrub = await kit.pxPerFrame(1)
    await dragClip(kit, 2, 40)
    const afterDrag = await kit.pxPerFrame(1)
    record('zoom', '正例：手动放大后拖播放头 / 拖片段，缩放比例不被弹回', Math.abs(afterScrub - zoomed) < 0.01 && Math.abs(afterDrag - zoomed) < 0.01, { zoomed, afterScrub, afterDrag })
  },
  async 'seam-row'(kit) {
    // 样张 + 判据：接缝圆钮只占接缝正中 24 见方，上下两截和两侧都还是裁剪把手。
    const b2 = await kit.box(kit.clipLoc(2))
    await kit.win.mouse.move(b2.x + b2.width, b2.y + b2.height / 2)
    await kit.win.waitForTimeout(300)
    await panelShot(kit, 'hover-track')
    const btn = await kit.box(addSeams(kit.panel).nth(1))
    await kit.win.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2)
    await kit.win.waitForTimeout(300)
    await panelShot(kit, 'hover-button')
    // 指针挪开，提示收走再量：它只在停着的时候出来。
    await kit.win.mouse.move(5, 5)
    await kit.win.waitForTimeout(300)
    // 里侧把手命中率：每个把手从上到下取 8 个位置，每个位置从片段的边往里找 16 像素，总有一处真命中（elementFromPoint）把手本身。
    const hits = await kit.win.evaluate(() => {
      const result = { hit: 0, total: 0 }
      const clips = [...document.querySelectorAll('[data-shortcut-surface="timeline"] [data-testid="timeline-clip"]')].filter((el) => el.getBoundingClientRect().width > 0)
      for (const clip of clips) {
        for (const side of ['left', 'right']) {
          const handle = clip.querySelector(`.workbench-timeline-clip__handle--${side}`)
          if (!handle) continue
          const r = handle.getBoundingClientRect()
          for (let i = 0; i < 8; i += 1) {
            const y = r.y + ((i + 0.5) * r.height) / 8
            result.total += 1
            if ([1, 3, 5, 7, 9, 11, 13, 15].some((inward) => handle.contains(document.elementFromPoint(side === 'left' ? r.left + inward : r.right - inward, y)))) result.hit += 1
          }
        }
      }
      return result
    })
    record('seam-row', '每个裁剪把手（含接缝里侧的）都点得到', hits.total > 0 && hits.hit === hits.total, hits)
  },
  async 'trans-orphan'(kit) {
    // S2、S3 之间有叠化，把 S2 拖到最后：松手后创作者看到什么（转场还在不在、有没有「不可用」标记）；再拖回去转场是否回来。
    const ppf = await kit.pxPerFrame(1)
    const count = () => kit.panel.locator('[data-timeline-transition]').count()
    const markers = kit.panel.locator('[data-timeline-transition]')
    const markerProof = await proveProbe(markers, 'S2/S3 间的叠化标记，拖动前在轨上')
    const before = await count()
    await panelShot(kit, 'before')
    await dragClip(kit, 2, 2.5 * CLIP_FRAMES * ppf, { watchCapture: true })
    await kit.win.waitForTimeout(400)
    await panelShot(kit, 'after-moved')
    const order = await visualOrder(kit)
    const afterMoved = await count()
    const goneAfterMoved = await holdsAbsent(markers, markerProof, '断了的转场标记随这一步删掉')
    const markerText = await kit.panel.locator('[data-timeline-transition]').evaluateAll((nodes) => nodes.map((n) => `${n.getAttribute('aria-label') || ''}|${n.getAttribute('data-timeline-transition') || ''}`))
    await dragClip(kit, 2, -2.5 * CLIP_FRAMES * ppf, { watchCapture: true })
    await kit.win.waitForTimeout(400)
    await panelShot(kit, 'after-back')
    const afterBack = await count()
    const goneAfterBack = await holdsAbsent(markers, markerProof, '拖回去转场不凭空长出来')
    record('trans-orphan', 'S2/S3 间有叠化，把 S2 拖到最后：断了的转场随这一步删掉，轨上没有残留标记；拖回去不凭空长出来', before === 1 && goneAfterMoved && goneAfterBack, { before, order, afterMoved, markerText, orderBack: await visualOrder(kit), afterBack })
  },
  async 'ins-after4'(kit) {
    // 紧排四段，把第 2 段拖到第 4 段后面：顺序 1,3,4,2、仍紧排；拖动中轨道高度不变、圆钮隐藏。
    const ppf = await kit.pxPerFrame(1)
    const trackBox = () => kit.box(kit.panel.locator('[data-track-type="video"]').first())
    const h0 = (await trackBox()).height
    let n = 0
    const heights = []
    let seamsDuring = 0
    let seamsHiddenDuring = true
    const seamButtons = addSeams(kit.panel)
    const seamProof = await proveProbe(seamButtons, '接缝圆钮在没拖动时可见')
    const { lostBeforeUp } = await dragClip(kit, 2, 2.5 * CLIP_FRAMES * ppf, { watchCapture: true, midSample: async () => {
      n += 1
      heights.push((await trackBox()).height)
      seamsDuring += await seamButtons.count()
      seamsHiddenDuring = seamsHiddenDuring && await holdsAbsent(seamButtons, seamProof, '拖动中接缝圆钮隐藏')
      await panelShot(kit, `f${n}`)
    } })
    await panelShot(kit, 'release')
    const order = await visualOrder(kit)
    const xs = []
    for (const index of order) { const b = await kit.box(kit.clipLoc(index)); xs.push([b.x, b.x + b.width]) }
    const packed = xs.every((span, i) => i === 0 || Math.abs(span[0] - xs[i - 1][1]) < 1.5)
    record('ins-after4', '第 2 段拖到第 4 段后面：顺序 1,3,4,2、紧排、不丢 capture', order.join() === '1,3,4,2' && packed && lostBeforeUp === 0, { order, packed, lostBeforeUp })
    record('ins-after4', '拖动中轨道高度不变（接缝行固定）、圆钮隐藏', heights.every((h) => Math.abs(h - h0) < 0.5) && seamsHiddenDuring, { h0, heights, seamsDuring })
  },
  async 'ins-pastend'(kit) {
    // 紧排四段，把第 2 段拖到片尾之后：接在最后，总长不变。
    const ppf = await kit.pxPerFrame(1)
    const before3 = await kit.box(kit.clipLoc(3))
    let n = 0
    const { lostBeforeUp } = await dragClip(kit, 2, 4.4 * CLIP_FRAMES * ppf, { watchCapture: true, midSample: async () => { n += 1; await panelShot(kit, `f${n}`) } })
    await panelShot(kit, 'release')
    const order = await visualOrder(kit)
    const after2 = await kit.box(kit.clipLoc(2))
    const after4 = await kit.box(kit.clipLoc(4))
    const tail = Math.abs(after2.x - (after4.x + after4.width)) < 1.5
    const after3 = await kit.box(kit.clipLoc(3))
    record('ins-pastend', '第 2 段拖到片尾之后：顺序 1,3,4,2，接在最后、紧排；缩放不变', order.join() === '1,3,4,2' && tail && Math.abs(after3.width - before3.width) < 0.5 && lostBeforeUp === 0, { order, tail, lostBeforeUp })
  },
  async 'ins-gap'(kit) {
    // 删第 3 段造出空位，第 2 段右移进空位：原样放下，别的片段一帧不动。
    await removeClip(kit, 3)
    const ppf = await kit.pxPerFrame(1)
    const b1 = await kit.box(kit.clipLoc(1))
    const b4 = await kit.box(kit.clipLoc(4))
    const b2 = await kit.box(kit.clipLoc(2))
    let n = 0
    await dragClip(kit, 2, 90 * ppf, { midSample: async () => { n += 1; await panelShot(kit, `f${n}`) } })
    await panelShot(kit, 'release')
    const a1 = await kit.box(kit.clipLoc(1))
    const a4 = await kit.box(kit.clipLoc(4))
    const a2 = await kit.box(kit.clipLoc(2))
    const movedFrames = (a2.x - b2.x) / ppf
    record('ins-gap', '第 2 段右移 90 帧进空位：只它自己动（+90±1 帧），第 1、4 段不动', Math.abs(movedFrames - 90) <= 1 && Math.abs(a1.x - b1.x) < 0.5 && Math.abs(a4.x - b4.x) < 0.5, { movedFrames })
  },
  async 'snap-swap'(kit) {
    // 四段等长，第 1 段拖到吸附线亮在第 2 段开头就松手：起点停在线上。只认起点：弹回原处时它的尾巴也正好压在这条线上。
    const line = await dragToLine(kit, 1, CLIP_FRAMES * (await kit.pxPerFrame(1)) - 3)
    const order = await visualOrder(kit)
    const landed = await kit.box(kit.clipLoc(1))
    record('snap-swap', '等长四段，第 1 段拖到第 2 段开头的吸附线松手：换到第 2 位，起点在线上', order.join() === '2,1,3,4' && line !== null && Math.abs(landed.x - line) < 1.5, { order, line, startX: landed.x })
  },
  async 'edge-long'(kit) {
    // 前短后长，把长的拖到片头的吸附线松手：排第一，起点在线上，短的接在它后面。
    const line = await dragToLine(kit, 2, -150 * (await kit.pxPerFrame(2)) + 3)
    const order = await visualOrder(kit)
    const landed = await kit.box(kit.clipLoc(2))
    const other = await kit.box(kit.clipLoc(1))
    record('edge-long', '前短后长，长的拖到片头松手：排第一、起点在线上、短的接在后面', order.join() === '2,1' && line !== null && Math.abs(landed.x - line) < 1.5 && Math.abs(other.x - landed.x - landed.width) < 1.5, { order, line, startX: landed.x })
  },
  async 'gap-line'(kit) {
    // 第 2 段后面有空位，第 1 段拖到第 2 段开头的吸附线松手：换过去就停在线上，再后面的第 3 段一帧不动。
    const third = await kit.box(kit.clipLoc(3))
    const line = await dragToLine(kit, 1, 120 * (await kit.pxPerFrame(1)) - 3)
    const order = await visualOrder(kit)
    const landed = await kit.box(kit.clipLoc(1))
    const thirdNow = await kit.box(kit.clipLoc(3))
    record('gap-line', '后面有空位，第 1 段拖到第 2 段开头的吸附线松手：停在线上，第 3 段不动', order.join() === '2,1,3' && line !== null && Math.abs(landed.x - line) < 1.5 && Math.abs(thirdNow.x - third.x) < 0.5, { order, line, startX: landed.x, thirdDx: thirdNow.x - third.x })
  },
  async 'line-true'(kit) {
    // 前短后长，短的一路拖过长的：线亮着的时候，它的头或尾一定压在线上；停不到线上就不亮。
    const ppf = await kit.pxPerFrame(1)
    const guide = kit.panel.locator('.workbench-timeline__snap-guide')
    const lit = []
    await dragClip(kit, 1, 300 * ppf, { midSample: async () => {
      await panelShot(kit, `f${lit.length + 1}`)
      const line = await guide.count() ? (await kit.box(guide)).x : null
      const b = await kit.box(kit.clipLoc(1))
      lit.push(line === null ? null : Math.round(Math.min(Math.abs(b.x - line), Math.abs(b.x + b.width - line)) * 10) / 10)
    } })
    await panelShot(kit, 'release')
    record('line-true', '短的拖过长的：线亮着时片段一定停在线上', lit.some((off) => off !== null) && lit.every((off) => off === null || off < 1.5), { offBy: lit, order: await visualOrder(kit) })
  },
  async 'line-name'(kit) {
    // 线上的字说的是那一帧上现在是谁：没换位是「S2头」，换了位那里成了 S2 的尾，推回来又是「S2头」。
    const ppf = await kit.pxPerFrame(1)
    const guide = kit.panel.locator('.workbench-timeline__snap-guide')
    const from = kit.center(await kit.box(kit.clipLoc(1)))
    const said = []
    await kit.win.mouse.move(from.x, from.y)
    await kit.win.mouse.down()
    for (const [name, px] of [['before', 5], ['swapped', 120 * ppf - 3], ['back', 5]]) {
      await kit.win.mouse.move(from.x + px, from.y, { steps: 12 })
      await kit.win.waitForTimeout(120)
      said.push(await guide.count() ? (await guide.innerText()).trim() : null)
      await panelShot(kit, name)
    }
    await kit.win.mouse.up()
    const name = (edge) => uiTextWith(LOCALE === 'en' ? 'en' : 'zh-CN', `timelineEditor.snap.${edge}`, { clip: 'S2' })
    record('line-name', '换位前写 S2 的头，换位后写 S2 的尾，推回来又写 S2 的头', said.join() === [name('clipStart'), name('clipEnd'), name('clipStart')].join(), { said })
  },
  async 'edge-when'(kit) {
    // 轻轻挪一点不换位；推过去只换一次，原路推回来也只换一次。10 秒的往左推 1 秒的，5 秒的往右推 5 秒的。
    const ppf = await kit.pxPerFrame(2)
    const long = await pushAndBack(kit, 2, -Math.round(28 * ppf))
    const equal = await pushAndBack(kit, 3, Math.round(140 * ppf))
    const once = (turns) => turns.out.length === 1 && turns.back.length === 1
    record('edge-when', '推过去换一次、推回来换一次', once(long) && once(equal), { ppf, long, equal })
    record('edge-when', '推 10 像素以内不换位', Math.min(...long.out, ...equal.out) > 10, { long: long.out[0], equal: equal.out[0] })
  },
  async 'edge-min'(kit) {
    // 最容易误换的样子：时间轴缩到最小，邻居只有 1 秒，再加上按住 ⌘ / Ctrl 不吸附。量换位在第几个像素。
    let ppf = await kit.pxPerFrame(2)
    for (let press = 0; press < 20; press += 1) {
      await kit.win.keyboard.press('-')
      await kit.win.waitForTimeout(120)
      const next = await kit.pxPerFrame(2)
      if (Math.abs(next - ppf) < 0.001) break
      ppf = next
    }
    const snapped = await pushAndBack(kit, 2, -Math.round(29 * ppf + 8))
    const free = await pushAndBack(kit, 2, -Math.round(29 * ppf + 8), { free: true })
    const once = (turns) => turns.out.length === 1 && turns.back.length === 1
    record('edge-min', '缩到最小、邻居 1 秒：推过去换一次、推回来换一次，吸不吸附都一样', once(snapped) && once(free), { ppf, ppfAfter: await kit.pxPerFrame(2), snapped, free })
    record('edge-min', '手抖 3 像素以内不换位', Math.min(...snapped.out, ...free.out) > 3, { snapped: snapped.out[0], free: free.out[0] })
  },
  async switch(kit) {
    // 预览页与生成页各有一个时间轴面板、共用一份缩放：切过去必须按那边的宽度重新适配（内容占满视口，不是停在预览页那份比例）。
    const fillRatio = async (panel) => {
      const rows = await panel.locator('[data-testid="timeline-clip"]:visible').evaluateAll((nodes) => nodes.map((node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right } }))
      const width = (await panel.boundingBox()).width
      return (Math.max(...rows.map((r) => r.right)) - Math.min(...rows.map((r) => r.left))) / width
    }
    const inPreview = await fillRatio(kit.panel)
    await kit.win.locator('nav.nomi-stepper [data-mode="generation"]').first().click()
    const generationPanel = kit.win.locator('[data-shortcut-surface="timeline"]:visible').first()
    await kit.win.waitForTimeout(800)
    // 生成页底部时间轴默认收起：点开它（创作者的真实路径）
    if (!(await generationPanel.count())) await kit.win.getByText(LOCALE === 'en' ? /^Timeline$/ : /^时间轴$/).last().click()
    await kit.win.waitForTimeout(1200)
    await generationPanel.locator('[data-testid="timeline-clip"]').first().waitFor({ state: 'visible' })
    const inGeneration = await fillRatio(generationPanel)
    await kit.win.screenshot({ path: path.join(SHOT_DIR, `${LOCALE}-${SCHEME}-switch-generation.png`) })
    await kit.win.locator('nav.nomi-stepper [data-mode="preview"]').first().click()
    await kit.win.waitForTimeout(800)
    const backInPreview = await fillRatio(kit.win.locator('[data-shortcut-surface="timeline"]:visible').first())
    record('switch', '预览 → 生成 → 预览：每个面板的内容都按自己的宽度铺满（不停在另一边的比例上）', inGeneration >= inPreview * 0.9 && inGeneration <= 1 && Math.abs(backInPreview - inPreview) < 0.05, { inPreview, inGeneration, backInPreview })
  },
  async '3.4'(kit) {
    const playButton = kit.win.locator('[data-preview-play]').first()
    const labelIsPause = async () => (await playButton.getAttribute('aria-label')) === uiText(LOCALE === 'en' ? 'en' : 'zh-CN', 'timelinePreview.pause')
    // 记录 play() 的拒绝（只读旁证）：AbortError 不得导致停播。
    await kit.win.evaluate(() => {
      const original = HTMLMediaElement.prototype.play
      window.__playRejections = {}
      HTMLMediaElement.prototype.play = function patchedPlay(...args) {
        const result = original.apply(this, args)
        if (result && typeof result.catch === 'function') {
          result.catch((error) => { window.__playRejections[error?.name ?? 'unknown'] = (window.__playRejections[error?.name ?? 'unknown'] ?? 0) + 1 })
        }
        return result
      }
    })
    await playButton.click()
    await kit.win.waitForTimeout(800)
    const ruler = kit.panel.locator('.workbench-timeline__ruler-content').first()
    const ppf = await kit.pxPerFrame(1)
    const stageVideo = kit.win.locator('[aria-label] video').first()
    let stillPlaying = 0
    const detail = []
    // 用户的拖法：按下后左右快速来回刷过好几个切点（切点在 150 / 300 / 450 帧），再松手。
    const sweep = [100, 330, 140, 470, 290, 160, 440, 120, 360, 480]
    for (let round = 0; round < SCRUB_ROUNDS; round += 1) {
      const rb = await kit.box(ruler)
      const y = rb.y + rb.height / 2
      const path = [sweep[round], sweep[(round + 3) % sweep.length], sweep[(round + 6) % sweep.length], sweep[(round + 1) % sweep.length]]
      await kit.win.mouse.move(rb.x + path[0] * ppf, y)
      await kit.win.mouse.down()
      for (let leg = 1; leg < path.length; leg += 1) {
        for (let step = 1; step <= 10; step += 1) {
          await kit.win.mouse.move(rb.x + (path[leg - 1] + ((path[leg] - path[leg - 1]) * step) / 10) * ppf, y)
          await kit.win.waitForTimeout(6)
        }
      }
      await kit.win.mouse.up()
      await kit.win.waitForTimeout(1500)
      const labelPlaying = await labelIsPause()
      const videoPaused = await stageVideo.evaluate((v) => v.paused).catch(() => null)
      detail.push({ labelPlaying, videoPaused })
      if (labelPlaying && videoPaused === false) stillPlaying += 1
      else if (!labelPlaying) await playButton.click() // 停了就重新开始，下一轮才是独立样本
    }
    const rejections = await kit.win.evaluate(() => window.__playRejections)
    record('3.4', `播放中拖时间刻度 ${SCRUB_ROUNDS} 次，松手 1.5s 后仍在播且舞台 video 没停`, stillPlaying === SCRUB_ROUNDS, { stillPlaying, rounds: SCRUB_ROUNDS, playRejections: rejections, stalled: detail.map((d, i) => (d.labelPlaying && d.videoPaused === false ? null : { round: i, ...d })).filter(Boolean) })
  },
}

const order = ['row-over', 'row-voice', 'row-under', 'row-between', '3.2b', '3.2c', '3.2+', '3.2+left', '3.3', 'handle', 'seam', 'zoom', 'switch', '3.4', 'seam-row', 'ins-after4', 'ins-pastend', 'ins-gap', 'snap-swap', 'edge-long', 'gap-line', 'line-true', 'line-name', 'edge-when', 'edge-min', 'trans-orphan']
for (const point of order) {
  if (!wanted(point)) continue
  try {
    await withProject(point.replace('+', 'p'), points[point])
  } catch (error) {
    record(point, '走查本身中断', false, { message: error?.message })
  }
}
const failed = results.filter((item) => !item.pass)
console.log(`RESULT ${results.length - failed.length}/${results.length} passed`)
if (failed.length) {
  console.log(`FAILED ${failed.map((item) => item.point).join(' ')}`)
  process.exit(1)
}
