#!/usr/bin/env node
// 工程体系三个数（2026-10-02，由 three-numbers.py 原型改写；2026-11-22 升级为先声明 recurrence_of、后 Simple S-sym 兜底估算、两数严格分报）。
// 输出一行：「逃逸率 x% · 30 天复发 声明 y1% / 旧合同估算 y2% · 门岗误报 z% · 到期合同 声明 N1 份（复发 k1 份） / 旧合同估算 N2 份（复发 k2 份）」。
// **它不作为任何通过条件**：只看趋势，永远 exit 0，任何一项拿不到就明说「—（原因）」，绝不编数字。
//
// 数据源：
//   · 逃逸率  = 根因合同里 detected_by 为 user / post-release 的份数 ÷ 带 detected_by 的份数（v3 新字段，2026-10-02 起才有）；
//               还没有样本时给 `—`。要拿旧复盘的基线可传 --fixes <fixes.csv>（第 7 列「发现者」），口径同原型。
//   · 30 天复发 = 严格拆成两个独立的数，绝不混成一个数（均排除 change_kind === "structural" 的纯重构合同）：
//               ① 声明：已填写 recurrence_of（含显式 null 与显式前任列表）的纠正型合同中，显式指认 30 天内旧合同的占比；
//               ② 旧合同估算：未填写 recurrence_of 的老纠正型合同，用独立留出集选出的 Simple S-sym 兜底规则
//                 （30 天内与更早非 structural 合同共享 ≥1 个非枢纽 shared_boundaries `path::symbol`）估算的占比。
//   · 门岗误报 = Quality Gate 最近取到的运行里，「真实门岗失败过、没改代码又绿了」的占比（排除纯 Mac/环境取消）。
//               两种都算：①重跑变绿——`gh run rerun` 沿用同一个运行号，结论被最后一次覆盖，所以按 attempt > 1 且现在成功来认；
//               ②同一个 head SHA 另起了一次运行并成功。分母是真实红过的运行 = 现在仍失败且非纯环境取消的 + ①。
//               只对这两类候选运行查 jobs API（有界上限），结果缓存；若某次失败/取消 attempt 只有被取消的非汇总 job + Quality Gate 汇总失败，
//               则归入独立的「Mac/环境取消」，不混进「门岗误报」；一旦混有真实 job 失败或 API 不可用，仍保守归入「门岗误报」。
//               只取最近 300 次运行，实际覆盖几天随提交量变，所以括号里印「近 N 天」，不冒充 60 天。
//               gh 数据每天缓存一次（.claude/eng-metrics-cache.json，gitignore 里），不在每次开场都打 API；
//               gh 不可用 / 没登录 → 这一项写「—（今天没查成）」，不写成 0%。
//   · 到期合同 = recurrence_check_on（缺省为合同文件日期 + 30 天）已到的纠正型合同，同样严格拆成「声明」与「旧合同估算」两数。
//               只数 2026-10-02 之后的合同或显式写了 recurrence_check_on 的合同（老合同不追溯）。
//   · --context 单独读取本地纠正型合同与逃逸账本，--from / --to 均含当天，--json 输出两组分母。
//   · 辅助模式 = `--candidates <contract.json>`：按非枢纽共享边界符号 / 边界路径 / 文件交集列出仓库里最相近的候选旧合同，辅助填写 recurrence_of。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { readLedger, moveResolver } from './boundary-owners.mjs'
import { loadEscapeLedger } from './escape-ledger-lib.mjs'
import {
  CONTEXT_ATTRIBUTION_KINDS,
  CONTEXT_ATTRIBUTION_LABELS,
  CONTEXT_LAYERS,
  normalizeContextAttribution,
} from './lib/context-attribution.mjs'
import { contractFileDate } from './lib/root-cause-contract-helpers.mjs'
import { execGhReadSync } from './lib/transientRetry.mjs'
import { REGISTRY_FILE, computeExpiringPins } from './check-supply-chain-pins.mjs'
import { resolveRecurrenceRef } from './root-cause-contracts.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DUE_TRACKING_SINCE = '2026-10-02'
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
const dayDiff = (later, earlier) => Math.round((later - earlier) / DAY)
const pct = (num, den) => `${Math.round((num / den) * 100)}%`
const NOT_PROD = /\.(?:test|spec)\.|\/tests?\/|^docs\/|\.md$/
const normalizeRel = (p) => String(p || '').replaceAll('\\', '/').replace(/^\.\//, '')

function parseRecurrenceOfField(data) {
  const hasField = Object.prototype.hasOwnProperty.call(data, 'recurrence_of') && data.recurrence_of !== undefined
  if (!hasField || data.recurrence_of === null) return { declared: hasField, refs: [] }
  const raw = typeof data.recurrence_of === 'string'
    ? [data.recurrence_of]
    : Array.isArray(data.recurrence_of)
      ? data.recurrence_of
      : []
  const refs = []
  const seen = new Set()
  for (const item of raw) {
    const resolved = resolveRecurrenceRef(item)
    if (!resolved || seen.has(resolved.slug)) continue
    seen.add(resolved.slug)
    refs.push(resolved.slug)
  }
  return { declared: true, refs }
}

/** 搬家跟随只走 boundary-owners.mjs 的唯一读法；台账读不了就当没有搬家记录（这里只是度量，不是门）。 */
function readMoves(repo) {
  try { return moveResolver(readLedger(repo)) } catch { return { follow: () => [] } }
}

function parseContractRecord(fileName, data, moves = { follow: () => [] }) {
  const slug = fileName.replace(/\.root-cause\.json$/, '')
  const contract = `docs/fixes/${fileName}`
  const scope = Array.isArray(data.scope_paths) ? data.scope_paths : []
  const paths = [...new Set(
    [
      ...scope,
      // 范围只跟 scope_paths 的整文件搬家（follow 不带符号 = 只命中没写 symbols 的 moved 行）
      ...scope.flatMap((file) => (typeof file === 'string' ? moves.follow({ contract, path: file }) : [])),
    ]
      .filter((p) => typeof p === 'string' && !NOT_PROD.test(p))
      .map(normalizeRel),
  )]
  const sharedBoundaries = (Array.isArray(data.shared_boundaries) ? data.shared_boundaries : [])
    .filter((b) => b && typeof b === 'object' && typeof b.path === 'string' && b.path.trim() && typeof b.symbol === 'string' && b.symbol.trim())
    .map((b) => ({ path: normalizeRel(b.path.trim()), symbol: b.symbol.trim() }))
  const rec = parseRecurrenceOfField(data)
  return {
    file: fileName,
    slug,
    id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : slug,
    date: contractFileDate(fileName),
    change_kind: data.change_kind ?? 'corrective',
    context: normalizeContextAttribution(data.context),
    problem_type: typeof data.problem_type === 'string' ? data.problem_type : '',
    symptom: typeof data.symptom === 'string' ? data.symptom : '',
    paths,
    shared_boundaries: sharedBoundaries,
    detected_by: data.detected_by,
    recurrence_check_on: data.recurrence_check_on,
    recurrence_of_declared: rec.declared,
    recurrence_of: rec.refs,
  }
}

function dateInWindow(date, from, to) {
  if (!from && !to) return true
  return Boolean(date && (!from || date >= from) && (!to || date <= to))
}

function readContractsWithMeta(repo, { from = null, to = null, datedOnly = false } = {}) {
  const dir = path.join(repo, 'docs', 'fixes')
  const contracts = []
  const moves = readMoves(repo)
  let parseErrors = 0
  if (!fs.existsSync(dir)) return { contracts, parseErrors }
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.root-cause.json')) continue
    const date = contractFileDate(name)
    if ((!date && datedOnly) || !dateInWindow(date, from, to)) continue
    let data
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
    } catch {
      parseErrors++
      continue
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) parseErrors++
    else contracts.push(parseContractRecord(name, data, moves))
  }
  contracts.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.file.localeCompare(b.file))
  return { contracts, parseErrors }
}

