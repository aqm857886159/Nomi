import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { makeTempDir, terminateAndReclaim } from '../_test-temp.mjs'
import { guardTrees, killProcessTree, processTreeSpawnOptions } from './processTree.mjs'

const waitFor = async (predicate, timeoutMs = 3000, detail = () => '等待进程树收尾超时') => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(detail())
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') return false
    throw error
  }
}

test('POSIX 子进程组选项与整组终止覆盖后代进程', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows 使用 taskkill /T')
  const dir = makeTempDir('nomi-process-tree-')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const childPidFile = path.join(dir, 'child.pid')
  const parent = spawn(process.execPath, ['-e', [
    "const { spawn } = require('node:child_process')",
    `spawn(process.execPath, ['-e', ${JSON.stringify("require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)")}, ${JSON.stringify(childPidFile)}], { stdio: 'ignore' })`,
    'setInterval(() => {}, 1000)',
  ].join(';')], { ...processTreeSpawnOptions(), stdio: 'ignore' })
  t.after(() => { if (parent.exitCode === null) killProcessTree(parent, 'SIGKILL') })
  await waitFor(() => fs.existsSync(childPidFile))
  const childPid = Number(fs.readFileSync(childPidFile, 'utf8'))
  assert.ok(childPid > 0)
  killProcessTree(parent, 'SIGKILL')
  await new Promise((resolve) => parent.once('close', resolve))
  await waitFor(() => !isAlive(childPid))
})

// ── 杀完一个不剩（2026-12-27：推送前超时后，类型检查那一组还跑了十分钟）────────────────────────────
/** 和类型检查同形状的一道门：自己再起四个子进程。ready() = 五个都起来了；left() = 还活着几个。 */
function gateOfFive(name = 'gate') {
  const file = path.join(makeTempDir('nomi-gate-of-five-'), name)
  const source = [
    "const { spawn } = require('node:child_process')",
    "const kids = [1, 2, 3, 4].map(() => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid)",
    `require('node:fs').writeFileSync(${JSON.stringify(file)}, [process.pid, ...kids].join(' '))`,
    'setInterval(() => {}, 1000)',
  ].join(';')
  const pids = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(' ').map(Number) : [])
  return { source, ready: () => pids().length === 5, left: () => pids().filter(isAlive) }
}

test('到点去杀时有一个恰好刚退出：其余的照样杀干净，一个不剩', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows 使用 taskkill /T')
  const gate = gateOfFive()
  const start = (source) => spawn(process.execPath, ['-e', source], { ...processTreeSpawnOptions(), stdio: 'ignore' })
  const long = start(gate.source)
  t.after(() => { for (const pid of gate.left()) process.kill(pid, 'SIGKILL') })
  await waitFor(gate.ready, 20_000)
  const justExited = start('')
  // 同步等它退出：事件循环没转过，Node 还没给它收尸。macOS 这时对整组发信号会报 EPERM，曾让后面的一个都没杀到。
  const state = () => execFileSync('ps', ['-o', 'stat=', '-p', String(justExited.pid)], { encoding: 'utf8' }).trim()
  const giveUp = Date.now() + 20_000
  while (!state().startsWith('Z')) assert.ok(Date.now() < giveUp, '子进程没有退出')
  await terminateAndReclaim([justExited, long])
  await waitFor(() => gate.left().length === 0, 5_000, () => `还剩 ${gate.left().length} 个`)
})

test('推送前钩子自己被杀：它起的两道门连同各自的四个子进程一个不剩', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows 没有进程组')
  const gates = [gateOfFive('a'), gateOfFive('b')]
  const contracts = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../pre-push-contracts.mjs')).href
  const hook = spawn(process.execPath, ['--input-type=module', '-e', [
    `import { runNode } from ${JSON.stringify(contracts)}`,
    ...gates.map((gate) => `runNode(['-e', ${JSON.stringify(gate.source)}])`),
  ].join('\n')], { stdio: 'ignore' })
  t.after(() => { for (const pid of gates.flatMap((gate) => gate.left())) process.kill(pid, 'SIGKILL') })
  await waitFor(() => gates.every((gate) => gate.ready()), 60_000)
  process.kill(hook.pid, 'SIGKILL') // 只杀它自己，各道门收不到
  const left = () => gates.flatMap((gate) => gate.left()).length
  await waitFor(() => left() === 0, 20_000, () => `还剩 ${left()} 个`)
})

