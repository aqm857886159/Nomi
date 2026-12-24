import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { observe } from './desktop.mjs'
import { models, timelineTools } from './fixture.mjs'
import { markdown, processFacts } from './summary.mjs'
import { noTiming, readTiming, retire } from './timing.mjs'

const { require: load } = createRequire(import.meta.url)('tsx/cjs/api')
const [editTool] = timelineTools
const { createLanePhaseTiming } = load('../../electron/agentLane/lanePhaseTiming.mts', import.meta.url)

// The product's own recorder makes the turn, so a renamed field turns this red instead of reading as missing.
async function recordedTurn() {
  const phase = createLanePhaseTiming('run-1', false), now = performance.timeOrigin + performance.now()
  const wait = () => new Promise(resolve => setTimeout(resolve, 5))
  phase.startTurn('turn-1', now, now - 40)
  phase.request(); await wait(); phase.delta(); await wait(); phase.assistant(true)
  phase.prepare('call-1', editTool); phase.approval('call-1', {}); phase.waiting('call-1'); await wait()
  phase.decided('call-1'); phase.approved('call-1')
  await phase.execute('call-1', async () => { await wait(); return {} })
  phase.finalize('call-1', true); phase.persisted('call-1')
  return (await phase.finish()).turns[0]
}

function project(timing) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'a0-timing-')), projectRoot = path.join(tempRoot, 'projects', 'p')
  const trace = path.join(projectRoot, '.nomi', 'agent-sessions', '--nomi-lane-a--', 's1.trace')
  fs.mkdirSync(trace, { recursive: true })
  fs.writeFileSync(path.join(trace, 'trace.jsonl'), JSON.stringify({ prompt: '把第一镜剪短', response: '好了', timing }) + '\n')
  return { trace, tempRoot, projectRoot }
}

test('The times are read while the copy exists, waiting for the late trace, as numbers only', async () => {
  const turn = await recordedTurn(), where = project(undefined), file = path.join(where.trace, 'trace.jsonl')
  setTimeout(() => fs.writeFileSync(file, JSON.stringify({ prompt: '把第一镜剪短', response: '好了', timing: turn }) + '\n'), 100)
  // The shared step of both real-app paths, failing as early as it can: it must still leave the times and the calls.
  const context = { project: { id: 'p', lastKnownRootPath: where.projectRoot }, trial: {}, id: 'T02', panel: { locator: () => null },
    win: { evaluate: async () => { throw Error('app went away') } } }
  await assert.rejects(() => observe(context), error => error.message === 'app went away' && Array.isArray(error.calls))
  const { timing } = context.trial
  assert.deepEqual(Object.keys(timing), ['requests', 'queueMs', 'firstTokenMs', 'writingMs', 'toolMs', 'confirmMs'])
  for (const key of ['queueMs', 'firstTokenMs', 'writingMs', 'toolMs', 'confirmMs']) assert.ok(timing[key] > 0, key)
  assert.doesNotMatch(JSON.stringify(timing), /剪短|好了|a0-timing/)
  const saved = []
  retire({ tempRoot: where.tempRoot, trial: context.trial, evidence: { reply: '好了' }, save: value => saved.push(value) })
  assert.equal(fs.existsSync(where.tempRoot), false)
  assert.deepEqual(saved[0].timing, timing)
  // A trial that never reached the app still says so instead of leaving the field out.
  const empty = project(undefined), trial = {}
  retire({ tempRoot: empty.tempRoot, trial, evidence: null, save: () => assert.fail() })
  assert.deepEqual(trial.timing, noTiming())
})

test('A missing phase is missing alone, and the trial still counts', async () => {
  const turn = await recordedTurn()
  turn.model[0].ttftMs = null
  turn.queue.durationMs = null
  const where = project(turn), timing = readTiming(where.projectRoot)
  fs.rmSync(where.tempRoot, { recursive: true })
  assert.deepEqual([timing.queueMs, timing.firstTokenMs, timing.writingMs], [null, null, null])
  assert.ok(timing.toolMs > 0 && timing.confirmMs > 0)
  const text = markdown([{ id: 'T02', provider: 'apimart', modelKey: 'm', mode: 'request', timing }])
  assert.match(text, /\| apimart\/m \| 排队 \| 没有 \| 没有 \| 0 \| 1 \|/)
  assert.match(text, /\| apimart\/m \| 工具执行 \| [\d.]+ \| [\d.]+ \| 1 \| 0 \|/)
  assert.deepEqual(Object.values(readTiming(path.join(where.tempRoot, 'gone'))).filter(value => value !== null), [])
})

