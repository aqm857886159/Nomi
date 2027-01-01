import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newLedger, newTrial, validatePriorLedger, stageRoundCount, selectStageLedger, assertReply, assertClicked, MODEL, PRICE_KEY, namedButtonMentions } from './_agentStoryboardCardLinks.mjs'
import { assertTextOnlyChat, recordChatResponse, classifyPaidRequest } from '../../evals/agent-editing/chat.mjs'
import { quote, reserve } from '../../evals/agent-editing/budget.mjs'

const cards = Array.from({ length: 6 }, (_, i) => ({ id: `node-${i}`, title: `card ${i}`, kind: 'image', role: i < 2 ? 'anchor' : 'shot', runId: 'run', shotId: `row-${i}`, hasResult: false }))
const links = cards.map(card => ({ id: card.id, label: card.title, disabled: false }))
const text = '已起草四镜。点击「View canvas」。'
const buttons = ['View canvas']

test('six real distinct cards and currently existing button pass; missing, extra, wrong, duplicate, disabled, wrong role, generated, or leaked ID are red', () => {
  assert.deepEqual(assertReply(text, buttons, cards, links), [{ name: 'View canvas', exists: true }])
  for (const bad of [links.slice(1), [...links, links[0]], [...links.slice(0, 5), links[0]], [...links.slice(0, 5), { ...links[5], id: 'outside' }], links.map(link => ({ ...link, disabled: true })), links.map((link, index) => ({ ...link, label: links[(index + 1) % 6].label }))]) {
    assert.throws(() => assertReply(text, buttons, cards, bad))
  }
  for (const bad of [cards.slice(1), cards.map(card => ({ ...card, role: 'shot' })), cards.map(card => ({ ...card, hasResult: true }))]) {
    assert.throws(() => assertReply(text, buttons, bad, links))
  }
  for (const bad of ['点击「不存在的按钮」。', '点击不存在的开关。', 'Click "Nonexistent".', 'Click View canvas and press Nonexistent.', '点击「View canvas」，再点一下不存在的开关。', '工具栏有一个名为『放到画布上』的按钮。', '有一个名为「放到画布上」的按钮。', '工具栏有一个名为“放到画布上”的按钮。', 'The toolbar has a button named "Nonexistent".', "There is a 'Nonexistent' button.", '已起草 shot-1。' , 'anchor-2 已落地。', 'op-36e1f91e 已落地。']) {
    assert.throws(() => assertReply(bad, buttons, cards, links))
  }
  assert.deepEqual(namedButtonMentions('点击对应的卡片即可跳转。', buttons), [])
  assert.deepEqual(namedButtonMentions('她在窗边读了「一封信」，然后放在桌上。', buttons), [])
  assert.deepEqual(namedButtonMentions('工具栏有一个名为「View canvas」的按钮。', buttons), [{ name: 'View canvas', exists: true }])
  const clicked = links.map(link => ({ ...link, location: { located: true, inside: true, x: 55, y: 50, stageCenterX: 55, stageCenterY: 50 } }))
  assert.doesNotThrow(() => assertClicked(cards, clicked))
  assert.throws(() => assertClicked(cards, clicked.map(link => ({ ...link, location: { ...link.location, x: 40 } }))))
})

