import path from 'node:path'

import { CONTEXT_ATTRIBUTION_SINCE, validateContextAttribution } from './lib/context-attribution.mjs'
import {
  DOOR_MAP_SINCE,
  INVARIANT_OWNER_LAYER_SINCE,
  RECURRENCE_FIELDS_SINCE,
  contractFileDate,
  fileExists,
  isHighRiskProductionFile,
  isTestFile,
  nonEmptyText,
  nonEmptyTextArray,
  normalized,
  pathExists,
  pathIsInScope,
  record,
  scopeCovers,
  validateDetectionFields,
  validateDoorMap,
  validateInvariantOwnerLayer,
  validateStructuralContract,
} from './lib/root-cause-contract-helpers.mjs'

export {
  CONTEXT_ATTRIBUTION_SINCE,
  CONTEXT_ATTRIBUTION_KINDS,
  CONTEXT_ATTRIBUTION_LABELS,
  CONTEXT_LAYERS,
  validateContextAttribution,
  normalizeContextAttribution,
} from './lib/context-attribution.mjs'
export {
  DETECTED_BY,
  DOOR_MAP_SINCE,
  INVARIANT_OWNER_LAYER_SINCE,
  RECURRENCE_FIELDS_SINCE,
  isHighRiskProductionFile,
} from './lib/root-cause-contract-helpers.mjs'

export const ROOT_CAUSE_CONTRACT_SCHEMA_VERSION = 3

/**
 * Poka-Yoke（Impossible by Construction，规则 P0「只写我们独有的，源头无错优先」）判据起点（2026-11-29 起新合同强制必填；
 * 任何显式携带 poka_yoke_tier / source_mechanism / why_not_impossible_by_construction 的合同即刻校验）。
 * 彻底区分「源头结构不可发生（删分叉路径 / TS 类型或 Schema 物理不可表达 / 共用唯一解析核）」与「事后扫描拦截」，
 * 并对「只写文字/规则文档充当防线」或「事后门岗未说明为何不能在源头消灭错误路径」直接硬红阻断。
 */
export const POKA_YOKE_SINCE = '2026-11-29'
export const POKA_YOKE_TIERS = ['impossible-by-construction', 'post-hoc-gate']
export const POKA_YOKE_SOURCE_MECHANISMS = ['route-deletion', 'type-or-schema', 'shared-core']

const POST_HOC_ONLY_PREVENTION_KINDS = new Set(['static-gate', 'runtime-assertion'])
const PROSE_OR_POLICY_ONLY_PATH = /^(?:CLAUDE|AGENTS)\.md$|^docs\/|\.md$|^\.(?:agents|claude|Codex)\//i
const PLACEHOLDER_MARKER = /\b(?:TODO|TBD|FIXME)\b/i

const PREVENTION_KINDS = new Set([
  'centralized-boundary',
  'schema-validation',
  'type-system',
  'runtime-assertion',
  'static-gate',
  'migration',
  'dependency-upgrade',
])
const ENTRY_POINT_DISPOSITIONS = new Set(['enforced', 'not-affected'])
const DEPENDENCY_DECISIONS = new Set(['not-applicable', 'upgrade-now', 'retain-with-exit'])
const RECURRENCE_CLASSIFICATIONS = new Set(['one_off', 'recurring'])
const CHANGE_KINDS = new Set(['corrective', 'structural'])

function isProseOrPolicyOnlyPath(file) {
  return PROSE_OR_POLICY_ONLY_PATH.test(normalized(file))
}

function isStructuralPreventionArtifact(file) {
  const name = normalized(file)
  return !isTestFile(name) && !isProseOrPolicyOnlyPath(name)
}

