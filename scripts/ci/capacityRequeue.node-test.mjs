import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { decideRequeue, runCapacityRequeue } from './capacityRequeue.mjs'

import { load } from 'js-yaml'

const fx = (name) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'))
// 真实的完整 job 列表（含汇总 job "Quality Gate"）与真注解原文，gh api 取回：
//  not-acquired-1 / -3：run 49587931895 的第 1、3 次（visual 与 orphan-2of3 排不上；汇总 job 同时 failure）
//  superseded：run 49486513435（被同 PR 新推送顶掉，全部 job 被取消）
//  real-red：run 47530609420（Design Lab 自己 failure，单 job 时代的名字）
// 次数默认是第 1 次；夹具里真实的次数由用到它的那条自己写。
const ctx = (name, over = {}) => {
  const f = fx(name)
  return { run: { ...f.run, run_attempt: 1, ...over.run }, jobs: over.jobs ?? f.jobs, annotationsByJob: f.annotationsByJob, currentHeadSha: 'head' in over ? over.head : f.run.head_sha }
}
const ok = (id, name) => ({ id, name, conclusion: 'success', steps: [{ name: 's', status: 'completed', conclusion: 'success' }] })

test('汇总 job 跟着红（真实 run 49587931895）-> 仍补；同一轮已经补过一次 -> 红着等人', () => {
  const c = ctx('run-not-acquired-3.json')
  assert.ok(c.jobs.some((j) => j.name === 'Quality Gate' && j.conclusion === 'failure'), '夹具里必须带着 failure 的汇总 job')
  const d = decideRequeue(c)
  assert.equal(d.requeue, true)
  assert.deepEqual(d.jobs, ['Design Lab (macOS) visual'])
  for (const run_attempt of [2, 3, undefined]) {
    const again = decideRequeue(ctx('run-not-acquired-3.json', { run: { run_attempt } }))
    assert.equal(again.requeue, false)
    assert.match(again.reason, /红着等人/)
  }
})

test('真实 run 第 1 次：两个 Design Lab job 都排不上，汇总 job failure -> 重排两个', () => {
  const d = decideRequeue(ctx('run-not-acquired-1.json'))
  assert.equal(d.requeue, true)
  assert.deepEqual(d.jobs.sort(), ['Design Lab (macOS) orphan-2of3', 'Design Lab (macOS) visual'])
})

test('被同 PR 新推送顶掉（真实 run 49486513435，全部 job 被取消） -> 不重排', () => {
  assert.equal(decideRequeue(ctx('run-superseded.json')).requeue, false)
})

test('Design Lab 自己真红（真实 run 47530609420） -> 不重排', () => {
  const d = decideRequeue(ctx('run-real-red.json'))
  assert.equal(d.requeue, false)
  assert.match(d.reason, /Design Lab/)
})

test('排不上之外，同 run 里另有 failure / 超时 / 别的取消 -> 不重排', () => {
  for (const conclusion of ['failure', 'timed_out']) {
    const c = ctx('run-not-acquired-1.json')
    c.jobs = [...c.jobs, { id: 5, name: 'Unit (9)', conclusion, steps: [] }]
    assert.equal(decideRequeue(c).requeue, false, conclusion)
  }
  // 被取消但注解是被顶掉：拿真 superseded 的一个 job 混进来
  const sup = ctx('run-superseded.json')
  const other = sup.jobs.find((j) => j.conclusion === 'cancelled')
  const c = ctx('run-not-acquired-1.json')
  c.jobs = [...c.jobs, other]
  c.annotationsByJob = { ...c.annotationsByJob, ...sup.annotationsByJob }
  assert.equal(decideRequeue(c).requeue, false)
})

test('汇总 job 超时 -> 不重排；汇总 job 按 run.name 认，名字对不上就当普通 job（红即不重排）', () => {
  const c = ctx('run-not-acquired-1.json')
  c.jobs = c.jobs.map((j) => (j.name === 'Quality Gate' ? { ...j, conclusion: 'timed_out' } : j))
  assert.equal(decideRequeue(c).requeue, false)
  assert.equal(decideRequeue(ctx('run-not-acquired-1.json', { run: { name: 'Renamed Gate' } })).requeue, false)
})

test('head 已变 / 拿不到当前头 -> 不重排', () => {
  assert.equal(decideRequeue(ctx('run-not-acquired-1.json', { head: 'b'.repeat(40) })).requeue, false)
  assert.equal(decideRequeue(ctx('run-not-acquired-1.json', { head: null })).requeue, false)
})

test('step 跑过一部分再被取消，即使注解带同一句话也不重排', () => {
  const c = ctx('run-not-acquired-1.json')
  c.jobs = c.jobs.map((j) => (j.name.endsWith('visual') ? { ...j, steps: [{ name: 'Install', status: 'completed', conclusion: 'success' }] } : j))
  assert.equal(decideRequeue(c).requeue, false)
})

