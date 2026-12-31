#!/usr/bin/env node
// 新建节点连同它的底栏一起落在看得见的地方（矮窗口里加节点，底栏的「模型 / 参数 / 发送」那一行不被时间轴条盖住）。
//
// 现场：13 寸笔记本上窗口约 1280×800，在加节点条点「图片」，节点落在画面中间，它下面的底栏有一截伸到底部时间轴条后面，
// 模型 / 参数 / 发送那一行看不见，要自己拖画布。新建落点只看整个舞台，没扣掉底部停靠条，也没给底栏留地方；对焦那条路早就扣了。
// 这条走查走真入口（加节点条上的钮），断言：
//   · 1280×800、1280×720、1100×720：新建图片 / 视频 / 文字节点后，底栏最下面一行的按钮点得到、加节点条每个按钮点得到（elementFromPoint 命中自己）；
//     选着节点再点一次「图片」，多出一个图片节点：落在屏里就渲染出来，落在屏外就亮「新节点在…」且方向指向它所在那一侧，视口不动；
//   · 每次新建：生成框整块在舞台里就不许亮「生成面板在…」；伸出舞台被裁就必须亮（#2005 第 3 轮：程序不挪画布，被裁就在边缘说一次）。
//     伸进停靠条那一带不算被挡：停靠条按 2026-10-10 验收规则给生成框让位（useCanvasChromeOcclusion），凡叠着都核它真让了（压住处点到的是生成框）；
//   · 出一张略竖的图（1024×1180）：生成框只往下挪、大小不变，落进停靠条那一带、仍在舞台里 → 停靠条跟着让位、不亮提示、视口不动；
//   · 9:16 出图（2026-12-19 付费体检 Mac2 任务 4 第 1 项）：方图节点出了竖图、生成框被顶出舞台 → 亮「生成面板在下方」、视口不动；点它 → 生成框整块进空地、提示消失；
//   · 真人那条路（1100×720，假供应商连着模型，零额度）：新建图片节点 → 参数里点 9:16 → 再点 2:3。连了模型底栏会折成两行、伸进停靠条那一带，
//     生成框整块看得见就不许亮提示（#2005 第 3 轮真窗查出的误报：曾亮「生成面板在下方」并盖在生成框自己的模型按钮上），视口不动；
//   · 粘贴（⌘C / ⌘V）与导入（加节点条的本地文件入口）：视口一字不变；
//   · 1440×960（默认窗口）：新节点 x 与改前逐像素相同，y 只往上提（基线数写在下面 BASELINE_1440）；
//   · 1280×800：节点上方的标题小标签上沿不低于舞台上沿（没被切）、节点自己的小工具条下沿不低于节点上沿（没压在节点上）；
//   · 每种带底栏的节点：真实底栏卡高度 ≤ 落点给底栏留的「刚建出来的高度」且差 ≤ 24（数从 composerCanvasPlacement.ts 读，悄悄漂了就红）；
//   · 新建前后 .react-flow__viewport 的 transform 一字不变（程序不挪画布）。
//   · 两组边缘提示都是拍板图 WindowNarrow 的 canvas.edge-hint（功能普查 WN-28）：胶囊带 data-board="canvas.edge-hint"，失败信息带 board:WindowNarrow/canvas.edge-hint。
// 中文浅色 + 英文深色各一轨。零额度：不点生成，隔离 profile，窗口在屏外。出图那一步经 E2E 桥写结果（不打供应商），其余全走界面。
// 真人那条路走界面驱动（ui.mjs up --vendor fake-apimart，本机假服务商，独立 NOMI_UI_DIR），证据在 NOMI_WALK_SHOTS_DIR/real-aspect-*（没给就进系统临时区）。
// 用法：pnpm run build && node tests/ux/new-node-composer-in-view.walk.mjs
// 想只量不断言（改前复现用）：NOMI_WALK_MEASURE_ONLY=1
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { walkEvidenceArgs, walkEvidenceDir } from './_walkEvidence.mjs'
import { findNodeHitPoint, readCanvasViewport, sameCanvasViewport, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { screenshotSettled } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { addCanvasNode, canvasAddBar, CANVAS_ADD_BAR, newProjectEntry, switchWorkspace } from './_shell.mjs'

const MEASURE_ONLY = process.env.NOMI_WALK_MEASURE_ONLY === '1'
const shotsDir = process.env.NOMI_WALK_SHOTS_DIR || path.join(repoRoot, 'tests/ux/shots/new-node-composer-in-view')
fs.mkdirSync(shotsDir, { recursive: true })

const SIZES = [
  { name: '1280x800', width: 1280, height: 800, short: true },
  { name: '1280x720', width: 1280, height: 720, short: true },
  { name: '1100x720', width: 1100, height: 720, short: true },
  { name: '1440x960', width: 1440, height: 960, short: false },
]
const TRACKS = [
  { locale: 'zh-CN', scheme: 'light' },
  { locale: 'en', scheme: 'dark' },
]
const KINDS = ['image', 'video', 'text']

// 1440×960 空画布新建节点在 44px 顶栏（#1773，stage y=44 h=872）下量到的节点左上角（屏幕像素，视口 0,0 缩放 1）。
const BASELINE_1440 = {
  image: { x: 581.36, y: 288.16 },
  video: { x: 581.36, y: 288.16 },
  text: { x: 581.36, y: 288.16 },
}

const STAGE = '.generation-canvas-v2__stage'
const NODE = '.generation-canvas-v2-node[data-node-id]'
const COMPOSER_CARD = '.generation-canvas-v2-node__composer-card, [data-text-process-box]'
const FOOTER = '[data-node-composer-footer]'
const DOCKS = '[data-canvas-bottom-dock]'
const COMPOSER_HOST = '[data-composer-host="canvas"]'
const COMPOSER_HINT = '[data-canvas-composer-hint]'
/** 两组文案都是拍板图 WindowNarrow 上同一个元素（功能普查 WN-28）：胶囊带这个锚点，走查失败信息带这条断言名。 */
const EDGE_HINT_BOARD = 'canvas.edge-hint'
const EDGE_HINT_ASSERT = `board:WindowNarrow/${EDGE_HINT_BOARD}`
const IMPORT_INPUT = `${CANVAS_ADD_BAR} > input[type="file"][multiple]`
const IMPORT_FIXTURE = path.join(repoRoot, 'tests/ux/fixtures/test-upload.png')
// 「生成面板在…」的两轨文案按键从词典取（generationCommon.canvas.arrival.composer.*），走查不另抄一份。
const COMPOSER_HINT_TEXT = Object.fromEntries(['zh-CN', 'en'].map((locale) => [locale,
  Object.fromEntries(['down', 'up', 'left', 'right'].map((side) => [side, uiText(locale, `generationCommon.canvas.arrival.composer.${side}`)]))]))

// 落点给底栏留的「刚建出来的高度」：数只在 composerCanvasPlacement.ts 里写一处，走查读源码里的常量。
const placementSource = fs.readFileSync(path.join(repoRoot, 'src/workbench/generationCanvas/nodes/composerCanvasPlacement.ts'), 'utf8')
const readConst = (name) => Number(new RegExp(`const ${name} = (\\d+)`).exec(placementSource)?.[1])
const INITIAL_HEIGHT = { image: readConst('COMPOSER_INITIAL_HEIGHT'), video: readConst('VIDEO_COMPOSER_INITIAL_HEIGHT'), text: readConst('TEXT_COMPOSER_INITIAL_HEIGHT') }
const INITIAL_SLACK = 24
if (!Object.values(INITIAL_HEIGHT).every((n) => n > 0)) throw new Error('读不到 composerCanvasPlacement.ts 里的刚建出来的底栏高度常量，走查跟着改')

const failures = []
const rows = []

async function measure(win) {
  return win.evaluate(({ stage, node, card, footer, docks, addBar, composerHost, composerHint }) => {
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.left, y: r.top, w: r.width, h: r.height, bottom: r.bottom }
    }
    const stageEl = document.querySelector(stage)
    const nodeEl = document.querySelector(`${node}.selected`) || document.querySelector(node)
    const cardEl = nodeEl ? nodeEl.querySelector(card) : document.querySelector(card)
    const hostEl = nodeEl ? nodeEl.querySelector(composerHost) : null
    const hintEl = document.querySelector(composerHint)
    const hintRect = hintEl ? hintEl.getBoundingClientRect() : null
    const hintHit = hintRect ? document.elementFromPoint(hintRect.left + hintRect.width / 2, hintRect.top + hintRect.height / 2) : null
    const footerEl = document.querySelector(footer)
    const dockRects = Array.from(document.querySelectorAll(docks))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
    const topDock = dockRects.reduce((best, d) => (best === null || d.r.top < best ? d.r.top : best), null)
    // 停靠条和生成框叠着的地方，点到的应是生成框（停靠条让位）；点到停靠条 = 生成框真被它盖住了。
    const hostBox = hostEl ? hostEl.getBoundingClientRect() : null
    const dockOverComposer = hostBox ? dockRects.flatMap(({ el, r }) => {
      const left = Math.max(r.left, hostBox.left)
      const right = Math.min(r.right, hostBox.right)
      const top = Math.max(r.top, hostBox.top)
      const bottom = Math.min(r.bottom, hostBox.bottom)
      if (right - left <= 1 || bottom - top <= 1) return []
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      return hit && el.contains(hit) ? [String(el.className).slice(0, 40)] : []
    }) : []
    const label = nodeEl ? nodeEl.querySelector('[data-node-label-row]') : null
    const toolbar = nodeEl ? nodeEl.querySelector('[data-node-floating-toolbar]') : null
    const buttons = footerEl ? Array.from(footerEl.querySelectorAll('button')) : []
    const lowest = buttons.reduce((m, b) => Math.max(m, b.getBoundingClientRect().bottom), -Infinity)
    const bottomRow = buttons
      .filter((b) => Math.abs(b.getBoundingClientRect().bottom - lowest) < 4)
      .map((b) => {
        const r = b.getBoundingClientRect()
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        const hit = document.elementFromPoint(cx, cy)
        return { label: b.getAttribute('aria-label') || (b.textContent || '').trim().slice(0, 12), ok: !!hit && (hit === b || b.contains(hit)), cy }
      })
    const addBarButtons = Array.from(document.querySelectorAll(addBar + ' button')).map((b) => {
      const r = b.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { label: b.getAttribute('aria-label') || (b.textContent || '').trim().slice(0, 12), ok: r.width > 0 && !!hit && (hit === b || b.contains(hit)) }
    })
    return {
      addBarButtons,
      innerHeight,
      stage: rect(stageEl),
      node: rect(nodeEl),
      card: rect(cardEl),
      composer: rect(hostEl),
      composerHint: hintEl ? { side: hintEl.getAttribute('data-canvas-composer-hint'), board: hintEl.getAttribute('data-board'), text: (hintEl.textContent || '').trim(), clickable: !!hintHit && (hintHit === hintEl || hintEl.contains(hintHit)) } : null,
      label: rect(label),
      toolbar: rect(toolbar),
      topDock,
      dockOverComposer,
      docks: dockRects.map(({ el, r }) => ({ cls: String(el.className).slice(0, 40), top: r.top, left: r.left, right: r.right, bottom: r.bottom })),
      bottomRow,
    }
  }, { stage: STAGE, node: NODE, card: COMPOSER_CARD, footer: FOOTER, docks: DOCKS, addBar: CANVAS_ADD_BAR, composerHost: COMPOSER_HOST, composerHint: COMPOSER_HINT })
}

