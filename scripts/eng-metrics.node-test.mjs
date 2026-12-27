import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
// scripts/eng-metrics.mjs 的行为测试：门岗误报、Mac/环境取消、版本钉到期、逃逸账本上下文归因、永远 exit 0。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as engMetrics from './eng-metrics.mjs'
import { ESCAPE_LEDGER_DIR, escapeEntryPath } from './escape-ledger-lib.mjs'
import { CONTEXT_ATTRIBUTION_LABELS, CONTEXT_LAYERS } from './lib/context-attribution.mjs'
import { META_FILE } from './lib/entryDirectory.mjs'

const {
  buildReport,
  classifyAttemptJobs,
  classifyRunJobs,
  formatExpiringPins,
  buildContextReport,
  computeContextMetrics,
  formatContextReport,
  computeFalsePositive,
  fetchRuns,
  formatLine,
} = engMetrics

const here = path.dirname(fileURLToPath(import.meta.url))

const repoWith = () => makeTempDir('nomi-eng-metrics-')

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

  const repo = repoWith()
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
    falsePositive: fp,
  })
  assert.match(line, /门岗误报 80%（4\/5，近 2 天，含 1 次未查明）/)
  assert.match(line, /Mac\/环境取消 2 次（近 2 天）/)
  cleanupTestTemp(repo)
})

test('门岗误报那一段印出实际覆盖的天数；缺字段的旧缓存当天作废重取', () => {
  const line = formatLine({
    falsePositive: { rerunGreen: 8, failed: 39, infraCancelled: 0, coveredDays: 9 },
  })
  assert.match(line, /门岗误报 21%（8\/39，近 9 天）/)
  assert.match(line, /Mac\/环境取消 0 次（近 9 天）/)
  const repo = repoWith()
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
  const repo = repoWith()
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

test('buildReport 拼成一行，不再带依赖根因合同的三项', () => {
  const line = buildReport({ repo: repoWith(), today: '2026-11-20', noCi: true })
  assert.match(line, /^门岗误报 —（本次没查 CI） · Mac\/环境取消 —/)
  assert.doesNotMatch(line, /逃逸率|复发|到期合同/)
})

test('版本钉到期提示：差 13 天出现在开工那一行，差 30 天不出现', () => {
  const repo = repoWith()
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
  assert.match(result.stdout, /^门岗误报 .* · Mac\/环境取消 /)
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

test('context 历史缺失为未分类，逃逸账本按身份去重', () => {
  const escape = { id: 'same', since: '2026-12-14' }
  const { escapeLedger } = computeContextMetrics({ escapeEntries: [escape, escape] })
  assert.equal(escapeLedger.total, 1)
  assert.equal(escapeLedger.classified, 0)
  assert.equal(escapeLedger.unclassified, 1)
  assert.equal(escapeLedger.counts['not-context-related'], 0)
  assert.equal(escapeLedger.staleContextRateOverClassified, null)
  assert.equal(escapeLedger.staleContextRateOverTotal, 0)
})

test('context 归因错误不能增加枚举键或产生 NaN，账本原始数据不能自报有效', () => {
  const context = { status: 'valid', kind: 'stale-context', layer: 'G' }
  const { escapeLedger } = computeContextMetrics({
    escapeEntries: [
      { id: 'invalid', context: { ...context, layer: 'A' } },
      { id: 'kind', context: { status: 'valid', kind: 'unknown', layer: null } },
    ],
  })
  assert.equal(escapeLedger.invalid, 2)
  assert.equal(escapeLedger.classified, 0)
  assert.deepEqual(Object.values(escapeLedger.counts), [0, 0, 0, 0])
  assert.deepEqual(Object.values(escapeLedger.byLayer), [0, 0, 0, 0, 0, 0])
})

test('context 四类与各层独立计数，已分类和全部的分母不同', () => {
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
  const escapeEntries = contexts.map((context, index) => ({ id: String(index), context }))
  const metrics = computeContextMetrics({ escapeEntries })
  const source = metrics.escapeLedger
  assert.equal(source.total, 12)
  assert.equal(source.classified, 9)
  assert.equal(source.unclassified, 1)
  assert.equal(source.invalid, 2)
  assert.deepEqual(source.counts, { 'stale-context': 6, 'runtime-stale': 1, 'multi-source-drift': 1, 'not-context-related': 1 })
  assert.deepEqual(source.byLayer, { A: 1, B: 1, C: 1, D: 1, E: 1, F: 1 })
  assert.equal(source.staleContextRateOverClassified, 6 / 9)
  assert.equal(source.staleContextRateOverTotal, 6 / 12)
  const text = formatContextReport(metrics)
  for (const [kind, label] of Object.entries(CONTEXT_ATTRIBUTION_LABELS)) {
    assert.ok(text.includes(kind))
    assert.ok(text.includes(label))
  }
  assert.match(text, /6\/9.*6\/12/)
})

test('context CLI 本地读取闭区间，区分非法归因与无法读取的账本', (t) => {
  const from = '2026-12-15'
  const to = '2027-01-13'
  const repo = repoWith()
  t.after(() => cleanupTestTemp(repo))
  writeEscapes(repo, [
    { id: 'before', since: '2026-12-14' },
    { id: 'start', since: from, context: { kind: 'not-context-related' } },
    { id: 'end', since: to, context: [] },
    { id: 'after', since: '2027-01-14' },
  ])
  const args = ['--from', from, '--to', to]
  const json = JSON.parse(contextCli(repo, ...args, '--json'))
  assert.deepEqual(json, JSON.parse(buildContextReport({ repo, from, to, json: true })))
  assert.equal(json.escapeLedger.loadError, null)
  assert.equal(json.escapeLedger.total, 2)
  assert.equal(json.escapeLedger.invalid, 1)
  assert.equal(json.escapeLedger.counts['not-context-related'], 1)
  const text = contextCli(repo, ...args)
  assert.ok(text.includes(`[${from}..${to}]`))
  assert.match(text, /invalid=1/)
  fs.writeFileSync(path.join(repo, escapeEntryPath('end')), '{')
  const broken = JSON.parse(contextCli(repo, '--json'))
  assert.match(broken.escapeLedger.loadError, /end\.json/)
})

test('context 无样本时报告零值与空比例，命令行保持成功', (t) => {
  const repo = repoWith()
  t.after(() => cleanupTestTemp(repo))
  writeEscapes(repo, [])
  const empty = computeContextMetrics({ escapeEntries: [] })
  assert.deepEqual(JSON.parse(contextCli(repo, '--json')), empty)
  const source = empty.escapeLedger
  assert.deepEqual([source.total, source.classified, source.unclassified, source.invalid], [0, 0, 0, 0])
  assert.equal(source.staleContextRateOverClassified, null)
  assert.equal(source.staleContextRateOverTotal, null)
  assert.equal(source.loadError, null)
  const text = contextCli(repo, '--no-ci')
  assert.equal(text, formatContextReport(empty))
  assert.match(text, /逃逸账本/)
  assert.equal(text.split('—（0/0）').length - 1, 2)
  assert.doesNotMatch(text, /NaN|Infinity/)
})
