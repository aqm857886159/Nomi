// typecheck 编排器的判据测试：四份检查一份都不许悄悄少；任何一份红整体红；并发且不早退。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { TYPECHECK_JOBS, runTypecheckJobs } from './typecheck.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function bypassesTscCommand(source) {
  if (source.includes(['typescript', 'bin', 'tsc'].join('/'))) return true
  const file = ts.createSourceFile('script.ts', source, ts.ScriptTarget.Latest, true)
  let bypass = false
  const visit = (node) => {
    if (ts.isCallExpression(node) && /(?:^|\.)spawn(?:Sync)?$/.test(node.expression.getText(file))) {
      bypass ||= node.arguments.slice(0, 2).some((arg) => /\btsc(?:Bin|Path)?\b/.test(arg.getText(file)))
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return bypass
}

test('所有脚本只经统一入口启动 tsc：新增第五处自行解析或 spawn 也红', () => {
  const scripts = path.join(repoRoot, 'scripts')
  const bypasses = fs.readdirSync(scripts, { recursive: true })
    .filter((file) => file !== path.join('lib', 'tsc-run.mjs') && fs.statSync(path.join(scripts, file)).isFile())
    .filter((file) => bypassesTscCommand(fs.readFileSync(path.join(scripts, file), 'utf8')))
  assert.deepEqual(bypasses, [], 'tsc 命令只能在 scripts/lib/tsc-run.mjs 里定义')
})

test('结构判据认得旧拼法、直接 spawn 和新增脚本；普通 Node 子进程不误伤', () => {
  assert.equal(bypassesTscCommand(`require.resolve('${['typescript', 'bin', 'tsc'].join('/')}')`), true)
  assert.equal(bypassesTscCommand("spawn(process.execPath, [tscBin, '-p', project])"), true)
  assert.equal(bypassesTscCommand("spawnSync('tsc', ['-p', project])"), true)
  assert.equal(bypassesTscCommand("spawn(process.execPath, ['scripts/check-test-types.mjs'])"), false)
})

test('五份检查一份都不少：app / electron / electron-pi（--noEmit）/ 浏览器测试夹具四份 tsc，加 check:test-types', () => {
  const tsc = TYPECHECK_JOBS.filter((job) => job.kind === 'tsc').map((job) => job.args.join(' '))
  assert.deepEqual(tsc, ['-p tsconfig.app.json', '-p electron/tsconfig.json', '-p electron/tsconfig.pi.json --noEmit', '-p tsconfig.fixtures.json'])
  const scripts = TYPECHECK_JOBS.filter((job) => job.kind === 'script').map((job) => job.script)
  assert.deepEqual(scripts, ['scripts/check-test-types.mjs'])
  for (const job of TYPECHECK_JOBS) {
    if (job.script) assert.ok(fs.existsSync(path.join(repoRoot, job.script)), `${job.script} 不存在`)
  }
})

test('package.json：typecheck 走编排器；gates:contracts 里 typecheck 在、check:test-types 不再单列（由 typecheck 带起）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts.typecheck, 'node ./scripts/typecheck.mjs')
  assert.match(pkg.scripts['check:test-types'], /check-test-types\.mjs/)
  const gates = pkg.scripts['gates:contracts'].split(/\s+/)
  assert.ok(gates.includes('typecheck'))
  assert.ok(!gates.includes('check:test-types'), 'check:test-types 已并入 typecheck，不许同时再跑一遍')
})

test('并发而不早退：先红的不阻止后面的跑完；任何一份红整体红，汇总点名', async () => {
  const started = []
  const finish = []
  const run = (job) => new Promise((resolve) => {
    started.push(job.name)
    finish.push(() => resolve({ name: job.name, code: job.name === 'tsc electron' ? 2 : 0, output: '', ms: 1 }))
  })
  const pending = runTypecheckJobs(TYPECHECK_JOBS, { run })
  assert.equal(started.length, TYPECHECK_JOBS.length, '任何一份结束前五份都已启动，不能串行等待')
  finish[1]()
  await Promise.resolve()
  let settled = false
  pending.then(() => { settled = true })
  await Promise.resolve()
  assert.equal(settled, false, '一份先红时仍必须等其余检查完成')
  finish.forEach((resolve) => resolve())
  const outcome = await pending
  assert.deepEqual(outcome.failed.map((result) => result.name), ['tsc electron'])
  assert.equal(outcome.results.length, TYPECHECK_JOBS.length)
})

test('没跑起来也算红（失败方向只有一个）', async () => {
  const outcome = await runTypecheckJobs(TYPECHECK_JOBS.slice(0, 1), { run: async (job) => ({ name: job.name, code: 1, output: 'spawn failed', ms: 1 }) })
  assert.equal(outcome.failed.length, 1)
})

// ── 推送前按改动挑份（2026-12-05，复盘 docs/engineering/direction-checks/2026-12-05-pre-push-timeout-soft-pass.md）──────────
// 旧案 #1799：改了三个 electron/agentLane/*.mts，TS2345 出在 tsc electron-pi。挑份什么都不挑（或挑错份）就漏，这几条就红。
const CASE_1799 = ['electron/agentLane/laneProviderGuard.mts', 'electron/agentLane/laneHostDrive.mts', 'electron/agentLane/laneModelProvider.mts']
const names = (selection) => selection.jobs.map((job) => job.name)