export function readContracts(repo = repoRoot) {
  return readContractsWithMeta(repo, { datedOnly: true }).contracts
}

/** 计算枢纽文件阈值（出现在 >3% 合同里，至少 10 份）与每个文件的出现次数。 */
function pathFrequency(contracts) {
  const freq = new Map()
  for (const contract of contracts) {
    for (const p of new Set(contract.paths)) freq.set(p, (freq.get(p) ?? 0) + 1)
  }
  const hub = Math.max(10, Math.floor(contracts.length * 0.03))
  return { freq, hub }
}

/** 去掉枢纽文件（出现在 >3% 合同里的 index / store 之类，不当同类证据），附加非枢纽边界集合。 */
export function withoutHubs(contracts) {
  const { freq, hub } = pathFrequency(contracts)
  return contracts.map((contract) => {
    const nonHubPaths = new Set(contract.paths.filter((p) => (freq.get(p) ?? 0) <= hub))
    const boundaries = Array.isArray(contract.shared_boundaries) ? contract.shared_boundaries : []
    const nonHubBoundarySymbols = new Set()
    const nonHubBoundaryPaths = new Set()
    if (contract.change_kind !== 'structural') {
      for (const b of boundaries) {
        if ((freq.get(b.path) ?? 0) <= hub) {
          nonHubBoundarySymbols.add(`${b.path}::${b.symbol}`)
          nonHubBoundaryPaths.add(b.path)
        }
      }
    }
    return {
      ...contract,
      paths: nonHubPaths,
      boundarySymbols: nonHubBoundarySymbols,
      boundaryPaths: nonHubBoundaryPaths,
    }
  })
}

