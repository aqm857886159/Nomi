#!/usr/bin/env node
import { makeTempDir } from '../../scripts/_test-temp.mjs'
// R13/R16 · 设计合同 §2.6：剪辑面里「让 Nomi 改时间轴」的完整闭环，走真实 loopback Agent 链——
// 选中片段 → Agent 直接改（2026-12-22 起不再先问）→ 改动段高亮、属性卡上标出改前改后 → 卡底下一下撤掉；
// 什么都不选时在对话里：聊天回执列出改了哪几处，回执上撤销。
//
// 2026-09-18：模型可见动词早就换过名，而这条走查还在
// 断言 `propose_edit_plan` / `apply_edit_plan` 那套**传输层方法名**——于是它一直红在第一步，
// 「剪辑面的 Agent 能不能改时间轴」实际上没人在看。锚点跟着真实工具面走。
// 三类新 op（transition / text / audio）在第二轮同一条链上一起验。
// 零额度：文本模型是本机 loopback fixture，无生成、无解码、隔离 profile。
// Run: pnpm run build && node tests/ux/agent-timeline-ops.walk.mjs
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled, DEFAULT_TIMEOUT_MS } from './_assert.mjs'
import { createAgentRuntimeFixture, FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  COLLAPSED_DOCK, COLLAPSED_SHELL, COMPOSER_INPUT,
  COMPOSER_SEND, PREVIEW_PANEL, V4_FLOW,
  chooseAssistantModel, hasToolResult, recorded,
} from './agent-runtime-walk-support.mjs'
import { collapseAgentPanel } from './_shell.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { putRealFilm, shownPictures } from './_timelineRealFilm.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'

const locale = process.env.WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const copy = key => uiText(locale, key)
const planLine = (key, values) => uiTextWith(locale, 'timelineEditor.agentPlan.' + key, values)
const shotsDir = walkEvidenceDir({ configured: process.env.EVIDENCE_DIR })
process.env.EVIDENCE_DIR = shotsDir

const root = makeTempDir('nomi-agent-timeline-ops-')
const userDataDir = path.join(root, 'user-data')
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const capabilityDir = path.join(root, 'capability')
for (const dir of [userDataDir, settingsDir, projectsDir, capabilityDir]) fs.mkdirSync(dir, { recursive: true })

const projectId = 'agent-timeline-ops-walk'
const projectName = 'Agent 剪辑轴三类操作验收'
const projectRoot = path.join(projectsDir, projectId)
fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })

// 片子 12 秒：两段用 15 秒的真视频，最后一段用 5 秒的，前后各剩半秒；配乐铺满整片。
const media = putRealFilm(projectId, projectRoot, 360)
const makeClip = (id, label, startFrame, endFrame, file, sourceFrames, offsetStartFrame) => ({
  id, type: 'video', sourceNodeId: `node-${id}`, label, url: media.url(file), startFrame, endFrame,
  frameCount: sourceFrames, offsetStartFrame, offsetEndFrame: sourceFrames - offsetStartFrame - (endFrame - startFrame),
})

const timeline = {
  version: 1,
  fps: 30,
  scale: 1.5,
  playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'image', label: '图片轨', clips: [] },
    {
      id: 'videoTrack',
      type: 'video',
      label: '视频轨',
      clips: [
        makeClip('clip-a', '开场远景', 0, 120, 'long.mp4', 450, 20),
        makeClip('clip-b', '推门近景', 120, 240, 'long.mp4', 450, 0),
        makeClip('clip-c', '眼神反应', 240, 360, 'short.mp4', 150, 15),
      ],
    },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [media.music] },
  ],
  textClips: [{ id: 'caption-2', text: '旧字幕', style: 'caption', startFrame: 120, endFrame: 180 }],
  transitions: [{ fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 }],
}

const workbenchDocument = { version: 1, title: projectName, updatedAt: 1, contentJson: { type: 'doc', content: [] } }
// 画布上一个还没上轨的镜头，成片是真视频（15 秒）：放镜头、换镜头要真去打开它量长度。
fs.copyFileSync(path.join(media.dir, 'long.mp4'), path.join(media.dir, 'spare.mp4'))
const spareShot = {
  id: 'node-spare', title: '跟拍近景', kind: 'video', categoryId: 'shots', status: 'success', position: { x: 0, y: 0 }, size: { width: 280, height: 190 },
  result: { id: 'node-spare-r1', type: 'video', url: media.url('spare.mp4'), createdAt: 1, versionNo: 1 },
}
const generationCanvas = { nodes: [spareShot], edges: [], selectedNodeIds: [], groups: [] }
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

/** The revision a read_timeline result reports: same revision, same timeline. */
function revisionFromToolResult(body, toolCallId) {
  const text = toolResultText(body, toolCallId)
  const match = /"revision"\s*:\s*"([^"]+)"/.exec(text)
  if (!match) throw new Error(`read_timeline result carried no revision: ${text.slice(0, 400)}`)
  return match[1]
}

