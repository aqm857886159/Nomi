#!/usr/bin/env node
// node scripts/ci-throughput-report.mjs [--as-of <ISO>] [--details] → JSON. Backlog is always live.
// block-radar owns failure attribution. Here we need all conclusions and all runner intervals.
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { QUALITY_GATE_WORKFLOW, stripLogPrefix } from './block-radar.mjs'
import { execGhReadSync } from './lib/transientRetry.mjs'

const workflow = 'quality-gate.yml'
const sampleSize = 15
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)
const minutes = (seconds) => Number((seconds / 60).toFixed(3))

// Use the selector's original output. A branch name or today's path rules cannot recover a historical decision.
function readProfile(log) {
  const line = log.split(/\r?\n/).map(stripLogPrefix).find((text) => text.startsWith('quality-gate policy: '))
  const match = /^quality-gate policy: unit=(focused|full), (.+) \(([\w-]+)(?::.*)?; \d+ changed files\)$/.exec(line)
  if (!match) return 'unknown'
  const [, unit, fields, reason] = match
  const enabled = fields.split(', ').filter((field) => !/=(false|none)$/.test(field))
  return [reason + '/' + unit, ...enabled.map((field) => field.replace(/=true$/, ''))].join('+')
}

function elapsed(start, end, name) {
  const seconds = (Date.parse(end) - Date.parse(start)) / 1000
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error(`Invalid timestamps for ${name}`)
  return seconds
}

export function measureRun(run, jobs, log = '') {
  // Cancelled matrix placeholders can have started_at == created_at and even negative durations.
  const assigned = jobs.filter((job) => job.conclusion !== 'skipped' && job.runner_id > 0)
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))
  let activeSeconds = 0
  let lastEnd = 0
  const timings = assigned.map((job) => {
    const seconds = elapsed(job.started_at, job.completed_at, job.name)
    const queueSeconds = elapsed(job.created_at, job.started_at, job.name)
    const end = Date.parse(job.completed_at)
    activeSeconds += Math.max(0, end - Math.max(lastEnd, Date.parse(job.started_at))) / 1000
    lastEnd = Math.max(lastEnd, end)
    const steps = job.steps?.filter((step) => step.conclusion === 'success').map((step) => ({
      name: step.name, seconds: elapsed(step.started_at, step.completed_at, step.name),
    })) ?? []
    return { name: job.name, attempt: job.run_attempt, conclusion: job.conclusion, seconds, queueSeconds, steps }
  })
  const gates = timings.filter((job) => job.name === QUALITY_GATE_WORKFLOW)
  const runnerSeconds = sum(timings, 'seconds')
  return {
    number: run.number, id: run.databaseId, event: run.event, conclusion: run.conclusion,
    attempts: run.attempt, profile: readProfile(log), records: jobs.length, jobs: timings.length,
    runnerSeconds, runnerMinutes: minutes(runnerSeconds), wallSeconds: elapsed(run.createdAt, run.updatedAt, run.number),
    activeSeconds, queueSeconds: sum(timings, 'queueSeconds'),
    firstWaitSeconds: assigned.length ? elapsed(run.createdAt, assigned[0].started_at, run.number) : null,
    gateQueueSeconds: gates.length ? sum(gates, 'queueSeconds') : null,
    timings,
  }
}

function averages(rows) {
  if (!rows.length) return { runs: 0 }
  const mean = (key) => Number((sum(rows, key) / rows.length).toFixed(2))
  return {
    runs: rows.length, records: mean('records'), jobs: mean('jobs'),
    runnerMinutes: minutes(sum(rows, 'runnerSeconds') / rows.length),
    wallSeconds: mean('wallSeconds'), activeSeconds: mean('activeSeconds'), queueSeconds: mean('queueSeconds'),
  }
}

function family(name) {
  return name.replace(/ \(\d+\)$/, '').replace(/^(Design Lab \(macOS\)|Core Flow Smoke) .+$/, '$1')
}

function rank(entries, key, sortBy) {
  return Array.from(Map.groupBy(entries, key), ([name, group]) => {
    const seconds = sum(group, 'seconds')
    const runs = new Set(group.map((item) => item.run)).size
    return { name, runs, count: group.length, extraJobs: group.length - runs, seconds, meanSeconds: seconds / group.length }
  }).sort((a, b) => b[sortBy] - a[sortBy] || b.seconds - a.seconds)
}

export function summarize(rows, details = false) {
  const jobs = rows.flatMap((row) => row.timings.map((job) => ({ ...job, run: row.id })))
  const steps = jobs.flatMap((job) => job.steps.map((step) => ({ ...step, run: job.run })))
  const prs = rows.filter((row) => row.event === 'pull_request' && ['success', 'failure'].includes(row.conclusion))
  return {
    all: averages(rows), prs: averages(prs),
    byProfile: Object.fromEntries(Array.from(Map.groupBy(rows, (row) => row.profile), ([key, group]) => [key, averages(group)])),
    slowest: rank(jobs, (job) => job.name, 'meanSeconds').slice(0, 5),
    repeated: rank(jobs, (job) => family(job.name), 'extraJobs').filter((job) => job.extraJobs > 0).slice(0, 5),
    costliestSteps: rank(steps, (step) => step.name, 'seconds').slice(0, 5),
    runs: rows.map(({ timings, ...row }) => details ? { ...row, timings } : row),
  }
}

export function collectReport({ gh = (args) => execGhReadSync(args, { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }), asOf, details } = {}) {
  const repo = 'aqm857886159/Nomi'
  const api = (route, ...args) => gh(['api', `repos/${repo}/actions/${route}`, ...args])
  const count = (status) => JSON.parse(api(`workflows/${workflow}/runs?status=${status}&per_page=1`)).total_count
  const backlog = { queued: count('queued'), in_progress: count('in_progress'), checkedAt: new Date().toISOString() }
  const list = JSON.parse(gh([
    'run', 'list', '--repo', repo, '--workflow', workflow, '--status', 'completed',
    ...(asOf ? ['--created', '<=' + new Date(asOf).toISOString(), '--limit', '100'] : ['--limit', String(sampleSize)]),
    '--json', 'attempt,conclusion,createdAt,databaseId,event,number,updatedAt',
  ]))
  const runs = list.filter((run) => !asOf || Date.parse(run.updatedAt) <= Date.parse(asOf)).slice(0, sampleSize)
  if (runs.length < sampleSize && list.length === 100) throw new Error('Historical window truncated')
  const rows = runs.map((run) => {
    const pages = JSON.parse(api(`runs/${run.databaseId}/jobs?filter=all&per_page=100`, '--paginate', '--slurp'))
    const jobs = pages.flatMap((page) => page.jobs)
    if (jobs.length !== pages[0].total_count) throw new Error(`Incomplete job list for ${run.databaseId}`)
    if (jobs.some((job) => job.run_attempt > run.attempt)) throw new Error(`Run ${run.databaseId} changed during collection`)
    const scope = jobs.findLast((job) => job.name === 'Validation Scope' && job.conclusion === 'success')
    const log = scope ? api(`jobs/${scope.id}/logs`, '--allow-escape-sequences') : ''
    return measureRun(run, jobs, log)
  })
  return { ...backlog, ...summarize(rows, details) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { 'as-of': { type: 'string' }, details: { type: 'boolean' } } })
  console.log(JSON.stringify(collectReport({ asOf: values['as-of'], details: values.details }), null, 2))
}