function validatePokaYokePrevention(contract, prevention, label, fileDate) {
  const errors = []
  if (isProseOrPolicyOnlyPath(prevention.enforcement_path)) {
    errors.push(
      `${label}: prevention enforcement_path cannot be prose, rule docs, or skill markdown (${prevention.enforcement_path}); enforce in code, schema, shared core, or executable gate`,
    )
  }
  if (
    [prevention.invariant, prevention.failure_mode, prevention.strategy].some((text) =>
      PLACEHOLDER_MARKER.test(String(text || '')),
    )
  ) {
    errors.push(`${label}: recurring prevention fields must not contain TODO/TBD/FIXME placeholders`)
  }

  const hasPokaYokeFields =
    prevention.poka_yoke_tier !== undefined ||
    prevention.source_mechanism !== undefined ||
    prevention.why_not_impossible_by_construction !== undefined
  const requiresPokaYoke = Boolean(fileDate && fileDate >= POKA_YOKE_SINCE) || hasPokaYokeFields
  if (!requiresPokaYoke) return errors

  if (!POKA_YOKE_TIERS.includes(prevention.poka_yoke_tier)) {
    errors.push(
      `${label}: prevention.poka_yoke_tier is required and must be one of ${POKA_YOKE_TIERS.join(' | ')} (distinguish impossible-by-construction at source from post-hoc-gate scanning)`,
    )
    return errors
  }

  if (prevention.poka_yoke_tier === 'impossible-by-construction') {
    if (POST_HOC_ONLY_PREVENTION_KINDS.has(prevention.kind)) {
      errors.push(
        `${label}: prevention.poka_yoke_tier "impossible-by-construction" cannot use post-hoc kind "${prevention.kind}"; either enforce via type-system/schema-validation/centralized-boundary or declare "post-hoc-gate" with why_not_impossible_by_construction`,
      )
    }
    if (!POKA_YOKE_SOURCE_MECHANISMS.includes(prevention.source_mechanism)) {
      errors.push(
        `${label}: impossible-by-construction prevention requires source_mechanism (${POKA_YOKE_SOURCE_MECHANISMS.join(' | ')})`,
      )
    } else if (prevention.source_mechanism === 'route-deletion') {
      const removedLegacy =
        contract?.legacy_paths?.status === 'removed' && nonEmptyTextArray(contract?.legacy_paths?.removed_paths)
      const reducedDoors =
        Number.isInteger(contract?.door_reduction?.before) &&
        Number.isInteger(contract?.door_reduction?.after) &&
        contract.door_reduction.after < contract.door_reduction.before
      if (!removedLegacy && !reducedDoors) {
        errors.push(
          `${label}: source_mechanism "route-deletion" requires concrete deletion evidence (legacy_paths.status === "removed" or door_reduction.after < door_reduction.before)`,
        )
      }
    }
    if (prevention.why_not_impossible_by_construction !== undefined) {
      errors.push(`${label}: impossible-by-construction prevention must omit why_not_impossible_by_construction`)
    }
    return errors
  }

  if (prevention.source_mechanism !== undefined) {
    errors.push(`${label}: post-hoc-gate prevention must omit source_mechanism`)
  }
  const rationale = prevention.why_not_impossible_by_construction
  if (!nonEmptyText(rationale) || rationale.trim().length < 16 || PLACEHOLDER_MARKER.test(rationale)) {
    errors.push(
      `${label}: post-hoc-gate prevention requires substantive why_not_impossible_by_construction (>=16 chars, no TODO) explaining why types, schemas, route deletion, or a shared core cannot eliminate the error path at source`,
    )
  }
  return errors
}

