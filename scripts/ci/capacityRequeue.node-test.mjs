import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { decideRequeue, main } from './capacityRequeue.mjs'

const fx = (name) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'))
// 真 job / 真注解原文：152784257692（run 49587931895，排不上）与 152342439433（run 49486513435，被新推送顶掉）。
const notAcquired = fx('job-not-acquired.json')
const superseded = fx('job-superseded.json')
const annotations = {
  [notAcquired.id]: fx('annotations-not-acquired.json'),
  [superseded.id]: fx('annotations-superseded.json'),
}
const HEAD = 'a'.repeat(40)
const ok = (id, name) => ({ id, name, conclusion: 'success', steps: [{ name: 's', status: 'completed', conclusion: 'success' }] })
const run = (over = {}) => ({ id: 1, head_sha: HEAD, run_attempt: 1, event: 'pull_request', head_branch: 'x', pull_requests: [{ number: 7 }], ...over })
const decide = ({ jobs, runOver, head = HEAD, ann = annotations }) => decideRequeue({
  run: run(runOver), jobs, annotationsByJob: ann, currentHeadSha: head,
})
const stuck = { ...notAcquired, id: 900, run_attempt: 1 }
const stuckAnn = { 900: annotations[notAcquired.id] }

test('排不上托管机 -> 重排（真 job 原文）', () => {
  const d = decide({ jobs: [ok(1, 'a'), notAcquired], ann: annotations })
  assert.equal(d.requeue, true)
  assert.deepEqual(d.jobs, [notAcquired.name])
})

test('被同 PR 新推送顶掉 -> 不重排（真 job 原文，该 job 还跑过 step）', () => {
  const d = decide({ jobs: [ok(1, 'a'), superseded] })
  assert.equal(d.requeue, false)
})

test('被顶掉的注解就算套在没有 step 的 job 上也不重排：只认注解原文', () => {
  const bare = { ...superseded, steps: [] }
  assert.equal(decide({ jobs: [bare] }).requeue, false)
})

test('同一 run 里另有 failure -> 不重排', () => {
  const d = decide({ jobs: [{ id: 5, name: 'Unit', conclusion: 'failure', steps: [] }, stuck], ann: stuckAnn })
  assert.equal(d.requeue, false)
  assert.match(d.reason, /真红/)
})

test('超时 -> 不重排', () => {
  assert.equal(decide({ jobs: [{ id: 5, name: 'Lab', conclusion: 'timed_out', steps: [] }, stuck], ann: stuckAnn }).requeue, false)
})

test('head 已变 -> 不重排；拿不到当前头 -> 不重排', () => {
  assert.equal(decide({ jobs: [stuck], ann: stuckAnn, head: 'b'.repeat(40) }).requeue, false)
  assert.equal(decide({ jobs: [stuck], ann: stuckAnn, head: null }).requeue, false)
})

test('run_attempt 3 -> 不重排；attempt 2 仍可重排', () => {
  assert.equal(decide({ jobs: [stuck], ann: stuckAnn, runOver: { run_attempt: 3 } }).requeue, false)
  assert.equal(decide({ jobs: [stuck], ann: stuckAnn, runOver: { run_attempt: 2 } }).requeue, true)
})

test('step 跑过一部分再被取消，即使注解带同一句话也不重排', () => {
  const partial = { ...stuck, steps: [{ name: 'Install', status: 'completed', conclusion: 'success' }] }
  assert.equal(decide({ jobs: [partial], ann: stuckAnn }).requeue, false)
})

test('被取消但没有注解 / 没有被取消的 job -> 不重排', () => {
  assert.equal(decide({ jobs: [stuck], ann: {} }).requeue, false)
  assert.equal(decide({ jobs: [ok(1, 'a')] }).requeue, false)
})

test('一个排不上、另一个被别的原因取消 -> 不重排', () => {
  assert.equal(decide({ jobs: [stuck, superseded], ann: { ...stuckAnn, ...annotations } }).requeue, false)
})

// 取数与调用：只有判重排才 POST rerun-failed-jobs；API 出错不抛、不重排。
const fakeGh = ({ jobs, ann, head = HEAD, fail = false }) => {
  const calls = []
  const gh = (args, method = 'GET') => {
    calls.push([method, args[0]])
    if (fail) throw new Error('boom\nsecond line')
    const p = args[0]
    if (p.includes('/jobs')) return { jobs }
    if (p.includes('/annotations')) return ann[p.split('/').at(-2)] ?? []
    if (p.includes('/pulls/')) return { head: { sha: head } }
    if (p.includes('/branches/main')) return { commit: { sha: head } }
    return null
  }
  return { gh, calls }
}
const runMain = (opts, r = run()) => {
  const out = []
  const { gh, calls } = fakeGh(opts)
  const result = main({ env: { GITHUB_REPOSITORY: 'o/r', NOMI_WORKFLOW_RUN: JSON.stringify(r) }, gh, write: (s) => out.push(s) })
  return { result, calls, out: out.join('') }
}

test('main：重排时 POST rerun-failed-jobs 并写 summary', () => {
  const { result, calls, out } = runMain({ jobs: [stuck], ann: stuckAnn })
  assert.equal(result.requeue, true)
  assert.ok(calls.some(([m, p]) => m === 'POST' && p === 'repos/o/r/actions/runs/1/rerun-failed-jobs'))
  assert.match(out, /已自动重排/)
})

test('main：不重排时绝不 POST；push 事件只认 main 当前头', () => {
  const a = runMain({ jobs: [stuck], ann: stuckAnn, head: 'c'.repeat(40) })
  assert.ok(!a.calls.some(([m]) => m === 'POST'))
  const b = runMain({ jobs: [stuck], ann: stuckAnn }, run({ event: 'push', head_branch: 'main' }))
  assert.equal(b.result.requeue, true)
  const c = runMain({ jobs: [stuck], ann: stuckAnn }, run({ event: 'push', head_branch: 'feat/x' }))
  assert.equal(c.result.requeue, false)
  const d = runMain({ jobs: [stuck], ann: stuckAnn }, run({ pull_requests: [] }))
  assert.equal(d.result.requeue, false)
})

test('main：API 出错不抛、不重排', () => {
  const { result, calls, out } = runMain({ fail: true })
  assert.equal(result.requeue, false)
  assert.ok(!calls.some(([m]) => m === 'POST'))
  assert.match(out, /出错/)
})
