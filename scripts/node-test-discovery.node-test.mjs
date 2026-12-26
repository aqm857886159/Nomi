import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from './_test-temp.mjs'
import {
  collectContractsCoveredNodeTests,
  collectFullLaneCoveredNodeTests,
  discoverFullLaneRunnerNodeTests,
  EXCLUSIONS_FILE,
  nodeTestCoverageProblems,
  trackedNodeTests,
} from './node-test-discovery.mjs'

const root = path.resolve(import.meta.dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const trackedFiles = trackedNodeTests(root)
const exclusionsDoc = JSON.parse(read(EXCLUSIONS_FILE))
const fullLaneCoveredFiles = collectFullLaneCoveredNodeTests(root)
const real = { trackedFiles, fullLaneCoveredFiles, exclusionsDoc }
const target = 'evals/t-text/t-text.node-test.mjs'

function assertProblem(inputs, file) {
  const problems = nodeTestCoverageProblems(inputs)
  assert.ok(problems.some((problem) => problem.includes(file)), JSON.stringify(problems))
}

test('full 覆盖真实 Git 全集，少一份 t-text 必须点名', () => {
  assert.deepEqual(nodeTestCoverageProblems(real), [])
  const missing = new Set(fullLaneCoveredFiles)
  assert.ok(missing.delete(target))
  assertProblem({ ...real, fullLaneCoveredFiles: missing }, target)
})

test('runner 补齐 t-text 与 c0-r30，跳过已由脚本、官网、工作流和静态导入运行的文件', () => {
  const contracts = collectContractsCoveredNodeTests(root)
  const files = discoverFullLaneRunnerNodeTests(root)
  assert.deepEqual(files, [...new Set(files)].sort())
  assert.ok(files.includes(target))
  assert.ok(files.includes('tests/ux/g1/c0-r30.node-test.mjs'))
  for (const file of [
    'scripts/check-vocabularies.node-test.mjs',
    'scripts/marketing/docs-site.node-test.mjs',
    'docs/fixes/docs-autosync.node-test.mjs',
    'scripts/attention-cue/attention-cue.node-test.mjs',
    'tests/ux/g1/credential-precheck.node-test.mjs',
  ]) {
    assert.ok(contracts.has(file), file)
    assert.ok(!files.includes(file), file)
  }
})

test('沿静态导入传递到第三份测试，环、注释和动态导入不扩大覆盖', () => {
  const dir = makeTempDir('node-test-discovery-')
  fs.mkdirSync(path.join(dir, 'sub'))
  fs.writeFileSync(path.join(dir, 'a.node-test.mjs'), "import './sub/b.node-test.mjs'")
  fs.writeFileSync(path.join(dir, 'sub/b.node-test.mjs'), "import { x } from '../c.node-test.mjs'")
  fs.writeFileSync(path.join(dir, 'c.node-test.mjs'), [
    "import './a.node-test.mjs'",
    "// import './d.node-test.mjs'",
    "if (false) import('./d.node-test.mjs')",
  ].join('\n'))
  const covered = collectContractsCoveredNodeTests(dir, {
    trackedFiles: ['a.node-test.mjs', 'sub/b.node-test.mjs', 'c.node-test.mjs', 'd.node-test.mjs'],
    scripts: { 'gates:contracts': 'node --test a.node-test.mjs' },
    workflowYml: 'jobs: {}',
    siteSteps: [],
  })
  assert.deepEqual(covered, new Set(['a.node-test.mjs', 'sub/b.node-test.mjs', 'c.node-test.mjs']))
})

test('包脚本断线或工作流改到 focused，均不再计入 runner 覆盖', () => {
  const { scripts } = JSON.parse(read('package.json'))
  const workflowYml = read('.github/workflows/quality-gate.yml')
  for (const opts of [
    { scripts: { ...scripts, 'test:node-suites': 'pnpm run test:agent-runtime' } },
    { scripts: { ...scripts, 'test:node-suites': 'node ./scripts/run-node-test-suites.mjs --list' } },
    { workflowYml: workflowYml.replace('run: node ./scripts/run-node-test-suites.mjs', 'run: echo missing # node ./scripts/run-node-test-suites.mjs') },
    { workflowYml: workflowYml.replaceAll("unit == 'full'", "unit == 'focused'") },
  ]) {
    const covered = collectFullLaneCoveredNodeTests(root, opts)
    assert.ok(!covered.has(target))
    assertProblem({ ...real, fullLaneCoveredFiles: covered }, target)
  }
})

test('断线时仍保留可达子脚本的字面量和通配符，focused 不贡献覆盖', () => {
  const opts = {
    scripts: {
      'test:node-suites': 'pnpm run old',
      old: 'node --test ./a.node-test.mjs ./lib/*.node-test.mjs',
      'test:system:focused': 'node --test b.node-test.mjs',
      'ci:other': 'pnpm run sub',
      sub: 'node --test c.node-test.mjs',
    },
    workflowYml: `jobs:
  unit:
    steps:
      - run: pnpm run test:system:focused
      - run: pnpm run ci:other`,
    trackedFiles: ['a.node-test.mjs', 'lib/x.node-test.mjs', 'b.node-test.mjs', 'c.node-test.mjs'],
    siteSteps: [],
  }
  assert.deepEqual(collectFullLaneCoveredNodeTests(root, opts), new Set(['a.node-test.mjs', 'lib/x.node-test.mjs', 'c.node-test.mjs']))
})

const nowMs = Date.parse('2026-12-15T00:00:00Z')
const entry = { file: target, reason: '等待临时目录隔离修复后恢复并行运行', addedAt: '2026-12-14', reviewBy: '2026-12-25' }
const fixture = {
  nowMs,
  trackedFiles: [target],
  fullLaneCoveredFiles: new Set(),
  exclusionsDoc: { maxReviewDays: 10, exclusions: [entry] },
}

test('有效排除可到复查上限，runner 不再选中它', () => {
  assert.deepEqual(nodeTestCoverageProblems(fixture), [])
  assert.deepEqual(discoverFullLaneRunnerNodeTests(root, fixture), [])
})

test('排除项必须有充分理由、真实日历日期与未过期且有上限的复查日', () => {
  for (const change of [
    { reason: '' }, { reason: '  太短        ' }, { reason: 123 },
    { addedAt: undefined }, { addedAt: '2026-02-30' },
    { reviewBy: undefined }, { reviewBy: '2026-12-25T00:00:00Z' },
    { reviewBy: '2026-12-14' }, { reviewBy: '2026-12-15' }, { reviewBy: '2026-12-26' },
  ]) {
    const doc = { ...fixture.exclusionsDoc, exclusions: [{ ...entry, ...change }] }
    assertProblem({ ...fixture, exclusionsDoc: doc }, target)
  }
  assertProblem({ ...fixture, trackedFiles: [] }, target)
  assertProblem({ ...fixture, fullLaneCoveredFiles: [target] }, target)
})