function validateRecurringContract(contract, changed, existingFiles, label, fileDate = null) {
  const errors = []
  const scopePaths = Array.isArray(contract?.scope_paths) ? contract.scope_paths : []
  const regressionTests = Array.isArray(contract?.regression_tests) ? contract.regression_tests : []

  if (!nonEmptyText(contract?.generality_proof)) {
    errors.push(`${label}: generality_proof is required`)
  }

  const boundaries = Array.isArray(contract?.shared_boundaries) ? contract.shared_boundaries : []
  if (boundaries.length === 0) {
    errors.push(`${label}: shared_boundaries must identify at least one production enforcement boundary`)
  }
  for (const boundary of boundaries) {
    if (
      !record(boundary) ||
      !nonEmptyText(boundary.path) ||
      !nonEmptyText(boundary.symbol) ||
      !nonEmptyText(boundary.responsibility)
    ) {
      errors.push(`${label}: every shared_boundaries entry requires path, symbol, and responsibility`)
      continue
    }
    if (!pathExists(boundary.path, existingFiles))
      errors.push(`${label}: shared boundary does not exist: ${boundary.path}`)
    if (!pathIsInScope(boundary.path, scopePaths))
      errors.push(`${label}: shared boundary is not covered by scope_paths: ${boundary.path}`)
  }

  const equivalentEntries = Array.isArray(contract?.same_class_entry_points) ? contract.same_class_entry_points : []
  if (equivalentEntries.length < 2) {
    errors.push(`${label}: same_class_entry_points must contain at least two independently checked entries`)
  }
  const entryIdentities = new Set()
  let enforcedEntryCount = 0
  for (const entry of equivalentEntries) {
    if (
      !record(entry) ||
      !nonEmptyText(entry.path) ||
      !nonEmptyText(entry.entry_point) ||
      !ENTRY_POINT_DISPOSITIONS.has(entry.disposition) ||
      !nonEmptyText(entry.evidence)
    ) {
      errors.push(
        `${label}: every same_class_entry_points entry requires path, entry_point, enforced/not-affected disposition, and evidence`,
      )
      continue
    }
    if (!pathExists(entry.path, existingFiles))
      errors.push(`${label}: same-class entry path does not exist: ${entry.path}`)
    if (entry.disposition === 'enforced') enforcedEntryCount += 1
    const identity = `${normalized(entry.path)}#${entry.entry_point.trim()}`
    if (entryIdentities.has(identity)) errors.push(`${label}: duplicate same-class entry point: ${identity}`)
    entryIdentities.add(identity)
  }
  if (equivalentEntries.length > 0 && enforcedEntryCount === 0) {
    errors.push(`${label}: same_class_entry_points must include at least one enforced entry`)
  }

  const prevention = contract?.prevention
  if (
    !record(prevention) ||
    !PREVENTION_KINDS.has(prevention.kind) ||
    !nonEmptyText(prevention.enforcement_path) ||
    !nonEmptyText(prevention.invariant) ||
    !nonEmptyText(prevention.failure_mode) ||
    prevention.exception_policy !== 'none' ||
    !nonEmptyText(prevention.strategy) ||
    !nonEmptyTextArray(prevention.artifacts)
  ) {
    errors.push(
      `${label}: recurring prevention requires kind, enforcement_path, invariant, failure_mode, exception_policy "none", strategy, and artifacts`,
    )
  } else {
    if (!pathExists(prevention.enforcement_path, existingFiles)) {
      errors.push(`${label}: prevention enforcement_path does not exist: ${prevention.enforcement_path}`)
    }
    if (!changed.has(normalized(prevention.enforcement_path))) {
      errors.push(`${label}: prevention enforcement_path was not changed in this diff: ${prevention.enforcement_path}`)
    }
    if (
      !boundaries.some(
        (boundary) => record(boundary) && normalized(boundary.path) === normalized(prevention.enforcement_path),
      )
    ) {
      errors.push(`${label}: prevention enforcement_path must be one of shared_boundaries`)
    }
    const artifacts = prevention.artifacts.map(normalized)
    for (const artifact of artifacts) {
      if (!changed.has(artifact)) errors.push(`${label}: prevention artifact was not changed in this diff: ${artifact}`)
    }
    if (!artifacts.includes(normalized(prevention.enforcement_path))) {
      errors.push(`${label}: prevention artifacts must include enforcement_path`)
    }
    if (!artifacts.some(isStructuralPreventionArtifact)) {
      errors.push(`${label}: recurring repairs require changed structural prevention, not only tests or documentation`)
    }
    errors.push(...validatePokaYokePrevention(contract, prevention, label, fileDate))
  }

  const classTests = Array.isArray(contract?.class_regression_tests) ? contract.class_regression_tests : []
  if (!nonEmptyTextArray(classTests)) {
    errors.push(`${label}: class_regression_tests must be a non-empty string array`)
  }
  for (const testFile of classTests) {
    const clean = normalized(testFile)
    if (!regressionTests.some((candidate) => normalized(candidate) === clean)) {
      errors.push(`${label}: class regression test is not listed in regression_tests: ${testFile}`)
    }
    if (!changed.has(clean)) errors.push(`${label}: class regression test was not changed in this diff: ${testFile}`)
  }

  const legacy = contract?.legacy_paths
  if (
    !record(legacy) ||
    !['removed', 'not-applicable'].includes(legacy.status) ||
    !Array.isArray(legacy.removed_paths) ||
    !nonEmptyText(legacy.rationale)
  ) {
    errors.push(`${label}: legacy_paths requires removed/not-applicable status, removed_paths, and rationale`)
  } else if (legacy.status === 'removed') {
    if (!nonEmptyTextArray(legacy.removed_paths)) errors.push(`${label}: removed legacy paths must be listed`)
    for (const removedPath of legacy.removed_paths) {
      if (!changed.has(normalized(removedPath)))
        errors.push(`${label}: removed legacy path was not changed in this diff: ${removedPath}`)
    }
  } else if (legacy.removed_paths.length !== 0) {
    errors.push(`${label}: not-applicable legacy_paths must have an empty removed_paths array`)
  }

  const lifecycle = contract?.dependency_lifecycle
  if (!record(lifecycle) || !DEPENDENCY_DECISIONS.has(lifecycle.decision) || !nonEmptyText(lifecycle.rationale)) {
    errors.push(`${label}: dependency_lifecycle requires a supported decision and rationale`)
  } else if (lifecycle.decision === 'not-applicable') {
    if (
      lifecycle.current !== undefined ||
      lifecycle.target !== undefined ||
      !Array.isArray(lifecycle.exit_criteria) ||
      lifecycle.exit_criteria.length !== 0
    ) {
      errors.push(`${label}: not-applicable dependency_lifecycle must omit current/target and use empty exit_criteria`)
    }
  } else {
    if (!nonEmptyText(lifecycle.current) || !nonEmptyText(lifecycle.target)) {
      errors.push(`${label}: dependency lifecycle ${lifecycle.decision} requires current and target`)
    }
    if (!nonEmptyTextArray(lifecycle.exit_criteria)) {
      errors.push(`${label}: dependency lifecycle ${lifecycle.decision} requires explicit exit_criteria`)
    }
  }
  return errors
}

