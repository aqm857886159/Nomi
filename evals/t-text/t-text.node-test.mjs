import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { armOverlay, hookEnvironment, measureArms, root } from './arms.mjs'
import { gateSupport, linkDependencies, put, runFixtures } from './fixtures/cases.mjs'
import { collectLocalScriptClosure, collectRelativeDeps } from './scriptClosure.mjs'
import './stats.node-test.mjs'

// Both assertions compare the same measured checkout. The dated radar fixtures below still run independently.
let measurement
const h0 = () => (measurement ??= measureArms())
test('H0 totals include one shared, executed SessionStart and UTF-8 prompt stdout', () => {
  const result = h0()
  assert.equal(result.pass, true, JSON.stringify(result))
  const session = Object.values(result.sessionBytes).reduce((a, b) => a + b)
  for (const arm of [result.A0, result['A1-trim']]) {
    assert.equal(arm.promptBytes.length, 5)
    assert.equal(arm.fiveTurns, arm.claude + session + arm.promptBytes.reduce((a, b) => a + b))
    assert.equal(arm.oneTurn, arm.claude + session + arm.mean)
  }
})

test('H0 keeps the cached radar identical even with debt overdue before the cache date', () => {
  const radar = env => execFileSync('bash', ['scripts/claude-hooks/daily-radar.sh'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, ...env },
  })
  const hooks = hookEnvironment(makeTempDir('t-text-calendar-'), root)
  assert.equal(hooks.NOMI_RADAR_NOW, '2026-12-16T09:00:00Z')
  assert.equal(hooks.TZ, 'UTC')
  const baseline = radar(hooks)
  assert.match(baseline, /intake fixture status line 1:/)
  assert.doesNotMatch(baseline, /【已过期欠账】/)

  const tempRepo = makeTempDir('t-text-overdue-')
  put(tempRepo, 'docs/engineering/framework-boundaries.json', JSON.stringify({
    frameworks: [{ id: 'demo' }],
    referenceConformanceDebt: [{ id: 'fixture-ref', due: '2026-12-15', doc: 'demo.md' }],
  }))
  put(tempRepo, 'scripts/framework-boundary-baseline.json', JSON.stringify({ debt: [] }))
  put(tempRepo, 'docs/engineering/concept-owners/_meta.json', '{}')
  put(tempRepo, 'docs/engineering/concept-owners/demo.owner.json', JSON.stringify({ subject: 'demo.owner' }))
  // The hook resolves its entry under CLAUDE_PROJECT_DIR. A symlink would fail its import.meta.url check.
  const entry = 'scripts/daily-radar-session.mjs'
  fs.copyFileSync(path.join(root, entry), path.join(tempRepo, entry))
  for (const dir of ['scripts/lib', 'agent-skills']) linkDependencies(tempRepo, dir)
  // Keep the QR module's relative imports rooted in the real checkout without needing a file symlink.
  const qr = 'scripts/marketing/community-qr.mjs'
  put(tempRepo, qr, 'export * from ' + JSON.stringify(pathToFileURL(path.join(root, qr)).href))
  const fixtureHooks = hookEnvironment(makeTempDir('t-text-calendar-'), tempRepo)
  assert.match(radar({ ...fixtureHooks, DATED_DEBT_TODAY: '2026-12-16' }), /【已过期欠账】.*fixture-ref.*2026-12-15/)
  for (const env of [hooks, fixtureHooks]) {
    for (const today of ['2026-12-31', '2099-01-01']) {
      assert.equal(radar({ DATED_DEBT_TODAY: today, ...env }), baseline)
    }
  }
  assert.equal(hooks.DATED_DEBT_TODAY, '1970-01-01')
  assert.equal(h0().sessionBytes['daily-radar.sh'], Buffer.byteLength(baseline))
})

