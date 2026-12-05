#!/usr/bin/env node
// 真上游检查 · GPT-6.1 Sol 走 Responses：一轮要连用两次工具的 Agent 任务，在真应用里按创作者那一步跑。
// （设计卡 docs/plan/2026-11-22-gpt6-responses.md ★9「付费冒烟」；取代要明文 Key 的 tests/smoke/gpt6ResponsesSmoke.mts。）
//
// 要回答两件只有真中转站才知道的事：
//   ① APIMart 回不回推理条目（reasoning + encrypted_content）；
//   ② 第 2、3 次请求把推理条目原样带回、又不带 `include` 时，中转站收不收。
// 判据逐项照实打出来、不合成一个总结论（①②各自单列）：
//   R1 每次大脑请求都去 /v1/responses      R2 请求恰好 3 次
//   R3 第 1 次响应返回了推理条目            R4 第 2 次响应返回了推理条目
//   R5 第 2 次请求原样带回（id + 内容 + 顺序）  R6 第 3 次请求原样带回
//   R7 第 2、3 次请求都没有 include         R8 中转站收了回放（第 2、3 次请求之后回合没出错）
//   R9 两个工具结果都不是错误                R10 最后一句话到了
// 上游一条推理条目都没返回时，R3–R7 记「未验证」、总览是「部分」，不算过。
//
// Key 不经手：真付费走 _paidRun.mjs（Key 由应用从隔离拷贝里自己解密）；脚本里没有任何代理、不读任何请求头。
// 判据只读两处：闸记的出网账本（请求体先脱敏、不含请求头）和 Agent 会话记录（盘上的 JSONL）。
//
//   免费演练（假上游由脚本在本机起，回 Responses 推理条目；一分钱不花）：
//     NO_PROXY=127.0.0.1,localhost NOMI_TEST_NETWORK_GUARD=1 NOMI_PAID_REHEARSAL=no-key node tests/ux/agent-gpt6-responses-real.paid.mjs
//   没做成的版本（只在演练里认）：
//     NOMI_GPT6_WALK_FAKE_REJECT_REPLAY=1   假上游收到带推理条目的回放就回 400（模拟中转站拒收）→ 必须红，且点名「回放被拒」
//   真付费（协调跑，只跑一次，用本机真实资料里的 Key，不设 APIMART_API_KEY）：
//     NOMI_SPEND_OK=1 node tests/ux/agent-gpt6-responses-real.paid.mjs
//   预计 3 次大脑请求（每次输出上限由应用自己定；GPT-6.1 Sol 的价目约一两分钱以内）。
//
// 选档抽检（2d-cat：内置 Astra / Sol 声明了推理以后）：NOMI_GPT6_WALK_THINKING=high 时，发送前在底栏「推理」里选这一档，
// 另判三条（R7 换成「选档时带 include」，那是 pi 的 Responses 协议行为，全文由请求层测试钉）：
//   R11 每次请求都带所选档位 reasoning.effort（读本机转发点收到的全文，演练和真付费同一条路，不再受账本 64KB 截断）
//   R12 上游真按档位推理了：上游终态帧报的推理 token > 0（转发点逐帧读 response.completed；没有这一项时退回看推理摘要）
//   没做成的版本（只在演练里认）：NOMI_GPT6_WALK_FAKE_REJECT_EFFORT=1  假上游收到带 effort 的请求就回 400 → 必须红
//                                 NOMI_GPT6_WALK_FAKE_IGNORE_EFFORT=1  假上游收下档位但推理 token 记 0（12-05 真跑的样子）→ 必须红
// 本机转发点（_responsesObserver.mjs）在两种跑法里都插在应用和上游之间：真付费原样转发到 APIMart，
// 只记请求顶层小字段和响应终态帧（模型、推理回显、用量），一个请求头都不记。
// NOMI_GPT6_WALK_CAP_OUTPUT=<N>：诊断专用，转发点只给缺 max_output_tokens 的请求补上 N（推理参数不动），
// 让 APIMart 按 N 而不是 12.8 万先冻结余额；报告里每次请求记 cappedOutputTokens。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'