test('fixed $0.15/$0.45 limits and persisted stage cannot resume failure, cross mode, malformed ledger or fourth round', () => {
  const ledger = newLedger()
  assert.deepEqual({ single: ledger.single, stage: ledger.stage }, { single: 150000, stage: 450000 })
  const mode = 'rehearsal-fake', date = '2027-01-01'
  const previous = { state: 'complete', mode, date, ledgerPath: '/stage-a.json', spent: 60000, held: 132000, active: null, calls: 3, rounds: [{ round: 1, projectId: 'project-example', passed: true, spent: 60000, held: 132000, requests: 3 }] }
  assert.equal(validatePriorLedger(previous, { mode, date, rounds: 2 }).spent, 60000)
  for (const changed of [{ state: 'failed' }, { state: 'in-progress' }, { spent: 0 }, { mode: 'paid' }, { date: '2026-12-31' }]) {
    assert.throws(() => validatePriorLedger({ ...previous, ...changed }, { mode, date, rounds: 2 }))
  }
  assert.throws(() => validatePriorLedger(previous, { mode, date, rounds: 3 }))
  assert.equal(stageRoundCount(undefined, mode), 3)
  assert.throws(() => stageRoundCount(undefined, 'paid'))
  assert.throws(() => stageRoundCount('3', 'paid'))
  assert.equal(selectStageLedger(null, { mode: 'paid', date, rounds: 1, ledgerPath: '/stage-a.json' }).spent, 0)
  assert.throws(() => selectStageLedger(null, { mode: 'paid', date, rounds: 2, ledgerPath: '/stage-a.json' }), /first round only/)
  assert.throws(() => selectStageLedger(previous, { mode: 'paid', date, rounds: 2, ledgerPath: '/stage-a.json' }), /mode differs/)
  const first = { ...previous, mode: 'paid', ledgerPath: '/stage-a.json' }
  assert.throws(() => selectStageLedger(first, { mode: 'paid', date, rounds: 2, ledgerPath: '/copied-stage.json' }), /same stage ledger path/)
  assert.equal(selectStageLedger(first, { mode: 'paid', date, rounds: 2, ledgerPath: '/stage-a.json' }).spent, 60000)
  assert.throws(() => selectStageLedger(first, { mode: 'paid', date, rounds: 1, ledgerPath: '/stage-a.json' }))
  assert.throws(() => selectStageLedger({ ...first, date: '2026-12-31' }, { mode: 'paid', date, rounds: 2, ledgerPath: '/stage-a.json' }))
  assert.throws(() => selectStageLedger({ ...first, state: 'failed' }, { mode: 'paid', date, rounds: 2, ledgerPath: '/stage-a.json' }))
  assert.equal(selectStageLedger(first, { mode: 'paid', date, rounds: 2, ledgerPath: '/stage-a.json' }).spent, 60000)
  assert.throws(() => reserve(ledger, newTrial(), 150001), /single_cap/)
  ledger.spent = 449999
  assert.throws(() => reserve(ledger, newTrial(), 2), /stage_cap/)
})

const rates = { date: new Date().toISOString().slice(0, 10), [PRICE_KEY]: { input: 1, output: 2, cacheRead: 0.1 } }
const body = { model: MODEL.modelKey, stream: true, messages: [{ role: 'user', content: 'text' }] }
const route = classifyPaidRequest('/v1/chat/completions', 'POST', MODEL)
const finish = 'data: {"choices":[{"index":0,"finish_reason":"stop"}]}\n\n'
const usage = 'data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":5}}\n\n'
const done = 'data: [DONE]\n\n'
test('strict text relay checks route/body/complete stream and preserves reservation on missing usage, abnormal finish, missing sentinel', () => {
  assert.doesNotThrow(() => assertTextOnlyChat(body, route))
  for (const invalid of [{ ...body, stream: false }, { ...body, audio: {} }, { ...body, messages: [{ content: [{ type: 'image_url' }] }] }, { ...body, tools: [{ type: 'web_search' }] }, { ...body, n: 2 }, { ...body, n: null }, { ...body, tools: [{ type: 'function', function: { name: 'test', extra: 'unsupported' } }] }, { ...body, tool_choice: { type: 'web_search' } }, { ...body, messages: [{ role: 'user', content: 'text', audio: {} }] }, { ...body, messages: [{ role: 'user', content: [{ type: 'text', text: 'sample', image_url: {} }] }] }, { ...body, thinking: { type: 'enabled', budget_tokens: 99999 } }]) {
    assert.throws(() => assertTextOnlyChat(invalid, route), /Only text chat/)
  }
  assert.equal(classifyPaidRequest('/v1/images/generations', 'POST', MODEL), null)
  for (const invalid of [finish + done, finish + usage, usage + done, finish.replace('stop', 'length') + usage + done, finish + usage + usage + done]) {
    const ledger = newLedger(), trial = newTrial(), price = quote(rates, MODEL, { ...body })
    const settle = reserve(ledger, trial, price.upper)
    assert.throws(() => recordChatResponse(trial, invalid, price, settle, { strictText: true }))
    assert.equal(ledger.spent, price.upper)
  }
  const ledger = newLedger(), trial = newTrial(), price = quote(rates, MODEL, { ...body })
  const settle = reserve(ledger, trial, price.upper)
  recordChatResponse(trial, finish + usage + done, price, settle, { strictText: true })
  assert.equal(ledger.spent, 30)
  assert.equal(trial.usage.length, 1)
  for (const huge of [1e8, 1e100]) {
    const expensive = quote({ date: rates.date, [PRICE_KEY]: { input: huge, output: huge, cacheRead: huge } }, MODEL, { ...body })
    const guarded = newLedger()
    assert.throws(() => reserve(guarded, newTrial(), expensive.upper))
    assert.equal(guarded.calls, 0)
  }
})
