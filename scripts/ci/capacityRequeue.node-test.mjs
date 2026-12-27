import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { decideRequeue, REQUEUE_WINDOW_MS, runCapacityRequeue } from './capacityRequeue.mjs'

import { load } from 'js-yaml'

const fx = (name) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'))
// 真实的完整 job 列表（含汇总 job "Quality Gate"）与真注解原文，gh api 取回：
//  not-acquired-1 / -3：run 49587931895 的第 1、3 次（visual 与 orphan-2of3 排不上；汇总 job 同时 failure）
//  superseded：run 49486513435（被同 PR 新推送顶掉，全部 job 被取消）
//  real-red：run 47530609420（Design Lab 自己 failure，单 job 时代的名字）
// now 默认在第一次开跑后 3 小时；after 按「第一次开跑后多久」改。
const HOUR = 60 * 60_000
const startedAt = (run) => Date.parse(run.created_at ?? '2026-12-15T16:20:36Z')
const ctx = (name, over = {}) => {
  const f = fx(name)
  return { run: { ...f.run, ...over.run }, jobs: over.jobs ?? f.jobs, annotationsByJob: f.annotationsByJob, currentHeadSha: 'head' in over ? over.head : f.run.head_sha, now: startedAt(f.run) + (over.after ?? 3 * HOUR) }
}
const ok = (id, name) => ({ id, name, conclusion: 'success', steps: [{ name: 's', status: 'completed', conclusion: 'success' }] })

test('真实 run 49587931895 第 3 次（开跑 2 小时 13 分后又没分到，汇总 job 同时 failure） -> 继续补', () => {
  const c = ctx('run-not-acquired-3.json', { after: Date.parse('2026-12-15T18:33:40Z') - Date.parse('2026-12-15T16:20:36Z') })
  assert.ok(c.jobs.some((j) => j.name === 'Quality Gate' && j.conclusion === 'failure'), '夹具里必须带着 failure 的汇总 job')
  const d = decideRequeue(c)
  assert.equal(d.requeue, true)
  assert.deepEqual(d.jobs, ['Design Lab (macOS) visual'])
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

test('只看离第一次开跑多久，不看补过几次：第 6 次没分到仍补，满 18 小时后不补，取不到开跑时间不补', () => {
  const sixth = (over = {}) => decideRequeue(ctx('run-not-acquired-1.json', { ...over, run: { run_attempt: 6, ...over.run } }))
  assert.equal(REQUEUE_WINDOW_MS, 18 * HOUR)
  assert.equal(sixth().requeue, true)
  assert.equal(sixth({ after: 18 * HOUR }).requeue, true)
  const late = sixth({ after: 18 * HOUR + 1 })
  assert.equal(late.requeue, false)
  assert.match(late.reason, /18 小时.*红着等人/)
  assert.equal(sixth({ run: { created_at: undefined } }).requeue, false)
})

test('第 6 次也一样：混着一个真红不补，提交已换不补', () => {
  const c = ctx('run-not-acquired-1.json', { run: { run_attempt: 6 } })
  assert.equal(decideRequeue({ ...c, jobs: [...c.jobs, { id: 5, name: 'Unit (9)', conclusion: 'failure', steps: [] }] }).requeue, false)
  assert.equal(decideRequeue({ ...c, currentHeadSha: 'b'.repeat(40) }).requeue, false)
  assert.equal(decideRequeue(c).requeue, true)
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
const prRun = (over = {}) => ({ ...real.run, status: 'completed', conclusion: 'cancelled', pull_requests: [{ number: 7 }], ...over })
const sweep = (runs, { head = real.run.head_sha, fail = null, after = 3 * HOUR } = {}) => {
  const out = []
  const posts = []
  const gh = ([p], method = 'GET') => {
    if (fail && p.includes(fail)) throw new Error('boom\nsecond line')
    if (method === 'POST') return posts.push(p)
    if (p.includes('/workflows/quality-gate.yml/runs?')) return runs
    if (p.includes('/jobs?')) return { jobs: real.jobs }
    if (p.includes('/annotations')) return real.annotationsByJob[p.split('/').at(-2)] ?? []
    if (p.includes('/pulls/')) return { head: { sha: head } }
    if (p.includes('/branches/main')) return { commit: { sha: head } }
    throw new Error(`unexpected GET ${p}`)
  }
  runCapacityRequeue({ env: { GITHUB_REPOSITORY: 'o/r' }, gh, now: startedAt(real.run) + after, write: (s) => out.push(s) })
  return { posts, out: out.join('') }
}
const rerun = (id) => `repos/o/r/actions/runs/${id}/rerun-failed-jobs`

test('一次把全仓该补的都补上，不看是哪一轮触发的；同一份请求只看最新一轮', () => {
  const { posts, out } = sweep([
    prRun({ id: 5, pull_requests: [{ number: 9 }] }),
    prRun({ id: 4, pull_requests: [{ number: 8 }], status: 'in_progress', conclusion: null }),
    prRun({ id: 3, pull_requests: [{ number: 8 }] }),
    prRun({ id: 2, conclusion: 'failure' }),
    prRun({ id: 1 }),
  ])
  assert.deepEqual(posts, [rerun(5), rerun(2)])
  assert.match(out, /run 5 已自动重排/)
})

test('工作流全仓只有一个并发组，也不按结论跳过：跳过的那份会把在等的挤掉，自己又不干活', () => {
  const workflow = load(fs.readFileSync(path.join(import.meta.dirname, '../../.github/workflows/capacity-requeue.yml'), 'utf8'))
  assert.deepEqual(workflow.concurrency, { group: 'capacity-requeue', 'cancel-in-progress': false })
  assert.equal(workflow.jobs.requeue.if, undefined)
  assert.ok(workflow.on.schedule.length)
})

test('第 6 次仍只重跑没分到的那几项（不整轮重跑）；过了 18 小时不补', () => {
  assert.deepEqual(sweep([prRun({ id: 1, run_attempt: 6 })], { after: 17 * HOUR }).posts, [rerun(1)])
  assert.deepEqual(sweep([prRun({ id: 1, run_attempt: 6 })], { after: 19 * HOUR }).posts, [])
})

test('提交已换不补；push 只认 main 当前头；fork 的请求不补', () => {
  assert.deepEqual(sweep([prRun()], { head: 'c'.repeat(40) }).posts, [])
  assert.equal(sweep([prRun({ event: 'push', head_branch: 'main' })]).posts.length, 1)
  assert.equal(sweep([prRun({ event: 'push', head_branch: 'feat/x' })]).posts.length, 0)
  // 每天两遍全开：主干已经往前走了也照补，它按提交各自成组，顶不掉别人。
  assert.equal(sweep([prRun({ event: 'workflow_dispatch', head_branch: 'main', head_sha: 'older' })]).posts.length, 1)
  assert.equal(sweep([prRun({ event: 'workflow_dispatch', head_branch: 'feat/x' })]).posts.length, 0)
  assert.equal(sweep([prRun({ pull_requests: [] })]).posts.length, 0)
})

test('取数出错不抛；一轮出错不连累别的轮次', () => {
  const one = sweep([prRun({ id: 2, pull_requests: [{ number: 9 }] }), prRun({ id: 1 })], { fail: '/runs/2/' })
  assert.deepEqual(one.posts, [rerun(1)])
  assert.match(one.out, /run 2 取数或重排调用出错/)
  const none = sweep([prRun()], { fail: '/workflows/' })
  assert.deepEqual(none.posts, [])
  assert.match(none.out, /这次没补/)
})
