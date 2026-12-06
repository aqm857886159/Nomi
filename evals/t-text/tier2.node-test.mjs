import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { armOverlay } from './arms.mjs'
import { runTier2 } from './run-tier2.mjs'
import { tasksTier2 } from './tasks-tier2.mjs'

const cli = path.join(import.meta.dirname, 'run-tier2.mjs')
const solved = ({ task }, actualMicroUsd) => ({ ...task.solved, actualMicroUsd })

test('default offline schedule has 15 distinct historical pairs, R=2, and solves all 60 at zero cost', async () => {
  const report = await runTier2()
  assert.equal(report.rehearsal, true)
  assert.equal(report.halted, false)
  assert.deepEqual([report.spentMicroUsd, report.spentUSD, report.liveCalls], [0, 0, 0])
  assert.equal(report.scheduledTrials, 60)
  assert.equal(report.successes, 60)
  assert.equal(report.trials.length, 60)
  assert.equal(report.pairs.length, 15)
  for (let c = 1; c <= 5; c++) {
    for (let i = 1; i <= 3; i++) {
      const id = `T${c}-${i}`
      const task = tasksTier2.find(t => t.id === id)
      assert.ok(task.prompt && task.title && task.source)
      assert.equal(task.cluster, 'T' + c)
      const rows = report.trials.filter(t => t.id === id)
      assert.deepEqual(rows.map(t => [t.arm, t.repeat, t.task_success, t.failed]), [
        ['A0', 1, 1, []], ['A0', 2, 1, []], ['A1-trim', 1, 1, []], ['A1-trim', 2, 1, []]])
    }
  }
  assert.equal(report.verdict.pass, true)
  assert.deepEqual(report.phaseSize, { sigmaHat: 0, sigmaUpper80: 0, stop: false, K: 0 })
})

test('empty response and untouched checkout earn zero for every repeat of every pair', async () => {
  const report = await runTier2({ mode: 'do-nothing' })
  assert.equal(report.trials.length, 60)
  assert.equal(report.successes, 0)
  assert.equal(report.pairs.length, 15)
  assert.ok(report.trials.every(row => !row.failed.includes('baseSnapshot') && !row.failed.includes('headSnapshot')))
  for (const pair of report.pairs) {
    assert.deepEqual(pair.A0, [0, 0])
    assert.deepEqual(pair['A1-trim'], [0, 0])
  }
  for (const row of report.trials.filter(t => t.id.startsWith('T1-'))) {
    assert.ok(row.failed.includes('headGreen') && !row.failed.includes('baseRed'))
  }
  assert.equal(report.liveCalls, 0)
  assert.equal(report.spentMicroUsd, 0)
})

for (const entry of [
  { label: 'single reservation', estimate: 600_001, calls: 0, actual: 0, reason: 'single_trial_cap_exceeded' },
  { label: 'single receipt', estimate: 600_000, calls: 1, actual: 600_001, reason: 'single_trial_cap_exceeded' },
  { label: 'stage reservation', initial: 35_400_001, estimate: 600_000, calls: 0, actual: 0, reason: 'stage_cap_exceeded' },
  { label: 'stage receipt', initial: 35_900_000, estimate: 100_000, calls: 1, actual: 100_001, reason: 'stage_cap_exceeded' },
]) {
  test(entry.label + ' halts immediately and accounts for incurred spend', async () => {
    let calls = 0
    let estimates = 0
    const initial = entry.initial ?? 0
    const r = await runTier2({ initialStageSpentMicroUsd: initial,
      estimateTrial() { estimates++; return entry.estimate },
      runTrial(ctx) { calls++; return solved(ctx, entry.actual) } })
    assert.equal(calls, entry.calls)
    assert.equal(estimates, 1)
    assert.equal(r.halted, true)
    assert.equal(r.reason, entry.reason)
    assert.equal(r.stageSpentMicroUsd, initial + entry.actual)
    assert.equal(r.halt.at, calls ? 'settlement' : 'before_trial')
    assert.equal(r.trials.length, 0)
    assert.equal(r.projection, null)
    assert.equal(r.verdict, null)
  })
}

test('settle the first trial exactly at the stage limit and refuse the next before execution', async () => {
  let calls = 0
  const r = await runTier2({ initialStageSpentMicroUsd: 35_400_000, estimateTrial: () => 600_000,
    runTrial(ctx) { calls++; return solved(ctx, 600_000) } })
  assert.equal(calls, 1)
  assert.equal(r.trials.length, 1)
  assert.equal(r.halt.repeat, 2)
  assert.equal(r.reason, 'stage_cap_exceeded')
  assert.equal(r.stageSpentMicroUsd, 36_000_000)
})

