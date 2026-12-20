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
import { execGhReadSync } from './lib/transientRetry.mjs'
import { expectedBatches, readRows, summarizeRows } from './nightly-walk-summary.mjs'

const workflow = 'nightly-walkthroughs.yml'
const waiverPath = new URL('../docs/release/nightly-waivers.json', import.meta.url)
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

function isGitAncestor(sha, rc) {
  return spawnSync('git', ['merge-base', '--is-ancestor', sha, rc]).status === 0
}

function requireMergedBlockers(file, repository, candidateSha, gh, isAncestor) {
  const result = blockerSchema.safeParse(file)
  if (!result.success) throw new Error(`Invalid blocker manifest: ${result.error.message}`)
  const errors = []
  for (const item of result.data.blockers) {
    if ('id' in item) {
      errors.push(`${item.id} pending: assign a PR for ${item.title}`)
      continue
    }
    const { pr } = item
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
// A waiver must never mask, for example, batch 0's separate paid-rehearsal step.
function batchJob(batch) {
  if (batch === 'packaged-mac') return ['Packaged smoke (macOS)', 'Package macOS app and run packaged smoke']
  if (batch === 'perf-smoke') return ['Perf scenario smoke', 'Run perf scenario smoke (one run each, data or no-data)']
  return [`Walk batch ${batch}`, 'Run non-paid walkthrough batch']
}

function checkJobs(run, jobs, expected, errors) {
  const byName = new Map(jobs.map((job) => [job.name, job]))
  if (jobs.length !== expected.length + 1 || byName.size !== jobs.length ||
      byName.get('Summarize nightly walkthroughs')?.conclusion !== 'success') {
    errors.push('Incomplete Nightly jobs or unsuccessful report')
  }
  for (const job of jobs) {
    if (job.head_sha !== run.head_sha || job.run_id !== run.id || job.run_attempt !== run.run_attempt ||
        job.status !== 'completed' || !['success', 'failure'].includes(job.conclusion)) {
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
    const group = /^\d+$/.test(batch) ? 'walks' : batch
    if (needs[group]?.result !== 'failure') needs[group] = { result: job?.conclusion }
  }
  return { byName, needs }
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
  candidateSha, repository, gh = execGhReadSync, expected = expectedBatches(), waiverFile = readJson(waiverPath),
  blockerFile, isAncestor = isGitAncestor,
}) {
  if (!commitSha.safeParse(candidateSha).success || !repository) throw new Error('Expected repository and full RC SHA')
  requireMergedBlockers(blockerFile, repository, candidateSha, gh, isAncestor)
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
    const { RC_SHA: candidateSha, REPOSITORY: repository, BLOCKER_MANIFEST } = process.env
    if (!BLOCKER_MANIFEST) throw new Error('Missing BLOCKER_MANIFEST')
    const result = checkReleaseNightly({ candidateSha, repository, blockerFile: readJson(BLOCKER_MANIFEST) })
    for (const warning of result.warnings) console.warn(warning)
    for (const error of result.errors) console.error(`BLOCK ${error}`)
    console.log(`${result.ok ? 'PASS' : 'BLOCK'} Nightly ${result.run.id} attempt ${result.run.run_attempt} for ${candidateSha}`)
    if (!result.ok) process.exitCode = 1
  } catch (error) {
    console.error(`BLOCK Release: ${error.message}`)
    process.exitCode = 1
  }
}
