#!/usr/bin/env node
// 「已用」（上下文占用）在叫停后不归零：真 Electron + 原生 lane + 本机回环 SSE。
// 复现的是用户在 2026-12-20 走查截图里看到的：第一轮正常答完「已用 11」，第二轮说到一半点 ■，变成「已用 0」。
// 根因：pi-ai 每条回复的 usage 先填四个 0，供应商的用量报文在流的最后才到；半路叫停时那四个 0 被当成了测量值。
// 预期：叫停那条没报过用量，「已用」在上一次真量到的数上接着估，只会多不会少。
import { clickOrFail, expect } from './_assert.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, FIXTURE_USAGE, flattenRequestText } from './agent-runtime-fixture.mjs'
import { COMPOSER, COMPOSER_MODEL, COMPOSER_SEND, CREATION_PANEL, chooseAssistantModel, createRuntimeWalk,
  recorded, sendCreation, waitForV4TurnIdle } from './agent-runtime-walk-support.mjs'

const FIRST = 'USAGE_FIRST：先答一句。'
const SECOND = 'USAGE_SECOND：这一句我会半路叫停。'
const PARTIAL = 'USAGE_PARTIAL：开头先留一秒环境声'
const CONTEXT = `${CREATION_PANEL} [data-v4-control="context"]`

const walk = await createRuntimeWalk('context-usage-stop')
let failure
try {
  const { win } = await walk.start({ first: true })
  await walk.newProject()
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  await clickOrFail(win.locator(`${CREATION_PANEL} ${COMPOSER_MODEL}`), '收起模型设置')

  // ① 第一轮正常答完：供应商报了用量，「已用」是 prompt + cached（fixture 的 prompt_tokens 已含 cached）加上刚答的这一句。
  const first = walk.fixture.expectText({ label: 'settled reply with usage',
    match: (body) => flattenRequestText(body).includes(FIRST), reply: { type: 'text', text: 'USAGE_DONE' } })
  await sendCreation(win, FIRST)
  await recorded(first.received, 'first request')
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL })
  const used = async () => Number((await win.locator(CONTEXT).innerText()).replace(/\D/g, ''))
  await expect.poll(used).toBeGreaterThanOrEqual(FIXTURE_USAGE.prompt_tokens)
  const before = await used()
  walk.report.contextBeforeStop = before
  await walk.snap('context-after-first-reply')

  // ② 第二轮说到一半叫停：这条回复永远等不到用量报文。
  const held = walk.fixture.expectText({ label: 'second reply held mid-stream',
    match: (body) => flattenRequestText(body).includes(SECOND), reply: { type: 'hold', text: PARTIAL } })
  await sendCreation(win, SECOND)
  await recorded(held.received, 'second request')
  await expect(win.locator(CREATION_PANEL)).toContainText(PARTIAL)
  await clickOrFail(win.locator(`${CREATION_PANEL} ${COMPOSER}[data-mode="running"] ${COMPOSER_SEND}`), '停止当前回答')
  await expect(win.locator(`${CREATION_PANEL} ${COMPOSER}`)).toHaveAttribute('data-mode', 'idle')

  // ③ 叫停后「已用」不归零：第一轮量到的数还在，加上他刚说的和答到一半的。
  await expect.poll(used).toBeGreaterThanOrEqual(before)
  walk.report.contextAfterStop = await used()
  await walk.snap('context-after-stop')
  walk.report.verified = ['context-known-after-settled-reply', 'context-kept-after-stop']
} catch (error) { failure = error; process.exitCode = 1 }
finally { await walk.finish(failure) }
