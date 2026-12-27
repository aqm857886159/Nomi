import { makeTempDir } from '../../scripts/_test-temp.mjs'
// R13/R16 走查：生成面底部带横贯整个工作区，右侧 AI 面板被它顶上去，右下角不空。
//
// 真实用户任务（2026-09-13 19:27 真机反馈原话）：「打开右侧 AI 栏和中间的时间轴之后页面被
// 切割……不小心点了下面的时间轴收不回去了，本来我记得可以收回，而且排版都错了，怎么右下角
// 缺了一大块，本来不是他在右面通过去吗，另外就是拉上来太大了，这里核心是拖动后面可以预览，
// 主要有两个轨道一个图片一个视频可以预览就行。」
//
// 走的是一个想「边看画布边看时间线」的创作者：开着 Nomi 面板 → 从画布底部把时间轴叫出来
// → 看两条轨（图片 + 视频）够不够看 → 觉得面板挡事就收起面板 → 最后把时间轴也收回去。
// 每一步都量真实矩形，四态各一张截图。零额度：只喂持久化的 timeline 元数据，不生成、不解码媒体。
//
// Run: pnpm run build && node tests/ux/layout-timeline-panel-span.walk.mjs
import { launchNomiApp } from './_launchApp.mjs'
import { clickOrFail, expect, expectAbsent, expectHittable, proveProbe, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { collapseAgentPanel, ensureAgentPanelOpen, switchWorkspace } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const root = makeTempDir('nomi-layout-span-')
const shotsDir = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR })
process.env.EVIDENCE_DIR = shotsDir

// ShellFrame 的拍板边距（shellGeometry.SHELL_GUTTER），与实际 DOM 几何独立对账。
const EXPECTED_SHELL_GUTTER = 8

/**
 * 没拖过就贴着内容高（`timelinePanelBounds.generationTimelineHeight`）：这个夹具有一行图片、一行画面，
 * 内边距 + 工具条行 + 标尺行 + 这两行就是 221。这里写死同一个数当**独立**对账：走查从 UI 读 aria-valuenow，
 * 两边都错成同一个值的概率远低于抄同一个常量。
 */
const EXPECTED_DEFAULT_HEIGHT = 221
/** 主窗最小宽（electron/main.ts）之上的一个常规窗口，两态都够宽。 */
const WINDOW = { width: 1440, height: 920 }

const userDataDir = path.join(root, 'user-data')
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const capabilityDir = path.join(root, 'capability')
for (const dir of [userDataDir, settingsDir, projectsDir, capabilityDir]) fs.mkdirSync(dir, { recursive: true })

const projectId = 'layout-span-walk'
const projectRoot = path.join(projectsDir, projectId)
const projectManifestDir = path.join(projectRoot, '.nomi')
fs.mkdirSync(projectManifestDir, { recursive: true })

const makeClip = (type, id, label, startFrame, endFrame) => ({
  id,
  type,
  sourceNodeId: `node-${id}`,
  label,
  startFrame,
  endFrame,
  frameCount: endFrame - startFrame,
  offsetStartFrame: 0,
  offsetEndFrame: 0,
})

const timeline = {
  version: 1,
  fps: 30,
  scale: 1.5,
  playheadFrame: 0,
  tracks: [
    {
      id: 'imageTrack',
      type: 'image',
      label: '图片轨',
      clips: [makeClip('image', 'still-a', '门外', 0, 120), makeClip('image', 'still-b', '室内', 120, 240)],
    },
    {
      id: 'videoTrack',
      type: 'video',
      label: '视频轨',
      clips: [makeClip('video', 'clip-a', '开场远景', 0, 120), makeClip('video', 'clip-b', '推门近景', 120, 240)],
    },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
  ],
  textClips: [],
  transitions: [],
}

const workbenchDocument = { version: 1, title: '底部带布局验收片', updatedAt: 1, contentJson: { type: 'doc', content: [] } }
const generationCanvas = { nodes: [], edges: [], selectedNodeIds: [], groups: [] }
const payload = { workbenchDocument, timeline, generationCanvas, storyboardPlan: null, storyboardPlanCommitted: false }
const project = {
  id: projectId,
  name: '底部带布局验收片',
  version: 2,
  createdAt: 1,
  updatedAt: 1,
  savedAt: 1,
  revision: 1,
  lastKnownRootPath: projectRoot,
  workbenchDocument,
  timeline,
  generationCanvas,
  payload,
}
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project, null, 2))
fs.writeFileSync(path.join(projectManifestDir, 'project.json'), JSON.stringify(project, null, 2))

