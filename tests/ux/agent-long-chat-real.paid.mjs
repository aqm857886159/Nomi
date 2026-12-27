#!/usr/bin/env node
// 真模型数字 · 长对话：「读剧本 → 改 → 写回」来回 N 回合，每一次模型请求的输入 token、每回合时长、回合成功率。
//
//   NOMI_SPEND_OK=1 NOMI_REAL_ROUNDS=10 NOMI_REAL_LABEL=after node tests/ux/agent-long-chat-real.paid.mjs
//   NOMI_PAID_REHEARSAL=no-key NOMI_REAL_ROUNDS=4 node tests/ux/agent-long-chat-real.paid.mjs
// 演练反例加 NOMI_LONG_CHAT_TEXT_ONLY_ROUND=2。逐轮原文与落盘差异保留在 NOMI_WALK_OUT 下的独立目录。
// 加 NOMI_LONG_CHAT_WINDOW=64000 = 聊到自己整理：隔离副本里把模型写成只装这么多，每轮多要一大段分镜，第一轮说一句只在聊天里定的事，
// 最后问回来。看供应商报的缓存有没有接着涨、整理了几次、他有没有等过整理、那句还记不记得。换便宜的模型：NOMI_REAL_MODEL=deepseek-v4.1-flash。
import fs from 'node:fs'
import path from 'node:path'
import { generateText } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'

import { DEFAULT_TIMEOUT_MS, clickOrFail, expect } from './_assert.mjs'
import { BRAIN } from './_agentVideoPaid.mjs'
import { startRehearsalStandIn } from './_paidNetwork.mjs'
import { openPaidWalk, paidRehearsalTier } from './_paidRun.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { readLaneTranscripts } from './agent-lane-observer.mjs'
import { judgeTurn, longScript, saveTurn, scriptEdit, turnEvidenceDirectory, turnTranscript } from './agent-long-chat-oracle.mjs'
import { flattenRequestText, measuredFixtureUsage, sendReply } from './agent-runtime-fixture.mjs'
import {
  CONTEXT_RING, CREATION_PANEL, DOCUMENT, chooseAssistantModel, expandResidentPanel, hasToolResult,
  requireCurrentPersistedWorkbenchDocument, sendCreation, waitForV4TurnIdle,
} from './agent-runtime-walk-support.mjs'

const ROUNDS = Number(process.env.NOMI_REAL_ROUNDS || 10)
const LABEL = process.env.NOMI_REAL_LABEL || 'run'
const REHEARSAL = paidRehearsalTier()
const MODEL = process.env.NOMI_REAL_MODEL ? { ...BRAIN, modelKey: process.env.NOMI_REAL_MODEL } : BRAIN
const WINDOW = Number(process.env.NOMI_LONG_CHAT_WINDOW || 0)
if (!Number.isSafeInteger(WINDOW) || WINDOW < 0) throw new Error('NOMI_LONG_CHAT_WINDOW must be a number of tokens')
const TEXT_ONLY = Number(process.env.NOMI_LONG_CHAT_TEXT_ONLY_ROUND || 0)
if (!Number.isSafeInteger(ROUNDS) || ROUNDS < 1) throw new Error('NOMI_REAL_ROUNDS must be a positive integer')
if (process.env.NOMI_LONG_CHAT_TEXT_ONLY_ROUND && (REHEARSAL !== 'no-key' || !Number.isInteger(TEXT_ONLY) || TEXT_ONLY < 1 || TEXT_ONLY > ROUNDS)) {
  throw new Error('NOMI_LONG_CHAT_TEXT_ONLY_ROUND requires a valid round in a no-key rehearsal')
}

const DECISION = '片尾不要字幕，让灯自己灭。'
const QUESTION = '片尾我们之前定的是什么？只用一句话回答，不用查文稿。'
const editOf = (round) => {
  const edit = scriptEdit(round)
  if (!WINDOW) return edit
  const remember = round === 1 ? `先记住一件只在这里说的事：${DECISION}` : ''
  return { ...edit, ask: `${remember}${edit.ask}写回以后，再在回答里把这一场按镜头写全：30 个镜头，每个写清景别、运镜、时长、画面和声音，不少于六十个字；这份分镜只写在回答里，不写进文稿。` }
}
const fixtureText = round => `第 ${round} 轮已收紧并写回文稿，其余内容保持不变。`
const fixtureRecall = `定的是：${DECISION}`
const fixtureShots = () => Array.from({ length: 30 }, (_, shot) =>
  `镜 ${shot + 1}：推近，4 秒。雾里的渔港，阿福把第 ${shot + 1} 圈缆绳绕上木桩，抬头看一眼空码头，汽笛声远远压着浪头，画面停在他的手上。`).join('\n\n')