/**
 * 「补 / 重写 / 删」的选择（R21.2，2026-10-02 起与症状聚类合并）：同一层被反复修时，合同要写明选了哪条路，
 * 并给出特征测试路径——不再交一份评审文档。字段可选；一旦写了就必须成立：
 * 测试文件存在且是测试；选 `rewrite` 时那份特征测试必须出现在本次 diff 里（先钉住旧行为，再重写）。
 */
export const REWRITE_DECISIONS = ['patch', 'rewrite', 'delete']
function validateRewriteDecision(contract, changed, existingFiles, label) {
  const errors = []
  const decision = contract?.rewrite_decision
  if (decision === undefined) return errors
  if (!record(decision) || !REWRITE_DECISIONS.includes(decision.decision)) {
    errors.push(`${label}: rewrite_decision.decision must be one of ${REWRITE_DECISIONS.join(', ')}`)
    return errors
  }
  const test = decision.characterization_test
  if (!nonEmptyText(test) || !isTestFile(normalized(test))) {
    errors.push(
      `${label}: rewrite_decision.characterization_test must be a test file path (the test that pins the old behaviour)`,
    )
  } else if (!fileExists(test, existingFiles)) {
    errors.push(`${label}: rewrite_decision.characterization_test does not exist: ${test}`)
  } else if (decision.decision === 'rewrite' && !changed.has(normalized(test))) {
    errors.push(`${label}: a rewrite must add or change its characterization test in this diff: ${test}`)
  }
  return errors
}

const RECURRENCE_REF_SLUG = /^[A-Za-z0-9._-]+$/

/**
 * 规范化 `recurrence_of` 的单条引用：接受 `docs/fixes/` 下的旧合同 slug 或带 `.root-cause.json` 后缀的文件名，
 * 拒绝路径分隔符、`..`、空白或空词干。返回 `{ slug, file }` 或 `null`（非法格式）。
 */
export function resolveRecurrenceRef(value) {
  if (!nonEmptyText(value)) return null
  const trimmed = value.trim()
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) return null
  const slug = trimmed.endsWith('.root-cause.json') ? trimmed.slice(0, -'.root-cause.json'.length) : trimmed
  if (!slug || !RECURRENCE_REF_SLUG.test(slug)) return null
  return { slug, file: `docs/fixes/${slug}.root-cause.json` }
}

/**
 * `recurrence_of`（可选，v3）：显式声明本次修复是否是仓库里某份（或多份）旧根因合同的复发。
 * 允许缺省（老合同）、`null`（明确声明不是旧合同复发）、或非空字符串 / 非空字符串数组；
 * 一旦填写非空目标，fail-closed 校验格式、去重、禁止自指、且目标必须在 `docs/fixes/` 真实存在。
 */
