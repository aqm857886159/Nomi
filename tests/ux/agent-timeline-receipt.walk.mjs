#!/usr/bin/env node
import { makeTempDir } from '../../scripts/_test-temp.mjs'
// 真实用户任务（R13）：**让 Agent 改时间轴——话说完就改好，改了什么看得见，一下撤得回。**
//
// 2026-09-12 用户实录：模型说「请在确认卡中批准」而槽里一张卡都没有。2026-12-22 起时间轴改动
// 不再先问，这条走查钉住：① 不出确认卡、改动直接落盘；② 时间轴上高亮、播放头到第一处改动；③ 剪辑页点开看清单，
// 在画布页 / 文稿页也能「查看」跳过去、「撤销」退回；④ 导出照旧先问（量确认卡的那把尺子是好的）。
// 「撤销」只留一处：聊天收起时弹提示，回执看得见就不弹；撤掉后那一行留着写「已撤销」，跟着 ⌘Z / ⌘⇧Z 变。
//
// 零额度：文本模型是本机 loopback fixture，无生成、无解码、隔离 profile。
// Run: pnpm run build && node tests/ux/agent-timeline-receipt.walk.mjs
// 换语言 / 主题：WALK_LOCALE=en WALK_THEME=dark node tests/ux/agent-timeline-receipt.walk.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, expect, expectAbsent, expectVisibleText, proveProbe, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { collapseAgentPanel, ensureAgentPanelOpen } from './_shell.mjs'
import { putRealFilm, shownPictures } from './_timelineRealFilm.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  APPROVAL_CARD, CANVAS_PANEL, COMPOSER_INPUT, COMPOSER_SEND, CREATION_PANEL, PREVIEW_PANEL, TOOL_RECEIPT, V4_FLOW,
  chooseAssistantModel, closeSpendCard, hasToolResult, recorded,
} from './agent-runtime-walk-support.mjs'

const locale = process.env.WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const theme = process.env.WALK_THEME === 'dark' ? 'dark' : 'light'
const shotsDir = path.join(repoRoot, 'tests/ux/shots/agent-timeline-receipt', `${locale}-${theme}`)
fs.rmSync(shotsDir, { recursive: true, force: true })
fs.mkdirSync(shotsDir, { recursive: true })

const root = makeTempDir('nomi-agent-timeline-receipt-')
const userDataDir = path.join(root, 'user-data')
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const capabilityDir = path.join(root, 'capability')
for (const dir of [userDataDir, settingsDir, projectsDir, capabilityDir]) fs.mkdirSync(dir, { recursive: true })

const projectId = 'agent-timeline-receipt-walk'
const projectName = 'Agent 剪辑回执与卡一致'
const projectRoot = path.join(projectsDir, projectId)
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })

const SPLIT_CLIP = 'clip-long'
const media = putRealFilm(projectId, projectRoot, 240)
const timeline = {
  version: 1, fps: 30, scale: 1.5, playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
    {
      id: 'videoTrack', type: 'video', label: '视频轨',
      clips: [{ id: SPLIT_CLIP, type: 'video', sourceNodeId: 'node-long', label: '一整条长镜头', url: media.url('long.mp4'), startFrame: 0, endFrame: 240, frameCount: 450, offsetStartFrame: 0, offsetEndFrame: 210 }],
    },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [media.music] },
  ],
  textClips: [],
  transitions: [],
}

const workbenchDocument = { version: 1, title: projectName, updatedAt: 1, contentJson: { type: 'doc', content: [] } }
const generationCanvas = { nodes: [], edges: [], selectedNodeIds: [], groups: [] }
const payload = { workbenchDocument, timeline, generationCanvas, storyboardPlan: null, storyboardPlanCommitted: false }
const project = {
  id: projectId, name: projectName, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1,
  lastKnownRootPath: projectRoot, workbenchDocument, timeline, generationCanvas, payload,
}
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project, null, 2))
fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), JSON.stringify(project, null, 2))

function toolResultText(body, toolCallId) {
  const message = (body.messages ?? []).find((entry) => entry.role === 'tool' && entry.tool_call_id === toolCallId)
  return typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '')
}

