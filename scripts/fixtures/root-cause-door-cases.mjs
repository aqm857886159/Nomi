import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { gitPaths } from '../lib/gitPaths.mjs'
import { validateRootCauseChange } from '../root-cause-contracts.mjs'
import { completeContract } from './root-cause-contract.mjs'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

// —— invariant_owner_layer（2026-09-07 起必填）——
// 加它的理由：合同已经逼你写清 symptom / direct_cause / class_root / prevention，却**没有一处**
// 逼你说出「这条不变量从此归谁守、那一层有没有测试」。于是「修在最早共享边界」经常落成
// 一处补丁 + 一句无主的承诺。填 none 是允许的诚实答案，代价是必须附结构工单。
const DATED_FILE = 'docs/fixes/2026-09-08-fixture.root-cause.json'
const datedFiles = new Set([
  DATED_FILE,
  'electron/catalog/assetLocalization.ts',
  'electron/catalog/assetLocalization.test.ts',
  'docs/plan/2026-09-08-owner.md',
])

function validateDated(ownerLayer) {
  const contract = { ...completeContract, __file: DATED_FILE }
  if (ownerLayer === undefined) delete contract.invariant_owner_layer
  else contract.invariant_owner_layer = ownerLayer
  return validateRootCauseChange({
    changedFiles: [DATED_FILE, 'electron/catalog/assetLocalization.ts', 'electron/catalog/assetLocalization.test.ts'],
    contracts: [contract],
    existingFiles: datedFiles,
  })
}

test('invariant_owner_layer: 阈值之后的合同缺这一节就红', () => {
  const result = validateDated(undefined)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /invariant_owner_layer is required/)
})

test('invariant_owner_layer: 指名了归属层且那层有真实测试 → 绿', () => {
  const result = validateDated({
    layer: 'electron/catalog/assetLocalization.ts',
    tests: ['electron/catalog/assetLocalization.test.ts'],
  })
  assert.equal(result.ok, true, result.errors.join('\n'))
})

test('invariant_owner_layer: 填 none 或那层没测试，都必须附一份存在的结构工单', () => {
  const noneWithoutTicket = validateDated({ layer: 'none', tests: [] })
  assert.match(noneWithoutTicket.errors.join('\n'), /requires structural_ticket/)

  const noTestsWithoutTicket = validateDated({ layer: 'electron/catalog/assetLocalization.ts', tests: [] })
  assert.match(noTestsWithoutTicket.errors.join('\n'), /requires structural_ticket/)

  const ghostTicket = validateDated({ layer: 'none', tests: [], structural_ticket: 'docs/plan/ghost.md' })
  assert.match(ghostTicket.errors.join('\n'), /structural_ticket does not exist/)

  const good = validateDated({ layer: 'none', tests: [], structural_ticket: 'docs/plan/2026-09-08-owner.md' })
  assert.equal(good.ok, true, good.errors.join('\n'))
})

test('invariant_owner_layer: 归属层不存在、测试不是测试文件，都红', () => {
  const ghostLayer = validateDated({
    layer: 'electron/ghost.ts',
    tests: ['electron/catalog/assetLocalization.test.ts'],
  })
  assert.match(ghostLayer.errors.join('\n'), /invariant_owner_layer\.layer does not exist/)

  const notATest = validateDated({
    layer: 'electron/catalog/assetLocalization.ts',
    tests: ['electron/catalog/assetLocalization.ts'],
  })
  assert.match(notATest.errors.join('\n'), /is not a test file/)
})

test('invariant_owner_layer: 阈值之前 / 没有日期前缀的合同不追溯', () => {
  const legacyDated = { ...completeContract, __file: 'docs/fixes/2026-09-06-fixture.root-cause.json' }
  delete legacyDated.invariant_owner_layer
  const older = validateRootCauseChange({
    changedFiles: [
      'docs/fixes/2026-09-06-fixture.root-cause.json',
      'electron/catalog/assetLocalization.ts',
      'electron/catalog/assetLocalization.test.ts',
    ],
    contracts: [legacyDated],
    existingFiles: new Set([
      'docs/fixes/2026-09-06-fixture.root-cause.json',
      'electron/catalog/assetLocalization.ts',
      'electron/catalog/assetLocalization.test.ts',
    ]),
  })
  assert.equal(older.ok, true, older.errors.join('\n'))
})