/** Simple S-sym 兜底规则：排除 structural，且两份合同共享 ≥1 个非枢纽 shared_boundaries（同 path::symbol）。 */
function sameClassFallback(a, b) {
  if (a.change_kind === 'structural' || b.change_kind === 'structural') return false
  for (const sym of a.boundarySymbols) {
    if (b.boundarySymbols.has(sym)) return true
  }
  return false
}

/** 30 天复发：严格拆成声明数（已填 recurrence_of）与旧合同兜底估算（未填 recurrence_of，走 Simple S-sym）。 */
export function computeRecurrence(contracts) {
  const list = withoutHubs(contracts)
  const bySlug = new Map(list.map((c) => [c.slug, c]))
  const declared = { recurred: 0, total: 0 }
  const estimated = { recurred: 0, total: 0 }

  list.forEach((contract, index) => {
    if (contract.change_kind === 'structural') return
    if (contract.recurrence_of_declared) {
      declared.total += 1
      const hit = (contract.recurrence_of ?? []).some((targetSlug) => {
        const target = bySlug.get(targetSlug)
        if (!target || !target.date || !contract.date) return false
        const gap = dayDiff(toDate(contract.date), toDate(target.date))
        return gap >= 0 && gap <= 30
      })
      if (hit) declared.recurred += 1
      return
    }
    estimated.total += 1
    const hit = list.slice(0, index).some((earlier) => {
      if (earlier.change_kind === 'structural') return false
      const gap = dayDiff(toDate(contract.date), toDate(earlier.date))
      return gap > 0 && gap <= 30 && sameClassFallback(contract, earlier)
    })
    if (hit) estimated.recurred += 1
  })
  return { declared, estimated }
}

export function computeEscape(contracts) {
  const withField = contracts.filter((contract) => typeof contract.detected_by === 'string')
  const escaped = withField.filter((contract) => contract.detected_by === 'user' || contract.detected_by === 'post-release').length
  return { escaped, total: withField.length }
}