test('overlay retains completion and dispatch verbatim and folds eight keyword families into one pointer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-hooks-'))
  const hook = 'scripts/claude-hooks/self-check.sh'
  const a0 = path.join(root, hook)
  const a1 = path.join(import.meta.dirname, 'a1-trim-assets', hook)
  const run = (file, prompt) => execFileSync('bash', [file], {
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, CLAUDE_USER_PROMPT: '' },
    input: JSON.stringify({ prompt }), encoding: 'utf8',
  })
  try {
    const tail = run(a1, '')
    const oldTail = run(a0, '')
    assert.ok(tail.trim() && Buffer.byteLength(tail) <= 250)
    for (const prompt of ['派工', '验收']) {
      const expected = run(a0, prompt).slice(0, -oldTail.length)
      assert.ok(expected.trim())
      assert.equal(run(a1, prompt), expected + tail)
    }
    const keywords = ['竞品', '交互', '技术方案', 'OTIO', '自写', '论坛', '指标', '改规则']
    const pointer = run(a1, keywords[0]).slice(0, -tail.length)
    assert.match(pointer, /^.*design-card\.md.*\n$/)
    assert.ok(Buffer.byteLength(pointer) <= 120)
    for (const prompt of [...keywords.slice(1), keywords.join(' ')]) assert.equal(run(a1, prompt), pointer + tail)
    for (const prompt of ['新面板', '框架', '修 bug', '第 3 轮', '门岗', '合并']) assert.equal(run(a1, prompt), tail)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('each rubric has a passing fixture and a failing empty submission', async t => {
  const rows = await runFixtures()
  const kinds = [...new Set(rows.map(r => r.kind))]
  assert.deepEqual(kinds.sort(), ['T1', 'T2', 'T3-card', 'T3-code', 'T4a-block', 'T4a-clean', 'T4b', 'T5-brief', 'T5-conflict', 'T5-decision'])
  for (const kind of kinds) {
    const cases = rows.filter(r => r.kind === kind)
    assert.ok(cases.some(r => r.id === 'empty' && r.expected === 0))
    assert.ok(cases.some(r => r.expected === 1))
    for (const r of cases) await t.test(kind + ' / ' + r.id, () => assert.equal(r.score, r.expected, JSON.stringify(r)))
  }
})

test('script closure follows real transitive helpers and multi-layer relative imports', () => {
  const realClosure = collectLocalScriptClosure(root, ['scripts/check-root-cause-contracts.mjs', 'scripts/check-i18n-key-parity.ts'])
  for (const dep of [
    'scripts/check-root-cause-contracts.mjs',
    'scripts/check-i18n-key-parity.ts',
    'scripts/check-i18n-count-plural-lib.mjs',
    'scripts/root-cause-contracts.mjs',
    'scripts/door-map.mjs',
    'scripts/lib/gitPaths.mjs',
    'scripts/lib/context-attribution.mjs',
    'scripts/lib/context-attribution.json',
    'scripts/lib/root-cause-contract-helpers.mjs',
  ]) {
    assert.ok(realClosure.includes(dep), `missing transitive dependency: ${dep}`)
    assert.ok(dep in gateSupport, `gateSupport missing dependency: ${dep}`)
  }

  const overlay = armOverlay('A0')
  for (const dep of [
    'scripts/main-checkout-follow.mjs',
    'scripts/daily-radar-session.mjs',
    'scripts/eng-metrics.mjs',
    'scripts/root-cause-contracts.mjs',
    'scripts/lib/atomicFile.mjs',
    'scripts/lib/context-attribution.mjs',
    'scripts/lib/context-attribution.json',
    'scripts/lib/root-cause-contract-helpers.mjs',
  ]) {
    assert.ok(dep in overlay, `armOverlay missing transitive dependency: ${dep}`)
  }
  assert.ok('scripts/claude-hooks/self-check.sh' in overlay)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-closure-'))
  try {
    const put = (rel, content) => {
      const full = path.join(dir, rel)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, content)
    }
    put('scripts/a.mjs', "import './lib/b.mjs'\nimport '../outside.mjs'\n")
    put('scripts/lib/b.mjs', "export { val } from '../c.mjs'\nconst dyn = () => import('./d')\nconst cjs = require('./pkg')\nconst cfg = new URL('./meta.json', import.meta.url)\n")
    put('scripts/c.mjs', "import './a.mjs'\nexport const val = 1\n")
    put('scripts/lib/d.ts', 'export const d = 2\n')
    put('scripts/lib/pkg/index.js', 'module.exports = {}\n')
    put('scripts/lib/meta.json', '{}\n')
    put('outside.mjs', 'export const external = true\n')

    assert.deepEqual(collectLocalScriptClosure(dir, ['scripts/a.mjs']), [
      'scripts/a.mjs',
      'scripts/c.mjs',
      'scripts/lib/b.mjs',
      'scripts/lib/d.ts',
      'scripts/lib/meta.json',
      'scripts/lib/pkg/index.js',
    ])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('collectRelativeDeps supports runtimeOnly, includeEntry=false, and onMissing=throw for src trees', () => {
  const realDeps = collectRelativeDeps(root, ['src/workbench/preview/previewExportRequest.ts'], {
    allowedRoot: '',
    includeEntry: false,
    runtimeOnly: true,
    followDynamicAndAssets: false,
    onMissing: 'throw',
  })
  assert.ok(!realDeps.includes('src/workbench/preview/previewExportRequest.ts'))
  assert.ok(realDeps.includes('src/workbench/timeline/timelineMath.ts'))
  assert.ok(!realDeps.includes('src/workbench/export/exportApi.ts'))

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't-text-runtime-deps-'))
  try {
    const put = (rel, content) => {
      const full = path.join(dir, rel)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, content)
    }
    put('src/entry.ts', [
      "import type { OnlyType } from './typeOnly'",
      "import { type NamedTypeOnly } from './namedTypeOnly'",
      "export type { ReexportedType } from './exportTypeOnly'",
      "import { runtimeVal } from './runtimeDep'",
      "const dyn = () => import('./dynamicOnly')",
      'export { runtimeVal }',
    ].join('\n'))
    put('src/runtimeDep.ts', "import { type SubType } from './subTypeOnly'\nimport { leaf } from './leaf'\nexport const runtimeVal = leaf\n")
    put('src/leaf.ts', 'export const leaf = 1\n')
    for (const file of ['src/typeOnly.ts', 'src/namedTypeOnly.ts', 'src/exportTypeOnly.ts', 'src/dynamicOnly.ts', 'src/subTypeOnly.ts']) {
      put(file, 'export type Unused = string\nexport const x = 1\n')
    }

    assert.deepEqual(
      collectRelativeDeps(dir, ['src/entry.ts'], {
        allowedRoot: '',
        includeEntry: false,
        runtimeOnly: true,
        followDynamicAndAssets: false,
        onMissing: 'throw',
      }),
      ['src/leaf.ts', 'src/runtimeDep.ts'],
    )

    put('src/broken.ts', "import { missing } from './doesNotExist'\nexport const b = missing\n")
    assert.throws(
      () =>
        collectRelativeDeps(dir, ['src/broken.ts'], {
          allowedRoot: '',
          includeEntry: false,
          runtimeOnly: true,
          followDynamicAndAssets: false,
          onMissing: 'throw',
        }),
      /Missing relative import \.\/doesNotExist from src\/broken\.ts/,
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
