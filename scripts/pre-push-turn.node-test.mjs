// 推送检查一台电脑一次只跑一份（scripts/lib/prePushTurn.mjs）。两头都要红：什么都不做 = 两份重叠；全部拦下 = 前一份死了后一份还在等。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import { killProcessTree, processTreeSpawnOptions } from './lib/processTree.mjs'

const scripts = path.dirname(fileURLToPath(import.meta.url))
const TURN = pathToFileURL(path.join(scripts, 'lib/prePushTurn.mjs')).href
// 一份「推送检查」的替身：轮到了报 start，跑 ms 毫秒，报 end，让位。
const RUN = `
const { takeTurn } = await import(${JSON.stringify(TURN)})
const done = await takeTurn()
console.log('start ' + Date.now())
await new Promise((resolve) => setTimeout(resolve, Number(process.argv[1])))
console.log('end ' + Date.now())
await done()
`
const locally = () => {
  const env = { ...process.env }
  for (const key of ['CI', 'NOMI_PRE_PUSH_TURN', 'NODE_TEST_CONTEXT']) delete env[key]
  return env
}

function start(t, { ms, cwd, env }) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', RUN, String(ms)], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], ...processTreeSpawnOptions() })
  t.after(() => killProcessTree(child))
  const run = { child, out: '', err: '' }
  child.stdout.on('data', (chunk) => { run.out += chunk })
  child.stderr.on('data', (chunk) => { run.err += chunk })
  run.closed = new Promise((resolve) => child.on('close', resolve))
  run.at = (mark) => Number(new RegExp(`${mark} (\\d+)`).exec(run.out)?.[1] ?? Number.NaN)
  return run
}
const until = async (ready, what) => {
  for (let i = 0; i < 400; i += 1) {
    if (ready()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`20 秒没等到：${what}`)
}
const lockEnv = (dir) => ({ ...locally(), NOMI_PRE_PUSH_LOCK_PATH: path.join(dir, 'turn.lock') })

for (const [name, folders] of [['两个工作树同时起', ['a', 'b']], ['同一个工作树里手动跑着又推送', ['a', 'a']]]) {
  test(`${name}：第二份说明在等谁，等前一份结束马上接上`, { timeout: 30_000 }, async (t) => {
    const dir = makeTempDir('nomi-turn-')
    for (const folder of folders) fs.mkdirSync(path.join(dir, folder), { recursive: true })
    const first = start(t, { ms: 1500, cwd: path.join(dir, folders[0]), env: lockEnv(dir) })
    await until(() => first.at('start'), '第一份开始')
    const second = start(t, { ms: 100, cwd: path.join(dir, folders[1]), env: lockEnv(dir) })
    assert.equal(await first.closed, 0)
    assert.equal(await second.closed, 0)
    assert.ok(second.at('start') >= first.at('end'), '两份重叠了')
    assert.ok(second.at('start') - first.at('end') < 5000, '前一份跑完了，后一份还在干等')
    assert.match(second.err, /另一份推送检查正在跑，排在它后面[\s\S]*正在跑：pid=\d+ cwd=/)
    assert.doesNotMatch(first.err, /排在它后面/)
  })
}

test('前一份被强停：后一份马上接上', { timeout: 30_000 }, async (t) => {
  const dir = makeTempDir('nomi-turn-')
  const first = start(t, { ms: 600_000, cwd: dir, env: lockEnv(dir) })
  await until(() => first.at('start'), '第一份开始')
  const second = start(t, { ms: 100, cwd: dir, env: lockEnv(dir) })
  await until(() => second.err.includes('排在它后面'), '第二份排上队')
  const killed = Date.now()
  killProcessTree(first.child)
  assert.equal(await second.closed, 0)
  assert.ok(second.at('start') - killed < 5000, '前一份已经死了，后一份还在干等')
})

test('CI 上不排；轮到的那一份自己起的子进程也不排（否则等自己的上级，永远等不到）', { timeout: 30_000 }, async (t) => {
  const dir = makeTempDir('nomi-turn-')
  const first = start(t, { ms: 600_000, cwd: dir, env: lockEnv(dir) })
  await until(() => first.at('start'), '第一份开始')
  for (const extra of [{ CI: 'true' }, { NOMI_PRE_PUSH_TURN: '1' }]) {
    const other = start(t, { ms: 10, cwd: dir, env: { ...lockEnv(dir), ...extra } })
    assert.equal(await other.closed, 0)
    assert.equal(other.err, '')
  }
})

test('锁起不来：说清楚、照跑，不能让这台机器从此推不了', { timeout: 30_000 }, async (t) => {
  const dir = makeTempDir('nomi-turn-')
  const run = start(t, { ms: 10, cwd: dir, env: { ...lockEnv(dir), PATH: dir } })
  assert.equal(await run.closed, 0)
  assert.ok(run.at('end'))
  assert.match(run.err, /排不了队/)
  assert.doesNotMatch(run.err, /排在它后面/)
})

test('真入口也排队：别的工作树正在查时，它等到轮到自己才开始；等待不会被钩子当成超时', { timeout: 60_000 }, async (t) => {
  const dir = makeTempDir('nomi-turn-')
  const env = lockEnv(dir)
  const first = start(t, { ms: 2000, cwd: dir, env })
  await until(() => first.at('start'), '第一份开始')
  // 正文文件故意不存在：轮到以后、起任何一道门岗之前就退出，这一条不用真跑一遍全部检查
  const entry = spawn(process.execPath, [path.join(scripts, 'pre-push-contracts.mjs')], { cwd: dir, env: { ...env, NOMI_PR_BODY_FILE: path.join(dir, 'nope.md') }, stdio: ['ignore', 'ignore', 'pipe'], ...processTreeSpawnOptions() })
  t.after(() => killProcessTree(entry))
  let err = ''
  let startedAt
  entry.stderr.on('data', (chunk) => { err += chunk; if (!startedAt && err.includes('BLOCKED')) startedAt = Date.now() })
  assert.equal(await new Promise((resolve) => entry.on('close', resolve)), 1, err)
  assert.match(err, /排在它后面[\s\S]*BLOCKED：取不到 PR 正文/)
  assert.ok(startedAt >= first.at('end'), '没等前一份就开始查了')
  const { runHook, STEP_TIMEOUT_MS } = await import('./git-hook.mjs')
  assert.equal(STEP_TIMEOUT_MS['pre-push'], 0)
  fs.writeFileSync(path.join(dir, 'slow.mjs'), 'setTimeout(() => {}, 300)\n')
  fs.writeFileSync(path.join(dir, 'table.json'), JSON.stringify({ 'pre-push': [['slow.mjs']] }))
  assert.equal(runHook('pre-push', [], { root: dir, table: path.join(dir, 'table.json') }), 0, '0 要当成不设限时，不是立刻超时')
})
