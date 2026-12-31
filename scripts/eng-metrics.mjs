#!/usr/bin/env node
// 工程体系的数（2026-10-02 起；2026-12-27 根因合同机制删除后，依赖合同的逃逸率 / 30 天复发 / 到期合同三项一起删）。
// 输出一行：「门岗误报 z% · Mac/环境取消 N 次」，有版本钉将到期时接在后面。
// **它不作为任何通过条件**：只看趋势，永远 exit 0，任何一项拿不到就明说「—（原因）」，绝不编数字。
//
// 数据源：
//   · 门岗误报 = Quality Gate 最近取到的运行里，「真实门岗失败过、没改代码又绿了」的占比（排除纯 Mac/环境取消）。
//               两种都算：①重跑变绿——`gh run rerun` 沿用同一个运行号，结论被最后一次覆盖，所以按 attempt > 1 且现在成功来认；
//               ②同一个 head SHA 另起了一次运行并成功。分母是真实红过的运行 = 现在仍失败且非纯环境取消的 + ①。
//               只对这两类候选运行查 jobs API（有界上限），结果缓存；若某次失败/取消 attempt 只有被取消的非汇总 job + Quality Gate 汇总失败，
//               则归入独立的「Mac/环境取消」，不混进「门岗误报」；一旦混有真实 job 失败或 API 不可用，仍保守归入「门岗误报」。
//               只取最近 300 次运行，实际覆盖几天随提交量变，所以括号里印「近 N 天」，不冒充 60 天。
//               gh 数据每天缓存一次（.claude/eng-metrics-cache.json，gitignore 里），不在每次开场都打 API；
//               gh 不可用 / 没登录 → 这一项写「—（今天没查成）」，不写成 0%。
//   · --context 单独读取逃逸账本的上下文归因，--from / --to 均含当天，--json 输出分母。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { loadEscapeLedger } from './escape-ledger-lib.mjs'
import {
  CONTEXT_ATTRIBUTION_KINDS,
  CONTEXT_ATTRIBUTION_LABELS,
  CONTEXT_LAYERS,
  normalizeContextAttribution,
} from './lib/context-attribution.mjs'
import { execGhReadSync } from './lib/transientRetry.mjs'
import { REGISTRY_FILE, computeExpiringPins } from './check-supply-chain-pins.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DAY = 86_400_000
/** 缓存里每条运行带哪些字段；加字段就换名，旧缓存当天作废重取（否则今天剩下的时间都拿缺字段的旧数据算）。 */
const RUN_CACHE_SHAPE = 'sha,conclusion,createdAt,attempt,id,failureKind'
const AGGREGATOR_JOB_NAME = 'Quality Gate'
const PASSING_CONCLUSIONS = new Set(['success', 'skipped'])
const MAX_JOB_LOOKUPS = 60
const DEFAULT_BATCH_CONCURRENCY = 8
const DEFAULT_BATCH_PER_CALL_TIMEOUT_MS = 8_000
const DEFAULT_BATCH_TOTAL_TIMEOUT_MS = 15_000

const toDate = (text) => new Date(`${text}T00:00:00Z`)
const pct = (num, den) => `${Math.round((num / den) * 100)}%`
function dateInWindow(date, from, to) {
  if (!from && !to) return true
  return Boolean(date && (!from || date >= from) && (!to || date <= to))
}

/**
 * 将单个 attempt 的 jobs 分为 'infra-cancelled'（纯 runner 取消 + 汇总 job 失败）、'real-failure'（含非汇总真实失败）或 null（无法判断）。
 */
export function classifyAttemptJobs(jobs) {
  if (!Array.isArray(jobs) || jobs.length === 0) return null
  const nonAgg = jobs.filter((job) => job?.name !== AGGREGATOR_JOB_NAME)
  const hasRealFailure = nonAgg.some((job) => {
    const conclusion = job?.conclusion
    return typeof conclusion === 'string' && !PASSING_CONCLUSIONS.has(conclusion) && conclusion !== 'cancelled'
  })
  if (hasRealFailure) return 'real-failure'
  const hasCancelledRunner = nonAgg.some((job) => job?.conclusion === 'cancelled')
  if (hasCancelledRunner) return 'infra-cancelled'
  const aggFailed = jobs.some((job) => (
    job?.name === AGGREGATOR_JOB_NAME
    && typeof job?.conclusion === 'string'
    && !PASSING_CONCLUSIONS.has(job.conclusion)
  ))
  return aggFailed ? 'real-failure' : null
}

