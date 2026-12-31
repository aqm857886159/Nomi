import { makeTempDir } from './_test-temp.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { load } from 'js-yaml'
import { BUILD_GATE_STATUS, BUILD_GATE_WALK } from './nightly-build-gate.mjs'
import * as summary from './nightly-walk-summary.mjs'
import { DRIVER_EVIDENCE_ROOT, WALK_EVIDENCE_PREFIX } from '../tests/ux/_walkEvidence.mjs'
import { defaultEvidenceDir } from '../tests/ux/uiDriverOptions.mjs'
import { nightlyWalkLine } from './daily-radar-session.mjs'
import { nightlyWalkInventory } from './nightly-walk-selection.mjs'
import { perfSmokePlanFor } from './nightly-perf-smoke.mjs'

const { classifyRow, summarizeRows, updateIssue, mayWriteIssue, makeLogReader, readRows, wakeVerdict } = summary
const row = (walk, status = 1, log = `${walk}.log`) => ({ walk, status, seconds: 3, log })
const receipt = (run = '2', sha = 'b'.repeat(40)) => ({ run, sha, attempt: '1', time: '2026-11-09T03:17:00Z', url: `https://github.com/o/r/actions/runs/${run}` })
const ids = ['0', '1', '2', '3', 'packaged-mac']
function evidence(rows, current = receipt()) {
  const batches = ids.map((batch, i) => ({ batch, walks: rows.filter((r, n) => n % ids.length === i && r.walk !== BUILD_GATE_WALK).map((r) => r.walk) }))
  return { debts: [], receipt: current, expectedBatches: batches, manifests: batches.map((b) => ({ ...b, ...current })), sentinels: batches.map((b) => ({ batch: b.batch, ...current, result: 'success' })), needs: { walks: { result: 'success' }, 'packaged-mac': { result: 'success' } } }
}
// 状态账按「主人在不在」清旧红（mergeState）：要演「旧红照留」，键得真有主人——应跑清单里的走查、登记表里真有的性能场景。
const STILL_IN_REPO = nightlyWalkInventory()[0]
const REGISTERED_SCENARIO = perfSmokePlanFor(process.cwd(), {}).runnable[0]
const summarize = (rows, options = evidence(rows)) => summarizeRows(rows, () => 'AssertionError: expected one, received zero', options)
function fakeGh(body = '', exists = true, acceptedComments = []) {
  const calls = []
  const run = (args) => {
    calls.push(args)
    if (args[1] === 'list') return JSON.stringify(exists ? [{ number: 1121, title: summary.ISSUE_TITLE }] : [])
    if (args[1] === 'view') return JSON.stringify({ body, comments: acceptedComments.map((body) => ({ body })) })
    if (args[1] === 'edit' || args[1] === 'create') body = fs.readFileSync(args[args.indexOf('--body-file') + 1], 'utf8')
    if (args[1] === 'comment') {
      const message = fs.readFileSync(args[args.indexOf('--body-file') + 1], 'utf8')
      calls[calls.length - 1] = [...args, message]; acceptedComments.push(message)
    }
    return ''
  }
  return { calls, run, get body() { return body }, get comments() { return calls.filter((a) => a[1] === 'comment').map((a) => a.at(-1)) } }
}
function publish(rows, previous = '', options = evidence(rows)) {
  const gh = fakeGh(previous)
  updateIssue({ result: summarize(rows, options), repo: 'o/r', run: gh.run })
  return gh
}
function replay(run) {
  const root = new URL('./fixtures/nightly-summary/', import.meta.url)
  const data = JSON.parse(fs.readFileSync(new URL(`${run}.json`, root), 'utf8'))
  const rows = []
  for (const name of fs.readdirSync(root).filter((n) => n.startsWith(`${run}-`) && n.endsWith('.tsv'))) {
    for (const line of fs.readFileSync(new URL(name, root), 'utf8').trim().split('\n')) {
      const [walk, status, seconds, log] = line.split('\t'); rows.push({ walk, status: Number(status), seconds: Number(seconds), log })
    }
  }
  const current = receipt(run, data.sha); current.time = data.time
  const options = evidence([], current)
  const walks = data.selected.filter((w) => !w.endsWith('.e2e.mjs'))
  options.expectedBatches = ids.map((batch) => ({ batch, walks: batch === 'packaged-mac' ? data.selected.filter((w) => w.endsWith('.e2e.mjs')) : walks.filter((w, i) => i % 4 === Number(batch)) }))
  // Historical workflow had no manifest/sentinel: do not fabricate protocol evidence.
  options.manifests = []; options.sentinels = []
  options.needs = { walks: { result: 'failure' }, 'packaged-mac': { result: data.jobs.find((j) => j.name === 'Packaged smoke (macOS)').conclusion } }
  return { rows, options, data }
}

test('A1 real 11-04 replay: failed batches plus one exit0 never recovers', () => {
  const { rows, options } = replay('41818135076')
  assert.equal(rows.length, 1)
  const result = summarize(rows, options)
  assert.equal(result.integrity.complete, false)
  assert.equal(result.missing.length, 366)
  assert.match(result.markdown, /批次|infrastructure/)
  const gh = fakeGh('legacy body')
  updateIssue({ result, repo: 'o/r', run: gh.run })
  assert.doesNotMatch(gh.body + gh.comments.join('\n'), /已恢复/)
  assert.match(gh.body, /walks.*failure/)
})

test('A2 real 11-08 replay: 380 expected, 190 received, 190 missing', () => {
  const { rows, options } = replay('42471617380')
  const result = summarize(rows, options)
  assert.equal(rows.length, 190)
  assert.equal(result.failed.length, 75)
  assert.equal(result.missing.length, 190)
  assert.equal(result.passed.length, 113)
  assert.match(result.markdown, /缺失 190/)
  assert.match(result.markdown, /不可.*比较/)
  assert.equal(result.integrity.complete, false)
})

test('A3 exit125 is skipped, never green or recovery', () => {
  const rows = [row('a.walk.mjs', 0), row('b.walk.mjs', 125), row('c.walk.mjs', 124)]
  const result = summarizeRows(rows, (r) => r.status === 125 ? 'Skipped: NOMI_REAL_MEDIA_DIR is unset\n' : null, evidence(rows))
  assert.equal(result.passed.length, 1)
  assert.equal(result.skipped.length, 1)
  assert.equal(result.total, 2)
  assert.match(result.markdown, /1\/3 passed; 1 failed; 1 skipped/)
  assert.match(result.markdown, /b\.walk\.mjs \| Skipped: NOMI_REAL_MEDIA_DIR is unset/)
  const gh = publish([row('skip.walk.mjs', 125)])
  assert.doesNotMatch(gh.body + gh.comments.join(''), /已恢复/)
})

