// 走查：窗口能缩到半屏（WindowNarrow 板外壳那一半，计划 A4g；拍板清单 docs/design/boards/2026-11-07-window-narrow/WindowNarrow.board.json）。
//
// 真实用户任务：用户把 Nomi 拖到半屏（700 宽）和别的窗口并排，在创作 / 生成 / 预览之间来回，叫 Nomi 说两句，再拉回宽屏。
// 改前：最小窗 1100 拖不下去；就算能窄，停靠的 Nomi 把内容挤没，窗口一窄就把存下的 Nomi 宽改成 300、拉回也不还原。
//
// 每一步量真实像素，再查这一类的不变量：
//   ① 窄窗只改「显示」：拖着窗口 1100 ↔ 700 来回三次，存下的形态、Nomi 宽、左栏抽屉宽、项目里的版面一个字节不变；
//   ② 只有一个判断「窗口宽 < 1060」：停靠的页此刻显示成收起（叫回入口在顶栏最右，NomiEntryTopbar 板），点开是浮窗，「停靠」变灰并说为什么；宽回来自动停回；
//   ③ 拉宽跨回阈值时停回的过渡每次跨只播一次（拖动途中不连播），拉窄直接收进顶栏入口、不播；减弱动效时直接换；
//   ④ 怎么都不让（L1）：分段、项目菜单、任务中心、设置、左栏、各页主体与它们的按钮，700 / 756 / 960 / 1100 都整个在窗内。
// 零额度：空画布 + 只有元数据的时间轴，不发消息、不碰任何生成。两轮：中文·浅色、英文·暗色。
// Run: pnpm run build && node tests/ux/window-narrow-shell.walk.mjs
//      打包产物：NOMI_WALK_APP=release/mac-arm64/Nomi.app/Contents/MacOS/Nomi node tests/ux/window-narrow-shell.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { launchNomiApp } from './_launchApp.mjs'
import { DEFAULT_TIMEOUT_MS, clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import {
  AGENT_PANEL, CANVAS_ADD_SURFACE, CANVAS_ZOOM_BAR, COLLAPSE_BUTTON, closeRailDrawer, closeSettings, ensureAgentPanelOpen, openRailDrawer, openSettings,
  NOMI_ENTRY, NOMI_ENTRY_COLLAPSED, railDrawerPanel, settingsDialog, switchWorkspace,
} from './_shell.mjs'
import { COMPOSER, COMPOSER_INPUT } from './agent-runtime-walk-support.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { MIN_WINDOW } from './_minWindow.mjs'
import { CANVAS_STAGE_SELECTOR } from './_canvasHit.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/window-narrow-shell')
fs.mkdirSync(shotsDir, { recursive: true })
const executablePath = process.env.NOMI_WALK_APP ? path.resolve(process.env.NOMI_WALK_APP) : undefined
const rounds = [
  { locale: 'zh-CN', scheme: 'light', tag: 'zh-light', projectName: '窄窗外壳走查 · 一个名字很长很长的短片项目' },
  { locale: 'en', scheme: 'dark', tag: 'en-dark', projectName: 'Window narrow shell walk · a short film with a very long name' },
].filter((round) => !process.env.NOMI_WALK_ROUNDS || process.env.NOMI_WALK_ROUNDS.split(',').includes(round.tag))

const HEIGHT = 800
const WIDE = 1100
const NARROW = MIN_WINDOW.width
const THRESHOLD = 1060
const WIDTHS = [700, 756, 960, 1100]
const PAGES = ['creation', 'generation', 'preview']
const DRAWER_STORED = 720
const DRAWER_RESERVE = 232
const STEP = 25

// 拍板清单元素断言。
const BOARD = {
  minSize: 'board:WindowNarrow/window.min-size',
  tier: 'board:WindowNarrow/shell.narrow-tier',
  float: 'board:WindowNarrow/agent.float-narrow',
  dockDisabled: 'board:WindowNarrow/agent.form-switch-dock-disabled',
  tight: 'board:WindowNarrow/composer.tight',
  noWriteback: 'board:WindowNarrow/shell.panel-width-no-writeback',
  exportIcon: 'board:WindowNarrow/topbar.export-icon',
  nameHide: 'board:WindowNarrow/topbar.project-name-hide',
  segment: 'board:WindowNarrow/topbar.segment',
  drawer: 'board:WindowNarrow/drawer.clamp',
  library: 'board:WindowNarrow/library.grid',
  settings: 'board:WindowNarrow/settings.dialog',
  neverYield: 'board:WindowNarrow/shell.never-yield',
}

const failures = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
}
/** 「没有某个东西」的检查：带基线（proveProbe 先证过这个探针找得到它），并且要持续没有，不是此刻恰好没看见。 */
const checkAbsent = async (name, locator, provenBy) => {
  try {
    await expectAbsent(locator, { provenBy, message: name })
    check(name, true)
  } catch (error) {
    check(name, false, String(error?.message ?? error).split('\n')[0])
  }
}

const clip = (id, type, startFrame, endFrame) => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame + 60, offsetStartFrame: 0, offsetEndFrame: 0,
})
const TIMELINE = {
  version: 1, fps: 30, scale: 1, playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: 'image', clips: [clip('clip-image', 'image', 0, 90)] },
    { id: 'videoTrack', type: 'video', label: 'video', clips: [clip('clip-video', 'video', 0, 120)] },
  ],
  textClips: [{ id: 'text-1', text: 'caption', startFrame: 0, endFrame: 90, style: 'caption' }],
  transitions: [],
}

function writeProject(projectsDir, projectId, name) {
  const root = path.join(projectsDir, projectId)
  fs.mkdirSync(path.join(root, '.nomi'), { recursive: true })
  const now = Date.now()
  // 不写 editingPanelLayout：新项目默认布局（Nomi 390）——用户报问题时的样子。
  fs.writeFileSync(path.join(root, '.nomi', 'project.json'), JSON.stringify({
    id: projectId, name, version: 2, createdAt: now, updatedAt: now, savedAt: now, revision: 1, lastKnownRootPath: path.resolve(root),
    payload: { timeline: TIMELINE, generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } },
  }))
  return path.join(root, '.nomi', 'project.json')
}