// A relocation is both removal of the legacy path and addition of the new owner.
test('rename evidence: the checker inventory includes both endpoints', () => {
  const cwd = makeTempDir('nomi-contract-rename-')
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' })
  try {
    git('init')
    fs.writeFileSync(path.join(cwd, 'legacy.ts'), 'export const value = 1;\n')
    git('add', 'legacy.ts')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture')
    git('mv', 'legacy.ts', 'shared.ts')
    const checker = fs.readFileSync(path.join(repoRoot, 'scripts/check-root-cause-contracts.mjs'), 'utf8')
    assert.match(checker, /gitPaths\(\["diff", "--no-renames", "--name-only", baseRef/)
    assert.deepEqual(gitPaths(['diff', '--no-renames', '--name-only', 'HEAD', '--'], { cwd }).sort(), [
      'legacy.ts',
      'shared.ts',
    ])
  } finally {
    cleanupTestTemp(cwd)
  }
})

// —— doors / door_reduction（2026-09-11 起必填，R21「数门」）——
// 加它的理由：合同已经逼你写 class_root 和 same_class_entry_points，但那两项都是**叙述**——
// 作者说他扫过了，门岗只能核对格式。2026-09-11 一天三簇 bug 是同一个形状：不变量只在一扇门上
// 实现，另一个入口绕过去。门表把「扫过了」变成机器可核对的东西（身份 = path + symbol，
// **不含行号**：09-18 之前钉着行号，长出一族「门表的行号跟上 xxx」提交却从没发现过真的门增删）；
// door_reduction 问第二件事：
// 数完之后你把门合并了没有——允许不减，不允许无声地不减。
const DOOR_FILE = 'docs/fixes/2026-09-11-doors-fixture.root-cause.json'
const DOOR_OWNER = 'electron/catalog/assetLocalization.ts'
const DOOR_SECOND = 'electron/catalog/assetUploadStrategy.ts'
const doorSources = new Map([
  [DOOR_OWNER, ['// header', 'export function localizeAssetsForVendor() {}', 'const unrelated = 1;'].join('\n')],
  [
    DOOR_SECOND,
    ["import { localizeAssetsForVendor } from './assetLocalization';", 'localizeAssetsForVendor();'].join('\n'),
  ],
])
// `@generated` 纯数据文件与「生成出来的代码」——前者免门，后者照常要门（2026-09-18）。
const DOOR_GENERATED_DATA = 'electron/catalog/assetLocalizationTable.generated.ts'
const DOOR_GENERATED_CODE = 'electron/catalog/assetLocalizationHelpers.generated.ts'
doorSources.set(
  DOOR_GENERATED_DATA,
  ['/** @generated by scripts/gen.mjs — do not edit. */', 'export const TABLE = { a: 1, b: 2 } as const;'].join('\n'),
)
doorSources.set(
  DOOR_GENERATED_CODE,
  ['/** @generated by scripts/gen.mjs — do not edit. */', 'export function localize(value) { return value; }'].join(
    '\n',
  ),
)
const doorFiles = new Set([
  DOOR_FILE,
  DOOR_OWNER,
  DOOR_SECOND,
  'electron/catalog/assetLocalization.test.ts',
  DOOR_GENERATED_DATA,
  DOOR_GENERATED_CODE,
])

function validateDoors({ doors, doorReduction, changedFiles, legacyPaths, fileContents } = {}) {
  const contract = {
    ...completeContract,
    __file: DOOR_FILE,
    scope_paths: ['electron/catalog/'],
    invariant_owner_layer: { layer: DOOR_OWNER, tests: ['electron/catalog/assetLocalization.test.ts'] },
  }
  if (legacyPaths !== undefined) contract.legacy_paths = legacyPaths
  if (doors !== undefined) contract.doors = doors
  if (doorReduction !== undefined) contract.door_reduction = doorReduction
  return validateRootCauseChange({
    changedFiles: changedFiles ?? [DOOR_FILE, DOOR_OWNER, 'electron/catalog/assetLocalization.test.ts'],
    contracts: [contract],
    existingFiles: doorFiles,
    // 门表校验读的是**生产文件的正文**，所以「门没了」「行号漂了」这两条要换一份正文来验。
    fileContents: fileContents ?? doorSources,
  })
}

/** 换掉某个生产文件的正文，其余照旧。 */
function sourcesWith(file, lines) {
  return new Map(doorSources).set(file, lines.join('\n'))
}

const ownerDoor = { kind: 'write', path: DOOR_OWNER, symbol: 'localizeAssetsForVendor' }
const secondDoor = { kind: 'write', path: DOOR_SECOND, symbol: 'localizeAssetsForVendor' }

test('doors: 阈值之后的合同不带门表就红（先验它会红）', () => {
  const result = validateDoors({ doorReduction: { before: 1, after: 1 } })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /doors is required/)
  assert.match(result.errors.join('\n'), /door-map\.mjs/)
})

test('doors: 数完门、门表解析得到、改的生产文件都在门表里 → 绿', () => {
  const result = validateDoors({ doors: [ownerDoor], doorReduction: { before: 2, after: 1 } })
  assert.equal(result.ok, true, result.errors.join('\n'))
})

test('doors: 文件里已经没有那个符号 = 门没了，红（删一扇门必红）', () => {
  // 阳性对照：把那扇门从**生产代码**里删掉（文件还在，只是不再提到这个符号）。
  // 这是「只在门的集合变化时红」的唯一判据——它绿了，门表就等于没有。
  const gone = validateDoors({
    doors: [ownerDoor],
    doorReduction: { before: 1, after: 1 },
    fileContents: sourcesWith(DOOR_OWNER, ['// header', 'export function somethingElse() {}', 'const unrelated = 1;']),
  })
  assert.equal(gone.ok, false)
  assert.match(gone.errors.join('\n'), /door does not resolve/)

  const ghost = validateDoors({
    doors: [{ ...ownerDoor, path: 'electron/catalog/ghost.ts' }],
    doorReduction: { before: 1, after: 1 },
  })
  assert.match(ghost.errors.join('\n'), /door path does not exist/)

  const malformed = validateDoors({
    doors: [{ kind: 'mutate', path: DOOR_OWNER, symbol: 'x' }],
    doorReduction: { before: 1, after: 1 },
  })
  assert.match(malformed.errors.join('\n'), /requires kind "write" or "read"/)
})

test('doors: 只有行号漂了（没增没减门）→ 绿；而钉行号的旧形状门表 → 红', () => {
  // 上面那条的反面：同一份门表，生产文件在门的**上方**插了十行注释。
  // 旧判据（path:line 那一行必须提到 symbol）在这里必红——正是「行号跟上」那族提交的来源。
  const drifted = validateDoors({
    doors: [ownerDoor],
    doorReduction: { before: 1, after: 1 },
    fileContents: sourcesWith(DOOR_OWNER, [
      ...Array(10).fill('// 新写的一段抬头注释'),
      'export function localizeAssetsForVendor() {}',
      'const unrelated = 1;',
    ]),
  })
  assert.equal(drifted.ok, true, drifted.errors.join('\n'))

  // 旧形状不许留着（P1：两套身份并存就是「行号跟上」会复活的地方）。
  const pinned = validateDoors({ doors: [{ ...ownerDoor, line: 2 }], doorReduction: { before: 1, after: 1 } })
  assert.equal(pinned.ok, false)
  assert.match(pinned.errors.join('\n'), /must not carry a line number/)
})

test('doors: 同一个文件里调三次仍是一扇门；门表里写两条重复的 = 手改过，红', () => {
  const duplicated = validateDoors({
    doors: [ownerDoor, { ...ownerDoor }],
    doorReduction: { before: 2, after: 2, why_not: '两条其实是同一扇门' },
  })
  assert.equal(duplicated.ok, false)
  assert.match(duplicated.errors.join('\n'), /duplicate door/)
})

test('doors: 删掉的生产文件不可能再有门；在 legacy_paths.removed_paths 声明了就不算漏数，没声明照样红', () => {
  const deleted = 'electron/catalog/retiredFallback.ts'
  const undeclared = validateDoors({
    doors: [ownerDoor],
    doorReduction: { before: 2, after: 1 },
    changedFiles: [DOOR_FILE, DOOR_OWNER, deleted, 'electron/catalog/assetLocalization.test.ts'],
  })
  assert.match(undeclared.errors.join('\n'), new RegExp(`changed production file is not in the door map: ${deleted}`))

  const declared = validateDoors({
    doors: [ownerDoor],
    doorReduction: { before: 2, after: 1 },
    changedFiles: [DOOR_FILE, DOOR_OWNER, deleted, 'electron/catalog/assetLocalization.test.ts'],
    legacyPaths: {
      status: 'removed',
      removed_paths: [deleted],
      rationale: 'The fallback owner was deleted with its last reader.',
    },
  })
  assert.equal(declared.ok, true, declared.errors.join('\n'))
})

test('doors: 改了门表之外的生产文件 = 门没数全，红', () => {
  const result = validateDoors({
    doors: [ownerDoor],
    doorReduction: { before: 1, after: 1 },
    changedFiles: [DOOR_FILE, DOOR_OWNER, DOOR_SECOND, 'electron/catalog/assetLocalization.test.ts'],
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), new RegExp(`changed production file is not in the door map: ${DOOR_SECOND}`))
})

test('door_reduction: after 必须等于门表长度；≥2 扇一扇没减必须写 why_not', () => {
  const missing = validateDoors({ doors: [ownerDoor] })
  assert.match(missing.errors.join('\n'), /door_reduction requires integer before\/after/)

  const mismatched = validateDoors({
    doors: [ownerDoor],
    doorReduction: { before: 3, after: 3, why_not: '各自必须存在' },
  })
  assert.match(mismatched.errors.join('\n'), /must equal doors\.length/)

  const unreducedSilently = validateDoors({
    doors: [ownerDoor, secondDoor],
    doorReduction: { before: 2, after: 2 },
    changedFiles: [DOOR_FILE, DOOR_OWNER, DOOR_SECOND, 'electron/catalog/assetLocalization.test.ts'],
  })
  assert.match(unreducedSilently.errors.join('\n'), /door_reduction\.why_not is required/)

  const unreducedExplained = validateDoors({
    doors: [ownerDoor, secondDoor],
    doorReduction: { before: 2, after: 2, why_not: '两个入口分属不同进程，合并需要先建中立契约层' },
    changedFiles: [DOOR_FILE, DOOR_OWNER, DOOR_SECOND, 'electron/catalog/assetLocalization.test.ts'],
  })
  assert.equal(unreducedExplained.ok, true, unreducedExplained.errors.join('\n'))
})

test('doors: 阈值之前的合同不追溯（棘轮按日期，不是并行版本）', () => {
  const older = {
    ...completeContract,
    __file: 'docs/fixes/2026-09-10-fixture.root-cause.json',
    invariant_owner_layer: { layer: DOOR_OWNER, tests: ['electron/catalog/assetLocalization.test.ts'] },
  }
  const result = validateRootCauseChange({
    changedFiles: [
      'docs/fixes/2026-09-10-fixture.root-cause.json',
      DOOR_OWNER,
      'electron/catalog/assetLocalization.test.ts',
    ],
    contracts: [older],
    existingFiles: doorFiles,
  })
  assert.equal(result.ok, true, result.errors.join('\n'))
})

// —— `@generated` 纯数据文件免门（2026-09-18，Higgsfield lane 挖出的 catch-22）——
// 一份机器生成的纯数据表住在 door root 下、又在 scope 里，于是两头不是人：不在 scope 算
// scope 画小了，在 scope 又被当成「改了门表之外的文件」——而纯数据文件**不可能有门**。
// 过去只能手写一条假门糊过去，那比没门岗更糟：门表从此不可信。
test('@generated 纯数据文件不算「门表之外的改动」', () => {
  const result = validateDoors({
    doors: [{ kind: 'write', path: DOOR_OWNER, symbol: 'localizeAssetsForVendor' }],
    doorReduction: { before: 1, after: 1 },
    changedFiles: [DOOR_FILE, DOOR_OWNER, DOOR_GENERATED_DATA, 'electron/catalog/assetLocalization.test.ts'],
  })
  assert.doesNotMatch(result.errors.join('\n'), new RegExp(`not in the door map: ${DOOR_GENERATED_DATA}`))
})

test('只有 @generated 标记但含可执行声明的（生成出来的代码）照常要门表', () => {
  const result = validateDoors({
    doors: [{ kind: 'write', path: DOOR_OWNER, symbol: 'localizeAssetsForVendor' }],
    doorReduction: { before: 1, after: 1 },
    changedFiles: [DOOR_FILE, DOOR_OWNER, DOOR_GENERATED_CODE, 'electron/catalog/assetLocalization.test.ts'],
  })
  assert.match(result.errors.join('\n'), new RegExp(`not in the door map: ${DOOR_GENERATED_CODE}`))
})

// —— rewrite_decision（R21.2，2026-10-02 起与症状聚类合并）——
// 同一层被反复修时，合同写明「补 / 重写 / 删」并给出特征测试；选重写时那份测试必须在本次 diff 里。
const LEGACY_TEST = 'electron/catalog/legacyBehaviour.test.ts'
const OWNER_LAYER = {
  layer: 'electron/catalog/assetLocalization.ts',
  tests: ['electron/catalog/assetLocalization.test.ts'],
}

function validateWithDecision(decision, changedExtra = []) {
  const contract = { ...completeContract, __file: DATED_FILE, invariant_owner_layer: OWNER_LAYER }
  if (decision !== undefined) contract.rewrite_decision = decision
  return validateRootCauseChange({
    changedFiles: [
      DATED_FILE,
      'electron/catalog/assetLocalization.ts',
      'electron/catalog/assetLocalization.test.ts',
      ...changedExtra,
    ],
    contracts: [contract],
    existingFiles: new Set([...datedFiles, LEGACY_TEST]),
  })
}

test('rewrite_decision: 不写不报错（它只在同一层被反复修时由症状聚类门岗要求）', () => {
  const result = validateWithDecision(undefined)
  assert.equal(result.ok, true, result.errors.join('\n'))
})

test('rewrite_decision: 选项只能是 patch / rewrite / delete', () => {
  const result = validateWithDecision({
    decision: 'maybe',
    characterization_test: 'electron/catalog/assetLocalization.test.ts',
  })
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /rewrite_decision\.decision must be one of/)
})