test('radar round trip: the comment this script writes is what the opening radar reads (shared hidden mark); a human note quoting 新增红项 is ignored', () => {
  const first = publish([row('tests/ux/new.walk.mjs', 0)])
  const rows = [row('tests/ux/new.walk.mjs')]
  const next = publish(rows, first.body, evidence(rows, receipt('3', 'c'.repeat(40))))
  assert.equal(next.comments.length, 1)
  const at = '2026-11-09T03:20:00Z'
  const comments = [...next.comments.map((body) => ({ createdAt: at, body })), { createdAt: at, body: '说明：上面那条「新增红项」是分支试跑，不算新转红。' }]
  const got = nightlyWalkLine({ number: 1121, body: next.body, comments, now: new Date('2026-11-09T05:00:00Z') })
  assert.equal(got.ok, true, got.why)
  assert.match(got.text, /新转红 1 条/)
  assert.match(got.text, /- tests\/ux\/new\.walk\.mjs · c{9} · b{9}/)
})

test('A4 merge cross-night state: missing/skip preserve red; green to red records episode and prior green', () => {
  const first = publish([row('old.walk.mjs'), row('new.walk.mjs', 0)])
  let state = summary.readState(first.body).state
  assert.equal(state.walks['old.walk.mjs'].firstObservedRed, null, 'bootstrap red is stock, unknown first red')
  const rows = [row('new.walk.mjs')]
  const next = publish(rows, first.body, evidence([row('old.walk.mjs'), ...rows], receipt('3', 'c'.repeat(40))))
  state = summary.readState(next.body).state
  assert.equal(state.walks['old.walk.mjs'].lastKnownStatus, 'red')
  assert.equal(state.walks['old.walk.mjs'].latestEvidenceRun, '2')
  assert.equal(state.walks['new.walk.mjs'].firstObservedRed.sha, 'c'.repeat(40))
  assert.equal(state.walks['new.walk.mjs'].firstObservedRed.run, '3')
  assert.equal(state.walks['new.walk.mjs'].lastGreen.sha, 'b'.repeat(40))
  assert.equal(next.comments.length, 1)
  const skip = publish([row('old.walk.mjs', 125)], next.body)
  assert.equal(summary.readState(skip.body).state.walks['old.walk.mjs'].lastKnownStatus, 'red')
  const green = publish([row('new.walk.mjs', 0)], next.body)
  const again = publish([row('new.walk.mjs')], green.body)
  assert.equal(summary.readState(again.body).state.walks['new.walk.mjs'].episodes.length, 1)
  assert.equal(again.comments.length, 1)
})

test('A5 corrupt/missing prior state is unknown and cannot announce recovery', () => {
  const first = publish([row('x.walk.mjs')])
  for (const bad of [first.body.replace('"version":1', '"version":9'), first.body.replace('"encoding":"gzip-base64"', '"encoding":"bad"'), '<!-- nightly-state:start -->bad JSON<!-- nightly-state:end -->', 'legacy body']) {
    const gh = publish([row('x.walk.mjs', 0)], bad)
    assert.match(gh.body, /unknown/)
    assert.doesNotMatch(gh.body + gh.comments.join(''), /已恢复/)
  }
})

test('A6 new red comment lists each failure and provenance once; stock red stays silent, no at characters', () => {
  const green = publish([row('a.walk.mjs', 0), row('b.walk.mjs', 0)])
  const rows = [row('a.walk.mjs'), row('b.walk.mjs')]
  const next = publish(rows, green.body, evidence(rows, receipt('3', 'c'.repeat(40))))
  assert.equal(next.comments.length, 1)
  for (const walk of ['a.walk.mjs', 'b.walk.mjs']) assert.match(next.comments[0], new RegExp(walk.replaceAll('.', '\\.')))
  for (const text of ['AssertionError', '#artifacts', 'c'.repeat(40), 'b'.repeat(40), 'https://github.com/o/r/actions/runs/3', '建议主人']) assert.ok(next.comments[0].includes(text), text)
  assert.doesNotMatch(next.comments[0], /@/)
  const repeat = publish(rows, next.body, evidence(rows, receipt('4')))
  assert.equal(repeat.comments.length, 0)
  assert.equal(publish(rows).comments.length, 0, 'bootstrap is stock')
  const unknown = publish([...rows, row('brand-new.walk.mjs')], next.body)
  assert.match(unknown.comments[0], /首次观测红.*基线未知/)
})

test('A7 unrecognized failure, timeout and absent log are undetermined, never product', () => {
  assert.equal(classifyRow(row('a.walk.mjs'), 'expected one').kind, 'unknown')
  assert.equal(classifyRow(row('a.walk.mjs', 124), 'running').kind, 'unknown')
  assert.equal(classifyRow(row('a.walk.mjs'), null).kind, 'unknown')
  assert.equal(classifyRow(row(BUILD_GATE_WALK, BUILD_GATE_STATUS), null).kind, 'gate')
  const fixtures = ['ECONNREFUSED', 'ENOENT /Users/fixture/example', 'ERR_MODULE_NOT_FOUND', 'model-catalog ENOENT', 'ENOENT Movies/real-media']
  assert.equal(fixtures.length, summary.ENV_SIGNATURES.length)
  for (const log of fixtures) assert.equal(classifyRow(row('a.walk.mjs'), log).kind, 'env')
})

test('A8 --read-state prints machine JSON without accessing gh or writing files', (t) => {
  const root = makeTempDir('nomi-nightly-state-'); t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const body = path.join(root, 'issue.md'); fs.writeFileSync(body, publish([row('a.walk.mjs')]).body)
  const output = execFileSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--read-state', body], { encoding: 'utf8', env: { ...process.env, GH_REPO: 'invalid/repo' } })
  const result = JSON.parse(output)
  assert.equal(result.status, 'ok')
  assert.equal(result.state.walks['a.walk.mjs'].lastKnownStatus, 'red')
  fs.writeFileSync(body, 'bad state')
  const bad = spawnSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--read-state', body], { encoding: 'utf8' })
  assert.equal(JSON.parse(bad.stdout).status, 'unknown')
  assert.equal(bad.status, 1)
})