/** 某个元素（和它里面看得见的按钮）有没有整个在窗内；返回越界清单（空 = 都在）。 */
function outOfWindow(win, selector) {
  return win.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return [`${sel} 不在页面上`]
    const vw = window.innerWidth
    const vh = window.innerHeight
    const problems = []
    const test = (node, name) => {
      const style = getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden') return
      const r = node.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) return
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) problems.push(`${name} [${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)}] 窗 ${vw}×${vh}`)
    }
    const box = el.getBoundingClientRect()
    if (box.width < 1 || box.height < 1) problems.push(`${sel} 宽高为 0`)
    test(el, sel)
    // 竖着滚的列表（时间轴轨道区、正文）里滚到下面的按钮是滚得到的，不算越界：改量那个滚动区本身在不在窗内。
    // 横向被裁的照样算（工具条按钮挤出窗外、得横滚才看得到，就是越界）。
    const verticalScroller = (node) => {
      for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const style = getComputedStyle(parent)
        if (/(auto|scroll)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1) {
          const box = node.getBoundingClientRect()
          const clip = parent.getBoundingClientRect()
          const clippedOnlyVertically = box.left >= clip.left - 0.5 && box.right <= clip.right + 0.5
          return clippedOnlyVertically ? parent : null
        }
        if (parent === el) break
      }
      return null
    }
    const scrollers = new Set()
    for (const button of el.querySelectorAll('button')) {
      const scroller = verticalScroller(button)
      if (scroller) { scrollers.add(scroller); continue }
      test(button, `${sel} 里的按钮「${(button.getAttribute('aria-label') || button.textContent || '').trim().slice(0, 16)}」`)
    }
    for (const scroller of scrollers) test(scroller, `${sel} 里的竖向滚动区`)
    return problems
  }, selector)
}

const rectOf = (win, selector) => win.evaluate((sel) => {
  const el = document.querySelector(sel)
  if (!el) return null
  const r = el.getBoundingClientRect()
  const style = getComputedStyle(el)
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, display: style.display, title: el.getAttribute('title') }
}, selector)