import { clickOrFail } from './_assert.mjs'
import { ENV_KEY_VENDOR, redact } from './_paidEnvKey.mjs'
import { openPaidWalk, paidRehearsalTier } from './_paidRun.mjs'
import { startResponsesObserver } from './_responsesObserver.mjs'
import { createRuntimeWalk, CREATION_PANEL, DOCUMENT, chooseAssistantModel, expandResidentPanel, sendCreation, waitForV4TurnIdle } from './agent-runtime-walk-support.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { stationTimeout } from './_station-budget.mjs'

const MODEL = { vendorKey: ENV_KEY_VENDOR, modelKey: 'gpt-6.1-sol' }
const BRAIN_PATH = /\/(?:chat\/completions|responses|messages)$/
const EXPECTED_PATH = '/v1/responses'
const EXPECTED_REQUESTS = 3
const REJECT_REPLAY = process.env.NOMI_GPT6_WALK_FAKE_REJECT_REPLAY === '1'
const SCRIPT = ['第1场 · 海港', '清晨的渔港，雾还没散。老渔民阿福把缆绳一圈圈绕在木桩上。', '远处的汽笛声压着浪头，他回头看了一眼空荡荡的码头。'].join('\n')
// 开头那道题是量具的一部分：GPT-6 这一代按题目难度自适应推理（OpenAI 推理指南：简单任务用更少的 token），
// 12-05 真跑只让它「读两遍说读完了」，high 档三次推理 token 全是 0，档位生没生效、推理条目回不回放都量不出来。
// 题要先想清楚才能答（唯一解 6633），第 1 次响应就该带推理条目，后两次才有东西可回放。
const ASK = '先在心里把这道题想清楚，不要用任何工具算：一个四位数，千位数字是个位数字的 2 倍，百位数字比十位数字大 3，四个数字之和是 18，而且这个数能被 11 整除，求这个数。想清楚以后，再用 read_script 读一遍文稿全文（scope 填 full），等结果回来后再读一遍，两次都读完以后用一句话回答「读完了，答案是某某」。每次只调用一个工具，不要同时调用多个。'

const THINKING = String(process.env.NOMI_GPT6_WALK_THINKING ?? '').trim()
const REJECT_EFFORT = process.env.NOMI_GPT6_WALK_FAKE_REJECT_EFFORT === '1'
const IGNORE_EFFORT = process.env.NOMI_GPT6_WALK_FAKE_IGNORE_EFFORT === '1'
const CAP_OUTPUT = Number(process.env.NOMI_GPT6_WALK_CAP_OUTPUT ?? '') || null

if (REJECT_REPLAY && !paidRehearsalTier()) throw new Error('NOMI_GPT6_WALK_FAKE_REJECT_REPLAY 只在演练里认（NOMI_PAID_REHEARSAL=no-key）；真付费不许带假上游开关（一分钱没花）')
if (REJECT_EFFORT && !paidRehearsalTier()) throw new Error('NOMI_GPT6_WALK_FAKE_REJECT_EFFORT 只在演练里认（NOMI_PAID_REHEARSAL=no-key）；真付费不许带假上游开关（一分钱没花）')
if (IGNORE_EFFORT && !paidRehearsalTier()) throw new Error('NOMI_GPT6_WALK_FAKE_IGNORE_EFFORT 只在演练里认（NOMI_PAID_REHEARSAL=no-key）；真付费不许带假上游开关（一分钱没花）')
if (REJECT_EFFORT && !THINKING) throw new Error('NOMI_GPT6_WALK_FAKE_REJECT_EFFORT 要和 NOMI_GPT6_WALK_THINKING 一起用：不选档就没有 effort 可拒（一分钱没花）')

