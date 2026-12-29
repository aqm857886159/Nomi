#!/usr/bin/env node
// Promotion runs after the verified RC checkout. Use its inventory and exact batch
// receipts, never the rolling Nightly issue or a green run from another commit.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { isDueDate, todayUtc } from './lib/datedDebts.mjs'
import { gitOutput } from './lib/deliveryGit.mjs'
import { execGhReadSync } from './lib/transientRetry.mjs'
import { PAID_REHEARSAL_BATCH } from './nightly-walk-selection.mjs'
import { expectedBatches, readRows, summarizeRows } from './nightly-walk-summary.mjs'

const workflow = 'nightly-walkthroughs.yml'
const defaultReleaseDir = fileURLToPath(new URL('../docs/release', import.meta.url))
const link = z.string().url().regex(/^https?:\/\//).optional()
const waiverSchema = z.object({
  description: z.string().optional(),
  waivers: z.array(z.object({
    walk: z.string().min(1).regex(/^\S+$/),
    reason: z.string().trim().min(1),
    owner: z.string().trim().min(1).regex(/^[^\r\n]+$/),
    expires_on: z.string().refine(isDueDate, 'expected YYYY-MM-DD'),
    issue: link,
    pr: link,
  }).strict()),
}).strict()

function validWaivers(file, date, expected, errors) {
  const result = waiverSchema.safeParse(file)
  const byWalk = new Map()
  if (!result.success) {
    for (const issue of result.error.issues) errors.push(`Invalid waiver ${issue.path.join('.')}: ${issue.message}`)
    return byWalk
  }
  const walkIds = new Set(expected.filter(({ batch }) => batch !== 'perf-smoke').flatMap(({ walks }) => walks))
  const seen = new Set()
  for (const waiver of result.data.waivers) {
    const { walk, expires_on } = waiver
    if (seen.has(walk)) {
      errors.push(`Duplicate waiver for ${walk}`)
      byWalk.delete(walk)
    } else if (!walkIds.has(walk)) {
      errors.push(`Invalid waiver: unknown walk ID ${walk}`)
    } else if (expires_on < date) {
      errors.push(`Expired waiver for ${walk} (${expires_on}, evaluated ${date})`)
    } else {
      byWalk.set(walk, waiver)
    }
    seen.add(walk)
  }
  return byWalk
}

const positiveId = (id) => Number.isSafeInteger(id) && id > 0
const title = z.string().trim().min(1)
const mergeTime = z.string().datetime()
const commitSha = z.string().regex(/^[a-f0-9]{40}$/)
const blockerSchema = z.object({
  description: z.string().optional(),
  blockers: z.array(z.union([
    z.object({ pr: z.number().refine(positiveId), title }).strict(),
    z.object({ id: z.string().regex(/^[\w.-]+$/), status: z.literal('pending'), title }).strict(),
  ])).min(1).refine((items) => new Set(items.map((item) => item.pr ?? item.id)).size === items.length,
    'Duplicate blocker PR or pending ID'),
}).strict()

const fixed = z.string().regex(/^fixed:[1-9]\d*$/, 'expected fixed:<PR>')
  .transform((value) => Number(value.slice('fixed:'.length))).refine(positiveId, 'invalid PR number')
const checkupSchema = z.object({
  description: z.string().optional(),
  issue: link,
  baseline: commitSha,
  layers: z.array(z.discriminatedUnion('status', [
    z.object({ name: title, status: z.literal('verified') }).strict(),
    z.object({ name: title, status: z.literal('blocked'), reason: z.string().trim().min(1) }).strict(),
  ])).min(1).refine((items) => new Set(items.map((item) => item.name)).size === items.length,
    'Duplicate checkup layer name'),
  findings: z.array(z.discriminatedUnion('severity', [
    z.object({ id: title.optional(), title: title.optional(), severity: z.enum(['P0', 'P1']), disposition: fixed }).strict(),
    z.object({
      id: title.optional(),
      title: title.optional(),
      severity: z.enum(['P2', 'P3']),
      disposition: z.union([fixed, z.string().regex(/^(deferred|notABug):\s*\S/, 'expected a reason')]),
    }).strict(),
  ])),
}).strict()

const stableTag = /^v(\d+)\.(\d+)\.(\d+)$/

function parseStableTag(tag) {
  const match = stableTag.exec(tag)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function compareStableTags(a, b) {
  const left = parseStableTag(a)
  const right = parseStableTag(b)
  if (!left || !right) return 0
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i]
  }
  return 0
}