/** 生成框整块在舞台里（半像素容差）。伸进停靠条那一带也算：停靠条给生成框让位（2026-10-10 验收规则，useCanvasChromeOcclusion），只有舞台边缘裁得掉它。 */
function composerWhole(m) {
  if (!m.composer || !m.stage) return null
  return m.composer.x >= m.stage.x - 0.5 && m.composer.x + m.composer.w <= m.stage.x + m.stage.w + 0.5
    && m.composer.y >= m.stage.y - 0.5 && m.composer.bottom <= m.stage.y + m.stage.h + 0.5
}

/** 生成框整块在舞台里 ⇔ 不亮「生成面板在…」；凡和停靠条叠着，停靠条都真给它让了位；亮的时候文案和方向对得上、点得到。 */
function checkComposerHint(label, m, locale) {
  const whole = composerWhole(m)
  if (whole === null) return
  if (whole && m.composerHint) fail(`${label}：生成框整块在舞台里（${JSON.stringify(m.composer)}），却亮了「${m.composerHint.text}」`)
  // 不分整块与否：提示按舞台判的前提就是停靠条让位，它慢一拍时生成框被盖、又没提示（#2005 第 3 轮出图只挪位置那一下抓到）。
  if (m.dockOverComposer?.length) fail(`${label}：停靠条 ${m.dockOverComposer.join(' / ')} 盖在生成框上（${JSON.stringify(m.composer)}），没让位（2026-10-10 验收规则）`)
  if (!whole && !m.composerHint) fail(`${EDGE_HINT_ASSERT}：${label}：生成框伸出舞台（${JSON.stringify(m.composer)}，舞台 ${JSON.stringify(m.stage)}），边缘没有「生成面板在…」`)
  if (m.composerHint) {
    if (m.composerHint.board !== EDGE_HINT_BOARD) fail(`${EDGE_HINT_ASSERT}：${label}：「${m.composerHint.text}」没带拍板图锚点 data-board="${EDGE_HINT_BOARD}"`)
    const want = COMPOSER_HINT_TEXT[locale]?.[m.composerHint.side]
    if (m.composerHint.text !== want) fail(`${label}：提示文案「${m.composerHint.text}」不是「${want}」`)
    if (!m.composerHint.clickable) fail(`${label}：「${m.composerHint.text}」被别的东西盖住，点不到`)
  }
}

