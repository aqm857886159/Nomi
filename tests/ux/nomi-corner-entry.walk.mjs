// 走查：右下 Nomi 入口是从底边探头的纸人（BrandFigure 板 figure.peek）。
//
// 真实用户任务：创作者在生成画布上把 Nomi 面板收起来接着干活——右下那个入口既要一眼看出 Nomi 的状态（尤其是「等你确认 N 条」），
// 又不能挡住底部的缩放簇和加节点条；点一下 / ⌘J 叫得回来。
//   M1 六副长相、旁边那句话、点得到、闲着不动：_agentPersonaWalk.mjs（和 shell-redesign.walk 同一份）；
//   M2 纸人的下边就是画布的下边；
//   M3 窄舞台下，入口与加节点条、缩放簇都不相交，两条工具栏仍在同一排；
//   M4 aria-label 含快捷键、没有原生 title；悬停写全数。
// 每个状态 × 亮暗 × 中英截一张图（NOMI_CORNER_SHOTS=<绝对路径>），面板头、顶栏开关也各截一张。
// 零额度：状态由 E2E 桥摆出，不发消息、不碰生成。
// Run: pnpm run build && node tests/ux/nomi-corner-entry.walk.mjs     （NOMI_WALK_ROUNDS=zh-light,en-dark 只跑几轮）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { DEFAULT_TIMEOUT_MS, clickOrFail, screenshotSettled } from './_assert.mjs'
import { walkAgentPersona } from './_agentPersonaWalk.mjs'
import { AGENT_PANEL, CANVAS_ADD_BAR, CANVAS_ZOOM_BAR, switchWorkspace } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = process.env.NOMI_CORNER_SHOTS ? path.resolve(process.env.NOMI_CORNER_SHOTS) : path.join(repoRoot, 'tests/ux/shots/nomi-corner-entry')
fs.mkdirSync(shotsDir, { recursive: true })
const rounds = [
  { locale: 'zh-CN', scheme: 'light', tag: 'zh-light', projectName: '右下入口走查' },
  { locale: 'zh-CN', scheme: 'dark', tag: 'zh-dark', projectName: '右下入口走查' },
  { locale: 'en', scheme: 'light', tag: 'en-light', projectName: 'Corner entry walk' },
  { locale: 'en', scheme: 'dark', tag: 'en-dark', projectName: 'Corner entry walk' },
].filter((round) => !process.env.NOMI_WALK_ROUNDS || process.env.NOMI_WALK_ROUNDS.split(',').includes(round.tag))

const HEIGHT = 800
const CORNER = '[data-shell-agent-collapsed-capsule]'
const ZOOM = CANVAS_ZOOM_BAR
const ADD_BAR = CANVAS_ADD_BAR
const SURFACES = ['creation', 'storyboard', 'generation', 'preview']
const WIDE = 1440
/** 请求窗口宽度，另量画布本身，避免把角落列或系统最小窗宽当成画布宽度。 */
const NARROW_WINDOWS = [700, 560]

const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  return ok
}
const note = (text) => console.log(`  · ${text}`)

function projectSpec(projectId, name) {
  const nodes = ['a', 'b', 'c'].map((id, index) => ({
    id: `corner-${id}`, kind: 'image', title: `shot ${index + 1}`, prompt: '', categoryId: 'shots', references: [], runs: [],
    status: 'idle', position: { x: 120 + index * 360, y: 160 }, size: { width: 320, height: 180 },
  }))
  return { id: projectId, name, payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } }
}

const measure = (win) => win.evaluate(([cornerSel, zoomSel, addSel, panelSel]) => {
  const rect = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, midY: (r.top + r.bottom) / 2 }
  }
  const corner = document.querySelector(cornerSel)
  const zoom = document.querySelector(zoomSel)
  const add = document.querySelector(addSel)
  const panelFace = document.querySelector(`${panelSel} header [data-nomi-agent-face]`)
  const layer = corner?.closest('.workbench-generation__canvas')
  return {
    vw: window.innerWidth,
    stageWidth: layer ? layer.getBoundingClientRect().width : null,
    stageBottom: layer ? layer.getBoundingClientRect().bottom : null,
    corner: rect(corner),
    zoom: rect(zoom),
    add: rect(add),
    cornerAria: corner?.getAttribute('aria-label') ?? null,
    cornerTitle: corner?.getAttribute('title') ?? null,
    panelFace: panelFace ? { pose: panelFace.getAttribute('data-nomi-agent-face'), rect: rect(panelFace) } : null,
  }
}, [CORNER, ZOOM, ADD_BAR, AGENT_PANEL])

const intersects = (a, b) => Boolean(a && b) && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

