import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
// scripts/eng-metrics.mjs 的行为测试：先声明 recurrence_of、后 Simple S-sym 兜底估算、两数严格分报、--candidates 候选推荐、永远 exit 0。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as engMetrics from './eng-metrics.mjs'
import { ESCAPE_LEDGER_DIR, escapeEntryPath } from './escape-ledger-lib.mjs'
import { CONTEXT_ATTRIBUTION_LABELS, CONTEXT_LAYERS, normalizeContextAttribution } from './lib/context-attribution.mjs'
import { META_FILE } from './lib/entryDirectory.mjs'

const {
  buildReport,
  classifyAttemptJobs,
  classifyRunJobs,
  formatExpiringPins,
  buildContextReport,
  computeContextMetrics,
  formatContextReport,
  computeDue,
  computeEscape,
  computeFalsePositive,
  computeRecurrence,
  fetchRuns,
  findRecurrenceCandidates,
  formatCandidates,
  formatLine,
  parseCsv,
  readContracts,
} = engMetrics

const here = path.dirname(fileURLToPath(import.meta.url))

function repoWith(contracts) {
  const repo = makeTempDir('nomi-eng-metrics-')
  const dir = path.join(repo, 'docs', 'fixes')
  fs.mkdirSync(dir, { recursive: true })
  for (const [name, body] of Object.entries(contracts)) fs.writeFileSync(path.join(dir, name), JSON.stringify(body))
  return repo
}

const contractWith = ({
  files = ['electron/a.ts'],
  boundaries = [],
  change_kind,
  recurrence_of,
  detected_by,
  recurrence_check_on,
  problem_type,
} = {}) => {
  const doc = { scope_paths: files }
  if (boundaries.length > 0) {
    doc.shared_boundaries = boundaries.map(([p, symbol]) => ({ path: p, symbol, responsibility: 'guard' }))
  }
  if (change_kind !== undefined) doc.change_kind = change_kind
  if (recurrence_of !== undefined) doc.recurrence_of = recurrence_of
  if (detected_by !== undefined) doc.detected_by = detected_by
  if (recurrence_check_on !== undefined) doc.recurrence_check_on = recurrence_check_on
  if (problem_type !== undefined) doc.problem_type = problem_type
  return doc
}