test('complete successful observed green can recover once; body keeps human notes and current state', () => {
  const red = publish([row('a.walk.mjs')], 'Human note before ledger')
  const green = publish([row('a.walk.mjs', 0)], red.body)
  assert.equal(green.comments.length, 1)
  assert.match(green.comments[0], /已恢复/)
  assert.match(green.body, /Human note before ledger/)
  assert.equal(publish([row('a.walk.mjs', 0)], green.body).comments.length, 0)
  assert.equal(summary.readState(green.body).state.walks['a.walk.mjs'].lastKnownStatus, 'green')
})

test('invalid/duplicate/unexpected rows and stale manifests/sentinels fail closed', () => {
  const rows = [row('a.walk.mjs', 0)]
  for (const mutate of [
    (o) => { o.manifests[0].sha = 'stale' },
    (o) => { o.sentinels[0].run = 'stale' },
    (o) => { o.sentinels[0].attempt = '2' },
    (o) => { o.sentinels[0].result = 'running' },
    (o) => { o.manifests[0].walks = [] },
    (o) => { o.needs.walks.result = 'cancelled' },
    (o) => { o.needs = {} },
  ]) {
    const options = evidence(rows); mutate(options)
    assert.equal(summarize(rows, options).integrity.complete, false)
    assert.doesNotMatch(publish(rows, '', options).comments.join(''), /已恢复/)
  }
  const duplicate = summarize([rows[0], rows[0]], evidence(rows))
  assert.equal(duplicate.passed.length, 0)
  assert.equal(duplicate.missing.length, 1)
  assert.equal(summarize([row('a.walk.mjs', NaN)], evidence(rows)).passed.length, 0)
  assert.equal(summarize([row('a.walk.mjs', 0), row('surprise', 0)], evidence(rows)).integrity.complete, false)
})

test('表里还有、这晚没跑到的旧红挡着恢复；integrity regression comments once', () => {
  const first = publish([row(STILL_IN_REPO), row('a.walk.mjs', 0)])
  const next = publish([row('a.walk.mjs', 0)], first.body, evidence([row(STILL_IN_REPO), row('a.walk.mjs', 0)]))
  assert.doesNotMatch(next.comments.join(''), /已恢复/)
  assert.equal(summary.readState(next.body).state.walks[STILL_IN_REPO].lastKnownStatus, 'red')
  const options = evidence([row('a.walk.mjs', 0)]); options.sentinels = []
  const broken = publish([row('a.walk.mjs', 0)], first.body, options)
  assert.equal(broken.comments.length, 1)
  assert.match(broken.comments[0], /完整性/)
  assert.equal(publish([row('a.walk.mjs', 0)], broken.body, options).comments.length, 0)
})

test('manifest and sentinel CLI work before dependencies; workflow carries needs and always uploads', (t) => {
  const workflow = load(fs.readFileSync('.github/workflows/nightly-walkthroughs.yml', 'utf8'))
  for (const job of [workflow.jobs.walks, workflow.jobs['packaged-mac']]) {
    const start = job.steps.findIndex((s) => s.name === 'Record selected manifest and batch sentinel')
    assert.ok(start > 0 && start < job.steps.findIndex((s) => s.name === 'Install dependencies'))
    const finish = job.steps.find((s) => s.name === 'Record batch conclusion')
    assert.equal(finish.if, 'always()')
    assert.match(finish.env.BATCH_RESULT, /job.status/)
    assert.equal(job.steps.find((s) => s.uses?.startsWith('actions/upload-artifact')).if, 'always()')
  }
  assert.equal(workflow.jobs.report.steps.find((s) => s.name === 'Publish summary and update issue').env.NIGHTLY_NEEDS, '${{ toJSON(needs) }}')
  assert.equal(workflow.jobs.report.steps.find((s) => s.uses?.startsWith('actions/download-artifact'))['continue-on-error'], true)
  const root = makeTempDir('nomi-nightly-manifest-'); t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const env = { ...process.env, GITHUB_SHA: 'b'.repeat(40), GITHUB_RUN_ID: '2', GITHUB_RUN_ATTEMPT: '1', BATCH_RESULT: 'failure' }
  for (const batch of ['0', 'packaged-mac']) {
    execFileSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--manifest', root, batch], { env })
    execFileSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--finish', root, batch], { env })
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, `batch-${batch}.json`))).result, 'failure')
    assert.ok(JSON.parse(fs.readFileSync(path.join(root, `selected-${batch}.json`))).walks.length > 0)
  }
})

test('readRows and log reader retain explicit status, missing logs and wake thresholds', (t) => {
  const root = makeTempDir('nomi-nightly-logs-'); t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, 'results-0.tsv'), 'a.walk.mjs\t0\t3\tnightly-walks/a.log\nb.walk.mjs\t125\t1\tb.log\n')
  fs.writeFileSync(path.join(root, 'a.log'), 'hello')
  assert.deepEqual(readRows(root).map((r) => r.status), [0, 125])
  assert.equal(makeLogReader(root)(readRows(root)[0]), 'hello')
  assert.equal(makeLogReader(root)(readRows(root)[1]), null)
  assert.equal(wakeVerdict({ failed: 30, total: 1000, gate: 0 }).red, false)
  assert.equal(wakeVerdict({ failed: 31, total: 1000, gate: 0 }).red, true)
  assert.equal(wakeVerdict({ failed: 2, total: 10, gate: 0 }).red, false)
  assert.equal(wakeVerdict({ failed: 3, total: 11, gate: 0 }).red, true)
})

test('untrusted run/batch observations never clear a known red or advance evidence', () => {
  const first = publish([row('a.walk.mjs')])
  for (const mutate of [
    (o) => { o.manifests[0].sha = 'stale' },
    (o) => { o.sentinels[0].attempt = 'old' },
  ]) {
    const rows = [row('a.walk.mjs', 0)]; const options = evidence(rows); mutate(options)
    const state = summary.readState(publish(rows, first.body, options).body).state
    assert.equal(state.walks['a.walk.mjs'].lastKnownStatus, 'red')
    assert.equal(state.walks['a.walk.mjs'].lastObservedStatus, 'missing')
  }
  const wrongBatch = summarize([{ ...row('a.walk.mjs', 0), batch: '3' }], evidence([row('a.walk.mjs')]))
  assert.equal(wrongBatch.missing.length, 1)
  assert.equal(wrongBatch.passed.length, 0)
})

