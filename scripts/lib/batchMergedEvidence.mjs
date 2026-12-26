import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { bisectRange, lastGreenMainSha, latestCheck } from '../ci/mainBatchBase.mjs'
import { gitNameStatus } from './gitPaths.mjs'
import { DeliveryError, gitOutput, gitStatus } from './deliveryGit.mjs'
import { classifyValidationPolicy, CORE_SMOKE_ADVISORY_CHECK_NAMES, CORE_SMOKE_BLOCKING_CHECK_NAMES, CORE_SMOKE_CHECK_NAMES } from '../validation-policy.mjs'

export const REQUIRED_MERGED_CHECKS = Object.freeze(['Quality Gate', 'Mac Package'])
const HOOK_ENTRY_LEGACY_CHECK = 'Contracts (hook entrypoints)'
const HOOK_ENTRY_SHARD_COUNT = 3
const HOOK_ENTRY_SHARD_CHECKS = Object.freeze(
  Array.from({ length: HOOK_ENTRY_SHARD_COUNT }, (_, i) => `${HOOK_ENTRY_LEGACY_CHECK} (${i + 1})`),
)

function checkValue(check, snakeName, camelName) {
  return check?.[snakeName] ?? check?.[camelName] ?? null
}

function receiptCheck(check) {
  return {
    id: check.id ?? null,
    name: check.name,
    status: check.status,
    conclusion: check.conclusion ?? null,
    startedAt: checkValue(check, 'started_at', 'startedAt'),
    completedAt: checkValue(check, 'completed_at', 'completedAt'),
    detailsUrl: checkValue(check, 'details_url', 'detailsUrl'),
    htmlUrl: checkValue(check, 'html_url', 'htmlUrl'),
    app: check.app?.slug ?? check.app ?? null,
  }
}

export function evaluateRequiredChecks(checkRuns, requiredNames = REQUIRED_MERGED_CHECKS, { successOnly = ['Quality Gate'], advisory = [] } = {}) {
  const checks = []
  const missing = []
  const pending = []
  const failed = []
  for (const name of requiredNames) {
    const check = latestCheck(checkRuns, name)
    if (!check) {
      missing.push(name)
      continue
    }
    const projected = receiptCheck(check)
    checks.push(projected)
    if (check.status !== 'completed') pending.push(projected)
    else if (successOnly.includes(name) && check.conclusion !== 'success') {
      failed.push({ ...projected, rejection: `${name} 必须是 success（实际 ${check.conclusion}）` })
    } else if (!['success', 'skipped'].includes(check.conclusion)) failed.push(projected)
  }
  // 非阻断档：只把结论抄进收据，不进 state 的任何一支。缺席就写 missing，不算红。
  const advisoryChecks = advisory.map((name) => {
    const check = latestCheck(checkRuns, name)
    return check ? { ...receiptCheck(check), advisory: true } : { name, conclusion: 'missing', advisory: true }
  })
  return {
    state: failed.length > 0 ? 'failed' : missing.length > 0 || pending.length > 0 ? 'pending' : 'passed',
    checks,
    missing,
    pending,
    failed,
    advisoryChecks,
  }
}