const launched = await launchNomiApp({
  name: 'layout-timeline-panel-span',
  userDataDir,
  settingsDir,
  projectsDir,
  capabilityDir,
  timeout: 300_000,
})
const { app } = launched
let win = launched.win
win.on('console', (message) => {
  if (message.type() === 'error') console.log(`[renderer:error] ${message.text()}`)
})
win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))

async function resize(width, height) {
  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate(
    (windowRef, bounds) => {
      windowRef.setBounds({ x: 0, y: 0, ...bounds })
      windowRef.center()
    },
    { width, height },
  )
  await win.waitForTimeout(300)
}

/**
 * 量生成面外壳三件（画布 / 助手面板 / 底部带）与工作区容器的真实几何关系。
 *
 * 两个阳性对照，缺一这份量具就可能恒真：
 *   · `selfCheck.covers` —— 「这个点被这块矩形盖住了吗」判据必须把自己中心判成 true；
 *   · `selfCheck.rejects` —— 同一个判据必须把工作区**外面**一个点判成 false。
 * 两条都过，后面「右下角被底部带盖住」才是一句有内容的话（同 timeline-toolbar-row 的写法）。
 *
 * 助手面板按 DOM 包含关系限定在生成面那一棵里：生成面与剪辑面是 keep-alive 同时挂载的，
 * `[data-assistant-pane]` 全窗有两个，不限定就会量到隐藏的那一个（有 DOM 没几何）。
 */
async function measureShellGeometry(win) {
  return win.evaluate(() => {
    const section = document.querySelector('.workbench-generation')
    if (!section) return null
    const box = (element) => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, w: rect.width, h: rect.height }
    }
    const covers = (rect, point) => Boolean(rect)
      && point.x >= rect.left - 0.5 && point.x <= rect.right + 0.5
      && point.y >= rect.top - 0.5 && point.y <= rect.bottom + 0.5
    const sectionBox = box(section)
    const canvas = box(section.querySelector('.workbench-generation__canvas'))
    const surface = box(section.querySelector('.workbench-generation__surface'))
    // 停靠态与收起态是两种几何：收起时 AssistantPane 改成 `absolute inset-0` 的浮层
    // （AssistantPane.tsx），而它的定位祖先就是整个工作区 —— 那时它的矩形等于工作区，
    // 拿它判「面板收没收起」永远判不出来。真相源是工作区自己声明的 data-ai-layout。
    const aiLayout = section.getAttribute('data-ai-layout')
    const workspaceStyle = getComputedStyle(section)
    const assistantWidth = Number.parseFloat(workspaceStyle.getPropertyValue('--generation-assistant-width'))
    const targetAssistantWidth = Number.parseFloat(workspaceStyle.getPropertyValue('--generation-assistant-target-width'))
    const assistantRaw = box(section.querySelector('[data-assistant-pane]'))
    // 底部停靠区名单本身也是证据：漏一块 / 多一块都会让让位算法算出奇怪的位置。
    const bottomDocks = Array.from(section.querySelectorAll('[data-canvas-bottom-dock]')).map((element) => ({
      cls: String(element.className || '').split(/\s+/).filter(Boolean).slice(0, 2).join('.'),
      avoider: element.hasAttribute('data-bottom-dock-avoids'),
      ...box(element),
    }))
    const assistant = aiLayout === 'sidebar' ? assistantRaw : null
    const timelineHost = box(section.querySelector('.workbench-generation__timeline'))
    const timelinePanel = box(section.querySelector('.workbench-generation__timeline .workbench-timeline'))
    const appBarRight = box(document.querySelector('[data-shell-topbar] [role="toolbar"]'))
    // 收起态的 Nomi（NomiEntryTopbar 板 2026-11-22：顶栏最右那颗入口，没按下；内容区里不再有小球）与收起态的时间轴窄条。
    const collapsedDock = box(document.querySelector('[data-shell-topbar] [data-shell-nomi-entry][aria-pressed="false"]'))
    const timelinePill = box(section.querySelector('[data-timeline-strip]'))
    const tracks = section.querySelector('.workbench-generation__timeline .workbench-timeline__tracks')
    const trackRows = {}
    for (const id of ['imageTrack', 'videoTrack']) {
      trackRows[id] = box(section.querySelector(`.workbench-generation__timeline [data-track-id="${id}"]`))
    }
    const trackStyle = tracks && getComputedStyle(tracks)
    const geometry = tracks && {
      dpr: window.devicePixelRatio,
      client: [tracks.clientWidth, tracks.clientHeight],
      scroll: [tracks.scrollWidth, tracks.scrollHeight],
      reservedY: tracks.offsetHeight - tracks.clientHeight
        - Number.parseFloat(trackStyle.borderTopWidth) - Number.parseFloat(trackStyle.borderBottomWidth),
      scrollbarWidth: trackStyle.scrollbarWidth,
      scrollbarColor: trackStyle.scrollbarColor,
    }
    // 右下角与右上角的探针点：贴着工作区边界往里 4px，不取角点本身（边框那一像素不算内容）。
    const bottomRight = { x: sectionBox.right - 4, y: sectionBox.bottom - 4 }
    const bottomLeft = { x: sectionBox.left + 4, y: sectionBox.bottom - 4 }
    const parts = [surface, assistant, timelineHost].filter(Boolean)
    const coveredBy = (point) => parts.some((rect) => covers(rect, point))
    const intersects = (a, b) => Boolean(a && b) && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight },
      aiLayout,
      section: sectionBox,
      canvas,
      surface,
      assistant,
      assistantWidth,
      targetAssistantWidth,
      timelineHost,
      timelinePanel,
      appBarRight,
      trackGeometry: geometry,
      trackRows,
      tracksViewport: tracks
        ? { top: tracks.getBoundingClientRect().top, bottom: tracks.getBoundingClientRect().top + tracks.clientHeight, scrollTop: tracks.scrollTop }
        : null,
      bottomRightCovered: coveredBy(bottomRight),
      bottomRightInTimeline: covers(timelineHost, bottomRight),
      bottomLeftInTimeline: covers(timelineHost, bottomLeft),
      assistantRaw,
      bottomDocks,
      collapsedDock,
      timelinePill,
      appBarOverlapsAssistant: intersects(appBarRight, assistant),
      appBarOverlapsTimeline: intersects(appBarRight, timelineHost),
      // 09-13 的另一半：收起 Nomi 后那条输入条压住底部带 / 压住时间轴胶囊。
      dockOverlapsTimelineBand: intersects(collapsedDock, timelineHost),
      dockOverlapsTimelinePill: intersects(collapsedDock, timelinePill),
      selfCheck: {
        covers: covers(sectionBox, { x: (sectionBox.left + sectionBox.right) / 2, y: (sectionBox.top + sectionBox.bottom) / 2 }),
        rejects: covers(sectionBox, { x: sectionBox.left - 40, y: sectionBox.top - 40 }),
        intersectsSelf: intersects(sectionBox, sectionBox),
      },
    }
  })
}