/**
 * 根据 `actions/runs/{id}/jobs?filter=all&per_page=100` 的结果对整个 run 的失败 attempt 分类。
 * 若分页被截断（totalCount > jobs.length），仅在已看到的 attempt 里出现真实失败时判 'real-failure'，否则返回 undefined（不误标为环境取消）。
 */
export function classifyRunJobs(jobs, targetAttempts, totalCount = null) {
  if (!Array.isArray(jobs) || jobs.length === 0 || !Array.isArray(targetAttempts) || targetAttempts.length === 0) {
    return undefined
  }
  const hasAttemptField = jobs.some((job) => job && Number.isSafeInteger(job.run_attempt))
  const byAttempt = new Map()
  if (hasAttemptField) {
    for (const job of jobs) {
      const attempt = Number(job?.run_attempt) || 1
      if (!byAttempt.has(attempt)) byAttempt.set(attempt, [])
      byAttempt.get(attempt).push(job)
    }
  }
  let sawInfraCancel = false
  let sawMissing = false
  for (const attempt of targetAttempts) {
    const attemptJobs = hasAttemptField ? byAttempt.get(attempt) : jobs
    if (!attemptJobs || attemptJobs.length === 0) {
      sawMissing = true
      continue
    }
    const kind = classifyAttemptJobs(attemptJobs)
    if (kind === 'real-failure') return 'real-failure'
    if (kind === 'infra-cancelled') sawInfraCancel = true
  }
  const truncated = Number.isFinite(totalCount) && totalCount > jobs.length
  if (truncated || sawMissing || !sawInfraCancel) return undefined
  return 'infra-cancelled'
}
function isSameShaGreenFailure(run, runs) {
  return run.conclusion === 'failure'
    && runs.some((other) => other.sha === run.sha && other.conclusion === 'success' && new Date(other.createdAt) > new Date(run.createdAt))
}

/**
 * runs: [{ id?, sha, conclusion, createdAt, attempt, failureKind? }]（Quality Gate）。
 * 真实红过又绿 = 非纯环境取消的重跑变绿（attempt > 1 且现在成功）+ 非纯环境取消的失败 run 同 SHA 后来又成功。
 * infraCancelled = 失败/取消 attempt 仅含被取消的 runner job + Quality Gate 汇总失败的 rerun-green / same-sha-green 运行数。
 * failed 是真实红过的运行数（扣除已确认纯环境取消的 same-sha-green 后剩余的失败 + 真实重跑变绿）；coveredDays 是取到的运行实际覆盖的天数（不超过窗口）。
 */
export function computeFalsePositive(runs, today, windowDays = 60) {
  const end = toDate(today).getTime() + DAY
  const since = toDate(today).getTime() - windowDays * DAY
  const inWindow = runs.filter((run) => new Date(run.createdAt).getTime() >= since)
  const failed = inWindow.filter((run) => run.conclusion === 'failure')
  const rerunSucceeded = inWindow.filter((run) => run.conclusion === 'success' && Number(run.attempt) > 1)
  const realRerunSucceeded = rerunSucceeded.filter((run) => run.failureKind !== 'infra-cancelled').length
  const infraRerunCancelled = rerunSucceeded.length - realRerunSucceeded
  let unclassified = rerunSucceeded.filter((run) => run.failureKind === 'unknown').length
  let realSameShaGreen = 0
  let infraSameShaCancelled = 0
  for (const run of failed) {
    if (!isSameShaGreenFailure(run, inWindow)) continue
    if (run.failureKind === 'infra-cancelled') infraSameShaCancelled += 1
    else {
      realSameShaGreen += 1
      if (run.failureKind === 'unknown') unclassified += 1
    }
  }
  const oldest = inWindow.reduce((min, run) => Math.min(min, new Date(run.createdAt).getTime()), end)
  const coveredDays = Math.min(windowDays, Math.max(1, Math.ceil((end - oldest) / DAY)))
  return {
    rerunGreen: realRerunSucceeded + realSameShaGreen,
    failed: (failed.length - infraSameShaCancelled) + realRerunSucceeded,
    infraCancelled: infraRerunCancelled + infraSameShaCancelled,
    ...(unclassified > 0 ? { unclassified } : {}),
    coveredDays,
  }
}

