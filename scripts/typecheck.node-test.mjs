// typecheck 编排器的判据测试：五份检查一份都不许悄悄少；任何一份红整体红；并发且不早退。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { trackedFiles } from './lib/gitPaths.mjs'
import { tscCommand } from './lib/tsc-run.mjs'
import { TYPECHECK_PROJECTS } from './lib/typecheckProjects.mjs'
import { makeTempDir } from './_test-temp.mjs'
import { TYPECHECK_JOBS, runTypecheckJobs } from './typecheck.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 只改包别名时，pnpm 可能把两个 tsc 链接到同一个版本。
test('检查用原生 7，旧 API 和产出仍用相同的兼容编译器', () => {
  const version = (kind) => {
    const [exe, argv] = tscCommand(['--version'], kind)
    return execFileSync(exe, argv, { cwd: repoRoot, encoding: 'utf8' }).trim()
  }
  assert.equal(version('build'), 'Version ' + ts.version)
  assert.match(version('check'), /^Version 7\./)
  const [, checkArgs] = tscCommand(['-p', 'electron/tsconfig.json'], 'check')
  assert.ok(checkArgs.includes('--noEmit'))
  assert.throws(() => tscCommand([], 'unknown'), /未知编译用途/)
  const cli = path.join(repoRoot, 'scripts/lib/tsc-run.mjs')
  assert.equal(execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8' }).trim(), 'Version ' + ts.version)
  const { scripts } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  for (const name of ['replay:shadow', 'test:agent-runtime', 'test:agent-system:l1', 'test:agent-system:m0-m1']) {
    assert.match(scripts[name], /node scripts\/lib\/tsc-run\.mjs -p tests\/agent-(runtime|system)\/tsconfig\.json/)
  }
})

test('编译测试前清掉旧产物：源码删了的测试不会接着跑；.tmp 以外的输出目录不动', () => {
  const dir = makeTempDir('tsc-run-')
  const cli = path.join(repoRoot, 'scripts/lib/tsc-run.mjs')
  fs.writeFileSync(path.join(dir, 'kept.test.mts'), 'export const kept = 1\n')
  for (const [outDir, left] of [['.tmp/out', ['kept.test.mjs']], ['dist', ['gone.test.mjs', 'kept.test.mjs']]]) {
    fs.mkdirSync(path.join(dir, outDir), { recursive: true })
    fs.writeFileSync(path.join(dir, outDir, 'gone.test.mjs'), '')
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { module: 'nodenext', types: [], outDir }, files: ['kept.test.mts'] }))
    execFileSync(process.execPath, [cli, '-p', path.join(dir, 'tsconfig.json')])
    assert.deepEqual(fs.readdirSync(path.join(dir, outDir)).sort(), left)
  }
})

test('所有 src 测试都在测试工程的编译清单里，同名 ts 和 tsx 互相遮蔽也要报错', () => {
  const tests = trackedFiles({ cwd: repoRoot, roots: ['src'] }).filter((name) => /\.test\.tsx?$/.test(name))
  assert.ok(tests.some((name) => name.endsWith('.test.tsx')))
  const listed = execFileSync(...tscCommand(['-p', TYPECHECK_PROJECTS.test, '--listFilesOnly'], 'check'), { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const compiled = new Set(listed.split(/\r?\n/).filter(Boolean).map((file) => path.relative(repoRoot, file).split(path.sep).join('/')))
  assert.deepEqual(tests.filter((name) => !compiled.has(name)), [])
})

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

// ── 推送前不挑份（旧案 #1799、merge 后红 main 都出在「这次挑哪几份」）──────────────────────────────
test('动过任何代码 / JSON / 锁文件就选中 typecheck，含没有任何工程直接收录的间接依赖与已删文件；只改文档不选', async () => {
  const { touchesGateInputs } = await import('./pre-push-gate-inputs.mjs')
  for (const file of ['electron/agentLane/laneHostDrive.mts', 'tests/setup/modalTitleAssertions.ts', 'src/ui/app-shell/shell/ShellTopBar.tsx',
    'electron/agentLane/deleted-file.mts', 'tests/ux/fixtures/deep/nested.tsx', 'tsconfig.app.json', 'package.json', 'pnpm-lock.yaml', 'scripts/test-types-baseline.json']) {
    assert.equal(touchesGateInputs('typecheck', [file]), true, file)
  }
  assert.equal(touchesGateInputs('typecheck', ['docs/engineering/x.md', 'src/styles/app.css']), false)
})