// ── 演练专用的本机假上游（真付费不起）──────────────────────────────────────────────
// 应用 → 它 → 本机替身（只为让闸的账本记下这一发：大脑请求）；大脑请求的响应由假的 Responses 夹具回。
// 回哪一条按请求里已有几个 function_call_output 定（不按先后排队：多一次别的模型调用不会错位）。
const FAKE_REPLIES = [
  { type: 'message', parts: [
    { type: 'responsesReasoning', id: 'rs_walk_1', encryptedContent: 'ENC_WALK_ONE', summary: 'plan the first read' },
    { type: 'toolCall', id: 'call_walk_1', name: 'read_script', arguments: { scope: 'full' } }], usage: { input: 10, output: 40, reasoning: 32 } },
  { type: 'message', parts: [
    { type: 'responsesReasoning', id: 'rs_walk_2', encryptedContent: 'ENC_WALK_TWO' },
    { type: 'toolCall', id: 'call_walk_2', name: 'read_script', arguments: { scope: 'full' } }], usage: { input: 10, output: 30, reasoning: 20 } },
  { type: 'text', text: '读完了。' },
]
async function startFakeUpstream({ target, rejectReplay, rejectEffort, ignoreEffort }) {
  const { createHttpFixture } = tsxRequire('../agent-runtime/httpFixture.mts', import.meta.url)
  const fixture = await createHttpFixture([])
  const server = http.createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const body = Buffer.concat(parts)
    const pathname = new URL(req.url ?? '/', 'http://fake').pathname
    const brain = req.method === 'POST' && BRAIN_PATH.test(pathname)
    const headers = { 'content-type': req.headers['content-type'] ?? 'application/json' }
    if (brain) {
      // 让替身账本记下这一发（它回 400，丢掉）；真正的回复在下面。
      await fetch(new URL(req.url, target), { method: 'POST', headers, body }).catch(() => {})
      if (!pathname.endsWith('/responses')) { res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'fake upstream only speaks Responses' } })); return }
      let parsed = {}
      try { parsed = JSON.parse(body.toString('utf8')) ?? {} } catch { /* 不是 JSON：按 0 个工具结果回 */ }
      const input = Array.isArray(parsed.input) ? parsed.input : []
      const outputs = input.filter((item) => item?.type === 'function_call_output').length
      const carriesReasoning = input.some((item) => item?.type === 'reasoning')
      const effort = typeof parsed.reasoning?.effort === 'string' ? parsed.reasoning.effort : null
      if (rejectEffort && effort) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Invalid request parameters: reasoning is not supported (fake upstream)' } }))
        return
      }
      if (rejectReplay && carriesReasoning) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Invalid input: reasoning item replay rejected (fake upstream)' } }))
        return
      }
      const reply = FAKE_REPLIES[Math.min(outputs, FAKE_REPLIES.length - 1)]
      // 模拟「中转站收下了档位却没让模型推理」：回复照常，推理 token 记 0、不带推理条目（12-05 真跑里看到的样子）。
      fixture.push(ignoreEffort ? { ...reply, ...(reply.parts ? { parts: reply.parts.filter((part) => part.type !== 'responsesReasoning') } : {}), usage: { input: 10, output: 12, reasoning: 0 } } : reply)
      const answer = await fetch(`${fixture.baseURL}/responses`, { method: 'POST', headers, body })
      res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'text/event-stream' }).end(Buffer.from(await answer.arrayBuffer()))
      return
    }
    const forwarded = await fetch(new URL(req.url, target), { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body }).catch(() => null)
    if (!forwarded) { res.writeHead(502).end(); return }
    res.writeHead(forwarded.status, { 'content-type': forwarded.headers.get('content-type') ?? 'application/json' }).end(Buffer.from(await forwarded.arrayBuffer()))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { origin: `http://127.0.0.1:${server.address().port}`,
    close: async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await fixture.close() } }
}

// ── 判据（纯函数，读账本 + 会话记录）──────────────────────────────────────────────
const PASS = '通过'
const FAIL = '不过'
const UNVERIFIED = '未验证'

/**
 * 请求：本机转发点记下的每一发大脑请求（全文在内存里，没有截断），换成判据读的「账本行」形状。
 * 以前读走查网络闸的账本：它只存前 64KB，Agent 请求的 reasoning / include 在 tools 后面被截掉，只能判「量具限度」。
 */
export function observedLedger(observed) {
  return (observed ?? []).map((entry) => ({ kind: 'allowed-request', method: 'POST', url: `https://upstream${entry.path}`, parsed: entry.parsed ?? null }))
}
export function readRequestBody(row) {
  if (!row?.parsed) return { input: null, keys: [], why: '转发点没读出这次请求体' }
  return { input: Array.isArray(row.parsed.input) ? row.parsed.input : [], keys: Object.keys(row.parsed), why: null }
}
const pathOf = (row) => { try { return new URL(String(row.url)).pathname } catch { return '' } }