function formatRatio(num, den) {
  return den > 0 ? `${pct(num, den)}（${num}/${den}）` : '—（0/0）'
}

function summarizeContexts(rows, key, attribution) {
  const counts = Object.fromEntries(CONTEXT_ATTRIBUTION_KINDS.map((kind) => [kind, 0]))
  const byLayer = Object.fromEntries(CONTEXT_LAYERS.map((layer) => [layer, 0]))
  const seen = new Set()
  let classified = 0
  let unclassified = 0
  let invalid = 0
  for (const row of rows) {
    if (seen.has(row[key])) continue
    seen.add(row[key])
    const { status, kind, layer } = attribution(row.context)
    const validLayer = kind !== 'stale-context' || CONTEXT_LAYERS.includes(layer)
    if (status === 'unclassified') unclassified++
    else if (status === 'valid' && CONTEXT_ATTRIBUTION_KINDS.includes(kind) && validLayer) {
      classified++
      counts[kind]++
      if (kind === 'stale-context') byLayer[layer]++
    } else invalid++
  }
  const total = seen.size
  const stale = counts['stale-context']
  return {
    total,
    classified,
    unclassified,
    invalid,
    counts,
    byLayer,
    staleContextRateOverClassified: classified > 0 ? stale / classified : null,
    staleContextRateOverTotal: total > 0 ? stale / total : null,
  }
}

export function computeContextMetrics({ escapeEntries, from = null, to = null, escapeLoadError = null }) {
  const entries = escapeEntries.filter((entry) => dateInWindow(entry.since, from, to))
  return {
    from,
    to,
    escapeLedger: { ...summarizeContexts(entries, 'id', normalizeContextAttribution), loadError: escapeLoadError },
  }
}

export function formatContextReport({ from, to, escapeLedger }) {
  const { total, classified, unclassified, invalid, counts, byLayer, loadError } = escapeLedger
  const stale = counts['stale-context']
  return [
    `上下文归因 [${from ?? '*'}..${to ?? '*'}]`,
    `逃逸账本 total=${total} classified=${classified} unclassified=${unclassified} invalid=${invalid} loadError=${loadError ?? '无'}`,
    `  过期上下文占比  已分类 ${formatRatio(stale, classified)}  全部 ${formatRatio(stale, total)}`,
    ...CONTEXT_ATTRIBUTION_KINDS.map((kind) => `  ${kind}（${CONTEXT_ATTRIBUTION_LABELS[kind]}） ${counts[kind]}`),
    `  stale-context 分层  ${CONTEXT_LAYERS.map((layer) => `${layer}=${byLayer[layer]}`).join(' ')}`,
  ].join('\n')
}

export function buildContextReport({ repo = repoRoot, from = null, to = null, json = false } = {}) {
  let escapeEntries = []
  let escapeLoadError = null
  try {
    escapeEntries = loadEscapeLedger(repo)?.entries ?? []
  } catch (error) {
    escapeLoadError = String(error.message ?? error).replaceAll(repo + path.sep, '')
  }
  const metrics = computeContextMetrics({ escapeEntries, from, to, escapeLoadError })
  return json ? JSON.stringify(metrics, null, 2) : formatContextReport(metrics)
}

