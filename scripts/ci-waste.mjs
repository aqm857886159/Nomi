#!/usr/bin/env node
// pnpm run report:ci-waste -- --since 24h
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { baseComparison } from './check-fresh-base.mjs'
import { PR_BODY_WORKFLOW_NAME } from './lib/prBodyCheck.mjs'
import { execGhReadSync } from './lib/transientRetry.mjs'

const minute = 60_000
const units = { m: minute, h: 60 * minute, d: 1440 * minute }
const labels = {
  main: 'main consecutive runs',
  update: 'update-branch reruns',
  cancelled: 'cancelled mid-flight pushes',
  body: 'PR-body-only failures',
  behind: 'behind-only merges',
}

export function sinceMs(value, now) {
  const match = /^([1-9]\d*)([mhd])$/.exec(value)
  const time = match && now - Number(match[1]) * units[match[2]]
  if (!Number.isSafeInteger(time) || time < 0) throw new Error('用法：pnpm run report:ci-waste -- --since 24h（m / h / d）')
  return time
}

export function collectRuns({ since, now, read = execGhReadSync }) {
  function pages(endpoint, key) {
    const args = ['api', `repos/{owner}/{repo}/actions/runs${endpoint}&per_page=100`, '--paginate', '--slurp']
    const data = JSON.parse(read(args, { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 }))
    if (key === 'workflow_runs' && data[0]?.total_count > 1000) throw new Error('GitHub 单次检索上限 1000 条运行，请缩短 --since 时间范围')
    const rows = data.flatMap(page => {
      if (!Array.isArray(page[key])) throw new Error('gh api 未返回 ' + key)
      return page[key]
    })
    if (rows.length < data[0]?.total_count) throw new Error(`${key} 分页不完整，请重试`)
    return rows
  }
  const range = [since, now].map(ms => new Date(ms).toISOString().slice(0, 19) + 'Z').join('..')
  const runs = pages('?created=' + encodeURIComponent(range), 'workflow_runs')
  return runs.map(run => ({
    ...run,
    jobs: pages(`/${run.id}/jobs?filter=all`, 'jobs'),
  }))
}

// 只有第一父提交已经绿、第二父提交来自 main 的更新才算候选。无本地对象时不把猜测记成节省。
function localMergeInfo(run) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  try {
    const [tree, parent, main, extra] = git('show', '-s', '--format=%T %P', run.head_sha).split(' ')
    if (!main || extra) return {}
    git('merge-base', '--is-ancestor', main, 'origin/main')
    const comparison = baseComparison(parent, main)
    return { parent, behindOnly: comparison.tree === tree }
  } catch { return null }
}

function elapsed(job, now) {
  // GitHub 对取消前未拿到 runner 的 job 也可能返回 started_at（排队起点）和 completed_at。
  if (job.conclusion === 'skipped' || job.runner_id === 0 || job.runner_id === null || !job.started_at) return 0
  const end = job.completed_at ? Date.parse(job.completed_at) : now
  return Math.max(0, Math.min(end, now) - Date.parse(job.started_at))
}

const prKey = run => [run.head_repository?.full_name, run.head_branch].join(':')
const byCreation = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id
const gate = run => run.name === 'Quality Gate'
const pr = run => run.event === 'pull_request'
const attempt = job => job.run_attempt ?? 1
const failed = job => job.conclusion === 'failure'

// PR Body 与 Quality Gate 是两份工作流。按分支、head 关联，排除同时有其他失败的轮次。
// Contracts 有多道检查，接口没有失败判据名，故此项是估计；后续绿的重跑不重复记入。
function bodyOnly(gateRun, bodies, charge) {
  const failures = gateRun.jobs.filter(j => attempt(j) === 1 && !['success', 'skipped', 'neutral'].includes(j.conclusion))
  if (failures.some(j => !failed(j) || !['Contracts', 'Quality Gate'].includes(j.name))) return
  const rejected = bodies.flatMap(r => r.jobs.filter(failed))
  if (!rejected.length) return
  for (const job of rejected) charge(job, 'body')
  if (failures.some(j => j.name === 'Contracts')) {
    for (const job of gateRun.jobs) if (attempt(job) === 1) charge(job, 'body')
  }
}