/** Read back what the app actually persisted, through its own project IPC. */
async function persistedTimeline() {
  const record = await win.evaluate((id) => window.nomiDesktop.projects.readAsync(id), projectId)
  return record?.payload?.timeline ?? record?.timeline ?? { tracks: [], textClips: [], transitions: [] }
}

const fixture = await createAgentRuntimeFixture({ rootDir: repoRoot, settingsDir })
const launched = await launchNomiApp({
  name: 'agent-timeline-ops', userDataDir, settingsDir, projectsDir, capabilityDir, timeout: 300_000,
  mainRequire: [path.join(repoRoot, 'scripts', 'walkthrough-network-guard.cjs')],
  env: { NOMI_RENDERER_URL: '', VITE_DEV_SERVER_URL: '', NOMI_DESKTOP_DEV: '', NOMI_E2E_PRODUCTION_FIXTURE: '0', NOMI_DISABLE_AUTO_UPDATE: '1' },
  args: ['--no-proxy-server'],
})
const { app } = launched
let win = launched.win
win.setDefaultTimeout(30_000)
win.on('console', (message) => { if (message.type() === 'error') console.log(`[renderer:error] ${message.text()}`) })
win.on('pageerror', (error) => console.log(`[renderer:pageerror] ${error.message}`))

async function resize(width, height) {
  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate((windowRef, bounds) => { windowRef.setBounds({ x: 0, y: 0, ...bounds }); windowRef.center() }, { width, height })
  await win.waitForTimeout(300)
}

/** One Agent round: prompt → read_timeline → plan → applied. */
async function proposePlan({ prompt, readToolId, planToolId, edits, doneText, readbackId }) {
  const readCall = fixture.expectText({
    label: `${planToolId}: the Agent reads the live timeline first`,
    match: (body) => flattenRequestText(body).includes(prompt) && !hasToolResult(body, readToolId),
    reply: { type: 'tool', id: readToolId, name: 'read_timeline', args: {} },
  })
  const planCall = fixture.expectText({
    label: `${planToolId}: the Agent proposes a plan`,
    match: (body) => hasToolResult(body, readToolId) && !hasToolResult(body, planToolId),
    reply: { type: 'hold' },
  })
  if (readbackId) fixture.expectText({
    label: 'Read the approved edit through the model tool',
    match: body => hasToolResult(body, planToolId) && !hasToolResult(body, readbackId),
    reply: { type: 'tool', id: readbackId, name: 'read_timeline', args: {} },
  })
  const settled = fixture.expectText({
    label: `${planToolId}: the applied result returns to the model`,
    match: (body) => hasToolResult(body, readbackId ?? planToolId),
    reply: { type: 'text', text: doneText },
  })
  const input = win.locator(`${PREVIEW_PANEL} ${COMPOSER_INPUT}`)
  await expect(input).toBeVisible()
  await input.fill(prompt)
  await clickOrFail(win.locator(`${PREVIEW_PANEL} ${COMPOSER_SEND}`), `发送剪辑指令：${prompt}`)
  const readWire = await recorded(readCall.received, `${planToolId} read_timeline request`)
  // `propose_edit_plan` / `apply_edit_plan` / `undo_timeline_edit` 是**传输层**的方法词表，模型看不到它们。
  expect((readWire.body.tools ?? []).map((tool) => tool.function.name), 'The preview surface must advertise the timeline write chain')
    .toEqual(expect.arrayContaining(['read_timeline', ...edits.map(([name]) => name), 'undo']))
  await recorded(planCall.received, `${planToolId} plan request`)
  // 一句话要做几件事就一次发几个调用；最后一个的编号是 `planToolId`。
  const calls = edits.map(([name, args], index) => ({ id: index === edits.length - 1 ? planToolId : `${planToolId}-${index + 1}`, name, args }))
  planCall.release(calls.length > 1 ? { type: 'batch', calls } : { type: 'tool', ...calls[0] })
  return settled
}

