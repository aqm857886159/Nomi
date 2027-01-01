// 走查：Nomi 入口收进顶栏最右（NomiEntryTopbar 板；设计卡 docs/plan/2026-11-22-nomi-entry-topbar.md；对照表 NomiEntryTopbar.mapping.md）。
//
// 真实用户任务：创作者把面板收起来接着干活——生成页画布、分镜表的「生成剩余」、预览页导出都要点得到；Nomi 在做、等你确认、
// 有一步没成时，从顶栏最右那张脸上看得出来；窗口拖窄到 700，顶栏按 ① 导出收图标 → ② 分段左挪 / 项目名变短再藏 →
// ③ 藏进度数字 → ④「新版本」收小点 的顺序让，分段离两簇都留 12px。
// 改前：内容区右下有一颗能拖的小球，收起后压住「生成剩余」等右下角的控件；顶栏没有 Nomi。
//
// 每一步量真实像素：
//   ① 不压内容：700 / 900 / 1100 / 1440 × 项目库 / 创作（分镜表）/ 生成 / 预览，
//      内容区每个可点控件露出的那块取中心 + 四个 1/4 点 elementFromPoint 都落回它自己（被压住的个数 = 0）；
//      项目库顶栏没有入口（先在工作台证同一个探针量得到，再回项目库量不到）；
//   ② 入口：五种脸、角标（1 / 9 / 12 / 120 → 9+）、胶囊（≥900 放得下且面板没开）、点（未读蓝 / 没成红，有角标时不出）、
//      悬停提示（打开 Nomi（⌘J）/ 收起面板（⌘\）· 状态 · 新消息），静止 / 悬停 / 按下 / 焦点和旁边「设置」钮一致；
//   ③ 让位：同样几件事全开（新版本 + 3 个任务 + 待确认 + 进度数字），700 / 900 每格走到第几步和对照表一致；1100 / 1440 不让；
//      来回拖窗每个阈值只翻一次。
// 零额度：Agent 状态、任务、更新事件都是走查摆出来的（E2E 桥 + 主进程往窗口发 nomi:update:event），不发消息、不碰生成。
// 四轮：中文浅 / 中文深 / 英文浅 / 英文深（NOMI_WALK_ROUNDS=zh-light,en-dark 只跑其中几轮）。
// Run: pnpm run build && node tests/ux/nomi-entry-topbar.walk.mjs
//      截图目录：NOMI_ENTRY_SHOTS=<绝对路径>（默认 tests/ux/shots/nomi-entry-topbar）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchNomiApp, resizeWalkContent } from './_launchApp.mjs'
import { buildWorld } from './_world.mjs'
import { DEFAULT_TIMEOUT_MS, clickOrFail, expectAbsent, proveProbe, screenshotSettled, waitForVisualQuiescence } from './_assert.mjs'
import { AGENT_PANEL, COLLAPSED_SHELL, backToLibrary, switchWorkspace } from './_shell.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { resolveBrandFigureSize } from '../../src/design/brandPlaces.mts'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = process.env.NOMI_ENTRY_SHOTS ? path.resolve(process.env.NOMI_ENTRY_SHOTS) : path.join(repoRoot, 'tests/ux/shots/nomi-entry-topbar')
fs.mkdirSync(shotsDir, { recursive: true })
const executablePath = process.env.NOMI_WALK_APP ? path.resolve(process.env.NOMI_WALK_APP) : undefined
const rounds = [
  { locale: 'zh-CN', scheme: 'light', tag: 'zh-light', projectName: '入口走查 · 一个名字很长很长的短片项目' },
  { locale: 'zh-CN', scheme: 'dark', tag: 'zh-dark', projectName: '入口走查 · 一个名字很长很长的短片项目' },
  { locale: 'en', scheme: 'light', tag: 'en-light', projectName: 'Entry walk · a short film with a very long name' },
  { locale: 'en', scheme: 'dark', tag: 'en-dark', projectName: 'Entry walk · a short film with a very long name' },
].filter((round) => !process.env.NOMI_WALK_ROUNDS || process.env.NOMI_WALK_ROUNDS.split(',').includes(round.tag))

const HEIGHT = 800
const nativeWindow = process.platform === 'win32'
const WIDTHS = [700, 900, 1100, 1440]
const PAGES = ['creation', 'generation', 'preview']
const GAP = 12
const ENTRY = '[data-shell-nomi-entry]'
const SURFACES = ['creation', 'storyboard', 'generation', 'preview']

// 拍板清单元素断言。
const BOARD = {
  entry: 'board:NomiEntryTopbar/nomi-entry',
  face: 'board:NomiEntryTopbar/nomi-entry.face',
  badge: 'board:NomiEntryTopbar/nomi-entry.pending-badge',
  capsule: 'board:NomiEntryTopbar/nomi-entry.pending-capsule',
  dot: 'board:NomiEntryTopbar/nomi-entry.dot',
  tooltip: 'board:NomiEntryTopbar/nomi-entry.tooltip',
  bar: 'board:NomiEntryTopbar/topbar.bar',
  left: 'board:NomiEntryTopbar/topbar.left-cluster',
  segment: 'board:NomiEntryTopbar/topbar.segment',
  meta: 'board:NomiEntryTopbar/topbar.segment-meta',
  switcher: 'board:NomiEntryTopbar/topbar.view-switcher',
  export: 'board:NomiEntryTopbar/topbar.export',
  update: 'board:NomiEntryTopbar/topbar.update-pill',
  right: 'board:NomiEntryTopbar/topbar.right-cluster',
  yield: 'board:NomiEntryTopbar/topbar.yield-order',
  library: 'board:NomiEntryTopbar/library.topbar-no-entry',
  formSwitch: 'board:NomiEntryTopbar/panel.form-switch',
  uncovered: 'board:NomiEntryTopbar/shell.content-uncovered',
}

// 「最挤」那几行应走到第几步（对照表 E1–E10，Windows 英文 700 的 E6 只记录实测）。
// 中文 700 写全 12:13.33 后，Mac（E1/E2）和 Windows（E5）要到 ③。Linux 没有这两处窗口钮让位，按实测空间核最早能放下的一步。
const CROWDED_STEPS = {
  'zh-CN': { 700: 3, 900: 2, '900-installFailed': 2 },
  // 顶栏右簇框组随 HelpMenu 板新增常驻 32px「？」钮（+34px），英文 900 最挤装失败自然按 topbar.update-pill 规则走到第 4 步收成红点。
  en: { 700: 3, 900: 2, '900-installFailed': 4 },
}