// The no-key stand-in answers the actual SDK requests. Only the app can execute the tools.
function answerChat(body, response) {
  const say = (text, id) => sendReply({ response, model: body.model, id, usage: () => measuredFixtureUsage(body, { type: 'text', text }) }, { type: 'text', text })
  const sent = flattenRequestText(body)
  if (/context summarization assistant/.test(sent)) return say(DECISION, 'notes')
  // 看整份请求，不只看最后一句：做到一半整理过的话，他这句已经收进要点后面那段原话里了。
  if (sent.includes(QUESTION)) return say(fixtureRecall, 'recall')
  const round = Math.max(0, ...[...sent.matchAll(/第 (\d+) 轮：/g)].map(([, number]) => Number(number)))
  if (!round) throw new Error('Missing long-chat request')
  const read = `read-${round}`
  const write = `write-${round}`
  let reply = { type: 'text', text: WINDOW ? `${fixtureText(round)}\n\n${fixtureShots()}` : fixtureText(round) }
  if (round !== TEXT_ONLY && !hasToolResult(body, write)) {
    reply = hasToolResult(body, read)
      ? { type: 'tool', id: write, name: 'write_script', args: { where: 'selection', content: scriptEdit(round).replacement } }
      : { type: 'tool', id: read, name: 'read_script', args: { scope: 'full' } }
  }
  sendReply({ response, model: body.model, id: `chat-${round}-${reply.id ?? 'end'}`, usage: () => measuredFixtureUsage(body, reply) }, reply)
}

function readScript(projectRoot) {
  const record = JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi', 'project.json'), 'utf8'))
  const { id, contentJson } = requireCurrentPersistedWorkbenchDocument(record)
  return { id, text: generateText(contentJson, [StarterKit], { blockSeparator: '\n' }) }
}