/** 导出要的是刚读到的那个 revision，不是猜一个。 */
function revisionFromToolResult(body, toolCallId) {
  const text = toolResultText(body, toolCallId)
  const match = /"revision"\s*:\s*"([^"]+)"/.exec(text)
  if (!match) throw new Error(`read_timeline result carried no revision: ${text.slice(0, 400)}`)
  return match[1]
}

async function persistedVideoClips() {
  const record = await win.evaluate((id) => window.nomiDesktop.projects.readAsync(id), projectId)
  const state = record?.payload?.timeline ?? record?.timeline ?? { tracks: [] }
  return (state.tracks ?? []).flatMap((track) => track.clips ?? []).filter((clip) => clip.type === 'video')
}

async function persistedTextClips() {
  const record = await win.evaluate((id) => window.nomiDesktop.projects.readAsync(id), projectId)
  return (record?.payload?.timeline ?? record?.timeline)?.textClips ?? []
}

const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir })
const launched = await launchNomiApp({
  name: 'agent-timeline-receipt', userDataDir, settingsDir, projectsDir, capabilityDir, timeout: 300_000,
  env: { NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '', NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_DISABLE_AUTO_UPDATE: '1' },
  args: ['--no-proxy-server'],
})
const { app } = launched
let win = launched.win
// 不设 `setDefaultTimeout`：Playwright 的默认动作超时本来就是 30s，写一遍只是多一个私有墙钟常量
// （`check:test-waits` 的 station-fixed-timeout 正是在数它）。所有等待都带自己的判据与超时。
win.on('console', (message) => { if (message.type() === 'error') console.log(`[renderer:error] ${message.text()}`) })
win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))

async function resize(width, height) {
  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate((windowRef, bounds) => { windowRef.setBounds({ x: 0, y: 0, ...bounds }); windowRef.center() }, { width, height })
  await win.waitForTimeout(300)
}

