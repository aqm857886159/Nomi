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
const prRun = (over = {}) => ({ ...real.run, pull_requests: [{ number: 7 }], ...over })
const runMain = (opts, r = prRun(), now = startedAt(real.run) + 3 * HOUR) => {
  const out = []
  const { gh, calls } = fakeGh(opts)
  const result = runCapacityRequeue({ env: { GITHUB_REPOSITORY: 'o/r', NOMI_WORKFLOW_RUN: JSON.stringify(r) }, gh, now, write: (s) => out.push(s) })
  return { result, calls, out: out.join('') }
}

test('main：重排时 POST rerun-failed-jobs 并写 summary', () => {
  const { result, calls, out } = runMain()
  assert.equal(result.requeue, true)
  assert.ok(calls.some(([m, p]) => m === 'POST' && p === `repos/o/r/actions/runs/${real.run.id}/rerun-failed-jobs`))
  assert.match(out, /已自动重排/)
})

test('main：第 6 次仍只 POST rerun-failed-jobs（不整轮重跑）；过了 18 小时不 POST', () => {
  const posts = (after) => runMain({}, prRun({ run_attempt: 6 }), startedAt(real.run) + after).calls.filter(([m]) => m === 'POST').map(([, p]) => p)
  assert.deepEqual(posts(17 * HOUR), [`repos/o/r/actions/runs/${real.run.id}/rerun-failed-jobs`])
  assert.deepEqual(posts(19 * HOUR), [])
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

test('main：API 出错不抛、不重排', () => {
  const { result, calls, out } = runMain({ fail: true })
  assert.equal(result.requeue, false)
  assert.ok(!calls.some(([m]) => m === 'POST'))
  assert.match(out, /出错/)
})

// 50633967394 首轮与后来的 PR Body 50634631635。没领到机器的 job 也有 started_at，runner_id 为 0。
const queued = { id: 156238905775, name: 'Validation Scope', status: 'queued', created_at: '2026-12-20T13:54:42Z', started_at: '2026-12-20T13:54:42Z', runner_id: 0 }
const later = { id: 156240959515, name: 'PR Body', status: 'completed', created_at: '2026-12-20T14:01:11Z', started_at: '2026-12-20T14:02:53Z', runner_id: 1000076598 }
const actions = 'repos/o/r/actions'
const target = `${actions}/runs/50633967394`
async function scan({ attempt = 1, event = 'push', evidence = [later], minutes = 35, status = 'queued' } = {}) {
  const run = { id: 50633967394, event, head_branch: 'main', run_attempt: attempt, status }
  const posts = []
  const out = []
  const gh = ([url], method = 'GET') => {
    if (method === 'POST') return posts.push(url)
    if (url.startsWith(`${actions}/workflows/quality-gate.yml/runs?`)) {
      return url.includes(`status=${status}`) ? [run] : []
    }
    if (url.startsWith(`${target}/jobs?`)) return { jobs: [queued, { ...queued, id: 156238905974, name: 'Contracts' }] }
    if (url.startsWith(`${actions}/runs?`)) return [
      { id: 99, path: '.github/workflows/capacity-requeue.yml', status: 'in_progress' },
      { id: 50634631635, status: 'completed', updated_at: '2026-12-20T14:03:00Z' },
    ]
    if (url.startsWith(`${actions}/runs/99/jobs?`)) return { jobs: [later] }
    if (url.startsWith(`${actions}/runs/50634631635/jobs?`)) return { jobs: evidence }
    if (url === `${actions}/jobs/${queued.id}`) return { ...queued, run_attempt: attempt }
    if (url === target) return posts.length ? { ...run, status: 'completed', conclusion: 'cancelled' } : run
    throw new Error(`unexpected GET ${url}`)
  }
  await runCapacityRequeue({
    env: { GITHUB_REPOSITORY: 'o/r', GITHUB_EVENT_NAME: 'schedule', GITHUB_RUN_ID: '99', NOMI_WORKFLOW_RUN: 'null' },
    now: Date.parse(queued.created_at) + minutes * 60_000, gh, write: (s) => out.push(s),
  })
  assert.doesNotMatch(out.join(''), /出错/)
  return { posts, summary: out.join('') }
}

test('main 排队超过 15 分钟且后来入队的 job 已领机 → 强制取消再整轮重排，最多两次', async () => {
  const workflow = load(fs.readFileSync(path.join(import.meta.dirname, '../../.github/workflows/capacity-requeue.yml'), 'utf8'))
  for (const attempt of [1, 2]) {
    const { posts, summary } = await scan({ attempt, status: attempt === 1 ? 'queued' : 'in_progress' })
    assert.deepEqual(posts, [`${target}/force-cancel`, `${target}/rerun`])
    for (const marker of ['50633967394', queued.name, '35', String(later.id), `${attempt}/2`]) assert.ok(summary.includes(marker), summary)
  }
  assert.deepEqual((await scan({ attempt: 3 })).posts, [])
  assert.deepEqual((await scan({ minutes: 15 })).posts, [])
  assert.ok(workflow.on.schedule.length)
  assert.match(workflow.jobs.requeue.if, /schedule/)
})

test('队列饱和 → 仅有更早入队、仍在排队或没领到机器的 job，不发 POST', async () => {
  const { posts } = await scan({ evidence: [
    { ...later, created_at: '2026-12-20T13:50:00Z' },
    { ...later, status: 'queued', runner_id: 0 },
    { ...later, conclusion: 'cancelled', runner_id: 0 },
    { ...later, started_at: null },
  ] })
  assert.deepEqual(posts, [])
})

test('PR 即使分支名是 main、排队 35 分钟且后来的 job 已领机，也不发 POST', async () => {
  assert.deepEqual((await scan({ event: 'pull_request' })).posts, [])
})
