import { makeTempDir } from './_test-temp.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import test, { afterEach, mock } from 'node:test'
import {
  buildFocusedCommands,
  changedFiles,
  enforceHeadroom,
  readHeadroomCases,
  isNodeTestFile,
  runFocusedValidation,
  selectFocusedTargets,
} from './test-focused.mjs'
import { OTHER_LANES, isDefaultVitestFile } from './lib/testLanes.mjs'
import { HEADROOM_RATIO, headroomViolations } from './vitest-headroom-reporter.mjs'

const temporaryRoots = []

function makeProject() {
  const projectRoot = makeTempDir('nomi-focused-')
  temporaryRoots.push(projectRoot)
  return projectRoot
}

/** 选测结果的完整形状：只写选中的那几项，其余必须是空的。 */
const picked = (some) => ({ vitest: [], related: [], node: [], elsewhere: [], unclaimed: [], ...some })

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

test('按样张目录选实际锁组，跨平台、同组多格和已选文件去重，普通快照不加', () => {
  const project = makeProject()
  const lock = 'src/devlab/designLab/tileLock/lock-'
  const editing = lock + '07-editing-and-system.test.tsx'
  const dialog = lock + '08-primitives.test.tsx'
  const layer = 'src/devlab/designLab/primitivesSurfaces/__snapshots__/'
  for (const testFile of [editing, dialog]) write(project, testFile)
  assert.deepEqual(selectFocusedTargets([layer + 'ps-24-shortcuts-dialog.snap'], project), picked({ vitest: [dialog] }))
  const files = [
    dialog, (layer + 'ps-34-help-dialog.snap').replaceAll('/', '\\'),
    'src/devlab/designLab/editing/__snapshots__/shortcuts-01-dialog.snap',
    'src/devlab/designLab/updateReminder/__snapshots__/update-01-badge-library-en.snap',
    'src/workbench/__snapshots__/sample.snap',
  ]
  assert.deepEqual(selectFocusedTargets(files, project), picked({ vitest: [dialog, editing] }))
  assert.deepEqual(selectFocusedTargets(['src/workbench/__snapshots__/sample.snap'], project), picked({}))
})

test('未登记的锁格目录和已丢失的测试不能安静跳过', () => {
  const project = makeProject()
  const added = 'src/devlab/designLab/newScreen/__snapshots__/a.snap'
  // 删除最后一屏时，旧目录已从当前登记中移除。仍在的未登记样张才是漏测。
  assert.deepEqual(selectFocusedTargets([added], project), picked({}))
  write(project, added)
  assert.throws(() => selectFocusedTargets([added], project), /未登记样张/)
  assert.throws(() => selectFocusedTargets(['src/devlab/designLab/editing/__snapshots__/a.snap'], project), /找不到样张所属测试/)
})

