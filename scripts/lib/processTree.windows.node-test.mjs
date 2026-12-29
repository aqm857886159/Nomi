import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { stopWindowsTree } from './processTree.mjs'

// All process objects and the launch function are doubles. Never invoke an OS command.
function fakeChild(pid) {
  const child = new EventEmitter()
  return Object.assign(child, {
    pid, exitCode: null, signalCode: null, signals: [], released: false,
    kill(signal) { this.signals.push(signal); return true },
    unref() { this.released = true },
  })
}

test('Windows receipt: timeout even if the helper never closes; one request for both callers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const child = fakeChild(7)
  const helper = fakeChild(8)
  const calls = []
  const launch = (...args) => { calls.push(args); return helper }
  const first = stopWindowsTree(child, launch, 'C:\\Windows')
  const second = stopWindowsTree(child, launch, 'C:\\Windows')
  assert.equal(first, second)
  assert.deepEqual(calls, [['C:\\Windows\\System32\\taskkill.exe', ['/PID', '7', '/T', '/F'],
    { cwd: 'C:\\Windows\\System32', shell: false, windowsHide: true, stdio: 'ignore' }]])
  t.mock.timers.tick(2_000)
  assert.equal(await first, false)
  assert.deepEqual(helper.signals, ['SIGKILL'])
  assert.deepEqual(child.signals, ['SIGKILL'])
  assert.equal(helper.released, true)
  helper.emit('close', 0)
  assert.equal(await second, false)
})

test('Windows receipt: helper success needs the root exit, not the inherited pipes', async () => {
  const child = fakeChild(11)
  const helper = fakeChild(12)
  let done = false
  const result = stopWindowsTree(child, () => helper, 'C:\\Windows').then(ok => { done = true; return ok })
  helper.exitCode = 0
  helper.emit('close', 0)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(done, false)
  child.exitCode = 1
  child.emit('exit', 1)
  assert.equal(await result, true)
  assert.deepEqual(child.signals, [])
})

test('Windows receipt: failed launch, access denied, nonzero and retired targets are never success', async () => {
  for (const failure of ['throw', 'error', 'status', 'retired']) {
    const child = fakeChild(21)
    const helper = fakeChild(22)
    if (failure === 'retired') child.exitCode = 0
    let calls = 0
    const result = stopWindowsTree(child, () => {
      calls++
      if (failure === 'throw') throw Object.assign(new Error(), { code: 'ENOENT' })
      return helper
    }, 'C:\\Windows')
    if (failure === 'error') helper.emit('error', Object.assign(new Error(), { code: 'EACCES' }))
    if (failure === 'status') { helper.exitCode = 1; helper.emit('close', 1) }
    assert.equal(await result, false, failure)
    assert.equal(calls, failure === 'retired' ? 0 : 1)
    assert.deepEqual(child.signals, failure === 'retired' ? [] : ['SIGKILL'])
  }
})

test('Windows receipt: a zero helper exit without root exit times out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const child = fakeChild(31)
  const helper = fakeChild(32)
  const result = stopWindowsTree(child, () => helper, 'C:\\Windows')
  helper.exitCode = 0
  helper.emit('close', 0)
  t.mock.timers.tick(2_000)
  assert.equal(await result, false)
  assert.deepEqual(helper.signals, [])
  assert.deepEqual(child.signals, ['SIGKILL'])
})