function previousReleaseSha(releaseTag) {
  const tags = spawnSync('git', ['tag', '--list', 'v*', '--sort=-version:refname'], { encoding: 'utf8' })
  if (tags.status !== 0) throw new Error('Cannot list release tags')
  // A promotion retry can already have its own annotated tag.
  const previous = tags.stdout.split('\n')
    .filter((tag) => parseStableTag(tag) && compareStableTags(tag, releaseTag) < 0)
    .sort((a, b) => compareStableTags(b, a))[0]
  if (!previous) throw new Error(`Missing previous release tag for ${releaseTag}`)
  const commit = spawnSync('git', ['rev-parse', '--verify', `refs/tags/${previous}^{commit}`], { encoding: 'utf8' })
  if (commit.status !== 0) throw new Error(`Cannot resolve release tag ${previous}`)
  return commit.stdout.trim()
}

function parseReleaseLine(releaseTag) {
  const parts = parseStableTag(releaseTag)
  if (!parts || `v${parts.join('.')}` !== releaseTag) throw new Error('Expected RELEASE_TAG vX.Y.Z')
  return `${parts[0]}.${parts[1]}`
}

function manifestFileName(majorMinor, kind) {
  return `${majorMinor}-${kind}.json`
}

function readReleaseManifest({ releaseDir = defaultReleaseDir, majorMinor, kind, file, filePath, schema, label }) {
  const expectedName = manifestFileName(majorMinor, kind)
  const targetPath = filePath ?? path.join(releaseDir, expectedName)
  if (filePath !== undefined && path.basename(filePath) !== expectedName) {
    throw new Error(`${label} filename mismatch: expected ${expectedName}, got ${path.basename(filePath)}`)
  }
  if (file === undefined) {
    const display = path.resolve(releaseDir) === path.resolve(defaultReleaseDir) && filePath === undefined
      ? `docs/release/${expectedName}`
      : targetPath
    try {
      file = readJson(targetPath)
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`Missing ${label} ${display}`, { cause: error })
      throw new Error(`Unreadable ${label} ${display}: ${error.message}`, { cause: error })
    }
  }
  const result = schema.safeParse(file)
  if (!result.success) {
    throw new Error(result.error.issues.map((issue) => `Invalid ${label} ${issue.path.join('.')}: ${issue.message}`).join('\n'))
  }
  return result.data
}

function verifyCheckup(releaseTag, checkup, candidateSha, previousRelease, isAncestor) {
  const { baseline, findings } = checkup
  const previous = previousRelease(releaseTag)
  if (baseline === previous || !isAncestor(previous, baseline) || !isAncestor(baseline, candidateSha)) {
    throw new Error(`Checkup baseline ${baseline} must follow ${previous} and be in RC ${candidateSha}`)
  }
  return findings.map(({ disposition }) => disposition).filter(positiveId)
}

function isGitAncestor(sha, rc) {
  return spawnSync('git', ['merge-base', '--is-ancestor', sha, rc]).status === 0
}

function requireMergedBlockers(blockers, fixes, repository, candidateSha, gh, isAncestor) {
  const errors = []
  const prs = new Set()
  for (const item of blockers) {
    if ('id' in item) {
      errors.push(`${item.id} pending: assign a PR for ${item.title}`)
    } else prs.add(item.pr)
  }
  for (const pr of fixes) prs.add(pr)
  for (const pr of prs) {
    try {
      // Open PRs can have a synthetic merge_commit_sha. Only trust it after merge.
      const pull = JSON.parse(gh(['api', `repos/${repository}/pulls/${pr}`]))
      if (pull?.number !== pr) errors.push(`#${pr} missing or mismatched PR`)
      else if (pull.merged !== true || !mergeTime.safeParse(pull.merged_at).success) {
        errors.push(`#${pr} unmerged or missing merge evidence`)
      } else if (!commitSha.safeParse(pull.merge_commit_sha).success || !isAncestor(pull.merge_commit_sha, candidateSha)) {
        errors.push(`#${pr} merge not verified in RC ${candidateSha}`)
      }
    } catch (error) {
      errors.push(`#${pr} verification failed: ${error.message}`)
    }
  }
  if (errors.length) throw new Error(errors.join('\n'))
}