test('mixed-attempt rerun accepts verified carried-over batch pairs and blocks mismatches or future attempts', () => {
  const rows = [row('a.walk.mjs', 0), row('b.walk.mjs', 0)]
  const validRerun = evidence(rows, { ...receipt(), attempt: '4' })
  // Batch 0 carried over from attempt 1, batch 1 carried over from attempt 2, remaining on attempt 4.
  validRerun.manifests[0].attempt = '1'
  validRerun.sentinels[0].attempt = '1'
  validRerun.manifests[1].attempt = '2'
  validRerun.sentinels[1].attempt = '2'
  const passed = summarize(rows, validRerun)
  assert.equal(passed.integrity.complete, true, passed.integrity.issues.join('\n'))
  assert.equal(passed.passed.length, 2)

  for (const mutate of [
    (o) => { o.manifests[0].attempt = '4'; o.sentinels[0].attempt = '1' },
    (o) => { o.manifests[0].attempt = '5'; o.sentinels[0].attempt = '5' },
    (o) => { o.manifests[0].attempt = '0'; o.sentinels[0].attempt = '0' },
    (o) => { o.manifests[0].attempt = '01'; o.sentinels[0].attempt = '01' },
    (o) => { o.manifests[0].attempt = ' 1'; o.sentinels[0].attempt = ' 1' },
    (o) => { o.manifests[0].attempt = '1.0'; o.sentinels[0].attempt = '1.0' },
    (o) => { o.manifests[0].attempt = 'old'; o.sentinels[0].attempt = 'old' },
  ]) {
    const options = evidence(rows, { ...receipt(), attempt: '4' })
    mutate(options)
    assert.equal(summarize(rows, options).integrity.complete, false)
  }
})

test('read-state rejects corrupted decoded schemas and returns JSON for an unreadable file', (t) => {
  const root = makeTempDir('nomi-nightly-read-state-'); t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const missing = spawnSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--read-state', path.join(root, 'absent.md')], { encoding: 'utf8' })
  assert.equal(missing.status, 1)
  assert.equal(JSON.parse(missing.stdout).status, 'unknown')
  const first = publish([row('a.walk.mjs')])
  const state = summary.readState(first.body).state
  for (const mutate of [
    (s) => { delete s.walks },
    (s) => { s.walks['a.walk.mjs'].lastKnownStatus = 'orange' },
    (s) => { s.walks['a.walk.mjs'].firstObservedRed = {} },
    (s) => { s.walks['a.walk.mjs'].episodes = [null] },
    (s) => { s.latestRun = null },
  ]) {
    const bad = structuredClone(state); mutate(bad)
    const encoded = JSON.stringify({ version: 1, encoding: 'gzip-base64', data: gzipSync(JSON.stringify(bad)).toString('base64') })
    const body = `<!-- nightly-state:start -->${encoded}<!-- nightly-state:end -->`
    assert.equal(summary.readState(body).status, 'unknown')
    assert.doesNotMatch(publish([row('a.walk.mjs', 0)], body).comments.join(''), /已恢复/)
  }
})

test('hundreds of receipt-bearing states fit the issue; write failures never silently discard evidence', () => {
  const data = JSON.parse(fs.readFileSync(new URL('./fixtures/nightly-summary/42471617380.json', import.meta.url)))
  const green = data.selected.map((walk) => row(walk, 0))
  const first = publish(green, 'Historical summary '.repeat(400))
  const reds = green.map((r, i) => ({ ...r, status: i < 150 ? 1 : 0 }))
  const next = publish(reds, first.body)
  assert.ok(next.body.length < 65000)
  assert.ok(next.comments[0].length < 65000)
  assert.equal(summary.readState(next.body).state.walks[data.selected[0]].firstObservedRed.run, '2')
  assert.equal(next.comments.length, 1)
  const gh = fakeGh('human notes')
  assert.throws(() => updateIssue({ result: summarize([row('a.walk.mjs')]), repo: 'o/r', run(args) { if (args[1] === 'view') throw new Error('cannot read body'); return gh.run(args) } }), /cannot read body/)
  assert.equal(gh.calls.some((c) => ['edit', 'create', 'comment'].includes(c[1])), false)
})

test('comment failure retains first-red evidence for next run; accepted-but-uncertain comments are not duplicated', () => {
  const green = publish([row('a.walk.mjs', 0)])
  const redRows = [row('a.walk.mjs')]
  for (const accepted of [false, true]) {
    const transport = fakeGh(green.body)
    assert.throws(() => updateIssue({ result: summarize(redRows, evidence(redRows, receipt('3', 'c'.repeat(40)))), repo: 'o/r', run(args) {
      if (args[1] !== 'comment') return transport.run(args)
      if (accepted) transport.run(args)
      throw new Error('comment transport failed')
    } }), /comment transport failed/)
    const pending = summary.readState(transport.body).state
    assert.ok(pending.pendingComment)
    assert.equal(pending.walks['a.walk.mjs'].firstObservedRed.run, '3')
    const next = fakeGh(transport.body, true, [...transport.comments])
    updateIssue({ result: summarize(redRows, evidence(redRows, receipt('4', 'd'.repeat(40)))), repo: 'o/r', run: next.run })
    assert.equal(next.comments.length, accepted ? 0 : 1)
    if (!accepted) {
      assert.match(next.comments[0], /run 3/)
      assert.ok(next.comments[0].includes('c'.repeat(40)))
    }
    assert.equal(summary.readState(next.body).state.pendingComment, null)
    assert.equal(summary.readState(next.body).state.walks['a.walk.mjs'].firstObservedRed.run, '3')
  }
})