const readStoreNodes = (win) => win.evaluate(() => window.__nomiCanvasStore.getState().nodes
  .map((n) => ({ id: n.id, kind: n.kind, x: n.position.x, y: n.position.y, w: n.size?.width ?? 0, h: n.size?.height ?? 0 })))

/** 第二个节点：真的建出来（+1、图片）；中心在舞台内且渲染出来，或者在屏外且「新节点在…」指向它所在的那一侧。 */
async function checkSecondNode(win, label, stage, view, before, clicked) {
  if (!clicked) { fail(`${label}：选中节点时加节点条的「图片」点不到`); return }
  const after = await readStoreNodes(win)
  const added = after.filter((n) => !before.some((b) => b.id === n.id))
  const hint = await win.evaluate(() => {
    const el = document.querySelector('[data-canvas-arrival-hint]')
    return el ? { side: el.getAttribute('data-canvas-arrival-hint'), count: el.getAttribute('data-arrival-count'), board: el.getAttribute('data-board'), text: (el.textContent || '').trim() } : null
  })
  const node = added[0]
  const cx = node ? (node.x + node.w / 2) * view.zoom + view.x : NaN
  const cy = node ? (node.y + node.h / 2) * view.zoom + view.y : NaN
  const onStage = cx >= 0 && cx <= stage.w && cy >= 0 && cy <= stage.h
  const rendered = node ? await win.locator(`[data-node-id="${node.id}"]`).count() : 0
  const beyond = { up: cy < 0, down: cy > stage.h, left: cx < 0, right: cx > stage.w }
  console.log(`${label} second: ${JSON.stringify({ added: added.map((n) => n.kind), center: [Math.round(cx), Math.round(cy)], onStage, rendered, hint })}`)
  if (MEASURE_ONLY) return
  if (added.length !== 1 || node.kind !== 'image') { fail(`${label}：再点一次加节点条，没有多出一个图片节点（多出 ${JSON.stringify(added.map((n) => n.kind))}）`); return }
  if (onStage) {
    if (!rendered) fail(`${label}：第二个节点中心在舞台内却没渲染出来`)
    return
  }
  if (!hint) fail(`${EDGE_HINT_ASSERT}：${label}：第二个节点落在屏外（中心 ${cx.toFixed(0)}, ${cy.toFixed(0)}，舞台 ${stage.w}×${stage.h}），边缘没有「新节点在…」`)
  else if (hint.board !== EDGE_HINT_BOARD) fail(`${EDGE_HINT_ASSERT}：${label}：「${hint.text}」没带拍板图锚点 data-board="${EDGE_HINT_BOARD}"`)
  else if (hint.count !== '1' || !beyond[hint.side]) fail(`${EDGE_HINT_ASSERT}：${label}：「${hint.text}」（${hint.side}，${hint.count} 个）和第二个节点实际所在（中心 ${cx.toFixed(0)}, ${cy.toFixed(0)}）对不上`)
}

