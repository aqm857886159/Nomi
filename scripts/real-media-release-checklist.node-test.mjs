import assert from 'node:assert/strict'
import test from 'node:test'
import { nightlyWalkInventory } from './nightly-walk-selection.mjs'
import { buildChecklist, checklistProblems, readInputs, runCli } from './real-media-release-checklist.mjs'

const walk = 'tests/ux/new.walk.mjs'
const live = 'tests/ux/new.paid.mjs'
const dry = 'tests/ux/new.rehearsal.walk.mjs'
const bench = 'tests/perf/fresh-bench.mjs'
const journey = 'evals/journeys/j99.mjs'
const unit = 'electron/example.realMedia.test.ts'
const scenario = 'tests/perf/scenarios/large.json'
const probe = 'tests/ux/all.probe.mjs'

function fixture() {
  const files = new Map(Object.entries({
    [walk]: "import { go } from './_chain.mjs'; go()",
    [live]: "import { go } from './_chain.mjs'; go()",
    [dry]: "const {go} = await import('./_chain.mjs'); go()",
    'tests/ux/_chain.mjs': "export {go} from './steps/media.mjs'",
    'tests/ux/steps/media.mjs': "export function go(){ return requireRealMediaFixtures(['derived']) }",
    [bench]: "const ids = ['small', 'frame']; requireRealMediaAssets(ids)",
    [journey]: "export default {id:'actual-id', realMedia:['large'], needsAgent:false}",
    [unit]: "requireRealMediaAssets(['large'])",
    [probe]: 'requireRealMediaAssets([])',
    'tests/ux/fixtures/realMedia.mjs': 'export function resolveRealMediaDir(){return process.env.NOMI_REAL_MEDIA_DIR}',
    'scripts/check-real-media-fixture.mjs': "const hint = 'requireRealMediaAssets()'",
    'tests/ux/comment.walk.mjs': '// requireRealMediaAssets([])\nconst message = "NOMI_REAL_MEDIA_DIR"',
    'tests/ux/video.rehearsal.walk.mjs': 'run({realMedia: false})',
    'tests/vitest.realMedia.config.ts': 'export default { test: {include: REAL_MEDIA_TESTS} }',
    'vitest.config.ts': 'export const REAL_MEDIA_TESTS = ["**/*.realMedia.test.ts"]',
  }))
  return {
    files, docs: '### 真素材演练发版门\n`pnpm run release:real-media-checklist`',
    scripts: {
      'release:real-media-checklist': 'node ./scripts/real-media-release-checklist.mjs',
      'test:real-media': 'vitest run --config tests/vitest.realMedia.config.ts',
      'perf:scenarios': 'node scripts/perf-scenarios.mjs', 'eval:journey': 'node scripts/eval-journey.mjs',
    },
    registry: {
      mediaEnvVar: 'NOMI_REAL_MEDIA_DIR',
      assets: [
        { id: 'large', relativePath: 'a.mov' },
        { id: 'derived', derivedFrom: { assetId: 'large' } },
        { id: 'small', repoPath: 'repo.mp4', derivedFrom: { assetId: 'large' } },
        { id: 'frame', derivedFrom: { assetId: 'small' } },
      ],
      coverage: [{ status: 'live', test: unit, assets: ['large'] }, { status: 'live', test: probe, assets: ['large'] }],
    },
    nightly: new Set(['tests/ux/other.walk.mjs']), releaseWalks: [dry],
    paidSkips: { 'new.paid.mjs': { env: ['NOMI_REAL_MEDIA_DIR'] } },
    journeys: [{ id: 'actual-id', realMedia: ['large'], needsAgent: false }],
    scenarios: [{ file: scenario, data: { id: 'large', script: walk, args: [], needsRealMedia: '4K' } }],
  }
}

