import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import test, { afterEach } from 'node:test'
import {
  HEADROOM_REPORTER_ARGS,
  buildFocusedCommands,
  changedFiles,
  enforceHeadroom,
  readHeadroomCases,
  isNodeTestFile,
  isVitestFile,
  selectFocusedTargets,
} from './test-focused.mjs'
import { HEADROOM_RATIO, headroomViolations } from './vitest-headroom-reporter.mjs'

const temporaryRoots = []

function makeProject() {
  const projectRoot = makeTempDir('nomi-focused-')
  temporaryRoots.push(projectRoot)
  return projectRoot
}

function write(projectRoot, relative, contents = '') {
  const target = path.join(projectRoot, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, contents)
}

afterEach(() => {
  for (const projectRoot of temporaryRoots.splice(0)) {
    fs.rmSync(projectRoot, { recursive: true, force: true })
  }
})

test('classifies Vitest and Node test naming without overlap', () => {
  assert.equal(isVitestFile('electron/foo.test.ts'), true)
  assert.equal(isVitestFile('scripts/check-foo.node-test.mjs'), false)
  assert.equal(isNodeTestFile('scripts/check-foo.node-test.mjs'), true)
  assert.equal(isNodeTestFile('electron/foo.test.ts'), false)
})

test('selects changed tests and sibling tests without scanning the repository', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'src/widget.ts')
  write(projectRoot, 'src/other.ts')
  write(projectRoot, 'src/widget.test.ts')
  write(projectRoot, 'scripts/check-quality.mjs')
  write(projectRoot, 'scripts/check-quality.node-test.mjs')

  const targets = selectFocusedTargets(
    ['src/widget.ts', 'src/other.ts', 'scripts/check-quality.mjs', 'README.md'],
    projectRoot,
  )

  assert.deepEqual(targets.vitest, ['src/widget.test.ts'])
  assert.deepEqual(targets.related, ['src/other.ts'])
  assert.deepEqual(targets.node, ['scripts/check-quality.node-test.mjs'])
})

test('changed Vitest tests are run directly and docs-only changes have no targets', () => {
  assert.deepEqual(selectFocusedTargets(['electron/foo.test.mjs']).vitest, ['electron/foo.test.mjs'])
  assert.deepEqual(selectFocusedTargets(['docs/README.md']), { vitest: [], related: [], node: [] })
})

test('keeps direct and related Vitest invocations when a change set needs both', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'src/without-sibling.ts')
  const targets = selectFocusedTargets(['electron/direct.test.ts', 'src/without-sibling.ts'], projectRoot)
  const commands = buildFocusedCommands(targets, 'linux')

  assert.deepEqual(commands, [
    {
      label: 'focused Vitest',
      command: 'pnpm',
      args: ['exec', 'vitest', 'run', ...HEADROOM_REPORTER_ARGS, 'electron/direct.test.ts'],
      headroom: true,
    },
    {
      label: 'focused related Vitest',
      command: 'pnpm',
      args: ['exec', 'vitest', 'related', '--run', '--passWithNoTests', ...HEADROOM_REPORTER_ARGS, 'src/without-sibling.ts'],
      headroom: true,
    },
  ])
  assert.equal(
    commands.some(({ args }) => args[0] === 'run' && args[1] === 'test'),
    false,
  )
})

test('reads the requested Git base and head instead of relying on ambient variables', () => {
  const projectRoot = makeProject()
  execFileSync('git', ['init', '--quiet'], { cwd: projectRoot })
  write(projectRoot, 'src/widget.ts', 'export const value = 1\n')
  execFileSync('git', ['add', 'src/widget.ts'], { cwd: projectRoot })
  execFileSync(
    'git',
    ['-c', 'user.name=Nomi Test', '-c', 'user.email=test@nomi.invalid', 'commit', '--quiet', '-m', 'base'],
    {
      cwd: projectRoot,
    },
  )
  write(projectRoot, 'src/widget.ts', 'export const value = 2\n')
  execFileSync('git', ['add', 'src/widget.ts'], { cwd: projectRoot })
  execFileSync(
    'git',
    ['-c', 'user.name=Nomi Test', '-c', 'user.email=test@nomi.invalid', 'commit', '--quiet', '-m', 'head'],
    {
      cwd: projectRoot,
    },
  )

  assert.deepEqual(changedFiles({ cwd: projectRoot, base: 'HEAD~1', head: 'HEAD' }), ['src/widget.ts'])
})

// ── 余量（2026-12-06）：PR 上单跑就用掉一半超时的用例，合入后满载分片必超时 ──────────────
const ci1805 = (durationMs) => ({ file: 'scripts/check-file-sizes.test.mjs', name: 'formatted TypeScript file-size gate > real repository passes check:filesize with zero errors and zero slack', durationMs, timeoutMs: 60_000 })

test('旧案必红：#1805 的 PR 上快检车道实测 37.7s / 60s（run 47544028652）——余量线拦下，点名测试、秒数、超时', () => {
  const cases = [ci1805(37_737), { file: 'scripts/check-file-sizes.test.mjs', name: 'frozen file growth', durationMs: 538, timeoutMs: 30_000 }]
  assert.equal(HEADROOM_RATIO, 0.5)
  assert.throws(() => enforceHeadroom(cases), (error) => {
    assert.match(error.message, /real repository passes check:filesize/)
    assert.match(error.message, /实测 37\.7 秒 \/ 超时 60\.0 秒（63%）/)
    assert.match(error.message, /合入后在满载分片.*会更慢/)
    assert.doesNotMatch(error.message, /frozen file growth/)
    assert.equal(error.exitCode, 1)
    return true
  })
})

test('正例：普通用例（含刚好一半）不红；跳过不量的用例不算', () => {
  assert.doesNotThrow(() => enforceHeadroom([ci1805(30_000), { file: 'a.test.ts', name: 'quick', durationMs: 12, timeoutMs: 30_000 }]))
  assert.deepEqual(headroomViolations([{ file: 'x', name: 'no timeout', durationMs: 99_999, timeoutMs: 0 }]), [])
})

test('量不到不放行：量具没写出结果就红（不知道 ≠ 余量够）', () => {
  assert.throws(() => readHeadroomCases(path.join(os.tmpdir(), 'nomi-no-such-headroom.json'), 'focused Vitest'), /量不到就不放行/)
})

test('快检车道真的挂上了余量量具：每条 Vitest 命令都带它，且 reporter 文件在', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'src/without-sibling.ts')
  const commands = buildFocusedCommands(selectFocusedTargets(['electron/direct.test.ts', 'src/without-sibling.ts'], projectRoot), 'linux')
  for (const command of commands.filter((item) => item.args.includes('vitest'))) {
    assert.equal(command.headroom, true)
    assert.ok(command.args.includes('--reporter=./scripts/vitest-headroom-reporter.mjs'))
  }
  assert.ok(fs.existsSync(new URL('./vitest-headroom-reporter.mjs', import.meta.url)))
})
