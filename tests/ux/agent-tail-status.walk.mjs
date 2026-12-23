#!/usr/bin/env node
// P0-U1 回复尾状态行：真 Electron + 原生 lane + 本机回环 SSE。
// 一轮里依次看到「正在想 → 工具名 → 正在看结果 → 正在回复」，工具返回到模型首字之间逐帧都有尾行（设计卡 ★1 指标）；
// 在跑 + 草稿时 ■ 与 ↑ 并排；点 ■ 后尾行变「已停止 · 继续 ›」且用时冻结。
// NOMI_WALK_LOCALE=en 跑英文；NOMI_WALK_SCHEME=dark 跑暗色。四组：zh/light、zh/dark、en/light、en/dark。
import assert from 'node:assert/strict'
import { clickOrFail, expect, expectAbsent, proveProbe } from './_assert.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { FIXTURE_TEXT_MODEL_LABEL } from './agent-runtime-fixture.mjs'
import { CANVAS_PANEL, COMPOSER, COMPOSER_INPUT, COMPOSER_SEND, COMPOSER_STOP, chooseAssistantModel, createRuntimeWalk,
  expandResidentPanel, hasToolResult, openCanvas, recorded, sendCanvas } from './agent-runtime-walk-support.mjs'

const locale = process.env.NOMI_WALK_LOCALE === 'en' ? 'en' : 'zh-CN'
const scheme = process.env.NOMI_WALK_SCHEME === 'dark' ? 'dark' : 'light'
const tag = `${locale === 'en' ? 'en' : 'zh'}-${scheme}`
const TAIL = '[data-v4-tail]'
const tailOf = (kind) => `[data-v4-tail="${kind}"]`
const reasoning = 'Check the canvas first, then decide the next shot. '.repeat(6)
const PARTIAL = locale === 'en' ? 'TAIL_PARTIAL: start with one second of room tone' : 'TAIL_PARTIAL：开头先留一秒环境声'