test('30 天复发：声明复发（recurrence_of）与旧合同兜底估算（Simple S-sym）严格拆成两个数，排除 structural', () => {
  const repo = repoWith({
    // 旧合同（未填 recurrence_of）
    '2026-10-01-legacy-a.root-cause.json': contractWith({
      files: ['electron/a.ts', 'electron/b.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
    }),
    // 同非枢纽边界符号且 ≤30 天 -> 旧合同兜底命中
    '2026-10-10-legacy-b.root-cause.json': contractWith({
      files: ['electron/a.ts', 'electron/c.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
    }),
    // 仅共享文件/同路径不同符号 -> Simple S-sym 不误报
    '2026-10-12-legacy-c.root-cause.json': contractWith({
      files: ['electron/a.ts', 'electron/b.ts'],
      boundaries: [['electron/a.ts', 'otherSymbol']],
    }),
    // 超过 30 天 -> 不算 30 天复发
    '2026-12-01-legacy-d.root-cause.json': contractWith({
      files: ['electron/a.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
    }),
    // structural 合同 -> 排除出复发分母与命中
    '2026-10-08-struct.root-cause.json': contractWith({
      files: ['electron/a.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
      change_kind: 'structural',
    }),
    // 新合同：显式声明 recurrence_of: null（不复发）
    '2026-10-15-declared-null.root-cause.json': contractWith({
      files: ['electron/a.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
      recurrence_of: null,
    }),
    // 新合同：显式声明 recurrence_of 指向 30 天内旧合同（声明复发）
    '2026-10-20-declared-hit.root-cause.json': contractWith({
      files: ['electron/z.ts'],
      recurrence_of: '2026-10-01-legacy-a',
    }),
    // 新合同：显式声明 recurrence_of 指向超过 30 天的旧合同（不算 30 天内复发）
    '2026-11-25-declared-old.root-cause.json': contractWith({
      files: ['electron/z.ts'],
      recurrence_of: ['2026-10-01-legacy-a.root-cause.json'],
    }),
  })
  const result = computeRecurrence(readContracts(repo))
  assert.deepEqual(result, {
    declared: { recurred: 1, total: 3 },
    estimated: { recurred: 1, total: 4 },
  })
  cleanupTestTemp(repo)
})

test('逃逸率：只数带 detected_by 的合同；没有样本时 formatLine 写「—」不写 0%', () => {
  assert.deepEqual(computeEscape([{ detected_by: 'user' }, { detected_by: 'ci' }, { detected_by: 'post-release' }, {}]), { escaped: 2, total: 3 })
  const line = formatLine({
    escape: computeEscape([]),
    recurrence: { declared: { recurred: 0, total: 0 }, estimated: { recurred: 0, total: 0 } },
    falsePositive: { error: '今天没查成：gh 不可用或没登录' },
    due: { declared: { due: 0, recurredAfter: 0 }, estimated: { due: 0, recurredAfter: 0 } },
  })
  assert.match(line, /逃逸率 —（合同还没带 detected_by）/)
  assert.match(line, /30 天复发 声明 —（0\/0） \/ 旧合同估算 —（0\/0）/)
  assert.match(line, /门岗误报 —（今天没查成/)
  assert.match(line, /Mac\/环境取消 —（今天没查成/)
  assert.match(line, /到期合同 声明 0 份（复发 0 份） \/ 旧合同估算 0 份（复发 0 份）/)
  assert.doesNotMatch(line, /0%/)
})

test('到期合同：声明与旧合同估算分开统计，排除 structural，老合同不追溯', () => {
  const repo = repoWith({
    '2026-09-01-old.root-cause.json': contractWith({
      files: ['electron/a.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
    }),
    // 旧合同到期（2026-11-02），17 天后被同边界符号旧合同命中
    '2026-10-03-legacy-due.root-cause.json': contractWith({
      files: ['electron/a.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
    }),
    '2026-10-20-legacy-again.root-cause.json': contractWith({
      files: ['electron/a.ts'],
      boundaries: [['electron/a.ts', 'guardA']],
    }),
    // structural 到期不计入
    '2026-10-04-struct-due.root-cause.json': contractWith({
      files: ['electron/a.ts'],
      change_kind: 'structural',
    }),
    // 声明合同到期（2026-11-04），被后继合同显式 recurrence_of 指认
    '2026-10-05-declared-due.root-cause.json': contractWith({
      files: ['electron/x.ts'],
      recurrence_of: null,
    }),
    '2026-10-25-declared-followup.root-cause.json': contractWith({
      files: ['electron/y.ts'],
      recurrence_of: '2026-10-05-declared-due',
    }),
    // 显式声明 recurrence_of: null 的后继合同即使共享边界符号，也不得被兜底估算覆盖为前任复发
    '2026-10-10-legacy-clean.root-cause.json': contractWith({
      files: ['electron/clean.ts'],
      boundaries: [['electron/clean.ts', 'guardClean']],
    }),
    '2026-10-18-declared-not-recurrence.root-cause.json': contractWith({
      files: ['electron/clean.ts'],
      boundaries: [['electron/clean.ts', 'guardClean']],
      recurrence_of: null,
    }),
    // 同日显式指认（后继 slug 字母序排在前任之前）也必须计入前任到期复发
    '2026-10-06-zzz-first.root-cause.json': contractWith({
      files: ['electron/same-day.ts'],
      recurrence_of: null,
    }),
    '2026-10-06-aaa-second.root-cause.json': contractWith({
      files: ['electron/same-day.ts'],
      recurrence_of: '2026-10-06-zzz-first',
    }),
    // 显式 recurrence_check_on 在未来
    '2026-12-01-explicit.root-cause.json': contractWith({
      files: ['electron/k.ts'],
      recurrence_of: null,
      recurrence_check_on: '2026-12-31',
    }),
  })
  const contracts = readContracts(repo)
  assert.deepEqual(computeDue(contracts, '2026-11-15'), {
    declared: { due: 3, recurredAfter: 2 },
    estimated: { due: 2, recurredAfter: 1 },
  })
  assert.deepEqual(computeDue(contracts, '2026-11-20'), {
    declared: { due: 4, recurredAfter: 2 },
    estimated: { due: 3, recurredAfter: 1 },
  })
  assert.deepEqual(computeDue(contracts, '2026-10-05'), {
    declared: { due: 0, recurredAfter: 0 },
    estimated: { due: 0, recurredAfter: 0 },
  })
  assert.deepEqual(computeDue(contracts, '2027-01-02'), {
    declared: { due: 6, recurredAfter: 2 },
    estimated: { due: 3, recurredAfter: 1 },
  })
  cleanupTestTemp(repo)
})

test('--candidates 候选推荐：优先共享非枢纽边界符号，其次边界路径与文件交集，排除自身与 structural', () => {
  const repo = repoWith({
    '2026-10-01-exact-sym.root-cause.json': contractWith({
      files: ['electron/pay.ts', 'electron/outbox.ts'],
      boundaries: [['electron/pay.ts', 'submitOnce']],
      problem_type: 'paid submit blind resend',
    }),
    '2026-10-05-same-path.root-cause.json': contractWith({
      files: ['electron/pay.ts', 'electron/other.ts'],
      boundaries: [['electron/pay.ts', 'otherHelper']],
      problem_type: 'same boundary file different symbol',
    }),
    '2026-10-08-file-only.root-cause.json': contractWith({
      files: ['electron/outbox.ts', 'electron/unrelated.ts'],
      boundaries: [['electron/unrelated.ts', 'noop']],
      problem_type: 'only scope file overlap',
    }),
    '2026-10-09-struct.root-cause.json': contractWith({
      files: ['electron/pay.ts'],
      boundaries: [['electron/pay.ts', 'submitOnce']],
      change_kind: 'structural',
      problem_type: 'structural refactor',
    }),
    '2026-10-10-draft.root-cause.json': contractWith({
      files: ['electron/pay.ts', 'electron/outbox.ts'],
      boundaries: [['electron/pay.ts', 'submitOnce']],
      problem_type: 'new draft contract',
    }),
  })
  const contracts = readContracts(repo)
  const target = contracts.find((c) => c.slug === '2026-10-10-draft')
  const candidates = findRecurrenceCandidates(target, contracts)
  assert.deepEqual(
    candidates.map((c) => c.slug),
    ['2026-10-01-exact-sym', '2026-10-05-same-path', '2026-10-08-file-only'],
  )
  assert.deepEqual(candidates[0].sharedBoundarySymbols, ['electron/pay.ts::submitOnce'])
  const text = formatCandidates(candidates, target.slug)
  assert.match(text, /2026-10-01-exact-sym/)
  assert.match(text, /electron\/pay\.ts::submitOnce/)

  const draftPath = path.join(repo, 'docs', 'fixes', '2026-10-10-draft.root-cause.json')
  const cli = spawnSync(process.execPath, [path.join(here, 'eng-metrics.mjs'), '--candidates', draftPath, '--repo', repo], { encoding: 'utf8' })
  assert.equal(cli.status, 0)
  assert.match(cli.stdout, /2026-10-01-exact-sym/)
  assert.doesNotMatch(cli.stdout, /2026-10-09-struct/)
  cleanupTestTemp(repo)
})

test('门岗误报代理：失败 run 的同一 head SHA 后来又成功 = 重跑就绿；窗口外不算', () => {
  const runs = [
    { sha: 'a', conclusion: 'failure', createdAt: '2026-10-01T00:00:00Z' },
    { sha: 'a', conclusion: 'success', createdAt: '2026-10-01T01:00:00Z' },
    { sha: 'b', conclusion: 'failure', createdAt: '2026-10-01T00:00:00Z' },
    { sha: 'c', conclusion: 'failure', createdAt: '2025-01-01T00:00:00Z' },
  ]
  assert.deepEqual(computeFalsePositive(runs, '2026-10-02'), { rerunGreen: 1, failed: 2, infraCancelled: 0, coveredDays: 2 })
})

test('门岗误报：重跑沿用同一个运行号、结论被覆盖成成功——按 attempt > 1 认出来，不再算成 0', () => {
  const runs = [
    { sha: 'a', conclusion: 'success', createdAt: '2026-11-20T02:00:00Z', attempt: 2 },
    { sha: 'b', conclusion: 'failure', createdAt: '2026-11-20T03:00:00Z', attempt: 1 },
    { sha: 'c', conclusion: 'failure', createdAt: '2026-11-20T04:00:00Z', attempt: 2 },
    { sha: 'd', conclusion: 'success', createdAt: '2026-11-20T05:00:00Z', attempt: 1 },
    { sha: 'e', conclusion: 'cancelled', createdAt: '2026-11-13T05:00:00Z', attempt: 1 },
  ]
  assert.deepEqual(computeFalsePositive(runs, '2026-11-21'), { rerunGreen: 1, failed: 3, infraCancelled: 0, coveredDays: 9 })
  const blind = computeFalsePositive(runs.map((run) => ({ sha: run.sha, conclusion: run.conclusion, createdAt: run.createdAt })), '2026-11-21')
  assert.equal(blind.rerunGreen, 0)
})

test('门岗误报与 Mac/环境取消分列：(a) 真实门岗抖动 (b) 纯环境取消 (c) 混合失败 (d) API 失败回退', () => {
  // classifyAttemptJobs 直接分类
  assert.equal(classifyAttemptJobs([
    { name: 'Mac Package', conclusion: 'cancelled' },
    { name: 'Unit (1)', conclusion: 'success' },
    { name: 'Quality Gate', conclusion: 'failure' },
  ]), 'infra-cancelled')
  assert.equal(classifyAttemptJobs([
    { name: 'Mac Package', conclusion: 'cancelled' },
    { name: 'Unit (1)', conclusion: 'failure' },
    { name: 'Quality Gate', conclusion: 'failure' },
  ]), 'real-failure')
  assert.equal(classifyAttemptJobs([
    { name: 'Contracts', conclusion: 'failure' },
    { name: 'Quality Gate', conclusion: 'failure' },
  ]), 'real-failure')

  const repo = repoWith({})
  const cacheFile = path.join(repo, '.claude', 'eng-metrics-cache.json')
  const listJson = JSON.stringify([
    // (a) 真实门岗抖动：run 101 attempt 1 里 Contracts 真失败
    { databaseId: 101, headSha: 'sha-real', conclusion: 'success', createdAt: '2026-12-20T01:00:00Z', attempt: 2 },
    // (b) 纯 Mac/环境取消（重跑变绿）：run 102 attempt 1 仅 Mac Package cancelled + Quality Gate 汇总 failure
    { databaseId: 102, headSha: 'sha-mac', conclusion: 'success', createdAt: '2026-12-20T02:00:00Z', attempt: 2 },
    // (b2) 纯 Mac/环境取消（同 SHA 另起成功）：run 103 失败后 run 104 成功
    { databaseId: 103, headSha: 'sha-same', conclusion: 'failure', createdAt: '2026-12-20T03:00:00Z', attempt: 1 },
    { databaseId: 104, headSha: 'sha-same', conclusion: 'success', createdAt: '2026-12-20T04:00:00Z', attempt: 1 },
    // (c) 混合运行（同 attempt 内既有真实失败又有 Mac 取消）：算真实门岗抖动
    { databaseId: 105, headSha: 'sha-mixed-same', conclusion: 'success', createdAt: '2026-12-20T05:00:00Z', attempt: 2 },
    // (c2) 混合运行（跨 attempt：attempt 2 是 Mac 取消，attempt 1 是真实 Unit 失败）：算真实门岗抖动
    { databaseId: 106, headSha: 'sha-mixed-multi', conclusion: 'success', createdAt: '2026-12-20T06:00:00Z', attempt: 3 },
    // (d) API 失败回退：jobs API 抛错 -> 不阻断，保守归入真实门岗误报
    { databaseId: 107, headSha: 'sha-api-err', conclusion: 'success', createdAt: '2026-12-20T07:00:00Z', attempt: 2 },
    // 普通仍失败 run
    { databaseId: 108, headSha: 'sha-still-red', conclusion: 'failure', createdAt: '2026-12-20T08:00:00Z', attempt: 1 },
    // 普通一次过 run（不得被查 jobs API）
    { databaseId: 109, headSha: 'sha-green', conclusion: 'success', createdAt: '2026-12-20T09:00:00Z', attempt: 1 },
  ])
  const jobsByRunId = {
    101: [
      { run_attempt: 1, name: 'Contracts', conclusion: 'failure' },
      { run_attempt: 1, name: 'Quality Gate', conclusion: 'failure' },
      { run_attempt: 2, name: 'Quality Gate', conclusion: 'success' },
    ],
    102: [
      { run_attempt: 1, name: 'Mac Package', conclusion: 'cancelled' },
      { run_attempt: 1, name: 'Unit (1)', conclusion: 'success' },
      { run_attempt: 1, name: 'Quality Gate', conclusion: 'failure' },
      { run_attempt: 2, name: 'Quality Gate', conclusion: 'success' },
    ],
    103: [
      { run_attempt: 1, name: 'Mac Package', conclusion: 'cancelled' },
      { run_attempt: 1, name: 'Quality Gate', conclusion: 'failure' },
    ],
    105: [
      { run_attempt: 1, name: 'Mac Package', conclusion: 'cancelled' },
      { run_attempt: 1, name: 'Unit (1)', conclusion: 'failure' },
      { run_attempt: 1, name: 'Quality Gate', conclusion: 'failure' },
    ],
    106: [
      { run_attempt: 1, name: 'Unit (2)', conclusion: 'timed_out' },
      { run_attempt: 1, name: 'Quality Gate', conclusion: 'failure' },
      { run_attempt: 2, name: 'Mac Package', conclusion: 'cancelled' },
      { run_attempt: 2, name: 'Quality Gate', conclusion: 'failure' },
    ],
  }
  // 分页截断时，没有看到真实失败就返回 undefined，不得误标为纯环境取消；看到真实失败则直接判 real-failure
  assert.equal(classifyRunJobs(jobsByRunId[102], [1], 120), undefined)
  assert.equal(classifyRunJobs(jobsByRunId[101], [1], 120), 'real-failure')
  const apiCalls = []
  const ghRun = (args) => {
    if (args[0] === 'run') return listJson
    const match = /runs\/(\d+)\/jobs\?filter=all&per_page=100/.exec(args[1] ?? '')
    assert.ok(match, `unexpected gh api route: ${args.join(' ')}`)
    const runId = match[1]
    apiCalls.push(runId)
    if (runId === '107') throw new Error('gh api unavailable')
    const jobs = jobsByRunId[runId] ?? []
    return JSON.stringify({ total_count: jobs.length, jobs })
  }
  const fetched = fetchRuns({ today: '2026-12-21', cacheFile, ghRun })
  assert.equal(fetched.error, undefined)
  assert.ok(!apiCalls.includes('108') && !apiCalls.includes('109'), '只查 rerun-green / same-sha-green 候选')
  const fp = computeFalsePositive(fetched.runs, '2026-12-21')
  // 真实抖动：101 + 105 + 106 + 107(API 失败保守归入，标 unclassified=1) = 4；真实失败分母：4 + 108(still-red) = 5；纯环境取消：102 + 103 = 2
  assert.deepEqual(fp, { rerunGreen: 4, failed: 5, infraCancelled: 2, unclassified: 1, coveredDays: 2 })
  const line = formatLine({
    escape: { escaped: 0, total: 0 },
    recurrence: { declared: { recurred: 0, total: 0 }, estimated: { recurred: 0, total: 0 } },
    falsePositive: fp,
    due: { declared: { due: 0, recurredAfter: 0 }, estimated: { due: 0, recurredAfter: 0 } },
  })
  assert.match(line, /门岗误报 80%（4\/5，近 2 天，含 1 次未查明）/)
  assert.match(line, /Mac\/环境取消 2 次（近 2 天）/)
  cleanupTestTemp(repo)
})

test('门岗误报那一段印出实际覆盖的天数；缺字段的旧缓存当天作废重取', () => {
  const line = formatLine({
    escape: { escaped: 0, total: 0 },
    recurrence: { declared: { recurred: 0, total: 0 }, estimated: { recurred: 0, total: 0 } },
    falsePositive: { rerunGreen: 8, failed: 39, infraCancelled: 0, coveredDays: 9 },
    due: { declared: { due: 0, recurredAfter: 0 }, estimated: { due: 0, recurredAfter: 0 } },
  })
  assert.match(line, /门岗误报 21%（8\/39，近 9 天）/)
  assert.match(line, /Mac\/环境取消 0 次（近 9 天）/)
  const repo = repoWith({})
  const cacheFile = path.join(repo, '.claude', 'eng-metrics-cache.json')
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
  fs.writeFileSync(cacheFile, JSON.stringify({
    date: '2026-11-21',
    shape: 'sha,conclusion,createdAt,attempt',
    runs: [{ sha: 'old', conclusion: 'failure', createdAt: '2026-11-20T00:00:00Z', attempt: 1 }],
  }))
  const ghRun = () => JSON.stringify([{ headSha: 'a', conclusion: 'success', createdAt: '2026-11-20T02:00:00Z', attempt: 2 }])
  assert.deepEqual(fetchRuns({ today: '2026-11-21', cacheFile, ghRun }).runs, [{ id: null, sha: 'a', conclusion: 'success', createdAt: '2026-11-20T02:00:00Z', attempt: 2 }])
  cleanupTestTemp(repo)
})

test('CI 数据每天只打一次 API：同一天第二次读缓存；gh 不可用时明说没查成，不用旧缓存冒充', () => {
  const repo = repoWith({})
  const cacheFile = path.join(repo, '.claude', 'eng-metrics-cache.json')
  let calls = 0
  const ghRun = () => {
    calls += 1
    return JSON.stringify([{ headSha: 'a', conclusion: 'failure', createdAt: '2026-10-01T00:00:00Z' }])
  }
  assert.equal(fetchRuns({ today: '2026-10-02', cacheFile, ghRun }).runs.length, 1)
  assert.equal(fetchRuns({ today: '2026-10-02', cacheFile, ghRun }).runs.length, 1)
  assert.equal(calls, 1)
  const broken = () => {
    throw new Error('no gh')
  }
  assert.match(fetchRuns({ today: '2026-10-03', cacheFile, ghRun: broken }).error, /今天没查成/)
  cleanupTestTemp(repo)
})

test('buildReport 把四项拼成一行且复发两数分报；parseCsv 认带引号的逗号', () => {
  const repo = repoWith({
    '2026-10-03-new.root-cause.json': contractWith({
      files: ['electron/a.ts', 'electron/b.ts'],
      detected_by: 'user',
      recurrence_of: null,
    }),
  })
  const line = buildReport({ repo, today: '2026-11-20', noCi: true })
  assert.match(
    line,
    /^逃逸率 100%（1\/1） · 30 天复发 声明 0%（0\/1） \/ 旧合同估算 —（0\/0） · 门岗误报 —（本次没查 CI） · Mac\/环境取消 —（本次没查 CI） · 到期合同 声明 1 份（复发 0 份） \/ 旧合同估算 0 份（复发 0 份）$/,
  )
  assert.deepEqual(parseCsv('a,"b,c",d\n1,2,3\n'), [['a', 'b,c', 'd'], ['1', '2', '3']])
  cleanupTestTemp(repo)
})

test('版本钉到期提示：差 13 天出现在开工那一行，差 30 天不出现', () => {
  const repo = repoWith({})
  fs.mkdirSync(path.join(repo, 'docs/engineering'), { recursive: true })
  fs.writeFileSync(
    path.join(repo, 'docs/engineering/supply-chain-pins.json'),
    JSON.stringify({ pins: [{ id: 'near-pin', reviewBy: '2026-12-28' }, { id: 'far-pin', reviewBy: '2027-01-14' }] }),
  )
  const near = formatExpiringPins(repo, '2026-12-15')
  assert.match(near, /near-pin 2026-12-28/)
  assert.doesNotMatch(near, /far-pin/)
  assert.equal(formatExpiringPins(repo, '2026-11-28'), '') // near 差 30 天、far 差 47 天
  assert.match(buildReport({ repo, today: '2026-12-15', noCi: true }), / · 版本钉将到期.*near-pin 2026-12-28$/)
  cleanupTestTemp(repo)
})

test('命令行永远 exit 0，且只打印一行', () => {
  const result = spawnSync(process.execPath, [path.join(here, 'eng-metrics.mjs'), '--no-ci'], { encoding: 'utf8' })
  assert.equal(result.status, 0)
  assert.equal(result.stdout.trim().split('\n').length, 1)
  assert.match(
    result.stdout,
    /逃逸率 .* · 30 天复发 声明 .* \/ 旧合同估算 .* · 门岗误报 .* · Mac\/环境取消 .* · 到期合同 声明 \d+ 份（复发 \d+ 份） \/ 旧合同估算 \d+ 份（复发 \d+ 份）/,
  )
})

function writeEscapes(repo, entries) {
  const dir = path.join(repo, ESCAPE_LEDGER_DIR)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, META_FILE), '{}')
  for (const entry of entries) fs.writeFileSync(path.join(repo, escapeEntryPath(entry.id)), JSON.stringify(entry))
}

function contextCli(repo, ...flags) {
  const args = [path.join(here, 'eng-metrics.mjs'), '--context', '--repo', repo, ...flags]
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(fs.existsSync(path.join(repo, '.claude/eng-metrics-cache.json')), false)
  return result.stdout.trim()
}

test('context 历史缺失为未分类，合同与逃逸各自按身份去重，排除结构重构', () => {
  const legacy = { slug: 'same', date: '2026-12-14' }
  const escape = { id: 'same', since: legacy.date }
  const metrics = computeContextMetrics({
    contracts: [legacy, legacy, { ...legacy, slug: 'refactor', change_kind: 'structural' }],
    escapeEntries: [escape, escape],
  })
  for (const source of [metrics.contracts, metrics.escapeLedger]) {
    assert.equal(source.total, 1)
    assert.equal(source.classified, 0)
    assert.equal(source.unclassified, 1)
    assert.equal(source.counts['not-context-related'], 0)
    assert.equal(source.staleContextRateOverClassified, null)
    assert.equal(source.staleContextRateOverTotal, 0)
  }
})

test('context 归因错误不能增加枚举键或产生 NaN，账本原始数据不能自报有效', () => {
  const context = { status: 'valid', kind: 'stale-context', layer: 'G' }
  const { contracts, escapeLedger } = computeContextMetrics({
    contracts: [
      { slug: 'layer', context },
      { slug: 'kind', context: { status: 'valid', kind: 'unknown', layer: null } },
    ],
    escapeEntries: [{ id: 'invalid', context: { ...context, layer: 'A' } }],
  })
  assert.equal(contracts.invalid, 2)
  assert.equal(escapeLedger.invalid, 1)
  for (const source of [contracts, escapeLedger]) {
    assert.equal(source.classified, 0)
    assert.deepEqual(Object.values(source.counts), [0, 0, 0, 0])
    assert.deepEqual(Object.values(source.byLayer), [0, 0, 0, 0, 0, 0])
  }
})

test('context 四类与各层按来源独立计数，已分类和全部的分母不同', () => {
  const evidence = '使用旧版配置复现了问题'
  const contexts = [
    ...CONTEXT_LAYERS.map((layer) => ({
      kind: 'stale-context',
      layer,
      source: '旧配置',
      authoritative: '主配置',
      evidence,
    })),
    { kind: 'runtime-stale', evidence },
    { kind: 'multi-source-drift', evidence },
    { kind: 'not-context-related' },
    undefined,
    { kind: 'stale-context', layer: 'A' },
    null,
  ]
  const contracts = contexts.map((context, index) => ({
    slug: String(index),
    context: normalizeContextAttribution(context),
  }))
  const escapeEntries = contexts.slice(1).map((context, index) => ({ id: String(index), context }))
  const metrics = computeContextMetrics({ contracts, escapeEntries })
  for (const [source, stale] of [
    [metrics.contracts, 6],
    [metrics.escapeLedger, 5],
  ]) {
    assert.equal(source.total, stale + 6)
    assert.equal(source.classified, stale + 3)
    assert.equal(source.unclassified, 1)
    assert.equal(source.invalid, 2)
    assert.deepEqual(source.counts, {
      'stale-context': stale,
      'runtime-stale': 1,
      'multi-source-drift': 1,
      'not-context-related': 1,
    })
    assert.deepEqual(source.byLayer, { A: stale - 5, B: 1, C: 1, D: 1, E: 1, F: 1 })
    assert.equal(source.staleContextRateOverClassified, stale / (stale + 3))
    assert.equal(source.staleContextRateOverTotal, stale / (stale + 6))
  }
  const text = formatContextReport(metrics)
  for (const [kind, label] of Object.entries(CONTEXT_ATTRIBUTION_LABELS)) {
    assert.ok(text.includes(kind))
    assert.ok(text.includes(label))
  }
  assert.match(text, /6\/9.*6\/12/)
  assert.match(text, /5\/8.*5\/11/)
})

test('context CLI 本地读取闭区间，区分非法归因、损坏合同与无法读取的账本', (t) => {
  const from = '2026-12-15'
  const to = '2027-01-13'
  const context = { kind: 'not-context-related' }
  const repo = repoWith({
    '2026-12-14-before.root-cause.json': {},
    '2026-12-15-start.root-cause.json': { context },
    '2027-01-13-end.root-cause.json': { context: { kind: 'bogus' } },
    '2027-01-14-after.root-cause.json': { context },
    'undated.root-cause.json': {},
  })
  t.after(() => cleanupTestTemp(repo))
  for (const date of ['2026-12-14', from]) {
    fs.writeFileSync(path.join(repo, 'docs/fixes', date + '-broken.root-cause.json'), '{bad JSON')
  }
  writeEscapes(repo, [
    { id: 'before', since: '2026-12-14' },
    { id: 'start', since: from, context },
    { id: 'end', since: to, context: [] },
    { id: 'after', since: '2027-01-14' },
  ])
  const records = readContracts(repo)
  assert.equal(records.length, 4)
  assert.deepEqual(records[0].context, normalizeContextAttribution(undefined))
  assert.deepEqual(records[1].context, normalizeContextAttribution(context))
  const args = ['--from', from, '--to', to]
  const json = JSON.parse(contextCli(repo, ...args, '--json'))
  assert.deepEqual(json, JSON.parse(buildContextReport({ repo, from, to, json: true })))
  assert.equal(json.contracts.parseErrors, 1)
  assert.equal(json.escapeLedger.loadError, null)
  for (const source of [json.contracts, json.escapeLedger]) {
    assert.equal(source.total, 2)
    assert.equal(source.invalid, 1)
    assert.equal(source.counts['not-context-related'], 1)
  }
  const text = contextCli(repo, ...args)
  assert.ok(text.includes(`[${from}..${to}]`))
  assert.match(text, /parseErrors=1/)
  assert.match(text, /invalid=1/)
  fs.writeFileSync(path.join(repo, escapeEntryPath('end')), '{')
  const broken = JSON.parse(contextCli(repo, '--json'))
  assert.match(broken.escapeLedger.loadError, /end\.json/)
  assert.equal(broken.contracts.parseErrors, 2)
  assert.equal(broken.contracts.unclassified, 2)
})

test('context 无样本时报告两组零值与空比例，命令行保持成功', (t) => {
  const repo = repoWith({})
  t.after(() => cleanupTestTemp(repo))
  writeEscapes(repo, [])
  const empty = computeContextMetrics({ contracts: [], escapeEntries: [] })
  assert.deepEqual(JSON.parse(contextCli(repo, '--json')), empty)
  for (const source of [empty.contracts, empty.escapeLedger]) {
    assert.deepEqual([source.total, source.classified, source.unclassified, source.invalid], [0, 0, 0, 0])
    assert.deepEqual(Object.values(source.counts), [0, 0, 0, 0])
    assert.deepEqual(Object.values(source.byLayer), [0, 0, 0, 0, 0, 0])
    assert.equal(source.staleContextRateOverClassified, null)
    assert.equal(source.staleContextRateOverTotal, null)
  }
  assert.equal(empty.contracts.parseErrors, 0)
  assert.equal(empty.escapeLedger.loadError, null)
  const text = contextCli(repo, '--no-ci')
  assert.equal(text, formatContextReport(empty))
  assert.match(text, /根因合同/)
  assert.match(text, /逃逸账本/)
  assert.equal(text.split('—（0/0）').length - 1, 4)
  assert.doesNotMatch(text, /NaN|Infinity/)
})