async function runRound({ locale, scheme, tag, projectName }) {
  console.log(`\n── ${tag} ──`)
  const tempRoot = makeTempDir('nomi-window-narrow-shell-')
  const projectsDir = path.join(tempRoot, 'projects')
  const projectFile = writeProject(projectsDir, `walk-window-narrow-${tag}`, projectName)
  const shot = async (win, name) => {
    await screenshotSettled(win, { path: path.join(shotsDir, `${tag}-${name}.png`) })
  }
  let app
  try {
    const launched = await launchNomiApp({
      name: `window-narrow-shell-${tag}`, tempRoot, projectsDir, settleMs: 0, timeout: 300_000,
      ...(executablePath ? { executablePath } : {}),
      viewportSize: { width: WIDE, height: HEIGHT },
      initialLocalStorage: {
        'nomi:locale:v1': locale, 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
        'nomi-color-scheme': scheme, __nomiE2E: '1',
        // 左栏「文档」抽屉存宽 720（上限）：窄窗里显示宽要让到「窗口 − 232」，存的那份不动。
        'nomi:shell-layout:v1': JSON.stringify({ state: { drawerWidth: { docs: DRAWER_STORED } }, version: 1 }),
      },
    })
    app = launched.app
    let win = launched.win
    win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))

    const resize = async (width, height = HEIGHT) => {
      const browserWindow = await app.browserWindow(win)
      await browserWindow.evaluate((windowRef, size) => windowRef.setContentSize(size.width, size.height), { width, height })
      await win.setViewportSize({ width, height })
    }
    // 面板里那层（[data-v4-panel]）的宽是外框 ResizeObserver 回传、React 再写上去的，比外框晚一拍：
    // 改完窗口立刻量，量到的是上一个宽度的输入框底栏（2026-11-08 en 1060 量到 row 310 > 面板 300）。
    // 只等「内层跟上外框」这件事本身，不等结果对；等不到就记一条红。
    const panelInnerCaughtUp = async (label) => {
      const ok = await win.waitForFunction((panelSelector) => {
        const panel = document.querySelector(panelSelector)
        const inner = panel?.querySelector('[data-v4-panel]')
        if (!panel || !(inner instanceof HTMLElement)) return false
        const style = getComputedStyle(panel)
        const content = panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        return Math.abs(parseFloat(inner.style.width) - content) <= 1
      }, AGENT_PANEL, { timeout: DEFAULT_TIMEOUT_MS }).then(() => true, () => false)
      check(`${label}：面板内层宽跟上外框`, ok)
    }

    // ── 最小窗：700×720，再小拖不下去 ──
    {
      const browserWindow = await app.browserWindow(win)
      const minimum = await browserWindow.evaluate((windowRef) => windowRef.getMinimumSize())
      await browserWindow.evaluate((windowRef) => windowRef.setSize(560, 560))
      const size = await browserWindow.evaluate((windowRef) => windowRef.getSize())
      // 对拍板值 700×720，不拿最小窗定义自己比自己（定义被改了这里要红）
      check(`${BOARD.minSize} 最小窗 = 700×720`, minimum[0] === 700 && minimum[1] === 720, `getMinimumSize ${minimum.join('×')}`)
      check(`${BOARD.minSize} 往 560×560 拖，停在 700×720`, size[0] === 700 && size[1] === 720, `实际 ${size.join('×')}`)
    }

    // ── 项目库与设置在 700 宽（不改，只看） ──
    await resize(NARROW)
    await win.locator('[data-project-card]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    {
      const library = await win.evaluate(() => {
        const cards = [...document.querySelectorAll('[data-project-card]')].map((card) => card.getBoundingClientRect())
        return { cards: cards.length, worstRight: Math.max(...cards.map((r) => r.right)), vw: window.innerWidth, scrollWidth: document.scrollingElement.scrollWidth }
      })
      check(`${BOARD.library} 700 宽项目卡都在窗内、没有横向滚动`, library.cards > 0 && library.worstRight <= library.vw + 0.5 && library.scrollWidth <= library.vw, JSON.stringify(library))
      await shot(win, 'library-700')
      await openSettings(win)
      const dialog = await settingsDialog(win).boundingBox()
      check(`${BOARD.settings} 700 宽设置对话框整个在窗内`, Boolean(dialog) && dialog.x >= 0 && dialog.x + dialog.width <= NARROW + 0.5 && dialog.y >= 0 && dialog.y + dialog.height <= HEIGHT + 0.5, JSON.stringify(dialog))
      await shot(win, 'settings-700')
      await closeSettings(win)
    }

    await resize(WIDE)
    await clickOrFail(win.locator('[data-project-card]', { hasText: projectName.slice(0, 12) }).first(), 'open project', { timeout: stationTimeout() })
    for (let i = 0; i < 40 && !app.windows().some((page) => /projectId=/.test(page.url())); i += 1) await win.waitForTimeout(250)
    win = app.windows().find((page) => /projectId=/.test(page.url())) ?? win
    await resize(WIDE)
    await win.locator('.nomi-stepper').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await switchWorkspace(win, 'creation')
    await ensureAgentPanelOpen(win, 'Nomi 停靠', { form: 'dock' })
    // 过渡计数：每次 animationstart 记一笔（收拢 / 停回两种），用来判「每跨一次只播一次」。
    await win.evaluate(() => {
      window.__narrowMotion = []
      document.addEventListener('animationstart', (event) => {
        if (/nomi-agent-/.test(event.animationName) && !/blink|scan|hop|spin/.test(event.animationName)) window.__narrowMotion.push(event.animationName)
      }, true)
    })
    const motionCount = () => win.evaluate(() => window.__narrowMotion.slice())

    const dockLayer = win.locator('[data-shell-agent-layer][data-agent-form="dock"]')
    // 窄窗里停靠的页显示成收起：叫回入口是顶栏最右那颗（没按下）；内容区不再有小球（NomiEntryTopbar 板）。
    const narrowCollapsed = win.locator(NOMI_ENTRY_COLLAPSED)
    // 落盘那份整份逐字节比，含 Nomi 栏开合（visibility.assistant）：外壳按形态同步的只是显示态，窄窗收起不许让项目落盘
    // （主线「打开不写」把显示态和落盘那份拆开后，这里不再给开合留例外）。
    const readDisk = () => JSON.stringify(JSON.parse(fs.readFileSync(projectFile, 'utf8')).payload?.editingPanelLayout ?? null)
    const snapshot = async () => ({
      ...(await win.evaluate(async () => ({
        form: window.localStorage.getItem('nomi:shell-agent-form:v1'),
        shellLayout: window.localStorage.getItem('nomi:shell-layout:v1'),
        layout: JSON.stringify((await window.__nomiCapabilityApply('layout.read', {})).layout),
      }))),
      disk: readDisk(),
    })
    const diffKeys = (a, b) => Object.keys(a).filter((key) => a[key] !== b[key])
    /** 等四份存档落定（自动保存防抖 700ms + 写盘）：最多等 8 秒，每 250ms 比一次；返回最后一份和等了多久。 */
    const settle = async (target) => {
      const started = Date.now()
      let snap = await snapshot()
      while (diffKeys(target, snap).length > 0 && Date.now() - started < 8000) {
        await win.waitForTimeout(250)
        snap = await snapshot()
      }
      return { snap, ms: Date.now() - started }
    }
    const settleLog = []
    /** 像人拖窗口边：每步 25px、一帧一步，从 from 拖到 to。 */
    const drag = async (from, to) => {
      const direction = to > from ? 1 : -1
      for (let width = from; direction > 0 ? width < to : width > to; width += direction * STEP) {
        await resize(width)
        await win.waitForTimeout(16)
      }
      await resize(to)
    }

    // ── 存档只认人：拖着窗口来回三次，四份存档一个字节不变 ──
    const panelWide = (await rectOf(win, AGENT_PANEL))?.width
    const dockProof = await proveProbe(dockLayer, '1100 宽停靠时找得到停靠栏')
    await win.waitForTimeout(2500)
    const before = await snapshot()
    check(`${BOARD.noWriteback} 起点：存的 Nomi 宽 390`, JSON.parse(before.layout).assistantWidth === 390, before.layout)
    for (let trip = 1; trip <= 3; trip += 1) {
      await drag(WIDE, NARROW)
      await expect(narrowCollapsed.first(), `第 ${trip} 次拖到 700：停靠的 Nomi 没有收起（顶栏入口没回到收着）`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      await checkAbsent(`${BOARD.tier} 第 ${trip} 次 700：没有停靠栏`, dockLayer, dockProof)
      const narrow = await snapshot()
      check(`${BOARD.noWriteback} 第 ${trip} 次 700：存的形态 / 抽屉宽 / Nomi 宽不变`, narrow.form === before.form && narrow.shellLayout === before.shellLayout && JSON.parse(narrow.layout).assistantWidth === 390, diffKeys(before, narrow).join(','))
      if (trip === 1) await shot(win, 'creation-700-collapsed')
      // 人在 700 停一下（够自动保存防抖 700ms + 写盘）：这时直接关窗，项目文件就是这一份——必须还是拖窄之前那份。
      await win.waitForTimeout(1500)
      const heldNarrow = readDisk()
      check(`${BOARD.noWriteback} 第 ${trip} 次 700 停住：项目文件里的版面（含 Nomi 栏开合）逐字节不变`, heldNarrow === before.disk, `${before.disk} → ${heldNarrow}`)
      await drag(NARROW, WIDE)
      await expect(dockLayer.first(), `第 ${trip} 次拉回 1100：没有自动停回`).toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
      await win.waitForTimeout(1000)
      const settled = await settle(before)
      const back = settled.snap
      settleLog.push(settled.ms)
      check(`${BOARD.noWriteback} 第 ${trip} 次回到 1100：四份存档逐字节相同`, diffKeys(before, back).length === 0, diffKeys(before, back).map((key) => `${key}: ${before[key]} → ${back[key]}`).join(' | '))
      check(`${BOARD.tier} 第 ${trip} 次回到 1100：Nomi 宽还原`, Math.abs(((await rectOf(win, AGENT_PANEL))?.width ?? 0) - panelWide) <= 1, `前 ${panelWide}`)
    }
    console.log(`  · 三趟拉回 1100 后四份存档落定用时（ms，含自动保存防抖 700）：${settleLog.join(' / ')}`)
    {
      const motions = await motionCount()
      const dockIn = motions.filter((name) => name.includes('dock-in')).length
      const others = motions.filter((name) => !name.includes('dock-in'))
      // 收拢那段（小球聚拢）随小球一起删（WindowNarrow 板 agent.collapse-motion 改 dropped）：拉窄直接收进顶栏入口，不播。
      check('拖动途中不连播：来回三次 = 停回 3 次、拉窄 0 次过渡', dockIn === 3 && others.length === 0, `停回 ${dockIn} / 其它 ${others.join(',') || '无'}`)
    }
    // 减弱动效：直接换，不播。
    await win.emulateMedia({ reducedMotion: 'reduce' })
    {
      const startCount = (await motionCount()).length
      await drag(WIDE, NARROW)
      await expect(narrowCollapsed.first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      await drag(NARROW, WIDE)
      await expect(dockLayer.first()).toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
      check('减弱动效：跨两次 0 次过渡，形态照换', (await motionCount()).length === startCount, `多出 ${(await motionCount()).length - startCount}`)
    }
    await win.emulateMedia({ reducedMotion: 'no-preference' })

    // ── 阈值两侧：1060 停靠（面板最窄 300，输入框底栏收紧），1059 收起 ──
    await resize(THRESHOLD)
    await expect(dockLayer.first(), '1060 应仍停靠').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    await panelInnerCaughtUp(`${BOARD.tight} 1060`)
    {
      const composer = await win.evaluate((panelSelector) => {
        const panel = document.querySelector(panelSelector)
        const model = panel?.querySelector('[data-v4-control="model"]')
        const skill = panel?.querySelector('[data-v4-control="skill"]')
        const row = model?.parentElement
        const skillText = skill?.querySelector('span')
        const vw = window.innerWidth
        const stage = document.querySelector('[data-creation-surface]')?.getBoundingClientRect()
        const box = panel?.querySelector('[data-v4-block="composer"]')?.getBoundingClientRect()
        const send = panel?.querySelector('[data-v4-control="send"]')?.getBoundingClientRect()
        return {
          panel: Math.round(panel?.getBoundingClientRect().width ?? 0),
          row: row ? Math.round(row.clientWidth - parseFloat(getComputedStyle(row).paddingLeft) - parseFloat(getComputedStyle(row).paddingRight)) : 0,
          rowOverflow: row ? row.scrollWidth - row.clientWidth : null,
          sendInside: box && send ? send.left >= box.left && send.right <= box.right - 1 : null,
          model: Math.round(model?.getBoundingClientRect().width ?? 0),
          skillTextShown: skillText ? getComputedStyle(skillText).display !== 'none' : null,
          skillLabel: skill?.getAttribute('aria-label'),
          skillRight: Math.round(skill?.getBoundingClientRect().right ?? 0),
          panelRight: Math.round(panel?.getBoundingClientRect().right ?? 0),
          stage: stage ? Math.round(stage.width) : 0,
          vw,
        }
      }, AGENT_PANEL)
      check(`${BOARD.tier} 1060 停靠：面板最窄 300，内容区不小于 684`, composer.panel >= 299 && composer.panel <= 301 && composer.stage >= 683, JSON.stringify(composer))
      check(`${BOARD.tight} 1060（面板 300）：Skill 只留图标、读屏仍念 Skill，模型钮 ≥ 64`, composer.skillTextShown === false && composer.skillLabel === uiText(locale, 'agentPanelV4.skill') && composer.model >= 64 && composer.skillRight <= composer.panelRight, JSON.stringify(composer))
      check(`${BOARD.tight} 1060（面板 300）：发送钮在输入框里、这一排不溢出`, composer.sendInside === true && composer.rowOverflow === 0, JSON.stringify(composer))
      await shot(win, 'creation-1060-dock-tight')
      // 只剩图标时悬停出字：设计系统提示（同「导出 MP4」只留图标），不是原生 title。
      const skillButton = win.locator(`${AGENT_PANEL} [data-v4-control="skill"]`).first()
      await skillButton.hover()
      const skillHint = win.locator('[data-v4-skill-hint]').first()
      const hintShown = await skillHint.waitFor({ state: 'visible', timeout: DEFAULT_TIMEOUT_MS }).then(() => true, () => false)
      const hintText = hintShown ? (await skillHint.textContent())?.trim() : null
      check(`${BOARD.tight} 1060（面板 300）：悬停 Skill 出设计系统提示「Skill」、钮上没有原生 title`, hintShown && Boolean(hintText?.startsWith(uiText(locale, 'agentPanelV4.skill'))) && (await skillButton.getAttribute('title')) === null, `提示「${hintText}」`)
      await win.mouse.move(0, HEIGHT / 2)
    }
    await resize(THRESHOLD - 1)
    await expect(narrowCollapsed.first(), '1059 应收起').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await checkAbsent(`${BOARD.tier} 1059 收起（只有「< 1060」这一个判断）`, dockLayer, dockProof)
    await resize(WIDE)
    await expect(dockLayer.first()).toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    {
      // 停回的过渡要先放完再量（收拢 / 停回 260ms）。
      await win.waitForTimeout(400)
      await panelInnerCaughtUp(`${BOARD.tight} 1100`)
      const wide =await win.evaluate((panelSelector) => {
        const panel = document.querySelector(panelSelector)
        const skillText = panel?.querySelector('[data-v4-control="skill"] span')
        const row = panel?.querySelector('[data-v4-control="model"]')?.parentElement
        const box = panel?.querySelector('[data-v4-block="composer"]')?.getBoundingClientRect()
        const send = panel?.querySelector('[data-v4-control="send"]')?.getBoundingClientRect()
        return {
          skillTextShown: skillText ? getComputedStyle(skillText).display !== 'none' : null,
          row: row?.clientWidth ?? 0,
          rowOverflow: row ? row.scrollWidth - row.clientWidth : null,
          sendInside: box && send ? send.left >= box.left && send.right <= box.right - 1 : null,
        }
      }, AGENT_PANEL)
      // 工具行加了用量圈以后，「Skill」两个字在 403 宽以下就收（图上定的是「先收这两个字」），340 宽只剩图标。
      check(`board:UsageRing/ring.toolbar 1100（面板 340）：Skill 先收成图标`, wide.skillTextShown === false, JSON.stringify(wide))
      check(`${BOARD.tight} 1100（面板 340）：发送钮在输入框里、这一排不溢出`, wide.sendInside === true && wide.rowOverflow === 0, JSON.stringify(wide))
      // 1100 停靠态下切到小窗，验证「停靠」钮可点不灰，再切回停靠。
      await clickOrFail(win.locator(`${AGENT_PANEL} [data-agent-form-to="float"]`).first(), '1100 停靠切小窗核验停靠钮')
      const dockButton = await rectOf(win, `${AGENT_PANEL} [data-agent-form-to="dock"]`)
      const blockedAttr = await win.locator(`${AGENT_PANEL} [data-agent-form-to="dock"]`).first().getAttribute('data-agent-form-blocked', { timeout: DEFAULT_TIMEOUT_MS })
      check(`${BOARD.dockDisabled} 1100：「停靠」不灰`, dockButton !== null && blockedAttr === null, `${JSON.stringify(dockButton)} blocked=${blockedAttr}`)
      await clickOrFail(win.locator(`${AGENT_PANEL} [data-agent-form-to="dock"]`).first(), '1100 切回停靠')
    }

    // ── 700：点顶栏 Nomi 入口开浮窗 → 「停靠」变灰并说为什么 → 收起 → 顶栏显示待确认点，胶囊显示数量 ──
    // （「窗口窄，Nomi 先收在这里」那句悬停提示随小球一起删：WindowNarrow 板 agent.ball-hover-tip 改 dropped。）
    await drag(WIDE, NARROW)
    await expect(narrowCollapsed.first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    {
      let entryProblems = await outOfWindow(win, NOMI_ENTRY)
      for (let wait = 0; entryProblems.length > 0 && wait < 4; wait += 1) {
        await win.waitForTimeout(250)
        entryProblems = await outOfWindow(win, NOMI_ENTRY)
      }
      check(`${BOARD.neverYield} 700：顶栏 Nomi 入口整个在窗内`, entryProblems.length === 0, entryProblems.join('; '))
    }
    await clickOrFail(narrowCollapsed.first(), '700 点顶栏 Nomi 入口')
    const float = win.locator('[data-agent-float]').first()
    await expect(float, '700 点顶栏 Nomi 入口应出浮窗').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    {
      const box = await rectOf(win, '[data-agent-float]')
      const area = await rectOf(win, '[data-shell-agent-layer]')
      check(`${BOARD.float} 浮窗 384×500、钉内容区右下 16、整个在窗内`, Math.round(box.width) === 384 && Math.round(box.height) === 500 && Math.abs(box.right - (area.right - 16)) <= 1 && Math.abs(box.bottom - (area.bottom - 16)) <= 1 && box.top >= 0 && box.right <= NARROW, `浮窗 ${JSON.stringify(box)} 内容区 ${JSON.stringify(area)}`)
      check(`${BOARD.float} 浮窗里的按钮都在窗内`, (await outOfWindow(win, '[data-agent-float]')).length === 0, (await outOfWindow(win, '[data-agent-float]')).join('; '))
      const formBefore = (await snapshot()).form
      const dockButton = win.locator(`${AGENT_PANEL} [data-agent-form-to="dock"]`).first()
      check(`${BOARD.dockDisabled} 「停靠」标着放不下、aria-disabled`, (await dockButton.getAttribute('data-agent-form-blocked')) === 'narrow' && (await dockButton.getAttribute('aria-disabled')) === 'true')
      await dockButton.hover()
      const hint = win.locator('[data-agent-form-blocked-hint]').first()
      await expect(hint, '悬停「停靠」应出提示').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      const hintText = (await hint.textContent())?.trim()
      // Radix 提示会在里面再放一份只给读屏的副本，所以按「以这句开头」判。
      check(`${BOARD.dockDisabled} 悬停提示说为什么、什么时候回来`, Boolean(hintText?.startsWith(uiTextWith(locale, 'appShell.agent.dockNarrow', { width: THRESHOLD }))), `「${hintText}」`)
      check(`${BOARD.dockDisabled} 提示整个在窗内`, (await outOfWindow(win, '[data-agent-form-blocked-hint]')).length === 0, (await outOfWindow(win, '[data-agent-form-blocked-hint]')).join('; '))
      await shot(win, 'creation-700-float-dock-hint')
      // aria-disabled 的钮 Playwright 默认不点；人照样能点下去，所以强制点一下，看它确实不动。
      await dockButton.click({ force: true })
      await win.waitForTimeout(300)
      await checkAbsent(`${BOARD.dockDisabled} 点灰的「停靠」不动：没有停靠栏`, dockLayer, dockProof)
      check(`${BOARD.dockDisabled} 点灰的「停靠」不动：还是浮窗、存档不变`, (await float.isVisible()) && (await snapshot()).form === formBefore)
    }
    await clickOrFail(win.locator(`${AGENT_PANEL} ${COLLAPSE_BUTTON}`).first(), '浮窗收起（入口回到顶栏）')
    await expect(narrowCollapsed.first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    {
      // NomiEntryTopbar 板 D7：顶栏开关显示待确认点，右下纸人旁边说等你确认几条。
      const setBadge = (status, pending, unread = 0) => win.evaluate(([s, n, u]) => window.__nomiResidentActivityStore?.getState().setResidentDockBadge(s, s === 'needs-confirm' ? 'idle' : s, n, u), [status, pending, unread])
      await setBadge('needs-confirm', 2)
      const dot = win.locator(`${NOMI_ENTRY_COLLAPSED}[data-shape="toggle"][data-pending="2"] [data-nomi-entry-dot="needs-confirm"]`)
      await expect(dot, '700 顶栏开关应显示待确认点').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      const status = win.locator('[data-shell-agent-collapsed-capsule][data-status="needs-confirm"] [data-shell-agent-says]')
      await expect(status, '700 右下纸人旁边应说等你确认几条').toBeVisible()
      await expect(status).toHaveText(uiTextWith(locale, 'agentPanelV4.dockNeedsConfirm', { count: 2 }))
      const problems = await outOfWindow(win, NOMI_ENTRY)
      check(`${BOARD.neverYield} 700：带待确认点的顶栏 Nomi 入口整个在窗内`, problems.length === 0, problems.join('; '))
      await shot(win, 'creation-700-pending')
      await setBadge(null, 0)
    }

    // ── 左栏抽屉：存宽 720，700 宽里显示让到 468、盖不住顶栏 Nomi 入口；1100 回到 720；存的一直是 720 ──
    await openRailDrawer(win, 'docs')
    {
      const drawer = await railDrawerPanel(win, 'docs').boundingBox()
      const entry = await win.locator(NOMI_ENTRY).first().boundingBox()
      const stored = await win.evaluate(() => JSON.parse(window.localStorage.getItem('nomi:shell-layout:v1') ?? '{}').state?.drawerWidth?.docs)
      check(`${BOARD.drawer} 700：抽屉显示宽 = 窗口 − 232`, Boolean(drawer) && Math.abs(drawer.width - (NARROW - DRAWER_RESERVE)) <= 2, `抽屉 ${drawer?.width}`)
      const apart = Boolean(drawer && entry) && (drawer.x + drawer.width <= entry.x || drawer.y >= entry.y + entry.height)
      check(`${BOARD.drawer} 700：抽屉不盖顶栏 Nomi 入口`, apart, `抽屉 ${JSON.stringify(drawer)} 入口 ${JSON.stringify(entry)}`)
      check(`${BOARD.drawer} 700：存的抽屉宽仍是 720`, stored === DRAWER_STORED, String(stored))
      await shot(win, 'creation-700-drawer')
    }
    await closeRailDrawer(win, 'docs')
    await drag(NARROW, WIDE)
    await expect(dockLayer.first()).toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    await openRailDrawer(win, 'docs')
    {
      const drawer = await railDrawerPanel(win, 'docs').boundingBox()
      check(`${BOARD.drawer} 1100：抽屉回到存的 720`, Boolean(drawer) && Math.abs(drawer.width - DRAWER_STORED) <= 2, `抽屉 ${drawer?.width}`)
    }
    await closeRailDrawer(win, 'docs')

    // ── 四个宽度 × 三页：顶栏不撞、L1 都在窗内 ──
    const toolbarAria = uiText(locale, 'creationAi.editor.toolbarAria')
    const playerAria = uiText(locale, 'timelinePreview.player')
    const globalActions = uiText(locale, 'appBar.globalActions')
    const L1_COMMON = ['[data-shell-stage-center]', '[data-shell-project-menu]', '[data-task-center-trigger]', '[data-shell-settings]', '[data-shell-rail]']
    const L1_PAGE = {
      creation: [],
      generation: [CANVAS_STAGE_SELECTOR, CANVAS_ADD_SURFACE, CANVAS_ZOOM_BAR, '[data-timeline-strip]'],
      preview: [],
    }
    // 页面主体（同一张板 creation.editor-grid、creation.toolbar-overflow、preview.grid-rows，页面线已合入主线）：和外壳一起判红。
    const L1_PAGES_LINE = {
      creation: ['[data-creation-editor]', `[aria-label="${toolbarAria}"]`],
      generation: [],
      preview: [`[aria-label="${playerAria}"]`, '[data-timeline-toolbar-row]', '[data-testid="editing-surface-timeline"]'],
    }
    const topbar = () => win.evaluate((actionsLabel) => {
      const box = (el) => (el ? el.getBoundingClientRect() : null)
      const segment = box(document.querySelector('[data-shell-stage-center]'))
      const switcher = box(document.querySelector('[data-shell-view-switcher-slot]'))
      const left = document.querySelector('[data-shell-left-cluster]')
      const toolbar = box(document.querySelector(`[data-shell-topbar] [role="toolbar"][aria-label="${actionsLabel}"]`))
      const name = document.querySelector('[data-shell-project-name]')
      const nameShown = name ? getComputedStyle(name).display !== 'none' : false
      const leftContent = left ? left.clientWidth - parseFloat(getComputedStyle(left).paddingLeft) : 0
      const segRight = Math.max(segment?.right ?? 0, switcher?.right ?? 0)
      const exportButton = document.querySelector('[data-shell-export]')
      return {
        vw: window.innerWidth,
        yieldStep: Number(document.querySelector('[data-shell-topbar]')?.getAttribute('data-shell-yield-step') ?? 0),
        segmentCenter: segment ? (segment.left + segment.right) / 2 : null,
        gapLeft: segment && left ? Math.round(segment.left - left.getBoundingClientRect().right) : null,
        gapRight: toolbar ? Math.round(toolbar.left - segRight) : null,
        nameShown,
        nameWidth: name ? Math.round(name.getBoundingClientRect().width) : 0,
        leftContent: Math.round(leftContent),
        exportCompact: exportButton ? exportButton.getAttribute('data-shell-export-compact') === 'true' : null,
      }
    }, globalActions)

    for (const width of WIDTHS) {
      await resize(width)
      for (const page of PAGES) {
        await switchWorkspace(win, page)
        await win.waitForTimeout(600)
        // 剪辑页自己算放不放得下（片库 240 + 片子 480 + 右边 300，窗口要 1104），这几档都先收着；别的页看外壳那一道 1060。
        const narrowTier = page === 'preview' || width < THRESHOLD
        const shown = await win.evaluate(([panelSelector, collapsedSelector]) => ({
          panel: Boolean(document.querySelector(panelSelector)?.getClientRects().length),
          collapsed: Boolean(document.querySelector(collapsedSelector)?.getClientRects().length),
          dock: Boolean(document.querySelector('[data-shell-agent-layer][data-agent-form="dock"]')),
        }), [AGENT_PANEL, NOMI_ENTRY_COLLAPSED])
        if (page !== 'generation') check(`${BOARD.tier} ${page} ${width}：${narrowTier ? '收起' : '停靠'}`, narrowTier ? shown.collapsed && !shown.dock : shown.dock, JSON.stringify(shown))
        const problems = []
        for (const selector of [...L1_COMMON, ...L1_PAGE[page], NOMI_ENTRY, ...(shown.panel ? [AGENT_PANEL] : [])]) problems.push(...(await outOfWindow(win, selector)))
        for (const selector of L1_PAGES_LINE[page]) problems.push(...(await outOfWindow(win, selector)))
        check(`${BOARD.neverYield} ${page} ${width}：L1 都在窗内`, problems.length === 0, problems.slice(0, 4).join('; '))
        const bar = await topbar()
        // 挤的时候分段往左让（NomiEntryTopbar 板 topbar.yield-order 第 ② 步起），「整窗居中」只在没让到那一步时成立；让了就判两边各留 ≥ 12。
        const centred = bar.yieldStep < 2 ? Math.abs(bar.segmentCenter - bar.vw / 2) <= 1 : bar.gapLeft >= 11.5 && bar.gapRight >= 11.5
        check(`${BOARD.segment} ${page} ${width}：分段${bar.yieldStep < 2 ? '整窗居中' : '让位后两边各 ≥ 12'}、左右都不撞`, centred && bar.gapLeft >= 0 && bar.gapRight >= 0, JSON.stringify(bar))
        check(`${BOARD.nameHide} ${page} ${width}：项目名要么露 ≥ 两个字宽、要么只留箭头（左簇内容 ≤ 89 才藏）`, bar.nameShown ? bar.nameWidth >= 24 && bar.leftContent > 89 : bar.leftContent <= 89, JSON.stringify(bar))
        if (page === 'preview') {
          check(`${BOARD.exportIcon} preview ${width}：${bar.exportCompact ? '只留图标、离分段 ≥ 0' : '带字、离分段 ≥ 12'}`, bar.exportCompact ? bar.gapRight >= 0 : bar.gapRight >= 12, JSON.stringify(bar))
          if (width === NARROW) check(`${BOARD.exportIcon} preview 700：「导出 MP4」只留图标`, bar.exportCompact === true, JSON.stringify(bar))
          if (width === WIDE) check(`${BOARD.exportIcon} preview 1100：「导出 MP4」带字`, bar.exportCompact === false, JSON.stringify(bar))
        }
        await shot(win, `${page}-${width}`)
      }
    }

    // ── 用户流程：756 / 960 半屏里来回干活 ──
    let written = ''
    for (const width of [756, 960]) {
      await resize(width)
      // 生成页：点顶栏 Nomi 入口出浮窗，打一句话（不发），收回。
      await switchWorkspace(win, 'generation')
      await ensureAgentPanelOpen(win, `${width} 生成页叫 Nomi`)
      check(`${BOARD.float} ${width} 生成页：浮窗在窗内`, (await outOfWindow(win, AGENT_PANEL)).length === 0, (await outOfWindow(win, AGENT_PANEL)).join('; '))
      const input = win.locator(`${AGENT_PANEL} textarea, ${AGENT_PANEL} [contenteditable="true"]`).first()
      await input.click()
      await input.pressSequentially(locale === 'en' ? 'still fits' : '窄窗里也能聊')
      await shot(win, `flow-${width}-generation-float`)
      await clickOrFail(win.locator(`${AGENT_PANEL} ${COLLAPSE_BUTTON}`).first(), `${width} 生成页收回`)
      // 剪辑页：右边那张卡先收着，⌘J 叫出来（是并排的卡，不是压在片子上的浮窗）并聚焦输入框。
      await switchWorkspace(win, 'preview')
      await expect(narrowCollapsed.first(), `${width} 预览页应是收起`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      await win.keyboard.press('Meta+J')
      const rightCard = win.locator('#editing-surface-assistant')
      await expect(rightCard, `${width} ⌘J 应叫出右边那张卡`).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
      const beside = await win.evaluate(() => [document.querySelector('.workbench-preview .workbench-preview-player'), document.querySelector('#editing-surface-assistant')].map((el) => el?.getBoundingClientRect().toJSON()))
      check(`${BOARD.neverYield} ${width} 剪辑页 ⌘J：卡在片子右边、整个在窗内`, beside[0].right <= beside[1].left && beside[1].right <= width, JSON.stringify(beside.map((box) => [Math.round(box.left), Math.round(box.right)])))
      // 按 composer 锚点 + 富文本编辑器判焦点（同 expectComposerFocused），不按标签名。
      const focusedIn = () => win.evaluate(({ panel, input }) => {
        const active = document.activeElement
        const inPanel = active instanceof HTMLElement && active.isContentEditable && active.matches(input) && Boolean(active.closest(panel))
        return { inPanel, at: active ? `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ''}${active.getAttribute('data-v4-control') ? `[${active.getAttribute('data-v4-control')}]` : ''}` : 'none' }
      }, { panel: AGENT_PANEL, input: `${COMPOSER} ${COMPOSER_INPUT}` })
      let focus = await focusedIn()
      for (let wait = 0; !focus.inPanel && wait < 8; wait += 1) {
        await win.waitForTimeout(250)
        focus = await focusedIn()
      }
      check(`${BOARD.float} ${width} 剪辑页 ⌘J：焦点在输入框`, focus.inPanel, `焦点在 ${focus.at}`)
      await shot(win, `flow-${width}-preview-card`)
      await clickOrFail(win.locator(NOMI_ENTRY).first(), `${width} 剪辑页收回`)
      await expect(rightCard, `${width} 再点一下收回`).toBeHidden({ timeout: DEFAULT_TIMEOUT_MS })
      // 创作页：在正文里打字，内容区里没有东西挡字（叫回入口在顶栏）。
      await switchWorkspace(win, 'creation')
      const editor = win.locator('[data-creation-editor] [contenteditable="true"]').first()
      await expect(editor, '切回创作页时上次的输入还在').toHaveText(written)
      await clickOrFail(editor.locator('p').first(), '点进正文首行')
      await expect(editor).toBeFocused()
      if (written) await win.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
      const addition = locale === 'en' ? ' Half screen draft.' : '半屏里接着写。'
      await win.keyboard.type(addition)
      written += addition
      await expect(editor, '两次输入都落在正文').toHaveText(written)
      const editorBox = await win.locator('[data-creation-editor]').first().boundingBox()
      const editorInside = Boolean(editorBox) && editorBox.x >= 0 && editorBox.x + editorBox.width <= width + 0.5
      check(`${BOARD.neverYield} ${width} 创作页：正文在窗内`, editorInside, JSON.stringify(editorBox))
      await shot(win, `flow-${width}-creation-typing`)
    }

    // 回到宽屏：创作页停回，存的 Nomi 宽仍是 390。
    await resize(WIDE)
    await switchWorkspace(win, 'creation')
    await expect(dockLayer.first(), '回到 1100 应停回').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
    const end = await snapshot()
    check(`${BOARD.noWriteback} 走完回到 1100：存的 Nomi 宽仍是 390、停靠没被改掉`, JSON.parse(end.layout).assistantWidth === 390 && JSON.parse(end.form ?? '{}').state?.bySurface?.creation?.collapsed !== true, `${end.layout.slice(0, 120)}`)

    // ── 存着「收起」的页：窄窗里点开、收起都不改存档（独立验收 2026-11-14 查出：收起后拉宽 / 重开变成停靠） ──
    // 人先在宽窗里亲手把创作页收起（这一下是形态切换，写存档）；再缩到 700 点顶栏入口、问一句、收起；拉到 1280；窄着关掉重开。
    // 存档里每页是「摆法 + 收没收起」：收着读成收起，开着读成摆法（和改存法前的三值同一个口径）。
    const storedCreationForm = () => win.evaluate(() => {
      const creation = JSON.parse(window.localStorage.getItem('nomi:shell-agent-form:v1') ?? '{}').state?.bySurface?.creation
      return creation ? (creation.collapsed ? 'collapsed' : creation.placement) : null
    })
    const collapsedEntry = win.locator(NOMI_ENTRY_COLLAPSED)
    await clickOrFail(win.locator(`${AGENT_PANEL} ${COLLAPSE_BUTTON}`).first(), '1100 创作页亲手收起')
    await expect(collapsedEntry.first(), '1100 收起后顶栏入口应是收着').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    check(`${BOARD.noWriteback} 存收起起点：宽窗里亲手收起 = 存档写成收起`, (await storedCreationForm()) === 'collapsed', String(await storedCreationForm()))
    await drag(WIDE, NARROW)
    await expect(collapsedEntry.first(), '700 存着收起的页应是收起').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await clickOrFail(collapsedEntry.first(), '700 点顶栏 Nomi 入口（存着收起）')
    await expect(win.locator('[data-agent-float]').first(), '700 存着收起、点入口应出浮窗').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    check(`${BOARD.noWriteback} 存收起 · 700 点开：存档还是收起`, (await storedCreationForm()) === 'collapsed', String(await storedCreationForm()))
    await shot(win, 'stored-collapsed-700-open')
    await clickOrFail(win.locator(`${AGENT_PANEL} ${COLLAPSE_BUTTON}`).first(), '700 浮窗收起（存着收起）')
    await expect(collapsedEntry.first(), '700 收起后顶栏入口应是收着').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    check(`${BOARD.noWriteback} 存收起 · 700 收起：存档还是收起`, (await storedCreationForm()) === 'collapsed', String(await storedCreationForm()))
    await shot(win, 'stored-collapsed-700-collapsed')
    const ROOMY = 1280
    await drag(NARROW, ROOMY)
    await win.waitForTimeout(600)
    {
      const entry = collapsedEntry.first()
      await expect(entry).toBeVisible()
      await checkAbsent(`${BOARD.noWriteback} 存收起 · 拉到 1280：收起且没有停靠栏`,
        win.locator('[data-shell-agent-layer][data-agent-form="dock"]'),
        await proveProbe(entry, '1280 宽时顶栏仍显示收起入口'))
      check(`${BOARD.noWriteback} 存收起 · 拉到 1280：存档还是收起`, (await storedCreationForm()) === 'collapsed', String(await storedCreationForm()))
    }
    await shot(win, 'stored-collapsed-1280')
    // 窄着关掉重开：同一份本机资料（userData），只剩落盘那份。
    await resize(NARROW)
    await clickOrFail(collapsedEntry.first(), '700 再点开一次（关窗时浮窗开着）')
    await expect(win.locator('[data-agent-float]').first()).toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    await app.close()
    app = undefined
    const relaunched = await launchNomiApp({
      name: `window-narrow-shell-${tag}-relaunch`, tempRoot, projectsDir, settleMs: 0, timeout: 300_000,
      ...(executablePath ? { executablePath } : {}),
      viewportSize: { width: NARROW, height: HEIGHT },
    })
    app = relaunched.app
    win = relaunched.win
    const projectCard = win.locator('[data-project-card]', { hasText: projectName.slice(0, 12) }).first()
    // 重开落在项目库（不自动开上次的项目）就点回那个项目；已经在项目里就跳过。
    const onLibrary = await Promise.race([
      projectCard.waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) }).then(() => true),
      win.locator('.nomi-stepper').first().waitFor({ state: 'visible', timeout: stationTimeout({ operations: 2 }) }).then(() => false),
    ]).catch(() => false)
    if (onLibrary) {
      await clickOrFail(projectCard, 'reopen project', { timeout: stationTimeout() })
      for (let i = 0; i < 40 && !app.windows().some((page) => /projectId=/.test(page.url())); i += 1) await win.waitForTimeout(250)
      win = app.windows().find((page) => /projectId=/.test(page.url())) ?? win
    }
    await resize(NARROW)
    await win.locator('.nomi-stepper').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await switchWorkspace(win, 'creation')
    await expect(win.locator(NOMI_ENTRY_COLLAPSED).first(), '窄着重开：存着收起的创作页应是收起').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
    check(`${BOARD.noWriteback} 存收起 · 窄着关掉重开：存档还是收起`, (await storedCreationForm()) === 'collapsed', String(await storedCreationForm()))
    await resize(ROOMY)
    await win.waitForTimeout(600)
    {
      const entry = win.locator(NOMI_ENTRY_COLLAPSED).first()
      await expect(entry).toBeVisible()
      await checkAbsent(`${BOARD.noWriteback} 存收起 · 重开后拉到 1280：收起且没有停靠栏`,
        win.locator('[data-shell-agent-layer][data-agent-form="dock"]'),
        await proveProbe(entry, '1280 宽时顶栏仍显示收起入口'))
    }
  } catch (error) {
    failures.push(`${tag}: ${error.message.split('\n')[0]}`)
    console.log(`  ❌ ${tag} 中断：${error.message}`)
    const page = app?.windows().at(-1)
    if (page) await page.screenshot({ path: path.join(shotsDir, `${tag}-FAIL.png`) }).catch(() => undefined)
  } finally {
    await app?.close().catch(() => undefined)
  }
}

for (const round of rounds) await runRound(round)

if (failures.length) {
  console.log(`\n❌ window-narrow-shell：${failures.length} 条没过`)
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exit(1)
}
console.log('\n✅ window-narrow-shell 全过')
