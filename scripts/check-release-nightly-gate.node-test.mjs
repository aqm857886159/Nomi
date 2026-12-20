import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { load } from 'js-yaml'
import { WALK_SKIPPED_EXIT_CODE } from '../tests/ux/_walkSkipCode.mjs'
import { evaluateNightlyGate, checkReleaseNightly } from './check-release-nightly-gate.mjs'

const workflow = (file) => load(fs.readFileSync(new URL(`../.github/workflows/${file}.yml`, import.meta.url), 'utf8'))
const repository = 'example/Nomi'
const candidateSha = 'b841fe1f26707ea1ca12f1ab470cfea28800755c'
const evaluationDate = '2026-12-20'

// PR #1924, issuecomment-7879418307 and #1121: the eight new reds as of Dec 19,
// first observed on Dec 17 (4), Dec 18 (3), Dec 19 (1). Replay together, not a single run.
const eight = [
  'tests/ux/mcp-connection-status.walk.mjs',
  'tests/ux/mcp-connection-truthfulness.walk.mjs',
  'tests/ux/mcp-key-window.walk.mjs',
  'tests/ux/windows-freeze-sweep.walk.mjs',
  'tests/ux/agent-conversation-follow.walk.mjs',
  'tests/ux/generation-lock-exit-late-result.walk.mjs',
  'tests/ux/generation-lock-exit.walk.mjs',
  'tests/ux/apimart-text-brains.rehearsal.walk.mjs',
]
const packaged = 'tests/ux/packaged-mcp-smoke.e2e.mjs'
const perf = 'document-long-typing'
const waiver = { walk: eight[0], reason: 'Fixture-only assertion', owner: '@test-owner', expires_on: '2026-12-21' }

function fixture(reds = [], waivers = [], walks = eight) {
  const run = {
    id: 50470088904, run_number: 86, run_attempt: 1, head_sha: candidateSha,
    path: '.github/workflows/nightly-walkthroughs.yml', head_repository: { full_name: repository },
    event: 'schedule', status: 'completed', conclusion: reds.length ? 'failure' : 'success',
  }
  const receipt = { sha: candidateSha, run: String(run.id), attempt: '1' }
  const expected = [{ batch: '0', walks }, { batch: 'packaged-mac', walks: [packaged] }, { batch: 'perf-smoke', walks: [perf] }]
  const manifests = expected.map((entry) => ({ ...receipt, ...structuredClone(entry) }))
  const sentinels = expected.map(({ batch, walks }) => ({
    ...receipt, batch, result: walks.some((walk) => reds.includes(walk)) ? 'failure' : 'success',
  }))
  const rows = expected.flatMap(({ batch, walks }) => walks.map((walk) => ({
    batch, walk, status: reds.includes(walk) ? 1 : 0, seconds: 9, log: 'walk.log',
  })))
  function job(name, conclusion, step) {
    return {
      name, run_id: run.id, run_attempt: run.run_attempt, head_sha: candidateSha, status: 'completed', conclusion,
      steps: [{ name: step, status: 'completed', conclusion }],
    }
  }
  const jobs = [
    job('Walk batch 0', sentinels[0].result, 'Run non-paid walkthrough batch'),
    job('Packaged smoke (macOS)', sentinels[1].result, 'Package macOS app and run packaged smoke'),
    job('Perf scenario smoke', sentinels[2].result, 'Run perf scenario smoke (one run each, data or no-data)'),
    job('Summarize nightly walkthroughs', 'success', 'Publish summary and update issue'),
  ]
  return { candidateSha, repository, run, expected, manifests, sentinels, rows, jobs, waiverFile: { waivers }, evaluationDate }
}

test('Dec 19 eight-red replay — BLOCK all 8 unwaived walks', (t) => {
  const result = evaluateNightlyGate(fixture(eight))
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks.toSorted(), eight.toSorted())
  for (const walk of eight) assert.ok(result.errors.some((line) => line.includes(walk)), walk)
  t.diagnostic(`BLOCK ${result.blockingWalks.join(', ')}`)
})