/** 每一态都先过阳性对照，再谈那一态的结论。 */
function assertInstrumentsAlive(geometry, state) {
  expect(geometry, `${state}：量不到生成面外壳几何`).not.toBeNull()
  expect(geometry.selfCheck.covers, `${state}：覆盖判据把自己的中心判成没盖住（量具坏了）`).toBe(true)
  expect(geometry.selfCheck.rejects, `${state}：覆盖判据把工作区外的点判成盖住了（量具恒真）`).toBe(false)
  expect(geometry.selfCheck.intersectsSelf, `${state}：相交判据自身失效`).toBe(true)
  expect(geometry.section.w, `${state}：工作区没有可见宽度`).toBeGreaterThan(400)
}

/** 展开态共有的三条结论：横贯 / 面板被顶上去 / 右下角不空。 */
function assertBottomBandSpans(geometry, state) {
  expect(
    Math.abs(geometry.timelineHost.w - geometry.section.w) <= 1,
    `${state}：底部带没有横贯工作区（timeline.w=${geometry.timelineHost.w} section.w=${geometry.section.w}）`,
  ).toBe(true)
  expect(
    Math.abs(geometry.timelineHost.right - geometry.section.right) <= 1,
    `${state}：底部带右缘没顶到工作区右缘（timeline.right=${geometry.timelineHost.right} section.right=${geometry.section.right}）`,
  ).toBe(true)
  expect(
    Math.abs(geometry.viewport.w - geometry.timelineHost.right - EXPECTED_SHELL_GUTTER) <= 1,
    `${state}：底部带右缘离窗口应留 ${EXPECTED_SHELL_GUTTER}px（timeline.right=${geometry.timelineHost.right} viewport=${geometry.viewport.w}）`,
  ).toBe(true)
  expect(geometry.bottomRightInTimeline, `${state}：工作区右下角那一块不是底部带（就是用户说的「缺了一大块」）`).toBe(true)
  expect(geometry.bottomLeftInTimeline, `${state}：工作区左下角那一块不是底部带`).toBe(true)
  expect(geometry.bottomRightCovered, `${state}：右下角没有任何一块外壳盖住`).toBe(true)
  expect(geometry.appBarOverlapsTimeline, `${state}：顶栏右侧功能区与底部带相交`).toBe(false)
}