test('看守只杀还登记着的：跑完划掉的不动', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows 没有进程组')
  const start = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { ...processTreeSpawnOptions(), stdio: 'ignore' })
  const [kept, released] = [start(), start()]
  t.after(() => killProcessTree(released))
  const gone = new Promise((resolve) => kept.once('close', resolve))
  await guardTrees(Readable.from([`+${kept.pid}\n+${released.pid}\n-${released.pid}\n`]))
  await gone
  assert.ok(isAlive(released.pid))
})

test('没有独立进程组的活子进程误用 killProcessTree 时必须点名 processTreeSpawnOptions', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows 使用 taskkill /T')
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => { if (child.exitCode === null && child.signalCode === null) process.kill(child.pid, 'SIGKILL') })
  assert.throws(
    () => killProcessTree(child, 'SIGKILL'),
    /processTreeSpawnOptions\(\)/,
  )
  process.kill(child.pid, 'SIGKILL')
  await new Promise((resolve) => child.once('close', resolve))
})

test('启动器前台进程组收到 SIGHUP 时子进程和孙进程一起消失', async (t) => {
  if (process.platform === 'win32') return t.skip('Windows 不使用 POSIX 前台进程组')
  const dir = makeTempDir('nomi-launcher-sighup-')
  const childPidFile = path.join(dir, 'child.pid')
  const grandchildPidFile = path.join(dir, 'grandchild.pid')
  const lifecycleModule = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../child-process-lifecycle.mjs')).href
  const launcherSource = [
    "import { spawn } from 'node:child_process'",
    `import { installChildProcessLifecycle } from ${JSON.stringify(lifecycleModule)}`,
    "process.on('SIGHUP', () => process.exit(129))",
    'const lifecycle = installChildProcessLifecycle()',
    `lifecycle.track(spawn(process.execPath, ['-e', ${JSON.stringify([
      "const { spawn } = require('node:child_process')",
      "const fs = require('node:fs')",
      "process.on('SIGHUP', () => process.exit(129))",
      `spawn(process.execPath, ['-e', ${JSON.stringify([
        "const fs = require('node:fs')",
        "process.on('SIGHUP', () => process.exit(129))",
        `fs.writeFileSync(${JSON.stringify(grandchildPidFile)}, String(process.pid))`,
        'setInterval(() => {}, 1000)',
      ].join(';'))}], { stdio: 'ignore' })`,
      `fs.writeFileSync(${JSON.stringify(childPidFile)}, String(process.pid))`,
      'setInterval(() => {}, 1000)',
    ].join(';'))}], { stdio: 'ignore' }))`,
    'setInterval(() => {}, 1000)',
  ].join('\n')
  const launcherPath = path.join(dir, 'launcher.mjs')
  fs.writeFileSync(launcherPath, launcherSource)
  const launcher = spawn(process.execPath, [launcherPath], { detached: true, stdio: 'ignore' })
  t.after(() => {
    if (launcher.exitCode === null && launcher.signalCode === null) {
      try { process.kill(launcher.pid, 'SIGKILL') } catch { void 0 }
    }
    for (const pidFile of [childPidFile, grandchildPidFile]) {
      if (!fs.existsSync(pidFile)) continue
      const pid = Number(fs.readFileSync(pidFile, 'utf8'))
      try { process.kill(pid, 'SIGKILL') } catch { void 0 }
      try { process.kill(-pid, 'SIGKILL') } catch { void 0 }
    }
  })
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  await waitFor(() => fs.existsSync(childPidFile) && fs.existsSync(grandchildPidFile))
  const childPid = Number(fs.readFileSync(childPidFile, 'utf8'))
  const grandchildPid = Number(fs.readFileSync(grandchildPidFile, 'utf8'))
  const processGroupId = Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(launcher.pid)], { encoding: 'utf8' }).trim())
  assert.ok(processGroupId > 0)
  process.kill(-processGroupId, 'SIGHUP')
  await waitFor(
    () => !isAlive(childPid) && !isAlive(grandchildPid),
    3000,
    () => `等待进程树 SIGHUP 收尾超时（pgid=${processGroupId}, launcher=${launcher.exitCode}/${launcher.signalCode}, childAlive=${isAlive(childPid)}, grandchildAlive=${isAlive(grandchildPid)}）`,
  )
})