/** 版本钉到期前 14 天（含已过期）在开工那一行里露面：一行写名字和到期日；没有就空串；登记表读不到就说读不到。 */
export function formatExpiringPins(repo, today) {
  let registry
  try { registry = JSON.parse(fs.readFileSync(path.join(repo, REGISTRY_FILE), 'utf8')) } catch (error) { return ` · 版本钉没查成（${error.message}）` }
  const todayMs = Date.parse(`${today}T00:00:00Z`)
  const expiring = computeExpiringPins(registry, todayMs)
  if (expiring.length === 0) return ''
  return ` · 版本钉将到期（先看上游再重钉，见 ${REGISTRY_FILE}）：${expiring.map((pin) => `${pin.id} ${pin.reviewBy}`).join('、')}`
}

export function formatLine({ falsePositive }) {
  const fpNote = falsePositive.unclassified > 0 ? `，含 ${falsePositive.unclassified} 次未查明` : ''
  const fp = falsePositive.error
    ? `—（${falsePositive.error}）`
    : falsePositive.failed > 0 ? `${pct(falsePositive.rerunGreen, falsePositive.failed)}（${falsePositive.rerunGreen}/${falsePositive.failed}，近 ${falsePositive.coveredDays} 天${fpNote}）` : '—（窗口内没有失败 run）'
  const infra = falsePositive.error
    ? `—（${falsePositive.error}）`
    : `${falsePositive.infraCancelled ?? 0} 次（近 ${falsePositive.coveredDays} 天）`
  return `门岗误报 ${fp} · Mac/环境取消 ${infra}`
}

