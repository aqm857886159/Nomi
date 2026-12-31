#!/usr/bin/env node
// #1136 评审阻断 1 的真实回归：Agent 在 停靠 → 小球 → 浮窗 → 停靠 走一圈，面板**不卸载重挂**。
//
// 现场：外壳早先把同一个 Agent 面板按形态 portal 到三个不同容器，切一次形态 React 就把整棵面板卸掉重挂——
// 待确认卡上做到一半的事（组件本地 state）、滚动、历史分页、线程菜单都回默认。
// 修法：react-reverse-portal，面板只渲染一次（InPortal），形态只决定那个 DOM 节点挂在哪（OutPortal）。
//
// 本走查造一张待确认卡（loopback 模型提 delete_from_canvas；时间轴改动不再先问）、
// 输入框留一句草稿，已有一轮对话和一条工具回执；然后 停靠 → 收起 → 停靠 → 浮窗 → 停靠，断言待确认卡、草稿、对话、回执都还在。
// 随后验证 #281 一击即拒 + 追问条（V4RejectFollowUp）与第二张卡的确认都能走通。
// 零额度：文本模型是本机 loopback fixture，不生成；真 Electron、窗口在屏外、隔离 profile。
// Run: pnpm run build && node tests/ux/agent-form-switch-state.walk.mjs
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import {
  APPROVAL_CARD, COLLAPSED_DOCK, COMPOSER, COMPOSER_INPUT, COMPOSER_SEND, PREVIEW_PANEL, TOOL_RECEIPT, USER_BUBBLE,
  ASSISTANT_MESSAGE, PROCESS, chooseAssistantModel, hasToolResult, openProcess, recorded, expectComposerText, expectComposerFocused } from './agent-runtime-walk-support.mjs'
import { collapseAgentPanel } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { uiText } from './full-walk/invariants.mjs'

const shotsDir = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR })
process.env.EVIDENCE_DIR = shotsDir

const root = makeTempDir('nomi-agent-form-switch-')
const userDataDir = path.join(root, 'user-data')
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const capabilityDir = path.join(root, 'capability')
for (const dir of [userDataDir, settingsDir, projectsDir, capabilityDir]) fs.mkdirSync(dir, { recursive: true })

const projectId = 'agent-form-switch-walk'
const projectName = 'Agent 三形态切换不丢状态'
const projectRoot = path.join(projectsDir, projectId)
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
const makeClip = (id, label, startFrame, endFrame) => ({ id, type: 'video', sourceNodeId: `node-${id}`, label, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0 })
const timeline = {
  version: 1, fps: 30, scale: 1.5, playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
    { id: 'videoTrack', type: 'video', label: '视频轨', clips: [makeClip('clip-a', '开场远景', 0, 120), makeClip('clip-b', '推门近景', 120, 240), makeClip('clip-c', '眼神反应', 240, 360)] },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
  ],
  textClips: [{ id: 'caption-2', text: '旧字幕', style: 'caption', startFrame: 120, endFrame: 180 }],
  transitions: [],
}
const workbenchDocument = { version: 1, title: projectName, updatedAt: 1, contentJson: { type: 'doc', content: [] } }
const makeNode = (id, title, x) => ({ id, kind: 'image', title, prompt: title, position: { x, y: 0 } })
const generationCanvas = { nodes: [makeNode('node-keep', '开场远景', 0), makeNode('node-drop', '推门近景', 400)], edges: [], selectedNodeIds: [], groups: [] }
const payload = { workbenchDocument, timeline, generationCanvas, storyboardPlan: null, storyboardPlanCommitted: false }
const project = { id: projectId, name: projectName, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projectRoot, workbenchDocument, timeline, generationCanvas, payload }
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project, null, 2))
fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), JSON.stringify(project, null, 2))

const GREETING = '先打个招呼：我们在剪一条雨夜短片'
const GREETING_REPLY = 'WALK_HELLO：好，我在。'
const PROMPT = '画布上的开场远景不要了'
const REASON = '开场是全片的锚'
const DRAFT = '这句草稿还没发，切形态不许丢'