test('Each model keeps its own middle, slowest and cache hits, and first requests stay apart from later ones', () => {
  const row = (modelKey, queueMs, usage) => ({ id: 'T02', provider: 'apimart', modelKey, mode: 'request', timing: { queueMs }, usage })
  const hit = (prompt, cached) => ({ prompt, completion: 1, cached })
  const text = markdown([row('a', 1000, [hit(100, 0), hit(100, 90)]), row('a', 3000, [hit(100, 10), hit(100, 70)]),
    row('a', 9000, []), row('b', 500, [hit(100, 0), hit(100, 0)])])
  assert.match(text, /\| apimart\/a \| 排队 \| 3\.0 \| 9\.0 \| 3 \| 0 \|/)
  assert.match(text, /\| apimart\/b \| 排队 \| 0\.5 \| 0\.5 \| 1 \| 0 \|/)
  assert.match(text, /\| apimart\/a \| 43%（4 次请求） \| 5%（2 次请求） \| 80%（2 次请求） \| 0 \|/)
  assert.match(text, /\| apimart\/b \| 0%（2 次请求） \| 0%（1 次请求） \| 0%（1 次请求） \| 0 \|/)
})

// The scripted run has no app and so no trace. What it proves is the wiring: the run puts every trial through retire.
test('The run itself writes the times into each trial and its evidence before the folder goes', () => {
  const run = spawnSync(process.execPath, [path.join(import.meta.dirname, 'run.mjs'), '--dry-run', '--tasks', 'T02', '--approval-mode', 'request'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const file = run.stdout.trim().split(' ').at(-1), dir = path.dirname(file)
  try {
    const report = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(report.rows[0].timing.queueMs, null)
    const evidence = fs.readdirSync(dir).find(name => name.endsWith('T02.json'))
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, evidence), 'utf8')).timing, report.rows[0].timing)
    assert.match(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8'), /\| offline \| 排队 \| 没有 \| 没有 \| 0 \| 1 \|/)
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith('isolated-')), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Process facts name refusals by cause, and say when the picture was checked, without judging', () => {
  const call = (name, fields) => ({ name, args: {}, hasResult: true, isError: false, ...fields })
  const refused = text => call(editTool, { isError: true, resultText: text })
  const facts = processFacts([
    refused(editTool + ' could not move the clip (move_overlap). operation.startFrame (move_overlap)'),
    refused('Validation failed for tool "' + editTool + '":\n  - operations: required'),
    refused('generate failed (generation_provider_unavailable).'),
    call('look_at_media', { isError: true, resultText: 'look_at_media could not complete the requested action (capability_execution_failed).' }),
    call('ask_user'), call('preview_timeline'), call(editTool), call('read_timeline'),
  ], 'T01')
  assert.deepEqual(facts, { calls: 8, asked: 1, wrongTools: 0, errors: { args: 1, state: 1, vendor: 1, unclear: 1 },
    unclear: ['look_at_media（capability_execution_failed）'], looked: false })
  assert.equal(processFacts([call(editTool), call('preview_timeline')]).looked, true)
  assert.equal(processFacts([call('read_timeline')]).looked, null)
  const row = (round, right) => ({ id: 'T01', round, provider: 'apimart', modelKey: 'm', mode: 'request', right, passed: right, cards: [], process: facts })
  const text = markdown([row(1, true), row(2, false), row(3, true)])
  assert.match(text, /^# 改时间轴写得对不对\n\n\*\*说不清原因的工具报错（当我们的 bug 查）\*\*\n\n- apimart\/m T01：look_at_media/)
  assert.match(text, /\| apimart\/m \| T01 \| 3 \| 24 \| 3 \| 0 \| 0 \| 3 \| 3 \| 3 \| 3 \| 0\/3 \| 0 \|/)
  assert.match(text, /\| apimart\/m\/request \| 3 \| 2 \| 1\/12 \| 0\/12 \|/)
})

test('The slots are written out, so a new product default cannot move the baseline', () => {
  assert.deepEqual(models.map(model => model.provider + '/' + model.modelKey), [
    'apimart/deepseek-v4-pro', 'deepseek/deepseek-v4-pro', 'apimart/claude-sonnet-5-5', 'apimart/gemini-3.8-flash'])
  assert.doesNotMatch(fs.readFileSync(path.join(import.meta.dirname, 'fixture.mjs'), 'utf8'), /autoTextPriority/)
})