const undo = (win) => win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
const deselect = (win) => win.locator(STAGE).first().click({ position: { x: 4, y: 4 }, force: true }).catch(() => {})

/** 粘贴：选中一个节点 ⌘C / ⌘V，视口不动。 */
async function checkPaste(win, tag) {
  await addCanvasNode(win, 'image')
  await win.locator(NODE).first().waitFor()
  await win.waitForTimeout(500)
  // 像人一样先点一下卡片本体（焦点从刚建出来的提示词框回到画布），再 ⌘C / ⌘V。
  const point = await findNodeHitPoint(win, { nodeSelector: NODE })
  if (!point) { fail(`${tag} 粘贴：卡上找不到点得到的地方`); return }
  await win.mouse.click(point.x, point.y)
  await win.waitForTimeout(300)
  const before = await readCanvasViewport(win)
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  await win.keyboard.press(`${mod}+c`)
  await win.keyboard.press(`${mod}+v`)
  await win.waitForTimeout(700)
  const after = await readCanvasViewport(win)
  const count = await win.locator(NODE).count()
  console.log(`${tag} paste: ${JSON.stringify({ count, before, after })}`)
  if (MEASURE_ONLY) return
  if (count !== 2) fail(`${tag} 粘贴：⌘C / ⌘V 后节点数 ${count}，不是 2`)
  if (!sameCanvasViewport(before, after)) fail(`${tag} 粘贴：视口变了 ${JSON.stringify(before)} → ${JSON.stringify(after)}`)
}

/** 经 E2E 桥给选中的图片节点写一张 1024×height 的结果（零额度，不打供应商）。 */
const writeImageResult = (win, height) => win.evaluate((h) => {
  const store = window.__nomiCanvasStore.getState()
  const id = store.selectedNodeIds[0]
  const node = store.nodes.find((entry) => entry.id === id)
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = h
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#6b7c93'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  store.updateNode(id, {
    result: { id: `${id}-r${h}`, type: 'image', url: canvas.toDataURL('image/png'), previewState: 'source' },
    meta: { ...node.meta, imageWidth: 1024, imageHeight: h, imageAspectRatio: 1024 / h },
  })
}, height)