function runProblem(run, candidateSha, repository) {
  if (!run) return `Missing Nightly for ${candidateSha}`
  if (!commitSha.safeParse(candidateSha).success || run.head_sha !== candidateSha ||
      !repository || run.head_repository?.full_name !== repository || run.path !== `.github/workflows/${workflow}` ||
      !['schedule', 'workflow_dispatch'].includes(run.event) || !positiveId(run.id) || !positiveId(run.run_attempt)) {
    return `Invalid Nightly identity for ${repository}@${candidateSha}`
  }
  if (run.status !== 'completed' || !['success', 'failure'].includes(run.conclusion)) {
    return `Nightly ${run.id} is not complete (${run.status}/${run.conclusion})`
  }
}

// A failed run is eligible only when the failures are explained by the walk results.
// The paid rehearsals have no walk rows of their own, so a red there can never be waived.
function batchJob(batch) {
  if (batch === 'packaged-mac') return ['Packaged smoke (macOS)', 'Package macOS app and run packaged smoke']
  if (batch === 'perf-smoke') return ['Perf scenario smoke', 'Run perf scenario smoke (one run each, data or no-data)']
  return [`Walk batch ${batch}`, batch === PAID_REHEARSAL_BATCH ? 'Run paid-walk rehearsals (no key, zero spend)' : 'Run non-paid walkthrough batch']
}

function checkJobs(run, jobs, expected, errors) {
  const byName = new Map(jobs.map((job) => [job.name, job]))
  const reports = ['List baseline rows that can be removed', 'Summarize nightly walkthroughs']
  const allowed = new Set([...reports, ...expected.map(({ batch }) => batchJob(batch)[0])])
  // Full runs never request a targeted comparison. Actions can list its skipped job.
  const comparison = 'Perf compare'
  if (byName.size !== jobs.length || reports.some((name) => byName.get(name)?.conclusion !== 'success')) {
    errors.push('Incomplete Nightly jobs or unsuccessful report')
  }
  for (const job of jobs) {
    const valid = job.name === comparison ? job.conclusion === 'skipped'
      : allowed.has(job.name) && ['success', 'failure'].includes(job.conclusion)
    if (job.head_sha !== run.head_sha || job.run_id !== run.id || job.run_attempt !== run.run_attempt ||
        job.status !== 'completed' || !valid) {
      errors.push(`Incomplete or unrelated Nightly job: ${job.name}`)
    }
  }
  const needs = {}
  for (const { batch } of expected) {
    const [name, step] = batchJob(batch)
    const job = byName.get(name)
    const verdict = job?.steps?.filter((s) => s.name === step)
    if (verdict?.length !== 1 || verdict[0].status !== 'completed' || verdict[0].conclusion !== job.conclusion ||
        job.steps.some((s) => s.name !== step && !['success', 'skipped'].includes(s.conclusion))) {
      errors.push(`Missing walk verdict or unrelated failure in ${name}`)
    }
    const group = name.startsWith('Walk batch ') ? 'walks' : batch
    if (needs[group]?.result !== 'failure') needs[group] = { result: job?.conclusion }
  }
  return { byName, needs }
}

const ARTIFACT_TIME_SKEW_MS = 60_000
const isoTimestamp = z.string().datetime()

function parseTimestamp(value) {
  return isoTimestamp.safeParse(value).success ? Date.parse(value) : null
}

function withinJobWindow(manifest, sentinel, job) {
  const jobStart = parseTimestamp(job?.started_at)
  const jobEnd = parseTimestamp(job?.completed_at)
  const manifestTime = parseTimestamp(manifest?.time)
  const sentinelTime = parseTimestamp(sentinel?.time)
  if (jobStart === null || jobEnd === null || manifestTime === null || sentinelTime === null) return false
  return (
    jobStart <= jobEnd &&
    manifestTime >= jobStart - ARTIFACT_TIME_SKEW_MS &&
    manifestTime <= jobEnd + ARTIFACT_TIME_SKEW_MS &&
    sentinelTime >= jobStart - ARTIFACT_TIME_SKEW_MS &&
    sentinelTime <= jobEnd + ARTIFACT_TIME_SKEW_MS &&
    manifestTime <= sentinelTime
  )
}