/** 到期合同：recurrence_check_on（缺省 = 文件日期 + 30 天）<= today，同样严格拆成声明数与旧合同估算数。 */
export function computeDue(contracts, today) {
  const list = withoutHubs(contracts)
  const todayDate = toDate(today)
  const declared = { due: 0, recurredAfter: 0 }
  const estimated = { due: 0, recurredAfter: 0 }

  list.forEach((contract, index) => {
    if (contract.change_kind === 'structural') return
    const tracked = contract.date >= DUE_TRACKING_SINCE || typeof contract.recurrence_check_on === 'string'
    if (!tracked) return
    const checkOn = typeof contract.recurrence_check_on === 'string'
      ? toDate(contract.recurrence_check_on)
      : new Date(toDate(contract.date).getTime() + 30 * DAY)
    if (checkOn > todayDate) return

    const laterExplicit = list.some((candidate) =>
      candidate.slug !== contract.slug
      && candidate.change_kind !== 'structural'
      && toDate(candidate.date) >= toDate(contract.date)
      && toDate(candidate.date) <= todayDate
      && (candidate.recurrence_of ?? []).includes(contract.slug),
    )
    if (contract.recurrence_of_declared) {
      declared.due += 1
      if (laterExplicit) declared.recurredAfter += 1
      return
    }
    estimated.due += 1
    const laterFallback = laterExplicit || list.slice(index + 1).some((candidate) => {
      if (candidate.change_kind === 'structural' || candidate.recurrence_of_declared) return false
      const gap = dayDiff(toDate(candidate.date), toDate(contract.date))
      return gap > 0 && gap <= 30 && sameClassFallback(candidate, contract)
    })
    if (laterFallback) estimated.recurredAfter += 1
  })
  return { declared, estimated }
}

/** 给定一份正在编写的合同，按非枢纽共享边界符号 / 边界路径 / 文件交集列出仓库里最相近的候选旧合同。 */
export function findRecurrenceCandidates(targetContract, contracts, { limit = 10 } = {}) {
  const { freq, hub } = pathFrequency(contracts)
  const targetSlug = targetContract.slug
  const targetPaths = new Set((targetContract.paths ?? []).filter((p) => (freq.get(p) ?? 0) <= hub))
  const targetBoundaries = Array.isArray(targetContract.shared_boundaries) ? targetContract.shared_boundaries : []
  const targetBSym = new Set(targetBoundaries.filter((b) => (freq.get(b.path) ?? 0) <= hub).map((b) => `${b.path}::${b.symbol}`))
  const targetBPath = new Set(targetBoundaries.filter((b) => (freq.get(b.path) ?? 0) <= hub).map((b) => b.path))

  const scored = []
  for (const candidate of contracts) {
    if (candidate.slug === targetSlug) continue
    if (candidate.change_kind === 'structural') continue
    if (targetContract.date && candidate.date && candidate.date > targetContract.date) continue

    const candBoundaries = Array.isArray(candidate.shared_boundaries) ? candidate.shared_boundaries : []
    const sharedBoundarySymbols = [...new Set(
      candBoundaries
        .filter((b) => (freq.get(b.path) ?? 0) <= hub)
        .map((b) => `${b.path}::${b.symbol}`)
        .filter((s) => targetBSym.has(s)),
    )]
    const sharedBoundaryPaths = [...new Set(
      candBoundaries
        .filter((b) => (freq.get(b.path) ?? 0) <= hub)
        .map((b) => b.path)
        .filter((p) => targetBPath.has(p)),
    )]
    const sharedPaths = [...new Set((candidate.paths ?? []).filter((p) => targetPaths.has(p)))]

    if (sharedBoundarySymbols.length === 0 && sharedBoundaryPaths.length === 0 && sharedPaths.length === 0) continue
    scored.push({
      slug: candidate.slug,
      id: candidate.id,
      date: candidate.date,
      problem_type: candidate.problem_type || candidate.symptom.slice(0, 100),
      sharedBoundarySymbols,
      sharedBoundaryPaths,
      sharedPaths,
    })
  }

  scored.sort((a, b) =>
    (b.sharedBoundarySymbols.length > 0) - (a.sharedBoundarySymbols.length > 0)
    || b.sharedBoundarySymbols.length - a.sharedBoundarySymbols.length
    || b.sharedBoundaryPaths.length - a.sharedBoundaryPaths.length
    || b.sharedPaths.length - a.sharedPaths.length
    || String(b.date || '').localeCompare(String(a.date || ''))
    || a.slug.localeCompare(b.slug),
  )
  return scored.slice(0, limit)
}