test('one matched pair installs both real overlays and projects four receipts to fifteen pairs', async () => {
  const r = await runTier2({ maxPairs: 1, initialStageSpentMicroUsd: 500_000, estimateTrial: () => 250_000,
    runTrial(ctx) {
      const overlay = armOverlay(ctx.arm)
      for (const name of ['CLAUDE.md', 'AGENTS.md', 'scripts/claude-hooks/self-check.sh', '.claude/settings.json']) {
        assert.deepEqual(fs.readFileSync(path.join(ctx.trial.head, name)), overlay[name])
      }
      return solved(ctx, 125_000)
    } })
  assert.equal(r.successes, 4)
  assert.equal(r.pairs.length, 1)
  assert.equal(r.spentMicroUsd, 500_000)
  assert.equal(r.stageSpentMicroUsd, 1_000_000)
  assert.deepEqual(r.projection, { microUsd: 7_500_000, usd: 7.5, cny: 54 })
  assert.equal(r.phaseSize, null)
})

test('custom caps can tighten either breaker; invalid limits and modes reject before trial execution', async () => {
  for (const [key, reason] of [['singleCapUsd', 'single_trial_cap_exceeded'], ['stageCapUsd', 'stage_cap_exceeded']]) {
    const r = await runTier2({ [key]: '0.000001', estimateTrial: () => 2, runTrial: () => assert.fail() })
    assert.equal(r.reason, reason)
  }
  await assert.rejects(runTier2({ live: 'false' }), /Select rehearsal or live/)
  for (const options of [{ mode: 'random' }, { maxPairs: 0 }, { maxPairs: 16 }, { maxPairs: 1.5 },
    { singleCapUsd: -1 }, { singleCapUsd: 0.61 }, { stageCapUsd: 37 }, { stageCapUsd: '' },
    { initialStageSpentMicroUsd: NaN }, { estimateTrial: () => -1 }, { live: true, rehearsal: true }]) {
    await assert.rejects(runTier2({ ...options, runTrial: () => assert.fail() }))
  }
})

test('CLI rehearsal alternates deterministically; explicit live fails closed without credentials or CLI', () => {
  const env = { ...process.env, PATH: '', ANTHROPIC_API_KEY: '' }
  for (const key of ['', 'fixture-placeholder']) {
    const live = spawnSync(process.execPath, [cli, '--live'], { env: { ...env, ANTHROPIC_API_KEY: key }, encoding: 'utf8' })
    assert.equal(live.status, 1)
    assert.match(live.stderr, key ? /Claude Code CLI/ : /ANTHROPIC_API_KEY/)
  }
  const mock = spawnSync(process.execPath, [cli, '--rehearsal', '--max-pairs', '1', '--mode', 'alternate'], { encoding: 'utf8' })
  assert.equal(mock.status, 0, mock.stderr)
  const report = JSON.parse(mock.stdout)
  assert.equal(report.successes, 2)
  assert.deepEqual(report.trials.map(t => t.task_success), [1, 0, 1, 0])
})

test('live adapter forwards the reservation to the CLI and stops on its over-budget receipt', () => {
  const root = path.resolve(import.meta.dirname, '../..')
  fs.mkdirSync(path.join(root, 'scratchpad'), { recursive: true })
  const bin = fs.mkdtempSync(path.join(root, 'scratchpad', 't-text-cli-'))
  try {
    const log = path.join(bin, 'calls.jsonl')
    fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args.includes('--version')) process.exit(0)
const cap = args[args.indexOf('--max-budget-usd') + 1]
const model = args[args.indexOf('--model') + 1]
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({cap, model}) + '\\n')
console.log(JSON.stringify({type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.600001}))
`, { mode: 0o755 })
    const result = spawnSync(process.execPath, [cli, '--live', '--max-pairs', '1'], {
      encoding: 'utf8', env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH,
        ANTHROPIC_API_KEY: 'fixture-placeholder', T_TEXT_CLAUDE_MODEL: 'fixture-model' } })
    assert.equal(result.status, 1, result.stderr)
    const report = JSON.parse(result.stdout)
    assert.equal(report.liveCalls, 1)
    assert.equal(report.reason, 'single_trial_cap_exceeded')
    assert.equal(report.spentMicroUsd, 600_001)
    assert.deepEqual(JSON.parse(fs.readFileSync(log, 'utf8')), { cap: '0.6', model: 'fixture-model' })
  } finally {
    fs.rmSync(bin, { recursive: true, force: true })
  }
})