async function runRound({ locale, scheme, tag, projectName }) {
  console.log(`\n── ${tag} ──`)
  const world = buildWorld({ projects: [projectSpec(`walk-corner-${tag}`, projectName)] })
  let app
  try {
    const launched = await launchNomiApp({
      name: `nomi-corner-entry-${tag}`, world, settleMs: 0, timeout: 300_000,
      viewportSize: { width: WIDE, height: HEIGHT },
      mainRequire: [path.join(repoRoot, 'scripts/walkthrough-network-guard.cjs')],
      env: { NOMI_TEST_NETWORK_GUARD: '1', NOMI_WALK_ALLOW_ORIGINS: '', NOMI_DISABLE_AUTO_UPDATE: '1' },
      initialLocalStorage: {
        'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
        'nomi-color-scheme': scheme, __nomiE2E: '1',
      },
    })
    app = launched.app
    let win = launched.win
    win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))
    const resize = async (width, height = HEIGHT) => {
      const browserWindow = await app.browserWindow(win)
      await browserWindow.evaluate((windowRef, size) => windowRef.setContentSize(size.width, size.height), { width, height })
      await win.setViewportSize({ width, height })
      await win.waitForTimeout(250)
    }
    const shotClip = async (name, box, pad = 24) => {
      if (!box) return
      const x = Math.max(0, Math.floor(box.left - pad)), y = Math.max(0, Math.floor(box.top - pad))
      await win.screenshot({ path: path.join(shotsDir, `${tag}-${name}.png`), clip: { x, y, width: Math.ceil(box.width + pad * 2), height: Math.ceil(box.height + pad * 2) } }).catch(() => undefined)
    }
    await win.locator('[data-project-card]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await clickOrFail(win.locator('[data-project-card]', { hasText: projectName.slice(0, 6) }).first(), 'open project', { timeout: stationTimeout() })
    for (let i = 0; i < 40 && !app.windows().some((page) => /projectId=/.test(page.url())); i += 1) await win.waitForTimeout(250)
    win = app.windows().find((page) => /projectId=/.test(page.url())) ?? win
    await resize(WIDE)
    await win.locator('.nomi-stepper').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await win.waitForFunction(() => Boolean(window.__nomiAgentForm && window.__nomiResidentActivityStore), null, { timeout: DEFAULT_TIMEOUT_MS }).catch(() => undefined)
    const collapseAll = () => win.evaluate((surfaces) => { for (const surface of surfaces) window.__nomiAgentForm?.collapseAgent(surface) }, SURFACES)
    const setAgent = async ({ face = 'idle', pending = 0, unread = 0 } = {}) => {
      await win.evaluate(({ face, pending, unread }) => {
        const store = window.__nomiResidentActivityStore
        if (!store) return
        store.setState({ dockStatus: pending > 0 ? 'needs-confirm' : face, dockFaceStatus: face, dockPendingCount: pending, dockUnreadCount: unread })
      }, { face, pending, unread })
      await win.waitForTimeout(700)
    }
    await switchWorkspace(win, 'generation')
    await win.waitForTimeout(300)
    await collapseAll()
    await win.locator(CORNER).first().waitFor({ timeout: DEFAULT_TIMEOUT_MS }).catch(() => undefined)

    // ── 宽窗：六副长相量一遍 + 截图 ──
    try {
      await walkAgentPersona(win, {
        locale, zh: locale !== 'en', shotPath: (name) => path.join(shotsDir, `${tag}-${name}.png`),
        setBadge: (status, pending, unread = 0) => setAgent({ face: status === 'needs-confirm' ? 'running' : status ?? 'idle', pending, unread }),
      })
      check(`M1 ${tag}：六副长相、旁边那句话、点得到、闲着不动`, true)
    } catch (error) {
      check(`M1 ${tag}：六副长相、旁边那句话、点得到、闲着不动`, false, String(error?.message ?? error).split('\n')[0])
    }
    await setAgent({ face: 'running', pending: 120 })
    {
      const m = await measure(win)
      check(`M2 ${tag}：纸人从画布的下边探头`, Boolean(m.corner) && m.stageBottom !== null && Math.abs(m.corner.bottom - m.stageBottom) < 0.5, `差 ${m.corner ? (m.corner.bottom - m.stageBottom).toFixed(1) : '?'}`)
      check(`M4 ${tag}：aria-label 含快捷键、没有原生 title`, /⌘J|Ctrl\+J/.test(m.cornerAria ?? '') && m.cornerTitle === null, `${m.cornerAria} / title ${m.cornerTitle}`)
      await win.mouse.move(5, HEIGHT - 5)
      await win.locator(CORNER).first().hover()
      const tip = win.locator('[data-radix-popper-content-wrapper] > *').last()
      const ok = await tip.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)
      const text = ok ? await tip.evaluate((el) => el.textContent) : null
      check(`M4 ${tag}：悬停提示写全数 120 和快捷键`, Boolean(text) && /120/.test(text) && /⌘J|Ctrl\+J/.test(text), text ?? '没出提示')
      await win.mouse.move(5, HEIGHT - 5)
      await win.waitForTimeout(200)
    }
    // 全屏一张（亮暗 × 中英 × 状态里挑 needs-confirm）
    await setAgent({ face: 'running', pending: 2 })
    await screenshotSettled(win, { path: path.join(shotsDir, `${tag}-full-needs-confirm.png`) }).catch(() => undefined)
    // 顶栏开关
    const topEntry = (await win.locator('[data-shell-topbar] [data-shell-nomi-entry]').first().boundingBox().catch(() => null))
    if (topEntry) await shotClip('topbar-toggle-needs-confirm', { left: topEntry.x, top: topEntry.y, width: topEntry.width, height: topEntry.height }, 20)

    // ── 窄舞台：工具栏同排，纸人和提示都不遮挡 ──
    await setAgent({ face: 'running', pending: 2 })
    for (const width of NARROW_WINDOWS) {
      await resize(width)
      const m = await measure(win)
      note(`窗口 ${m.vw} → 舞台宽 ${m.stageWidth}`)
      check(`M3 ${tag} 窗口 ${width}：两组工具栏同排`, Boolean(m.zoom && m.add && m.stageWidth) && Math.abs(m.zoom.bottom - m.add.bottom) < 1, `缩放 ${m.zoom?.bottom} / 添加 ${m.add?.bottom}`)
      check(`M3 ${tag} 窗口 ${width}（舞台 ${Math.round(m.stageWidth ?? 0)}）：入口与加节点条不相交`, Boolean(m.corner && m.add) && !intersects(m.corner, m.add), `入口 ${JSON.stringify(m.corner && [m.corner.left, m.corner.top, m.corner.right, m.corner.bottom].map(Math.round))} / 加节点条 ${JSON.stringify(m.add && [m.add.left, m.add.top, m.add.right, m.add.bottom].map(Math.round))}`)
      check(`M3 ${tag} 窗口 ${width}：入口与缩放簇不相交`, Boolean(m.corner && m.zoom) && !intersects(m.corner, m.zoom), '')
      await win.screenshot({ path: path.join(shotsDir, `${tag}-narrow-${width}.png`) }).catch(() => undefined)
    }
    await resize(WIDE)

    // ── 点入口叫回面板；面板头形象截图 ──
    await setAgent({ face: 'running', pending: 2 })
    await win.locator(CORNER).first().click({ timeout: 3000 })
    await win.waitForTimeout(600)
    const opened = await win.locator(AGENT_PANEL).first().isVisible().catch(() => false)
    const m = await measure(win)
    check(`${tag} 点入口 → 面板打开、右下入口卸载（单一活体）`, opened && m.corner === null, `面板 ${opened} / 入口 ${m.corner ? '还在' : '已卸'}`)
    if (m.panelFace) {
      note(`面板头形象 pose=${m.panelFace.pose} 宽 ${m.panelFace.rect?.width}`)
      const header = await win.locator(`${AGENT_PANEL} header`).first().boundingBox().catch(() => null)
      if (header) await shotClip('panel-header-needs-confirm', { left: header.x, top: header.y, width: Math.min(header.width, 420), height: header.height }, 8)
    }
    for (const item of [{ n: 'idle', set: {} }, { n: 'running', set: { face: 'running' } }, { n: 'done', set: { face: 'done' } }, { n: 'failed', set: { face: 'failed' } }]) {
      await setAgent(item.set)
      const header = await win.locator(`${AGENT_PANEL} header`).first().boundingBox().catch(() => null)
      if (header) await shotClip(`panel-header-${item.n}`, { left: header.x, top: header.y, width: Math.min(header.width, 420), height: header.height }, 8)
    }
  } catch (error) {
    failures.push(`${tag} 中途出错：${String(error?.stack ?? error).split('\n').slice(0, 3).join(' | ')}`)
    console.log(`  ❌ ${tag} 中途出错：${String(error?.message ?? error).split('\n')[0]}`)
  } finally {
    await app?.close().catch(() => undefined)
  }
}

for (const round of rounds) await runRound(round)
console.log(`\n截图：${shotsDir}`)
if (failures.length) {
  console.log(`\n❌ ${failures.length} 条没过：`)
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exitCode = 1
} else {
  console.log('\n✅ nomi-corner-entry 全过')
}
