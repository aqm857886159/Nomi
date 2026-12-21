import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { judgeTurn, longScript, saveTurn, scriptEdit, turnEvidenceDirectory, turnTranscript } from './agent-long-chat-oracle.mjs'

const edit = scriptEdit(2)
const before = { id: 'draft', text: `第2场 · 海港\n${edit.original}\n下一句。` }
const after = { ...before, text: before.text.replace(edit.original, edit.replacement) }
const input = { role: 'nomi.input', content: edit.ask }
const reply = { role: 'assistant', stopReason: 'stop', content: '  已写回文稿。\n其余内容保持原样。\n' }
function tool(name) {
  return [
    { role: 'assistant', stopReason: 'toolUse', content: [{ type: 'toolCall', name, id: name }] },
    { role: 'toolResult', toolName: name, toolCallId: name, isError: false },
  ]
}
const messages = [input, ...tool('read_script'), ...tool('write_script'), reply]
const transcript = (rows) => turnTranscript([{ entries: rows.map(message => ({ type: 'message', message })) }], edit.ask)
const judge = (rows, saved = after) => judgeTurn(edit, before, saved, transcript(rows))

test('each round has a fresh target, including the second visit to a scene', () => {
  let script = longScript(10)
  for (let round = 1; round <= 10; round += 1) {
    const { original, replacement, ask } = scriptEdit(round)
    assert.equal(script.split('\n').filter(line => line === original).length, 1)
    assert.ok(replacement.length < original.length && ask.includes(replacement))
    assert.ok(!script.includes(replacement))
    script = script.replace(original, replacement)
  }
})

test('only the requested shorter passage changes in the same saved draft', () => {
  const turn = judge(messages)
  assert.equal(turn.passed, true)
  assert.ok(turn.diff.includes(`-${edit.original}`))
  assert.ok(turn.diff.includes(`+${edit.replacement}`))
  assert.deepEqual(turn.toolCalls.map(call => call.name), ['read_script', 'write_script'])
})

test('a convincing text-only reply cannot borrow the preceding or following write', () => {
  const other = { role: 'user', content: scriptEdit(1).ask }
  const turn = judge([other, ...messages.slice(1), input, reply, other, ...messages.slice(1)], before)
  assert.equal(turn.passed, false)
  assert.equal(turn.toolCalls.length, 0)
  assert.match(turn.reason, /unchanged/)
  assert.match(turn.reason, /write_script/)
  assert.deepEqual(turn.replyTexts, [reply.content])
})

test('a successful write receipt is insufficient without the exact persisted edit', () => {
  for (const saved of [
    before, null, { ...after, id: 'other' },
    { ...before, text: before.text + edit.replacement },
    { ...before, text: before.text.replace(edit.original, scriptEdit(1).replacement) },
    { ...after, text: after.text.replace('下一句。', '误改。') },
  ]) assert.equal(judge(messages, saved).passed, false)
})

test('read-only, failed, missing or unmatched tool results and incomplete turns fail closed', () => {
  const write = tool('write_script')
  for (const rows of [
    [input, ...tool('read_script'), reply], [input, write[0], reply],
    [input, ...tool('read_script'), write[0], { ...write[1], isError: true }, reply],
    [input, ...tool('read_script'), write[0], { ...write[1], toolCallId: 'old' }, reply],
    messages.slice(0, -1), [...messages, { ...reply, stopReason: 'error' }], [...messages, ...messages], [],
  ]) assert.equal(judge(rows).passed, false)
})

test('a harness failure keeps the reply and cannot pass even with a valid edit', () => {
  const turn = judgeTurn(edit, before, after, transcript(messages), 'turn timed out')
  assert.equal(turn.passed, false)
  assert.match(turn.reason, /turn timed out/)
  assert.deepEqual(turn.replyTexts, [reply.content])
})

test('raw intermediate and final texts, token counts and readback survive cleanup on both outcomes', () => {
  const root = makeTempDir('long-chat-test-')
  const sandbox = path.join(root, 'sandbox')
  fs.mkdirSync(sandbox)
  const intro = '先读全文。\n'
  const first = { ...messages[1], content: [{ type: 'text', text: intro }, ...messages[1].content],
    usage: { input: 20, cacheRead: 7, cacheWrite: 3 } }
  const rows = [input, first, ...messages.slice(2)]
  const files = [after, before].map(saved => saveTurn(turnEvidenceDirectory(root), judge(rows, saved)))
  fs.rmSync(sandbox, { recursive: true })
  const turns = files.map(file => JSON.parse(fs.readFileSync(file, 'utf8')))
  assert.deepEqual(turns.map(turn => turn.passed), [true, false])
  for (const turn of turns) {
    assert.deepEqual(turn.replyTexts, [intro, reply.content])
    assert.deepEqual(turn.inputs, [30])
    assert.equal(turn.toolCalls.length, 2)
    assert.equal(turn.before.text, before.text)
    assert.ok(turn.after.text)
  }
})