/** 一次响应里返回的推理条目：从会话记录的 assistant 消息里读（pi 把整条条目存在 thinkingSignature）。 */
function reasoningOf(message) {
  const found = []
  for (const part of Array.isArray(message?.content) ? message.content : []) {
    if (part?.type !== 'thinking' || typeof part.thinkingSignature !== 'string') continue
    try {
      const item = JSON.parse(part.thinkingSignature)
      if (item?.type === 'reasoning') found.push({ id: item.id, encrypted: typeof item.encrypted_content === 'string' ? item.encrypted_content : '' })
    } catch { /* 不是条目 JSON：不算 */ }
  }
  return found
}
/** 这次请求带的 reasoning.effort（没带 = null）。 */
export function effortOf(row) {
  return typeof row?.parsed?.reasoning?.effort === 'string' ? row.parsed.reasoning.effort : null
}
/** 回复里的推理摘要：pi 把 Responses 推理条目的 summary 文字放进 thinking 块的 thinking 字段。 */
const summaryOf = (message) => (Array.isArray(message?.content) ? message.content : []).filter((part) => part?.type === 'thinking').map((part) => String(part.thinking ?? '')).join('').trim()
const callsOf = (message) => (Array.isArray(message?.content) ? message.content : []).filter((part) => part?.type === 'toolCall')
const textOf = (message) => (Array.isArray(message?.content) ? message.content : []).filter((part) => part?.type === 'text').map((part) => String(part.text)).join('').trim()