// ── 性能场景冒烟（L-perf-liveness）：单列一类，不混进走查计数；没数进同一张问题单；需真素材单列、不算红 ──
const perfIds = ['perf-a', 'perf-b']
function perfEvidence(rows, plan, current = receipt()) {
  const walkRows = rows.filter((r) => !perfIds.includes(r.walk))
  const batches = [{ batch: '0', walks: walkRows.map((r) => r.walk) }, { batch: 'packaged-mac', walks: [] }, { batch: 'perf-smoke', walks: perfIds }]
  return { debts: [], receipt: current, expectedBatches: batches, manifests: batches.map((b) => ({ ...b, ...current })), sentinels: batches.map((b) => ({ batch: b.batch, ...current, result: b.batch === 'perf-smoke' ? 'failure' : 'success' })), needs: { walks: { result: 'success' }, 'packaged-mac': { result: 'success' }, 'perf-smoke': { result: 'failure' } }, perfPlan: plan }
}
test('perf smoke: no-data rows are listed in their own section, keep the walk counts and the overall verdict untouched', () => {
  const rows = [row('tests/ux/a.walk.mjs', 0), row('perf-a', 0), row('perf-b', 1)]
  const got = summarizeRows(rows, () => '没采到数据', perfEvidence(rows, { runnable: perfIds, needsRealMedia: ['perf-needs-media'], pending: [] }))
  assert.match(got.markdown, /Nightly walkthroughs: 1\/1 passed; 0 failed; 0 skipped\./)
  assert.match(got.markdown, /Perf scenario smoke: 1\/2 have data; 1 no-data; 0 missing; 1 need real media/)
  assert.match(got.markdown, /### 性能场景冒烟[^\n]*有数 1\/2，没数 1/)
  assert.match(got.markdown, /\| perf-b \| 1 \|/)
  assert.equal(got.wake.red, false, '性能场景没数不拉红「夜跑整体红」，也不改走查的计数')
  assert.equal(got.failed.length, 0)
  assert.deepEqual(got.perf.failed.map((r) => r.walk), ['perf-b'])
})
test('perf smoke: a scenario that declares needsRealMedia is listed in its own class (not no-data, not red); a missing row is still missing', () => {
  const rows = [row('perf-a', 0)]
  const got = summarizeRows(rows, () => null, perfEvidence(rows, { runnable: perfIds, needsRealMedia: ['inline-whiteboard-drag'], pending: ['pending-one'] }))
  assert.match(got.markdown, /### 需真素材，夜里不量（1）[^\n]*\n- inline-whiteboard-drag/)
  assert.doesNotMatch(got.markdown, /\| inline-whiteboard-drag \|/)
  assert.deepEqual(got.perf.missing, ['perf-b'], '清单里的场景没出结果 = 缺失，不会因为有需真素材这一类就被吞掉')
})
test('perf smoke: a first-time no-data scenario goes into the same issue comment with first-red and last-green fields', () => {
  const rows = [row('tests/ux/a.walk.mjs', 0), row('perf-a', 0), row('perf-b', 1)]
  const green = publish([row('tests/ux/a.walk.mjs', 0), row('perf-a', 0), row('perf-b', 0)], '', perfEvidence([row('tests/ux/a.walk.mjs', 0), row('perf-a', 0), row('perf-b', 0)], { runnable: perfIds, needsRealMedia: [], pending: [] }))
  const gh = fakeGh(green.body)
  updateIssue({ result: summarizeRows(rows, () => '没采到数据', perfEvidence(rows, { runnable: perfIds, needsRealMedia: [], pending: [] }, receipt('3', 'c'.repeat(40)))), repo: 'o/r', run: gh.run })
  assert.match(gh.comments.join('\n'), /- 性能场景 perf-b：.*首红 SHA c{40} .*上次绿 SHA b{40}；/)
})
test('perf smoke: an unfinished perf job (no verdict) is an infrastructure problem, a failed one is not', () => {
  const rows = [row('perf-a', 0), row('perf-b', 0)]
  const options = perfEvidence(rows, { runnable: perfIds, needsRealMedia: [], pending: [] })
  assert.equal(summarizeRows(rows, () => null, options).integrity.complete, true)
  const broken = summarizeRows(rows, () => null, { ...options, needs: { ...options.needs, 'perf-smoke': { result: 'cancelled' } } })
  assert.equal(broken.integrity.complete, false)
})
test('issue writes: only the scheduled run on main may touch the nightly issue; branch and manual runs only write their own summary', () => {
  const base = { GH_REPO: 'o/r' }
  assert.equal(mayWriteIssue({ ...base, GITHUB_EVENT_NAME: 'schedule', GITHUB_REF: 'refs/heads/main' }), true)
  assert.equal(mayWriteIssue({ ...base, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/ci/nightly-perf-smoke' }), false)
  assert.equal(mayWriteIssue({ ...base, GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main' }), false)
  assert.equal(mayWriteIssue({ ...base, GITHUB_EVENT_NAME: 'schedule', GITHUB_REF: 'refs/heads/other' }), false)
  assert.equal(mayWriteIssue({ GITHUB_EVENT_NAME: 'schedule', GITHUB_REF: 'refs/heads/main' }), false)
})

test('夜跑全量检查逾期，不把欠账当作走查失败，也不让全绿走查掩盖过期', () => {
  const rows = [row('a.walk.mjs', 0)]
  const debts = ['xyflow-react', '@other/ui'].map((id) => ({ id, kind: '参考实现对照', due: '2026-12-15', source: 'docs/registry.json', owner: 'canvas' }))
  const result = (today) => summarize(rows, { ...evidence(rows), debts, today })
  const due = result('2026-12-15')
  assert.equal(due.debtBlocked, false)
  assert.equal(due.wake.red, false)
  assert.match(due.markdown, /⚠️ .*14 天内到期.*xyflow-react/)
  const late = result('2026-12-16')
  assert.equal(late.debtBlocked, true)
  assert.equal(late.wake.red, true)
  assert.equal(late.failed.length, 0)
  assert.match(late.markdown, /✖ .*xyflow-react.*2026-12-15.*canvas.*registry.json/)
  assert.match(late.markdown, /✖ .*@other\/ui.*2026-12-15/)
  assert.equal(late.debtLines.length, 2)
  const prior = publish([row('a.walk.mjs', 1)]).body
  const issue = fakeGh(prior)
  updateIssue({ result: late, repo: 'o/r', run: issue.run })
  assert.equal(summary.readState(issue.body).state.recovered, false)
  assert.doesNotMatch(issue.comments.join('\n'), /夜跑已恢复/)
})

// ── 红了留图（2026-12-17）：run 49820308325 的 late-resend 红在「等确认卡」，只有日志、没有图，定不了是卡没出还是确认 / 收起卡住 ──
test('红了的那条走查留下它自己的截图（含观察器记下的失败帧、临时区证据目录里的图）；同批之前走查的旧图、别处的图不收；绿的和跳过的一张不留', (t) => {
  const root = makeTempDir('nomi-nightly-failure-shots-'); t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const into = path.join(root, 'runner-temp', 'nightly-failure-shots')
  const write = (file, mtimeMs) => {
    const full = path.join(root, file); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, 'png')
    if (mtimeMs) fs.utimesSync(full, mtimeMs / 1000, mtimeMs / 1000)
  }
  const since = Date.now() - 1000
  // 旧案的形状（run 49820308325 的日志）：同批先跑的 late-result 留下的图，和 late-resend 自己的 feel 证据、三面截图。
  write('tests/ux/shots/generation-lock-exit/zh-CN-i5-free-result.png', since - 60_000)
  const feel = 'artifacts/feel/generation-lock-exit-d2880ca2-1ac6-4c25-a965-d2b015ce5718'
  const own = [
    '.tmp/generation-lock-exit/zh-CN-FAIL.png',
    `${feel}/19.png`,
    `${feel}/contact-sheet.json`,
    'tests/ux/shots/generation-lock-exit/zh-CN-i5b-canvas-confirm.png',
    'tests/ux/shots/generation-lock-exit/zh-CN-i5b-storyboard-after-cancel.png',
  ]
  for (const file of own) write(file)
  // 走 walkEvidenceDir 的走查（nomi-walk-*）和驱动默认落点（nomi-verify/）把图写在系统临时区：这段时间写下的收，归到 tmp/ 下；
  // 之前那条走查留下的证据目录、临时区里别的东西（Electron 资料目录之类）不收。
  const scratch = makeTempDir('nomi-nightly-failure-shots-scratch-'); t.after(() => fs.rmSync(scratch, { recursive: true, force: true }))
  const scratchWrite = (file, mtimeMs) => {
    const full = path.join(scratch, file); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, 'png')
    if (mtimeMs) fs.utimesSync(full, mtimeMs / 1000, mtimeMs / 1000)
  }
  // 驱动那一路用驱动自己算出的默认落点，证明它真落在收图找的地方。
  const driverOut = path.relative(scratch, defaultEvidenceDir({ root, tmp: scratch }))
  assert.equal(driverOut.split(path.sep)[0], DRIVER_EVIDENCE_ROOT)
  const ownTemp = [`${WALK_EVIDENCE_PREFIX}Ab3dE9/guard/bar.png`, `${driverOut.replaceAll(path.sep, '/')}/canvas.png`]
  for (const file of ownTemp) scratchWrite(file)
  scratchWrite(`${WALK_EVIDENCE_PREFIX}0ldD1r/before.png`, since - 60_000)
  scratchWrite('nomi-test-profile/Cache/data_0', undefined)
  scratchWrite(`${WALK_EVIDENCE_PREFIX}instances/123-lock.json`, undefined)
  // 失败帧不在那两处：观察器的 contact-sheet.json 点到哪张收哪张——检出目录外的（交给上面证据目录那一路）、之前就有的不收，读不出的记录不算。
  write('.tmp/generation-lock-exit/zh-CN-i5-old.png', since - 60_000)
  const elsewhere = makeTempDir('nomi-nightly-failure-shots-outside-'); t.after(() => fs.rmSync(elsewhere, { recursive: true, force: true }))
  fs.writeFileSync(path.join(elsewhere, 'outside.png'), 'png')
  const sheet = ['.tmp/generation-lock-exit/zh-CN-FAIL.png', 'tests/ux/shots/generation-lock-exit/zh-CN-i5b-canvas-confirm.png', '.tmp/generation-lock-exit/zh-CN-i5-old.png'].map((file) => ({ screenshot: path.join(root, file) }))
  fs.writeFileSync(path.join(root, feel, 'contact-sheet.json'), JSON.stringify([...sheet, { screenshot: path.join(elsewhere, 'outside.png') }, { label: 'no screenshot' }, null]))
  const walk = 'tests/ux/generation-lock-exit-late-resend.walk.mjs'
  // 全绿的那一夜：每条都是 0 或 125，归档目录根本不出现，上传步骤 if-no-files-found: ignore 什么都不传。
  for (const status of ['0', '125']) assert.deepEqual(summary.collectFailureShots({ root, scratch, walk, status, since, into }), [])
  assert.equal(fs.existsSync(into), false)
  assert.deepEqual(summary.collectFailureShots({ root, scratch, walk, status: '1', since, into }), [...own, ...ownTemp.map((file) => `tmp/${file}`)].sort())
  for (const file of [...own, ...ownTemp.map((file) => `tmp/${file}`)]) assert.ok(fs.statSync(path.join(into, path.basename(walk), file)).isFile())
  assert.equal(fs.existsSync(path.join(into, path.basename(walk), 'tests/ux/shots/generation-lock-exit/zh-CN-i5-free-result.png')), false)
  for (const stray of ['outside.png', 'before.png', 'data_0', '123-lock.json']) assert.equal(fs.readdirSync(into, { recursive: true }).some((file) => String(file).includes(stray)), false, stray)
  for (const bad of ['', 'x', '17e11']) assert.throws(() => summary.collectFailureShots({ root, walk, status: '1', since: bad, into }), /--failure-shots/, '开跑时间读不出就报错，不能当成 0 把整夜的图全收')
})

test('点名走查的归档日志写本条结论，保留真实退出码', (t) => {
  const root = makeTempDir('nomi-nightly-shot-log-')
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const walk = 'tests/ux/composer-bar-yield-cycle.walk.mjs'
  const dir = fs.mkdtempSync(path.join(root, WALK_EVIDENCE_PREFIX))
  const shot = path.join(dir, 'frame.png')
  fs.writeFileSync(shot, 'frame')
  const since = Date.now() + 60_000 // 不收工作树里同时写下的证据
  fs.utimesSync(shot, since / 1000 + 1, since / 1000 + 1)
  const env = { ...process.env, TMP: root, TEMP: root, TMPDIR: root, WALKS: walk }
  for (const [status, expected] of [['0', '本条通过'], ['125', '已跳过'], ['1', '红了'], ['96', '红了']]) {
    const into = path.join(root, 'archive', status)
    const log = execFileSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--failure-shots', into, walk, status, String(since)], { env, encoding: 'utf8' })
    assert.ok(log.includes(`[failure-shots] ${walk} ${expected}（退出码 ${status}）`), log)
    assert.equal(fs.readFileSync(path.join(into, path.basename(walk), 'tmp', path.basename(dir), 'frame.png'), 'utf8'), 'frame')
  }
})

test('工作流在每条走查定了结论之后归档、出错不打断后面的走查；归档在检出目录外，只传 7 天、不进汇总下载', () => {
  const workflow = load(fs.readFileSync('.github/workflows/nightly-walkthroughs.yml', 'utf8'))
  const steps = workflow.jobs.walks.steps
  const script = steps.find((s) => s.name === 'Run non-paid walkthrough batch').run
  const at = (text) => { const index = script.indexOf(text); assert.ok(index >= 0, `工作流里没有：${text}`); return index }
  const collect = at('node scripts/nightly-walk-summary.mjs --failure-shots "$RUNNER_TEMP/nightly-failure-shots" "$walk" "$status" "$((started * 1000))"')
  assert.ok(at('started=$(date +%s)') < at('timeout 600 xvfb-run'), '开跑时间在这条走查启动前取（取整到秒，只会早不会晚）')
  assert.ok(at('if [ "$guard" -ne 0 ]; then status=$guard; fi') < collect, '树核对改过的结论也算红')
  assert.ok(at('set +e') < collect && collect < script.indexOf('set -e', collect), '归档出错不能让 set -e 打断这一批')
  const upload = steps.find((s) => s.name === 'Upload failed walk screenshots')
  assert.equal(upload.if, 'always()')
  assert.equal(upload.with.path, '${{ runner.temp }}/nightly-failure-shots/**')
  assert.equal(upload.with['if-no-files-found'], 'ignore')
  assert.equal(upload.with['retention-days'], 7)
  const pattern = workflow.jobs.report.steps.find((s) => s.uses?.startsWith('actions/download-artifact')).with.pattern
  assert.equal(upload.with.name.startsWith(pattern.replace('*', '')), false, '汇总只下载日志，不下载截图')
})

test('性能冒烟作业同样在每条场景定了结论之后归档失败截图 / 状态快照并上传（generation-idle-60 红过却没有现场）', () => {
  const workflow = load(fs.readFileSync('.github/workflows/nightly-walkthroughs.yml', 'utf8'))
  const steps = workflow.jobs['perf-smoke'].steps
  const script = steps.find((s) => s.name?.startsWith('Run perf scenario smoke')).run
  const at = (text) => { const index = script.indexOf(text); assert.ok(index >= 0, `工作流里没有：${text}`); return index }
  const collect = at('node scripts/nightly-walk-summary.mjs --failure-shots "$RUNNER_TEMP/nightly-failure-shots" "$id" "$status" "$((started * 1000))"')
  assert.ok(at('started=$(date +%s)') < at('timeout 300 xvfb-run') && at('status=$?') < collect, '开跑时间在启动前取、退出码在归档前拿到')
  assert.ok(at('set +e') < collect && collect < script.indexOf('set -e', collect), '归档出错不能让 set -e 打断这一批')
  const upload = steps.find((s) => s.name === 'Upload failed perf scenario screenshots')
  assert.equal(upload.if, 'always()')
  assert.equal(upload.with.path, '${{ runner.temp }}/nightly-failure-shots/**')
  assert.equal(upload.with['if-no-files-found'], 'ignore')
})

// 「未跑」只有一个判官（2026-12-17，批 0 三晚都红：mcp-key-window 退出 125，工作流 bash 当红、汇总当跳过）。
test('walkVerdict：125 跳过、0 绿、1 与读不出的红；码只出自 tests/ux/_walkSkipCode.mjs', async () => {
  const { WALK_SKIPPED_EXIT_CODE } = await import('../tests/ux/_walkSkipCode.mjs')
  assert.equal(WALK_SKIPPED_EXIT_CODE, 125)
  assert.equal(summary.walkVerdict(125), 'skipped')
  assert.equal(summary.walkVerdict('125'), 'skipped')
  assert.equal(summary.walkVerdict(0), 'green')
  assert.equal(summary.walkVerdict(1), 'red')
  assert.equal(summary.walkVerdict(124), 'red')
  assert.equal(summary.walkVerdict(NaN), 'red')
  assert.equal(summary.walkVerdict(undefined), 'red')
  const launcher = await import('../tests/ux/_launchApp.mjs')
  assert.equal(launcher.WALK_SKIPPED_EXIT_CODE, WALK_SKIPPED_EXIT_CODE, '启动器沿用同一个码，不另立')
})

test('--verdict：只有 125 与 0 的批不红；任何一条真退出 1 仍红；表读不到按红', (t) => {
  const dir = makeTempDir('nightly-verdict-')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const table = (name, lines) => { const file = path.join(dir, name); fs.writeFileSync(file, lines.map((l) => l.join('\t')).join('\n') + '\n'); return file }
  const run = (file) => spawnSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--verdict', file], { encoding: 'utf8' }).status
  const skipOnly = table('skip.tsv', [['a.walk.mjs', '0', '3', 'a.log'], ['tests/ux/mcp-key-window.walk.mjs', '125', '1', 'b.log']])
  assert.equal(run(skipOnly), 0, '125 + 0：批不红')
  assert.equal(summary.verdictExitCode(skipOnly), 0)
  const oneRed = table('red.tsv', [['a.walk.mjs', '0', '3', 'a.log'], ['b.walk.mjs', '125', '1', 'b.log'], ['c.walk.mjs', '1', '2', 'c.log']])
  assert.equal(run(oneRed), 1, '混着 125，一条真退出 1：批仍红')
  assert.equal(run(table('green.tsv', [['a.walk.mjs', '0', '3', 'a.log']])), 0)
  assert.equal(run(table('garbled.tsv', [['a.walk.mjs', 'x', '3', 'a.log']])), 1, '码读不出按红')
  assert.equal(run(path.join(dir, 'missing.tsv')), 1, '表不存在按红，不当成「没有走查」')
  // 性能冒烟没有「声明了没跑」：strict 下 125 也红（冒烟不许把没数吞掉）
  assert.equal(summary.verdictExitCode(skipOnly, { strict: true }), 1)
  assert.equal(spawnSync(process.execPath, ['scripts/nightly-walk-summary.mjs', '--verdict', skipOnly, 'strict'], { encoding: 'utf8' }).status, 1)
})

test('recovered：夜跑名单内任何一条跳过都不算恢复（跳过 = 这晚不知道好不好）；跳过不冒充绿；真红转绿且零跳过才恢复', () => {
  const red = publish([row('a.walk.mjs'), row('b.walk.mjs')])
  assert.doesNotMatch(red.comments.join(''), /已恢复/)
  const skippedOne = publish([row('a.walk.mjs', 0), row('b.walk.mjs', 125)], red.body)
  assert.doesNotMatch(skippedOne.comments.join(''), /已恢复/, '还有一条跳过：不知道，不算好')
  assert.equal(summary.readState(skippedOne.body).state.walks['b.walk.mjs'].lastKnownStatus, 'red', '跳过盖不掉旧红')
  const green = publish([row('a.walk.mjs', 0), row('b.walk.mjs', 0)], skippedOne.body)
  assert.equal(green.comments.filter((c) => /已恢复/.test(c)).length, 1)
  // 一直跳过的走查（从没绿过）也挡：哪天前置判断写坏、每晚静默跳过，问题单不会被关掉
  const alwaysSkipped = publish([row('a.walk.mjs', 0), row('never.walk.mjs', 125)])
  assert.equal(alwaysSkipped.comments.filter((c) => /已恢复/.test(c)).length, 0)
  const allSkipped = publish([row('a.walk.mjs', 125), row('b.walk.mjs', 125)], green.body)
  assert.doesNotMatch(allSkipped.comments.join(''), /已恢复/)
  // 跳过混着真退出 1：仍红
  const stillRed = summarize([row('a.walk.mjs', 0), row('b.walk.mjs', 125), row('c.walk.mjs', 1)])
  assert.equal(stillRed.failed.length, 1)
  assert.equal(stillRed.skipped.length, 1)
})

test('主人不在的旧红结构上留不下来：从夜跑表拿掉的走查、登记表里没了的场景清掉；主人还在、只是这晚没跑到的照挡', () => {
  // 真案：11-18 随 #1560 删掉，#1121 的「仍记红」里挂到 12-17
  const deleted = 'tests/ux/vendor-connection-health.walk.mjs'
  const unregisteredScenario = 'scenario-gone-from-registry'
  assert.equal(perfSmokePlanFor(process.cwd(), {}).runnable.includes(unregisteredScenario), false, '前提：登记表里没有这个场景')
  const red = publish([row('a.walk.mjs'), row(deleted), row(unregisteredScenario)])
  const night = publish([row('a.walk.mjs', 0)], red.body)
  const walks = summary.readState(night.body).state.walks
  assert.equal(walks[deleted], undefined, '今晚的应跑清单里没有：整夜跑完，这条旧红不见')
  assert.equal(walks[unregisteredScenario], undefined, '登记表里没了：这条旧红不见')
  assert.equal(night.comments.filter((c) => /已恢复/.test(c)).length, 1, '没主人的旧红不再挡着恢复')

  const stillListed = publish([row('a.walk.mjs'), row(STILL_IN_REPO)])
  const notRun = publish([row('a.walk.mjs', 0)], stillListed.body, evidence([row('a.walk.mjs'), row(STILL_IN_REPO)]))
  assert.equal(summary.readState(notRun.body).state.walks[STILL_IN_REPO]?.lastKnownStatus, 'red', '还在应跑清单里、这晚没跑到：照记红')
  assert.doesNotMatch(notRun.comments.join(''), /已恢复/)

  const scenarioRed = publish([row('a.walk.mjs'), row(REGISTERED_SCENARIO)])
  const scenarioNotRun = publish([row('a.walk.mjs', 0)], scenarioRed.body)
  assert.equal(summary.readState(scenarioNotRun.body).state.walks[REGISTERED_SCENARIO]?.lastKnownStatus, 'red', '性能场景还在登记表里：照记红')
  assert.doesNotMatch(scenarioNotRun.comments.join(''), /已恢复/)
})

test('工作流不再在 bash 里自判红：没跑的码从汇总读，job 成败走 --verdict（免费走查批与性能冒烟两处）', () => {
  const workflow = load(fs.readFileSync('.github/workflows/nightly-walkthroughs.yml', 'utf8'))
  const free = workflow.jobs.walks.steps.find((s) => s.name === 'Run non-paid walkthrough batch').run
  const perf = workflow['jobs']['perf-smoke'].steps.find((s) => s.name?.startsWith('Run perf scenario smoke')).run
  for (const script of [free, perf]) {
    assert.doesNotMatch(script, /failed=/, 'bash 不再攒自己的红标志')
    assert.doesNotMatch(script, /"\$status" -ne 0/, 'bash 不再自己比对退出码')
    assert.doesNotMatch(script, /status=125\b/, '没跑的码不在 bash 里写死')
    assert.match(script, /nightly-walk-summary\.mjs --verdict /)
  }
  const freeStep = workflow.jobs.walks.steps.find((s) => s.name === 'Run non-paid walkthrough batch')
  assert.equal(freeStep.env.NOMI_WALK_FOREGROUND_OK, '1', '夜里虚拟屏上没人，声明前台的走查放行真跑，不按 125 跳过')
})

test('tests/ux 里除了常量的主人，没有任何地方把 125 当退出码写死', () => {
  const dir = 'tests/ux'
  const offenders = fs.readdirSync(dir, { recursive: true })
    .map(String).filter((f) => /\.(mjs|cjs|js)$/.test(f) && !/\.test\.mjs$/.test(f) && path.basename(f) !== '_walkSkipCode.mjs')
    .filter((f) => !f.startsWith('node_modules'))
    .filter((f) => /(?:exit\(\s*125\s*\)|exitCode\s*=\s*125|status\s*[!=]==?\s*125|code\s*[!=]==?\s*125)/.test(fs.readFileSync(path.join(dir, f), 'utf8')))
  assert.deepEqual(offenders, [], '跳过码只从 tests/ux/_walkSkipCode.mjs 取')
})

test('paid rehearsal reds are listed by name (real 12-22 run 51033131598); a night without them has no section', () => {
  const rows = [{ walk: 'tests/ux/a.walk.mjs', batch: 0, status: 0, seconds: 1 }]
  const rehearsalReds = ['agent-long-chat-real.paid.mjs 演练不过，不在「今天不过」名单里：round 4: no successful write_script']
  const red = summarizeRows(rows, () => null, { ...evidence(rows), rehearsalReds })
  assert.match(red.markdown, /### 付费走查演练红（1）\n- agent-long-chat-real\.paid\.mjs 演练不过/)
  assert.match(red.markdown.split('\n')[0], /付费走查演练红 1 条/)
  assert.doesNotMatch(summarize(rows).markdown, /付费走查演练红/)
})