/** 9:16 出图：方图节点出了竖图（E2E 桥写结果，不打供应商），生成框被顶下去 → 亮提示、视口不动；点提示 → 生成框进空地、提示消失。 */
async function checkPortraitResult(win, tag, locale) {
  await addCanvasNode(win, 'image')
  await win.locator(NODE).first().waitFor()
  await win.waitForTimeout(700)
  const fresh = await measure(win)
  checkComposerHint(`${tag} 9:16 出图前`, fresh, locale)
  const before = await readCanvasViewport(win)
  // 先出一张略竖的图（1024×1180）：生成框只往下挪、大小不变，落进停靠条那一带、仍整块在舞台里。
  // 这一下停靠条必须跟着让位、不亮提示（曾慢一拍：加节点条压住生成框的模型那一行，又没提示）。
  await writeImageResult(win, 1180)
  await win.waitForTimeout(900)
  const band = await measure(win)
  console.log(`${tag} dock-band result: ${JSON.stringify({ composer: band.composer, topDock: band.topDock, stage: band.stage, hint: band.composerHint, dockOverComposer: band.dockOverComposer })}`)
  await screenshotSettled(win, { path: path.join(shotsDir, `${tag}.dock-band-result.png`) })
  if (!MEASURE_ONLY) {
    if (!(composerWhole(band) && band.topDock !== null && band.composer.bottom > band.topDock + 0.5)) fail(`${tag} 1024×1180 出图：生成框应整块在舞台里、又伸进停靠条那一带（这一步复现现场），实测 ${JSON.stringify(band.composer)}，停靠条上沿 ${band.topDock}`)
    checkComposerHint(`${tag} 1024×1180 出图`, band, locale)
    if (!sameCanvasViewport(before, await readCanvasViewport(win))) fail(`${tag} 1024×1180 出图：程序挪了画布`)
  }
  await writeImageResult(win, 1792)
  await win.waitForTimeout(900)
  const landed = await measure(win)
  const still = await readCanvasViewport(win)
  console.log(`${tag} 9:16 landed: ${JSON.stringify({ node: landed.node, composer: landed.composer, topDock: landed.topDock, hint: landed.composerHint, dockOverComposer: landed.dockOverComposer, before, still })}`)
  await screenshotSettled(win, { path: path.join(shotsDir, `${tag}.portrait-result.png`) })
  if (MEASURE_ONLY) return
  if (!sameCanvasViewport(before, still)) fail(`${tag} 9:16 出图：程序挪了画布 ${JSON.stringify(before)} → ${JSON.stringify(still)}`)
  if (composerWhole(landed) !== false) fail(`${tag} 9:16 出图：生成框应被顶出舞台（这一步复现现场），实测 ${JSON.stringify(landed.composer)}，舞台 ${JSON.stringify(landed.stage)}`)
  checkComposerHint(`${tag} 9:16 出图`, landed, locale)
  if (landed.composerHint?.side !== 'down') fail(`${tag} 9:16 出图：提示方向 ${landed.composerHint?.side}，应为 down`)
  if (!landed.composerHint) return
  await win.locator(COMPOSER_HINT).first().click({ timeout: 3000 })
  await waitForCanvasViewportSettled(win)
  await win.waitForTimeout(400)
  const reached = await measure(win)
  console.log(`${tag} 9:16 after click: ${JSON.stringify({ composer: reached.composer, topDock: reached.topDock, hint: reached.composerHint, viewport: await readCanvasViewport(win) })}`)
  if (!composerWhole(reached)) fail(`${tag} 9:16 点提示后：生成框还不在舞台里 ${JSON.stringify(reached.composer)}，舞台 ${JSON.stringify(reached.stage)}`)
  if (reached.topDock !== null && reached.composer.bottom > reached.topDock + 0.5) fail(`${tag} 9:16 点提示后：没框进扣掉停靠条的空地（生成框下沿 ${reached.composer.bottom.toFixed(1)}，停靠条上沿 ${reached.topDock}）`)
  if (reached.composerHint) fail(`${tag} 9:16 点提示后：提示没消失`)
}