function logTracks(label, sample) {
  const { viewport, timelineHost, timelinePanel, trackRows, tracksViewport, trackGeometry } = sample
  console.log('[轨道视口]', label, JSON.stringify({
    platform: process.platform, viewport, timelineHost, timelinePanel, trackRows, tracksViewport, trackGeometry,
  }))
}

function assertFullTracks(sample, label) {
  expect(sample.tracksViewport, label + ' 轨道视口').not.toBeNull()
  expect(sample.timelineHost.h, label + ' 默认展开高度').toBe(EXPECTED_DEFAULT_HEIGHT)
  for (const [id, height] of [['imageTrack', 44], ['videoTrack', 84]]) {
    const row = sample.trackRows[id]
    expect(row, label + ' ' + id + ' 未渲染').not.toBeNull()
    expect(row.h, label + ' ' + id + ' 行高').toBe(height)
    expect(row.top, label + ' ' + id + ' 顶边').toBeGreaterThanOrEqual(sample.tracksViewport.top)
    expect(Math.min(row.bottom, sample.tracksViewport.bottom) - row.top, label + ' ' + id + ' 可见高度')
      .toBeGreaterThanOrEqual(height)
  }
  expect(sample.tracksViewport.scrollTop, label + ' 初始滚动量').toBe(0)
}

/** 收着的 Nomi 入口住在顶栏里（NomiEntryTopbar 板），所以它的矩形必须整个在画布那一格之上——落进内容区就是挂错了层。 */
function entryAboveCanvas(geometry) {
  const entry = geometry.collapsedDock
  const canvas = geometry.canvas
  return Boolean(entry && canvas) && entry.bottom <= canvas.top + 0.5
}

