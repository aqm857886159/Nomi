import assert from 'node:assert/strict'
import test from 'node:test'
import { buildChecklist, checklistProblems, runCli } from './real-media-release-checklist.mjs'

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
    'vitest.realMedia.config.ts': 'export default { test: {include: REAL_MEDIA_TESTS} }',
    'vitest.config.ts': 'export const REAL_MEDIA_TESTS = ["**/*.realMedia.test.ts"]',
  }))
  return {
    files, docs: '### 真素材演练发版门\n`pnpm run release:real-media-checklist`',
    scripts: {
      'release:real-media-checklist': 'node ./scripts/real-media-release-checklist.mjs',
      'test:real-media': 'vitest run --config vitest.realMedia.config.ts',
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
    exclusions: new Map([[walk, { reason: 'requires private real-media fixtures' }]]),
    nightly: new Set([dry]), paidSkips: { 'new.paid.mjs': { env: ['NOMI_REAL_MEDIA_DIR'] } },
    journeys: [{ id: 'actual-id', realMedia: ['large'], needsAgent: false }],
    scenarios: [{ file: scenario, data: { id: 'large', script: walk, args: [], needsRealMedia: '4K' } }],
  }
}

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

test('未登记的新入口即使后缀已知也要报红，不能用空清单通过', () => {
  for (const file of ['scripts/unknown.ts', 'tests/ux/later.walk.mjs', 'tests/perf/hidden.mjs']) {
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
    input => input.files.delete('vitest.realMedia.config.ts'),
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
  for (const field of ['machine', 'criteria', 'command', 'category']) {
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

test('共享步骤改取私有素材后，性能场景和夜跑分流必须一致', () => {
  const input = fixture()
  input.files.set('tests/ux/steps/media.mjs', "export function go(){return requireRealMediaAssets(['small'])}")
  const result = runCli(['--check'], input)
  assert.equal(result.code, 1)
  assert.ok(result.output.includes(scenario))
  assert.ok(result.output.includes(dry))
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
  for (const source of ['unknown.py', 'later.walk.mjs', 'later.mjs', 'package.json later']) assert.ok(result.output.includes(source))
})