const shaPattern = /^[a-f0-9]{40}$/
const treeOf = (cwd, sha) => gitOutput(cwd, ['rev-parse', `${sha}^{tree}`])
const parentOf = (cwd, sha) => gitOutput(cwd, ['rev-list', '--parents', '-n', '1', sha]).split(' ')[1]
const commitSubject = (cwd, sha) => gitOutput(cwd, ['log', '-1', '--format=%s', sha])
function parsePrNumber(subject) {
  const match = String(subject ?? '').match(/Merge pull request #(\d+)\b|\(#(\d+)\)\s*$/)
  return match ? Number(match[1] ?? match[2]) : null
}

// Inclusive endpoints. --is-ancestor alone also admits a merged topic branch's second parent.
export function firstParentRange(cwd, start, end) {
  if (!shaPattern.test(start) || !shaPattern.test(end)) throw new DeliveryError('invalid_sha', 'Invalid range endpoint')
  if (start === end) return [start]
  const tail = gitOutput(cwd, ['rev-list', '--first-parent', '--reverse', `${start}..${end}`]).split('\n')
  if (tail.at(-1) !== end || parentOf(cwd, tail[0]) !== start) {
    throw new DeliveryError('not_first_parent', `${start} is not on the first-parent chain of ${end}`)
  }
  return [start, ...tail]
}

function policyFor(cwd, base, head) {
  const entries = base ? gitNameStatus(['diff', '--name-status', '--find-renames', base, head, '--'], { cwd }) : []
  return classifyValidationPolicy(entries, { eventName: 'push' })
}

// Use the expanded matrix names emitted by Actions, including the one focused Unit shard.
function requiredBy(policies) {
  const any = (key) => policies.some((policy) => policy[key])
  const names = [...REQUIRED_MERGED_CHECKS, 'Validation Scope', 'Contracts']
  const shards = (job, count) => {
    for (let i = 1; i <= count; i++) names.push(`${job} (${i})`)
  }
  shards(HOOK_ENTRY_LEGACY_CHECK, HOOK_ENTRY_SHARD_COUNT)
  shards('Unit', policies.some((p) => p.unit === 'full') ? 3 : 1)
  if (any('coreSmoke')) names.push(...CORE_SMOKE_BLOCKING_CHECK_NAMES)
  if (any('desktop') || any('journeys') || policies.some((p) => p.canvas === 'critical')) shards('E2E Walkthroughs (Linux)', 3)
  if (policies.some((p) => p.canvas === 'full')) shards('Canvas Acceptance (Linux)', 2)
  if (any('performance')) shards('Canvas Performance (Linux)', 2)
  // 短末行的片数随那个提交的格数变，这里只点必有的第 1 片；任何一片没过，Quality Gate 就不是 success。
  // 画面对照只在合并请求上跑，不进合后收据（2026-12-27）。
  if (any('orphan')) names.push('Design Lab (Linux) orphan (1)')
  return {
    names,
    successOnly: names.filter((name) => name !== 'Mac Package' || any('package')),
    advisory: any('coreSmoke') ? [...CORE_SMOKE_ADVISORY_CHECK_NAMES] : [],
    coreSmoke: { required: any('coreSmoke'), reason: policies[0].reason },
  }
}

// Require both the actual cumulative diff and each individual merge. A revert cannot
// hide a surface selected by an intermediate commit.
export function mergedCheckRequirement({ cwd, commitSha, coveredShas = [commitSha] }) {
  const base = parentOf(cwd, coveredShas[0])
  const policies = coveredShas.map((sha, index) => policyFor(cwd, index ? coveredShas[index - 1] : base, sha))
  if (coveredShas.length > 1) policies.push(policyFor(cwd, base, coveredShas.at(-1)))
  return requiredBy(policies)
}

function cancellation(checks) {
  const gate = latestCheck(checks, 'Quality Gate')
  if (gate?.status !== 'completed') return null
  if (gate.conclusion === 'cancelled') {
    if (checks.some((c) => !CORE_SMOKE_ADVISORY_CHECK_NAMES.includes(c.name) &&
      c.status === 'completed' && !['success', 'skipped', 'cancelled'].includes(c.conclusion))) return null
    return { check: receiptCheck(gate) }
  }
  if (gate.conclusion !== 'failure') return null
  const nonAgg = checks.filter((c) => c.name !== 'Quality Gate')
  if (nonAgg.some((c) => c.status !== 'completed' || !['success', 'skipped', 'cancelled'].includes(c.conclusion))) {
    return null
  }
  const cancelledChecks = nonAgg.filter((c) => c.conclusion === 'cancelled').map(receiptCheck)
  if (cancelledChecks.length === 0) return null
  return { check: receiptCheck(gate), cancelledChecks }
}

function intermediateFailure(checks) {
  if (cancellation(checks)) return null
  const gate = latestCheck(checks, 'Quality Gate')
  if (gate?.status !== 'completed') return null
  const failedChecks = checks
    .filter((c) => c.name !== 'Quality Gate' &&
      !CORE_SMOKE_ADVISORY_CHECK_NAMES.includes(c.name) &&
      c.status === 'completed' &&
      !['success', 'skipped', 'cancelled'].includes(c.conclusion))
    .map(receiptCheck)
  const gateFailed = !['success', 'skipped', 'cancelled'].includes(gate.conclusion)
  if (!gateFailed && failedChecks.length === 0) return null
  return { check: receiptCheck(gate), failedChecks }
}

function smokeEvidence(requirement, evaluation) {
  return requirement.coreSmoke.required
    ? { required: true, checks: [...CORE_SMOKE_BLOCKING_CHECK_NAMES], advisory: evaluation.advisoryChecks }
    : requirement.coreSmoke
}

const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')

function makeReceipt({ cwd, state, repository, observedAt, verifiedOnSha, requirement, evaluation, batch }) {
  const data = {
    schemaVersion: 4,
    kind: batch ? 'batch-descendant-ci-evidence' : 'exact-sha-ci-evidence',
    commitSha: state.expectedSha,
    treeSha: treeOf(cwd, state.expectedSha),
    remoteRef: state.remoteRef,
    tip: state.remoteCommit,
    relation: state.verificationRelation,
    repository,
    observedAt,
    verifiedOnSha,
    verifiedTreeSha: treeOf(cwd, verifiedOnSha),
    ...batch,
    requiredChecks: requirement.names,
    coreSmoke: smokeEvidence(requirement, evaluation),
    checks: evaluation.checks,
  }
  return { ...data, checksum: digest(data) }
}

function invalid(reason) {
  throw new DeliveryError('invalid_receipt', `Invalid merged CI evidence: ${reason}`)
}

function validateBatch(cwd, state, receipt) {
  const { lastGreenMainSha: base, verifiedOnSha: end, cancelled, intermediateFailures, baseChecks } = receipt
  const failures = intermediateFailures ?? []
  if (!Array.isArray(cancelled) || (intermediateFailures !== undefined && !Array.isArray(intermediateFailures))) invalid('batch entries')
  if (intermediateFailures !== undefined && intermediateFailures.length === 0) invalid('empty intermediateFailures')
  const coveredShas = firstParentRange(cwd, base, end).slice(1)
  const intermediates = coveredShas.slice(0, -1)
  if (state.base !== 'main' || !coveredShas.includes(state.expectedSha) || end === state.expectedSha ||
      cancelled.length + failures.length !== intermediates.length) invalid('batch range')
  const anchor = evaluateRequiredChecks(baseChecks)
  if (anchor.state !== 'passed' || !isDeepStrictEqual(baseChecks, anchor.checks)) invalid('green baseline')
  const greenAtSubject = commitSubject(cwd, end)
  const greenAtPr = parsePrNumber(greenAtSubject)
  const expectedCancelled = []
  const expectedFailures = []
  let cancelIdx = 0
  let failIdx = 0
  for (const sha of intermediates) {
    if (cancelled[cancelIdx]?.sha === sha) {
      const entry = cancelled[cancelIdx++]
      if (entry.cancelledChecks !== undefined) {
        if (!Array.isArray(entry.cancelledChecks) || entry.cancelledChecks.length === 0) invalid('missing cancellation')
        const verified = cancellation([entry.check, ...entry.cancelledChecks])
        if (!verified?.cancelledChecks || !isDeepStrictEqual(verified, { check: entry.check, cancelledChecks: entry.cancelledChecks })) {
          invalid('missing cancellation')
        }
        expectedCancelled.push({ sha, ...verified })
      } else {
        const verified = cancellation([entry.check])
        if (!verified || verified.cancelledChecks || !isDeepStrictEqual(verified.check, entry.check)) invalid('missing cancellation')
        expectedCancelled.push({ sha, check: verified.check })
      }
    } else if (failures[failIdx]?.sha === sha) {
      const entry = failures[failIdx++]
      if (!Array.isArray(entry.failedChecks)) invalid('missing failure checks')
      const verified = intermediateFailure([entry.check, ...entry.failedChecks])
      if (!verified || !isDeepStrictEqual(verified, { check: entry.check, failedChecks: entry.failedChecks }) ||
          entry.greenAtSha !== end || entry.greenAtSubject !== greenAtSubject || entry.greenAtPr !== greenAtPr) {
        invalid('invalid intermediate failure')
      }
      expectedFailures.push({ sha, ...verified, greenAtSha: end, greenAtSubject, greenAtPr })
    } else {
      invalid('missing intermediate evidence')
    }
  }
  if (cancelIdx !== cancelled.length || failIdx !== failures.length) invalid('batch range')
  return {
    ...bisectRange(base, end),
    coveredShas,
    baseChecks,
    cancelled: expectedCancelled,
    ...(expectedFailures.length > 0 ? { intermediateFailures: expectedFailures } : {}),
  }
}

// Rebuild the canonical receipt from Git and the recorded checks. The checksum detects
// accidental edits, not identity: no cached list of SHAs or required names is authoritative.
export function validateReceipt(receipt, { cwd, state, repository }) {
  try {
    const { checksum, ...data } = receipt
    const { schemaVersion, observedAt, tip, verifiedOnSha = state.expectedSha } = data
    if (![3, 4].includes(schemaVersion) || new Date(observedAt).toISOString() !== observedAt) invalid('schema or timestamp')
    if (schemaVersion === 4 && checksum !== digest(data)) invalid('checksum')
    if (data.kind === 'exact-sha-ci-evidence' && verifiedOnSha !== state.expectedSha) invalid('exact SHA')
    firstParentRange(cwd, state.expectedSha, verifiedOnSha)
    firstParentRange(cwd, verifiedOnSha, tip)
    firstParentRange(cwd, tip, state.remoteCommit)
    const snapshot = { ...state, remoteCommit: tip, verificationRelation: tip === state.expectedSha ? 'tip' : 'ancestor' }
    const batch = receipt.kind === 'batch-descendant-ci-evidence' ? validateBatch(cwd, state, receipt) : null
    const requirement = mergedCheckRequirement({ cwd, commitSha: state.expectedSha, coveredShas: batch?.coveredShas })
    const legacy = schemaVersion === 3
    const preSmoke = legacy && !Object.hasOwn(receipt, 'coreSmoke')
    const bothBlocking = legacy && receipt.coreSmoke?.required && !Object.hasOwn(receipt.coreSmoke, 'advisory')
    if (legacy) {
      // v3 predates smoke. Its introduction added scenarios.mjs and required both fixtures,
      // then used became advisory. Never infer a pre-smoke writer from missing fields alone.
      if (batch || checksum !== undefined) invalid('legacy identity')
      if (preSmoke && gitStatus(cwd, ['cat-file', '-e', `${tip}:tests/ux/core-smoke/scenarios.mjs`]).exitCode === 0) {
        invalid('missing smoke evidence')
      }
      const smoke = bothBlocking ? CORE_SMOKE_CHECK_NAMES : CORE_SMOKE_BLOCKING_CHECK_NAMES
      requirement.names = [...REQUIRED_MERGED_CHECKS, ...(!preSmoke && requirement.coreSmoke.required ? smoke : [])]
      requirement.successOnly = ['Quality Gate', ...smoke]
    } else if (Array.isArray(receipt.requiredChecks) &&
      receipt.requiredChecks.includes(HOOK_ENTRY_LEGACY_CHECK) &&
      HOOK_ENTRY_SHARD_CHECKS.every((name) => !receipt.requiredChecks.includes(name))) {
      // Historical schema v4 receipts written before R4b recorded the unsharded job name.
      const swap = (list) => list.flatMap((name) => (
        name === HOOK_ENTRY_SHARD_CHECKS[0]
          ? [HOOK_ENTRY_LEGACY_CHECK]
          : HOOK_ENTRY_SHARD_CHECKS.includes(name) ? [] : [name]
      ))
      requirement.names = swap(requirement.names)
      requirement.successOnly = swap(requirement.successOnly)
    }
    const advisory = receipt.coreSmoke?.advisory?.filter((check) => check.conclusion !== 'missing') ?? []
    const evaluation = evaluateRequiredChecks([...receipt.checks, ...advisory], requirement.names, requirement)
    if (evaluation.state !== 'passed') invalid('required checks')
    const canonical = makeReceipt({ cwd, state: snapshot, repository, observedAt, verifiedOnSha, requirement, evaluation, batch })
    if (legacy) {
      canonical.schemaVersion = 3
      if (preSmoke) delete canonical.coreSmoke
      if (bothBlocking) canonical.coreSmoke = { required: true, checks: [...CORE_SMOKE_CHECK_NAMES] }
      delete canonical.checksum
      delete canonical.verifiedOnSha
      delete canonical.verifiedTreeSha
    }
    if (!isDeepStrictEqual(receipt, canonical)) invalid('identity, coverage or checksum mismatch')
  } catch (error) {
    if (error.code === 'invalid_receipt') throw error
    invalid(error.message)
  }
}

// Walk past proven cancellations, and past intermediate failures only when a later main run covers
// the entire range with 100% green on all required checks. One shared deadline bounds the whole batch.
export async function collectEvidence({
  cwd, state, repository, ciTimeoutMs, pollIntervalMs, now, checksAt, refresh,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  if (![ciTimeoutMs, pollIntervalMs].every((ms) => Number.isFinite(ms) && ms > 0)) {
    throw new DeliveryError('invalid_ci_timeout', 'CI evidence timeout and poll interval must be positive')
  }
  const deadline = Date.now() + ciTimeoutMs
  const { expectedSha } = state
  const observed = new Map()
  const lookup = async (sha) => {
    if (!observed.has(sha)) observed.set(sha, await checksAt(sha))
    return observed.get(sha)
  }
  const findBase = () => lastGreenMainSha(parentOf(cwd, expectedSha), lookup, (sha) => parentOf(cwd, sha))
  const fail = async (sha, evaluation) => {
    const base = await findBase().catch(() => null)
    const range = bisectRange(base, sha)
    const reasons = evaluation.failed.map((check) => check.rejection ?? `${check.name}=${check.conclusion}`).join('; ')
    throw new DeliveryError('required_checks_failed',
      `Required checks failed for ${sha}: ${reasons}. ${range.bisectCommand ?? range.guidance}`,
      { ...evaluation, ...range, failedSha: sha })
  }
  const wait = async (sha, evaluation) => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      throw new DeliveryError('required_checks_timeout', `Required checks did not complete for ${sha} within ${ciTimeoutMs}ms`, evaluation)
    }
    await sleep(Math.min(pollIntervalMs, remaining))
    observed.delete(sha)
  }
  let sha = expectedSha
  let firstFailure = null
  while (true) {
    const checks = await lookup(sha)
    if (state.base === 'main' && cancellation(checks)) {
      if (sha === state.remoteCommit) {
        state = await refresh()
        if (sha === state.remoteCommit) {
          if (firstFailure) await fail(firstFailure.sha, firstFailure.evaluation)
          await wait(sha, { cancelled: sha })
          continue
        }
      }
      sha = firstParentRange(cwd, sha, state.remoteCommit)[1]
      continue
    }

    const gate = evaluateRequiredChecks(checks)
    if (gate.state === 'failed') {
      firstFailure ??= { sha, evaluation: gate }
      if (state.base === 'main' && sha !== state.remoteCommit && intermediateFailure(checks)) {
        sha = firstParentRange(cwd, sha, state.remoteCommit)[1]
        continue
      }
      await fail(firstFailure.sha, firstFailure.evaluation)
    }
    if (!checks.length) {
      await wait(sha, gate)
      continue
    }
    let batch = null
    if (sha !== expectedSha) {
      const base = await findBase()
      if (!base) throw new DeliveryError('unknown_batch_base', 'Cannot prove batch coverage without a green first parent', bisectRange(null, sha))
      const coveredShas = firstParentRange(cwd, base, sha).slice(1)
      const cancelled = []
      const intermediateFailures = []
      const greenAtSubject = commitSubject(cwd, sha)
      const greenAtPr = parsePrNumber(greenAtSubject)
      for (const commit of coveredShas.slice(0, -1)) {
        const commitChecks = observed.get(commit) ?? []
        const cancelEntry = cancellation(commitChecks)
        if (cancelEntry) {
          cancelled.push({ sha: commit, ...cancelEntry })
          continue
        }
        const failEntry = intermediateFailure(commitChecks)
        if (failEntry) {
          intermediateFailures.push({ sha: commit, ...failEntry, greenAtSha: sha, greenAtSubject, greenAtPr })
          continue
        }
        throw new DeliveryError('incomplete_batch', `Missing cancelled or failed main run at ${commit}`)
      }
      batch = {
        ...bisectRange(base, sha),
        coveredShas,
        baseChecks: evaluateRequiredChecks(observed.get(base)).checks,
        cancelled,
        ...(intermediateFailures.length > 0 ? { intermediateFailures } : {}),
      }
    }
    const requirement = mergedCheckRequirement({ cwd, commitSha: expectedSha, coveredShas: batch?.coveredShas })
    const evaluation = evaluateRequiredChecks(checks, requirement.names, requirement)
    if (evaluation.state === 'failed') {
      firstFailure ??= { sha, evaluation }
      if (state.base === 'main' && sha !== state.remoteCommit && intermediateFailure(checks)) {
        sha = firstParentRange(cwd, sha, state.remoteCommit)[1]
        continue
      }
      await fail(firstFailure.sha, firstFailure.evaluation)
    }
    if (evaluation.state === 'passed') {
      return makeReceipt({ cwd, state, repository, observedAt: now().toISOString(), verifiedOnSha: sha, requirement, evaluation, batch })
    }
    await wait(sha, evaluation)
  }
}