export function judgeGpt6Responses({ ledger, messages, thinking = '', terminals = null }) {
  const requests = ledger.filter((row) => row.kind === 'allowed-request' && String(row.method).toUpperCase() === 'POST' && BRAIN_PATH.test(pathOf(row)))
  const bodies = requests.map(readRequestBody)
  const assistants = messages.filter((message) => message.role === 'assistant')
  const toolResults = messages.filter((message) => message.role === 'toolResult')
  const returned = assistants.map(reasoningOf)
  const items = []
  const add = (id, name, status, detail) => items.push({ id, name, status, detail })

  const paths = requests.map(pathOf)
  const wrong = paths.map((p, i) => ({ p, i })).filter(({ p }) => p !== EXPECTED_PATH)
  if (!requests.length) add('R1', '每次大脑请求都去 /v1/responses', FAIL, '一次大脑请求都没记到')
  else add('R1', '每次大脑请求都去 /v1/responses', wrong.length ? FAIL : PASS,
    wrong.length ? `第 ${wrong[0].i + 1} 次请求去了 ${wrong[0].p}，不是 ${EXPECTED_PATH}（${paths.join(' · ')}）` : paths.join(' · '))
  add('R2', `请求恰好 ${EXPECTED_REQUESTS} 次`, requests.length === EXPECTED_REQUESTS ? PASS : FAIL, `实际 ${requests.length} 次`)

  const sawReasoning = returned.slice(0, 2).map((list) => list.filter((item) => item.id && item.encrypted))
  // 这一步上游报推理 token 为 0 = 模型自适应没想（12-05 真跑：低档第 2 步就是 0），没有条目是对的，记「未验证」；
  // 报了推理 token 却没有条目、或没报用量，才是条目丢了。
  const reasonedTokens = (i) => (terminals ?? [])[i]?.usage?.output_tokens_details?.reasoning_tokens
  sawReasoning.forEach((list, i) => {
    const name = `第 ${i + 1} 次响应返回了推理条目`
    if (!assistants[i]) return add(`R${3 + i}`, name, FAIL, `会话记录里没有第 ${i + 1} 次回复`)
    if (list.length) return add(`R${3 + i}`, name, PASS, list.map((item) => `${item.id}（encrypted_content ${item.encrypted.length} 字符）`).join('、'))
    if (reasonedTokens(i) === 0) return add(`R${3 + i}`, name, UNVERIFIED, '上游报这一步推理 token 为 0（模型自适应没推理），没有条目可返回')
    add(`R${3 + i}`, name, FAIL, '回复里没有带 encrypted_content 的推理条目')
  })
  for (let i = sawReasoning.length; i < 2; i += 1) add(`R${3 + i}`, `第 ${i + 1} 次响应返回了推理条目`, FAIL, `会话记录里没有第 ${i + 1} 次回复`)
  const anyReturned = sawReasoning.some((list) => list.length)

  // 回放：第 k 次请求（k = 2、3）里，之前每次响应的推理条目都原样在场，顺序是「推理条目 → 它同一响应的工具调用 → 工具结果」。
  const shapeOf = (input) => (input ?? []).filter((item) => item?.type && item.type !== 'message').map((item) => item.type)
  const replay = (k) => {
    const id = `R${5 + k - 2}`
    const name = `第 ${k} 次请求原样带回推理条目`
    if (!anyReturned) return add(id, name, UNVERIFIED, '上游没返回推理条目，回放没被检验到')
    const { input, why } = bodies[k - 1] ?? { input: null, why: `没有第 ${k} 次请求` }
    if (!input) return add(id, name, UNVERIFIED, why)
    const problems = []
    const expectedShape = []
    for (let j = 0; j < k - 1; j += 1) {
      for (const item of sawReasoning[j] ?? []) {
        const sent = input.find((candidate) => candidate?.type === 'reasoning' && candidate.id === item.id)
        if (!sent) problems.push(`${item.id} 没带回`)
        else if (sent.encrypted_content !== item.encrypted) problems.push(`${item.id} 的 encrypted_content 和返回的不一致`)
        expectedShape.push('reasoning')
      }
      const calls = callsOf(assistants[j]).length
      expectedShape.push(...Array(calls).fill('function_call'), ...Array(calls).fill('function_call_output'))
    }
    const shape = shapeOf(input)
    if (shape.join() !== expectedShape.join()) problems.push(`条目顺序不对：期望 ${expectedShape.join('→')}，实际 ${shape.join('→')}`)
    add(id, name, problems.length ? FAIL : PASS, problems.length ? problems.join('；') : `顺序 ${shape.join('→')}，内容逐字一致`)
  }
  replay(2)
  replay(3)

  // include：转发点读的是请求全文，看得见就判得了。
  const laterBodies = bodies.slice(1, 3)
  if (thinking) {
    // 选了档：pi 的 Responses 协议在带 effort 时一并带 include（取回加密推理条目），这是协议行为，不是我们拼的。
    const includes = requests.map((row) => row.parsed?.include ?? null)
    add('R7', '选档时带 include', includes.length && includes.every((entry) => entry?.includes('reasoning.encrypted_content')) ? PASS : FAIL,
      `转发点收到的全文：${includes.map((entry) => (entry ?? ['（没带）']).join('+')).join(' · ') || '（没有请求）'}`)
  } else if (laterBodies.length < 2) add('R7', '第 2、3 次请求都没有 include', UNVERIFIED, '没有第 2 / 3 次请求')
  else add('R7', '第 2、3 次请求都没有 include', laterBodies.some((entry) => entry.keys.includes('include')) ? FAIL : PASS,
    laterBodies.some((entry) => entry.keys.includes('include')) ? '回放请求里带了 include' : '请求体全文里没有')

  // 中转站收没收：第 k 次请求带着推理条目、之后回合出错（那一条回复是错误、或根本没有回复）= 回放被拒。
  const rejected = []
  for (let k = 2; k <= Math.min(requests.length, EXPECTED_REQUESTS); k += 1) {
    const carries = (bodies[k - 1].input ?? []).some((item) => item?.type === 'reasoning')
    const reply = assistants[k - 1]
    if (carries && (!reply || reply.stopReason === 'error')) rejected.push({ k, why: reply?.errorMessage ?? '没有收到回复' })
  }
  const firstError = assistants.find((message) => message.stopReason === 'error')
  if (rejected.length) add('R8', '中转站收了回放', FAIL, `回放被拒：第 ${rejected[0].k} 次请求带着推理条目，之后回合出错（${redact(String(rejected[0].why), []).slice(0, 240)}）`)
  else if (requests.length < 2) add('R8', '中转站收了回放', UNVERIFIED, '第 1 次请求就没走到下一步，回放没发生')
  else if (firstError) add('R8', '中转站收了回放', FAIL, `回放没被拒，但回合出错：${redact(String(firstError.errorMessage ?? ''), []).slice(0, 240)}`)
  else add('R8', '中转站收了回放', anyReturned ? PASS : UNVERIFIED, anyReturned ? `第 2、3 次请求之后回合都往下走了（共 ${assistants.length} 条回复）` : '上游没返回推理条目，请求里没有可回放的东西')

  add('R9', '两个工具结果都不是错误', toolResults.length === 2 && toolResults.every((result) => result.isError !== true) ? PASS : FAIL,
    `${toolResults.length} 个工具结果，${toolResults.filter((result) => result.isError === true).length} 个是错误`)
  const last = assistants.at(-1)
  add('R10', '最后一句话到了', last && last.stopReason !== 'error' && textOf(last) && callsOf(last).length === 0 ? PASS : FAIL,
    last && textOf(last) ? `「${textOf(last).slice(0, 40)}」` : '最后一条回复没有文字')

  if (thinking) {
    const seen = requests.map(effortOf)
    const wrongEffort = seen.map((effort, i) => ({ effort, i })).filter((entry) => entry.effort !== thinking)
    if (!seen.length) add('R11', `每次请求都带 reasoning.effort=${thinking}`, FAIL, '一次请求都没有')
    else add('R11', `每次请求都带 reasoning.effort=${thinking}`, wrongEffort.length ? FAIL : PASS,
      wrongEffort.length ? `第 ${wrongEffort[0].i + 1} 次请求的 effort 是 ${wrongEffort[0].effort ?? '（没带）'}` : `${seen.length} 次请求都是 ${thinking}（转发点收到的全文）`)
    // R12：模型真按档位推理了——看上游终态帧报的推理 token。回合出错直接红；终态帧没报这一项才退回看推理摘要。
    const errored = assistants.find((message) => message.stopReason === 'error')
    const frames = (terminals ?? []).filter(Boolean)
    const tokens = frames.map((frame) => frame.usage?.output_tokens_details?.reasoning_tokens).filter((value) => typeof value === 'number')
    const echoes = frames.map((frame) => frame.reasoning?.effort ?? '（没回显）')
    const models = [...new Set(frames.map((frame) => frame.model ?? '（没报）'))]
    const facts = `上游报的模型 ${models.join('、') || '（没有终态帧）'}；档位回显 ${echoes.join(' · ') || '（没有）'}；推理 token ${tokens.join(' · ') || '（没报）'}`
    const summarised = assistants.map(summaryOf).filter(Boolean)
    if (errored) add('R12', '上游真按档位推理了', FAIL, `回合出错：${redact(String(errored.errorMessage ?? ''), []).slice(0, 240)}`)
    else if (tokens.length) add('R12', '上游真按档位推理了', tokens.some((value) => value > 0) ? PASS : FAIL, facts)
    else add('R12', '上游真按档位推理了', summarised.length ? PASS : UNVERIFIED,
      summarised.length ? `${facts}；${summarised.length} 条回复带摘要，例如「${summarised[0].slice(0, 60)}」` : `${facts}；回复里也没有推理摘要，分不清`)
  }

  const failed = items.filter((item) => item.status === FAIL)
  const unverified = items.filter((item) => item.status === UNVERIFIED)
  const status = failed.length ? 'failed' : unverified.length ? 'partial' : 'passed'
  return { status, items, requests: requests.length, headline: status === 'failed' ? `不过（${failed.map((item) => item.id).join('、')}）` : status === 'partial' ? `部分：${unverified.map((item) => item.id).join('、')} 未验证（不算过）` : '全部通过' }
}