test('仓库中每条夜跑移交都能按其真实素材、机器与参数复跑，缺任一行就红', async () => {
  const input = await readInputs()
  const expected = input.releaseWalks
  assert.ok(expected.length)
  for (const file of expected) assert.ok(!nightlyWalkInventory().includes(file), file + ' 归发版清单，不进夜跑')
  const report = buildChecklist(input)
  assert.deepEqual(checklistProblems(report), [])
  assert.deepEqual(report.releaseWalks, expected)
  const rows = new Map()
  for (const source of expected) {
    const hits = report.items.filter(row => row.source === source)
    assert.equal(hits.length, 1, source)
    const [row] = hits
    rows.set(source, row)
    assert.equal(row.build, true, source)
    assert.equal(row.paid, false, source)
    assert.doesNotMatch(row.command, /NOMI_SPEND_OK=1/)
    assert.ok(row.command.includes('node ' + source))
    assert.ok(row.criteria.includes(row.evidence))
    assert.match(row.criteria, /skip/)
    const missing = { ...report, items: report.items.filter(item => item !== row) }
    assert.ok(checklistProblems(missing).some(problem => problem.includes(source)), source)
  }
  const browser = rows.get('tests/ux/browser-extract-real.rehearsal.walk.mjs')
  const imported = rows.get('tests/ux/real-media-import.walk.mjs')
  for (const row of [browser, imported]) {
    assert.equal(row.media, 'private')
    assert.match(row.machine, /macOS.*Windows/)
    assert.equal(row.command, 'test -d "$NOMI_REAL_MEDIA_DIR" && node ' + row.source)
    assert.match(row.criteria, /缺 NOMI_REAL_MEDIA_DIR/)
  }
  assert.match(browser.evidence, /rehearsal\/report\.json.*截图/)
  assert.match(imported.evidence, /HEVC.*PNG.*MCP/)
  const depth = rows.get('tests/ux/video-depth-real-task.walk.mjs')
  const compare = rows.get('tests/ux/release-core-compare.rehearsal.walk.mjs')
  for (const row of [depth, compare]) {
    assert.equal(row.media, 'repository')
    assert.match(row.machine, /macOS/)
    assert.doesNotMatch(row.command + row.criteria, /NOMI_REAL_MEDIA_DIR/)
  }
  assert.match(depth.machine, /WebGPU/)
  assert.equal(depth.command, 'node ' + depth.source)
  assert.match(depth.evidence, /HuggingFace.*深度图/)
  assert.match(compare.machine, /隔离/)
  for (const flag of ['--target-root', '--commit', '--output', '--locale']) assert.ok(compare.command.includes(flag + ' '))
  assert.match(compare.criteria, /foreground-guard/)
  assert.match(compare.evidence, /zh-CN.*en.*result\.json.*变差/)
  const sample = fixture()
  const dependencies = ['tests/ux/_releaseCoreCompare.mjs', 'tests/ux/release-core-compare.input.json', 'tests/ux/release-core-compare.results.mjs']
  for (const file of [compare.source, ...dependencies]) sample.files.set(file, input.files.get(file))
  assert.ok(!buildChecklist(sample).items.some(row => row.source === compare.source))
  sample.releaseWalks.push(compare.source)
  assert.equal(runCli(['--check'], sample).code, 0)
  for (const file of [compare.source, ...dependencies]) {
    sample.files.delete(file)
    const result = runCli(['--check'], sample)
    assert.equal(result.code, 1)
    assert.ok(result.output.includes(file))
    sample.files.set(file, input.files.get(file))
  }
  sample.files.set(compare.source, "import { runReleaseCoreCompare } from './_releaseCoreCompare.mjs'\n// await runReleaseCoreCompare('rehearsal')")
  assert.equal(runCli(['--check'], sample).code, 1)
  for (const flag of ['--target-root', '--commit', '--output']) {
    const changed = { ...compare, command: compare.command.replace(flag, '') }
    const items = report.items.map(row => row === compare ? changed : row)
    assert.ok(checklistProblems({ ...report, items }).some(problem => problem.includes(compare.source)), flag)
  }
})

test('归发版清单的走查找不到入口时 --check 点名报错，不能用空文件冒充', () => {
  const input = fixture()
  const missing = 'tests/ux/absent.walk.mjs'
  assert.equal(runCli(['--check'], input).code, 0)
  input.releaseWalks.push(missing)
  for (const body of [undefined, '']) {
    if (body !== undefined) input.files.set(missing, body)
    const result = runCli(['--check'], input)
    assert.equal(result.code, 1)
    assert.ok(result.output.includes(missing))
  }
  input.releaseWalks.pop()
  input.files.delete(dry)
  const result = runCli(['--check'], input)
  assert.equal(result.code, 1)
  assert.ok(result.output.includes(dry))
})