try {
  await win.evaluate(() => {
    localStorage.setItem('nomi-color-scheme', 'light')
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) {
      localStorage.setItem(key, 'seen')
    }
  })
  await win.reload()
  await resize(WINDOW.width, WINDOW.height)

  const projectCard = win.locator('[data-project-card="true"]').filter({ hasText: '底部带布局验收片' }).first()
  await expect(projectCard, '夹具项目卡没出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await projectCard.hover()
  await clickOrFail(projectCard.getByRole('button', { name: /继续创作/ }).first(), '打开底部带布局验收片')
  await expect
    .poll(() => app.windows().some((candidate) => /[?&]projectId=/.test(candidate.url())), {
      message: '项目窗口没打开',
      timeout: DEFAULT_TIMEOUT_MS,
    })
    .toBe(true)
  win = app.windows().find((candidate) => /[?&]projectId=/.test(candidate.url())) ?? win
  await win.waitForLoadState('domcontentloaded')
  await resize(WINDOW.width, WINDOW.height)

  await switchWorkspace(win, 'generation', '进入生成画布')
  // 生成页的 Agent 默认是小球：这条走查量的是「停靠」那一态，先叫出来并停靠（形态三选一见 _shell.mjs）。
  await ensureAgentPanelOpen(win, '叫出 Agent 并停靠', { form: 'dock' })

  const panel = win.locator('.workbench-generation__timeline .workbench-timeline').first()
  const capsule = win.locator('[data-timeline-strip]')
  const assistantPane = win.locator('.workbench-generation [data-assistant-pane]').first()

  // ① 只开面板（时间轴默认收起）：面板拿满内容行，底部带不占高度。
  await expect(assistantPane, '① Nomi 面板没停靠').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(capsule, '① 折叠态底部把手没出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect.poll(async () => {
    const probe = await measureShellGeometry(win)
    return Math.abs(probe.assistantWidth - probe.targetAssistantWidth)
  }, { message: '① 停靠的助手列宽应到达目标，才记录仅助手展开的基线' }).toBeLessThanOrEqual(1)
  const panelOnly = await measureShellGeometry(win)
  assertInstrumentsAlive(panelOnly, '① 只开面板')
  expect(panelOnly.timelineHost.h, '① 时间轴收起时底部带不该占高度').toBeLessThanOrEqual(1)
  expect(
    Math.abs(panelOnly.assistant.bottom - panelOnly.section.bottom) <= 2,
    `① 时间轴收起时面板应当一路到底（assistant.bottom=${panelOnly.assistant.bottom} section.bottom=${panelOnly.section.bottom}）`,
  ).toBe(true)
  expect(panelOnly.appBarOverlapsAssistant, '① 顶栏右侧功能区被 Nomi 面板压住').toBe(false)
  expect(panelOnly.bottomRightCovered, '① 右下角没有任何一块外壳盖住').toBe(true)
  await screenshotSettled(win, { path: path.join(shotsDir, '01-panel-only.png') })

  // ③ 两个都开（用户报错的那一态）：从画布底部把时间轴叫出来。
  await clickOrFail(capsule, '展开时间轴')
  await expect(panel, '时间轴面板没展开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const both = await measureShellGeometry(win)
  assertInstrumentsAlive(both, '③ 两个都开')
  assertBottomBandSpans(both, '③ 两个都开')
  expect(
    both.assistant.bottom <= both.timelineHost.top + 1,
    `③ 面板没被底部带顶上去（assistant.bottom=${both.assistant.bottom} timeline.top=${both.timelineHost.top}）`,
  ).toBe(true)
  expect(
    Math.abs(both.canvas.bottom - both.timelineHost.top) <= 2,
    `③ 画布底边应当与底部带顶边贴合（canvas.bottom=${both.canvas.bottom} timeline.top=${both.timelineHost.top}）`,
  ).toBe(true)
  expect(both.appBarOverlapsAssistant, '③ 顶栏右侧功能区被 Nomi 面板压住').toBe(false)
  // 三块的面积之和 ≈ 工作区面积：没有第四块、也没有空格子。
  const areaOf = (rect) => rect.w * rect.h
  const union = areaOf(both.canvas) + areaOf(both.assistant) + areaOf(both.timelineHost)
  expect(
    Math.abs(union - areaOf(both.section)) / areaOf(both.section) < 0.01,
    `③ 画布+面板+底部带没覆盖满工作区（并集 ${Math.round(union)} vs 工作区 ${Math.round(areaOf(both.section))}）`,
  ).toBe(true)
  console.log('[几何证据] 两个都开', JSON.stringify({ section: both.section, canvas: both.canvas, assistant: both.assistant, timeline: both.timelineHost }))
  await screenshotSettled(win, { path: path.join(shotsDir, '03-both-open.png') })

  // ③b 贴着内容高：刚展开、一次都没拖过，标尺、图片、画面整行都看得见。转场压在接缝上，不单占一行。
  const resizeHandle = win.locator('.workbench-generation__timeline [role="separator"][aria-orientation="horizontal"]').first()
  await expect(resizeHandle, '时间轴拖把手没渲染').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(resizeHandle, `③b 没拖过的展开高度应当贴着内容，是 ${EXPECTED_DEFAULT_HEIGHT}`).toHaveAttribute(
    'aria-valuenow',
    String(EXPECTED_DEFAULT_HEIGHT),
    { timeout: DEFAULT_TIMEOUT_MS },
  )
  // 首次读取和截图后分别验。第二次量到完整行也不能抹掉首次被裁剪的记录。
  const afterShot = await measureShellGeometry(win)
  logTracks('③b 展开即刻', both)
  logTracks('③b 截图后', afterShot)
  assertFullTracks(both, '③b 展开即刻')
  assertFullTracks(afterShot, '③b 截图后')

  // ④ **面板开 + 时间轴收起**：面板内那颗钉住的收起钮点得着，时间轴整块让路，底部胶囊回来。
  //
  // 这一态必须排在「收起 Nomi 面板」**之前**。第一版把它排在 ② 之后，那时面板早就收起了，
  // 于是 04 与 05 拍成了字节完全相同的同一张图（md5 2bad031b…）——态 ④ 根本没被测到，
  // 而四条断言全绿，因为它们在 ⑤ 那个状态下也都成立。顺序本身就是这条走查的一部分。
  const collapseButton = win.locator('.workbench-generation__timeline [data-timeline-collapse]').first()
  await expect(collapseButton, '④ 面板内的收起钮没渲染').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const collapseBox = await collapseButton.boundingBox()
  const tailBox = await win.locator('.workbench-generation__timeline .workbench-timeline__controls-tail').first().boundingBox()
  expect(collapseBox, '④ 收起钮没有可见几何').not.toBeNull()
  expect(tailBox, '④ 行尾固定槽没有可见几何').not.toBeNull()
  expect(
    collapseBox.x >= tailBox.x - 0.5 && collapseBox.x + collapseBox.width <= tailBox.x + tailBox.width + 0.5,
    `④ 收起钮不在钉住的行尾槽里（钮 ${collapseBox.x}..${collapseBox.x + collapseBox.width} 槽 ${tailBox.x}..${tailBox.x + tailBox.width}）`,
  ).toBe(true)
  const bandProof = await proveProbe(panel, '④ 前：展开态时间轴面板在生成画布里（面板仍停靠）')
  await clickOrFail(collapseButton, '④ 点面板内的收起钮')
  await expectAbsent(panel, { provenBy: bandProof, message: '④ 点了收起，时间轴应当整块让路' })
  await expect(capsule, '④ 收起后底部把手应当回来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const panelOpenBandClosed = await measureShellGeometry(win)
  assertInstrumentsAlive(panelOpenBandClosed, '④ 面板开 + 时间轴收起')
  // 这一句是态 ④ 的**身份证**：它必须是停靠态。少了它，04 拍成 05 那张图也照样全绿。
  expect(panelOpenBandClosed.aiLayout, '④ 这一态的 Nomi 面板必须是停靠态（否则拍到的是 ⑤ 那一态）').toBe('sidebar')
  expect(panelOpenBandClosed.assistant, '④ 停靠态的面板应当量得到矩形').not.toBeNull()
  expect(panelOpenBandClosed.collapsedDock, '④ 停靠态不该有浮起的收起坞').toBeNull()
  expect(panelOpenBandClosed.timelineHost.h, '④ 收起后底部带不该再占高度').toBeLessThanOrEqual(1)
  expect(
    Math.abs(panelOpenBandClosed.surface.bottom - panelOpenBandClosed.section.bottom) <= 2,
    `④ 收起后工作面（画布和底边窄条）应一路到底（surface.bottom=${panelOpenBandClosed.surface.bottom} section.bottom=${panelOpenBandClosed.section.bottom}）`,
  ).toBe(true)
  expect(
    Math.abs(panelOpenBandClosed.assistant.bottom - panelOpenBandClosed.section.bottom) <= 2,
    `④ 收起后面板也应当一路到底（assistant.bottom=${panelOpenBandClosed.assistant.bottom} section.bottom=${panelOpenBandClosed.section.bottom}）`,
  ).toBe(true)
  expect(panelOpenBandClosed.bottomRightCovered, '④ 收起后右下角没有任何一块外壳盖住').toBe(true)
  // 收起时间轴应当**回到 ① 那一态**，不是回到一个「差不多」的布局。
  // 这也解释了为什么 01 与 04 两张截图的字节会相同：同一个状态本该长得一模一样。
  // 真正不许相同的是 ④ 与 ⑤（面板可见性不同），下面有字节级对照盯着那一对。
  expect(panelOpenBandClosed.aiLayout, '④ 应当回到 ① 的停靠态').toBe(panelOnly.aiLayout)
  expect(
    Math.abs(panelOpenBandClosed.timelinePill.left - panelOnly.timelinePill.left) <= 1
      && Math.abs(panelOpenBandClosed.assistant.w - panelOnly.assistant.w) <= 1,
    `④ 收起时间轴没回到 ① 那一态（胶囊 ${panelOnly.timelinePill.left}→${panelOpenBandClosed.timelinePill.left}`
      + ` 面板宽 ${panelOnly.assistant.w}→${panelOpenBandClosed.assistant.w}）`,
  ).toBe(true)
  // 停靠态下胶囊也得点得到：这一路的自由间隙里没有收起坞，它该回到接近正中的位置。
  await expectHittable(capsule, '④ 停靠态下的时间轴胶囊')
  console.log('[几何证据] 面板开 + 时间轴收起', JSON.stringify({
    aiLayout: panelOpenBandClosed.aiLayout,
    assistant: panelOpenBandClosed.assistant,
    pill: panelOpenBandClosed.timelinePill,
    docks: panelOpenBandClosed.bottomDocks,
  }))
  await screenshotSettled(win, { path: path.join(shotsDir, '04-timeline-collapsed.png') })

  // 量完 ④ 把时间轴叫回来，好让下一段从「面板开 + 时间轴开」出发。
  await clickOrFail(capsule, '④b 点胶囊把时间轴叫回来，继续量面板收起那一路')
  await expect(panel, '④b 点了胶囊，时间轴应当回来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })

  // ② 只开时间轴：收起 Nomi 面板。底部带的宽度**一像素都不许变**（用户说的「跟着左右变动」）。
  await collapseAgentPanel(win, '收起 Nomi 面板')
  await expect(
    win.locator('.workbench-generation').first(),
    '② Nomi 面板没收起（工作区还声明自己是停靠态）',
  ).toHaveAttribute('data-ai-layout', 'overlay', { timeout: DEFAULT_TIMEOUT_MS })
  // 停靠列宽度走 framer-motion 弹簧（ASSISTANT_LAYOUT_SPRING），属性一翻转时画布还在半路上。
  // 等的是**状态判据**「画布已经拿满工作区宽」，不是一段墙钟。
  await expect
    .poll(async () => {
      const probe = await measureShellGeometry(win)
      return Math.round(probe.section.w - probe.canvas.w)
    }, { message: '② 收起面板后画布没拿满工作区宽（弹簧没安定）', timeout: DEFAULT_TIMEOUT_MS })
    .toBeLessThanOrEqual(1)
  const timelineOnly = await measureShellGeometry(win)
  assertInstrumentsAlive(timelineOnly, '② 只开时间轴')
  assertBottomBandSpans(timelineOnly, '② 只开时间轴')
  expect(
    Math.abs(timelineOnly.timelineHost.w - both.timelineHost.w) <= 1,
    `② 底部带宽度随面板开关变了（开面板 ${both.timelineHost.w} → 收面板 ${timelineOnly.timelineHost.w}）`
      + '：这就是「时间轴跟着右侧面板左右变动遮挡左边」',
  ).toBe(true)
  expect(
    Math.abs(timelineOnly.timelineHost.left - both.timelineHost.left) <= 1,
    `② 底部带左缘随面板开关移动了（${both.timelineHost.left} → ${timelineOnly.timelineHost.left}）`,
  ).toBe(true)
  expect(
    timelineOnly.canvas.w > both.canvas.w + 40,
    `② 收起面板后画布没真的变宽（${both.canvas.w} → ${timelineOnly.canvas.w}），这一段就没测到东西`,
  ).toBe(true)

  // ②b 09-13 的另一半：收起 Nomi 后叫回它的那颗入口**不许压住底部带**。
  // 它住在顶栏里（NomiEntryTopbar 板），所以必须整个在画布那一格之上、离底部带远远的。
  expect(timelineOnly.collapsedDock, '②b 收起态的顶栏 Nomi 入口没渲染——这一段就没测到东西').not.toBeNull()
  expect(
    timelineOnly.collapsedDock.h >= 28 && timelineOnly.collapsedDock.w >= 28,
    `②b 收起态的顶栏 Nomi 入口没有可见几何（${JSON.stringify(timelineOnly.collapsedDock)}）`,
  ).toBe(true)
  console.log('[停靠区名单] 面板收起 + 时间轴开', JSON.stringify(timelineOnly.bottomDocks))
  expect(timelineOnly.dockOverlapsTimelineBand, '②b 收起态的 Nomi 入口压住了底部带（09-13 原症状）').toBe(false)
  expect(entryAboveCanvas(timelineOnly), `②b 入口没在顶栏里（落进了内容区）：${JSON.stringify({ entry: timelineOnly.collapsedDock, canvas: timelineOnly.canvas })}`).toBe(true)
  // 两条轨都点得到：有东西压住轨道时这两句会红。
  for (const id of ['imageTrack', 'videoTrack']) {
    await expectHittable(win.locator(`.workbench-generation__timeline [data-track-id="${id}"]`), `②b ${id} 轨道行`)
  }
  console.log('[几何证据] 面板收起 + 时间轴开', JSON.stringify({ overlay: timelineOnly.assistantRaw, dock: timelineOnly.collapsedDock, band: timelineOnly.timelineHost }))
  await screenshotSettled(win, { path: path.join(shotsDir, '02-timeline-only.png') })

  // ⑤ 两个都收起（09-13 的另一半）：底边窄条是叫回时间轴的唯一入口，必须**看得见 + 点得到**。
  //    10-08 外壳重设计：窄条是工作面底边的一行（画布之下）；收着的 Nomi 入口在顶栏（NomiEntryTopbar 板）——两者分属上下两头，结构上叠不到一起。
  const bandProof2 = await proveProbe(panel, '⑤ 前：面板已收起、时间轴仍展开')
  await clickOrFail(
    win.locator('.workbench-generation__timeline [data-timeline-collapse]').first(),
    '⑤ 面板收起态下再把时间轴收起',
  )
  await expectAbsent(panel, { provenBy: bandProof2, message: '⑤ 点了收起，时间轴应当整块让路' })
  await expect(capsule, '⑤ 收起后底部把手应当回来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const collapsed = await measureShellGeometry(win)
  assertInstrumentsAlive(collapsed, '⑤ 两个都收起')
  // ⑤ 的身份证 + 与 ④ 的**对照**：两态的面板可见性必须不同，否则 04/05 又会是同一张图。
  expect(collapsed.aiLayout, '⑤ 这一态的 Nomi 面板必须是收起态').toBe('overlay')
  expect(
    collapsed.aiLayout !== panelOpenBandClosed.aiLayout,
    `④ 与 ⑤ 的面板可见性相同（都是 ${collapsed.aiLayout}）——两张截图会拍成同一个状态`,
  ).toBe(true)
  expect(collapsed.timelineHost.h, '⑤ 收起后底部带不该再占高度').toBeLessThanOrEqual(1)
  expect(collapsed.bottomRightCovered, '⑤ 右下角没有任何一块外壳盖住').toBe(true)
  expect(collapsed.timelinePill, '⑤ 收起态胶囊没渲染').not.toBeNull()
  expect(collapsed.collapsedDock, '⑤ 收起态的顶栏 Nomi 入口没渲染——避让对象不在场，这一段就没测到东西').not.toBeNull()
  expect(
    collapsed.dockOverlapsTimelinePill,
    `⑤ 时间轴窄条与 Nomi 入口相交（窄条 ${JSON.stringify(collapsed.timelinePill)} 入口 ${JSON.stringify(collapsed.collapsedDock)}）`,
  ).toBe(false)
  expect(entryAboveCanvas(collapsed), `⑤ 入口没在顶栏里：${JSON.stringify({ entry: collapsed.collapsedDock, canvas: collapsed.canvas })}`).toBe(true)
  // 「不相交」还不够：它可能被别的浮层盖住。用真实 elementFromPoint 判它自己在最上面。
  const pillHit = await expectHittable(capsule, '⑤ 收起态时间轴胶囊')
  console.log('[几何证据] 两个都收起', JSON.stringify({ pill: collapsed.timelinePill, dock: collapsed.collapsedDock, pillHit }))
  await screenshotSettled(win, { path: path.join(shotsDir, '05-both-collapsed-pill-reachable.png') })

  // 字节级对照：④ 与 ⑤ 的截图必须不同。
  // aiLayout 那条断言守的是「状态对不对」，这一条守的是「拍到的是不是那个状态」——
  // 第一版正是两张 png 的 md5 完全相同（2bad031b…）而所有断言全绿，因为它们在 ⑤ 下也成立。
  const shotDigest = (name) => crypto.createHash('md5').update(fs.readFileSync(path.join(shotsDir, name))).digest('hex')
  const digest04 = shotDigest('04-timeline-collapsed.png')
  const digest05 = shotDigest('05-both-collapsed-pill-reachable.png')
  console.log('[截图对照] 04 vs 05', JSON.stringify({ digest04, digest05 }))
  expect(
    digest04 !== digest05,
    `④ 与 ⑤ 拍成了字节完全相同的同一张图（md5 ${digest04}）——其中一态没被真的走到`,
  ).toBe(true)

  // ⑤b 真的点它，时间轴回来 —— 这才是用户原话「本来我记得可以收回」的那个闭环。
  const capsuleProof = await proveProbe(capsule, '两个都收起时画布底部的时间轴胶囊')
  await clickOrFail(capsule, '⑤b 点胶囊叫回时间轴')
  await expect(panel, '⑤b 点了胶囊，时间轴应当回来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expectAbsent(capsule, { provenBy: capsuleProof, message: '⑤b 时间轴回来后胶囊应当让位' })
  const reopened = await measureShellGeometry(win)
  assertInstrumentsAlive(reopened, '⑤b 叫回时间轴')
  assertBottomBandSpans(reopened, '⑤b 叫回时间轴')
  expect(reopened.dockOverlapsTimelineBand, '⑤b 叫回时间轴后 Nomi 输入条又压住底部带了').toBe(false)
  await screenshotSettled(win, { path: path.join(shotsDir, '06-timeline-recovered.png') })
  const recovered = await measureShellGeometry(win)
  logTracks('⑤b 重新展开', recovered)
  assertFullTracks(recovered, '⑤b 重新展开')

  console.log(`layout timeline/panel span walkthrough passed; screenshots: ${shotsDir}`)
} finally {
  await app.close().catch(() => undefined)
}
