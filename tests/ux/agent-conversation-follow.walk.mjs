#!/usr/bin/env node
// Agent 对话「跟到底」真实 Electron 走查（零花费：只有远端模型是本机 loopback 假模型，隔离资料目录）。
//
// 用户原话（2026-11-08 反馈）：
//   ①「每次切换agent都放到最上面了，我还得波动鼠标弄到最下面，太麻烦了」
//   ②「agent发送的时候……他不会自动滑动，而是卡在我的位置上，导致我还得自己滑右侧的滚轮才能看到下面」
// 协调 2026-11-09 定的行为：切换对话总落到底；收起 / 展开还原到原位；人往上翻着时不被拽；发送就回到底；
// 往上翻着时出现「回到最新」按钮，点了回到底并继续跟。
// 2026-12-27 加：正聊着切到「生成」，对话跟过去、画布同一帧铺好；没聊过、或在画布上亲手收过，画布全宽。
//
// 每条检查都记下来、不在第一条红上停：修之前在 main 上跑，要看清哪几条红（证明复现了用户说的），
// 修之后同一条走查全绿。和用户那次的差别：用户用的是真模型，这里是本机假模型按固定节奏吐字。
//
// 拍板图断言：board:ConversationJumpToLatest/button（按钮出现 / 隐藏、文案、点了回到底并继续跟）。
import fs from 'node:fs'
import path from 'node:path'
import { clickOrFail, expect, expectAbsent, proveProbe, screenshotSettled } from './_assert.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import {
  ASSISTANT_MESSAGE, CANVAS_PANEL, COLLAPSE_BUTTON, COLLAPSED_DOCK, COMPOSER, CREATION_PANEL, HISTORY_BUTTON, THREAD_ROW, USER_BUBBLE, V4_FLOW,
  chooseAssistantModel, createRuntimeWalk, expandResidentPanel, newConversation, sendCreation, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { MIN_WINDOW } from './_minWindow.mjs'

const FLOW = `${CREATION_PANEL} ${V4_FLOW}`
const JUMP = `${CREATION_PANEL} [data-v4-control="jump-latest"]`
const RUNNING = `${CREATION_PANEL} ${COMPOSER}[data-mode="running"]`
const AT_BOTTOM_PX = 24
const FOLLOW_SLACK_PX = 70
const TURNS_PER_THREAD = 5
const PARAGRAPH = '雨夜的街道上霓虹倒映在积水里，主角撑伞穿过人群，镜头从背后跟上，脚步声和雨声叠在一起，远处的电车灯一闪而过。'
const STREAM_CHUNK_CHARS = 12
const STREAM_INTERVAL_MS = 40

/** 每一轮回答：带上这一轮的标记，八段长正文（够在最小窗里撑出好几屏）。 */
function longReply(marker) {
  return Array.from({ length: 8 }, (_, index) => `${marker} 第 ${index + 1} 段：${PARAGRAPH}`).join('\n\n')
}
/** 流式那一轮：约 3000 字，12 字一帧、40ms 一帧（约 10 秒）。 */
function streamReply(marker) {
  return `${marker} ` + Array.from({ length: 50 }, (_, index) => `${index + 1}. ${PARAGRAPH}`).join('\n\n')
}