test('classifies Vitest and Node test naming without overlap', () => {
  assert.equal(isDefaultVitestFile('electron/foo.test.ts'), true)
  assert.equal(isDefaultVitestFile('scripts/check-foo.node-test.mjs'), false)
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

const shortFilmReports = ['source', 'wire'].map((name) => 'evals/agent-editing/short-film-' + name + '.node-test.mjs')

test('改助手的输入、技能或交接，快检选到当前检出里的短片和照片离线回放', () => {
  const root = makeProject()
  for (const report of shortFilmReports) write(root, report)
  for (const input of [
    'src/workbench/ai/composer/useComposerAttachments.ts',
    'src/workbench/ai/systemPrompt/customPromptEdits.ts',
    'src/workbench/AssistantPane.tsx',
    'src/workbench/creation/creationAiModes.ts',
    'src/workbench/creation/systemPromptOverrides.ts',
    'src/workbench/capability/capabilityApplyHandler.ts',
    'src/workbench/skillLibrary/useWorkbenchSkills.ts',
    'src/workbench/api/skillApi.ts',
    ['skills', 'creation-edit', 'SKILL.md'].join('/'),
    'scripts/check-default-assistant-completeness.mjs',
    'evals/agent-editing/short-film-metrics.mjs',
  ]) {
    write(root, input)
    assert.deepEqual(selectFocusedTargets([input], root).node, shortFilmReports, input)
  }
  // 同时守住真实文件的改名，避免夹具里有回放、实际仓库选不出来。
  const real = selectFocusedTargets(['src/workbench/ai/lane/laneClient.ts'])
  for (const report of shortFilmReports) assert.ok(real.node.includes(report), report)
})

test('混合改动只加一次离线回放，保留原来的同名和关联测试，纯文档、测试和无关源码不加', () => {
  const root = makeProject()
  const file = 'src/workbench/ai/lane/laneClient.ts'
  const sibling = 'src/workbench/ai/lane/laneClient.test.ts'
  const other = ['src/widget.ts', ['src', 'workbench', 'ai', 'README.md'].join('/'), sibling, 'evals/agent-editing/paid.mjs']
  for (const entry of [file, ...other, ...shortFilmReports]) write(root, entry)
  const targets = selectFocusedTargets([file.replaceAll('/', '\\'), shortFilmReports[0], file], root)
  assert.deepEqual(targets, picked({ vitest: [sibling], related: [file], node: shortFilmReports }))
  const commands = buildFocusedCommands(targets).filter(({ command }) => command === process.execPath)
  assert.deepEqual(commands.map(({ args }) => args), [['--test', ...shortFilmReports]])
  assert.deepEqual(selectFocusedTargets(other, root).node, [])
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
  const projectRoot = makeProject()
  write(projectRoot, 'electron/foo.test.ts')
  const targets = selectFocusedTargets(['electron/foo.test.ts'], projectRoot)
  assert.deepEqual(targets, picked({ vitest: ['electron/foo.test.ts'] }))
  assert.deepEqual(buildFocusedCommands(targets, 'linux').map(({ args }) => args), [['exec', 'vitest', 'run', 'electron/foo.test.ts']])
})

// ── 归属只问 testLanes（#2276 的 Unit (1)：只改了 Playwright 的 spec，被交给 vitest，回「No test files found」红）──────
/** 跑一遍快检入口，收下打印的话；选不出要跑的命令时它不会起任何子进程。 */
function runCapturing(projectRoot, files) {
  const lines = []
  const log = mock.method(console, 'log', (line) => { lines.push(line) })
  try { runFocusedValidation(projectRoot, files) } finally { log.mock.restore() }
  return lines.join('\n')
}

// 用例从 OTHER_LANES 出：以后加一条车道，自动就测到。
const elsewhereCases = OTHER_LANES.map(({ dir = 'electron', suffix, script }) => ({ file: `${dir}/sample${suffix}`, script }))
for (const { file, script } of [{ file: 'tests/ux/design-lab/design-lab.visual.spec.mjs', script: 'check:design-lab' }, ...elsewhereCases]) {
  test(`旧案必红：只改 ${file} → 不交给 vitest，日志点名由 ${script} 跑`, () => {
    const projectRoot = makeProject()
    write(projectRoot, file)
    const targets = selectFocusedTargets([file], projectRoot)
    assert.deepEqual(targets, picked({ elsewhere: [{ file, script }] }))
    assert.deepEqual(buildFocusedCommands(targets), [])
    assert.ok(runCapturing(projectRoot, [file]).includes(`${file} 由 \`${script}\` 跑`))
  })
}

test('同名测试走同一道归属：源码改了，专用车道的同名测试只点名，不塞给 vitest', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'tests/ux/toast.ts')
  write(projectRoot, 'tests/ux/toast.spec.ts')
  assert.deepEqual(selectFocusedTargets(['tests/ux/toast.ts'], projectRoot), picked({
    related: ['tests/ux/toast.ts'],
    elsewhere: [{ file: 'tests/ux/toast.spec.ts', script: 'test:toast-layout' }],
  }))
})