test('被取消但没有注解 / 全绿 -> 不重排', () => {
  const c = ctx('run-not-acquired-1.json')
  c.annotationsByJob = {}
  assert.equal(decideRequeue(c).requeue, false)
  assert.equal(decideRequeue({ run: { name: 'Quality Gate', head_sha: 'a', run_attempt: 1 }, jobs: [ok(1, 'x'), ok(2, 'Quality Gate')], annotationsByJob: {}, currentHeadSha: 'a' }).requeue, false)
})

// 契约：判定靠「汇总 job 的显示名 == workflow 名」归因它的红；谁改了名，这里先红，不会悄悄失效。
test('契约：quality-gate.yml 里 needs 含 mac-package 且 if: !cancelled() 的汇总 job，显示名等于 workflow 的 name', () => {
  const wf = load(fs.readFileSync(path.join(import.meta.dirname, '../../.github/workflows/quality-gate.yml'), 'utf8'))
  const summaries = Object.values(wf.jobs).filter((j) => (j.needs ?? []).includes('mac-package') && /!cancelled\(\)/.test(String(j.if)))
  assert.equal(summaries.length, 1)
  assert.equal(summaries[0].name, wf.name)
})

// 取数与调用：只有判重排才 POST rerun-failed-jobs；API 出错不抛、不重排。用真实 run 的完整 job 列表。
const real = fx('run-not-acquired-1.json')
const fakeGh = ({ head = real.run.head_sha, fail = false } = {}) => {
  const calls = []
  const gh = (args, method = 'GET') => {
    calls.push([method, args[0]])
    if (fail) throw new Error('boom\nsecond line')
    const p = args[0]
    if (p.includes('/jobs')) return { jobs: real.jobs }
    if (p.includes('/annotations')) return real.annotationsByJob[p.split('/').at(-2)] ?? []
    if (p.includes('/pulls/')) return { head: { sha: head } }
    if (p.includes('/branches/main')) return { commit: { sha: head } }
    return null
  }
  return { gh, calls }
}
const prRun = (over = {}) => ({ ...real.run, run_attempt: 1, pull_requests: [{ number: 7 }], ...over })
const runMain = (opts, r = prRun()) => {
  const out = []
  const { gh, calls } = fakeGh(opts)
  const result = runCapacityRequeue({ env: { GITHUB_REPOSITORY: 'o/r', NOMI_WORKFLOW_RUN: JSON.stringify(r) }, gh, write: (s) => out.push(s) })
  return { result, calls, out: out.join('') }
}

test('main：重排时只 POST rerun-failed-jobs（不整轮重跑、不取消）并写 summary；补过一次就不再 POST', () => {
  const { result, calls, out } = runMain()
  assert.equal(result.requeue, true)
  const posts = (all) => all.filter(([m]) => m === 'POST').map(([, p]) => p)
  assert.deepEqual(posts(calls), [`repos/o/r/actions/runs/${real.run.id}/rerun-failed-jobs`])
  assert.match(out, /已自动重排/)
  assert.deepEqual(posts(runMain({}, prRun({ run_attempt: 2 })).calls), [])
})

test('main：不重排时绝不 POST；push 事件只认 main 当前头；fork PR 不重排', () => {
  assert.ok(!runMain({ head: 'c'.repeat(40) }).calls.some(([m]) => m === 'POST'))
  assert.equal(runMain({}, prRun({ event: 'push', head_branch: 'main' })).result.requeue, true)
  assert.equal(runMain({}, prRun({ event: 'push', head_branch: 'feat/x' })).result.requeue, false)
  // 每天两遍全开：主干已经往前走了也照补，它按提交各自成组，顶不掉别人。
  assert.equal(runMain({}, prRun({ event: 'workflow_dispatch', head_branch: 'main', head_sha: 'older' })).result.requeue, true)
  assert.equal(runMain({}, prRun({ event: 'workflow_dispatch', head_branch: 'feat/x' })).result.requeue, false)
  assert.equal(runMain({}, prRun({ pull_requests: [] })).result.requeue, false)
})

test('main：头已经换了 / 已经补过一次，一次注解都不问（省整仓接口额度）', () => {
  const asked = (r) => r.calls.filter(([, p]) => p.includes('/annotations')).length
  assert.equal(asked(runMain({ head: 'c'.repeat(40) })), 0)
  assert.equal(asked(runMain({}, prRun({ run_attempt: 2 }))), 0)
  assert.ok(asked(runMain()) > 0)
})

test('main：API 出错不抛、不重排', () => {
  const { result, calls, out } = runMain({ fail: true })
  assert.equal(result.requeue, false)
  assert.ok(!calls.some(([m]) => m === 'POST'))
  assert.match(out, /出错/)
})