const walk = await createRuntimeWalk(`tail-status-${tag}`)
walk.report.locale = locale
walk.report.scheme = scheme
let failure
try {
  const { win } = await walk.start({ first: true })
  await walk.resizeWindow(1440, 900)
  await walk.newProject()
  await win.evaluate(({ locale, scheme }) => {
    localStorage.setItem('nomi:locale:v1', locale)
    localStorage.setItem('nomi-color-scheme', scheme)
  }, { locale, scheme })
  await win.reload()
  await clickOrFail(win.getByRole('button', { name: uiText(locale, 'workspace.creationTab'), exact: true }), '切回创作区')
  await expandResidentPanel(win)
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  await openCanvas(win)
  const panel = win.locator(CANVAS_PANEL)

  const think = walk.fixture.expectText({ label: 'hold in reasoning', match: () => true, reply: { type: 'hold', reasoning } })
  const afterTool = walk.fixture.expectText({ label: 'hold silent after the tool result',
    match: (body) => hasToolResult(body, 'tail-read'), reply: { type: 'hold' } })
  await sendCanvas(win, locale === 'en' ? 'Look at the canvas, then tell me the next step.' : '看一下画布，再告诉我下一步。')
  await recorded(think.received, 'reasoning request')

  // ① 正在想：三柱在动、role=status、秒数来自主进程起点。
  await expect(panel.locator(tailOf('thinking'))).toContainText(uiText(locale, 'agentPanelV4.thinkingLabel'))
  await expect(panel.locator(`${tailOf('thinking')}[role="status"] [data-nomi-pulse-mark="live"]`)).toHaveCount(1)
  await expect(panel.locator(`${tailOf('thinking')} [data-v4-tail-elapsed]`)).toHaveText(/^[1-9]\d*s$/)
  await walk.snap(`${tag}-tail-thinking`)

  // ② 工具 → 正在看结果：放行工具调用后在页面里逐帧采样，直到下一次请求已到、模型还没出字。
  await panel.evaluate((root) => {
    const frames = []
    window.__tailFrames = frames
    const tick = () => {
      const tail = root.querySelector('[data-v4-tail]')
      frames.push(tail ? tail.getAttribute('data-v4-tail') : null)
      if (!window.__tailStop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  think.release({ type: 'tool', id: 'tail-read', name: 'look_at_canvas', args: {} })
  await recorded(afterTool.received, 'request after the tool result')
  await expect(panel.locator(tailOf('synthesizing'))).toContainText(uiText(locale, 'agentPanelV4.tailStatus.synthesizing'))
  await win.waitForTimeout(600)
  const frames = await panel.evaluate(() => { window.__tailStop = true; return window.__tailFrames })
  walk.report.tailFrames = { total: frames.length, kinds: [...new Set(frames)] }
  assert.ok(frames.length >= 10, `采样帧太少（${frames.length}），量不出「逐帧有尾行」`)
  assert.ok(frames.every((kind) => kind !== null), `工具返回到首字之间有 ${frames.filter((k) => k === null).length}/${frames.length} 帧没有尾行`)
  assert.ok(frames.includes('synthesizing'), `采样里没见到「正在看结果」：${[...new Set(frames)].join(',')}`)
  await walk.snap(`${tag}-tail-synthesizing`)

  // ③ 正在回复：慢慢吐字（每 250ms 三个字，约 20 秒才说完），够在说话途中看 ■/↑ 并排、再点 ■。
  afterTool.release({ type: 'stream', text: `${PARTIAL} ${'.'.repeat(240)}`, chunkChars: 3, intervalMs: 250 })
  await expect(panel).toContainText(PARTIAL)
  await expect(panel.locator(tailOf('streaming'))).toContainText(uiText(locale, 'agentPanelV4.tailStatus.streaming'))
  await walk.snap(`${tag}-tail-streaming`)

  // ④ 在跑 + 草稿：■ 与 ↑ 并排；空框只剩 ■。
  const input = panel.locator(`${COMPOSER} ${COMPOSER_INPUT}`)
  await input.fill(locale === 'en' ? 'Also keep the wide shot' : '再留一个远景')
  await expect(panel.locator(`${COMPOSER}[data-mode="running"] ${COMPOSER_SEND}`)).toHaveCount(2)
  const pair = await panel.locator(`${COMPOSER}[data-mode="running"] ${COMPOSER_SEND}`).evaluateAll((buttons) =>
    buttons.map((button) => { const r = button.getBoundingClientRect(); return { intent: button.dataset.v4SendIntent, x: r.x, w: r.width, h: r.height } }))
  assert.deepEqual(pair.map((b) => b.intent), ['stop', 'send'])
  assert.ok(pair.every((b) => Math.round(b.w) === 28 && Math.round(b.h) === 28), `■ / ↑ 不是 28×28：${JSON.stringify(pair)}`)
  assert.equal(Math.round(pair[1].x - pair[0].x - pair[0].w), 6, `■ 与 ↑ 间距不是 6：${JSON.stringify(pair)}`)
  await walk.snap(`${tag}-composer-stop-send-pair`)
  // 基线：顶栏状态词这条通道确实渲染着（在跑时是 running），后面「不说刚做完」才不是空话。
  const headerProof = await proveProbe(panel.locator('[data-v4-header-status="running"]'), '在跑时顶栏状态词 running')

  // ⑤ 点 ■：回合停下、草稿留着；尾行「已停止 · 继续 ›」，用时冻结。
  await clickOrFail(panel.locator(COMPOSER_STOP), '停止当前回合')
  await expect(panel.locator(COMPOSER)).not.toHaveAttribute('data-mode', 'running')
  await expect(input).toContainText(locale === 'en' ? 'Also keep the wide shot' : '再留一个远景')
  const stopped = panel.locator(tailOf('stopped'))
  await expect(stopped).toContainText(uiText(locale, 'agentPanelV4.stoppedNotice'))
  await expect(stopped.getByRole('button', { name: uiText(locale, 'agentPanelV4.continue'), exact: true })).toBeVisible()
  await expect(stopped.locator('[data-nomi-pulse-mark="still"]')).toHaveCount(1)
  const frozen = await stopped.locator('[data-v4-tail-elapsed]').textContent()
  await win.waitForTimeout(1500)
  await expect(stopped.locator('[data-v4-tail-elapsed]')).toHaveText(frozen ?? '')
  await expect(panel.locator(TAIL)).toHaveCount(1)
  // 叫停不是做完：顶栏不能在尾行说「已停止」的同时说「刚做完」（同读主进程那份 activity）。
  await expectAbsent(panel.locator('[data-v4-header-status="done"]'), { provenBy: headerProof, message: '叫停后顶栏不说「刚做完」' })
  await walk.snap(`${tag}-tail-stopped`)

  walk.report.verified = ['tail-thinking-live-mark', 'every-frame-between-tool-and-first-token-has-tail',
    'tail-synthesizing', 'tail-streaming', 'stop-send-pair-28-gap-6', 'stop-keeps-draft', 'stopped-tail-frozen-time-continue', 'header-not-done-after-stop']
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure) }
