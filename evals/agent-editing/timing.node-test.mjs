import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { markdown } from './summary.mjs'
import { readTiming, retire } from './timing.mjs'

const { require: load } = createRequire(import.meta.url)('tsx/cjs/api')
const { createLanePhaseTiming } = load('../../electron/agentLane/lanePhaseTiming.mts', import.meta.url)

// The product's own recorder makes the turn, so a renamed field turns this red instead of reading as missing.
async function recordedTurn() {
  const phase = createLanePhaseTiming('run-1', false), now = performance.timeOrigin + performance.now()
  const wait = () => new Promise(resolve => setTimeout(resolve, 5))
  phase.startTurn('turn-1', now, now - 40)
  phase.request(); await wait(); phase.delta(); await wait(); phase.assistant(true)
  phase.prepare('call-1', 'edit_timeline'); phase.approval('call-1', {}); phase.waiting('call-1'); await wait()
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
  return { tempRoot, projectRoot }
}

test('A trial keeps its phase times, as numbers only, when its folder is removed', async () => {
  const where = project(await recordedTurn()), trial = {}, saved = []
  retire({ ...where, trial, evidence: { reply: '好了' }, save: value => saved.push(value) })
  assert.equal(fs.existsSync(where.tempRoot), false)
  assert.equal(saved.length, 1)
  assert.deepEqual(saved[0].timing, trial.timing)
  assert.deepEqual(Object.keys(trial.timing), ['requests', 'queueMs', 'firstTokenMs', 'writingMs', 'toolMs', 'confirmMs'])
  for (const value of Object.values(trial.timing)) assert.ok(Number.isFinite(value) && value >= 0, JSON.stringify(trial.timing))
  for (const key of ['queueMs', 'firstTokenMs', 'writingMs', 'toolMs', 'confirmMs']) assert.ok(trial.timing[key] > 0, key)
  assert.doesNotMatch(JSON.stringify(trial.timing), /剪短|好了|a0-timing/)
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