function validateRecurrenceOf(contract, existingFiles, label) {
  const errors = []
  const raw = contract?.recurrence_of
  if (raw === undefined || raw === null) return errors

  let items
  if (typeof raw === 'string') {
    if (!nonEmptyText(raw)) {
      errors.push(
        `${label}: recurrence_of must be null, a non-empty string, or a non-empty string array (use null when not a recurrence)`,
      )
      return errors
    }
    items = [raw]
  } else if (Array.isArray(raw)) {
    if (raw.length === 0) {
      errors.push(
        `${label}: recurrence_of must be null, a non-empty string, or a non-empty string array (use null when not a recurrence)`,
      )
      return errors
    }
    items = raw
  } else {
    errors.push(`${label}: recurrence_of must be null, a non-empty string, or a non-empty string array`)
    return errors
  }

  const ownFile = nonEmptyText(contract?.__file) ? normalized(contract.__file) : null
  const ownSlug = ownFile ? path.posix.basename(ownFile).replace(/\.root-cause\.json$/, '') : null
  const ownId = nonEmptyText(contract?.id) ? contract.id.trim() : null
  const seen = new Set()

  for (const entry of items) {
    if (!nonEmptyText(entry)) {
      errors.push(`${label}: recurrence_of entries must be non-empty strings`)
      continue
    }
    const resolved = resolveRecurrenceRef(entry)
    if (!resolved) {
      errors.push(
        `${label}: recurrence_of has invalid contract reference: ${entry} (expected a slug or <slug>.root-cause.json under docs/fixes/)`,
      )
      continue
    }
    if (seen.has(resolved.file)) {
      errors.push(`${label}: duplicate recurrence_of reference: ${entry}`)
      continue
    }
    seen.add(resolved.file)
    if (
      (ownFile && resolved.file === ownFile) ||
      (ownSlug && resolved.slug === ownSlug) ||
      (ownId && resolved.slug === ownId)
    ) {
      errors.push(`${label}: recurrence_of cannot reference itself: ${entry}`)
      continue
    }
    if (!fileExists(resolved.file, existingFiles)) {
      errors.push(`${label}: recurrence_of target does not exist in docs/fixes/: ${entry} (expected ${resolved.file})`)
    }
  }
  return errors
}

/**
 * 门岗只对 schema 不合法阻断（2026-10-02，合同检查降为警告档）：其余发现（高风险文件没带合同、门表没数全、
 * 归属层、重写决定……）照样打印，但不再拦 PR——合同在两种情况下强制要，由合并前扫描查：
 * 修的是逃逸 bug，或第二次修同一类问题。
 */
const BLOCKING_PATTERNS = [
  /: context /,
  /schema_version must be/,
  /: id is required/,
  /change_kind must be/,
  /: (?:problem_type|symptom|direct_cause|class_root|migration) is required/,
  /must be a non-empty string array/,
  /recurrence requires/,
  /recurrence_of/,
  /detected_by|recurrence_check_on/,
  /legacy/,
  /recurring prevention requires|recurring prevention fields must not|prevention enforcement_path cannot be prose|recurring repairs require changed structural prevention/,
  /poka_yoke_tier|source_mechanism|why_not_impossible_by_construction/,
]
export function classifyFindings(errors) {
  const blocking = []
  const warnings = []
  for (const error of errors)
    (BLOCKING_PATTERNS.some((pattern) => pattern.test(error)) ? blocking : warnings).push(error)
  return { blocking, warnings }
}