test('旧案 #1799：那三个 electron/agentLane 文件 → 挑中 tsc electron-pi（TS2345 就出在这一份），不白跑 tsc app', async () => {
  const { typecheckJobsFor } = await import('./typecheck.mjs')
  const selection = typecheckJobsFor(CASE_1799)
  assert.ok(names(selection).includes('tsc electron-pi'), `挑中的：${names(selection).join('、') || '（一份没挑）'}`)
  assert.ok(!names(selection).includes('tsc app'), '只碰 lane 的改动不该连带全量')
  for (const item of selection.skipped) assert.ok(item.why, '没跑的每一份都要写明为什么')
})

test('挑份看的是 program 全部文件、不只根文件：改 electron/shared 会挑中 tsc app（736 个 src 文件 import electron/）', async () => {
  const { typecheckJobsFor } = await import('./typecheck.mjs')
  const shared = 'electron/shared/agentLane/laneContracts.ts'
  assert.ok(names(typecheckJobsFor([shared])).includes('tsc app'))
})

test('正例：只改一个 src 组件只跑 tsc app 一份；只改文档不选 typecheck 这道门', async () => {
  const { typecheckJobsFor } = await import('./typecheck.mjs')
  const { touchesGateInputs } = await import('./pre-push-gate-inputs.mjs')
  assert.deepEqual(names(typecheckJobsFor(['src/ui/app-shell/shell/ShellTopBar.tsx'])).filter((name) => name !== 'check:test-types'), ['tsc app'])
  assert.equal(touchesGateInputs('typecheck', ['docs/engineering/x.md']), false)
})

test('宁可多跑：算不出改动、改了 tsconfig / 依赖 / 查法本身、删了会被编译的文件 → 五份全跑', async () => {
  const { typecheckJobsFor, TYPECHECK_JOBS: jobs } = await import('./typecheck.mjs')
  const everything = jobs.map((job) => job.name)
  assert.deepEqual(names(typecheckJobsFor(null)), everything)
  for (const file of ['tsconfig.app.json', 'electron/tsconfig.pi.json', 'package.json', 'scripts/typecheck.mjs', 'scripts/lib/typecheckProjects.mjs']) {
    assert.deepEqual(names(typecheckJobsFor([file])), everything, file)
  }
  assert.deepEqual(names(typecheckJobsFor(['electron/agentLane/deleted-file.mts'], { exists: () => false })), everything)
})

test('--jobs 手动重跑点名的几份；点错名直接报错，不悄悄当全跑或一份不跑', async () => {
  const { selectFromInvocation, rerunJobsCommand, typecheckJobsFor } = await import('./typecheck.mjs')
  assert.deepEqual(names(selectFromInvocation(['--incremental', '--jobs', 'tsc electron-pi,check:test-types'], {})), ['tsc electron-pi', 'check:test-types'])
  assert.throws(() => selectFromInvocation(['--jobs', 'tsc nope'], {}), /--jobs 只认/)
  assert.throws(() => selectFromInvocation(['--jobs'], {}), /--jobs 只认/)
  // 推送前那条路：环境变量交改动；重跑命令能原样喂回 --jobs
  const viaEnv = selectFromInvocation([], { NOMI_TYPECHECK_PATHS: JSON.stringify(CASE_1799) })
  assert.deepEqual(names(viaEnv), names(typecheckJobsFor(CASE_1799)))
  const command = rerunJobsCommand(viaEnv.jobs)
  const replayed = selectFromInvocation(['--incremental', '--jobs', JSON.parse(command.split('--jobs ')[1])], {})
  assert.deepEqual(names(replayed), names(viaEnv))
})

test('--local-push 与增量推送模式：本机推送前跳过 113s 整库 check:test-types，仅跑受影响的生产 tsconfig；改动测试类型夹具/配置时仍跑 check:test-types', async () => {
  const { selectFromInvocation, typecheckJobsFor } = await import('./typecheck.mjs')
  const prodOnly = typecheckJobsFor(['src/ui/app-shell/shell/ShellTopBar.tsx'], { localPush: true })
  assert.deepEqual(names(prodOnly), ['tsc app'])
  assert.ok(prodOnly.skipped.some((item) => item.name === 'check:test-types'))
  for (const flags of [['--incremental', '--local-push'], ['--incremental']]) {
    const viaFlag = selectFromInvocation(flags, { NOMI_TYPECHECK_PATHS: JSON.stringify(CASE_1799) })
    assert.ok(names(viaFlag).includes('tsc electron-pi'))
    assert.ok(!names(viaFlag).includes('check:test-types'))
  }
  for (const harness of ['tsconfig.test.json', 'tests/agent-runtime/tsconfig.json', 'scripts/check-test-types.mjs', 'scripts/test-types-baseline.json']) {
    const withHarness = typecheckJobsFor([harness], { localPush: true })
    assert.ok(names(withHarness).includes('check:test-types'), `${harness} 改动必须仍跑 check:test-types`)
  }
})
