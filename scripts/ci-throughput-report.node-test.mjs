import assert from 'node:assert/strict'
import test from 'node:test'
import { collectReport, measureRun, summarize } from './ci-throughput-report.mjs'

const at = (seconds) => new Date(seconds * 1000).toISOString()
const run = {
  number: 42, databaseId: 123, event: 'pull_request', attempt: 1,
  createdAt: at(0), updatedAt: at(150), status: 'completed', conclusion: 'success',
}
function job(name, ready, start, end) {
  return {
    name, runner_id: 1, conclusion: 'success', run_attempt: 1,
    created_at: at(ready), started_at: at(start), completed_at: at(end),
  }
}

test('parallel runners add cost once per job, waiting starts at job creation, wall time counts overlap once', () => {
  const row = measureRun(run, [
    job('Unit (1)', 0, 10, 70), job('Unit (2)', 0, 20, 100), job('Quality Gate', 100, 130, 140),
    { ...job('Mac Package', 0, 0, 140), conclusion: 'skipped' },
  ])
  assert.equal(row.records, 4)
  assert.equal(row.jobs, 3)
  assert.equal(row.wallSeconds, 150)
  assert.equal(row.activeSeconds, 100)
  assert.equal(row.runnerMinutes, 2.5)
  assert.equal(row.firstWaitSeconds, 10)
  assert.equal(row.queueSeconds, 60)
  assert.equal(row.gateQueueSeconds, 30)
  const report = summarize([row])
  assert.equal(report.slowest[0].name, 'Unit (2)')
  assert.equal(report.repeated[0].name, 'Unit')
  assert.equal(report.repeated[0].extraJobs, 1)
})

test('cancelled placeholders can have long or inverted times without a runner, partial work still costs', () => {
  const cancelled = { ...run, conclusion: 'cancelled' }
  const row = measureRun(cancelled, [
    ...[130, -1].map((end) => ({ ...job('Unit', 0, 0, end), runner_id: null, conclusion: 'cancelled' })),
    { ...job('Contracts', 0, 10, 40), conclusion: 'cancelled' },
  ])
  assert.equal(row.jobs, 1)
  assert.equal(row.runnerMinutes, 0.5)
  assert.equal(row.profile, 'unknown')
  assert.equal(measureRun(cancelled, []).firstWaitSeconds, null)
  assert.throws(() => measureRun(run, [job('Contracts', 0, 30, 29)]), /Contracts/)
})

test('top five separate slow jobs from repeated matrix work, including a failed PR but excluding pushes from PR means', () => {
  const jobs = Array.from({ length: 6 }, (_, index) => [
    job(`Lane ${index} (1)`, 0, 0, index + 1),
    job(`Lane ${index} (2)`, 0, 0, index + 2),
  ]).flat()
  const report = summarize([
    measureRun({ ...run, conclusion: 'failure' }, jobs),
    measureRun({ ...run, databaseId: 456, event: 'push' }, [job('Lane 0 (1)', 0, 0, 99)]),
  ])
  assert.equal(report.prs.jobs, 12)
  assert.equal(report.slowest.length, 5)
  assert.equal(report.slowest[0].meanSeconds, 50)
  assert.equal(report.repeated.length, 5)
  assert.equal(report.repeated[0].extraJobs, 1)
  assert.equal(report.repeated[0].runs, 2)
})

test('read-only snapshot includes every page and attempt, counts backlog outside the sample and reads the actual selector', () => {
  const gh = (args) => {
    const [command, route] = args
    if (command === 'run') {
      assert.ok(args.includes('completed'))
      return JSON.stringify([
        { ...run, databaseId: 789, updatedAt: at(200) },
        { ...run, attempt: 2 },
        { ...run, number: 41, conclusion: 'action_required', databaseId: 456 },
      ])
    }
    assert.equal(command, 'api')
    if (route.includes('status=')) return JSON.stringify({ total_count: route.includes('status=queued') ? 33 : 2 })
    if (route.includes('/456/jobs')) return '[{"total_count":0,"jobs":[]}]'
    if (route.includes('/123/jobs')) {
      assert.ok(route.includes('filter=all') && args.includes('--paginate'))
      return JSON.stringify([
        { total_count: 3, jobs: [{ ...job('Validation Scope', 0, 5, 10), id: 88 }, { ...job('Unit (1)', 10, 10, 30), conclusion: 'failure' }] },
        { jobs: [{ ...job('Unit (1)', 90, 100, 135), run_attempt: 2 }] },
      ])
    }
    assert.ok(route.endsWith('/88/logs'))
    return at(6) + ' quality-gate policy: unit=focused, desktop=false, journeys=false, spendWalks=false, canvas=none, performance=false, package=false, visual=true (isolated_change; 10 changed files)'
  }
  const report = collectReport({ gh, asOf: at(150), details: true })
  assert.equal(report.runs[0].timings[2].attempt, 2)
  assert.equal(report.queued, 33)
  assert.equal(report.in_progress, 2)
  assert.equal(report.runs[0].profile, 'isolated_change/focused+visual')
  assert.equal(report.runs[0].runnerMinutes, 1)
  assert.equal(report.runs[1].jobs, 0)
  assert.equal(report.byProfile['isolated_change/focused+visual'].jobs, 3)
  assert.equal(report.prs.runs, 1)
  const truncated = (args) => args[1].includes('/123/jobs') ? '[{"total_count":3,"jobs":[]}]' : gh(args)
  assert.throws(() => collectReport({ gh: truncated, asOf: at(150) }), /Incomplete job list/)
})