function validateContract(contract, changed, existingFiles, index, fileContents) {
  const label = nonEmptyText(contract?.id) ? contract.id : `contract #${index + 1}`
  const errors = []
  if (nonEmptyText(contract?.__file) && !changed.has(normalized(contract.__file))) {
    errors.push(`${label}: contract file was not changed in this diff: ${contract.__file}`)
  }
  if (contract?.schema_version !== ROOT_CAUSE_CONTRACT_SCHEMA_VERSION) {
    errors.push(`${label}: schema_version must be ${ROOT_CAUSE_CONTRACT_SCHEMA_VERSION}`)
  }
  if (!nonEmptyText(contract?.id)) errors.push(`${label}: id is required`)

  const changeKind = contract?.change_kind === undefined ? 'corrective' : contract.change_kind
  if (!CHANGE_KINDS.has(changeKind)) {
    errors.push(`${label}: change_kind must be corrective or structural`)
    return errors
  }
  errors.push(...validateRecurrenceOf(contract, existingFiles, label))
  if (changeKind === 'structural') {
    if (contract.context !== undefined) {
      errors.push(...validateContextAttribution(contract.context, { label, required: true }))
    }
    if (!nonEmptyTextArray(contract?.scope_paths)) {
      errors.push(`${label}: scope_paths must be a non-empty string array`)
    }
    if (!nonEmptyTextArray(contract?.regression_tests)) {
      errors.push(`${label}: regression_tests must be a non-empty string array`)
    }
    errors.push(...validateStructuralContract(contract, changed, existingFiles, label, fileContents))
    return errors
  }

  for (const field of ['problem_type', 'symptom', 'direct_cause', 'class_root', 'migration']) {
    if (!nonEmptyText(contract?.[field])) errors.push(`${label}: ${field} is required`)
  }
  const fileDate = contractFileDate(contract?.__file)
  const requiresContext = Boolean(fileDate && fileDate >= CONTEXT_ATTRIBUTION_SINCE) || contract.context !== undefined
  errors.push(...validateContextAttribution(contract.context, { label, required: requiresContext }))
  if (fileDate && fileDate >= INVARIANT_OWNER_LAYER_SINCE) {
    errors.push(...validateInvariantOwnerLayer(contract, existingFiles, label))
  }
  if (fileDate && fileDate >= DOOR_MAP_SINCE) {
    errors.push(...validateDoorMap(contract, changed, existingFiles, label, fileContents))
  }
  if (fileDate && fileDate >= RECURRENCE_FIELDS_SINCE) {
    errors.push(...validateDetectionFields(contract, changed, label))
  }
  errors.push(...validateRewriteDecision(contract, changed, existingFiles, label))
  for (const field of [
    'affected_population',
    'scope_paths',
    'entry_points',
    'invariants',
    'regression_tests',
    'residual_risks',
  ]) {
    if (!nonEmptyTextArray(contract?.[field])) errors.push(`${label}: ${field} must be a non-empty string array`)
  }

  const recurrence = contract?.recurrence
  if (
    !record(recurrence) ||
    !RECURRENCE_CLASSIFICATIONS.has(recurrence.classification) ||
    !nonEmptyText(recurrence.reason) ||
    !nonEmptyTextArray(recurrence.same_class_scan)
  ) {
    errors.push(`${label}: recurrence requires one_off/recurring classification, reason, and same_class_scan`)
  }

  const sources = Array.isArray(contract?.external_sources) ? contract.external_sources : []
  const validSources = sources.every(
    (source) =>
      source &&
      typeof source === 'object' &&
      ['official-doc', 'source-code'].includes(source.kind) &&
      /^https?:\/\//i.test(String(source.url || '')) &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(source.checked_at || '')) &&
      nonEmptyText(source.purpose),
  )
  if ((!sources.length || !validSources) && !nonEmptyText(contract?.internal_only_reason)) {
    errors.push(
      `${label}: external_sources must contain checked official docs/source code, or internal_only_reason is required`,
    )
  }

  for (const scope of Array.isArray(contract?.scope_paths) ? contract.scope_paths : []) {
    if (!pathExists(scope, existingFiles)) errors.push(`${label}: scope_paths entry does not exist: ${scope}`)
  }

  for (const testFile of Array.isArray(contract?.regression_tests) ? contract.regression_tests : []) {
    const clean = normalized(testFile)
    if (!isTestFile(clean)) errors.push(`${label}: regression_tests entry is not a test file: ${testFile}`)
    if (!existingFiles.has(clean)) errors.push(`${label}: regression test does not exist: ${testFile}`)
    if (!changed.has(clean)) errors.push(`${label}: regression test was not changed in this diff: ${testFile}`)
  }
  if (contract?.schema_version === ROOT_CAUSE_CONTRACT_SCHEMA_VERSION) {
    if (recurrence?.classification === 'recurring') {
      errors.push(...validateRecurringContract(contract, changed, existingFiles, label, fileDate))
    } else if (recurrence?.classification === 'one_off' && contract.prevention !== undefined) {
      errors.push(`${label}: proven one_off contracts must omit prevention rather than inventing a reusable boundary`)
    }
  }
  return errors
}