test('动态发现多跳共享步骤、场景与专用车道，排除注释、门岗、helper 和关闭的选项', () => {
  const report = buildChecklist(fixture())
  assert.deepEqual(checklistProblems(report), [])
  const byFile = new Map(report.items.map(row => [row.source, row]))
  assert.deepEqual([...byFile.keys()].sort(), [walk, live, dry, bench, journey, unit, probe, scenario].sort())
  assert.equal(byFile.get(bench).media, 'repository')
  assert.equal(byFile.get(bench).command.includes('NOMI_REAL_MEDIA_DIR'), false)
  assert.equal(byFile.get(walk).media, 'private')
  assert.match(byFile.get(walk).command, /node tests\/ux\/new.walk.mjs/)
  assert.equal(byFile.get(walk).build, true)
  assert.equal(byFile.get(dry).category, 'ux-paid-rehearsal')
  assert.equal(byFile.get(dry).paid, false)
  assert.equal(byFile.get(live).paid, true)
  assert.match(byFile.get(live).command, /NOMI_SPEND_OK=1/)
  assert.match(byFile.get(live).criteria, /最便宜/)
  assert.match(byFile.get(journey).command, /--only actual-id/)
  assert.match(byFile.get(scenario).command, /--smoke --id large/)
  assert.match(byFile.get(unit).command, /test:real-media/)
  assert.match(byFile.get(unit).machine, /Windows/)
  assert.equal(byFile.get(probe).media, 'private')
  assert.equal(report.summary.private, 7)
  for (const row of report.items.filter(row => row.media === 'private')) {
    assert.match(row.machine, /macOS/)
    for (const keyword of ['NOMI_REAL_MEDIA_DIR', 'skip', '非零', '证据']) assert.ok(row.criteria.includes(keyword))
  }
})

test('三种 CLI 输出共用同一结果，兼容 pnpm 的参数分隔符', () => {
  const run = (...args) => runCli(args, fixture())
  const json = JSON.parse(run('--', '--json').output)
  assert.equal(json.summary.total, json.items.length)
  assert.equal(json.summary.paid, 1)
  assert.equal(run('--check').code, 0)
  assert.equal(run('--markdown').output, run().output)
  assert.match(run().output, /共 8 项/)
  assert.ok(run().output.includes(bench))
  assert.notEqual(run('--typo').code, 0)
})

test('要私有素材的走查自动进清单、不用登记；写进夜跑表就报红（那台机器上没有素材）', () => {
  const input = fixture()
  const later = 'tests/ux/later.walk.mjs'
  input.files.set(later, 'const dir = process.env["NOMI_REAL_MEDIA_DIR"]')
  const result = runCli(['--json'], input)
  assert.equal(result.code, 0)
  assert.ok(JSON.parse(result.output).items.some(row => row.source === later && row.media === 'private'))
  input.nightly.add(later)
  assert.equal(runCli(['--check'], input).code, 1)
  assert.ok(runCli(['--check'], input).output.includes(later))
})

test('未登记的新入口即使后缀已知也要报红，不能用空清单通过', () => {
  for (const file of ['scripts/unknown.ts', 'tests/perf/hidden.mjs', 'tests/ux/full-walk/later.walk.mjs']) {
    const input = fixture()
    input.files.set(file, 'const dir = process.env["NOMI_REAL_MEDIA_DIR"]')
    assert.ok(JSON.parse(runCli(['--json'], input).output).problems.join().includes(file))
    assert.equal(runCli(['--check'], input).code, 1)
  }
  const input = fixture()
  input.files.clear()
  assert.equal(runCli(['--check'], input).code, 1)
})

test('文档断链、车道断链、登记漂移、未知素材与缺失判据逐项拦下', () => {
  for (const change of [
    input => { input.docs = '<!-- pnpm run release:real-media-checklist -->' },
    input => { input.scripts['release:real-media-checklist'] = 'node old.mjs' },
    input => input.files.delete('tests/vitest.realMedia.config.ts'),
    input => input.files.delete(live),
    input => input.files.set(bench, "requireRealMediaAssets(['missing'])"),
    input => input.journeys.splice(0),
    input => { input.scenarios[0].data.args = ['--repo-media'] },
    input => { delete input.scenarios[0].data.needsRealMedia },
  ]) {
    const input = fixture()
    change(input)
    assert.equal(runCli(['--check'], input).code, 1, String(change))
  }
  for (const field of ['media', 'machine', 'criteria', 'command', 'category', 'evidence', 'build', 'paid']) {
    const report = buildChecklist(fixture())
    report.items[0][field] = ''
    assert.ok(checklistProblems(report).length, field)
  }
})

test('同一个付费入口按演练与真跑分列，授权不会进入免费命令', () => {
  const input = fixture()
  input.rehearsals = new Set(['new.paid.mjs'])
  const result = runCli(['--json'], input)
  assert.equal(result.code, 0)
  const rows = JSON.parse(result.output).items.filter(row => row.source === live)
  assert.equal(rows.length, 2)
  assert.match(rows[0].command, /NOMI_PAID_REHEARSAL=no-key/)
  assert.doesNotMatch(rows[0].command, /NOMI_SPEND_OK/)
  assert.equal(rows[0].paid, false)
  assert.equal(rows[1].paid, true)
  assert.ok(rows.every(row => row.command.startsWith('test -d "$NOMI_REAL_MEDIA_DIR" && ')))
})