export function formatCandidates(candidates, targetLabel) {
  if (candidates.length === 0) {
    return `候选旧合同（${targetLabel}）：未找到共享非枢纽边界或文件的相近旧合同（如确认不是复发，请填 "recurrence_of": null）。`
  }
  const lines = [`候选旧合同（${targetLabel}，按共享非枢纽边界符号 > 边界路径 > 文件交集排序，共 ${candidates.length} 条）：`]
  for (const [idx, item] of candidates.entries()) {
    const reasons = []
    if (item.sharedBoundarySymbols.length > 0) reasons.push(`边界符号: ${item.sharedBoundarySymbols.join(', ')}`)
    else if (item.sharedBoundaryPaths.length > 0) reasons.push(`边界路径: ${item.sharedBoundaryPaths.join(', ')}`)
    if (item.sharedPaths.length > 0) reasons.push(`文件交集(${item.sharedPaths.length}): ${item.sharedPaths.slice(0, 4).join(', ')}`)
    lines.push(`  ${idx + 1}. ${item.slug} (${item.date || 'unknown'}) — ${item.problem_type || '(无标题)'}`)
    lines.push(`     ${reasons.join(' | ')}`)
  }
  lines.push('提示：如确属上述某份旧合同复发，请将其 slug 填入 "recurrence_of"；若非复发，请显式填 "recurrence_of": null。')
  return lines.join('\n')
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

export function computeContextMetrics({
  contracts,
  escapeEntries,
  from = null,
  to = null,
  contractParseErrors = 0,
  escapeLoadError = null,
}) {
  const fixes = contracts.filter((c) => c.change_kind !== 'structural' && dateInWindow(c.date, from, to))
  const entries = escapeEntries.filter((entry) => dateInWindow(entry.since, from, to))
  // readContracts 已归一化合同，账本仍保留原始证据字段。
  const contractContext = (value) => (value?.status ? value : normalizeContextAttribution(value))
  return {
    from,
    to,
    contracts: { ...summarizeContexts(fixes, 'slug', contractContext), parseErrors: contractParseErrors },
    escapeLedger: { ...summarizeContexts(entries, 'id', normalizeContextAttribution), loadError: escapeLoadError },
  }
}

export function formatContextReport({ from, to, contracts, escapeLedger }) {
  const lines = [`上下文归因 [${from ?? '*'}..${to ?? '*'}]`]
  for (const [title, source] of Object.entries({ 根因合同: contracts, 逃逸账本: escapeLedger })) {
    const { total, classified, unclassified, invalid, counts, byLayer } = source
    const readStatus =
      'parseErrors' in source ? `parseErrors=${source.parseErrors}` : `loadError=${source.loadError ?? '无'}`
    const stale = counts['stale-context']
    lines.push(
      `${title} total=${total} classified=${classified} unclassified=${unclassified} invalid=${invalid} ${readStatus}`,
      `  过期上下文占比  已分类 ${formatRatio(stale, classified)}  全部 ${formatRatio(stale, total)}`,
      ...CONTEXT_ATTRIBUTION_KINDS.map((kind) => `  ${kind}（${CONTEXT_ATTRIBUTION_LABELS[kind]}） ${counts[kind]}`),
      `  stale-context 分层  ${CONTEXT_LAYERS.map((layer) => `${layer}=${byLayer[layer]}`).join(' ')}`,
    )
  }
  return lines.join('\n')
}

export function buildContextReport({ repo = repoRoot, from = null, to = null, json = false } = {}) {
  const { contracts, parseErrors: contractParseErrors } = readContractsWithMeta(repo, { from, to })
  let escapeEntries = []
  let escapeLoadError = null
  try {
    escapeEntries = loadEscapeLedger(repo)?.entries ?? []
  } catch (error) {
    escapeLoadError = String(error.message ?? error).replaceAll(repo + path.sep, '')
  }
  const metrics = computeContextMetrics({ contracts, escapeEntries, from, to, contractParseErrors, escapeLoadError })
  return json ? JSON.stringify(metrics, null, 2) : formatContextReport(metrics)
}

/** 版本钉到期前 14 天（含已过期）在开工那一行里露面：一行写名字和到期日；没有就空串。登记表读不到也不阻断。 */
export function formatExpiringPins(repo, today) {
  let registry
  try { registry = JSON.parse(fs.readFileSync(path.join(repo, REGISTRY_FILE), 'utf8')) } catch { return '' }
  const todayMs = Date.parse(`${today}T00:00:00Z`)
  const expiring = computeExpiringPins(registry, todayMs)
  if (expiring.length === 0) return ''
  return ` · 版本钉将到期（先看上游再重钉，见 ${REGISTRY_FILE}）：${expiring.map((pin) => `${pin.id} ${pin.reviewBy}`).join('、')}`
}

export function formatLine({ escape, recurrence, falsePositive, due }) {
  const esc = escape.total > 0 ? `${pct(escape.escaped, escape.total)}（${escape.escaped}/${escape.total}）` : '—（合同还没带 detected_by）'
  const rec = `声明 ${formatRatio(recurrence.declared.recurred, recurrence.declared.total)} / 旧合同估算 ${formatRatio(recurrence.estimated.recurred, recurrence.estimated.total)}`
  const fpNote = falsePositive.unclassified > 0 ? `，含 ${falsePositive.unclassified} 次未查明` : ''
  const fp = falsePositive.error
    ? `—（${falsePositive.error}）`
    : falsePositive.failed > 0 ? `${pct(falsePositive.rerunGreen, falsePositive.failed)}（${falsePositive.rerunGreen}/${falsePositive.failed}，近 ${falsePositive.coveredDays} 天${fpNote}）` : '—（窗口内没有失败 run）'
  const infra = falsePositive.error
    ? `—（${falsePositive.error}）`
    : `${falsePositive.infraCancelled ?? 0} 次（近 ${falsePositive.coveredDays} 天）`
  const dueText = `声明 ${due.declared.due} 份（复发 ${due.declared.recurredAfter} 份） / 旧合同估算 ${due.estimated.due} 份（复发 ${due.estimated.recurredAfter} 份）`
  return `逃逸率 ${esc} · 30 天复发 ${rec} · 门岗误报 ${fp} · Mac/环境取消 ${infra} · 到期合同 ${dueText}`
}

/** 带引号的 CSV 解析（复盘 fixes.csv 的字段里有逗号）。 */
export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch !== '\r') field += ch
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

