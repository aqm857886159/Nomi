import assert from 'node:assert/strict'
import test from 'node:test'
import { collectRuns, formatReport, measureWaste, sinceMs } from './ci-waste.mjs'

const now = Date.parse('2026-12-20T12:00:00Z')
const at = minutes => new Date(now + (minutes - 120) * 60_000).toISOString()
const job = (start, minutes, name = 'Unit', conclusion = 'success') => ({
  started_at: at(start), completed_at: at(start + minutes), runner_id: 42, name, conclusion,
})
const run = (id, head_branch, start, minutes, data = {}) => ({
  id, head_branch, head_sha: 'sha-' + id, created_at: at(start), updated_at: at(start + minutes),
  event: head_branch === 'main' ? 'push' : 'pull_request', name: 'Quality Gate',
  conclusion: 'success', jobs: [job(start, minutes)], ...data,
})

test('24h report counts runner time across pages and attempts, each job in at most one bucket', () => {
  const main = run(1, 'main', 1, 10)
  main.jobs = [job(1, 3), job(4, 7)]
  const cancelled = run(6, 'topic', 20, 6, { conclusion: 'cancelled' })
  cancelled.jobs.push({ ...job(20, 30, 'Contracts', 'cancelled'), runner_id: 0 }, job(20, 1, 'Mac Package', 'skipped'))
  const badBody = run(9, 'rules', 30, 2, { name: 'PR Body', conclusion: 'failure', head_sha: 'sha-8', jobs: [job(30, 2, 'PR Body', 'failure')] })
  const failed = run(8, 'rules', 30, 8, {
    conclusion: 'failure', jobs: [job(30, 5), job(30, 2, 'Contracts', 'failure'), job(37, 1, 'Quality Gate', 'failure')],
  })
  const runs = [
    main, run(2, 'main', 3, 10), run(3, 'main', 15, 5),
    run(4, 'update', 1, 5), run(5, 'update', 10, 8, { head_commit: { message: "Merge branch 'main' into update", committer: { name: 'GitHub' } } }),
    cancelled, run(7, 'topic', 24, 4), failed, badBody,
    run(10, 'local', 1, 5), run(11, 'local', 12, 6, { head_commit: { message: "Merge remote-tracking branch 'origin/main' into local" } }),
    run(12, 'other', 50, 31, { name: 'Desktop Preview', jobs: [{ ...job(50, 21), run_attempt: 1 }, { ...job(75, 10), run_attempt: 2 }] }),
  ]
  const api = args => {
    assert.equal(args[0], 'api')
    assert.ok(args.includes('--paginate') && args.includes('--slurp'))
    if (args[1].includes('/runs?')) {
      assert.match(decodeURIComponent(args[1]), /created=2026-12-19T12:00:00/)
      return JSON.stringify([{ workflow_runs: runs.slice(4).reverse() }, { workflow_runs: runs.slice(0, 4) }])
    }
    assert.match(args[1], /filter=all/)
    const id = Number(args[1].match(/runs\/(\d+)\/jobs/)[1])
    return JSON.stringify(runs.find(r => r.id === id).jobs.map(j => ({ jobs: [j] })))
  }
  const data = collectRuns({ since: sinceMs('24h', now), now, read: api })
  const report = measureWaste(data, { now, mergeInfo: r => ({ parent: 'sha-' + (r.id - 1), behindOnly: true }) })
  assert.deepEqual(report.minutes, { main: 10, update: 8, cancelled: 6, body: 10, behind: 6 })
  assert.equal(report.total, 100)
  assert.equal(report.waste, 40)
  assert.equal(report.percent, 40)
  assert.match(formatReport(report), /40\.00%/)
})

test('independent failures, manual cancellation, concurrent same-head edits and necessary merges are not wasted runs', () => {
  const runs = [
    run(1, 'local', 0, 2),
    run(2, 'local', 3, 4, { head_commit: { message: "Merge remote-tracking branch 'origin/main' into local" } }),
    run(3, 'topic', 10, 1, { conclusion: 'cancelled' }),
    run(4, 'topic', 20, 3, { conclusion: 'failure', jobs: [job(20, 3, 'Unit', 'failure')] }),
    run(5, 'topic', 20, 1, { name: 'PR Body', head_sha: 'sha-4', conclusion: 'failure', jobs: [job(20, 1, 'PR Body', 'failure')] }),
    run(6, 'topic', 21, 1, { name: 'PR Body', head_sha: 'sha-4' }),
    run(7, 'main', 1, 2, { event: 'workflow_dispatch' }),
  ]
  const report = measureWaste(runs, { now, mergeInfo: () => ({ parent: 'sha-1', behindOnly: false }) })
  assert.equal(report.total, 14)
  assert.equal(report.waste, 0)
  assert.equal(measureWaste([], { now }).percent, 0)
  assert.throws(() => sinceMs('0h', now))
  assert.throws(() => sinceMs('last week', now))
})

test('a repaired same-run attempt is counted only in the denominator, no silent truncation', () => {
  const body = run(2, 'topic', 1, 1, { head_sha: 'sha-1', name: 'PR Body', conclusion: 'failure', jobs: [job(1, 1, 'PR Body', 'failure')] })
  const gate = run(1, 'topic', 1, 10, { jobs: [
    { ...job(1, 1.5, 'Contracts', 'failure'), run_attempt: 1 },
    { ...job(6, 3, 'Contracts'), run_attempt: 2 },
  ] })
  const report = measureWaste([gate, body], { now })
  assert.equal(report.waste, 2.5)
  assert.equal(report.total, 5.5)
  assert.equal(report.percent.toFixed(2), '45.45')
  assert.throws(() => collectRuns({ since: now - 1000, now, read: () => '[{"total_count":1001,"workflow_runs":[]}]' }), /1000/)
})