test('short film runs the repository clips offline and reports its three samples and five delay pairs', () => {
  const input = fixture()
  const source = 'evals/agent-editing/short-film.mjs'
  input.files.set(source, "const key = 'small'; requireRealMediaAssets([key])")
  const rows = buildChecklist(input).items.filter(row => row.source === source)
  assert.equal(rows.length, 1)
  const [film] = rows
  assert.deepEqual([film.category, film.mode, film.build, film.paid, film.media],
    ['eval-rehearsal', 'fixture', false, false, 'repository'])
  assert.equal(film.command, 'node ' + source + ' --dry-run')
  assert.match(film.evidence, /mode=rehearsal.*samples.*probe\.pairs/)
})

test('A0 的两种免费演练归评测脚本，付费小样归付费入口，只有小样带授权和当日费率', () => {
  const input = fixture()
  const source = 'evals/agent-editing/run.mjs'
  const entry = 'tests/ux/agent-editing-eval.paid.mjs'
  input.files.set(source, "import { seed } from './fixture.mjs'; import('./paid.mjs'); seed()")
  input.files.set('evals/agent-editing/paid.mjs', "import { seed } from './fixture.mjs'; seed()")
  input.files.set(entry, "import '../../evals/agent-editing/paid.mjs'; await import('../../evals/agent-editing/run.mjs')")
  input.rehearsals = new Set(['agent-editing-eval.paid.mjs'])
  input.files.set('evals/agent-editing/fixture.mjs', "export function seed() { return requireRealMediaAssets(['small']) }")
  const rows = [source, entry].flatMap(file => buildChecklist(input).items.filter(row => row.source === file))
  assert.deepEqual(rows.map(row => [row.source, row.category, row.mode, row.build, row.paid]), [
    [source, 'eval-rehearsal', 'fixture', false, false],
    [source, 'eval-rehearsal', 'loopback', true, false],
    [entry, 'ux-paid-rehearsal', 'no-key', true, false],
    [entry, 'ux-paid-live', undefined, true, true],
  ])
  const [kernel, ui, free, smoke] = rows
  const caps = ' --stage smoke --approval-mode request --single-cap-usd .38 --stage-cap-usd .50'
  assert.equal(kernel.command, 'node ' + source + ' --dry-run')
  assert.equal(ui.command, 'node ' + source + ' --dry-run --ui' + caps)
  assert.equal(free.command, 'NOMI_PAID_REHEARSAL=no-key node ' + entry)
  assert.equal(smoke.command, 'NOMI_SPEND_OK=1 node ' + entry + caps + ' --rates "${A0_RATES:?}"')
  for (const row of rows) assert.equal(row.media, 'repository')
  for (const row of [kernel, ui, smoke]) {
    assert.match(row.evidence, /artifacts\/agent-editing\/.*report\.json.*complete=true/)
  }
})

test('共享步骤改取随仓素材后，性能场景和付费入口的声明必须跟着改', () => {
  const input = fixture()
  input.files.set('tests/ux/steps/media.mjs', "export function go(){return requireRealMediaAssets(['small'])}")
  const result = runCli(['--check'], input)
  assert.equal(result.code, 1)
  assert.ok(result.output.includes(scenario))
  assert.ok(result.output.includes(live))
})

test('取材别名、声明、非 JS 入口与缺少归类的 package 命令都不能漏过', () => {
  const input = fixture()
  input.files.set('scripts/unknown.py', "os.getenv('NOMI_REAL_MEDIA_DIR')")
  input.files.set('tests/ux/later.walk.mjs', "import { requireRealMediaFixtures as take } from './fixtures/realMedia.mjs'; take(['large'])")
  input.files.set('evals/later.mjs', "export const realMedia = ['large']")
  input.scripts.later = 'NOMI_REAL_MEDIA_DIR=local node -e "run()"'
  const result = runCli(['--check'], input)
  assert.equal(result.code, 1)
  assert.ok(JSON.parse(runCli(['--json'], input).output).items.some(row => row.source === 'tests/ux/later.walk.mjs'))
  for (const source of ['unknown.py', 'later.mjs', 'package.json later']) assert.ok(result.output.includes(source))
})