const failures = []
const unverified = []
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`)
  return ok
}
const note = (text) => console.log(`  · ${text}`)

const clip = (id, type, startFrame, endFrame) => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame + 60, offsetStartFrame: 0, offsetEndFrame: 0,
})
const TIMELINE = {
  version: 1, fps: 30, scale: 1, playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: 'image', clips: [clip('clip-image', 'image', 0, 90)] },
    { id: 'videoTrack', type: 'video', label: 'video', clips: [clip('clip-video', 'video', 0, 22_000)] },
  ],
  textClips: [],
  transitions: [],
}
const NODE_IDS = ['entry-node-1', 'entry-node-2', 'entry-node-3']

/** 老用户真实存过的分镜方案（v0.24.1 夹具）：创作页打开分镜表，底栏右端是「生成剩余」——小球收起后正压在它上面。 */
function storyboardPayload() {
  const fixture = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/fixtures/old-user-data/projects/v0.24.1-storyboard/project/.nomi/project.json'), 'utf8'))
  const { workbenchDocuments, activeDocumentId, storyboardDesignsByDocumentId } = fixture.payload
  return { workbenchDocuments, activeDocumentId, storyboardDesignsByDocumentId }
}

/** 这一轮的项目：交给测试世界（buildWorld → 主人的 createProject）落盘，走查不手写项目目录。 */
function projectSpec(projectId, name) {
  const nodes = NODE_IDS.map((id, index) => ({
    id, kind: 'image', title: `shot ${index + 1}`, prompt: '', categoryId: 'shots', references: [], runs: [],
    status: 'idle', position: { x: 120 + index * 360, y: 160 }, size: { width: 320, height: 180 },
  }))
  return {
    id: projectId, name,
    payload: { ...storyboardPayload(), timeline: TIMELINE, generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } },
  }
}

/**
 * 内容区里被压住的可点控件：在它露出来的那块（被滚动区 / 窗口裁掉的部分不算）取中心 + 四个 1/4 点做 elementFromPoint，
 * 任一点落到别的东西上就算被压住。只取中心点量不出今天的病：1100 分镜表「生成剩余」被小球压住了右半截字，中心点刚好露在球下沿外面。
 */
function coveredControls(win) {
  return win.evaluate(() => {
    const main = document.querySelector('[data-shell-main]') ?? document.querySelector('main') ?? document.body
    const selector = 'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"], [role="tab"], [role="radio"]'
    const vw = window.innerWidth
    const vh = window.innerHeight
    const visibleBox = (el) => {
      let box = el.getBoundingClientRect()
      let left = Math.max(0, box.left), top = Math.max(0, box.top), right = Math.min(vw, box.right), bottom = Math.min(vh, box.bottom)
      for (let parent = el.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
        const style = getComputedStyle(parent)
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          box = parent.getBoundingClientRect()
          left = Math.max(left, box.left); top = Math.max(top, box.top); right = Math.min(right, box.right); bottom = Math.min(bottom, box.bottom)
        }
      }
      if (right - left < 2 || bottom - top < 2) return null
      const at = (fx, fy) => ({ x: left + (right - left) * fx, y: top + (bottom - top) * fy })
      return [at(0.5, 0.5), at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)]
    }
    const describe = (el) => {
      if (!el) return 'null'
      const attrs = [...el.attributes].filter((a) => a.name.startsWith('data-')).slice(0, 2).map((a) => `${a.name}${a.value ? `=${a.value.slice(0, 20)}` : ''}`)
      return `${el.tagName.toLowerCase()}${attrs.length ? `[${attrs.join('][')}]` : ''}`
    }
    const covered = []
    let total = 0
    for (const el of main.querySelectorAll(selector)) {
      if (el.closest('[hidden], [aria-hidden="true"], [data-shell-agent-layer]')) continue
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || style.pointerEvents === 'none' || Number(style.opacity) === 0) continue
      if (el.getClientRects().length === 0) continue
      const points = visibleBox(el)
      if (!points) continue
      total += 1
      const hit = points.map((point) => document.elementFromPoint(point.x, point.y)).find((h) => h && el !== h && !el.contains(h) && !h.contains(el))
      if (!hit) continue
      covered.push(`${(el.getAttribute('aria-label') || el.textContent || describe(el)).trim().slice(0, 24)} ← ${describe(hit)}`)
    }
    return { total, covered }
  })
}

/** 顶栏一次量全：分段（连同「画布 / 列表」）、两簇、入口、导出、新版本、进度数字。 */
function measureBar(win) {
  return win.evaluate(([entrySelector, agentPanelSelector]) => {
    const rect = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const shown = (el) => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0
    const header = document.querySelector('[data-shell-topbar]')
    const toolbar = header?.querySelector('[role="toolbar"]')
    const actionsGroup = header?.querySelector('[data-shell-actions-group]')
    const segment = header?.querySelector('[data-shell-stage-center]')
    const switcher = header?.querySelector('[data-shell-view-switcher-slot]')
    const menu = header?.querySelector('[data-shell-project-menu]')
    const name = header?.querySelector('[data-shell-project-name]')
    const left = header?.querySelector('[data-shell-left-cluster]')
    const entry = header?.querySelector(entrySelector)
    const anyEntry = document.querySelector(entrySelector)
    const capsule = document.querySelector('[data-shell-agent-collapsed-capsule]')
    const capsuleFace = capsule?.querySelector('[data-nomi-agent-face]') ?? null
    const exportButton = header?.querySelector('[data-shell-export]')
    const update = header?.querySelector('[data-update-badge]')
    const updateLabel = update?.querySelector('[data-update-label]')
    const labelRect = rect(updateLabel)
    const updateRect = rect(update)
    const settings = header?.querySelector('[data-shell-settings]')
    const meta = [...(header?.querySelectorAll('[data-stepper-meta]') ?? [])]
    const steps = [...(header?.querySelectorAll('.nomi-stepper__step') ?? [])]
    const segRect = rect(segment)
    const switcherRect = shown(switcher?.firstElementChild ?? null) ? rect(switcher) : null
    const segRight = Math.max(segRect?.right ?? 0, switcherRect?.right ?? 0)
    const toolbarRect = rect(toolbar)
    const headerRect = rect(header)
    const overlay = navigator.windowControlsOverlay
    const titlebarRight = overlay?.visible ? overlay.getTitlebarAreaRect().right : null
    const children = toolbar ? [...toolbar.children].filter((child) => shown(child) || [...child.querySelectorAll('*')].some(shown)) : []
    const childKey = (child) => {
      if (child.matches(entrySelector) || child.querySelector(entrySelector)) return 'entry'
      if (child.matches('[data-shell-actions-group]')) return 'actions'
      if (child.querySelector('[data-shell-export]') || child.matches('[data-shell-export]')) return 'export'
      if (child.matches('[data-task-center-trigger]') || child.querySelector('[data-task-center-trigger]')) return 'tasks'
      if (child.matches('[data-shell-browser]') || child.querySelector('[data-shell-browser]')) return 'browser'
      if (child.matches('[data-update-badge]') || child.querySelector('[data-update-badge]')) return 'update'
      if (child.matches('[data-shell-settings]') || child.querySelector('[data-shell-settings]')) return 'settings'
      return 'layout'
    }
    const entryStyle = entry ? getComputedStyle(entry) : null
    const panelHeader = document.querySelector(`${agentPanelSelector} header`)
    const panelFace = panelHeader?.querySelector('[data-nomi-agent-face]') ?? null
    return {
      vw: window.innerWidth,
      header: headerRect,
      titlebarRight,
      step: header?.getAttribute('data-shell-yield-step'),
      segment: segRect,
      segRight,
      switcher: switcherRect,
      menuRight: rect(menu)?.right ?? null,
      leftWidth: left ? left.getBoundingClientRect().width : null,
      leftContent: left ? left.clientWidth - parseFloat(getComputedStyle(left).paddingLeft) - parseFloat(getComputedStyle(left).paddingRight) : null,
      nameShown: shown(name),
      platform: header?.getAttribute('data-shell-platform'),
      leftInset: left ? parseFloat(getComputedStyle(left).paddingLeft) : null,
      menuMinRight: menu ? rect(menu).right - (shown(name) ? rect(name).width + parseFloat(getComputedStyle(menu).columnGap) : 0) : null,
      metaText: meta.map((el) => el.textContent),
      visibleMetaWidth: meta.filter(shown).reduce((sum, el) => sum + rect(el).width + parseFloat(getComputedStyle(el.parentElement).columnGap), 0),
      toolbar: toolbarRect,
      actionsGroup: actionsGroup ? {
        rect: rect(actionsGroup),
        bg: getComputedStyle(actionsGroup).backgroundColor,
        hasTasks: Boolean(actionsGroup.querySelector('[data-task-center-trigger]')),
        hasBrowser: Boolean(actionsGroup.querySelector('[data-shell-browser]')),
        hasSettings: Boolean(actionsGroup.querySelector('[data-shell-settings]')),
      } : null,
      order: children.map(childKey),
      entryCount: document.querySelectorAll(entrySelector).length,
      entryInHeader: Boolean(entry),
      entry: entry ? {
        rect: rect(entry),
        status: entry.getAttribute('data-status'),
        pending: entry.getAttribute('data-pending'),
        shape: entry.getAttribute('data-shape'),
        pressed: entry.getAttribute('aria-pressed'),
        label: entry.getAttribute('aria-label'),
        badge: entry.querySelector('[data-nomi-entry-badge]')?.textContent ?? null,
        badgeRect: rect(entry.querySelector('[data-nomi-entry-badge]')),
        dot: entry.querySelector('[data-nomi-entry-dot]')?.getAttribute('data-nomi-entry-dot') ?? null,
        dotRect: rect(entry.querySelector('[data-nomi-entry-dot]')),
        dotColor: entry.querySelector('[data-nomi-entry-dot]') ? getComputedStyle(entry.querySelector('[data-nomi-entry-dot]')).backgroundColor : null,
        toggleIcon: Boolean(entry.querySelector('[data-nomi-entry-toggle]')),
        hasFace: Boolean(entry.querySelector('[data-nomi-agent-face]')),
        bg: entryStyle.backgroundColor,
      } : null,
      capsule: capsule ? {
        rect: rect(capsule),
        status: capsule.getAttribute('data-status'),
        pending: capsule.getAttribute('data-pending'),
        pose: capsuleFace?.getAttribute('data-nomi-agent-face') ?? null,
        faceRect: rect(capsuleFace),
        text: (capsule.textContent ?? '').trim(),
        label: capsule.getAttribute('aria-label') ?? '',
        hasTitle: capsule.hasAttribute('title'),
        clipped: capsule.scrollWidth > capsule.clientWidth + 1,
      } : null,
      panelHeaderRect: rect(panelHeader),
      panelFaceRect: rect(panelFace),
      panelFacePose: panelFace?.getAttribute('data-nomi-agent-face') ?? null,
      livePersonaCount: document.querySelectorAll('[data-persona-stage="live"]').length,
      entryOutsideHeader: Boolean(anyEntry) && !entry,
      settings: settings ? { rect: rect(settings), bg: getComputedStyle(settings).backgroundColor } : null,
      exportCompact: exportButton ? exportButton.getAttribute('data-shell-export-compact') === 'true' : null,
      exportRect: rect(exportButton),
      exportLabel: exportButton?.getAttribute('aria-label'),
      update: update ? {
        phase: update.getAttribute('data-update-badge'), title: update.getAttribute('title'), aria: update.getAttribute('aria-label'),
        label: updateLabel?.textContent, labelShown: shown(updateLabel), rect: updateRect,
        labelFits: shown(updateLabel) && updateLabel.scrollWidth <= updateLabel.clientWidth + 1
          && labelRect.left >= updateRect.left - 0.5 && labelRect.right <= updateRect.right + 0.5,
      } : null,
      metaShown: meta.filter(shown).length,
      metaTotal: meta.length,
      stepTitles: steps.map((step) => step.getAttribute('title')).filter(Boolean),
    }
  }, [ENTRY, AGENT_PANEL])
}

// 设计 D1 的 8px 从 Windows 原生按钮的可用区域右沿算，不能拿被测 CSS 的 padding 反推。
const entryRightGap = (bar) => {
  if (!bar.entry || !bar.header) return null
  if (nativeWindow && !(bar.platform === 'win' && bar.titlebarRight > 0 && bar.titlebarRight < bar.vw)) return null
  return (nativeWindow ? bar.titlebarRight : bar.header.right) - bar.entry.rect.right
}

const gaps = (bar) => ({
  left: bar.segment && bar.menuRight != null ? bar.segment.left - bar.menuRight : null,
  right: bar.segment && bar.toolbar ? bar.toolbar.left - bar.segRight : null,
  shift: bar.segment && bar.header ? (bar.header.left + bar.header.width / 2) - (bar.segment.left + bar.segment.width / 2) : null,
})

async function runRound({ locale, scheme, tag, projectName }) {
  console.log(`\n── ${tag} ──`)
  const world = buildWorld({ projects: [projectSpec(`walk-entry-topbar-${tag}`, projectName)] })
  const projectId = world.projects[0].id
  // 词典里没有这条（改前的代码）就给一个认得出的占位，让每条检查各自红，不在中途抛错。
  const t = (key, values) => {
    try { return values ? uiTextWith(locale, key, values) : uiText(locale, key) } catch { return `«${key}»` }
  }
  // 英文轨里出现中文字 / 全角标点 = 英文那条漏改（★9 反例「只改了中文文案」）。期望值是按键从词典取的，漏改时它也是中文，只比相等抓不到。
  const englishOnly = (text) => !/[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(text ?? '')
  const shot = async (win, name, header = false) => {
    const file = path.join(shotsDir, `${tag}-${name}.png`)
    if (header) await win.locator('[data-shell-topbar]').first().screenshot({ path: file }).catch(() => undefined)
    else await screenshotSettled(win, { path: file }).catch(() => undefined)
  }
  /** 只截一块：元素四周各放 pad 像素（清单外样子变化的改前 / 改后并排图用）。 */
  const shotAround = async (win, name, selector, pad = 24) => {
    const box = await win.locator(selector).first().boundingBox().catch(() => null)
    if (!box) return
    const x = Math.max(0, Math.floor(box.x - pad)), y = Math.max(0, Math.floor(box.y - pad))
    await win.screenshot({ path: path.join(shotsDir, `${tag}-${name}.png`), clip: { x, y, width: Math.ceil(box.width + pad * 2), height: Math.ceil(box.height + pad * 2) } }).catch(() => undefined)
  }
  let app
  try {
    const launched = await launchNomiApp({
      name: `nomi-entry-topbar-${tag}`, world, settleMs: 0, timeout: 300_000,
      ...(executablePath ? { executablePath } : {}),
      viewportSize: { width: 1440, height: HEIGHT }, nativeWindow,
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
    const measuredSizes = new Set()
    const resize = async (width, height = HEIGHT) => {
      const browserWindow = await app.browserWindow(win)
      const content = await resizeWalkContent(browserWindow, win, { width, height }, nativeWindow)
      await win.waitForTimeout(120)
      if (nativeWindow && WIDTHS.includes(width) && !measuredSizes.has(width)) {
        measuredSizes.add(width)
        const diagnostic = `Windows 请求 ${width}×${height}，实际内容 ${content.width}×${content.height}`
        note(diagnostic)
        if (width !== content.width || height !== content.height) unverified.push(`${diagnostic}，未覆盖同尺寸 CSS 视口`)
      }
      return content
    }
    const sendUpdate = (events) => app.evaluate(({ BrowserWindow }, list) => {
      for (const event of list) for (const windowRef of BrowserWindow.getAllWindows()) windowRef.webContents.send('nomi:update:event', event)
    }, events)
    const UPDATE_AVAILABLE = { type: 'available', version: '0.99.0', notes: [], sizeBytes: null, releaseUrl: 'https://github.com/aqm857886159/Nomi/releases/tag/v0.99.0' }

    // ── 项目库：不压内容（I1 项目库那一页）；「顶栏没有入口」（H1）放在这一轮最后，先在工作台证探针 ──
    await win.locator('[data-project-card]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    for (const width of [700, 1440]) {
      await resize(width)
      const cover = await coveredControls(win)
      check(`${BOARD.uncovered} 项目库 ${width}：没有被压住的控件（共 ${cover.total} 个）`, cover.covered.length === 0, `压住 ${cover.covered.length}${cover.covered.length ? `：${cover.covered.slice(0, 4).join('；')}` : ''}`)
      await shot(win, `library-${width}`, true)
    }

    await resize(1440)
    await clickOrFail(win.locator('[data-project-card]', { hasText: projectName.slice(0, 8) }).first(), 'open project', { timeout: stationTimeout() })
    for (let i = 0; i < 40 && !app.windows().some((page) => /projectId=/.test(page.url())); i += 1) await win.waitForTimeout(250)
    win = app.windows().find((page) => /projectId=/.test(page.url())) ?? win
    await resize(1440)
    await win.locator('.nomi-stepper').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
    await win.waitForFunction(() => Boolean(window.__nomiAgentForm && window.__nomiResidentActivityStore), null, { timeout: DEFAULT_TIMEOUT_MS }).catch(() => undefined)

    const collapseAll = () => win.evaluate((surfaces) => { for (const surface of surfaces) window.__nomiAgentForm?.collapseAgent(surface) }, SURFACES)
    const placeOn = (surface, placement) => win.evaluate(({ s, p }) => window.__nomiAgentForm?.chooseAgentPlacement(s, p), { s: surface, p: placement })
    /** 摆一种 Agent 状态（face = 脸的状态；有待确认时合并状态是 needs-confirm，同生产 resolveDockStatus）。 */
    const setAgent = async ({ face = 'idle', pending = 0, unread = 0 } = {}) => {
      await win.evaluate(({ face, pending, unread }) => {
        const store = window.__nomiResidentActivityStore
        if (!store) return
        store.setState({ dockStatus: pending > 0 ? 'needs-confirm' : face, dockFaceStatus: face, dockPendingCount: pending, dockUnreadCount: unread })
      }, { face, pending, unread })
      await win.waitForTimeout(80)
    }
    const setTasks = (count) => win.evaluate(({ ids, count, projectId }) => {
      const queue = window.__nomiQueueStore
      if (!queue) return false
      queue.setState({ entries: [], batches: {} })
      if (count > 0) {
        const batch = queue.getState().enqueueBatch([ids.slice(0, count)], projectId)
        queue.getState().markRunning(batch, ids[0])
      }
      return true
    }, { ids: NODE_IDS, count, projectId })
    const ensureStoryboard = async () => {
      if (await win.locator('.workbench-storyboard:visible').first().isVisible().catch(() => false)) return
      await openStoryboardEditor(win, { pick: 'first' }, '打开分镜表（「生成剩余」在底栏右端）').catch((error) => note(`分镜表没打开：${String(error?.message ?? error).split('\n')[0]}`))
    }
    const goPage = async (page) => {
      await switchWorkspace(win, page)
      if (page === 'creation') await ensureStoryboard()
      await win.waitForTimeout(150)
    }
    // stay：读完提示不挪开鼠标（要拍「悬停着」的样子时用；拍完调用方自己挪开）。
    const hoverTooltip = async ({ stay = false } = {}) => {
      const entry = win.locator(ENTRY).first()
      if (!(await entry.isVisible().catch(() => false))) return null
      await entry.evaluate((el) => el.blur()).catch(() => undefined)
      const content = win.locator('[data-radix-popper-content-wrapper] > *').last()
      let ok = false
      for (let attempt = 0; attempt < 2 && !ok; attempt += 1) {
        await win.mouse.move(5, HEIGHT - 5)
        await win.waitForTimeout(attempt === 0 ? 150 : 350)
        await entry.hover()
        ok = await content.waitFor({ state: 'visible', timeout: 1800 }).then(() => true, () => false)
      }
      if (!ok) return null
      const info = await content.evaluate((el) => ({ text: [...el.querySelectorAll(':scope > span.block')].map((s) => s.textContent).join(' · ') || el.textContent, height: el.getBoundingClientRect().height, lines: el.querySelectorAll(':scope > span.block').length, clipped: el.scrollWidth > el.clientWidth + 1 }))
      if (stay) return info
      await win.mouse.move(5, HEIGHT - 5)
      await win.waitForTimeout(150)
      return info
    }
    const leaveEntry = async () => {
      await win.mouse.move(5, HEIGHT - 5)
      await win.waitForTimeout(150)
    }
    // 每种姿态真点一次：点 → 面板打开、入口按下且右下胶囊卸载（D7）；再用 store 收回去。
    const clickEntryOpens = async (label) => {
      const entry = win.locator(ENTRY).first()
      if (!(await entry.isVisible().catch(() => false))) {
        check(`${BOARD.entry} ${label}：点入口`, false, '顶栏没有入口')
        return
      }
      try {
        const capsule = win.locator('[data-shell-agent-collapsed-capsule]')
        const capsuleProof = await proveProbe(capsule, '生成页点入口前显示收起胶囊')
        await entry.click({ timeout: 3000 })
        await win.waitForTimeout(300)
        const pressed = await entry.getAttribute('aria-pressed', { timeout: 2000 }).catch(() => null)
        const opened = await win.locator(AGENT_PANEL).first().isVisible().catch(() => false)
        await expectAbsent(capsule, {
          provenBy: capsuleProof,
          message: `${label}：面板打开后收起胶囊卸载`,
        })
        check(`${BOARD.entry} ${label}：点入口 → 面板打开、入口按下、收起胶囊卸载`, opened && pressed === 'true', `面板 ${opened} / 按下 ${pressed}`)
      } catch (error) {
        check(`${BOARD.entry} ${label}：点入口 → 面板打开、入口按下、收起胶囊卸载`, false, `点不动：${String(error?.message ?? error).split('\n')[0]}`)
      } finally {
        await entry.evaluate((el) => el.blur()).catch(() => undefined)
        await collapseAll().catch(() => undefined)
        await leaveEntry().catch(() => undefined)
        await win.waitForTimeout(200)
      }
    }

    // ── I1：收起后不压内容（4 宽 × 3 页） ──
    await collapseAll()
    for (const width of WIDTHS) {
      await resize(width)
      for (const page of PAGES) {
        await goPage(page)
        await collapseAll()
        await win.waitForTimeout(250)
        const cover = await coveredControls(win)
        check(`${BOARD.uncovered} ${width} ${page}：内容区可点控件被压住 = 0（共 ${cover.total} 个）`, cover.covered.length === 0, cover.covered.slice(0, 5).join('；'))
        if (width === 1100) await shot(win, `uncovered-${page}-1100`)
      }
    }

    // ── 入口在顶栏最右；44px 顶栏 + 36px 纸面框组 + 36×36 安静开关（D1、D2、D4、topbar.bar、right-cluster） ──
    await resize(1440)
    await goPage('generation')
    await collapseAll()
    await setAgent({})
    {
      const bar = await measureBar(win)
      check(`${BOARD.entry} 入口在顶栏里、只有一个`, bar.entryInHeader && bar.entryCount === 1 && !bar.entryOutsideHeader, `顶栏里 ${bar.entryInHeader} / 共 ${bar.entryCount}`)
      const rightGap = entryRightGap(bar)
      check(`${BOARD.bar} 顶栏高 44、右簇框组高 36（任务/浏览器/设置）、入口 36×36、右沿留 8px`, bar.header?.height === 44 && bar.actionsGroup?.rect.height === 36 && bar.actionsGroup?.hasTasks && bar.actionsGroup?.hasBrowser && bar.actionsGroup?.hasSettings && bar.entry?.rect.width === 36 && bar.entry?.rect.height === 36 && rightGap !== null && Math.abs(rightGap - 8) <= 0.5, `高 ${bar.header?.height} / 框组 ${bar.actionsGroup?.rect.height} / 入口 ${bar.entry?.rect.width}×${bar.entry?.rect.height} / 右留 ${rightGap}`)
      check(`${BOARD.right} 右簇顺序：…动作框组之后是开关（开关在最右）`, bar.order.at(-1) === 'entry' && bar.order.at(-2) === 'actions', bar.order.join(' > '))
      check(`${BOARD.entry} D1 静止底色 = 动作框组纸面底色`, Boolean(bar.entry) && bar.entry.bg === bar.actionsGroup?.bg, `${bar.entry?.bg} vs ${bar.actionsGroup?.bg}`)
      const hoverBg = async (selector) => {
        const target = win.locator(selector).first()
        if (!(await target.isVisible().catch(() => false))) return null
        await target.hover()
        await win.waitForTimeout(250)
        const bg = await target.evaluate((el) => getComputedStyle(el).backgroundColor)
        await win.mouse.move(5, HEIGHT - 5)
        await win.waitForTimeout(250)
        return bg
      }
      const settingsHover = await hoverBg('[data-shell-settings]')
      const entryHover = await hoverBg(ENTRY)
      check(`${BOARD.entry} D2 悬停底色有反馈`, entryHover !== null && entryHover !== bar.entry?.bg && Boolean(settingsHover), `${entryHover} vs rest ${bar.entry?.bg}`)
      unverified.push('D2 浅色下悬停底色和顶栏底色看不看得出（画布便签 651，全顶栏同样）')
      const focusRing = (selector) => win.locator(selector).first().evaluate((el) => {
        el.focus({ focusVisible: true })
        const style = getComputedStyle(el)
        const ring = { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor, visible: el.matches(':focus-visible') }
        el.blur()
        return ring
      }).catch(() => null)
      const settingsRing = await focusRing('[data-shell-settings]')
      const entryRing = await focusRing(ENTRY)
      check(`${BOARD.entry} D4 键盘焦点：2px 描边，颜色 = 「设置」钮`, Boolean(entryRing?.visible) && entryRing.width === '2px' && entryRing.style === settingsRing?.style && entryRing.color === settingsRing?.color, `${JSON.stringify(entryRing)} vs ${JSON.stringify(settingsRing)}`)
      await shot(win, 'bar-1440-idle', true)
    }

    // ── Option 2A D7：顶栏开关 36×36 安静态 + 右下六姿态纸人（A1–A6；大小和动作由 _agentPersonaWalk.mjs 量）+ 提示（D5、G1） ──
    const lead = t('appShell.agent.entryOpen', { shortcut: process.platform === 'darwin' ? '⌘J' : 'Ctrl+J' })
    const status = (key, values) => t(`agentPanelV4.${key}`, values)
    const faceCases = [
      { id: 'A1', name: 'idle', set: {}, pose: 'idle', dot: null, tip: [lead, status('dockIdle')] },
      { id: 'A2', name: 'unread', set: { unread: 3 }, pose: 'unread', dot: 'unread', tip: [lead, status('dockIdle'), t('appShell.agent.entryUnread', { count: 3 })] },
      { id: 'A3', name: 'running', set: { face: 'running' }, pose: 'running', dot: null, says: status('dockRunning'), tip: [lead, status('dockRunning')] },
      { id: 'A4', name: 'needs-confirm', set: { face: 'running', pending: 2 }, pose: 'needs-confirm', dot: 'needs-confirm', says: status('dockNeedsConfirm', { count: 2 }), tip: [lead, status('dockNeedsConfirm', { count: 2 })] },
      { id: 'A5', name: 'done', set: { face: 'done' }, pose: 'done', dot: 'done', tip: [lead, status('dockDone')] },
      { id: 'A6', name: 'failed', set: { face: 'failed' }, pose: 'failed', dot: 'failed', tip: [lead, status('dockFailed')] },
    ]
    await resize(1440)
    await goPage('generation')
    await collapseAll()
    for (const item of faceCases) {
      await setAgent(item.set)
      const bar = await measureBar(win)
      const element = item.dot ? BOARD.dot : BOARD.face
      check(`${element} ${item.id} ${item.name}：顶栏安静开关 data-shape=toggle（无脸无角标，${item.dot ? `点 ${item.dot}` : '无点'}），右下纸人 pose=${item.pose}、旁边${item.says ? `说「${item.says}」` : '没有字'}、唯一活体`, bar.entry?.shape === 'toggle' && bar.entry?.toggleIcon === true && bar.entry?.hasFace === false && bar.entry?.badge === null && bar.entry?.dot === item.dot && bar.capsule?.pose === item.pose && bar.capsule?.text === (item.says ?? '') && /⌘J|Ctrl\+J/.test(bar.capsule?.label ?? '') && bar.capsule?.hasTitle === false && bar.livePersonaCount === 1, JSON.stringify({ entry: bar.entry && { shape: bar.entry.shape, dot: bar.entry.dot, hasFace: bar.entry.hasFace }, capsule: bar.capsule && { pose: bar.capsule.pose, text: bar.capsule.text }, live: bar.livePersonaCount }))
      if (item.dot && bar.entry?.dotRect) {
        const inside = bar.entry.dotRect.right <= bar.entry.rect.right + 0.5 && bar.entry.dotRect.top >= bar.entry.rect.top - 0.5
        check(`${BOARD.dot} ${item.id} 点在按钮内`, inside, JSON.stringify(bar.entry.dotRect))
      }
      await shot(win, `face-${item.name}`, true)
      await shotAround(win, `capsule-${item.name}`, '[data-shell-agent-collapsed-capsule]', 20)
      const tip = await hoverTooltip({ stay: item.name === 'idle' })
      check(`${BOARD.tooltip} ${item.id} 悬停提示 = 「${item.tip.join(' · ')}」`, tip?.text === item.tip.join(' · '), tip?.text ?? '没出提示')
      if (item.name === 'idle') {
        await shot(win, 'face-idle-hover', true)
        await leaveEntry()
      }
      await clickEntryOpens(`${item.id} ${item.name}`)
    }
    // 分镜页收起态不挂右下胶囊（避免压住底栏「+ 添加镜头 / 生成剩余 / 连接模型」）。
    {
      const livePersona = win.locator('[data-persona-stage="live"]')
      const liveProof = await proveProbe(livePersona, '生成页收起胶囊中有活小人')
      await goPage('creation')
      await collapseAll()
      await setAgent({ pending: 2 })
      const bar = await measureBar(win)
      await expectAbsent(livePersona, { provenBy: liveProof, message: '分镜页收起态不挂活小人' })
      check(`${BOARD.uncovered} 分镜页收起态不挂右下胶囊，顶栏开关保留 warning 点`, bar.capsule === null && bar.entry?.shape === 'toggle' && bar.entry?.dot === 'needs-confirm', JSON.stringify({ capsule: bar.capsule, entry: bar.entry, live: bar.livePersonaCount }))
      await goPage('generation')
      await collapseAll()
    }
    // 最长提示（D5）：新消息 120，一行不折。
    {
      const viewport = await resize(1440)
      await setAgent({ unread: 120 })
      const tip = await hoverTooltip({ stay: true })
      const expected = [lead, status('dockIdle'), t('appShell.agent.entryUnread', { count: 120 })].join(' · ')
      check(`${BOARD.tooltip} D5 最长提示「${expected}」一行不截断`, tip?.text === expected && tip.lines === 1 && tip.height <= 23 && !tip.clipped, JSON.stringify(tip))
      if (locale === 'en') {
        const label = await win.locator(`[data-shell-topbar] ${ENTRY}`).first().getAttribute('aria-label').catch(() => null)
        check(`${BOARD.tooltip} G1 / D5 英文轨：入口提示和名字里没有中文字`, Boolean(tip?.text) && Boolean(label) && englishOnly(tip?.text) && englishOnly(label), `${tip?.text ?? '没出提示'} | ${label}`)
      }
      await waitForVisualQuiescence(win).catch(() => undefined)
      // 原生窗口的内容区可能不同于请求的外框尺寸。用 resizeWalkContent 已与 innerWidth / innerHeight 核对过的 CSS 尺寸。
      const onScreen = (box) => Boolean(box) && box.width > 0 && box.height > 0 && box.y >= 0 && box.x >= 0
        && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height
      const attempts = []
      let captured = null
      for (let attempt = 1; attempt <= 3 && !captured; attempt += 1) {
        const again = await hoverTooltip({ stay: true })
        await win.evaluate((entrySelector) => {
          window.__nomiTipCapture = []
          if (window.__nomiTipCaptureInstalled) return
          window.__nomiTipCaptureInstalled = true
          const note = (text) => window.__nomiTipCapture?.push(`${text}@${Math.round(performance.now())}`)
          document.addEventListener('pointerleave', (event) => { if (event.target instanceof Element && event.target.matches(entrySelector)) note('pointerleave-entry') }, true)
          document.addEventListener('focusout', (event) => note(`focusout:${event.target?.tagName ?? '?'}`), true)
          window.addEventListener('blur', () => note('window-blur'))
          window.addEventListener('scroll', (event) => note(`scroll:${event.target === document ? 'document' : event.target?.tagName ?? '?'}`), { capture: true })
          new MutationObserver((list) => {
            for (const change of list) for (const node of change.removedNodes) if (node instanceof Element && node.matches('[data-radix-popper-content-wrapper]')) note('tooltip-removed')
          }).observe(document.body, { childList: true })
        }, ENTRY)
        await win.waitForTimeout(250)
        const tipNode = win.locator('[data-radix-popper-content-wrapper] > *').last()
        const tipBefore = await tipNode.isVisible().catch(() => false)
        const tipBox = await tipNode.boundingBox().catch(() => null)
        await win.screenshot({ path: path.join(shotsDir, `${tag}-tooltip-longest.png`) })
        const tipAfter = await tipNode.isVisible().catch(() => false)
        const events = await win.evaluate(() => [...(window.__nomiTipCapture ?? [])]).catch(() => [])
        const record = { attempt, again: again?.text ?? null, tipBefore, tipAfter, tipBox, viewport, events }
        attempts.push(record)
        if (again?.text === expected && tipBefore && tipAfter && onScreen(tipBox)) captured = record
        else {
          console.log(`[tooltip-capture] ${tag} 第 ${attempt} 次拍丢：${JSON.stringify(record)}`)
          await leaveEntry()
        }
      }
      const lost = attempts.filter((item) => item !== captured)
      check(`${BOARD.tooltip} D5 整窗截图那一刻最长提示开着、在窗口里（拍前、拍后都在，最多拍三次）`, Boolean(captured), JSON.stringify({ tries: attempts.length, viewport, tipBox: captured?.tipBox ?? null, lost }))
      if (lost.length) unverified.push(`D5 最长提示整窗截图：拍了 ${attempts.length} 次，${lost.length} 次没有同时满足全文、拍前拍后可见、整框在实际窗口内（见 [tooltip-capture] 行）`)
      await leaveEntry()
      if (process.platform !== 'win32') unverified.push(`D5 / G1 Windows「Ctrl+J」：本次平台 ${process.platform}，Windows 真窗口未验证`)
    }

    // ── 面板开着（D3、C4、C5）+ 形态切换（K1） ──
    {
      await resize(1440)
      await goPage('creation')
      await placeOn('storyboard', 'dock')
      await placeOn('creation', 'dock')
      await win.waitForTimeout(300)
      await setAgent({ pending: 2 })
      const bar = await measureBar(win)
      const panelHeaderPending = await win.locator(`${AGENT_PANEL} [data-v4-header-status="needs-confirm"]`).first().textContent().catch(() => null)
      const livePersonaCount = await win.locator('[data-persona-stage="live"]:visible').count().catch(() => 0)
      check(`${BOARD.badge} C4 1440 面板停靠开着 + 等你确认 2：顶栏退成 toggle 开关（aria-pressed=true、无角标无脸），面板头 48px 承接唯一的纸人与「等你确认 2 条」，无右下胶囊`, bar.entry?.shape === 'toggle' && bar.entry?.pressed === 'true' && bar.entry?.badge === null && bar.entry?.toggleIcon === true && bar.entry?.hasFace === false && bar.capsule === null && bar.panelHeaderRect?.height === 48 && Math.abs((bar.panelFaceRect?.width ?? 0) - resolveBrandFigureSize('panelHeader', 'needs-confirm').width) <= 1 && bar.panelFacePose === 'needs-confirm' && panelHeaderPending === status('dockNeedsConfirm', { count: 2 }) && livePersonaCount === 1, JSON.stringify({ entry: bar.entry && { shape: bar.entry.shape, pressed: bar.entry.pressed, badge: bar.entry.badge, toggleIcon: bar.entry.toggleIcon, hasFace: bar.entry.hasFace }, headerH: bar.panelHeaderRect?.height, faceW: bar.panelFaceRect?.width, facePose: bar.panelFacePose, capsule: bar.capsule, panelHeaderPending, livePersonaCount }))
      const pressedBg = await win.evaluate(() => {
        const probe = document.createElement('div')
        probe.className = 'bg-nomi-ink-10'
        document.querySelector('[data-shell-topbar]')?.appendChild(probe)
        const bg = getComputedStyle(probe).backgroundColor
        probe.remove()
        return bg
      })
      check(`${BOARD.entry} D3 面板开着：按下底色 = 任务钮开着时的底色（ink-10）`, bar.entry?.bg === pressedBg, `${bar.entry?.bg} vs ${pressedBg}`)
      const collapseShortcut = process.platform === 'darwin' ? '⌘\\' : 'Ctrl+\\'
      const collapseLead = t('appShell.agent.withShortcut', { label: t('agentPanelV4.collapsePanel'), shortcut: collapseShortcut })
      const tip = await hoverTooltip()
      check(`${BOARD.entry} D3 / C4 提示以「${collapseLead} · ${status('dockNeedsConfirm', { count: 2 })}」开头`, Boolean(tip?.text?.startsWith(`${collapseLead} · ${status('dockNeedsConfirm', { count: 2 })}`)), tip?.text ?? '没出提示')
      await shot(win, 'open-pending-2-1440', true)
      await shot(win, 'open-pending-2-1440-full')
      // K1：面板头单层形态切换（停靠时显示切小窗 float + 收起 collapse）。
      const forms = await win.locator(`${AGENT_PANEL} [data-agent-form-to]`).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-agent-form-to')))
      check(`${BOARD.formSwitch} K1 形态切换只有 float / collapse`, forms.join(',') === 'float,collapse', forms.join(','))
      const collapseTitle = await win.locator(`${AGENT_PANEL} [data-agent-form-to="collapse"]`).first().getAttribute('title').catch(() => null)
      const expectedCollapseTitle = t('appShell.agent.withShortcut', { label: t('appShell.agent.toCollapse'), shortcut: collapseShortcut })
      check(`${BOARD.formSwitch} K1「收起」悬停写「${expectedCollapseTitle}」`, collapseTitle === expectedCollapseTitle, String(collapseTitle))
      if (locale === 'en') check(`${BOARD.formSwitch} K1 英文轨：「收起」悬停里没有中文字`, Boolean(collapseTitle) && englishOnly(collapseTitle), String(collapseTitle))
      const collapse = win.locator(`${AGENT_PANEL} [data-agent-form-to="collapse"]`).first()
      if (await collapse.isVisible().catch(() => false)) {
        await collapse.click()
        await win.waitForTimeout(300)
        const after = await measureBar(win)
        const collapsed = await win.locator(COLLAPSED_SHELL).count()
        check(`${BOARD.formSwitch} K1 点「收起」：面板收起，入口回到顶栏、不再按下`, collapsed > 0 && after.entry?.pressed === 'false' && after.entryCount === 1, `收起壳 ${collapsed} / 入口按下 ${after.entry?.pressed} / 入口 ${after.entryCount}`)
      } else {
        check(`${BOARD.formSwitch} K1 面板头找得到「收起」`, false)
      }
      // D3：点入口开、再点入口收。
      const entry = win.locator(ENTRY).first()
      if (await entry.isVisible().catch(() => false)) {
        await entry.click()
        await win.waitForTimeout(300)
        const opened = await win.locator(AGENT_PANEL).first().isVisible().catch(() => false)
        check(`${BOARD.entry} D3 点入口：面板打开、回到停靠`, opened && (await win.locator('[data-shell-agent-layer][data-agent-form="dock"]').count()) > 0)
        await entry.click()
        await win.waitForTimeout(300)
        check(`${BOARD.entry} D3 再点入口：面板收起`, (await win.locator(COLLAPSED_SHELL).count()) > 0 && !(await win.locator(AGENT_PANEL).first().isVisible().catch(() => false)))
      } else {
        check(`${BOARD.entry} D3 点入口开 / 收`, false, '顶栏没有入口')
      }
      // C5：700 浮窗开着 + 等你确认 2。
      await resize(700)
      await goPage('generation')
      await placeOn('generation', 'float')
      await win.waitForTimeout(300)
      await setAgent({ pending: 2 })
      const narrow = await measureBar(win)
      const floatHeaderPending = await win.locator(`${AGENT_PANEL} [data-v4-header-pending="2"]`).count().catch(() => 0)
      check(`${BOARD.badge} C5 700 浮窗开着 + 等你确认 2：顶栏退成 toggle 开关（aria-pressed=true、无角标无脸），浮窗头承接「等你确认 2 条」，无右下胶囊`, narrow.entry?.shape === 'toggle' && narrow.entry?.pressed === 'true' && narrow.entry?.badge === null && narrow.entry?.toggleIcon === true && narrow.entry?.hasFace === false && narrow.capsule === null && floatHeaderPending > 0, JSON.stringify({ entry: narrow.entry && { shape: narrow.entry.shape, pressed: narrow.entry.pressed, badge: narrow.entry.badge, toggleIcon: narrow.entry.toggleIcon, hasFace: narrow.entry.hasFace }, capsule: narrow.capsule, floatHeaderPending }))
      await shot(win, 'open-float-pending-2-700', true)
      await collapseAll()
      await win.waitForTimeout(200)
    }

    // ── 让位（E1–E12、F1–F3、topbar.*） ──
    await goPage('preview')
    await collapseAll()
    await setTasks(3)
    // 分段进度照拍板图摆成「生成 38/120」：夹具只有 3 个节点（「0/3」窄 15px 左右），中文 900 装失败那一格画布上是「差 3px 走到第 ③ 步」，
    // 拿「0/3」量会停在第 ② 步，对不上图。只在让位这一段加 117 个节点，量完放回原来 3 个（E11 起回到生成页）。
    const seededNodes = await win.evaluate(({ total, done }) => {
      const store = window.__nomiCanvasStore
      if (!store) return null
      const original = store.getState().nodes
      const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
      const extra = Array.from({ length: total - original.length }, (_, index) => ({
        id: `entry-seed-${index}`, kind: 'image', title: `seed ${index}`, prompt: '', categoryId: 'shots', references: [], runs: [],
        status: index < done ? 'success' : 'idle', ...(index < done ? { result: { url: pixel } } : {}),
        position: { x: 120 + (index % 10) * 360, y: 600 + Math.floor(index / 10) * 240 }, size: { width: 320, height: 180 },
      }))
      store.setState({ nodes: [...original, ...extra] })
      return original.length
    }, { total: 120, done: 38 })
    if (seededNodes == null) note('画布 store 没挂出来（__nomiCanvasStore），分段进度照夹具「0/3」量，中文 900 装失败那一格会停在第 ② 步')
    await sendUpdate([UPDATE_AVAILABLE])
    await win.waitForTimeout(400)
    const crowded = async (width, key, pending) => {
      await resize(width)
      await setAgent({ pending })
      await win.waitForTimeout(250)
      const bar = await measureBar(win)
      await shot(win, `crowded-${key}`, true)
      return { width, key, pending, bar }
    }
    const checkCrowded = ({ width, key, pending, bar }, full) => {
      const g = gaps(bar)
      let want = CROWDED_STEPS[locale][key]
      if (nativeWindow) {
        const titles = [t('workspace.generationTab') + ' · 38/120', t('workspace.previewTab') + ' · 12:13.33']
        check(BOARD.meta + ' ' + key + ' 进度与悬停保留两项全文', bar.metaText.join('|') === '38/120|12:13.33'
          && titles.every((title) => bar.stepTitles.includes(title)), bar.stepTitles.join(' | '))
        if (locale === 'en' && key === 900) want = 3 // E8 仍需在 F1 用完整分段宽验证
        if (key === 700 || (locale === 'zh-CN' && key === '900-installFailed')) {
          // 同一轮的 900 窗口提供完整的数字和更新文字。700 已收紧留白，不能照搬 900 的整组宽度。
          const narrow = key === 700
          const free = bar.titlebarRight - bar.menuMinRight - 2 * GAP - bar.toolbar?.width
          const updateCost = narrow ? full.update?.rect.width - bar.update?.rect.width : 0
          const room = free - updateCost
          const needIcon = narrow && bar.segment?.width > room + 0.5
          const required = narrow ? bar.segment?.width + (needIcon ? 0 : full.visibleMetaWidth) : full.segment?.width
          check(BOARD.yield + (needIcon ? ' E6 收更新文字' : narrow ? ' E5 保留更新全文' : ' E9 收进度') + ' 恰好满足两侧间距',
            full.update?.phase === 'available' && full.update.labelFits && full.exportCompact && full.metaShown === (locale === 'en' ? 0 : 2)
              && (!narrow || (bar.update?.phase === 'available' && bar.update.label === full.update.label
                && bar.update.title === full.update.title && bar.update.aria === full.update.aria))
              && bar.menuMinRight > 0 && bar.metaShown === 0 && Math.abs(bar.titlebarRight - bar.toolbar?.right) <= 0.5
              && required > room + 0.5 && room > 0 && bar.segment?.width <= free + 0.5,
            '上一步需 ' + required + ' / 可用 ' + room + ' / WCO 右沿 ' + bar.titlebarRight)
          want = needIcon ? 4 : 3
        }
      }
      if (width === 700 && locale === 'zh-CN' && process.platform === 'linux') {
        // 取同轮 900 的完整分段宽，不能拿 700 已经藏过数字的宽度反推它该不该藏。
        const titles = [`${t('workspace.generationTab')} · 38/120`, `${t('workspace.previewTab')} · 12:13.33`]
        const complete = [bar, full].every((sample) => sample.metaText.join('|') === '38/120|12:13.33' && titles.every((title) => sample.stepTitles.includes(title)))
        const fullWidth = full.segment?.width
        const room = bar.toolbar?.left - bar.menuMinRight - 2 * GAP
        const shift = bar.header?.left + (bar.header?.width + fullWidth) / 2 + GAP - bar.toolbar?.left
        check(`${BOARD.meta} Linux 700 / 900 两项进度及悬停全文一致，900 两项全露`, complete && full.metaShown === 2, full.stepTitles.join(' | '))
        check(`${BOARD.yield} Linux 700 导出收起后分段仍需左移`,
          bar.platform === 'other' && bar.leftInset === 12 && bar.vw === 700 && full.vw === 900 && bar.menuMinRight > 0 && room > 0 && fullWidth > 0 && shift > 0.5,
          `完整宽 ${fullWidth} / 可用 ${room} / 需左移 ${shift}`)
        if (fullWidth <= room + 0.5) {
          want = 2
          check(`${BOARD.segment} Linux 700 第 ② 步完整显示，只移到右侧留 12px`,
            bar.metaShown === 2 && Math.abs(bar.segment?.width - fullWidth) <= 0.5 && Math.abs(g.shift - shift) <= 0.5 && Math.abs(g.right - GAP) <= 0.5,
            `实际宽 ${bar.segment?.width} / 左移 ${g.shift} / 右距 ${g.right}`)
        }
      }
      if (locale === 'en' && process.platform === 'linux' && (key === 700 || (key === '900-installFailed' && bar.update?.labelShown))) {
        // 步数按量到的宽算，不写死：顶栏多一颗、少一颗钮，最早放得下的那一步就跟着变。
        const room = bar.toolbar?.left - bar.menuMinRight - 2 * GAP
        const narrow = key === 700
        // 700 收更新文字之前，右簇要多占那几个字的宽。
        const roomWithLabel = room - (narrow ? full.update?.rect.width - bar.update?.rect.width : 0)
        check(`${BOARD.yield} Linux 英文 ${key} 两项进度确实放不下`, bar.menuMinRight > 0 && room > 0 && full.metaShown === 2 && full.segment?.width > roomWithLabel + 0.5,
          `完整宽 ${full.segment?.width} / 可用 ${roomWithLabel}`)
        want = narrow && bar.segment?.width > roomWithLabel + 0.5 ? 4 : 3
      }
      if (nativeWindow && locale === 'en' && width === 700) {
        // E6 的步数和间距分别核实。
        note(`E6 Windows 英文：${JSON.stringify({ width, css: bar.vw, titlebarRight: bar.titlebarRight, step: bar.step, ...g })}`)
      }
      check(`${BOARD.yield} ${key} 最挤（新版本 + 3 个任务 + 等你确认 ${pending} + 进度数字）：走到第 ${want} 步`, bar.step === String(want), `data-shell-yield-step=${bar.step}`)
      check(`${BOARD.segment} ${key} 分段离左簇 ≥12、离右簇 ≥12`, g.left !== null && g.left >= GAP - 0.5 && g.right !== null && g.right >= GAP - 0.5, `离左 ${g.left?.toFixed(1)} / 离右 ${g.right?.toFixed(1)} / 左移 ${g.shift?.toFixed(1)}`)
      check(`${BOARD.export} ${key}：第 ① 步导出收成图标`, bar.exportCompact === (want >= 1), `compact ${bar.exportCompact}`)
      check(`${BOARD.left} ${key}：项目名放不下两个字就藏（左簇内容宽 ${bar.leftContent?.toFixed(1)}）`, bar.nameShown === ((bar.leftContent ?? 0) > 89), `名字 ${bar.nameShown ? '露' : '藏'}`)
      check(`${BOARD.meta} ${key}：${want >= 3 ? '第 ③ 步藏起进度数字，悬停分段照样带数字' : '进度数字还在'}`, want >= 3 ? bar.metaShown === 0 && bar.metaTotal >= 0 && bar.stepTitles.length >= 2 : bar.metaShown >= 2, `露 ${bar.metaShown} / 悬停 ${bar.stepTitles.join(' | ')}`)
      check(`${BOARD.update} ${key}：${want >= 4 ? '「新版本」只留点，悬停出全句' : '「新版本」带字'}`, Boolean(bar.update) && bar.update.labelShown === (want < 4) && Boolean(bar.update.title), JSON.stringify(bar.update))
      const rightGap = entryRightGap(bar)
      check(`${BOARD.right} ${key}：入口还在最右、右留 8`, bar.order.at(-1) === 'entry' && rightGap !== null && Math.abs(rightGap - 8) <= 0.5, `${bar.order.join(' > ')} / 右留 ${rightGap}`)
      check(`${BOARD.entry} ${key}：窄宽下顶栏入口保持 36×36 安静开关（不塞小人脸/胶囊）`, bar.entry?.shape === 'toggle' && Math.round(bar.entry?.rect.width ?? 0) === 36 && bar.entry?.badge === null && bar.entry?.hasFace === false, JSON.stringify(bar.entry && { shape: bar.entry.shape, badge: bar.entry.badge, width: bar.entry.rect.width, hasFace: bar.entry.hasFace }))
      return bar
    }
    const tightPreview = await crowded(700, 700, 12)
    const fullPreview = await crowded(900, 900, 120)
    checkCrowded(tightPreview, fullPreview.bar)
    checkCrowded(fullPreview)
    await sendUpdate([UPDATE_AVAILABLE, { type: 'error', message: '', stage: 'install', reason: 'other' }])
    await win.waitForTimeout(300)
    const failedBar = checkCrowded(await crowded(900, '900-installFailed', 120), fullPreview.bar)
    {
      const overlap = failedBar.update?.rect && failedBar.segment ? Math.max(0, failedBar.segRight - failedBar.toolbar.left) : null
      check(`${BOARD.update} F3 900 装失败：右簇压上分段 = 0px（今天 88）`, overlap === 0, `压上 ${overlap}`)
      check(`${BOARD.update} F3 900 装失败：data-update-badge=error`, failedBar.update?.phase === 'error', JSON.stringify(failedBar.update))
      const failure = t('updateReminder.badge.installFailed')
      const badge = failedBar.update
      check(BOARD.update + ' F3 安装失败：文案、无障碍名称、悬停全文一致，带字时完整可见',
        badge?.label === failure && badge.aria === failure && badge.title === failure
          && (badge.labelShown ? badge.labelFits : locale === 'en'), JSON.stringify(badge))
      if (nativeWindow) {
        // 真点击只打开失败详情。沿用 Playwright 试点击验证可操作性，绝不触发安装。
        const dialog = win.getByRole('dialog', { name: t('updateReminder.dialog.installFailedTitle'), exact: true })
        await clickOrFail(win.locator('[data-shell-topbar] [data-update-badge="error"]'), failure)
        const retry = dialog.getByRole('button', { name: t('common.retry'), exact: true })
        await clickOrFail(retry, '安装失败弹窗可重试', { trial: true })
        await clickOrFail(dialog.getByRole('button', { name: t('common.later'), exact: true }), '关闭失败详情')
        await dialog.waitFor({ state: 'hidden', timeout: stationTimeout() })
      }
    }
    // F2：下载中同样遵循顶栏让位次序。
    await sendUpdate([UPDATE_AVAILABLE, { type: 'progress', percent: 100 }])
    await win.waitForTimeout(300)
    for (const width of [700, 1440]) {
      await resize(width)
      const bar = await measureBar(win)
      const { left, right } = gaps(bar)
      // 同一宽度下，语言和下载文案不同。只在前三步让位仍放不下时才收起更新文字。
      const compact = bar.step === '4'
      check(`${BOARD.update} F2 ${width} 下载中：${compact ? '第 ④ 步只留点' : '带字'}，悬停出全句`,
        bar.update?.phase === 'downloading' && Boolean(bar.update.title) && bar.update.labelShown === !compact
          && left >= GAP - 0.5 && right >= GAP - 0.5 && (!compact || (bar.exportCompact && bar.metaShown === 0)),
        JSON.stringify({ update: bar.update, step: bar.step, left, right }))
      await shot(win, `update-downloading-${width}`, true)
    }
    await sendUpdate([UPDATE_AVAILABLE])
    await win.waitForTimeout(300)
    // F1：1440 带字。
    {
      await resize(1440)
      const bar = await measureBar(win)
      check(`${BOARD.update} F1 1440 有新版本带字`, Boolean(bar.update?.labelShown), JSON.stringify(bar.update))
      if (nativeWindow && locale === 'en') {
        // E8 用同一轮 F1 的真实分段全宽，不能拿 900 已经藏过数字的宽证明自己应该藏。
        const sample = fullPreview.bar
        const room = sample.titlebarRight - sample.menuMinRight - sample.toolbar?.width - 2 * GAP
        check(BOARD.yield + ' E8 Windows 英文 900 保留完整进度时无法同时留 12px',
          bar.metaShown === 2 && bar.metaText.join('|') === '38/120|12:13.33'
            && sample.update?.labelFits && sample.menuMinRight > 0 && room > 0 && bar.segment?.width > room + 0.5,
          '完整宽 ' + bar.segment?.width + ' / 可用 ' + room)
      }
      await shot(win, 'crowded-1440', true)
    }
    // E12：1440 → 700 → 1440 每 4px 一步，同一宽度两个方向一样，每个阈值只翻一次。
    const nativeExportBars = []
    const iconLimit = locale === 'zh-CN' ? 1258 : 1332
    // 900 是另一条已有的线（≥900「新版本」带字、等你确认是胶囊；窄于 900 只留点、出角标）：过这条线右簇一下窄 / 宽一大截，
    // 步数跟着回落是内容变了，不是抖。所以按 900 两边各算：每边里窗口越窄步数只增不减，每个阈值只翻一次。
    {
      await setAgent({ pending: 12 })
      const down = new Map()
      const up = new Map()
      for (let width = 1440; width >= 700; width -= 4) {
        await resize(width)
        const sample = await measureBar(win)
        down.set(width, sample.step)
        if (nativeWindow && sample.vw >= iconLimit) nativeExportBars.push(sample)
      }
      for (let width = 700; width <= 1440; width += 4) {
        await resize(width)
        up.set(width, (await measureBar(win)).step)
      }
      const sideStats = (map) => [[900, Infinity], [0, 900]].map(([lo, hi]) => {
        const ordered = [...map].filter(([width]) => width >= lo && width < hi).sort((a, b) => b[0] - a[0])
        let flips = 0
        let monotonic = true
        for (let index = 1; index < ordered.length; index += 1) {
          if (ordered[index][1] !== ordered[index - 1][1]) flips += 1
          if (Number(ordered[index][1]) < Number(ordered[index - 1][1])) monotonic = false
        }
        return { flips, distinct: new Set(ordered.map(([, step]) => step)).size, monotonic }
      })
      const transitions = (map) => [...map].sort((a, b) => b[0] - a[0]).filter(([, step], index, all) => index === 0 || all[index - 1][1] !== step).map(([width, step]) => `${width}:${step}`).join(' ')
      const mismatched = [...down.keys()].filter((width) => down.get(width) !== up.get(width))
      const sides = [...sideStats(down), ...sideStats(up)]
      check(`${BOARD.yield} E12 来回拖窗：同一宽度两个方向结果一致`, mismatched.length === 0 && down.get(700) != null, `不一致 ${mismatched.slice(0, 6).join(',')}`)
      check(`${BOARD.yield} E12 来回拖窗：900 两边各自窗口越窄步数只增不减、每个阈值只翻一次`, sides.every((side) => side.monotonic && side.flips === side.distinct - 1) && new Set(down.values()).size > 1, `往窄拖 ${transitions(down)} / 往宽拖 ${transitions(up)}`)
      // 加「去剪映」之前量到的 1224，随 HelpMenu 板在右簇框组新增 32px「？」钮（+34px）后顺延至 1258（实测 1232）。
      if (!nativeWindow) {
        const iconFrom = Math.max(...[...down].filter(([, step]) => Number(step) >= 1).map(([width]) => width))
        check(`${BOARD.export} E12 导出收成图标的窗口宽不晚于 ${iconLimit}`, iconFrom <= iconLimit, `实际从 ${iconFrom} 收成图标`)
      }
    }
    if (seededNodes != null) await win.evaluate((keep) => {
      const store = window.__nomiCanvasStore
      store?.setState({ nodes: store.getState().nodes.slice(0, keep) })
    }, seededNodes)
    // E11：宽窗不让（没有新版本 / 任务 / 待确认）。「新版本」要真收掉：前面一直挂着「有新版本」，英文 1100 预览页带着
    // 「Update 0.99」放不下导出全字（差 18px 左右），会走到第 ① 步——那是另一种局面，不是 E11 量的「宽窗不让」。
    await setTasks(0)
    await setAgent({})
    await sendUpdate([{ type: 'up-to-date' }])
    await win.waitForTimeout(300)
    for (const page of ['preview', 'generation']) {
      await goPage(page)
      await collapseAll()
      const compareExport = nativeWindow && page === 'preview'
      let wideExportWidth
      for (const width of compareExport ? [1440, 1100] : [1100, 1440]) {
        await resize(width)
        await win.waitForTimeout(150)
        const bar = await measureBar(win)
        const g = gaps(bar)
        if (compareExport && width === 1440) {
          wideExportWidth = bar.exportRect?.width
          // 只借同轮、同一空闲导出按钮的全宽。E11 无更新，不能借右簇总宽。
          const idle = t('timelinePreview.exportMp4')
          const budget = (sample) => sample.segment?.width + 2 * (
            sample.toolbar?.width - sample.exportRect?.width + wideExportWidth + GAP
          )
          const mismatches = nativeExportBars.filter((sample) => {
            // 分段按整窗居中。两边等宽的可用区由浏览器的原生按钮左沿决定，不能用已被左移的分段位置。
            const room = 2 * sample.titlebarRight - sample.header?.left - sample.header?.right
            return !(sample.platform === 'win' && sample.titlebarRight < sample.vw && room > 0
              && Math.abs(sample.toolbar?.right - sample.titlebarRight) <= 0.5 && sample.exportLabel === idle
              && sample.metaShown === 2 && sample.metaText.join('|') === '38/120|12:13.33'
              && sample.update?.phase === 'available' && sample.update.labelFits && !sample.switcher
              && Number.isFinite(budget(sample)) && (sample.vw > 1440 || budget(sample) <= iconLimit)
              && sample.exportCompact === (budget(sample) > room + 1) // 单侧 0.5px 测量容差乘二
              && sample.exportCompact === (Number(sample.step) >= 1))
          })
          // 布局文字按可用内容宽展开。旧门槛所在档仍要在无文字的预算内。
          const reference = nativeExportBars.at(-1)
          const required = reference && budget(reference)
          check(BOARD.export + ' E12 Windows：仅当展开后分段右侧不足 12px 才收，保留原宽度预算 ' + iconLimit,
            !bar.exportCompact && bar.exportLabel === idle && wideExportWidth > 32 && mismatches.length === 0
              && nativeExportBars[0]?.vw >= 1440 && reference?.vw < iconLimit + 4 && reference.vw <= 1440 && required <= iconLimit,
            JSON.stringify({ referenceCSS: reference?.vw, required, iconLimit, inconsistentCSS: mismatches.map((sample) => sample.vw) }))
          if (nativeExportBars[0]?.exportCompact) unverified.push('E12 Windows 最宽样本已收为图标，未覆盖最挤状态下的展开到收起切点')
        }
        if (compareExport && width === 1100) {
          // 直接用系统窗口钮左沿和同轮导出全宽反推每一步，独立于分段当前实际的偏移。
          const centerRight = (bar.header.left + bar.header.right + bar.segment.width) / 2
          const compactGap = bar.titlebarRight - (bar.toolbar.width - bar.exportRect.width + 32) - centerRight
          const expandedGap = compactGap - (wideExportWidth - 32)
          const mustCompact = expandedGap < GAP - 0.5
          const shift = compactGap < GAP - 0.5 ? GAP - compactGap : 0
          check(BOARD.yield + ' E11 Windows 预览 1100 无更新，先收导出，仍不足 12px 才左移',
            !bar.update && !bar.switcher && bar.metaShown === 2 && g.shift !== null && Math.abs(g.shift - shift) <= 0.5
              && g.left >= GAP - 0.5 && g.right >= GAP - 0.5 && Math.abs(bar.titlebarRight - bar.toolbar?.right) <= 0.5
              && wideExportWidth > 32 && bar.exportRect?.width >= 32 && bar.exportCompact === mustCompact
              && bar.step === (shift ? '2' : mustCompact ? '1' : '0'),
            '展开右距 ' + expandedGap + ' / 需左移 ' + shift + ' / 实际 ' + g.shift + ' / step ' + bar.step)
        } else {
          check(`${BOARD.yield} E11 ${page} ${width}：没有「新版本」时 data-shell-yield-step=0，分段整窗居中（差 ≤1px）`, !bar.update && bar.step === '0' && g.shift !== null && Math.abs(g.shift) <= 1, `新版本 ${bar.update ? '还在' : '没有'} / step ${bar.step} / 差 ${g.shift?.toFixed(1)}`)
        }
        if (page === 'generation') {
          check(`${BOARD.switcher} ${width} 生成页「画布 / 列表」跟在分段右边、离右簇 ≥12`, Boolean(bar.switcher) && bar.switcher.left >= (bar.segment?.right ?? 0) && g.right >= GAP - 0.5, `${JSON.stringify(bar.switcher)} / 离右 ${g.right}`)
        }
        await shot(win, `wide-${page}-${width}`, true)
        if (page === 'generation' && width === 1440) {
          // 清单外：「画布 / 列表」钮改引顶栏图标钮那一个家，描边 1.5 → 1.8。静止一张、悬停一张。
          await win.mouse.move(5, HEIGHT - 5)
          await win.waitForTimeout(150)
          await shotAround(win, 'view-switcher-rest', '[data-generation-view-switcher]', 20)
          await win.locator('[data-generation-view-switcher]').first().hover().catch(() => undefined)
          await win.waitForTimeout(250)
          await shotAround(win, 'view-switcher-hover', '[data-generation-view-switcher]', 20)
          await win.mouse.move(5, HEIGHT - 5)
        }
      }
    }
    // 生成页 700 最挤：「画布 / 列表」跟着分段一起让。
    {
      await goPage('generation')
      await collapseAll()
      await setTasks(3)
      await sendUpdate([UPDATE_AVAILABLE])
      await setAgent({ pending: 12 })
      await resize(700)
      await win.waitForTimeout(300)
      const bar = await measureBar(win)
      const g = gaps(bar)
      check(`${BOARD.switcher} 700 生成页最挤：「画布 / 列表」紧跟分段、离右簇 ≥12`, Boolean(bar.switcher) && g.right !== null && g.right >= GAP - 0.5 && g.left >= GAP - 0.5, `离左 ${g.left?.toFixed(1)} / 离右 ${g.right?.toFixed(1)} / step ${bar.step}`)
      await shot(win, 'crowded-generation-700', true)
      await shot(win, 'crowded-generation-700-full')
      await setTasks(0)
    }
    // 名字截短（已知偏离：生产沿用「左簇 ≤89 才藏」，700 宽名字截短露出）：两种语言各一张真截图。
    {
      await goPage('preview')
      await setAgent({})
      await resize(700)
      await win.waitForTimeout(200)
      const bar = await measureBar(win)
      note(`700 预览页默认：项目名${bar.nameShown ? '截短露出' : '藏起'}（左簇内容宽 ${bar.leftContent?.toFixed(1)}）`)
      await shot(win, 'name-700', true)
    }
    // ── H1：项目库顶栏没有入口。同一个探针先在工作台顶栏量到 1 个（证明量得到），再回项目库，持续量到 0。 ──
    {
      await resize(1440)
      const entryInBar = win.locator(`[data-shell-topbar] ${ENTRY}`)
      const proof = await proveProbe(entryInBar, '工作台顶栏最右有 Nomi 入口')
      await backToLibrary(win, { timeout: stationTimeout() })
      await win.locator('[data-project-card]').first().waitFor({ timeout: stationTimeout({ operations: 2 }) })
      for (const width of [1440, 700]) {
        await resize(width)
        const absent = await expectAbsent(entryInBar, { provenBy: proof, message: `项目库 ${width}：顶栏没有 Nomi 入口` }, 3000).then(() => '', (error) => String(error?.message ?? error).split('\n')[0])
        check(`${BOARD.library} 项目库 ${width}：顶栏没有入口`, absent === '', absent)
      }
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
if (unverified.length) console.log(`未验证：\n${[...new Set(unverified)].map((line) => `  - ${line}`).join('\n')}`)
if (failures.length) {
  console.log(`\n❌ ${failures.length} 条没过：`)
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exitCode = 1
} else {
  console.log('\n✅ nomi-entry-topbar 全过')
}