/** 导入：加节点条的本地文件入口选一张图，视口不动、节点落下来。 */
async function checkImport(win, tag) {
  const countBefore = await win.locator(NODE).count()
  const before = await readCanvasViewport(win)
  await win.locator(IMPORT_INPUT).setInputFiles(IMPORT_FIXTURE)
  await win.waitForFunction(({ node, n }) => document.querySelectorAll(node).length > n, { node: NODE, n: countBefore }, { timeout: stationTimeout({ operations: 1 }) }).catch(() => {})
  await win.waitForTimeout(900)
  const after = await readCanvasViewport(win)
  const count = await win.locator(NODE).count()
  console.log(`${tag} import: ${JSON.stringify({ countBefore, count, before, after })}`)
  if (MEASURE_ONLY) return
  if (count <= countBefore) fail(`${tag} 导入：选了图没落下节点（${countBefore} → ${count}）`)
  if (!sameCanvasViewport(before, after)) fail(`${tag} 导入：视口变了 ${JSON.stringify(before)} → ${JSON.stringify(after)}`)
}

// ── 真人那条路：界面驱动 + 本机假服务商（连着模型，底栏会出价格、折成两行）────────────────────────────
const uiClient = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui.mjs')
const REAL_ASPECT_PROBE = `(() => {
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, bottom: r.bottom } }
  const nodeEl = document.querySelector('.react-flow__node.selected ${NODE}') || document.querySelector('${NODE}')
  const host = nodeEl ? nodeEl.querySelector('${COMPOSER_HOST}') : null
  const hint = document.querySelector('${COMPOSER_HINT}')
  const hb = host ? host.getBoundingClientRect() : null
  const dockOverComposer = hb ? Array.from(document.querySelectorAll('${DOCKS}')).flatMap((el) => {
    const r = el.getBoundingClientRect()
    const left = Math.max(r.left, hb.left), right = Math.min(r.right, hb.right), top = Math.max(r.top, hb.top), bottom = Math.min(r.bottom, hb.bottom)
    if (right - left <= 1 || bottom - top <= 1) return []
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    return hit && el.contains(hit) ? [String(el.className).slice(0, 40)] : []
  }) : []
  return JSON.stringify({
    stage: rect(document.querySelector('${STAGE}')),
    node: rect(nodeEl),
    composer: rect(host),
    composerHint: hint ? { side: hint.getAttribute('data-canvas-composer-hint'), board: hint.getAttribute('data-board'), text: (hint.textContent || '').trim(), clickable: true } : null,
    dockOverComposer,
    // 窄窗口里画幅先让位，底栏只剩后面几项；挂在钮上的整句一项不少。
    summary: (document.querySelector('[data-parameter-summary]')?.getAttribute('title') || '').trim(),
    viewport: document.querySelector('.react-flow__viewport')?.style.transform || null,
  })
})()`

async function checkAspectRealPath(track) {
  const tag = `1100x720.${track.locale}.${track.scheme} real-aspect`
  const out = walkEvidenceDir({ argv: [], configured: process.env.NOMI_WALK_SHOTS_DIR ? path.join(shotsDir, `real-aspect-${track.locale}`) : undefined })
  const env = { ...process.env, NOMI_TEST_NETWORK_GUARD: '1', NO_PROXY: '127.0.0.1,localhost', NOMI_UI_DIR: path.join(makeTempDir('nomi-composer-in-view-walk-'), 'ipc') }
  const ui = (...args) => {
    const result = spawnSync(process.execPath, [uiClient, ...args], { env, encoding: 'utf8', timeout: 300_000 })
    const text = `${result.stdout || ''}${result.stderr || ''}`.trim()
    fs.appendFileSync(path.join(out, 'client.log'), `${args.join(' ')}\n${text}\n`)
    if (result.status !== 0) throw new Error(`ui ${args.join(' ')} 失败：${text.slice(-400)}`)
    return text
  }
  const read = () => {
    const text = ui('read', REAL_ASPECT_PROBE)
    return JSON.parse(JSON.parse(text.slice(text.indexOf('{'))).value)
  }
  const pickAspect = (ratio) => {
    ui('click', 'css:[data-parameter-summary]')
    ui('wait', '400')
    ui('click', `text:${ratio}`)
    ui('wait', '400')
    ui('press', 'Escape')
    ui('wait', '900')
  }
  try {
    ui('up', '--vendor', 'fake-apimart', ...walkEvidenceArgs(out), '--locale', track.locale === 'en' ? 'en' : 'zh', '--theme', track.scheme, '--size', '1100x720')
    ui('goto', 'canvas')
    ui('click', 'css:[data-add-intent="image"]')
    ui('wait', '900')
    const fresh = read()
    console.log(`${tag} new: ${JSON.stringify(fresh)}`)
    if (!MEASURE_ONLY && !fresh.composer) fail(`${tag} 新建：找不到选中节点的生成框，量不了`)
    checkComposerHint(`${tag} 新建`, fresh, track.locale)
    for (const ratio of ['9:16', '2:3']) {
      pickAspect(ratio)
      const m = read()
      console.log(`${tag} ${ratio}: ${JSON.stringify(m)}`)
      ui('shot', `real-aspect-${ratio.replace(':', 'x')}`)
      if (MEASURE_ONLY) continue
      if (!m.composer) fail(`${tag} ${ratio}：找不到选中节点的生成框，量不了`)
      if (!m.summary.startsWith(ratio)) fail(`${tag} ${ratio}：参数没换成 ${ratio}（底栏写着「${m.summary}」）`)
      if (m.viewport !== fresh.viewport) fail(`${tag} ${ratio}：程序挪了画布 ${fresh.viewport} → ${m.viewport}`)
      checkComposerHint(`${tag} ${ratio}`, m, track.locale)
    }
  } catch (error) {
    fail(`${tag}：${error.message}`)
  } finally {
    try { ui('down') } catch (error) { console.log(`  ${tag}：收驱动失败（不算断言）：${error.message}`) }
  }
}

