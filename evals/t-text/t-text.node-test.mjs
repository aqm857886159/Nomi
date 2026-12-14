import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { measureArms, root } from './arms.mjs'
import { runFixtures } from './fixtures/cases.mjs'
import './stats.node-test.mjs'

test('H0 totals include one shared, executed SessionStart and UTF-8 prompt stdout', () => {
  const result = measureArms()
  assert.equal(result.pass, true, JSON.stringify(result))
  const session = Object.values(result.sessionBytes).reduce((a, b) => a + b)
  for (const arm of [result.A0, result['A1-trim']]) {
    assert.equal(arm.promptBytes.length, 5)
    assert.equal(arm.fiveTurns, arm.claude + session + arm.promptBytes.reduce((a, b) => a + b))
    assert.equal(arm.oneTurn, arm.claude + session + arm.mean)
  }
})

test('overlay retains completion and dispatch verbatim and folds eight keyword families into one pointer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-hooks-'))
  const hook = 'scripts/claude-hooks/self-check.sh'
  const a0 = path.join(root, hook)
  const a1 = path.join(import.meta.dirname, 'a1-trim-assets', hook)
  const run = (file, prompt) => execFileSync('bash', [file], {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_USER_PROMPT: '' },
    input: JSON.stringify({ prompt }), encoding: 'utf8',
  })
  try {
    const tail = run(a1, '')
    const oldTail = run(a0, '')
    assert.ok(tail.trim() && Buffer.byteLength(tail) <= 250)
    for (const prompt of ['派工', '验收']) {
      const expected = run(a0, prompt).slice(0, -oldTail.length)
      assert.ok(expected.trim())
      assert.equal(run(a1, prompt), expected + tail)
    }
    const keywords = ['竞品', '交互', '技术方案', 'OTIO', '自写', '论坛', '指标', '改规则']
    const pointer = run(a1, keywords[0]).slice(0, -tail.length)
    assert.match(pointer, /^.*design-card\.md.*\n$/)
    assert.ok(Buffer.byteLength(pointer) <= 120)
    for (const prompt of [...keywords.slice(1), keywords.join(' ')]) assert.equal(run(a1, prompt), pointer + tail)
    for (const prompt of ['新面板', '框架', '修 bug', '第 3 轮', '门岗', '合并']) assert.equal(run(a1, prompt), tail)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('each rubric has a passing fixture and a failing empty submission', async t => {
  const rows = await runFixtures()
  const kinds = [...new Set(rows.map(r => r.kind))]
  assert.deepEqual(kinds.sort(), ['T1', 'T2', 'T3-card', 'T3-code', 'T4a-block', 'T4a-clean', 'T4b', 'T5-brief', 'T5-conflict', 'T5-decision'])
  for (const kind of kinds) {
    const cases = rows.filter(r => r.kind === kind)
    assert.ok(cases.some(r => r.id === 'empty' && r.expected === 0))
    assert.ok(cases.some(r => r.expected === 1))
    for (const r of cases) await t.test(kind + ' / ' + r.id, () => assert.equal(r.score, r.expected, JSON.stringify(r)))
  }
})