test('all-green Nightly — PASS with 0 red walks', () => {
  const result = evaluateNightlyGate(fixture())
  assert.equal(result.ok, true, result.errors.join('\n'))
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.blockingWalks, [])
})

test('promotion checks the validated and checked-out RC before any release write', () => {
  const release = workflow('desktop-release')
  assert.deepEqual(release.permissions, { actions: 'read', contents: 'write' })
  const steps = release.jobs.promote.steps
  const gates = steps.filter((step) => step.run?.includes('check-release-nightly-gate.mjs'))
  assert.equal(gates.length, 1)
  const [gate] = gates
  assert.equal(gate.if, undefined)
  assert.equal(gate['continue-on-error'], undefined)
  assert.equal(gate.env.RC_SHA, '${{ steps.manifest.outputs.sha }}')
  assert.equal(gate.env.GH_TOKEN, '${{ secrets.GITHUB_TOKEN }}')
  assert.equal(gate.run, 'node scripts/check-release-nightly-gate.mjs')
  const checkout = steps.findIndex((step) => step.run?.includes('git checkout --detach "$RC_SHA"'))
  assert.ok(checkout >= 0 && checkout < steps.indexOf(gate))
  for (const step of steps.filter((s) => /git tag |git push |gh release |prepare-assets/.test(s.run))) {
    assert.ok(steps.indexOf(gate) < steps.indexOf(step), step.name)
  }
})

test('Dec 19 run 50470088904 — BLOCK its five actual red walks plus separate no-data perf smoke', () => {
  const reds = [eight[7], 'tests/ux/composer-b3.walk.mjs', 'tests/ux/composer-params.walk.mjs',
    eight[6], 'tests/ux/new-node-composer-in-view.walk.mjs']
  const input = fixture([...reds, perf], [], reds)
  input.rows[1].status = 124
  const result = evaluateNightlyGate(input)
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks, reds)
  assert.ok(result.errors.includes(`Perf smoke failed: ${perf}`))
})

test('a waiver expired yesterday — BLOCK and keep the walk in the list', () => {
  const result = evaluateNightlyGate(fixture([waiver.walk], [{ ...waiver, expires_on: '2026-12-19' }]))
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /Expired waiver/)
  assert.deepEqual(result.blockingWalks, [waiver.walk])
  assert.deepEqual(result.warnings, [])
})

test('valid waiver through its inclusive UTC end date — PASS with explicit audit warning', () => {
  for (const expires_on of [evaluationDate, '2026-12-21']) {
    const input = fixture([waiver.walk], [{ ...waiver, expires_on, issue: 'https://example.org/issues/1' }])
    input.run.event = 'workflow_dispatch'
    const result = evaluateNightlyGate(input)
    assert.equal(result.ok, true, result.errors.join('\n'))
    assert.deepEqual(result.warnings, [`::warning::WAIVED ${waiver.walk} owner=@test-owner expires_on=${expires_on}`])
    assert.deepEqual(result.blockingWalks, [])
  }
})

test('one waiver covers only its exact ID — list every remaining blocker', () => {
  const result = evaluateNightlyGate(fixture(eight, [waiver]))
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks, eight.slice(1))
  assert.equal(result.warnings.length, 1)
  for (const walk of [waiver.walk.toUpperCase(), '*', waiver.walk.slice(0, -1)]) {
    assert.deepEqual(evaluateNightlyGate(fixture([waiver.walk], [{ ...waiver, walk }])).blockingWalks, [waiver.walk])
  }
})