/** Pure decision over the Actions response and the RC's expected + recorded evidence. */
export function evaluateNightlyGate({ candidateSha, repository, run, expected, jobs, manifests, sentinels, rows, waiverFile, evaluationDate }) {
  const errors = []
  const warnings = []
  const blockingWalks = []
  const problem = runProblem(run, candidateSha, repository)
  if (problem) errors.push(problem)
  if (!isDueDate(evaluationDate)) errors.push('Invalid evaluation date')
  if (![expected, jobs, manifests, sentinels, rows].every(Array.isArray) || !expected?.length) errors.push('Missing Nightly evidence')
  if (errors.length) return { ok: false, errors, warnings, blockingWalks }

  const waivers = validWaivers(waiverFile, evaluationDate, expected, errors)
  const { byName, needs } = checkJobs(run, jobs, expected, errors)
  for (const { batch } of expected) {
    const [name] = batchJob(batch)
    const selected = manifests.filter((m) => m?.batch === batch)
    const finished = sentinels.filter((s) => s?.batch === batch)
    const job = byName.get(name)
    if (selected.length === 1 && finished.length === 1 && job && !withinJobWindow(selected[0], finished[0], job)) {
      errors.push(`Stale or out-of-window Nightly artifact for ${name}`)
    }
  }
  const receipt = { sha: candidateSha, run: String(run.id), attempt: String(run.run_attempt) }
  // Reuse Nightly's manifest, sentinel, row integrity and exit-code rules. Debt
  // checks belong to the report job above, not a later re-evaluation at release.
  const result = summarizeRows(rows, undefined, {
    receipt, expectedBatches: expected, manifests, sentinels, needs, today: evaluationDate,
    debts: [], perfPlan: { needsRealMedia: [], pending: [] },
  })
  errors.push(...result.integrity.issues)
  for (const { walk } of result.skipped) errors.push(`Walk did not run: ${walk}`)
  for (const { walk } of result.perf.failed) errors.push(`Perf smoke failed: ${walk}`)
  const failedBatches = new Set([...result.failed, ...result.perf.failed].map((row) => row.batch))
  for (const { batch, result: conclusion } of result.integrity.batches) {
    const [name] = batchJob(batch)
    if (conclusion !== byName.get(name)?.conclusion || conclusion !== (failedBatches.has(batch) ? 'failure' : 'success')) {
      errors.push(`Job and results disagree for ${name}`)
    }
  }
  if (run.conclusion !== (failedBatches.size ? 'failure' : 'success')) errors.push('Nightly conclusion and results disagree')
  for (const { walk } of result.failed) {
    const waiver = waivers.get(walk)
    if (waiver) warnings.push(`::warning title=release-nightly-gate::WAIVED ${walk} owner=${waiver.owner} expires_on=${waiver.expires_on}`)
    else {
      blockingWalks.push(walk)
      errors.push(`Unwaived red walk: ${walk}`)
    }
  }
  return { ok: errors.length === 0, errors, warnings, blockingWalks }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function readBatchArtifacts(root, expected) {
  const manifests = []
  const sentinels = []
  const rows = []
  for (const { batch } of expected) {
    const directory = path.join(root, `nightly-walks-${batch}`)
    manifests.push(readJson(path.join(directory, `selected-${batch}.json`)))
    sentinels.push(readJson(path.join(directory, `batch-${batch}.json`)))
    for (const row of readRows(directory)) {
      if (row.batch !== batch || !row.log) throw new Error(`Malformed result in batch ${batch}: ${row.walk}`)
      rows.push(row)
    }
  }
  return { manifests, sentinels, rows }
}

function latestNightly(api, candidateSha, repository) {
  // Do not filter by status: a newer incomplete run must block an older green.
  const { total_count, workflow_runs: runs } = api(`workflows/${workflow}/runs?head_sha=${candidateSha}&per_page=100`)
  if (!Array.isArray(runs) || runs.length !== total_count || runs.some((r) => !positiveId(r.run_number)) ||
      new Set(runs.map((r) => r.run_number)).size !== runs.length) {
    throw new Error('Invalid or truncated Nightly run list')
  }
  const run = runs.sort((a, b) => b.run_number - a.run_number)[0]
  const problem = runProblem(run, candidateSha, repository)
  if (problem) throw new Error(problem)
  return run
}

export function checkReleaseNightly({
  candidateSha, repository, gh = execGhReadSync, expected = expectedBatches(), waiverFile,
  releaseDir = defaultReleaseDir, blockerPath, checkupPath,
  blockerFile, releaseTag, checkupFile, previousRelease = previousReleaseSha, isAncestor = isGitAncestor,
}) {
  if (!commitSha.safeParse(candidateSha).success || !repository) throw new Error('Expected repository and full RC SHA')
  const majorMinor = parseReleaseLine(releaseTag)
  const blockers = readReleaseManifest({
    releaseDir, majorMinor, kind: 'blockers', file: blockerFile, filePath: blockerPath,
    schema: blockerSchema, label: 'blocker manifest',
  })
  const checkup = readReleaseManifest({
    releaseDir, majorMinor, kind: 'checkup', file: checkupFile, filePath: checkupPath,
    schema: checkupSchema, label: 'checkup receipt',
  })
  if (waiverFile === undefined) {
    // The workflow fetched main before detaching the RC. Only this reviewed list follows main.
    const main = commitSha.parse(gitOutput(releaseDir, ['show-ref', '--verify', '--hash', 'refs/remotes/origin/main']))
    const source = `${main}:docs/release/nightly-waivers.json`
    waiverFile = JSON.parse(gitOutput(releaseDir, ['cat-file', 'blob', source]))
    console.log(`Nightly waivers from refs/remotes/origin/main at ${source}`)
  }
  const fixes = verifyCheckup(releaseTag, checkup, candidateSha, previousRelease, isAncestor)
  requireMergedBlockers(blockers.blockers, fixes, repository, candidateSha, gh, isAncestor)
  const api = (route) => JSON.parse(gh(['api', `repos/${repository}/actions/${route}`]))
  const run = latestNightly(api, candidateSha, repository)
  const attempt = `runs/${run.id}/attempts/${run.run_attempt}`
  const { jobs, total_count: count } = api(`${attempt}/jobs?per_page=100`)
  if (!Array.isArray(jobs) || jobs.length !== count) throw new Error('Invalid or truncated Nightly job list')
  const root = makeTempDir('nomi-release-nightly-')
  try {
    gh(['run', 'download', String(run.id), '--repo', repository, '--pattern', 'nightly-walks-*', '--dir', root])
    const evidence = readBatchArtifacts(root, expected)
    // A rerun can start while gh downloads the batches. Never promote stale evidence.
    const current = latestNightly(api, candidateSha, repository)
    if (current.id !== run.id || current.run_attempt !== run.run_attempt || current.conclusion !== run.conclusion) {
      throw new Error(`Nightly changed during download for ${candidateSha}`)
    }
    const decision = evaluateNightlyGate({
      candidateSha, repository, run, expected, jobs, ...evidence,
      waiverFile, evaluationDate: todayUtc({}),
    })
    return { run, ...decision }
  } finally {
    cleanupTestTemp(root)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { RC_SHA: candidateSha, REPOSITORY: repository, RELEASE_TAG: releaseTag, BLOCKER_MANIFEST } = process.env
    const majorMinor = parseReleaseLine(releaseTag)
    if (BLOCKER_MANIFEST !== undefined) {
      const expectedName = manifestFileName(majorMinor, 'blockers')
      const expectedPath = path.join(defaultReleaseDir, expectedName)
      if (!BLOCKER_MANIFEST || path.resolve(BLOCKER_MANIFEST) !== path.resolve(expectedPath)) {
        throw new Error(`blocker manifest mismatch: expected docs/release/${expectedName}, got ${BLOCKER_MANIFEST || '<empty>'}`)
      }
    }
    const result = checkReleaseNightly({ candidateSha, repository, releaseTag, blockerPath: BLOCKER_MANIFEST })
    for (const warning of result.warnings) console.warn(warning)
    for (const error of result.errors) console.error(`BLOCK ${error}`)
    console.log(`${result.ok ? 'PASS' : 'BLOCK'} Nightly ${result.run.id} attempt ${result.run.run_attempt} for ${candidateSha}`)
    if (!result.ok) process.exitCode = 1
  } catch (error) {
    console.error(`BLOCK Release: ${error.message}`)
    process.exitCode = 1
  }
}