test('rewrite_decision: 特征测试必须是存在的测试文件', () => {
  const notTest = validateWithDecision({
    decision: 'patch',
    characterization_test: 'electron/catalog/assetLocalization.ts',
  })
  assert.match(notTest.errors.join('\n'), /characterization_test must be a test file path/)
  const ghost = validateWithDecision({ decision: 'patch', characterization_test: 'electron/catalog/ghost.test.ts' })
  assert.match(ghost.errors.join('\n'), /characterization_test does not exist/)
})

test('rewrite_decision: 补 / 删 → 测试存在即可；重写 → 那份测试必须在本次 diff 里', () => {
  const characterization = LEGACY_TEST
  assert.equal(validateWithDecision({ decision: 'patch', characterization_test: characterization }).ok, true)
  assert.equal(validateWithDecision({ decision: 'delete', characterization_test: characterization }).ok, true)

  const untouched = validateWithDecision({ decision: 'rewrite', characterization_test: characterization })
  assert.equal(untouched.ok, false)
  assert.match(untouched.errors.join('\n'), /a rewrite must add or change its characterization test in this diff/)

  const touched = validateWithDecision({ decision: 'rewrite', characterization_test: characterization }, [
    characterization,
  ])
  assert.equal(touched.ok, true, touched.errors.join('\n'))
})
