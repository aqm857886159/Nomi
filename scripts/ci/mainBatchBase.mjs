// No dependencies installed in Validation Scope. Delivery uses the same push identity and green boundary.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fetchWithRetry, isTransientGitFetchError, retryTransient } from '../lib/transientRetry.mjs'
import { CORE_SMOKE_ADVISORY_CHECK_NAMES } from '../validation-policy.mjs'

const validSha = (sha) => /^[a-f0-9]{40}$/.test(sha) && sha !== '0'.repeat(40)

// A manual run, PR or older attempt on the same commit cannot supply missing checks.
export async function mainPushChecks(sha, get, { includeFailedJobs = false } = {}) {
  const { workflow_runs: runs } = await get(
    `actions/workflows/quality-gate.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`,
  )
  if (!Array.isArray(runs)) throw new Error('Invalid workflow runs')
  const run = runs[0]
  if (!run) return []
  if (run.head_sha !== sha || run.event !== 'push' || run.head_branch !== 'main' || !Number.isSafeInteger(run.id)) {
    throw new Error('Unexpected main workflow identity')
  }
  if (run.status !== 'completed') return []
  const terminal = { name: 'Quality Gate', status: 'completed', conclusion: run.conclusion, id: run.id, html_url: run.html_url }
  const loadJobs = run.conclusion === 'success' || run.conclusion === 'cancelled' || (includeFailedJobs && run.conclusion === 'failure')
  if (!loadJobs) return [terminal]
  // A check suite can also contain Docs Gate Autosync. Only this workflow run owns the evidence.
  const { jobs, total_count: count } = await get(
    `actions/runs/${run.id}/jobs?filter=latest&per_page=100`,
  )
  if (!Array.isArray(jobs) || count !== jobs.length ||
    jobs.some((job) => job.head_sha !== sha || job.run_id !== run.id || job.status !== 'completed')) {
    throw new Error('Invalid or incomplete main workflow jobs')
  }
  if (run.conclusion === 'success') {
    if (jobs.some((job) => !CORE_SMOKE_ADVISORY_CHECK_NAMES.includes(job.name) &&
      !['success', 'skipped'].includes(job.conclusion))) {
      throw new Error('Inconsistent main run and job conclusions')
    }
    return jobs
  }
  if (run.conclusion === 'failure') {
    // Keep the workflow terminal state first while exposing job conclusions so pure runner
    // cancellations (e.g. only macOS jobs cancelled) stay distinguishable from real job failures.
    return [terminal, ...jobs.filter((job) => job.name !== 'Quality Gate')]
  }
  // always() can leave a failed aggregate even on a cancelled run. Keep the workflow's
  // terminal state distinct from that artefact, retaining real failures in individual jobs.
  return [...jobs.filter((job) => job.name !== 'Quality Gate'), terminal]
}

export function latestCheck(checks, name) {
  const order = (check) => Date.parse(check.started_at ?? check.startedAt ?? check.completed_at ?? check.completedAt) || 0
  return checks.filter((check) => check?.name === name)
    .sort((a, b) => order(b) - order(a) || (b.id ?? 0) - (a.id ?? 0))[0]
}

export function isGreenMain(checks) {
  const completed = (name) => {
    const check = latestCheck(checks, name)
    return check?.status === 'completed' ? check.conclusion : null
  }
  return completed('Quality Gate') === 'success' && ['success', 'skipped'].includes(completed('Mac Package'))
}

export async function lastGreenMainSha(before, checksAt, firstParent) {
  // Bound API work on a prolonged outage or an imported history. Unknown always selects full.
  for (let sha = before, n = 0; validSha(sha) && n < 50; n++) {
    if (isGreenMain(await checksAt(sha))) return sha
    sha = await firstParent(sha)
  }
  return null
}

export function bisectRange(base, end) {
  return base
    ? { lastGreenMainSha: base, bisectRange: `(${base}, ${end}]`, bisectCommand: `git bisect start --first-parent ${end} ${base}` }
    : { lastGreenMainSha: null, bisectRange: 'unknown-base', guidance: 'Inspect recent main commits manually.' }
}

export async function selectMainBase(before, get, fetchBase) {
  try {
    const sha = await lastGreenMainSha(before, (commit) => mainPushChecks(commit, get),
      async (commit) => {
        const data = await get(`git/commits/${commit}`)
        if (data.sha !== commit) throw new Error('Unexpected first-parent response')
        return data.parents[0]?.sha
      })
    if (sha) {
      await fetchBase(sha)
      return sha
    }
  } catch {
    // Neither command errors nor raw API responses are safe to print with a token in scope.
  }
  return null
}

async function main({ GITHUB_TOKEN: token, GITHUB_SERVER_URL: server, GITHUB_API_URL: api,
  GITHUB_REPOSITORY: repo, NOMI_BEFORE_SHA: before, NOMI_HEAD_SHA: head, GITHUB_OUTPUT: output, ...env }) {
  const signal = AbortSignal.timeout(120_000)
  const get = async (route) => {
    const res = await fetchWithRetry(`${api}/repos/${repo}/${route}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, signal,
    })
    if (!res.ok) throw new Error('Cannot read main evidence')
    return res.json()
  }
  const git = (args) => execFileSync('git', args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, killSignal: 'SIGKILL',
    env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `http.${server}/.extraheader`,
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` },
  }).trim()
  const fetchBase = (sha) => retryTransient(
    () => git(['fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', `${server}/${repo}.git`, sha]),
    { isTransient: isTransientGitFetchError },
  )
  const green = await selectMainBase(before, get, fetchBase)
  let contractsBase = green
  if (!green) {
    console.log('No verified main base. Running full validation.')
    // Even at depth 1 the raw commit records HEAD^1 immediately after its tree.
    // Only Contracts needs that parent object, and those jobs already fetch full history.
    const [, parent] = git(['cat-file', 'commit', head]).split('\n', 2)
    contractsBase = parent?.match(/^parent (\S+)$/)?.[1]
  }
  if (!validSha(contractsBase)) throw new Error('Invalid Contracts baseline')
  appendFileSync(output, `base_sha=${green ?? ''}\ncontracts_base_sha=${contractsBase}\nmode=${green ? '' : 'full'}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.env).catch(() => {
    console.error('Cannot establish a safe comparison base for main contracts')
    process.exitCode = 1
  })
}