const PROMPT = '把这条长镜头从中间劈成两半'
const READ_ID = 'receipt-read-1'
const EDIT_ID = 'receipt-edit-1'
const DONE = 'WALK_SPLIT_DONE：已经按你说的劈开了。'
const EXPORT_PROMPT = '导出成 1080p'
const EXPORT_ID = 'receipt-export-1'
const MANY_PROMPT = '分两批给它加十二条字幕'
const AWAY_PROMPT = '先帮我在正中间切一刀'
const AWAY_READ_ID = 'away-read-1'
const AWAY_EDIT_ID = 'away-edit-1'
const AWAY_DONE = 'WALK_AWAY_DONE'
const TOAST_TEXT = uiText(locale, 'agentResident.timelineAppliedReceipt')
const UNDO_TEXT = uiText(locale, 'common.undo')
const UNDONE_TEXT = uiText(locale, 'agentPanelV4.receiptUndone')
const undoChanges = count => uiTextWith(locale, 'agentPanelV4.undoChanges', { count })
const HINT_TEXT = uiText(locale, 'agentPanelV4.capErrUndoStaleRevisionHint')
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let failure
try {
  await win.evaluate(({ locale, theme }) => {
    localStorage.setItem('nomi:locale:v1', locale)
    localStorage.setItem('nomi-color-scheme', theme)
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
  }, { locale, theme })
  await win.reload({ waitUntil: 'domcontentloaded' })
  await resize(1440, 920)

  const projectCard = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
  await expect(projectCard, '固化的验收项目卡未出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await projectCard.hover()
  await clickOrFail(projectCard.getByRole('button', { name: /继续创作|Continue/ }).first(), `打开${projectName}`)
  await expect.poll(() => app.windows().some((candidate) => /[?&]projectId=/.test(candidate.url())),
    { message: '项目窗口未打开', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  win = app.windows().find((candidate) => /[?&]projectId=/.test(candidate.url())) ?? win
  await win.waitForLoadState('domcontentloaded')
  await resize(1440, 920)
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进入预览')

  const timelinePanel = win.locator('.workbench-preview .workbench-timeline').first()
  await expect(timelinePanel, '预览时间轴未出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const agent = win.locator(PREVIEW_PANEL)
  // 收起态叫回 Nomi 的唯一入口是顶栏最右那颗 Nomi 入口（NomiEntryTopbar 板，2026-11-22 取代内容区右下的小球）。
  const ball = win.locator('[data-shell-topbar] [data-shell-nomi-entry][aria-pressed="false"]')
  if (await ball.count()) await clickOrFail(ball.first(), '点顶栏 Nomi 入口展开 Nomi')
  await expect(agent, '剪辑面常驻 Agent 未挂载').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, PREVIEW_PANEL)

  const clip = timelinePanel.locator('[data-testid="timeline-clip"]').filter({ hasText: '一整条长镜头' }).first()
  await expect(clip, '要被劈开的那一条没渲染出来').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await clip.click()

  // ⓪ 聊天收起时改完：回执看不见，弹带「撤销」的提示。
  const input = agent.locator(COMPOSER_INPUT)
  const awayRead = fixture.expectText({
    label: 'away turn reads the timeline',
    match: (body) => flattenRequestText(body).includes(AWAY_PROMPT) && !hasToolResult(body, AWAY_READ_ID),
    reply: { type: 'tool', id: AWAY_READ_ID, name: 'read_timeline', args: {} },
  })
  const awayEdit = fixture.expectText({
    label: 'away turn asks to split',
    match: (body) => hasToolResult(body, AWAY_READ_ID) && !hasToolResult(body, AWAY_EDIT_ID),
    reply: { type: 'hold' },
  })
  const awaySettled = fixture.expectText({
    label: 'away turn gets the applied result',
    match: (body) => hasToolResult(body, AWAY_EDIT_ID),
    reply: { type: 'text', text: AWAY_DONE },
  })
  await input.fill(AWAY_PROMPT)
  await clickOrFail(agent.locator(COMPOSER_SEND), `发送剪辑指令：${AWAY_PROMPT}`)
  await recorded(awayRead.received, 'away read')
  await recorded(awayEdit.received, 'away edit')
  await collapseAgentPanel(win, '收起聊天')
  awayEdit.release({
    type: 'tool', id: AWAY_EDIT_ID, name: 'split_clips',
    args: { splits: [{ clipId: SPLIT_CLIP, atFrame: 120 }] },
  })
  await recorded(awaySettled.received, 'away result')
  const toast = win.locator('.mantine-Notifications-root').filter({ hasText: TOAST_TEXT }).first()
  await expect(toast, '聊天收起时必须弹提示').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const toastProof = await proveProbe(toast, '聊天收起时改完会弹提示')
  await screenshotSettled(win, { path: path.join(shotsDir, '00-collapsed-toast.png') })
  await clickOrFail(toast.getByRole('button', { name: UNDO_TEXT }).first(), '提示上的撤销')
  await expect.poll(async () => (await persistedVideoClips()).length, { message: '提示能撤回', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  await ensureAgentPanelOpen(win, '撤完叫回 Nomi')
  // 那一段还选着，右边是它的属性：底下那一问一答写「已撤销」；点「×」回到对话，整行回执也写已撤销。
  const backToChat = async () => {
    await clickOrFail(agent.locator('[data-inspector-close]'), '点「×」回到对话')
    await expect(win.locator('#editing-surface-assistant'), '右边换回对话').toHaveAttribute('data-editing-side', 'chat')
  }
  // 属性出现时，完整对话仍挂在隐藏层。两处的相同回执要分别在看得见的地方验。
  const recent = agent.locator('[data-v4-last-exchange]')
  const flow = agent.locator(V4_FLOW)
  const recentUndone = recent.locator('[data-v4-changes-undone]')
  await expect(recentUndone, '属性下面写着已撤销').toHaveText(UNDONE_TEXT)
  await expect(recentUndone).toBeVisible()
  await backToChat()
  const undoneRows = flow.locator('[data-v4-changes-undone]')
  await expect(undoneRows, '别处撤掉的，回执那一行也写已撤销').toHaveText([UNDONE_TEXT])
  await expect(undoneRows).toBeVisible()
  await clip.click()

  // 模型这一轮：先读时间轴，再发一次 `split_clips` 分割。
  const readCall = fixture.expectText({
    label: 'the agent reads the live timeline first',
    match: (body) => flattenRequestText(body).includes(PROMPT) && !hasToolResult(body, READ_ID),
    reply: { type: 'tool', id: READ_ID, name: 'read_timeline', args: {} },
  })
  const editCall = fixture.expectText({
    label: 'the agent asks to split the clip',
    match: (body) => hasToolResult(body, READ_ID) && !hasToolResult(body, EDIT_ID),
    reply: { type: 'hold' },
  })
  const settled = fixture.expectText({
    label: 'the applied result returns to the model',
    match: (body) => hasToolResult(body, EDIT_ID),
    reply: { type: 'text', text: DONE },
  })

  await expect(input).toBeVisible()
  await input.fill(PROMPT)
  await clickOrFail(agent.locator(COMPOSER_SEND), `发送剪辑指令：${PROMPT}`)
  const readWire = await recorded(readCall.received, 'read_timeline request')
  expect((readWire.body.tools ?? []).map((tool) => tool.function.name), '剪辑面必须把时间轴读写这一对投影给模型')
    .toEqual(expect.arrayContaining(['read_timeline', 'split_clips', 'undo']))
  await recorded(editCall.received, 'split request')
  editCall.release({
    type: 'tool', id: EDIT_ID, name: 'split_clips',
    args: { splits: [{ clipId: SPLIT_CLIP, atFrame: 120 }] },
  })

  // ① 不问：没人点过任何东西，结果就回到了模型、磁盘也改了（弹了卡会停在这里等）。
  const settledWire = await recorded(settled.received, '应用结果回到模型')
  await expect.poll(async () => (await persistedVideoClips()).length,
    { message: '话说完这一刀就该落盘', timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
  const receipt = toolResultText(settledWire.body, EDIT_ID)
  expect(receipt).toContain('"applied":true')
  expect(receipt).toContain('The timeline edit is applied')
  await expectVisibleText(recent, 'WALK_SPLIT_DONE')

  // ② 属性下能直接撤，完整对话里点开这一轮的清单。更早的回执也能展开，不能误读上一轮。
  const highlight = win.locator('.workbench-preview [data-timeline-plan-preview]')
  const band = highlight.locator('[data-plan-preview-band]').first()
  await expect(band, '改动段要高亮').toBeVisible()
  const bandProof = await proveProbe(band, '改完的时间轴会画出高亮带')
  const recentUndo = recent.locator('[data-v4-changes-undo]')
  await expect(recentUndo, '选着那一段，属性下面就能撤').toBeVisible()
  await expect(recentUndo).toHaveText(undoChanges(1))
  await expectAbsent(toast, { provenBy: toastProof, message: '撤销就在眼前，不另弹提示' })
  await screenshotSettled(win, { path: path.join(shotsDir, '01-preview-applied.png') })
  await backToChat()
  const undo = flow.locator('[data-v4-changes-undo]')
  const rows = flow.locator('[data-v4-changes-row]')
  const currentRow = rows.filter({ has: win.locator('[data-v4-changes-undo]') })
  const openChanges = async count => {
    await expect(currentRow, '本轮改动只给一条可撤销的回执').toHaveCount(1)
    await expect(undo).toBeVisible()
    await expect(undo).toHaveText(undoChanges(count))
    const toggle = currentRow.locator('[data-v4-changes-details-toggle]')
    await expect(toggle).toHaveText(uiText(locale, 'agentPanelV4.viewChanges'))
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await clickOrFail(toggle, '看这一轮改了哪')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const list = currentRow.locator('[data-v4-changes-list]')
    await expect(list).toBeVisible()
    return list
  }
  const splitList = await openChanges(1)
  await expect(splitList.locator('li'), '切点应在原镜头第 4 秒').toHaveText([
    uiTextWith(locale, 'timelineEditor.agentPlan.split', { clip: timeline.tracks[1].clips[0].label, time: '0:04.00' }),
  ])
  await expectAbsent(toast, { provenBy: toastProof, message: '回执看得见就不另弹提示' })

  // ③ 画布页和文稿页：回执照样在，能跳回剪辑面看；撤销一下回到原样。
  const otherReceipt = panel => win.locator(panel).locator(TOOL_RECEIPT).filter({ has: win.locator('[data-v4-receipt-view]') })
  const otherUndo = panel => otherReceipt(panel).getByRole('button', { name: uiText(locale, 'agentPanelV4.undo'), exact: true })
  for (const [mode, name, panel] of [['generation', '02-canvas', CANVAS_PANEL], ['creation', '03-creation', CREATION_PANEL]]) {
    await clickOrFail(win.locator(`nav.nomi-stepper [data-mode="${mode}"]`).first(), `切到 ${mode}`)
    await ensureAgentPanelOpen(win, `${mode} 页叫出 Nomi`)
    const here = otherReceipt(panel).locator('[data-v4-receipt-view]')
    await expect(here, `${mode} 页的回执要能跳过去看`).toBeVisible()
    await expect(here).toHaveText(uiText(locale, 'agentResident.timelineEditView'))
    await expect(otherUndo(panel)).toBeVisible()
    await screenshotSettled(win, { path: path.join(shotsDir, `${name}-receipt.png`) })
    await clickOrFail(here, '查看')
    await expect(highlight.locator('[data-plan-preview-band]').first(), '跳回剪辑面，高亮还在').toBeVisible()
    await expect(clip, '定位到切开的第一段').toHaveAttribute('data-selected', 'true')
    await expect(recentUndo, '跳过去就选着改过的那段，属性下面还能撤').toBeVisible()
    await expect(recentUndo).toHaveText(undoChanges(1))
  }
  await backToChat()
  const rowUndoProof = await proveProbe(undo, '撤销前回执行上有撤销钮')
  // 创作者自己又改了一下（在时间轴上删掉后半段）：撤销钮还在，点了不替他退，带他回时间轴。
  await win.locator('.workbench-preview .workbench-timeline [data-testid="timeline-clip"]').filter({ hasText: '一整条长镜头' }).last().click()
  await win.keyboard.press('Delete')
  await expect.poll(async () => (await persistedVideoClips()).length, { message: '手改落盘', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  // 停在聊天输入框里、人在文稿页时点。
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="creation"]').first(), '切到文稿页')
  await ensureAgentPanelOpen(win, '文稿页叫出 Nomi')
  await win.locator(`${COMPOSER_INPUT}:visible`).first().click()
  const hint = win.locator('[data-v4-receipt-undo-hint]:visible')
  await clickOrFail(otherUndo(CREATION_PANEL), '手改后点文稿页回执里的撤销')
  await expect(hint, '手改后点撤销要说清怎么退').toHaveText(HINT_TEXT, { timeout: DEFAULT_TIMEOUT_MS })
  const hintProof = await proveProbe(hint.first(), '手改后那句话出现过')
  await expect(timelinePanel, '键盘焦点交给时间轴').toBeFocused()
  expect((await persistedVideoClips()).length, '手改一帧不动').toBe(1)
  await screenshotSettled(win, { path: path.join(shotsDir, '04a-hand-edited.png') })
  await win.keyboard.press(`${MOD}+z`)
  await expect.poll(async () => (await persistedVideoClips()).length, { message: '⌘Z 先退自己那步', timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
  await expectAbsent(hint, { provenBy: hintProof, message: '能直接退了，那句话收起来' })
  // 在聊天里打过字、再点一下时间轴上的片段：接着按键就是时间轴的。
  const chat = win.locator(`${COMPOSER_INPUT}:visible`).first()
  await chat.click()
  await expect(chat, '点片段前，键盘确实在聊天输入框').toBeFocused()
  await clip.click()
  await expect(clip).toHaveAttribute('data-selected', 'true')
  // Pointer capture releases the outside input. The panel itself need not take DOM focus.
  await expect.poll(() => timelinePanel.evaluate(panel =>
    document.activeElement === document.body || panel.contains(document.activeElement)),
  { message: '点时间轴后焦点不留在聊天输入框' }).toBe(true)
  const playhead = timelinePanel.locator('[data-timeline-playhead]')
  const position = () => playhead.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).m41)
  const beforeStep = await position()
  const forward = beforeStep === 0
  await win.keyboard.press(forward ? 'ArrowRight' : 'ArrowLeft')
  await expect.poll(position, { message: '方向键应移动播放头' }).not.toBe(beforeStep)
  await win.keyboard.press(forward ? 'ArrowLeft' : 'ArrowRight')
  await expect.poll(position, { message: '反向一步回到原位' }).toBe(beforeStep)
  await backToChat()
  await clickOrFail(undo, '回执里的撤销')
  await expect.poll(async () => (await persistedVideoClips()).length, { message: '一下撤回', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  await expectAbsent(band, { provenBy: bandProof, message: '撤掉以后不该再标着' })
  await expect(undoneRows, '撤掉的那一行留在原处写已撤销').toHaveText([UNDONE_TEXT, UNDONE_TEXT])
  await expect(undoneRows.last()).toBeVisible()
  await expectAbsent(undo, { provenBy: rowUndoProof, message: '两轮都已撤销，完整对话里不留可点的撤销' })
  await screenshotSettled(win, { path: path.join(shotsDir, '04-undone.png') })
  // ⌘⇧Z 重做回来、⌘Z 再退掉：那一行跟着撤销历史变。
  await win.keyboard.press(`${MOD}+Shift+z`)
  await expect.poll(async () => (await persistedVideoClips()).length, { message: '重做', timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
  await expect(undoneRows).toHaveCount(1)
  await expect(undo, '重做回来又能撤').toBeVisible()
  await win.keyboard.press(`${MOD}+z`)
  await expect.poll(async () => (await persistedVideoClips()).length, { message: '⌘Z', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  await expect(undoneRows).toHaveCount(2)

  // 一轮分两次共改 12 处：一行列全，旁边那一颗撤销退的就是这 12 处。
  const MANY_READ = 'many-read-1'
  const MANY_EDITS = ['many-edit-1', 'many-edit-2']
  const captions = (from) => Array.from({ length: 6 }, (_, at) => ({
    style: 'caption', text: `${locale === 'en' ? 'Line' : '字幕'} ${from + at}`,
    startFrame: (from + at - 1) * 20, endFrame: (from + at) * 20,
  }))
  const manyRead = fixture.expectText({
    label: 'many: read', match: (body) => flattenRequestText(body).includes(MANY_PROMPT) && !hasToolResult(body, MANY_READ),
    reply: { type: 'tool', id: MANY_READ, name: 'read_timeline', args: {} },
  })
  const manyFirst = fixture.expectText({ label: 'many: first edit', match: (body) => hasToolResult(body, MANY_READ) && !hasToolResult(body, MANY_EDITS[0]), reply: { type: 'hold' } })
  const manySecond = fixture.expectText({ label: 'many: second edit', match: (body) => hasToolResult(body, MANY_EDITS[0]) && !hasToolResult(body, MANY_EDITS[1]), reply: { type: 'hold' } })
  const manyDone = fixture.expectText({ label: 'many: done', match: (body) => hasToolResult(body, MANY_EDITS[1]), reply: { type: 'text', text: 'WALK_MANY_DONE' } })
  await input.fill(MANY_PROMPT)
  await clickOrFail(agent.locator(COMPOSER_SEND), `发送剪辑指令：${MANY_PROMPT}`)
  await recorded(manyRead.received, 'many read')
  for (const [index, held] of [manyFirst, manySecond].entries()) {
    const wire = await recorded(held.received, `many edit ${index + 1}`)
    if (index === 0) {
      expect(revisionFromToolResult(wire.body, MANY_READ), '重做再撤销后，读到分割前的内容版')
        .toBe(revisionFromToolResult(settledWire.body, READ_ID))
    } else {
      expect(toolResultText(wire.body, MANY_EDITS[0]), '第一批真的应用后才发第二批').toContain('"applied":true')
    }
    held.release({ type: 'tool', id: MANY_EDITS[index], name: 'add_texts', args: { texts: captions(index * 6 + 1) } })
  }
  const doneWire = await recorded(manyDone.received, 'many done')
  expect(toolResultText(doneWire.body, MANY_EDITS[1]), '第二批真的应用').toContain('"applied":true')
  await expectVisibleText(flow, 'WALK_MANY_DONE')
  await expect.poll(async () => (await persistedTextClips()).length, { message: '两批字幕都已落盘', timeout: DEFAULT_TIMEOUT_MS }).toBe(12)
  expect(await persistedTextClips(), '十二条的内容、起止帧与顺序一致').toMatchObject([...captions(1), ...captions(7)])
  await expect(rows, '一轮只有一行列改动').toHaveCount(1)
  const manyList = await openChanges(12)
  const lines = manyList.locator('li')
  await expect(lines, '这一行列全 12 处').toHaveCount(12)
  await expect(lines, '从第一条到第十二条都按顺序写明').toContainText([...captions(1), ...captions(7)].map(({ text }) => uiTextWith(locale, 'timelineEditor.agentPlan.named', { clip: text })))
  await currentRow.scrollIntoViewIfNeeded()
  await screenshotSettled(win, { path: path.join(shotsDir, '06-twelve-changes.png') })
  await clickOrFail(undo, '撤这一轮')
  await expect.poll(async () => (await persistedTextClips()).length, { message: '12 处一起退', timeout: DEFAULT_TIMEOUT_MS }).toBe(0)

  // ④ 导出照旧先问。
  fixture.expectText({
    label: 'the agent asks to export',
    match: (body) => flattenRequestText(body).includes(EXPORT_PROMPT) && !hasToolResult(body, EXPORT_ID),
    reply: { type: 'tool', id: EXPORT_ID, name: 'export_video', args: { expectedRevision: revisionFromToolResult(settledWire.body, READ_ID), resolution: '1080p' } },
  })
  const refusedExport = fixture.expectText({
    label: 'the refused export returns to the model',
    match: (body) => hasToolResult(body, EXPORT_ID),
    reply: { type: 'text', text: 'WALK_EXPORT_REFUSED' },
  })
  await input.fill(EXPORT_PROMPT)
  await clickOrFail(agent.locator(COMPOSER_SEND), '发送导出指令')
  const approval = agent.locator(`${APPROVAL_CARD}[data-kind="approval-irreversible"]`)
  await expect(approval, '导出必须先出确认卡').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await screenshotSettled(win, { path: path.join(shotsDir, '05-export-still-asks.png') })
  await closeSpendCard(approval, '不导出')
  const refusedWire = await recorded(refusedExport.received, '导出拒绝结果回到模型')
  expect(toolResultText(refusedWire.body, EXPORT_ID)).toContain('The user declined this action.')
  await expectVisibleText(flow, 'WALK_EXPORT_REFUSED')

  // 一轮里又删、又挪、又加字幕：点名挪的那段要标，只是被挤着挪的不标；播放头落在最靠前的那一处。
  const agentTurn = async (tag, prompt, edits) => {
    const readId = `${tag}-read-1`
    const calls = edits.map(([name, args], index) => ({ id: `${tag}-edit-${index + 1}`, name, args }))
    const editId = calls.at(-1).id
    const read = fixture.expectText({
      label: `${tag}: read`, match: (body) => flattenRequestText(body).includes(prompt) && !hasToolResult(body, readId),
      reply: { type: 'tool', id: readId, name: 'read_timeline', args: {} },
    })
    const edit = fixture.expectText({ label: `${tag}: edit`, match: (body) => hasToolResult(body, readId) && !hasToolResult(body, editId), reply: { type: 'hold' } })
    const done = fixture.expectText({ label: `${tag}: done`, match: (body) => hasToolResult(body, editId), reply: { type: 'text', text: `WALK_${tag}_DONE` } })
    await input.fill(prompt)
    await clickOrFail(agent.locator(COMPOSER_SEND), `发送剪辑指令：${prompt}`)
    await recorded(read.received, `${tag} read`)
    await recorded(edit.received, `${tag} edit`)
    edit.release({ type: 'batch', calls })
    const result = await recorded(done.received, `${tag} done`)
    for (const { id, name } of calls) {
      const applied = toolResultText(result.body, id)
      expect(applied, `${tag}: ${name} 必须真的应用`).toContain('"applied":true')
      expect(applied, `${tag}: ${name} 必须产生改动`).toContain('The timeline edit is applied')
    }
    await expectVisibleText(flow, `WALK_${tag}_DONE`)
  }
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '回到预览')
  const ALONG = locale === 'en' ? 'Old line' : '旧字幕'
  await agentTurn('CUT', '切成四段', [
    ['split_clips', { splits: [60, 120, 180].map((atFrame) => ({ clipId: SPLIT_CLIP, atFrame })) }],
    ['add_texts', { texts: [{ style: 'caption', text: ALONG, startFrame: 125, endFrame: 155 }] }],
  ])
  const ids = async () => ({ clips: (await persistedVideoClips()).sort((left, right) => left.startFrame - right.startFrame).map(({ id }) => id), texts: (await persistedTextClips()).map(({ id }) => id) })
  await expect.poll(async () => (await ids()).texts.length, { message: '切完、加完字幕落盘', timeout: DEFAULT_TIMEOUT_MS }).toBe(1)
  const cut = await ids()
  expect(cut.clips, '以落盘的四段为下一轮的操作对象').toHaveLength(4)
  const { clips: [first, second, third, last], texts: [oldCaption] } = cut
  await agentTurn('MIX', '删掉第三段，把最后一段挪到第二个，再加一条字幕', [
    ['remove_clips', { clipIds: [third], ripple: true }],
    ['move_clips', { moves: [{ clipId: last, beforeClipId: second }] }],
    ['add_texts', { texts: [{ style: 'caption', text: locale === 'en' ? 'Look back' : '回望', startFrame: 130, endFrame: 160 }] }],
  ])
  const newCaptions = async () => (await ids()).texts.filter((id) => id !== oldCaption)
  await expect.poll(newCaptions, { message: '新加的那条字幕落盘', timeout: DEFAULT_TIMEOUT_MS }).toHaveLength(1)
  const mixed = await ids()
  const [newCaption] = mixed.texts.filter((id) => id !== oldCaption)
  expect(mixed, '落盘顺序与新字幕一致，第三段和跟随的旧字幕不再保留')
    .toEqual({ clips: [first, last, second], texts: [newCaption] })
  const marks = highlight.locator('[data-plan-preview-band]')
  await expect(marks, '删、挪、加各标一处（跟着删掉的字幕也标），被挤着挪的不标').toHaveCount(4)
  // 现在是第一段 0–2 秒、挪过来的最后一段 2–4 秒、原来的第二段 4–6 秒：删掉的第三段标在挪过来那一段前面。
  expect((await marks.evaluateAll((nodes) => nodes.map((node) => `${node.dataset.planPreviewBand}:${node.dataset.planPreviewClipId}:${node.dataset.planPreviewStartFrame}`))).sort())
    .toEqual([`added:${newCaption}:130`, `changed:${last}:60`, `removed:${oldCaption}:60`, `removed:${third}:60`].sort())
  await expect.poll(() => shownPictures(win), { message: '停的那一帧是挪过来那一段的第一帧（素材第 6 秒）', timeout: DEFAULT_TIMEOUT_MS }).toEqual([['long.mp4', 6]])
  await expect.poll(async () => win.locator('.workbench-preview .workbench-timeline__playhead').first().evaluate((node) => node.style.transform),
    { message: '播放头落在最靠前的那一处', timeout: DEFAULT_TIMEOUT_MS }).toBe(await marks.first().evaluate((node) => node.style.transform))
  // 上一轮的清单里也有这句字幕。只认本轮「跟着删掉」那一行，连带项不另算一处。
  const mixedList = await openChanges(3)
  const removedAlong = uiTextWith(locale, 'timelineEditor.agentPlan.removedAlong', {
    clips: uiTextWith(locale, 'timelineEditor.agentPlan.named', { clip: ALONG }),
  })
  await expect(mixedList.locator('li').filter({ hasText: removedAlong }), '跟着删掉的字幕，那一行写出名字').toBeVisible()
  await screenshotSettled(win, { path: path.join(shotsDir, '07-mixed-turn-highlight.png') })

  console.log(`agent timeline receipt walkthrough passed; screenshots: ${shotsDir}`)
} catch (error) {
  failure = error
  try { await win.screenshot({ path: path.join(shotsDir, 'FAIL.png') }) } catch { /* window already gone */ }
} finally {
  await app.close().catch(() => undefined)
  await fixture.close()
  if (!failure) fixture.assertClean()
}
if (failure) { console.error(failure); process.exit(1) }