const walk = await createRuntimeWalk('agent-conversation-follow')
const checks = []
const record = (round, check, pass, detail) => {
  checks.push({ round, check, pass: Boolean(pass), detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} [${round}] ${check} ${JSON.stringify(detail)}`)
}
/** 这一轮的标记 = 最后一条用户消息里最后出现的那个（请求里带着整段历史，前几轮的标记也在里面）。 */
function turnMarker(body) {
  const users = (Array.isArray(body?.messages) ? body.messages : []).filter((message) => message?.role === 'user')
  return flattenRequestText({ messages: users.slice(-1) }).match(/CF-[A-Za-z0-9-]+/g)?.at(-1) ?? 'CF-X'
}
let replyMode = 'text'
walk.fixture.respond({
  label: 'conversation follow replies',
  match: () => true,
  reply: (body) => {
    const marker = turnMarker(body)
    walk.report.fixtureTurns ??= []
    walk.report.fixtureTurns.push({ marker, mode: replyMode })
    return replyMode === 'stream'
      ? { type: 'stream', text: streamReply(marker), chunkChars: STREAM_CHUNK_CHARS, intervalMs: STREAM_INTERVAL_MS }
      : { type: 'text', text: longReply(marker) }
  },
})

let failure
try {
  const { win } = await walk.start({ first: true })
  await win.evaluate(() => {
    localStorage.setItem('nomi:locale:v1', 'zh-CN')
    localStorage.setItem('nomi-color-scheme', 'light')
  })
  await win.reload()
  await walk.newProject()
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  // 最矮的窗（高取最小窗 MIN_WINDOW.height）：面板只剩四百多像素高，几轮长回答才真的溢出（大窗里装得下，滚动位置恒 0，检查都是恒真式）。
  // 宽取 1100 = 最窄的仍停靠窗：最小窗 700 宽低于窄窗阈值 1060，停靠的面板会临时收成小球，这里要量的是停靠栏。
  // NOMI_FOLLOW_WIDTH=700（= 最小窗宽）再跑一遍：此时 Agent 是浮在画布上的浮窗，面板默认是小球，先点开再量；
  // 对话流是同一个组件，跟到底的数应与 1100 停靠时一样（2026-11 实测两个宽度的流式跟随都是 zh-light 104 / en-dark 83 px，同一处红）。
  const followWidth = Number(process.env.NOMI_FOLLOW_WIDTH) || 1100
  await walk.resizeWindow(followWidth, MIN_WINDOW.height)
  if (followWidth < 1060) await expandResidentPanel(win)
  walk.report.window = await win.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const panel = win.locator(CREATION_PANEL)
  const flow = win.locator(FLOW)
  const geometry = () => flow.evaluate((node) => ({
    top: Math.round(node.scrollTop), height: node.scrollHeight, client: node.clientHeight,
    gap: Math.round(node.scrollHeight - node.scrollTop - node.clientHeight),
  }))
  const shot = async (label, target = panel) => {
    const file = path.join(walk.outputDir, `${String(walk.report.screenshots.length + 1).padStart(2, '0')}-${label}.png`)
    await screenshotSettled(target, { path: file })
    walk.report.screenshots.push(file)
  }
  /** 像人那样滚：鼠标停在对话流上转滚轮（负数往上）。 */
  const wheel = async (deltaY) => {
    const box = await flow.boundingBox()
    await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await win.mouse.wheel(0, deltaY)
    await win.waitForTimeout(250)
  }
  const sendTurn = async (marker) => {
    replyMode = 'text'
    await sendCreation(win, `${marker}：写下一段分镜说明`)
    await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy: panel.locator(ASSISTANT_MESSAGE).filter({ hasText: `${marker} 第 8 段` }).last() })
  }
  /** 切到另一条对话（按名字认，名字就是那条的第一句），等它的标记出现在流里。 */
  const switchThread = async (toMarkerPrefix) => {
    await clickOrFail(win.locator(`${CREATION_PANEL} ${HISTORY_BUTTON}`), '打开会话列表')
    await clickOrFail(win.locator(THREAD_ROW).locator('button:not([aria-current])').filter({ hasText: toMarkerPrefix }), `按名字切到 ${toMarkerPrefix} 那条对话`)
    await expect(panel.locator(USER_BUBBLE).filter({ hasText: toMarkerPrefix }).first()).toBeAttached({ timeout: stationTimeout({ operations: 2 }) })
  }
  /** 挂载时可能还没执行滚到底的 RAF。保留初值，逐帧检查 250ms 内落底且不回弹，1 秒时复核。 */
  const landing = async () => {
    const frames = await flow.evaluate(async (node) => {
      const gap = () => Math.round(node.scrollHeight - node.scrollTop - node.clientHeight)
      const start = performance.now()
      const samples = [{ t: 0, gap: gap() }]
      while (samples.at(-1).t < 250) {
        await new Promise(requestAnimationFrame)
        samples.push({ t: performance.now() - start, gap: gap() })
      }
      return samples
    })
    const elapsed = frames.at(-1).t
    await win.waitForTimeout(Math.max(0, 1000 - elapsed))
    const after = await geometry()
    const settled = frames.findIndex((f) => f.t <= 250 && f.gap <= AT_BOTTOM_PX)
    const later = settled < 0 ? [] : frames.slice(settled + 1)
    const maxAfterSettleGap = later.length ? Math.max(...later.map((f) => f.gap)) : null
    const bounced = (maxAfterSettleGap !== null && maxAfterSettleGap > AT_BOTTOM_PX)
      || frames.some((f, i) => i > 0 && f.gap > frames[i - 1].gap + AT_BOTTOM_PX)
    return {
      at0: frames[0].gap, at250: (frames.find((f) => f.t >= 250) ?? frames.at(-1)).gap, at1000: after.gap,
      settledAtMs: frames[settled]?.t ?? null, maxAfterSettleGap, bounced, framesCount: frames.length,
      height: after.height, client: after.client,
    }
  }
  const landedAtBottom = (sample) => sample.at250 <= AT_BOTTOM_PX && sample.at1000 <= AT_BOTTOM_PX
    && sample.settledAtMs !== null && sample.settledAtMs <= 250 && !sample.bounced
  /** 圆钮整个落在那条渐隐的实色里：字到它跟前就淡没了，不会从它边上露出来。 */
  const jumpOffText = async () => {
    const seen = await win.locator(JUMP).evaluate((button) => {
      const strip = button.closest('[data-v4-jump-strip]')
      if (!strip) return { strip: false }
      const box = strip.getBoundingClientRect()
      const solid = Number(/([\d.]+)%/.exec(getComputedStyle(strip).backgroundImage)?.[1] ?? 0) / 100
      return { strip: true, solidFrom: Math.round(box.bottom - box.height * solid), buttonTop: Math.round(button.getBoundingClientRect().top) }
    })
    return [seen.strip && seen.buttonTop >= seen.solidFrom, seen]
  }
  const jumpVisible = () => win.locator(JUMP).isVisible().catch(() => false)

  // ── 种两条长对话：A、B 各 5 轮 ───────────────────────────────────────────
  for (let turn = 1; turn <= TURNS_PER_THREAD; turn += 1) await sendTurn(`CF-A-${turn}`)
  await wheel(-900)
  walk.report.leftThreadA = await geometry()
  if (walk.report.leftThreadA.gap < 300) throw new Error('离开 A 前没有真的往上翻，切回落点检查缺少阅读位置这个前提')
  const userBubbles = panel.locator(USER_BUBBLE)
  const userBubbleProof = await proveProbe(userBubbles, 'A 会话能找到已发送的用户消息')
  const doneStatus = panel.locator('[data-v4-header-status="done"]')
  const doneProof = await proveProbe(doneStatus, 'A 会话刚答完，顶上写着「刚做完」')
  await newConversation(win, CREATION_PANEL)
  await expectAbsent(userBubbles, { provenBy: userBubbleProof, message: '新会话不带旧用户消息' })
  // 新对话是一页从头看的内容：窗口矮到要滚的时候停在第一行，不停在最底下；上一段的「刚做完」也不带过来。
  const opened = await geometry()
  walk.report.openedBlank = opened
  expect(opened.height, '新对话在这个窗口里要滚才证得了东西').toBeGreaterThan(opened.client)
  expect(opened.top, '新对话没有从第一行看起').toBe(0)
  await expectAbsent(doneStatus, { provenBy: doneProof, message: '新对话顶上不带上一段的「刚做完」' })
  await shot('new-conversation-from-top')
  for (let turn = 1; turn <= TURNS_PER_THREAD; turn += 1) await sendTurn(`CF-B-${turn}`)
  const seeded = await geometry()
  walk.report.flowOverflowPx = seeded.height - seeded.client
  if (seeded.height - seeded.client < 1500) throw new Error(`两条对话只溢出 ${seeded.height - seeded.client}px，切换落点的检查证不了任何东西`)

  /** 一轮：切线程落点（A→B→A，离开 B 时人翻在半路）、收起 / 展开还原、往上翻时不被拽 + 回到最新、流式跟随、往上翻着发送回到底。 */
  async function round(locale, label) {
    // ① 切线程落点。当前在 B 的底部。
    await switchThread('CF-A-')
    const toA = await landing()
    record(label, 'switch-B-to-A-lands-at-bottom', landedAtBottom(toA), toA)
    await shot(`${label}-switch-to-A`)
    await switchThread('CF-B-')
    const toB = await landing()
    record(label, 'switch-A-to-B-lands-at-bottom', landedAtBottom(toB), toB)
    await shot(`${label}-switch-to-B`)
    // 离开 B 时人正翻在半路：切回 A 仍要落到底（不把 B 的「我在读」带过去）。
    await wheel(-1200)
    const leftB = await geometry()
    await switchThread('CF-A-')
    const backToA = await landing()
    record(label, 'switch-back-to-A-after-reading-B-midway-lands-at-bottom', landedAtBottom(backToA), { leftBGap: leftB.gap, ...backToA })
    await shot(`${label}-switch-back-to-A`)

    // ② 收起 / 展开还原（09-01 §11.2）：翻到中间收起，展开回到原处；在底部收起，展开仍在底部。
    const middle = await geometry()
    await wheel(-Math.round((middle.height - middle.client) / 2))
    const beforeCollapse = await geometry()
    await clickOrFail(panel.locator(COLLAPSE_BUTTON), '翻在中间时收起面板')
    await expect(win.locator(COLLAPSED_DOCK)).toBeVisible()
    await win.waitForTimeout(300)
    await expandResidentPanel(win)
    await win.waitForTimeout(500)
    const afterExpand = await geometry()
    record(label, 'collapse-expand-restores-midway-position', Math.abs(afterExpand.top - beforeCollapse.top) <= AT_BOTTOM_PX,
      { before: beforeCollapse.top, after: afterExpand.top })
    await wheel(100_000)
    await expect.poll(async () => (await geometry()).gap, { message: '滚回底部这一步没生效' }).toBeLessThanOrEqual(AT_BOTTOM_PX)
    await clickOrFail(panel.locator(COLLAPSE_BUTTON), '在底部时收起面板')
    await expect(win.locator(COLLAPSED_DOCK)).toBeVisible()
    await win.waitForTimeout(300)
    await expandResidentPanel(win)
    await win.waitForTimeout(500)
    const bottomExpand = await geometry()
    record(label, 'collapse-expand-at-bottom-stays-at-bottom', bottomExpand.gap <= AT_BOTTOM_PX, bottomExpand)
    // 收起还原的失败不能污染下一项：用真实滚轮重新建立流式跟随的底部前提。
    await wheel(100_000)
    await expect.poll(async () => (await geometry()).gap, { message: '流式检查开始前未回到底部' }).toBeLessThanOrEqual(AT_BOTTOM_PX)
    record(label, 'jump-latest-hidden-at-bottom', !(await jumpVisible()), {})

    // ③ 流式跟随：停在底部，假模型吐约 3000 字；每帧采样距底多少。
    replyMode = 'stream'
    const marker = `CF-A-${label}-stream`
    const assistantBefore = await panel.locator(ASSISTANT_MESSAGE).count()
    await flow.evaluate((node) => {
      const samples = []
      window.__cfFollow = { samples, stop: false }
      const tick = () => {
        samples.push(node.scrollHeight - node.scrollTop - node.clientHeight)
        if (!window.__cfFollow.stop) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await sendCreation(win, `${marker}：把这场戏拆成五十个镜头`)
    await expect(win.locator(RUNNING)).toBeVisible({ timeout: stationTimeout() })
    const streaming = panel.locator(ASSISTANT_MESSAGE).nth(assistantBefore)
    await expect.poll(async () => (await streaming.textContent().catch(() => ''))?.length ?? 0, { message: '流式正文迟迟没开始吐', timeout: stationTimeout({ operations: 2 }) }).toBeGreaterThan(400)
    const followSamples = await win.evaluate(() => window.__cfFollow.samples.slice())
    // 吐到一半：人往上翻 600px，接下来的 20 帧不许把他拽走，「回到最新」要出现。
    await wheel(-600)
    const scrolledUp = await geometry()
    const charsAtScroll = (await streaming.textContent())?.length ?? 0
    await win.waitForTimeout(20 * STREAM_INTERVAL_MS)
    const afterChunks = await geometry()
    const charsAfter = (await streaming.textContent())?.length ?? 0
    await win.evaluate(() => { window.__cfFollow.stop = true })
    const maxGap = Math.max(...followSamples)
    record(label, 'streaming-follows-while-at-bottom', followSamples.length > 20 && maxGap <= FOLLOW_SLACK_PX,
      { frames: followSamples.length, maxGap: Math.round(maxGap) })
    record(label, 'scrolled-up-reader-is-not-dragged', charsAfter - charsAtScroll >= 100 && Math.abs(afterChunks.top - scrolledUp.top) <= 1,
      { before: scrolledUp.top, after: afterChunks.top, gapAfterScroll: scrolledUp.gap, streamedChars: charsAfter - charsAtScroll })
    const jumpShown = await jumpVisible()
    let jumpLabelOk = false
    if (jumpShown) {
      try {
        const expected = uiText(locale, 'agentPanelV4.jumpToLatest')
        jumpLabelOk = (await win.locator(JUMP).getAttribute('aria-label')) === expected && (await win.locator(JUMP).getAttribute('title')) === expected
      } catch { jumpLabelOk = false }
    }
    // board:ConversationJumpToLatest/button —— 往上翻着时出现、名字是词典里那句。
    record(label, 'jump-latest-appears-when-scrolled-up', jumpShown && jumpLabelOk, { visible: jumpShown, labelOk: jumpLabelOk })
    await shot(`${label}-scrolled-up-jump-latest`)
    if (jumpShown) record(label, 'jump-latest-does-not-sit-on-text', ...await jumpOffText())
    if (jumpShown) {
      await clickOrFail(win.locator(JUMP), '点「回到最新」')
      await win.waitForTimeout(400)
      const afterJump = await geometry()
      await win.waitForTimeout(600)
      const stillFollowing = await geometry()
      record(label, 'jump-latest-returns-to-bottom-and-keeps-following', afterJump.gap <= AT_BOTTOM_PX && stillFollowing.gap <= FOLLOW_SLACK_PX,
        { afterJump: afterJump.gap, after600ms: stillFollowing.gap })
      record(label, 'jump-latest-hides-after-click', !(await jumpVisible()), {})
      await shot(`${label}-after-jump-to-latest`)
    } else {
      record(label, 'jump-latest-returns-to-bottom-and-keeps-following', false, { reason: '没有「回到最新」按钮' })
    }
    await expect(win.locator(RUNNING)).toBeHidden({ timeout: stationTimeout({ operations: 4 }) })
    await win.waitForTimeout(300)
    const streamEnd = await geometry()
    record(label, 'streaming-ends-at-bottom', streamEnd.gap <= AT_BOTTOM_PX, streamEnd)

    // ④ 人正往上翻着时发送：回到底，自己刚发的那句看得见。
    await wheel(-1500)
    const upBeforeSend = await geometry()
    const sendMarker = `CF-A-${label}-send`
    replyMode = 'text'
    await sendCreation(win, `${sendMarker}：再补一段`)
    await expect(panel.locator(USER_BUBBLE).filter({ hasText: sendMarker })).toBeAttached({ timeout: stationTimeout() })
    await win.waitForTimeout(300)
    const bubbleSeen = await geometry()
    await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy: panel.locator(ASSISTANT_MESSAGE).filter({ hasText: `${sendMarker} 第 8 段` }).last() })
    await win.waitForTimeout(300)
    const replySeen = await geometry()
    record(label, 'send-while-scrolled-up-returns-to-bottom', upBeforeSend.gap > 300 && bubbleSeen.gap <= AT_BOTTOM_PX && replySeen.gap <= AT_BOTTOM_PX,
      { gapBeforeSend: upBeforeSend.gap, afterBubble: bubbleSeen.gap, afterReply: replySeen.gap })
  }

  await expect(win.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'light')
  await round('zh-CN', 'zh-light')

  // 英文 · 暗色：只重载渲染层，同一个项目、同两条对话。重载 = 面板重新挂载：落点也要在底。
  await win.evaluate(() => {
    localStorage.setItem('nomi:locale:v1', 'en')
    localStorage.setItem('nomi-color-scheme', 'dark')
  })
  await win.reload()
  await clickOrFail(win.getByRole('button', { name: uiText('en', 'workspace.creationTab'), exact: true }), '切回创作区')
  await expandResidentPanel(win)
  await expect(win.locator('html')).toHaveAttribute('data-mantine-color-scheme', 'dark')
  await expect(panel.locator(USER_BUBBLE).first()).toBeAttached({ timeout: stationTimeout({ operations: 2 }) })
  const reloaded = await landing()
  record('en-dark', 'reload-lands-at-bottom', landedAtBottom(reloaded), reloaded)
  // 当前是 A；round 先切到 A 要求在 B，先切一次 B。
  await switchThread('CF-B-')
  await round('en', 'en-dark')

  // 另两种组合只拍按钮：中文暗色、英文亮色。
  for (const [locale, scheme, label] of [['zh-CN', 'dark', 'zh-dark'], ['en', 'light', 'en-light']]) {
    await win.evaluate(({ locale: nextLocale, scheme: nextScheme }) => {
      localStorage.setItem('nomi:locale:v1', nextLocale)
      localStorage.setItem('nomi-color-scheme', nextScheme)
    }, { locale, scheme })
    await win.reload()
    await clickOrFail(win.getByRole('button', { name: uiText(locale, 'workspace.creationTab'), exact: true }), '切回创作区')
    await expandResidentPanel(win)
    await expect(win.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme)
    await expect(panel.locator(USER_BUBBLE).first()).toBeAttached({ timeout: stationTimeout({ operations: 2 }) })
    await win.waitForTimeout(500)
    await wheel(-900)
    const shown = await jumpVisible()
    record(label, 'jump-latest-appears-when-scrolled-up', shown, {})
    await shot(`${label}-scrolled-up-jump-latest`)
  }

  // ⑤ 正聊着切到「生成」：对话跟过来，画布每一帧都和右边那栏（或窗边）贴着，不露一条空底。
  /** 点一下，逐帧记画布右边到「右边那栏的左缘 / 内容区右缘」还差多少；只记画布露着的帧。 */
  const canvasSeams = async (act) => {
    await win.evaluate(() => {
      const samples = []
      window.__cfSeam = { samples, stop: false }
      const tick = () => {
        const canvas = document.querySelector('.workbench-generation__surface')?.getBoundingClientRect()
        const pane = document.querySelector('.workbench-generation [data-assistant-pane]')?.getBoundingClientRect()
        const edge = document.querySelector('.workbench-generation')?.getBoundingClientRect().right
        if (canvas?.width) samples.push(Math.round((pane?.width ? pane.left : edge) - canvas.right))
        if (!window.__cfSeam.stop) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await act()
    await win.waitForTimeout(700)
    const samples = await win.evaluate(() => { window.__cfSeam.stop = true; return window.__cfSeam.samples })
    return { frames: samples.length, widest: Math.max(...samples) }
  }
  const tab = (key) => win.getByRole('button', { name: uiText('en', key), exact: true })
  const canvasPanel = win.locator(CANVAS_PANEL)
  const flush = (seam) => seam.frames > 10 && seam.widest <= 1
  // 画布第一次打开要现拉，先带着 A 进一次再量；下面两处「画布上没有助手」也靠这一次证明看得见它。
  await clickOrFail(tab('workspace.generationTab'), '第一次去画布')
  await expect(win.locator('.generation-canvas-v2__stage')).toBeVisible({ timeout: stationTimeout({ operations: 2 }) })
  const canvasPanelProof = await proveProbe(canvasPanel, '正聊着切到画布，助手开在画布右边')
  await clickOrFail(tab('workspace.creationTab'), '从画布回创作区')
  // 没聊过的新对话：画布全宽，右下站着纸人。
  await newConversation(win, CREATION_PANEL, 'en')
  await expectAbsent(userBubbles, { provenBy: userBubbleProof, message: '这段新对话一句话都没说过' })
  await clickOrFail(tab('workspace.generationTab'), '没聊过就去画布')
  await expect(win.locator('.generation-canvas-v2__stage')).toBeVisible()
  await expectAbsent(canvasPanel, { provenBy: canvasPanelProof, message: '没聊过就切到画布，助手不跟过来' })
  await shot('canvas-nothing-said', win)
  await clickOrFail(tab('workspace.creationTab'), '回创作区')
  await switchThread('CF-A-')
  const carried = await canvasSeams(() => clickOrFail(tab('workspace.generationTab'), '正聊着切到画布'))
  await expect(canvasPanel.locator(USER_BUBBLE).filter({ hasText: 'CF-A-' }).first(), '正聊着切到画布，对话没有跟过来').toBeVisible()
  record('canvas', 'canvas-meets-the-panel-on-every-frame', flush(carried), carried)
  await shot('canvas-conversation-comes-along', win)
  const closed = await canvasSeams(() => clickOrFail(canvasPanel.locator(COLLAPSE_BUTTON), '在画布上收起'))
  record('canvas', 'canvas-fills-the-frame-the-panel-leaves', flush(closed), closed)
  await clickOrFail(tab('workspace.creationTab'), '再回创作区')
  await clickOrFail(tab('workspace.generationTab'), '收过之后再去画布')
  await expect(win.locator('.generation-canvas-v2__stage')).toBeVisible()
  await expectAbsent(canvasPanel, { provenBy: canvasPanelProof, message: '在画布上亲手收过，再切过来还是收着' })
  await shot('canvas-closed-by-hand', win)

  walk.report.checks = checks
  const red = checks.filter((entry) => !entry.pass)
  walk.report.red = red.map((entry) => `${entry.round}/${entry.check}`)
  walk.report.verified = checks.filter((entry) => entry.pass).map((entry) => `${entry.round}/${entry.check}`)
  fs.writeFileSync(path.join(walk.outputDir, 'checks.json'), JSON.stringify(checks, null, 1))
  console.log(`checks: ${checks.length - red.length} green / ${red.length} red`)
  if (red.length) throw new Error(`跟到底走查有 ${red.length} 条红：${walk.report.red.join('、')}`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await walk.finish(failure)
}