const paid = await openPaidWalk('agent-long-chat-real.paid.mjs', 'agent-long-chat-real', [MODEL], {
  recordAllowedBodies: !!REHEARSAL,
  judgesBodyInRehearsal: true,
  // The negative control completes its one request. The document oracle must turn it red.
  rehearsalShots: REHEARSAL ? ROUNDS * 3 - (TEXT_ONLY ? 2 : 0) + (WINDOW ? 1 : 0) : 1,
  startStandIn: options => startRehearsalStandIn({ ...options, answerChat }),
})
const { walk } = paid
let failure
try {
  const directory = turnEvidenceDirectory(walk.outputDir)
  walk.report.turnEvidence = directory
  console.log(`[long-chat] evidence ${directory}`)
  const { win } = await walk.start({ first: true })
  const { projectRoot } = await walk.newProject()
  await expandResidentPanel(win)
  if (WINDOW) {
    // 目录是隔离副本：把这个模型写成只装这么多，不用真聊几十万字就到线。
    await win.evaluate(async ({ vendorKey, modelKey, contextWindow }) => {
      const catalog = window.nomiDesktop.modelCatalog
      const row = (await catalog.listModels({})).find(model => model.vendorKey === vendorKey && model.modelKey === modelKey)
      await catalog.upsertModel({ vendorKey, modelKey, meta: { ...row.meta, contextWindow } })
      window.dispatchEvent(new Event('nomi-model-catalog-changed'))
      // 他要是等过整理，输入框上面会出现「正在整理」那一行：记下每次出现了多少毫秒。提前写好的直接换上，一闪就过。
      window.nomiTidyWaits = []
      let since = 0
      new MutationObserver(() => {
        const showing = !!document.querySelector('[data-v4-block="tidying"]')
        if (showing && !since) since = Date.now()
        if (!showing && since) { window.nomiTidyWaits.push(Date.now() - since); since = 0 }
      }).observe(document.body, { childList: true, subtree: true })
    }, { ...MODEL, contextWindow: WINDOW })
  }
  await chooseAssistantModel(win, paid.label(MODEL.vendorKey, MODEL.modelKey), CREATION_PANEL)
  const doc = win.locator(DOCUMENT)
  const script = longScript(ROUNDS)
  await doc.fill(script)
  const consent = win.getByRole('button', { name: '不分享', exact: true }).first()
  if (await consent.isVisible().catch(() => false)) await consent.click()
  await expect.poll(() => readScript(projectRoot).text === script, {
    message: 'initial script was not saved', timeout: DEFAULT_TIMEOUT_MS,
  }).toBe(true)

  const turns = []
  const roundWall = []
  for (let round = 1; round <= ROUNDS; round += 1) {
    const edit = editOf(round)
    const before = readScript(projectRoot)
    if (round > 1) expect(before, 'previous edit did not persist between turns').toEqual(turns.at(-1).after)
    const startedAt = Date.now()
    let harnessError
    let after = null
    let transcript = turnTranscript([], edit.ask)
    try {
      const paragraph = doc.getByText(edit.original, { exact: true })
      await clickOrFail(paragraph, `选中第 ${round} 轮要改的段落`)
      await paragraph.selectText()
      // selectText 只改了屏幕上的选区，编辑器要等下一次 selectionchange 才收到；抢在它前面发送，这一轮带走的是
      // 上一下点击留下的光标，Agent 写不回选区（2026-12-22 夜跑红）。等到产品自己把这一段标成选中再发。
      await expect(doc.locator('.nomi-persistent-selection'), '编辑器记下的选区是这一轮要改的段落').toHaveText(edit.original)
      await sendCreation(win, edit.ask)
      await waitForV4TurnIdle(win, {
        panel: CREATION_PANEL, doneTimeout: paid.rehearsal ? DEFAULT_TIMEOUT_MS : stationTimeout({ turns: 3 }),
        settledBy: paid.rehearsal ? win.locator(CREATION_PANEL).getByText(fixtureText(round), { exact: true }) : undefined,
      })
    } catch (error) {
      harnessError = String(error.message ?? error).split('\n')[0]
    }
    const ms = Date.now() - startedAt
    // Read both files even on a UI timeout. Capture the last observation before reporting failure.
    try {
      await expect.poll(() => {
        transcript = turnTranscript(readLaneTranscripts(projectRoot), edit.ask)
        after = readScript(projectRoot)
        return transcript.assistantFailed || (transcript.complete && (!transcript.wrote || after.text !== before.text))
      }, { message: 'turn or write did not reach disk', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
    } catch (error) {
      harnessError ??= String(error.message ?? error).split('\n')[0]
    }
    const turn = judgeTurn(edit, before, after, transcript, harnessError)
    saveTurn(directory, turn)
    turns.push(turn)
    roundWall.push({ round, ms, harnessError })
    const result = turn.passed ? 'PASS' : `FAIL ${turn.reason}`
    console.log(`[long-chat] round ${round} ${ms}ms requests=${turn.inputs.length} tools=${turn.toolCalls.length} ${result}`)
    if (harnessError) break
  }

  const requests = turns.flatMap((turn) => turn.inputs)
  const numbers = {
    label: LABEL, rounds: ROUNDS, turnsRecorded: turns.filter(turn => turn.matches === 1).length, requests: requests.length,
    maxInputTokens: Math.max(0, ...requests),
    perTurnMax: turns.map((turn) => Math.max(0, ...turn.inputs)),
    perTurnSum: turns.map((turn) => turn.inputs.reduce((sum, value) => sum + value, 0)),
    meanRoundSeconds: Math.round(roundWall.reduce((sum, item) => sum + item.ms, 0) / Math.max(1, roundWall.length) / 1000),
    roundSuccess: `${turns.filter(turn => turn.passed).length}/${ROUNDS}`,
    harnessErrors: roundWall.filter((item) => item.harnessError).length,
    perRequestCached: turns.flatMap((turn) => turn.cached),
    costUsd: turns.reduce((sum, turn) => sum + turn.costUsd, 0),
  }
  if (WINDOW) {
    const ringPercent = Number(await win.locator(`${CREATION_PANEL} ${CONTEXT_RING}`).getAttribute('data-context-percent'))
    const measuredPercent = Math.round(turns.at(-1).endsAt / WINDOW * 100)
    await sendCreation(win, QUESTION)
    await waitForV4TurnIdle(win, {
      panel: CREATION_PANEL, doneTimeout: paid.rehearsal ? DEFAULT_TIMEOUT_MS : stationTimeout({ turns: 1 }),
      settledBy: paid.rehearsal ? win.locator(CREATION_PANEL).getByText(fixtureRecall, { exact: true }) : undefined,
    })
    const readRecall = () => turnTranscript(readLaneTranscripts(projectRoot), QUESTION)
    await expect.poll(() => readRecall().complete, { message: 'recall turn did not reach disk', timeout: DEFAULT_TIMEOUT_MS }).toBe(true)
    const recall = readRecall()
    Object.assign(numbers, {
      window: WINDOW, ringPercent, measuredPercent, recall: recall.replyTexts.join(''), recallInput: recall.inputs, recallCached: recall.cached,
      tidied: readLaneTranscripts(projectRoot).flatMap(session => session.entries).filter(entry => entry.type === 'compaction').length,
      waitedForTidyingMs: await win.evaluate(() => window.nomiTidyWaits),
      supplierRequests: paid.readAllowedRequests().length,
    })
    await walk.snap('long-chat-tidied')
  }
  walk.report.numbers = numbers
  console.log(`[long-chat] ${JSON.stringify(numbers)}`)
  fs.writeFileSync(path.join(walk.report.outputDir, `long-chat-${LABEL}.json`), JSON.stringify({ numbers, roundWall, directory }, null, 2))
  const failed = turns.filter(turn => !turn.passed)
  if (failed.length) throw new Error(failed.map(turn => `round ${turn.round}: ${turn.reason}`).join(' | '))
  if (WINDOW) {
    expect(numbers.tidied, '聊到线要自己整理过').toBeGreaterThan(0)
    expect(numbers.recall, '只在聊天里定的事，整理完还记得').toMatch(/灯/)
  }
} catch (error) {
  failure = error
  process.exitCode = 1
} finally {
  await paid.finish(failure)
}