test('malformed waiver files, missing or blank fields, bad dates and duplicates — BLOCK even on green', () => {
  const invalid = [null, {}, { waivers: {} }, { waivers: [null] }, { waivers: [waiver, { ...waiver, owner: 'other' }] },
    { waivers: [{ ...waiver, walk: '*' }] }, { waivers: [{ ...waiver, issue: 'bad link' }] }]
  for (const field of ['walk', 'owner', 'reason', 'expires_on']) {
    const incomplete = { ...waiver }
    delete incomplete[field]
    invalid.push({ waivers: [incomplete] }, { waivers: [{ ...waiver, [field]: '   ' }] })
  }
  for (const expires_on of ['2026-12-32', '2027-02-29', '2026-1-3', 'tomorrow']) {
    invalid.push({ waivers: [{ ...waiver, expires_on }] })
  }
  for (const waiverFile of invalid) {
    const result = evaluateNightlyGate({ ...fixture(), waiverFile })
    assert.equal(result.ok, false, JSON.stringify(waiverFile))
    assert.match(result.errors.join('\n'), /waiver/i)
  }
})

test('missing, incomplete, cancelled or unrelated Nightly — BLOCK', () => {
  for (const changes of [null, { status: 'in_progress' }, { status: 'queued' }, { conclusion: 'cancelled' },
    { conclusion: 'timed_out' }, { conclusion: null }, { head_sha: 'a'.repeat(40) }, { path: 'other.yml' },
    { head_repository: { full_name: 'other/Nomi' } }, { event: 'pull_request' }, { run_attempt: 0 }]) {
    const input = fixture()
    input.run = changes && { ...input.run, ...changes }
    assert.equal(evaluateNightlyGate(input).ok, false, JSON.stringify(changes))
  }
})

test('incomplete, mixed-attempt, corrupt or contradictory batch evidence — BLOCK', () => {
  const cases = {
    'missing manifest': (f) => f.manifests.pop(),
    'changed inventory': (f) => f.manifests[0].walks.pop(),
    'stale attempt': (f) => { f.run.run_attempt++ },
    'other SHA': (f) => { f.sentinels[0].sha = '0'.repeat(40) },
    'other run': (f) => { f.manifests[0].run = '123' },
    'running batch': (f) => { f.sentinels[1].result = 'running' },
    'missing result': (f) => f.rows.pop(),
    'duplicate result': (f) => f.rows.push(f.rows[0]),
    'skipped walk': (f) => { f.rows[0].status = WALK_SKIPPED_EXIT_CODE },
    'invalid exit code': (f) => { f.rows[0].status = NaN },
    'unexpected walk': (f) => { f.rows[0].walk = 'extra' },
    'mismatched batch': (f) => { f.rows[0].batch = '1' },
    'failed report': (f) => { f.jobs.at(-1).conclusion = 'failure' },
    'missing job': (f) => f.jobs.shift(),
    'other job attempt': (f) => { f.jobs[0].run_attempt++ },
    'unexplained failure': (f) => { f.run.conclusion = 'failure' },
    'invalid date': (f) => { f.evaluationDate = '2026-02-29' },
  }
  for (const [name, change] of Object.entries(cases)) {
    const input = fixture()
    change(input)
    assert.equal(evaluateNightlyGate(input).ok, false, name)
  }
})

test('a waived red cannot mask a failed rehearsal in the same job', () => {
  const input = fixture([waiver.walk], [waiver])
  input.jobs[0].steps.push({ name: 'Run paid-walk rehearsals (no key, zero spend)', status: 'completed', conclusion: 'failure' })
  const result = evaluateNightlyGate(input)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /unrelated failure/)
})

test('a failed packaged smoke requires its own waiver', () => {
  const result = evaluateNightlyGate(fixture([packaged]))
  assert.equal(result.ok, false)
  assert.deepEqual(result.blockingWalks, [packaged])
  assert.equal(evaluateNightlyGate(fixture([packaged], [{ ...waiver, walk: packaged }])).ok, true)
})

function runList(runs) {
  return JSON.stringify({ total_count: runs.length, workflow_runs: runs })
}