export function measureWaste(runs, { now = Date.now(), mergeInfo = localMergeInfo } = {}) {
  const totals = Object.fromEntries(Object.keys(labels).map(key => [key, 0]))
  const charged = new Set()
  function charge(job, category) {
    if (charged.has(job)) return
    totals[category] += elapsed(job, now)
    charged.add(job)
  }
  const ordered = runs.toSorted(byCreation)
  const gates = ordered.filter(gate)
  const main = gates.filter(r => r.event === 'push' && r.head_branch === 'main')
  // 每个交叠批次保留最后一次。已经完成的独立 main 运行不算。
  for (const [i, run] of main.entries()) {
    if (main[i + 1] && Date.parse(main[i + 1].created_at) <= Date.parse(run.updated_at) &&
        ['success', 'cancelled'].includes(run.conclusion)) {
      for (const job of run.jobs) charge(job, 'main')
    }
  }
  let unknownMerges = 0
  const byBranch = Map.groupBy(gates.filter(pr), prKey)
  for (const branch of byBranch.values()) {
    const green = new Map()
    for (const [index, run] of branch.entries()) {
      const next = branch[index + 1]
      if (run.conclusion === 'cancelled' && next && next.head_sha !== run.head_sha &&
          Date.parse(next.created_at) <= Date.parse(run.updated_at)) {
        for (const job of run.jobs) charge(job, 'cancelled')
      } else if (/^Merge (?:remote-tracking branch |branch )?['"]?(?:origin\/)?main['"]?(?: into |$)/m.test(run.head_commit?.message?.split('\n')[0] ?? '')) {
        const info = mergeInfo(run)
        if (!info) unknownMerges++
        else if (green.get(info.parent) <= Date.parse(run.created_at)) {
          const github = run.head_commit.committer?.name === 'GitHub'
          if (github || info.behindOnly) for (const job of run.jobs) charge(job, github ? 'update' : 'behind')
        }
      }
      if (run.conclusion === 'success') green.set(run.head_sha, Date.parse(run.updated_at))
      const bodies = ordered.filter(r => pr(r) && r.name === PR_BODY_WORKFLOW_NAME && prKey(r) === prKey(run) && r.head_sha === run.head_sha)
      bodyOnly(run, bodies, charge)
    }
  }
  const total = ordered.flatMap(r => r.jobs).reduce((sum, j) => sum + elapsed(j, now), 0)
  const waste = Object.values(totals).reduce((sum, ms) => sum + ms, 0)
  return {
    minutes: Object.fromEntries(Object.entries(totals).map(([key, ms]) => [key, ms / minute])),
    total: total / minute, waste: waste / minute, percent: total ? 100 * waste / total : 0, unknownMerges,
  }
}

export function formatReport({ minutes, total, waste, percent, unknownMerges }) {
  const row = (label, value, pct) => [label.padEnd(30), value.toFixed(2).padStart(12), (pct.toFixed(2) + '%').padStart(9)].join(' ')
  return [
    'Estimated waste                 job-minutes     share',
    ...Object.entries(labels).map(([key, label]) => row(label, minutes[key], total ? 100 * minutes[key] / total : 0)),
    row('Total job minutes', total, total ? 100 : 0),
    row('Waste', waste, percent),
    `Unverified merge candidates excluded: ${unknownMerges}`,
  ].join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  if (args[0] === '--') args.shift()
  const { values } = parseArgs({ args, options: { since: { type: 'string', default: '24h' } } })
  const now = Date.now()
  const runs = collectRuns({ since: sinceMs(values.since, now), now })
  console.log(`Last ${values.since} · ${runs.length} runs · ${runs.reduce((n, r) => n + r.jobs.length, 0)} jobs (all attempts)`)
  console.log(formatReport(measureWaste(runs, { now })))
}
