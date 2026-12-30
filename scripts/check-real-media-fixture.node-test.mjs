// check:real-media-fixture 的红证（R17：只验过绿的门岗不算门岗）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, scanSynthetic, SYNTHETIC_RULES } from './check-real-media-fixture.mjs'

const baseRegistry = () => ({
  mediaEnvVar: 'NOMI_REAL_MEDIA_DIR',
  assets: [{ id: 'v', kind: 'video', relativePath: 'a.mov', spec: {}, source: 's', whyThisOne: 'w' }],
  coverage: [
    { class: 'canvas-performance', test: 'tests/live.mjs', assets: ['v'], status: 'live' },
    { class: 'import', test: 'tests/live.mjs', assets: ['v'], status: 'live' },
    { class: 'export', test: 'tests/live.mjs', assets: ['v'], status: 'live' },
    { class: 'walkthrough', test: 'tests/live.mjs', assets: ['v'], status: 'live' },
  ],
  requiredClasses: ['canvas-performance', 'import', 'export', 'walkthrough'],
})

const liveTest = new Map([['tests/live.mjs', 'const dir = process.env.NOMI_REAL_MEDIA_DIR\n']])

const run = (over = {}) =>
  evaluate({
    registry: baseRegistry(),
    baseline: { entries: [] },
    synthetic: [],
    testFiles: liveTest,
    ...over,
  })

test('基线状态不红', () => {
  assert.equal(run().errors.length, 0)
})

test('某一类覆盖面被清空 → 红', () => {
  const registry = baseRegistry()
  registry.coverage = registry.coverage.filter((e) => e.class !== 'import')
  const { errors } = run({ registry })
  assert.match(errors.join('\n'), /覆盖面缺口：import/)
})

test('登记的 live 测试不存在 → 红', () => {
  const { errors } = run({ testFiles: new Map() })
  assert.match(errors.join('\n'), /登记的测试 tests\/live\.mjs 不存在/)
})

test('登记了却没真的读 env / 没用 helper → 红', () => {
  const { errors } = run({ testFiles: new Map([['tests/live.mjs', 'const x = 1\n']]) })
  assert.match(errors.join('\n'), /没读 NOMI_REAL_MEDIA_DIR|没有真的取真实素材/)
})

test('素材缺失时 skip 掉 → 红（登记即放绿正是这条规则要拦的）', () => {
  const { errors } = run({
    testFiles: new Map([['tests/live.mjs', 'if (!process.env.NOMI_REAL_MEDIA_DIR) test.skip("no media")\n']]),
  })
  assert.match(errors.join('\n'), /逃生口 test-skip/)
})

test('素材缺失时静默 exit(0) → 红', () => {
  const { errors } = run({
    testFiles: new Map([['tests/live.mjs', 'if (!process.env.NOMI_REAL_MEDIA_DIR) process.exit(0)\n']]),
  })
  assert.match(errors.join('\n'), /逃生口 silent-exit/)
})

test('登记欠账不能代替真实覆盖', () => {
  const registry = baseRegistry()
  registry.coverage[1].status = 'debt'
  assert.match(run({ registry }).errors.join('\n'), /import：status 只能是 live/)
})


test('新增一处合成素材构造 → 红（棘轮只减不增）', () => {
  const synthetic = [
    { identity: 'lavfi-source::tests/new.mjs::abc', rule: 'lavfi-source', file: 'tests/new.mjs', line: 3, hint: 'h' },
  ]
  const { errors } = run({ synthetic })
  assert.match(errors.join('\n'), /新增合成素材构造：tests\/new\.mjs:3/)
})

test('引用不存在的素材 id → 红', () => {
  const registry = baseRegistry()
  registry.coverage[0].assets = ['nope']
  const { errors } = run({ registry })
  assert.match(errors.join('\n'), /不存在的素材 id="nope"/)
})

test('扫描器认得出四种合成写法，且 file:line 点得对', () => {
  const sources = new Map([
    [
      'tests/ux/fixtures/x-perf-fixture.mjs',
      ["const a = 1", "'-f', 'lavfi',", "'-i', `testsrc2=size=10x10`,", 'imageWidth: 960,', "src: 'data:image/svg+xml,<svg/>'"].join('\n'),
    ],
  ])
  const found = scanSynthetic(sources)
  assert.equal(found.length, 4)
  assert.deepEqual(
    found.map((f) => `${f.rule}:${f.line}`).sort(),
    ['hardcoded-media-geometry:4', 'lavfi-source:2', 'svg-data-uri:5', 'synthetic-video-source:3'],
  )
  assert.equal(SYNTHETIC_RULES.every((r) => typeof r.hint === 'string' && r.hint.length > 0), true)
})

test('重复类和非必需类逐行验证，注释和字符串不算代码', () => {
  const registry = baseRegistry()
  const testFiles = new Map(liveTest)
  for (const [cls, file, code] of [
    ['import', 'a.mjs', '// requireRealMediaAssets()'],
    ['import', 'b.mjs', 'requireRealMediaAssets([]); process.exit ( 0 )'],
    ['extra', 'c.mjs', 'requireRealMediaAssets([]); test.skip("x")'],
    ['extra', 'd.mjs', 'requireRealMediaAssets([]) /* process.exit(0) */; "test.skip()"'],
  ]) {
    registry.coverage.push({ class: cls, test: file, status: 'live' })
    testFiles.set(file, code)
  }
  const { errors } = run({ registry, testFiles })
  assert.equal(errors.length, 3)
  assert.match(errors[0], /a[.]mjs 既没读/)
  assert.match(errors[1], /b[.]mjs 出现逃生口 silent-exit/)
  assert.match(errors[2], /c[.]mjs 出现逃生口 test-skip/)
})