function localToday(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

function loadCache(file, today) {
  try {
    const cache = JSON.parse(fs.readFileSync(file, 'utf8'))
    return cache.date === today && cache.shape === RUN_CACHE_SHAPE ? cache : null
  } catch {
    return null
  }
}

function defaultGhApiBatch(routes, {
  concurrency = DEFAULT_BATCH_CONCURRENCY,
  perCallTimeoutMs = DEFAULT_BATCH_PER_CALL_TIMEOUT_MS,
  totalTimeoutMs = DEFAULT_BATCH_TOTAL_TIMEOUT_MS,
} = {}) {
  if (routes.length === 0) return {}
  const workerScript = `
    const { execFile } = require('node:child_process');
    const { routes, concurrency, perCallTimeoutMs, totalTimeoutMs } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    const deadline = Date.now() + totalTimeoutMs;
    const results = {};
    let idx = 0;
    async function worker() {
      while (idx < routes.length && Date.now() < deadline) {
        const route = routes[idx++];
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await new Promise((resolve) => {
          execFile('gh', ['api', route], {
            timeout: Math.min(perCallTimeoutMs, remaining),
            maxBuffer: 16 * 1024 * 1024,
            env: { ...process.env, GH_PROMPT_DISABLED: '1' },
          }, (error, stdout) => {
            if (!error && stdout) results[route] = stdout;
            resolve();
          });
        });
      }
    }
    Promise.all(Array.from({ length: Math.min(concurrency, routes.length) }, worker))
      .then(() => process.stdout.write(JSON.stringify(results)));
  `
  try {
    const res = spawnSync(process.execPath, ['-e', workerScript], {
      cwd: repoRoot,
      input: JSON.stringify({ routes, concurrency, perCallTimeoutMs, totalTimeoutMs }),
      encoding: 'utf8',
      timeout: totalTimeoutMs + 3_000,
      maxBuffer: 64 * 1024 * 1024,
    })
    if (res.status !== 0 || !res.stdout) return {}
    const parsed = JSON.parse(res.stdout)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function annotateFailureKinds(runs, today, windowDays, ghRun, ghApiBatch) {
  const since = toDate(today).getTime() - windowDays * DAY
  const inWindow = runs.filter((run) => new Date(run.createdAt).getTime() >= since)
  const targets = []
  for (const run of inWindow) {
    if (!Number.isSafeInteger(run.id)) continue
    let attempts = []
    if (run.conclusion === 'success' && Number(run.attempt) > 1) {
      const prev = Number(run.attempt) - 1
      attempts = Array.from({ length: prev }, (_, idx) => prev - idx)
    } else if (isSameShaGreenFailure(run, inWindow)) {
      attempts = [Math.max(1, Number(run.attempt) || 1)]
    }
    if (attempts.length === 0) continue
    targets.push({ run, attempts, route: `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?filter=all&per_page=100` })
    if (targets.length >= MAX_JOB_LOOKUPS) break
  }
  if (targets.length === 0) return runs
  const responses = {}
  if (ghApiBatch) {
    Object.assign(responses, ghApiBatch(targets.map((target) => target.route)))
  } else {
    for (const target of targets) {
      try {
        responses[target.route] = ghRun(['api', target.route])
      } catch {
        /* 单条 jobs API 失败时不阻断、不误标为环境取消 */
      }
    }
  }
  for (const { run, attempts, route } of targets) {
    const raw = responses[route]
    if (!raw) {
      run.failureKind = 'unknown'
      continue
    }
    try {
      const payload = JSON.parse(raw)
      run.failureKind = classifyRunJobs(payload?.jobs, attempts, payload?.total_count) ?? 'unknown'
    } catch {
      run.failureKind = 'unknown'
    }
  }
  return runs
}

/** Quality Gate 最近的 run：每天最多打一次 API，结果缓存。失败返回 { error }。 */
export function fetchRuns({ today, cacheFile, refresh = false, windowDays = 60, ghRun = defaultGhRun, ghApiBatch }) {
  const cached = refresh ? null : loadCache(cacheFile, today)
  if (cached?.runs) return { runs: cached.runs }
  try {
    const raw = ghRun(['run', 'list', '--workflow', 'Quality Gate', '--limit', '300', '--json', 'databaseId,headSha,conclusion,createdAt,attempt'])
    const runs = JSON.parse(raw).map((run) => ({
      id: run.databaseId ?? run.id ?? null,
      sha: run.headSha,
      conclusion: run.conclusion,
      createdAt: run.createdAt,
      attempt: run.attempt ?? 1,
    }))
    const batch = ghApiBatch ?? (ghRun === defaultGhRun ? defaultGhApiBatch : null)
    annotateFailureKinds(runs, today, windowDays, ghRun, batch)
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
      fs.writeFileSync(cacheFile, JSON.stringify({ date: today, shape: RUN_CACHE_SHAPE, runs }))
    } catch {
      /* 缓存写不进去不影响本次输出 */
    }
    return { runs }
  } catch {
    // 今天没查成：有旧缓存就不用（过期数字会被当成今天的），明说没查成。
    return { error: '今天没查成：gh 不可用或没登录' }
  }
}

function defaultGhRun(args) {
  return execGhReadSync(args, { cwd: repoRoot, timeout: 20_000, maxBuffer: 32 * 1024 * 1024 })
}

export function buildReport({ repo = repoRoot, today = localToday(), noCi = false, refresh = false, ghRun } = {}) {
  let falsePositive
  if (noCi) {
    falsePositive = { error: '本次没查 CI' }
  } else {
    const fetched = fetchRuns({ today, cacheFile: path.join(repo, '.claude', 'eng-metrics-cache.json'), refresh, ghRun })
    falsePositive = fetched.error ? { error: fetched.error } : computeFalsePositive(fetched.runs, today)
  }
  return formatLine({ falsePositive }) + formatExpiringPins(repo, today)
}

function main(argv = process.argv.slice(2)) {
  const option = (name) => {
    const index = argv.indexOf(name)
    return index >= 0 ? argv[index + 1] : null
  }
  try {
    const repo = option('--repo') ? path.resolve(option('--repo')) : repoRoot
    if (argv.includes('--context')) {
      console.log(buildContextReport({ repo, from: option('--from'), to: option('--to'), json: argv.includes('--json') }))
      return 0
    }
    console.log(buildReport({ repo, noCi: argv.includes('--no-ci'), refresh: argv.includes('--refresh') }))
  } catch (error) {
    // 永远不阻断：出错就明说这一行没算成。
    console.log(`工程数：今天没算成（${error instanceof Error ? error.message : String(error)}）`)
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main()