const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir })
const launched = await launchNomiApp({
  name: 'agent-form-switch-state', userDataDir, settingsDir, projectsDir, capabilityDir, timeout: 300_000,
  viewportSize: { width: 1440, height: 900 },
  mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')],
  env: { NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '', NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_DISABLE_AUTO_UPDATE: '1' },
  args: ['--no-proxy-server'],
  initialLocalStorage: { 'nomi:locale:v1': 'zh-CN', 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen', __nomiE2E: '1' },
})
const { app } = launched
let win = launched.win
let failure
const snap = (name) => screenshotSettled(win, { path: path.join(shotsDir, `${name}.png`) })

/** 断言这一刻面板里该在的都在（每切一次形态读一遍）。 */
async function expectPanelStateKept(where, readProof, form = 'dock') {
  const panel = win.locator(PREVIEW_PANEL)
  await expect(panel, `${where}：面板不在`).toBeVisible({ timeout: stationTimeout() })
  await expectComposerText(panel.locator(COMPOSER_INPUT), DRAFT, `${where}：草稿丢了`)
  await expect(panel.locator(USER_BUBBLE).filter({ hasText: GREETING }), `${where}：已有对话丢了`).toHaveCount(1)
  await expect(panel.locator(ASSISTANT_MESSAGE).filter({ hasText: 'WALK_HELLO' }), `${where}：助手回复丢了`).toHaveCount(1)
  await expect(panel.locator(USER_BUBBLE).filter({ hasText: PROMPT }), `${where}：本次请求丢了`).toHaveCount(1)
  await expect.poll(() => readLaneTranscripts(projectRoot).flatMap(laneMessages)
    .filter(message => message.role === 'toolResult' && message.toolCallId === 'walk-read'),
  { message: `${where}：原读取回执须成功且只有一份` }).toEqual([expect.objectContaining({ toolName: 'read_timeline', isError: false })])
  // 同一轮对话：剪辑停靠卡只列改动，浮窗用完整对话流（useEditingCard）。
  const processRow = panel.locator(PROCESS)
  if (form === 'float') {
    await expect(processRow, '浮窗应保留本轮的完整过程').toHaveCount(1)
    await openProcess(processRow, '在浮窗展开本轮过程')
    const read = processRow.locator(`${TOOL_RECEIPT}[data-status="output-available"]`)
      .filter({ hasText: uiText('zh-CN', 'agentResident.toolTimelineRead') })
    await expect(read, '浮窗原读取回执应只有一份').toHaveCount(1)
    await expect(read, '浮窗展开后应能看见原读取回执').toBeVisible()
  } else {
    await expectAbsent(processRow, { provenBy: readProof, message: `${where}：剪辑停靠卡不重复展示已完成的读取过程` })
  }
  const card = panel.locator(APPROVAL_CARD).first()
  await expect(card, `${where}：待确认卡不在`).toBeVisible()
  await expect(card.locator('[data-v4-control="slot-dismiss"]'), `${where}：待确认卡的拒绝钮不在`).toBeVisible()
  expect(await win.evaluate(() => Boolean(document.querySelector('#project-agent-resident')?.getAttribute('data-agent-session-marker'))), `${where}：面板被重挂（挂载标记丢了）`).toBe(true)
}

try {
  const projectCard = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
  await expect(projectCard, '验收项目卡未出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await projectCard.hover()
  await clickOrFail(projectCard.getByRole('button', { name: /继续创作/ }).first(), `打开${projectName}`)
  await win.waitForFunction(() => /projectId=/.test(location.href), undefined, { timeout: DEFAULT_TIMEOUT_MS })
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进入剪辑页')
  const panel = win.locator(PREVIEW_PANEL)
  const ball = win.locator(COLLAPSED_DOCK)
  if (await ball.isVisible().catch(() => false)) await clickOrFail(ball, '点顶栏 Nomi 入口展开 Nomi')
  await expect(panel, '剪辑页 Agent 没停靠展开').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, PREVIEW_PANEL)

  // ① 一轮普通对话（「已有对话」）。
  const hello = fixture.expectText({ label: 'greeting', match: (body) => flattenRequestText(body).includes(GREETING), reply: { type: 'text', text: GREETING_REPLY } })
  await panel.locator(COMPOSER_INPUT).fill(GREETING)
  await clickOrFail(panel.locator(COMPOSER_SEND), '发送招呼')
  await recorded(hello.received, 'greeting request')
  await expect(panel.locator(ASSISTANT_MESSAGE).filter({ hasText: 'WALK_HELLO' }), '招呼没有回复').toBeVisible({ timeout: stationTimeout({ turns: 1 }) })

  // ② 待确认卡：先 read_timeline（留下一条工具回执），再提删节点，卡停在待确认。
  const readCall = fixture.expectText({ label: 'read', match: (body) => flattenRequestText(body).includes(PROMPT) && !hasToolResult(body, 'walk-read'), reply: { type: 'tool', id: 'walk-read', name: 'read_timeline', args: {} } })
  const deleteCall = fixture.expectText({ label: 'delete', match: (body) => hasToolResult(body, 'walk-read') && !hasToolResult(body, 'walk-delete'), reply: { type: 'hold' } })
  await panel.locator(COMPOSER_INPUT).fill(PROMPT)
  await clickOrFail(panel.locator(COMPOSER_SEND), '发送删节点指令')
  await recorded(readCall.received, 'read_timeline request')
  await recorded(deleteCall.received, 'delete request')
  // 剪辑页只在处理时展开成功的读取。等模型实际收到结果，再放行下一步待确认操作。
  const reading = panel.locator(PROCESS)
  await openProcess(reading, '展开读取时间轴的过程回执')
  await expect(reading.locator(TOOL_RECEIPT)).toHaveAttribute('data-status', 'output-available')
  await expect(reading.locator(TOOL_RECEIPT)).toBeVisible()
  const readProof = await proveProbe(reading, '剪辑页能展开本轮真实读取过程')
  deleteCall.release({ type: 'tool', id: 'walk-delete', name: 'delete_from_canvas', args: { nodeIds: ['node-keep'], reason: '开场不要了' } })
  const card = panel.locator(APPROVAL_CARD).first()
  await expect(card, '确认卡没出来').toBeVisible({ timeout: stationTimeout({ turns: 1 }) })
  // 输入框留草稿、待确认卡保持待决态；再给面板根打一个只活在这棵 DOM 上的挂载标记（重挂就没了）。
  await panel.locator(COMPOSER_INPUT).fill(DRAFT)
  await win.evaluate(() => document.querySelector('#project-agent-resident')?.setAttribute('data-agent-session-marker', 'kept'))
  await expectPanelStateKept('切形态前', readProof)
  await snap('01-dock-before')

  // ③ 停靠 → 收起 → 点顶栏入口回到停靠 → 浮窗 → 停靠（旧小球的右键菜单随小球删掉，换摆法在面板头三选一里换，设计卡 ★1c）。
  await collapseAgentPanel(win, '停靠 → 收起')
  await expect(ball, '没收起（顶栏入口没回到收着）').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(ball, '顶栏入口没报等你确认').not.toHaveAttribute('data-pending', '0')
  // 真实待确认（不是注入的显示态）：顶栏入口保持 toggle 并带待确认态，右下纸人站起来，旁边说等你确认几条。
  await expect(ball, '真实待确认时顶栏入口形态不是 toggle · board:NomiEntryTopbar/nomi-entry.toggle-button').toHaveAttribute('data-shape', 'toggle', { timeout: DEFAULT_TIMEOUT_MS })
  const collapsedCapsule = win.locator('[data-shell-agent-collapsed-capsule]')
  await expect(collapsedCapsule, '右下收起胶囊没出现 · board:AgentPersona/state.needs-confirm').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(collapsedCapsule.locator('[data-nomi-agent-face="needs-confirm"]'), '右下收起胶囊没切到 needs-confirm 脸 · board:AgentPersona/state.needs-confirm').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(collapsedCapsule.locator('[data-shell-agent-says="needs-confirm"]'), '右下纸人旁边没说等你确认几条').toHaveText(/\d/, { timeout: DEFAULT_TIMEOUT_MS })
  await snap('02-collapsed')
  await clickOrFail(ball, '点顶栏 Nomi 入口 → 回到停靠')
  await expect(win.locator('[data-shell-agent-layer][data-agent-form="dock"]'), '点入口没回到上次的停靠').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
  await clickOrFail(panel.locator('[data-agent-form-to="float"]'), '停靠 → 浮窗')
  await expect(win.locator('[data-agent-float="preview"]'), '没变成浮窗').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  // 选「浮窗」也是打开 Agent 的一扇门：打开后光标就在输入框里（#1359）。
  await expectComposerFocused(win, PREVIEW_PANEL, '停靠 → 浮窗后焦点不在 Agent 输入框', stationTimeout())
  await expectPanelStateKept('浮窗', readProof, 'float')
  await snap('03-float')
  await clickOrFail(win.locator('[data-agent-float="preview"] [data-agent-form-to="dock"]'), '浮窗 → 停靠')
  await expect(win.locator('[data-shell-agent-layer][data-agent-form="dock"]'), '没回到停靠').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
  await expectComposerFocused(win, PREVIEW_PANEL, '浮窗 → 停靠后焦点不在 Agent 输入框', stationTimeout())
  await expectPanelStateKept('回到停靠', readProof)

  await snap('04-dock-after-cycle')
  console.log('✅ 停靠 → 收起 → 停靠 → 浮窗 → 停靠：待确认卡、草稿、对话、回执、面板挂载都在。')

  // ⑤ 功能全表 #58：搬家后的面板里，待确认卡的一击即拒、接着在输入框里说原因，和「确认」照样走得通。
  const rejected = fixture.expectText({ label: 'rejected', match: (body) => hasToolResult(body, 'walk-delete') && !flattenRequestText(body).includes(REASON), reply: { type: 'text', text: 'WALK_REJECTED：好，开场保留。' } })
  const rejectFollowUp = fixture.expectText({ label: 'reject-follow-up', match: (body) => hasToolResult(body, 'walk-delete') && flattenRequestText(body).includes(REASON), reply: { type: 'text', text: 'WALK_FOLLOWUP：收到原因，开场继续保留。' } })
  await clickOrFail(card.locator('[data-v4-control="slot-dismiss"]'), '#58 一击即拒')
  const rejectedWire = await recorded(rejected.received, 'rejected result')
  expect(hasToolResult(rejectedWire.body, 'walk-read'), '切换形态后，同一次读取仍要随拒绝结果回到模型').toBe(true)
  await expect(panel.locator(ASSISTANT_MESSAGE).filter({ hasText: 'WALK_REJECTED' }), '#58 拒绝后没有回到模型').toBeVisible({ timeout: stationTimeout({ turns: 1 }) })
  // 点完「取消」光标就在下面的输入框里：想说为什么，接着打字发送。没有第二个只收一句话的小输入框。
  await expect(panel.locator(COMPOSER_INPUT), '取消以后光标没回到输入框').toBeFocused({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(panel.locator(`${COMPOSER}[data-mode="running"]`)).toBeHidden({ timeout: stationTimeout({ turns: 1 }) })
  await panel.locator(COMPOSER_INPUT).fill(REASON)
  await clickOrFail(panel.locator(COMPOSER_SEND), '在输入框里说为什么不要')
  const followUpWire = await recorded(rejectFollowUp.received, 'reject follow-up request')
  expect(flattenRequestText(followUpWire.body), '拒绝的原因没有回给模型').toContain(REASON)
  await expect(panel.locator(ASSISTANT_MESSAGE).filter({ hasText: 'WALK_FOLLOWUP' }), '#281 追问后没有回到模型').toBeVisible({ timeout: stationTimeout({ turns: 1 }) })
  await expect(panel.locator(`${COMPOSER}[data-mode="running"]`)).toBeHidden({ timeout: stationTimeout({ turns: 1 }) })
  const CONFIRM_PROMPT = '那把推门近景删掉'
  const confirmCall = fixture.expectText({ label: 'confirm delete', match: (body) => flattenRequestText(body).includes(CONFIRM_PROMPT) && !hasToolResult(body, 'walk-delete-2'), reply: { type: 'tool', id: 'walk-delete-2', name: 'delete_from_canvas', args: { nodeIds: ['node-drop'], reason: '这个镜头用不上' } } })
  const applied = fixture.expectText({ label: 'applied', match: (body) => hasToolResult(body, 'walk-delete-2'), reply: { type: 'text', text: 'WALK_APPLIED：删掉了。' } })
  await panel.locator(COMPOSER_INPUT).fill(CONFIRM_PROMPT)
  await clickOrFail(panel.locator(COMPOSER_SEND), '发送删第二个')
  await recorded(confirmCall.received, 'confirm delete request')
  const confirmCard = panel.locator(APPROVAL_CARD).first()
  await expect(confirmCard, '#58 第二张卡没出来').toBeVisible({ timeout: stationTimeout({ turns: 1 }) })
  await clickOrFail(confirmCard.locator('[data-v4-control="confirm"]'), '#58 确认')
  await recorded(applied.received, 'applied result')
  await expect(panel.locator(ASSISTANT_MESSAGE).filter({ hasText: 'WALK_APPLIED' }), '#58 确认后没有回到模型').toBeVisible({ timeout: stationTimeout({ turns: 1 }) })
  await snap('05-confirm-and-reject')
  console.log('✅ #58 搬家后的面板里一击即拒、在输入框里说原因、确认都走得通。')

  // ⑥ 设计卡 ★9 反例「面板开着时刚做完却挂上了未读点」：上面那轮回复是面板开着时到的，收起后顶栏入口不许冒未读点
  // （未读只记收起期间来的；board:AgentPersona/variant.unread，落点在顶栏入口）。
  await collapseAgentPanel(win, '回复到齐后 停靠 → 收起')
  await expect(ball, '没收起（顶栏入口没回到收着）').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await expect(ball, '面板开着时到的回复被记成了未读').not.toHaveAttribute('data-status', 'unread')
  const quietBall = await proveProbe(ball.locator('[data-nomi-entry-toggle]'), '收起后顶栏入口的开关在（判未读点之前先证探针活着）')
  await expectAbsent(ball.locator('[data-nomi-entry-dot="unread"]'), { provenBy: quietBall, message: '面板开着时刚做完，收起后却挂上了未读点 · board:AgentPersona/variant.unread' })
  await snap('06-collapsed-after-reply-no-unread')
  fixture.assertClean()
} catch (error) {
  failure = error
  try { await win.screenshot({ path: path.join(shotsDir, 'FAIL.png') }) } catch { /* window gone */ }
} finally {
  await app.close().catch(() => undefined)
  await fixture.close()
}
if (failure) { console.error(failure); process.exit(1) }
