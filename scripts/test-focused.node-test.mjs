import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import test, { afterEach } from 'node:test'
import {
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
  assert.deepEqual(targets.related, ['src/widget.ts', 'src/other.ts', 'scripts/check-quality.mjs'])
  assert.deepEqual(targets.node, ['scripts/check-quality.node-test.mjs'])
})

test('a sibling test runs directly without hiding downstream consumers from vitest related', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'src/shared.ts')
  write(projectRoot, 'src/shared.test.ts')
  write(projectRoot, 'src/consumer.test.ts', "import './shared'\n")

  const targets = selectFocusedTargets(['src/shared.ts', 'src/deleted.ts'], projectRoot)
  assert.deepEqual(targets.vitest, ['src/shared.test.ts'])
  assert.deepEqual(targets.related, ['src/shared.ts'])
  assert.deepEqual(buildFocusedCommands(targets).map(({ args }) => args), [
    ['exec', 'vitest', 'run', 'src/shared.test.ts'],
    ['exec', 'vitest', 'related', '--run', '--passWithNoTests', 'src/shared.ts'],
  ])
})

test('changed Vitest tests are run directly', () => {
  assert.deepEqual(selectFocusedTargets(['electron/foo.test.mjs']).vitest, ['electron/foo.test.mjs'])
})

// ── 文档/非源码改动触达读它的单测（#1833 漏拦复现）──────────────────────────────
test('旧案必红：只改 README.md 必须选中读它的 nomiMcpProductionRuns.test.ts', () => {
  const targets = selectFocusedTargets(['README.md'])
  assert.ok(
    targets.vitest.includes('electron/capabilityCore/nomiMcpProductionRuns.test.ts'),
    `expected nomiMcpProductionRuns.test.ts in focused vitest targets, got: ${JSON.stringify(targets)}`,
  )
})

test('正例：只改一份仓库里没有测试读的文档 → 选出 0 个测试', () => {
  const unreferencedDoc = ['docs', 'user-guide.md'].join('/')
  assert.equal(fs.existsSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', unreferencedDoc)), true)
  assert.deepEqual(selectFocusedTargets([unreferencedDoc]), { vitest: [], related: [], node: [] })
})

test('git 仓库夹具：非源码改动按字面相对路径命中 vitest 与 node:test，未被引用的文档 0 个，源码原有选法不变', () => {
  const projectRoot = makeProject()
  execFileSync('git', ['init', '--quiet'], { cwd: projectRoot })
  write(projectRoot, 'README.md', '# demo\n')
  write(projectRoot, 'docs/guide/mcp.md', '# guide\n')
  write(projectRoot, 'docs/unreferenced.md', '# untouched\n')
  write(projectRoot, 'electron/docContract.test.ts', "const r = fs.readFileSync(path.join(root, 'README.md'), 'utf8')\n")
  // 专用车道（OTHER_LANES）里的测试即使字面引用 README.md，也不应被塞进默认 vitest run
  write(projectRoot, 'electron/demo.realMedia.test.ts', "const r = 'README.md'\n")
  write(projectRoot, 'tests/agent-runtime/demo.test.mts', "const r = 'README.md'\n")
  write(projectRoot, 'scripts/packaging/demo.test.cjs', "const r = 'README.md'\n")
  write(projectRoot, 'tests/ux/demo.spec.ts', "const r = 'README.md'\n")
  write(projectRoot, 'tests/ux/design-lab/demo.spec.mjs', "const r = 'README.md'\n")
  write(projectRoot, 'scripts/guideCheck.node-test.mjs', "const g = fs.readFileSync(new URL('../docs/guide/mcp.md', import.meta.url), 'utf8')\n")
  write(projectRoot, 'src/widget.ts', 'export const x = 1\n')
  write(projectRoot, 'src/widget.test.ts', 'export {}\n')
  write(projectRoot, 'src/other.ts', 'export const y = 2\n')
  execFileSync('git', ['add', '.'], { cwd: projectRoot })

  assert.deepEqual(selectFocusedTargets(['README.md'], projectRoot), {
    vitest: ['electron/docContract.test.ts'],
    related: [],
    node: [],
  })
  assert.deepEqual(selectFocusedTargets(['docs/guide/mcp.md'], projectRoot), {
    vitest: [],
    related: [],
    node: ['scripts/guideCheck.node-test.mjs'],
  })
  assert.deepEqual(selectFocusedTargets(['docs/unreferenced.md'], projectRoot), {
    vitest: [],
    related: [],
    node: [],
  })
  assert.deepEqual(selectFocusedTargets(['src/widget.ts', 'src/other.ts'], projectRoot), {
    vitest: ['src/widget.test.ts'],
    related: ['src/widget.ts', 'src/other.ts'],
    node: [],
  })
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
      args: ['exec', 'vitest', 'run', 'electron/direct.test.ts'],
      headroom: true,
    },
    {
      label: 'focused related Vitest',
      command: 'pnpm',
      args: ['exec', 'vitest', 'related', '--run', '--passWithNoTests', 'src/without-sibling.ts'],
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

test('快检车道真的接上了余量量具：每条 Vitest 命令都要量，且 vitest.config 每次都挂这个 reporter', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'src/without-sibling.ts')
  const commands = buildFocusedCommands(selectFocusedTargets(['electron/direct.test.ts', 'src/without-sibling.ts'], projectRoot), 'linux')
  assert.ok(commands.length >= 2)
  for (const command of commands.filter((item) => item.args.includes('vitest'))) assert.equal(command.headroom, true)
  const config = fs.readFileSync(new URL('../vitest.config.ts', import.meta.url), 'utf8')
  assert.match(config, /reporters: \[\s*"default",[\s\S]*?vitest-headroom-reporter\.mjs/)
})