export function validateRootCauseHistory({ contracts, legacyHashes = new Map() }) {
  const errors = []
  const contractsByFile = new Map(contracts.map((contract) => [normalized(contract?.__file), contract]))
  for (const contract of contracts) {
    if (!Number.isInteger(contract?.schema_version) || contract.schema_version >= ROOT_CAUSE_CONTRACT_SCHEMA_VERSION)
      continue
    const file = normalized(contract?.__file)
    const expectedHash = legacyHashes.get(file)
    if (!expectedHash)
      errors.push(
        `${file || contract?.id || 'contract'}: new legacy contract is forbidden; use schema_version ${ROOT_CAUSE_CONTRACT_SCHEMA_VERSION}`,
      )
    else if (expectedHash !== contract?.__contentHash)
      errors.push(
        `${file}: legacy history changed; migrate this contract to schema_version ${ROOT_CAUSE_CONTRACT_SCHEMA_VERSION}`,
      )
  }
  for (const file of legacyHashes.keys()) {
    if (!contractsByFile.has(normalized(file)))
      errors.push(`${file}: legacy history baseline points to a missing contract`)
  }
  return { ok: errors.length === 0, errors }
}

export function inheritLegacyContractHashes(legacyHashes, baseContracts) {
  const inherited = new Map(legacyHashes)
  for (const contract of baseContracts) {
    if (
      !Number.isInteger(contract?.schema_version) ||
      contract.schema_version >= ROOT_CAUSE_CONTRACT_SCHEMA_VERSION ||
      !nonEmptyText(contract?.__file) ||
      !nonEmptyText(contract?.__contentHash)
    )
      continue
    inherited.set(normalized(contract.__file), contract.__contentHash)
  }
  return inherited
}

export function validateRootCauseChange({
  changedFiles,
  contracts,
  existingFiles,
  legacyHashes = new Map(),
  fileContents = new Map(),
}) {
  const changed = new Set(changedFiles.map(normalized))
  const existing = new Set([...existingFiles].map(normalized))
  const triggeredFiles = [...changed].filter(isHighRiskProductionFile).sort()
  // 只有本次新增/修改的合同能为本次改动背书。历史合同仍可留作知识，但不会变成以后每次都要
  // 重写的永久枷锁；每个高风险文件只需至少一份“本次变化且完整”的合同覆盖。
  const changedContracts = contracts.filter(
    (contract) => nonEmptyText(contract?.__file) && changed.has(normalized(contract.__file)),
  )
  const changedCurrentContracts = changedContracts.filter(
    (contract) => contract?.schema_version === ROOT_CAUSE_CONTRACT_SCHEMA_VERSION,
  )
  const errors = []
  for (const [index, contract] of changedCurrentContracts.entries()) {
    errors.push(...validateContract(contract, changed, existing, index, fileContents))
  }
  if (triggeredFiles.length === 0) return { ok: errors.length === 0, errors, triggeredFiles: [] }

  const relevantContracts = changedContracts.filter((contract) => {
    const file = normalized(contract?.__file)
    const current = contract?.schema_version === ROOT_CAUSE_CONTRACT_SCHEMA_VERSION
    const trustedLegacy =
      Number.isInteger(contract?.schema_version) &&
      contract.schema_version < ROOT_CAUSE_CONTRACT_SCHEMA_VERSION &&
      legacyHashes.get(file) === contract?.__contentHash
    return (
      (current || trustedLegacy) &&
      Array.isArray(contract?.scope_paths) &&
      triggeredFiles.some((file) => contract.scope_paths.some((scope) => scopeCovers(scope, file)))
    )
  })
  for (const file of triggeredFiles) {
    const covered = relevantContracts.some(
      (contract) =>
        Array.isArray(contract?.scope_paths) && contract.scope_paths.some((scope) => scopeCovers(scope, file)),
    )
    if (!covered) errors.push(`High-risk production file is not covered by a root-cause contract: ${file}`)
  }
  if (relevantContracts.length === 0) {
    errors.push('Add a docs/fixes/*.root-cause.json contract for this high-risk production change.')
  }
  return { ok: errors.length === 0, errors, triggeredFiles }
}