test('GitHub lookup never falls back to a green run when the newest run is unfinished or missing', () => {
  const { run, expected } = fixture()
  const newer = { ...run, id: run.id + 1, run_number: 87, status: 'in_progress' }
  for (const response of [runList([]), runList([run, newer]), runList([newer, run]), runList([{ ...run, head_sha: 'f'.repeat(40) }]),
    'broken JSON', '{"total_count":2,"workflow_runs":[]}']) {
    const calls = []
    const gh = (args) => { calls.push(args); return response }
    assert.throws(() => checkReleaseNightly({ candidateSha, repository, expected, gh }))
    assert.deepEqual(calls, [['api', `repos/${repository}/actions/workflows/nightly-walkthroughs.yml/runs?head_sha=${candidateSha}&per_page=100`]])
  }
  const gh = () => { throw new Error('GitHub unavailable') }
  assert.throws(() => checkReleaseNightly({ candidateSha, repository, expected, gh }), /GitHub unavailable/)
})

// Actual gh run download --pattern layout. Exercise disk parsing and the same
// Actions routes used by the release job without requiring any live API access.
function replay(input, alter = () => {}) {
  const { run, expected, jobs, manifests, sentinels, rows } = input
  const gh = (args) => {
    if (args[0] === 'api') {
      if (args[1].includes('/workflows/')) return runList([run])
      assert.equal(args[1], `repos/${repository}/actions/runs/${run.id}/attempts/1/jobs?per_page=100`)
      return JSON.stringify({ total_count: jobs.length, jobs })
    }
    assert.deepEqual(args.slice(0, -1), ['run', 'download', String(run.id), '--repo', repository, '--pattern', 'nightly-walks-*', '--dir'])
    const root = args.at(-1)
    for (const [index, { batch }] of expected.entries()) {
      const dir = path.join(root, `nightly-walks-${batch}`)
      fs.mkdirSync(dir)
      fs.writeFileSync(path.join(dir, `selected-${batch}.json`), JSON.stringify(manifests[index]))
      fs.writeFileSync(path.join(dir, `batch-${batch}.json`), JSON.stringify(sentinels[index]))
      const lines = rows.filter((row) => row.batch === batch).map((r) => [r.walk, r.status, r.seconds, r.log].join('\t'))
      fs.writeFileSync(path.join(dir, `results-${batch}.tsv`), lines.join('\n') + '\n')
    }
    alter(path.join(root, 'nightly-walks-0'))
  }
  return checkReleaseNightly({ candidateSha, repository, expected, gh, waiverFile: input.waiverFile })
}

test('real artifact layout — green passes, fetch errors and unreadable or missing evidence block', () => {
  assert.equal(replay(fixture()).ok, true)
  assert.deepEqual(replay(fixture(eight)).blockingWalks.toSorted(), eight.toSorted())
  assert.throws(() => replay(fixture(), () => { throw new Error('download failed') }), /download failed/)
  assert.throws(() => replay(fixture(), (dir) => fs.unlinkSync(path.join(dir, 'batch-0.json'))), /ENOENT/)
  assert.throws(() => replay(fixture(), (dir) => fs.writeFileSync(path.join(dir, 'selected-0.json'), '{')), SyntaxError)
  const corrupt = replay(fixture(), (dir) => fs.writeFileSync(path.join(dir, 'results-0.tsv'), `${eight[0]}\t?\t1\tlog\n`))
  assert.equal(corrupt.ok, false)
})

test('a rerun during artifact download invalidates a previously green attempt', () => {
  const input = fixture()
  assert.throws(() => replay(input, () => { input.run.run_attempt++ }), /Nightly changed/)
})

test('the checked job and step names still match the Nightly producer', () => {
  const nightly = workflow('nightly-walkthroughs')
  const expectedJobs = fixture().jobs
  for (const [index, key] of ['walks', 'packaged-mac', 'perf-smoke', 'report'].entries()) {
    const job = nightly.jobs[key]
    assert.equal(job.name.replace('${{ matrix.batch }}', '0'), expectedJobs[index].name)
    assert.ok(job.steps.some((s) => s.name === expectedJobs[index].steps[0].name))
  }
})
