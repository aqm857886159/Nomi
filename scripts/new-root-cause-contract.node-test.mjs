import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
// 钉住脚手架与 validator 的咬合（2026-09-02）：buildSkeleton 的字段面必须和
// scripts/root-cause-contracts.mjs 的结构层要求一一对齐——validator 加了必填字段而骨架没跟上，
// 这里的「填完即绿」用例会当场红；骨架带着 TODO 想混过门，「未填必红」用例保证它混不过。
// 随 check:root-cause-contracts 一起跑（package.json 同一条 script）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { buildSkeleton, writeSkeleton } from './new-root-cause-contract.mjs'
import { CONTEXT_ATTRIBUTION_KINDS, CONTEXT_ATTRIBUTION_SINCE, validateRootCauseChange } from './root-cause-contracts.mjs'

const CONTRACT_FILE = 'docs/fixes/test-scaffold.root-cause.json'
const BOUNDARY = 'scripts/example-boundary.mjs'
const CLASS_TEST = 'tests/example/scaffold-class.test.mjs'
const SECOND_ENTRY = 'electron/example/other-entry.ts'

/** 把骨架的每个 TODO 换成一套自洽的具体值——模拟「用户按行内说明填完」。 */
function filledSkeleton() {
  const c = buildSkeleton('test-scaffold')
  const text = (value) => `已填：${value}`
  for (const key of ['problem_type', 'symptom', 'direct_cause', 'class_root', 'migration', 'generality_proof']) {
    c[key] = text(key)
  }
  for (const key of ['affected_population', 'entry_points', 'invariants', 'residual_risks']) {
    c[key] = [text(key)]
  }
  c.context = { kind: 'not-context-related' }
  c.invariant_owner_layer = { layer: BOUNDARY, tests: [CLASS_TEST] }
  c.detected_by = 'review'
  c.recurrence_check_on = '2027-01-14'
  c.doors = [{ kind: 'read', path: BOUNDARY, symbol: 'guard' }]
  c.door_reduction = { before: 1, after: 1 }
  c.scope_paths = ['scripts/']
  c.regression_tests = [CLASS_TEST]
  c.class_regression_tests = [CLASS_TEST]
  delete c.internal_only_reason
  c.external_sources = [
    { kind: 'source-code', url: 'https://example.com/upstream', checked_at: '2026-09-02', purpose: text('对账') },
  ]
  c.recurrence = { classification: 'recurring', reason: text('复发机制'), same_class_scan: ['scripts/foo.mjs:12'] }
  c.shared_boundaries = [{ path: BOUNDARY, symbol: 'guard()', responsibility: text('拦截') }]
  c.same_class_entry_points = [
    { path: BOUNDARY, entry_point: 'guard', disposition: 'enforced', evidence: text('证据一') },
    { path: SECOND_ENTRY, entry_point: 'other', disposition: 'not-affected', evidence: text('证据二') },
  ]
  c.prevention = {
    kind: 'static-gate',
    poka_yoke_tier: 'post-hoc-gate',
    why_not_impossible_by_construction: '跨语言 JSON 工件无法由 TS 编译器表达，必须在静态门岗层统一阻断。',
    enforcement_path: BOUNDARY,
    invariant: text('不变量'),
    failure_mode: text('报红方式'),
    exception_policy: 'none',
    strategy: text('策略'),
    artifacts: [BOUNDARY],
  }
  c.legacy_paths = { status: 'not-applicable', removed_paths: [], rationale: text('无旧可删') }
  c.dependency_lifecycle = { decision: 'not-applicable', rationale: text('无依赖决策'), exit_criteria: [] }
  return c
}

function validate(contract, file = CONTRACT_FILE) {
  return validateRootCauseChange({
    changedFiles: [BOUNDARY, CLASS_TEST, file],
    contracts: [{ ...contract, __file: file }],
    existingFiles: new Set([BOUNDARY, CLASS_TEST, SECOND_ENTRY, file]),
    fileContents: new Map([[BOUNDARY, 'export function guard() {}']]),
  })
}