test('哪条车道都没认领的测试 → 判红点名，不会静静略过', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'src/lost.spec.ts')
  assert.throws(() => runCapturing(projectRoot, ['src/lost.spec.ts']), /没有任何车道认领[\s\S]*src\/lost\.spec\.ts/)
})

test('改动里删掉的测试没有东西可跑：不交给任何一条车道，也不算没人认领', () => {
  const gone = ['src/gone.test.ts', 'scripts/gone.node-test.mjs', 'docs/gone.test.ts']
  assert.deepEqual(selectFocusedTargets(gone, makeProject()), picked({}))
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
  assert.deepEqual(selectFocusedTargets([unreferencedDoc]), picked({}))
})

test('git 仓库夹具：非源码改动按字面相对路径命中 vitest 与 node:test，未被引用的文档 0 个，源码原有选法不变', () => {
  const projectRoot = makeProject()
  execFileSync('git', ['init', '--quiet'], { cwd: projectRoot })
  write(projectRoot, 'README.md', '# demo\n')
  write(projectRoot, 'docs/guide/mcp.md', '# guide\n')
  write(projectRoot, 'docs/unreferenced.md', '# untouched\n')
  write(projectRoot, 'scripts/escaped.node-test.mjs', "const f = '../docs/镜头 [1] (A+B).md'\n")
  write(projectRoot, 'src/nearly.test.ts', "const f = 'x/docs/镜头 [1] (A+B).md'\n")
  write(projectRoot, 'electron/docContract.test.ts', "const r = fs.readFileSync(path.join(root, 'README.md'), 'utf8')\n")
  // 专用车道（OTHER_LANES）里的测试即使字面引用 README.md，也不塞进默认 vitest run，只点名由谁跑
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

  assert.deepEqual(selectFocusedTargets(['README.md'], projectRoot), picked({
    vitest: ['electron/docContract.test.ts'],
    elsewhere: [
      { file: 'electron/demo.realMedia.test.ts', script: 'test:real-media' },
      { file: 'scripts/packaging/demo.test.cjs', script: 'test:packaging' },
      { file: 'tests/agent-runtime/demo.test.mts', script: 'test:agent-runtime' },
      { file: 'tests/ux/demo.spec.ts', script: 'test:toast-layout' },
      { file: 'tests/ux/design-lab/demo.spec.mjs', script: 'check:design-lab' },
    ],
  }))
  assert.deepEqual(selectFocusedTargets(['docs/guide/mcp.md'], projectRoot), picked({ node: ['scripts/guideCheck.node-test.mjs'] }))
  assert.deepEqual(selectFocusedTargets(['docs/unreferenced.md'], projectRoot), picked({}))
  const batch = Array.from({ length: 101 }, (_, i) => 'docs/ignored-' + i + '.md')
  batch.push('docs/镜头 [1] (A+B).md')
  assert.deepEqual(selectFocusedTargets(batch, projectRoot), picked({ node: ['scripts/escaped.node-test.mjs'] }))
  assert.deepEqual(selectFocusedTargets(['src/widget.ts', 'src/other.ts'], projectRoot), picked({
    vitest: ['src/widget.test.ts'],
    related: ['src/widget.ts', 'src/other.ts'],
  }))
})

test('keeps direct and related Vitest invocations when a change set needs both', () => {
  const projectRoot = makeProject()
  write(projectRoot, 'src/without-sibling.ts')
  write(projectRoot, 'electron/direct.test.ts')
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
  write(projectRoot, 'electron/direct.test.ts')
  const commands = buildFocusedCommands(selectFocusedTargets(['electron/direct.test.ts', 'src/without-sibling.ts'], projectRoot), 'linux')
  assert.ok(commands.length >= 2)
  for (const command of commands.filter((item) => item.args.includes('vitest'))) assert.equal(command.headroom, true)
  const config = fs.readFileSync(new URL('../vitest.config.ts', import.meta.url), 'utf8')
  assert.match(config, /reporters: \[\s*"default",[\s\S]*?vitest-headroom-reporter\.mjs/)
})