let failure
try {
  await win.evaluate((locale) => {
    localStorage.setItem('nomi:locale:v1', locale)
    localStorage.setItem('nomi-color-scheme', 'light')
    for (const key of ['nomi:splash:v1', 'nomi:journey-tour:v1', 'nomi:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
  }, locale)
  await win.reload({ waitUntil: 'domcontentloaded' })
  await resize(1440, 920)

  const projectCard = win.locator('[data-project-card="true"]').filter({ hasText: projectName }).first()
  await expect(projectCard, '固化的验收项目卡未出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await projectCard.hover()
  await clickOrFail(projectCard.getByRole('button', { name: copy('library.continueCreating') }).first(), `打开${projectName}`)
  await expect.poll(() => app.windows().some((candidate) => /[?&]projectId=/.test(candidate.url())),
    { message: '项目窗口未打开', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
  win = app.windows().find((candidate) => /[?&]projectId=/.test(candidate.url())) ?? win
  win.setDefaultTimeout(30_000)
  await win.waitForLoadState('domcontentloaded')
  await resize(1440, 920)
  await clickOrFail(win.locator('nav.nomi-stepper [data-mode="preview"]').first(), '进入预览')

  const timelinePanel = win.locator('.workbench-preview .workbench-timeline').first()
  await expect(timelinePanel, '预览时间轴未出现').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  const agent = win.locator(PREVIEW_PANEL)
  // 收起态叫回 Nomi 的唯一入口是顶栏最右那颗 Nomi 入口（NomiEntryTopbar 板，2026-11-22 取代内容区右下的小球）。
  const ball = win.locator(COLLAPSED_DOCK)
  if (await ball.count()) await clickOrFail(ball.first(), '点顶栏 Nomi 入口展开 Nomi')
  await expect(agent, '剪辑面常驻 Agent 未挂载').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL, PREVIEW_PANEL)

  // ① 选中镜头 2 → 右边那张卡就是它的属性，头上写着它的名字（剪辑页 2026-12-27：输入框上不再重复写一遍）
  const clipB = timelinePanel.locator('[data-testid="timeline-clip"]').filter({ hasText: '推门近景' }).first()
  await expect(clipB, '镜头 2 未渲染').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  await clipB.click()
  const selected = agent.locator('[data-testid="preview-inspector-object"]')
  await expect(selected, '选中片段后右边必须写着选中的是哪一段').toBeVisible({ timeout: DEFAULT_TIMEOUT_MS })
  // 判据是「它指的就是这一段」：名字对得上，且没有把内部 id 印给用户看。
  await expect(selected, '写的是片段名，不是 clipId').toContainText('推门近景')
  await expect(selected, '不该出现内部 id').not.toContainText('clip-b')
  await screenshotSettled(win, { path: path.join(shotsDir, '01-selected-clip.png') })

  // ② 第一轮：修剪 —— 不出确认卡，话说完就落盘
  const trimAsk = '片尾收紧一秒'
  const trimmed = await proposePlan({
    prompt: trimAsk,
    readToolId: 'walk-read-1',
    planToolId: 'walk-trim-1',
    edits: [['set_clip_properties', { items: [{ clipId: 'clip-b', durationFrames: 90 }] }]],
    doneText: 'WALK_TRIM_DONE：已按计划把结尾收紧。',
  })
  const trimWire = await recorded(trimmed.received, '已应用的剪辑结果回到模型')
  expect(toolResultText(trimWire.body, 'walk-trim-1'), 'apply_edit_plan 必须真的应用，而不是报错后被模型的措辞盖过去').toContain('"applied":true')
  await expect(win.locator(PREVIEW_PANEL)).toContainText('WALK_TRIM_DONE')
  await expect.poll(async () => (await persistedTimeline()).tracks[1].clips.find((clip) => clip.id === 'clip-b').endFrame,
    { message: '修剪必须真的落到磁盘', timeout: DEFAULT_TIMEOUT_MS }).toBe(210)

  // ③ 改完看得见：时间轴高亮 + 这一镜的属性卡上写着原来多长、现在多长，下面一问一答的最后一行就能撤掉
  const bands = win.locator('[data-timeline-plan-preview="true"] [data-plan-preview-band]')
  await expect(win.locator('[data-plan-preview-clip-id="clip-b"][data-plan-preview-band="changed"]'), '被裁的那一段要高亮').toBeVisible()
  const bandsProof = await proveProbe(bands.first(), '改完的时间轴会画出高亮带')
  await expect(selected.locator('s'), '卡头上划掉原来的 4 秒').toContainText('4.00')
  await expect(selected, '卡头上写着现在的 3 秒').toContainText('3.00')
  const exchange = agent.locator('[data-v4-last-exchange]')
  const cardUndo = exchange.locator('[data-v4-changes-undo]')
  await expect(cardUndo, '卡底下能把刚才那一处撤掉').toHaveText(uiTextWith(locale, 'agentPanelV4.undoChanges', { count: 1 }), { timeout: DEFAULT_TIMEOUT_MS })
  await screenshotSettled(win, { path: path.join(shotsDir, '02-applied-highlight-and-card.png') })

  // ④ 卡底下的撤销 = 同一个 ⌘Z 栈
  await clickOrFail(cardUndo, '撤销这 1 处')
  await expect.poll(async () => (await persistedTimeline()).tracks[1].clips.find((clip) => clip.id === 'clip-b').endFrame,
    { message: '撤销必须把时间轴还原', timeout: DEFAULT_TIMEOUT_MS }).toBe(240)
  await expectAbsent(bands.first(), { provenBy: bandsProof, message: '撤掉的改动不该继续高亮' })
  await expect(exchange.locator('[data-v4-changes-undone]')).toHaveText(copy('agentPanelV4.receiptUndone'))
  await screenshotSettled(win, { path: path.join(shotsDir, '04-undone.png') })

  // 点「×」回到和 Nomi 的对话：刚才那几句话还在，后面几轮在对话里说。
  const chat = agent.locator(`${V4_FLOW}:visible`)
  // 撤销后旧的部分完成提示仍在。只查本轮，不能拿上一轮的说明或撤销按钮交差。
  const receipt = chat.locator('[data-v4-changes-row], [data-v4-editing-timeline-notice]').last()
  const actions = receipt.getByRole('button')
  const list = receipt.locator('[data-v4-changes-list]')
  const undo = receipt.locator('[data-v4-changes-undo]')
  const partialUndo = receipt.getByRole('button', { name: copy('agentPanelV4.undo'), exact: true })
  const details = receipt.locator('[data-v4-changes-details-toggle]')
  let receiptProof
  const openChanges = async () => {
    await expect(undo).toBeVisible()
    await expect(details).toHaveAccessibleName(copy('agentPanelV4.viewChanges'))
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    await clickOrFail(details, '展开这一轮改动')
    await expect(details).toHaveAttribute('aria-expanded', 'true')
    await expect(list).toBeVisible()
  }
  const expectPartial = async () => {
    await expect(receipt).toHaveAttribute('data-v4-editing-timeline-notice', 'true')
    await expect(list, '没完全照要求做的，原因直接看得见').toBeVisible()
    await expect(partialUndo).toBeVisible()
  }
  const backToChat = async () => {
    await clickOrFail(agent.locator('[data-inspector-close]'), '点「×」回到对话')
    await expect(win.locator('#editing-surface-assistant'), '右边换回对话').toHaveAttribute('data-editing-side', 'chat')
    await expect(chat).toBeVisible()
  }
  await backToChat()
  await expect(chat.getByText(trimAsk), '回到对话，刚才说的那句还在').toBeVisible()

  // 放镜头、插镜头、换镜头：各一次调用。盘上的位置、模型收到的回执、撤销三处都要对。
  const pictures = async () => (await persistedTimeline()).tracks.filter((track) => track.type !== 'audio').flatMap((track) => track.clips).map((clip) => [clip.sourceNodeId, clip.startFrame, clip.endFrame, clip.offsetStartFrame]).sort((left, right) => left[1] - right[1])
  const captionSpan = async () => (await persistedTimeline()).textClips.map((clip) => [clip.startFrame, clip.endFrame])
  const shotsBefore = await pictures()
  // 只有备用镜头仍在画布上，补号后回执沿用片库的完整名称。
  const spareName = uiTextWith(locale, 'generationList.shot', { index: '01' }) + ' · ' + spareShot.title
  const shotEdits = [
    {
      name: 'append', prompt: '把跟拍近景的前 3 秒接到片尾', edit: ['add_clips', { clips: [{ sourceId: 'node-spare', sourceEndFrame: 90 }] }],
      line: planLine('place', { clip: spareName, start: '0:12.00', end: '0:15.00' }), receipt: { changed: { startFrame: 360, endFrame: 450, time: '12.00–15.00 s' } },
      pictures: [...shotsBefore, ['node-spare', 360, 450, 0]], caption: [[120, 180]], marks: ['added:360'], plays: ['spare.mp4', 0],
    },
    {
      name: 'insert', prompt: '把跟拍近景的前 3 秒插到推门近景前面', edit: ['insert_clips', { beforeClipId: 'clip-b', clips: [{ sourceId: 'node-spare:node-spare-r1', sourceEndFrame: 90 }] }],
      line: planLine('place', { clip: spareName, start: '0:04.00', end: '0:07.00' }), receipt: {
        pushed: { clipId: 'clip-b', startFrame: 210, wasStartFrame: 120, time: '7.00–11.00 s' },
        captionsMoved: { clipId: 'caption-2', startFrame: 210, wasStartFrame: 120, time: '7.00–9.00 s' },
      },
      pictures: [['node-clip-a', 0, 120, 20], ['node-spare', 120, 210, 0], ['node-clip-b', 210, 330, 0], ['node-clip-c', 330, 450, 15]], caption: [[210, 270]], marks: ['added:120'], plays: ['spare.mp4', 0],
    },
    {
      name: 'replace', prompt: '推门近景换成跟拍近景，从第 1 秒放起', edit: ['swap_clip_media', { clipId: 'clip-b', sourceId: 'node-spare-r1', sourceStartFrame: 30 }],
      line: planLine('spanKept', { change: planLine('replace', { clip: '推门近景', source: spareName }) }), receipt: { changed: { op: 'replace', clipId: 'clip-b', sourceId: 'node-spare', startFrame: 120, endFrame: 240, time: '4.00–8.00 s' } },
      pictures: [['node-clip-a', 0, 120, 20], ['node-spare', 120, 240, 30], ['node-clip-c', 240, 360, 15]], caption: [[120, 180]], marks: ['changed:120'], plays: ['spare.mp4', 1],
    },
    {
      name: 'source-ends', partial: true, prompt: '眼神反应再长 2 秒', edit: ['set_clip_properties', { items: [{ clipId: 'clip-c', durationFrames: 180 }] }],
      line: planLine('missLonger', { clip: '眼神反应', asked: '2.00', got: '0.50', why: planLine('why_source_end') }), receipt: { notes: 'clip-c got 0.50 s of the requested 2.00 s longer' },
      pictures: [...shotsBefore.slice(0, 2), ['node-clip-c', 240, 375, 15]], caption: [[120, 180]], marks: ['changed:240'], plays: ['short.mp4', 0.5],
    },
    {
      name: 'taken', partial: true, prompt: '把眼神反应放到第 3 秒', edit: ['move_clips', { moves: [{ clipId: 'clip-c', startFrame: 90 }] }],
      line: planLine('missPlace', { clip: '眼神反应', landed: planLine('textTime', { start: '0:04.00', end: '0:08.00' }), asked: planLine('textTime', { start: '0:03.00', end: '0:07.00' }), why: planLine('why_taken', { clips: planLine('named', { clip: '开场远景' }) }) }), receipt: { notes: 'clip-c is at 4.00–8.00 s, not 3.00–7.00 s: clip-a (0.00–4.00 s) is there' },
      pictures: [['node-clip-a', 0, 120, 20], ['node-clip-c', 120, 240, 15], ['node-clip-b', 240, 360, 0]], caption: [[240, 300]], marks: ['changed:120'], plays: ['short.mp4', 0.5],
    },
    {
      // 配乐比画面长：删掉最后一段以后那一处只剩声音，播放头退到前面最后一帧画面。
      name: 'drop-last', prompt: '删掉眼神反应', edit: ['remove_clips', { clipIds: ['clip-c'] }],
      line: planLine('remove', { clips: planLine('named', { clip: '眼神反应' }) }), receipt: { notes: 'music now runs 4.00 s past the last picture' },
      pictures: shotsBefore.slice(0, 2), caption: [[120, 180]], marks: ['removed:240'], plays: ['long.mp4', 4],
    },
    {
      name: 'seam', prompt: '推门近景和眼神反应之间加一秒淡入淡出', edit: ['set_transitions', { items: [{ fromClipId: 'clip-b', toClipId: 'clip-c', type: 'fade', durationFrames: 30 }] }],
      line: planLine('transitionSet', { from: '推门近景', to: '眼神反应', effect: planLine('transitionFor', { type: copy('timelineEditor.transition.types.fade'), seconds: '1.00' }) }), receipt: {},
      pictures: shotsBefore, caption: [[120, 180]], marks: ['added:240'], plays: ['short.mp4', 0.5],
    },
  ]
  const transitions = async () => (await persistedTimeline()).transitions
  for (const [index, edit] of shotEdits.entries()) {
    const planToolId = `walk-shot-${edit.name}`
    const landed = await proposePlan({ prompt: edit.prompt, readToolId: `walk-read-${edit.name}`, planToolId, edits: [edit.edit], doneText: `WALK_SHOT_${edit.name}` })
    const wire = await recorded(landed.received, `${edit.name} 的结果回到模型`)
    const result = JSON.parse(toolResultText(wire.body, planToolId).split('\n', 1)[0])
    expect(result.applied, `${edit.name}：操作要实际生效`).toBe(true)
    for (const [column, item] of Object.entries(edit.receipt)) {
      const match = column === 'notes' ? expect.stringContaining(item) : expect.objectContaining(item)
      expect(result[column], `${edit.name}：回执要写明落在哪、动了谁`).toContainEqual(match)
    }
    await expect.poll(pictures, { message: `${edit.name}：盘上的画面要落在该在的位置`, timeout: DEFAULT_TIMEOUT_MS }).toEqual(edit.pictures)
    expect(await captionSpan(), `${edit.name}：字幕要跟着自己那一镜`).toEqual(edit.caption)
    // 只改接缝时，画面片段本来就没变，单看 pictures() 无法证明落盘和撤销。
    if (edit.name === 'seam') {
      await expect.poll(transitions, { message: '原叠化保留，新淡入淡出完整落盘', timeout: DEFAULT_TIMEOUT_MS })
        .toEqual([...timeline.transitions, { fromClipId: 'clip-b', toClipId: 'clip-c', type: 'fade', durationFrames: 30 }])
    }
    await expect(win.locator(PREVIEW_PANEL)).toContainText(`WALK_SHOT_${edit.name}`)
    if (edit.partial) await expectPartial()
    else await openChanges()
    receiptProof ??= await proveProbe(actions, '完整改动有撤销和查看清单按钮')
    await expect(list, `${edit.name}：聊天回执要说清放了什么、放在哪；没照要求落下的，说停在哪、为什么`).toContainText(edit.line)
    await expect.poll(() => bands.evaluateAll((nodes) => nodes.map((node) => `${node.dataset.planPreviewBand}:${node.dataset.planPreviewStartFrame}`)),
      { message: `${edit.name}：放上去、换掉、点名挪的那段要高亮，被挤着挪的不标`, timeout: DEFAULT_TIMEOUT_MS }).toEqual(edit.marks)
    await expect.poll(() => shownPictures(win), { message: `${edit.name}：播放头停的那一帧要有画面，是哪份素材的第几秒`, timeout: DEFAULT_TIMEOUT_MS }).toContainEqual(edit.plays)
    await screenshotSettled(win, { path: path.join(shotsDir, `04-shot-${index + 1}-${edit.name}.png`) })
    await clickOrFail(edit.partial ? partialUndo : undo, `撤销 ${edit.name}`)
    await expect.poll(pictures, { message: `${edit.name}：撤销要整批还原`, timeout: DEFAULT_TIMEOUT_MS }).toEqual(shotsBefore)
    if (edit.name === 'seam') await expect.poll(transitions, { message: '撤销后只留原叠化', timeout: DEFAULT_TIMEOUT_MS }).toEqual(timeline.transitions)
  }

  // 说了等于没说：时间轴没变，就不标、不动播放头、不多一步撤销，那一行也不说改过。
  const playhead = () => win.locator('.workbench-preview .workbench-timeline__playhead').first().evaluate((node) => node.style.transform)
  const parked = await playhead()
  const same = await proposePlan({ prompt: '把开场远景放到最前面', readToolId: 'walk-read-same', planToolId: 'walk-shot-same', edits: [['move_clips', { moves: [{ clipId: 'clip-a', startFrame: 0 }] }]], doneText: 'WALK_SHOT_same' })
  const sameWire = await recorded(same.received, '没有变化的结果回到模型')
  for (const part of ['"applied":false', 'Nothing on the timeline changed']) expect(toolResultText(sameWire.body, 'walk-shot-same'), '没有变化也要让 Agent 知道').toContain(part)
  await expect(chat).toContainText('WALK_SHOT_same')
  await expect(receipt).toHaveAttribute('data-v4-editing-timeline-notice', 'true')
  await expect(list.getByText(planLine('unchanged')), '没有变化的那一行直说，不用展开就看得见').toBeVisible()
  await expectAbsent(actions, { provenBy: receiptProof, message: '没有变化就没有查看清单或撤销按钮' })
  await expectAbsent(bands.first(), { provenBy: bandsProof, message: '没有变化就不标' })
  expect(await playhead(), '没有变化播放头留在原处').toBe(parked)
  expect(await pictures()).toEqual(shotsBefore)
  await screenshotSettled(win, { path: path.join(shotsDir, '04-shot-8-same.png') })

  // Review a collision, patch the new title and remove a different caption in one undoable plan.
  const beforeVisual = await persistedTimeline()
  const framing = { fit: 'cover', scale: 1.25, offsetX: -0.1, offsetY: 0.05 }
  const position = { x: 0.4, y: 0.3 }
  const visual = await proposePlan({
    prompt: '把推门近景放大并填满画面，补一个楷体标题「归来」，删除旧字幕',
    readToolId: 'walk-visual-before', planToolId: 'walk-visual', readbackId: 'walk-visual-after',
    edits: [
      ['set_clip_properties', { items: [{ clipId: 'clip-b', ...framing }] }],
      ['add_texts', { texts: [{ text: '归来', style: 'title', startFrame: 165, endFrame: 195, ...position, scale: 1.5, fontFamily: 'kaiti' }] }],
      ['remove_clips', { clipIds: ['caption-2'] }],
    ],
    doneText: 'WALK_VISUAL_DONE',
  })
  const visualWire = await recorded(visual.received, '应用后从工具读回取景与文字')
  await expect.poll(async () => (await persistedTimeline()).textClips.map((clip) => clip.text), { timeout: DEFAULT_TIMEOUT_MS }).toEqual(['归来'])
  const titleId = (await persistedTimeline()).textClips[0].id
  expect(toolResultText(visualWire.body, 'walk-visual')).toContain('"applied":true')
  // 要求 165 帧，标题实际从 180 帧开始，原因不能藏进成功清单。
  await expect(chat).toContainText('WALK_VISUAL_DONE')
  await expectPartial()
  for (const part of [
    planLine('framing', { clip: '推门近景', changes: copy('timelinePreview.cover') }),
    // 位置、大小、字体和加标题写在一句里。
    [planLine('textAdd', { text: '归来', time: '0:06.00', style: copy('timelineEditor.agentPlan.textStyle_title') }), planLine('position', { x: '40%', y: '30%' }), planLine('scale', { scale: '150%' }), copy('timelinePreview.textStyle.fonts.kaiti')].join(' · '),
    planLine('textRemove', { clip: '旧字幕' }),
    // 占着那里的旧字幕后来删了：说当时被占着。
    copy('timelineEditor.agentPlan.why_freed'),
  ]) {
    await expect(list, '聊天回执要逐条列出改了哪里').toContainText(part)
  }
  for (const [id, kind, start] of [['clip-b', 'changed', 120], [titleId, 'added', 180], ['caption-2', 'removed', 120]]) {
    await expect(win.locator(`[data-plan-preview-clip-id="${id}"][data-plan-preview-band="${kind}"]`)).toHaveAttribute('data-plan-preview-start-frame', String(start))
  }
  const visualState = state => ({
    framing: state.tracks[1].clips.find(item => item.id === 'clip-b').framing,
    textClips: state.textClips,
  })
  await screenshotSettled(win, { path: path.join(shotsDir, '04a-visual-highlight.png') })
  const readback = toolResultText(visualWire.body, 'walk-visual-after')
  expect(revisionFromToolResult(visualWire.body, 'walk-visual-after')).toBe(revisionFromToolResult(visualWire.body, 'walk-visual'))
  for (const field of ['"fit":"cover"', '"offsetX":-0.1', '"fontFamily":"kaiti"', `"id":"${titleId}"`, '"scale":1.5']) expect(readback).toContain(field)
  expect(readback).not.toContain('caption-2')
  await expect.poll(async () => visualState(await persistedTimeline()), { timeout: DEFAULT_TIMEOUT_MS }).toEqual({
    framing, textClips: [{ id: titleId, text: '归来', style: 'title', startFrame: 180, endFrame: 210, position, scale: 1.5, fontFamily: 'kaiti' }],
  })
  // The previous playhead can sit a frame before the newly placed title.
  await clickOrFail(timelinePanel.locator(`[data-text-clip-id="${titleId}"]`), '定位到新标题')
  const renderedTitle = win.locator('.workbench-preview-player__text-layer').getByText('归来', { exact: true })
  await expect(renderedTitle).toBeVisible()
  await expect(renderedTitle).toHaveCSS('font-family', /Kaiti SC/)
  await screenshotSettled(win, { path: path.join(shotsDir, '04b-visual-applied.png') })
  await backToChat()
  await expect(list).toContainText(copy('timelineEditor.agentPlan.why_freed'))
  await clickOrFail(partialUndo, '撤销整批取景与文字')
  await expect.poll(async () => visualState(await persistedTimeline()), { timeout: DEFAULT_TIMEOUT_MS }).toEqual(visualState(beforeVisual))
  await screenshotSettled(win, { path: path.join(shotsDir, '04c-visual-undone.png') })

  // ⑤ 第二轮：三种改动同走一条链（转场 / 字幕 / 音频）
  const threeOpsState = async () => {
    const { tracks, textClips, transitions } = await persistedTimeline()
    return { tracks, textClips, transitions }
  }
  const beforeOps = await threeOpsState()
  const authored = await proposePlan({
    prompt: '在镜头 2 和 3 之间加叠化，把第 2 镜字幕改成「他终于推开了门」，并把镜头 2 音量降 6dB、淡出半秒',
    readToolId: 'walk-read-2',
    planToolId: 'walk-ops-2',
    edits: [
      ['set_transitions', { items: [{ fromClipId: 'clip-b', toClipId: 'clip-c', type: 'dissolve', durationFrames: 15 }] }],
      ['update_texts', { items: [{ clipId: 'caption-2', text: '他终于推开了门' }] }],
      ['set_clip_properties', { items: [{ clipId: 'clip-b', gainDb: -6, fadeOutFrames: 15 }] }],
    ],
    doneText: 'WALK_OPS_DONE：转场、字幕、音量都按计划改好了。',
  })
  const opsWire = await recorded(authored.received, '三类 op 的结果回到模型')
  expect(toolResultText(opsWire.body, 'walk-ops-2'), '三类 op 必须真的应用').toContain('"applied":true')
  await expect(chat).toContainText('WALK_OPS_DONE')
  await expect(undo).toHaveText(uiTextWith(locale, 'agentPanelV4.undoChanges', { count: 3 }))
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await screenshotSettled(win, { path: path.join(shotsDir, '04d-three-ops-summary.png') })
  await openChanges()
  for (const sentence of [
    copy('timelineEditor.transition.types.dissolve'),
    planLine('textEdit', { clip: '旧字幕', changes: planLine('textWords', { text: '他终于推开了门' }) }),
    planLine('audioGain', { gain: -6 }),
  ]) {
    await expect(list, `聊天回执必须逐条列出三类 op：缺了「${sentence}」`).toContainText(sentence)
  }
  await screenshotSettled(win, { path: path.join(shotsDir, '05-three-ops-receipt.png') })
  await expect.poll(async () => {
    const state = await persistedTimeline()
    const clip = state.tracks[1].clips.find((item) => item.id === 'clip-b')
    return JSON.stringify({
      transitions: state.transitions.filter((item) => item.fromClipId === 'clip-b' && item.toClipId === 'clip-c').length,
      caption: state.textClips.find((item) => item.id === 'caption-2')?.text,
      gainDb: clip?.audio?.gainDb ?? null,
      fadeOutFrames: clip?.audio?.fadeOutFrames ?? null,
    })
  }, { message: '转场 / 字幕 / 音频三类改动必须一起落盘', timeout: DEFAULT_TIMEOUT_MS })
    .toBe(JSON.stringify({ transitions: 1, caption: '他终于推开了门', gainDb: -6, fadeOutFrames: 15 }))
  await expect(timelinePanel.locator('[data-timeline-transition]'), '新转场必须落到接缝上').toHaveCount(2)
  await expect(timelinePanel.locator('.workbench-timeline-text-clip').first()).toContainText('他终于推开了门')
  await screenshotSettled(win, { path: path.join(shotsDir, '06-three-ops-applied.png') })

  // 只撤刚才这一轮。旧对话已有撤销记录，不能用旧落款证明这三处一起退了。
  const undoneRows = chat.locator('[data-v4-changes-undone]')
  const undoneBefore = await undoneRows.count()
  const opsBands = await proveProbe(bands.first(), '本轮改动在时间轴上有高亮')
  await clickOrFail(undo, '按一次撤销，退回本轮叠化、字幕和音量')
  await expect.poll(threeOpsState, { message: '轨道和音频、字幕、两镜间的转场要一起回到本轮之前', timeout: DEFAULT_TIMEOUT_MS }).toEqual(beforeOps)
  await expect(undoneRows).toHaveCount(undoneBefore + 1)
  await expect(undoneRows.last()).toHaveText(copy('agentPanelV4.receiptUndone'))
  await expect(undoneRows.last()).toBeVisible()
  await expectAbsent(bands.first(), { provenBy: opsBands, message: '撤回三处后时间轴不留高亮' })
  await screenshotSettled(win, { path: path.join(shotsDir, '06a-three-ops-undone.png') })

  // ⑥ Nomi 收起 = 结果全屏：面板让出位置，叫回入口只剩顶栏最右那颗 Nomi 入口（NomiEntryTopbar 板；原「输入框落到预览下沿」那条坞已删）。
  await collapseAgentPanel(win, '收起 Nomi')
  await expect(win.locator(COLLAPSED_SHELL), '收起后常驻 Agent 仍挂着（不卸载）').toBeAttached({ timeout: DEFAULT_TIMEOUT_MS })
  const dock = win.locator(COLLAPSED_DOCK)
  await expect(dock, '收起后顶栏最右必须有收着的 Nomi 入口').toBeVisible()
  await expect(dock, '顶栏入口要带运行状态').toHaveAttribute('data-status', /.+/)
  // 计数断言：多一个入口就红（写成「旧入口不存在」只会恒真）。
  const recallEntries = await win.evaluate(() => [...document.querySelectorAll('[data-shell-nomi-entry]')]
    .filter((node) => node.getBoundingClientRect().width > 0).length)
  expect(recallEntries, '收起态「叫回 Nomi」的入口必须只有一个（顶栏 Nomi 入口）').toBe(1)
  // 结果全屏：入口不许压住播放控件。
  const geometry = await dock.evaluate((node) => {
    const transport = document.querySelector('[data-preview-controls]')
    const ballRect = node.getBoundingClientRect()
    const t = transport ? transport.getBoundingClientRect() : null
    const overlaps = Boolean(t) && ballRect.left < t.right && ballRect.right > t.left && ballRect.top < t.bottom && ballRect.bottom > t.top
    return { overlaps }
  })
  expect(geometry.overlaps, '入口不许压住播放控件——结果全屏正是为了把它们还给用户').toBe(false)
  await screenshotSettled(win, { path: path.join(shotsDir, '07-collapsed-entry.png') })

  console.log(`agent timeline ops walkthrough passed; screenshots: ${shotsDir}`)
} catch (error) {
  failure = error
  try { await win.screenshot({ path: path.join(shotsDir, 'FAIL.png') }) } catch { /* window already gone */ }
} finally {
  await app.close().catch(() => undefined)
  await fixture.close()
  if (!failure) fixture.assertClean()
}
if (failure) { console.error(failure); process.exit(1) }