function csvEscapeFromFixes(file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).slice(1).filter((row) => row.length > 6)
  const escaped = rows.filter((row) => ['用户', '发版后', '发版后3天'].includes(row[6])).length
  return { escaped, total: rows.length }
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

export function buildReport({ repo = repoRoot, today = localToday(), fixesCsv = null, noCi = false, refresh = false, ghRun } = {}) {
  const contracts = readContracts(repo)
  const escape = fixesCsv ? csvEscapeFromFixes(fixesCsv) : computeEscape(contracts)
  const recurrence = computeRecurrence(contracts)
  const due = computeDue(contracts, today)
  let falsePositive
  if (noCi) {
    falsePositive = { error: '本次没查 CI' }
  } else {
    const fetched = fetchRuns({ today, cacheFile: path.join(repo, '.claude', 'eng-metrics-cache.json'), refresh, ghRun })
    falsePositive = fetched.error ? { error: fetched.error } : computeFalsePositive(fetched.runs, today)
  }
  return formatLine({ escape, recurrence, falsePositive, due }) + formatExpiringPins(repo, today)
}

function runCandidatesMode(contractPath, repo = repoRoot) {
  const resolved = path.resolve(contractPath)
  const data = JSON.parse(fs.readFileSync(resolved, 'utf8'))
  const target = parseContractRecord(path.basename(resolved), data, readMoves(repo))
  const contracts = readContracts(repo)
  const candidates = findRecurrenceCandidates(target, contracts)
  return formatCandidates(candidates, target.slug)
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
    const candidatePath = option('--candidates')
    if (candidatePath) {
      console.log(runCandidatesMode(candidatePath, repo))
      return 0
    }
    console.log(buildReport({ repo, fixesCsv: option('--fixes'), noCi: argv.includes('--no-ci'), refresh: argv.includes('--refresh') }))
  } catch (error) {
    // 永远不阻断：出错就明说这一行没算成。
    console.log(`工程三个数：今天没算成（${error instanceof Error ? error.message : String(error)}）`)
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main()