function fail(message) {
  failures.push(message)
  console.log(`  FAIL ${message}`)
}

async function runCombo(size, track) {
  const tag = `${size.name}.${track.locale}.${track.scheme}`
  const { app, win } = await launchNomiApp({
    name: `new-node-composer-in-view-${size.name}`,
    viewportSize: { width: size.width, height: size.height },
    args: ['--no-proxy-server'],
    settleMs: 0,
    initialLocalStorage: {
      'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen',
      'nomi:canvas-gesture-hint:v1': 'seen',
      'nomi:locale:v1': track.locale,
      'nomi-color-scheme': track.scheme,
      '__nomiE2E': '1',
    },
  })
  // 画布被错误边界接住时界面只剩「画布加载失败」，原因只在控制台：打出来，红了才知道为什么。
  win.on('console', (msg) => { if (msg.type() === 'error') console.log(`  console.error ${tag}: ${msg.text().slice(0, 600)}`) })
  try {
    await newProjectEntry(win).click()
    await switchWorkspace(win, 'generation', '切到生成工作区')
    await win.locator(STAGE).first().waitFor()
    await waitForCanvasViewportSettled(win)
    for (const kind of KINDS) {
      const before = await readCanvasViewport(win)
      await addCanvasNode(win, kind)
      await win.locator(NODE).first().waitFor()
      await win.waitForTimeout(700)
      const after = await readCanvasViewport(win)
      const m = await measure(win)
      const label = `${tag} ${kind}`
      rows.push({ label, m, before, after })
      console.log(`${label}: ${JSON.stringify({ node: m.node, card: m.card, composer: m.composer, composerHint: m.composerHint, label: m.label, toolbar: m.toolbar, stage: m.stage, topDock: m.topDock, bottomRow: m.bottomRow })}`)
      await screenshotSettled(win, { path: path.join(shotsDir, `${tag}.${kind}.png`) })
      if (!MEASURE_ONLY) {
        if (!sameCanvasViewport(before, after)) fail(`${label}：新建后视口变了 ${JSON.stringify(before)} → ${JSON.stringify(after)}`)
        checkComposerHint(label, m, track.locale)
        if (m.card && INITIAL_HEIGHT[kind]) {
          const real = m.card.h
          if (real > INITIAL_HEIGHT[kind] + 0.5) fail(`${label}：真实底栏高 ${real.toFixed(1)} 比落点留的刚建出来高度 ${INITIAL_HEIGHT[kind]} 还高（数漂了）`)
          if (INITIAL_HEIGHT[kind] - real > INITIAL_SLACK) fail(`${label}：落点留的刚建出来高度 ${INITIAL_HEIGHT[kind]} 比真实底栏高 ${real.toFixed(1)} 多留了 ${(INITIAL_HEIGHT[kind] - real).toFixed(1)}，超过 ${INITIAL_SLACK}（数漂了）`)
        }
        if (size.name === '1280x800') {
          // 标题小标签没被舞台上沿切；空节点按 Batch U-2（EmptyNodeVariantToolbar 已删）不再挂小工具条，若存在则不可压在节点上。
          if (!m.label) fail(`${label}：没找到标题小标签`)
          else if (m.label.y < m.stage.y - 0.5) fail(`${label}：标题小标签上沿 ${m.label.y.toFixed(1)} 高过舞台上沿 ${m.stage.y.toFixed(1)}，被切`)
          if (m.toolbar && m.toolbar.bottom > m.node.y + 0.5) fail(`${label}：小工具条下沿 ${m.toolbar.bottom.toFixed(1)} 压在节点上沿 ${m.node.y.toFixed(1)} 之下`)
        }
        if (size.short) {
          // 判据是「点得到」，不是边线：1100×720 下底栏卡自己的下内边距可以伸进停靠条上沿几像素，里面的按钮仍点得到。
          const bad = m.bottomRow.filter((b) => !b.ok)
          if (bad.length) fail(`${label}：底栏最下一行点不到：${bad.map((b) => b.label).join(' / ')}`)
          if (!m.bottomRow.length && kind !== 'text') fail(`${label}：没找到底栏按钮`)
          const badBar = m.addBarButtons.filter((b) => !b.ok)
          if (!m.addBarButtons.length) fail(`${label}：没找到加节点条按钮`)
          if (badBar.length) fail(`${label}：加节点条上点不到：${badBar.map((b) => b.label).join(' / ')}`)
          // 不先点空白处取消选择，直接再点一次加节点条，要能加出第二个节点（节点数 +1、是图片）：要么落在屏里（中心在舞台内、卡片渲染出来），
          // 要么屏里已放不下整块（节点 + 生成框），落到屏外、边缘亮「新节点在…」且方向指向它真实所在的那一侧（09-25 拍板：程序不挪画布，落屏外就提示）。
          // 节点数与位置读 E2E 桥（只读）：屏外节点画布不渲染，DOM 数不到它。
          const viewBeforeSecond = await readCanvasViewport(win)
          const storeBefore = await readStoreNodes(win)
          let clicked = true
          await canvasAddBar(win).locator('[data-add-intent="image"]').first().click({ timeout: 3000 }).catch(() => { clicked = false })
          await win.waitForTimeout(500)
          await checkSecondNode(win, label, m.stage, viewBeforeSecond, storeBefore, clicked)
          if (!sameCanvasViewport(viewBeforeSecond, await readCanvasViewport(win))) fail(`${label}：加第二个节点时程序挪了画布`)
          await undo(win)
          await win.waitForTimeout(300)
        } else {
          // 默认窗口：x 与主干基线逐像素相同；y 只许往上提（带底栏的种类整块放不下时才提），文字节点整块放得下 → 不动；底栏卡下沿仍在停靠条上沿之上。
          const want = BASELINE_1440[kind]
          if (want && m.node) {
            if (Math.abs(m.node.x - want.x) > 0.5) fail(`${label}：1440×960 落点 x ${m.node.x} 不等于主干基线 ${want.x}`)
            if (m.node.y > want.y + 0.5) fail(`${label}：1440×960 落点 y ${m.node.y} 比主干基线 ${want.y} 还低（只许往上提）`)
            if (kind === 'text' && Math.abs(m.node.y - want.y) > 0.5) fail(`${label}：1440×960 文字节点整块放得下，落点 y ${m.node.y} 应等于主干基线 ${want.y}`)
          }
          // 默认窗口所有节点落点和主干差都不超过 20 像素（视频出生即 420×236、图片 340×340，不再按避让足迹虚抬）。
          if (want && m.node && want.y - m.node.y > 20) fail(`${label}：1440×960 落点 y ${m.node.y} 比主干基线 ${want.y} 提高了 ${(want.y - m.node.y).toFixed(1)}，超过 20`)
          // 只核底栏卡正下方的停靠条，横向哪怕仅重叠一小截也要核。
          if (m.card) {
            for (const dock of m.docks) {
              if (dock.right <= m.card.x || dock.left >= m.card.x + m.card.w) continue
              if (m.card.bottom > dock.top + 0.5) fail(`${label}：1440×960 底栏下沿 ${m.card.bottom.toFixed(1)} 压到停靠条上沿 ${dock.top.toFixed(1)} 下面（${dock.cls}）`)
            }
          }
        }
      }
      // 撤销这次新建，回到空画布再量下一种（Cmd/Ctrl+Z 是产品的撤销，不是绕过界面写 store）。
      await deselect(win)
      await undo(win)
      await win.waitForTimeout(300)
      if ((await win.locator(NODE).count()) > 0) fail(`${label}：撤销后画布上还有节点，下一种量不准`)
    }
    if (size.short) {
      await checkPaste(win, tag)
      await deselect(win)
      await undo(win)
      await undo(win)
      await win.waitForTimeout(300)
      if ((await win.locator(NODE).count()) > 0) fail(`${tag}：粘贴那一步撤销后画布上还有节点，出图那一步量不准`)
      await checkPortraitResult(win, tag, track.locale)
      await deselect(win)
      await checkImport(win, tag)
    }
  } finally {
    await app.close().catch(() => {})
  }
}

for (const size of SIZES) for (const track of TRACKS) await runCombo(size, track)
for (const track of TRACKS) await checkAspectRealPath(track)

fs.writeFileSync(path.join(shotsDir, 'rows.json'), JSON.stringify(rows, null, 2))
if (failures.length) {
  console.log(`new-node-composer-in-view: ${failures.length} FAIL`)
  process.exit(1)
}
console.log(`new-node-composer-in-view: ${MEASURE_ONLY ? 'MEASURED' : 'OK'}`)