// ── 走查 ─────────────────────────────────────────────────────────────────────────
let launchEnv
const paid = await openPaidWalk('agent-gpt6-responses-real.paid.mjs', 'agent-gpt6-responses-real', [MODEL], {
  buildMarkers: ['textProtocol'],
  recordAllowedBodies: true,
  judgesBodyInRehearsal: true,
  rehearsalShots: EXPECTED_REQUESTS,
  createWalk: (name, options) => { launchEnv = options.env; return createRuntimeWalk(name, { env: launchEnv }) },
})
const { walk } = paid
let fake
let observer
let failure
let verdict
try {
  // 上游从 openPaidWalk 拿：真付费 = 名单上的 APIMart；演练 = 本机替身，前面再挂假 Responses 上游。转发点两种跑法都插在最前面。
  const upstream = paid.vendorUpstream()
  if (!upstream.target) throw new Error('没有可接的上游（演练的本机替身没起来，或真付费的放行名单是空的；一分钱没花）')
  if (!paid.rehearsal && !/^https:\/\//.test(upstream.target)) throw new Error(`真付费的上游不是 https：${upstream.target}（一分钱没花）`)
  if (paid.rehearsal) fake = await startFakeUpstream({ target: upstream.target, rejectReplay: REJECT_REPLAY, rejectEffort: REJECT_EFFORT, ignoreEffort: IGNORE_EFFORT })
  observer = await startResponsesObserver({ target: fake?.origin ?? upstream.target, brainPath: BRAIN_PATH, capOutputTokens: CAP_OUTPUT })
  Object.assign(launchEnv, upstream.launchEnvVia(observer.origin))
  const { win } = await walk.start({ first: true })
  await walk.newProject()
  await expandResidentPanel(win)
  await chooseAssistantModel(win, paid.label(MODEL.vendorKey, MODEL.modelKey), CREATION_PANEL)
  if (THINKING) {
    // 像创作者那样点：底栏「推理」→ 选这一档；选完读回按钮上的档位，对不上就停（一分钱没花）。
    const panel = win.locator(CREATION_PANEL)
    const trigger = panel.locator('[data-v4-control="thinking"]').first()
    await clickOrFail(trigger, '底栏推理按钮')
    // 档位表是声明出来的（pi 内置目录同名行）：把展开的档位菜单留一张图，可选档有没有「关 / 最小」一眼看得见。
    await walk.snap('thinking-picker')
    await clickOrFail(win.locator(`[data-v4-popover="thinking"] [data-thinking-option="${THINKING}"]`).first(), `推理档位 ${THINKING}`)
    const level = await trigger.getAttribute('data-thinking-level')
    walk.report.thinkingLevelShown = level
    if (level !== THINKING) throw new Error(`选了 ${THINKING}，底栏推理按钮读回 ${level ?? '（没有档位）'}（一分钱没花）`)
    const popover = win.locator('[data-v4-popover="thinking"]').first()
    if (await popover.isVisible().catch(() => false)) await win.keyboard.press('Escape')
  }
  const doc = win.locator(DOCUMENT)
  // 直接往文稿里输入，不先点中间：空文稿的起步卡会挡住编辑区中心的点击（R256-M8，修在 #1778），那和本检查无关。
  await doc.fill(SCRIPT)
  const consent = win.getByRole('button', { name: '不分享', exact: true }).first()
  if (await consent.isVisible().catch(() => false)) await consent.click()
  try {
    await sendCreation(win, ASK)
    await waitForV4TurnIdle(win, { panel: CREATION_PANEL, doneTimeout: stationTimeout({ turns: 3 }) })
  } catch (error) {
    // 回合没走完不等于不用判：下面照账本和会话记录判，红得有名目（请求去了哪、回放被不被拒），不是只剩一句超时。
    walk.report.harnessError = redact(String(error?.message ?? error).split('\n')[0], [])
    console.log(`[gpt6-walk] 回合没按时落地：${walk.report.harnessError}`)
  }
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const messages = readLaneTranscripts(walk.report.projectRoot).flatMap((session) => laneMessages(session))
  verdict = judgeGpt6Responses({ ledger: observedLedger(observer.observed), messages, thinking: THINKING, terminals: observer.observed.map((entry) => entry.terminal) })
  walk.report.gpt6Responses = { ...verdict, thinking: THINKING || null, rejectReplaySimulated: REJECT_REPLAY, rejectEffortSimulated: REJECT_EFFORT, ignoreEffortSimulated: IGNORE_EFFORT, observed: observer.report() }
  for (const [i, entry] of observer.report().entries()) console.log(`[gpt6-walk] 第 ${i + 1} 次：发 ${JSON.stringify({ model: entry.request.model, reasoning: entry.request.reasoning ?? null, include: entry.request.include ?? null, ...(entry.cappedOutputTokens ? { 诊断补的输出上限: entry.cappedOutputTokens } : {}) })} →${entry.status} ${JSON.stringify(entry.terminal ? { model: entry.terminal.model, reasoning: entry.terminal.reasoning, usage: entry.terminal.usage, output: entry.terminal.outputTypes } : entry.errorText ?? null)}`)
  for (const item of verdict.items) console.log(`[gpt6-walk] ${item.id} ${item.name}：${item.status} — ${item.detail}`)
  console.log(`[gpt6-walk] 总览：${verdict.headline}；大脑请求 ${verdict.requests} 次`)
  fs.writeFileSync(path.join(walk.outputDir, 'gpt6-responses-verdict.json'), `${JSON.stringify(walk.report.gpt6Responses, null, 2)}\n`)
  if (verdict.status === 'failed') throw new Error(`GPT-6.1 Sol Responses 检查不过：${verdict.items.filter((item) => item.status === FAIL).map((item) => `${item.id} ${item.detail}`).join(' ｜ ')}`)
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
  await observer?.close()
  await fake?.close()
  if (!failure && verdict?.status === 'partial') process.exitCode = 3
}