test('未填的骨架不可能混过 validator（枚举位是非法 TODO，必红）', () => {
  const skeleton = buildSkeleton('test-scaffold')
  const result = validate(skeleton)
  assert.equal(result.ok, false)
  assert.match(result.errors.join(), /: context kind/)
  const { context } = skeleton
  assert.match(skeleton.detected_by, /^TODO/)
  assert.match(skeleton.recurrence_check_on, /^TODO/)
  assert.match(skeleton.invariant_owner_layer.layer, /^TODO/)
  for (const kind of CONTEXT_ATTRIBUTION_KINDS) assert.ok(context.kind.includes(kind))
  assert.match(context.kind, /not-context-related=未涉及上下文/)
})

test('生效日起填写两种归因均通过，删掉归因才失败', () => {
  const file = `docs/fixes/${CONTEXT_ATTRIBUTION_SINCE}-test-scaffold.root-cause.json`
  const contract = filledSkeleton()
  assert.deepEqual(validate(contract, file).errors, [])
  contract.context = {
    kind: 'stale-context',
    layer: 'C',
    source: '旧复盘',
    authoritative: '现行规则',
    evidence: '旧复盘仍指向已删除的检查脚本',
  }
  assert.deepEqual(validate(contract, file).errors, [])
  delete contract.context
  assert.match(validate(contract, file).errors.join(), /: context is required/)
})

test('按行内说明填完 TODO 后，recurring 合同（post-hoc-gate 与 impossible-by-construction 两档）均过 validator 结构层', () => {
  const result = validate(filledSkeleton())
  assert.deepEqual(result.errors, [])
  assert.equal(result.ok, true)

  const sourceFixed = filledSkeleton()
  sourceFixed.prevention = {
    ...sourceFixed.prevention,
    kind: 'centralized-boundary',
    poka_yoke_tier: 'impossible-by-construction',
    source_mechanism: 'shared-core',
  }
  delete sourceFixed.prevention.why_not_impossible_by_construction
  const sourceResult = validate(sourceFixed)
  assert.deepEqual(sourceResult.errors, [])
  assert.equal(sourceResult.ok, true)
})

test('降档为 one_off（删 prevention）同样过结构层', () => {
  const contract = filledSkeleton()
  contract.recurrence.classification = 'one_off'
  delete contract.prevention
  const result = validate(contract)
  assert.deepEqual(result.errors, [])
  assert.equal(result.ok, true)
})

test('结构变更骨架包含路径、行为保持和验证局限证据，而不带 corrective fiction', () => {
  const contract = buildSkeleton('test-structural', undefined, 'structural')
  assert.equal(contract.change_kind, 'structural')
  assert.equal(contract.context, undefined)
  assert.deepEqual(Object.keys(contract.structural_evidence), [
    'affected_paths',
    'preserved_exports',
    'behavior_preservation',
    'verification_limits',
  ])
  assert.equal(Array.isArray(contract.structural_evidence.affected_paths), true)
  assert.equal(Array.isArray(contract.structural_evidence.preserved_exports), true)
  assert.match(contract.structural_evidence.behavior_preservation, /^TODO:/)
  assert.match(contract.structural_evidence.verification_limits, /^TODO:/)
  for (const key of ['problem_type', 'symptom', 'direct_cause', 'class_root', 'migration', 'generality_proof', 'recurrence', 'prevention', 'shared_boundaries', 'same_class_entry_points']) {
    assert.equal(contract[key], undefined, `structural 骨架不应要求 corrective 字段：${key}`)
  }
})

test('writeSkeleton 落盘为合法 JSON、拒绝覆盖、拒绝越界 id', () => {
  const dir = makeTempDir('nomi-contract-scaffold-')
  try {
    const target = writeSkeleton('2026-09-02-demo', dir)
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8'))
    assert.equal(parsed.schema_version, 3)
    assert.equal(parsed.id, '2026-09-02-demo')
    assert.throws(() => writeSkeleton('2026-09-02-demo', dir), /已存在/)
    assert.throws(() => writeSkeleton('../escape', dir), /非法 id/)
  } finally {
    cleanupTestTemp(dir)
  }
})
