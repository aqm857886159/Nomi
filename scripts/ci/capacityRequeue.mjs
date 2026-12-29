// Quality Gate 调度恢复：已取消的托管任务按注解重排，仍在排队的 main 任务按实际领机记录判定。
//
// 为什么只能事后重排、不能在源头消掉：根因是 GitHub 托管 macOS arm64 池在美国白天的容量，不在我们手里；
// 换池的路都量过否掉了（Intel 托管机慢 1.5–2 倍且官方 2027 年停；像素搬 Linux 字体栈不是 Mac 创作者看到的；
// 付费大机器 / 自托管个人公开仓库用不了）。所以这里只认「调度器没分到机器」这一种取消，不碰任何我们自己的判定：
// 步骤失败、像素差异、孤字、超时、被同 PR 新推送顶掉的取消，一律不重排。
//
// 已完成的 run 由 decideRequeue 判定。一直 queued 的 main run 没有完成事件，由定时扫描单独处理。

import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

export const NOT_ACQUIRED_MARKER = 'not acquired by Runner of type hosted'
/**
 * 已结束的 run：从它第一次开跑（created_at，重跑不变）起 18 小时内，没分到机器就一直补，只重跑没分到的那几项；过了才红着等人。
 * 取 18 小时是为了一定跨过北京 12–21 点：2026-12-20 到 26 日 Mac 机器这段时间分到 60 次、空等 6 次，0–9 点分到 194 次、空等 112 次。
 * 夜里开跑的那一轮只补 8 小时，正好在有机器之前停下。
 * 不按次数：分不分得到看运气（两天里等满 15 分钟没分到 148 次、分到 120 次），连输三次很常见，按次数停等于要人守着点重跑。
 */
export const REQUEUE_WINDOW_MS = 18 * 60 * 60_000
/** 只管 main 上一直排队的那条扫描：它强制取消再整轮重跑，会连跑过的一起重来，所以仍按次数，最多 2 次。 */
export const MAX_FULL_RERUN_ATTEMPT = 2

const stepRan = (step) => step.status === 'in_progress' || (step.conclusion != null && step.conclusion !== 'skipped')
const annotationsOf = (annotationsByJob, job) => annotationsByJob?.[job.id] ?? []
const isNotAcquired = (job, annotationsByJob) => (
  job.conclusion === 'cancelled'
  && !(job.steps ?? []).some(stepRan)
  && annotationsOf(annotationsByJob, job).some((a) => String(a?.message ?? '').includes(NOT_ACQUIRED_MARKER))
)

/**
 * @returns {{ requeue: boolean, reason: string, jobs: string[] }}
 * 只有四条同时成立才重排：
 *  1. 有 job 被取消、没跑过任何 step、注解是「排不上托管机」；
 *  2. 汇总 job（名字等于 workflow 名 run.name，quality-gate.yml 里 `if: !cancelled()` 的那个）之外，
 *     其余每个非 success、非 skipped 的 job 都必须是上面那种「排不上」——有 failure / timed_out / 别的取消就不重排。
 *     汇总 job 自己的 failure 是下游：「Require every validation surface」见到被取消的 Design Lab 就跟着红，
 *     真实 run 49587931895 里 visual 被取消、汇总 job 同时 failure，所以它的红由第 2 条的「其余」来归因，不能一刀切算真红；
 *  3. run 的 head_sha 仍是当前头（旧提交的重跑会顶掉新提交的 run）；
 *  4. 离这轮第一次开跑不到 18 小时（REQUEUE_WINDOW_MS；取不到开跑时间也不重排）。
 */
export function decideRequeue({ run, jobs, annotationsByJob, currentHeadSha, now }) {
  const no = (reason) => ({ requeue: false, reason, jobs: [] })
  const summary = jobs.filter((j) => j.name === run.name)
  const rest = jobs.filter((j) => j.name !== run.name)
  const unexplained = rest.filter((j) => j.conclusion !== 'success' && j.conclusion !== 'skipped' && !isNotAcquired(j, annotationsByJob))
  if (unexplained.length) {
    return no(`有不是「排不上托管机」的非绿 job：${unexplained.map((j) => `${j.name}（${j.conclusion}）`).join('、')}，交给人看`)
  }
  const stuck = rest.filter((j) => isNotAcquired(j, annotationsByJob))
  if (!stuck.length) return no('没有「排不上托管机」的 job')
  const badSummary = summary.filter((j) => j.conclusion === 'timed_out')
  if (badSummary.length) return no(`汇总 job 超时（${badSummary.map((j) => j.name).join('、')}）`)
  if (!currentHeadSha || run.head_sha !== currentHeadSha) {
    return no(`run 的 head ${String(run.head_sha).slice(0, 8)} 已不是当前头 ${String(currentHeadSha ?? '未知').slice(0, 8)}，重跑会顶掉新提交的 run`)
  }
  if (!(now - Date.parse(run.created_at) <= REQUEUE_WINDOW_MS)) {
    return no(`这轮 ${run.created_at ?? '（没有开跑时间）'} 第一次开跑，已过 ${REQUEUE_WINDOW_MS / 3_600_000} 小时（现在第 ${run.run_attempt} 次），红着等人`)
  }
  return {
    requeue: true,
    reason: `排不上托管机（注解含「${NOT_ACQUIRED_MARKER}」），第 ${run.run_attempt} 次重排到第 ${run.run_attempt + 1} 次`,
    jobs: stuck.map((j) => j.name),
  }
}

const defaultGh = (args, method = 'GET') => JSON.parse(
  (method === 'GET' ? execGhReadSync(['api', ...args]) : execGhWriteSync(['api', '--method', method, ...args])) || 'null',
)

/**
 * 当前头：pull_request 看 PR 当前 head，push 只认 main 当前 head；其它事件（含 fork PR 拿不到 PR 号）不重排。
 * main 上手动起的那一轮（每天两遍全开）按提交各自成组，重跑顶不掉谁，头就是它自己。
 */
export function currentHeadOf({ run, repo }, gh) {
  if (run.event === 'pull_request') {
    const number = run.pull_requests?.[0]?.number
    return number ? gh([`repos/${repo}/pulls/${number}`])?.head?.sha ?? null : null
  }
  if (run.event === 'push' && run.head_branch === 'main') return gh([`repos/${repo}/branches/main`])?.commit?.sha ?? null
  if (run.event === 'workflow_dispatch' && run.head_branch === 'main') return run.head_sha
  return null
}

// 100 条完整 run 会超过 execFileSync 默认的 1 MiB，只取扫描用的字段。取证时翻到排队开始那一页为止。
function* listRuns(gh, url, since) {
  for (let page = 1; ; page++) {
    const runs = gh([`${url}&page=${page}`, '--jq', '[.workflow_runs[] | {id,path,event,head_branch,status,run_attempt,created_at,updated_at}]'])
    yield* runs
    if (runs.length < 100 || (since && Date.parse(runs.at(-1).created_at) <= since)) return
  }
}

const latestJobs = (gh, url) => gh([`${url}/jobs?filter=latest&per_page=100`]).jobs

function laterClaim(actions, gh, since) {
  for (const run of listRuns(gh, `${actions}/runs?per_page=100`, since)) {
    // 值守任务不能自己给自己作证。未领机、取消或跳过的 job 也可能带 started_at。
    if (run.path === '.github/workflows/capacity-requeue.yml') continue
    if (run.status === 'completed' && Date.parse(run.updated_at) <= since) continue
    if (!['in_progress', 'completed'].includes(run.status)) continue
    const claim = latestJobs(gh, `${actions}/runs/${run.id}`).find((job) =>
      ['in_progress', 'completed'].includes(job.status) && job.runner_id > 0
      && Date.parse(job.created_at) > since && Date.parse(job.started_at) > since)
    if (claim) return claim
  }
}

async function recoverQueuedRun(actions, run, gh, write, now) {
  if (run.head_branch !== 'main' || !['push', 'workflow_dispatch'].includes(run.event)) return
  if (!Number.isInteger(run.run_attempt) || run.run_attempt < 1 || run.run_attempt > MAX_FULL_RERUN_ATTEMPT) return
  const url = `${actions}/runs/${run.id}`
  const stuck = latestJobs(gh, url)
    .filter((job) => job.status === 'queued' && now - Date.parse(job.created_at) > 15 * 60_000)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0]
  if (!stuck) return
  const since = Date.parse(stuck.created_at)
  const claim = laterClaim(actions, gh, since)
  if (!claim) return
  const fresh = gh([`${actions}/jobs/${stuck.id}`])
  if (fresh.status !== 'queued' || fresh.run_attempt !== run.run_attempt) return

  const marker = `[stuck-queued] run ${run.id} attempt ${run.run_attempt}/${MAX_FULL_RERUN_ATTEMPT}`
  write(`${marker}：${stuck.name} (${stuck.id}) 已排队 ${Math.floor((now - since) / 60_000)} 分钟，后入队 job ${claim.id} 已领机，force-cancel。\n`)
  gh([`${url}/force-cancel`], 'POST')
  // force-cancel 只返回 202。等本轮确认取消，避免过早 rerun 或误重跑别人已经开启的新一轮。
  for (let poll = 0; poll < 40; poll++) {
    const current = gh([url])
    if (current.run_attempt !== run.run_attempt) break
    if (current.status === 'completed') {
      if (current.conclusion !== 'cancelled') break
      gh([`${url}/rerun`], 'POST')
      write(`${marker}：已自动重排（rerun）。\n`)
      return
    }
    await delay(3000)
  }
  write(`${marker}：未确认本轮取消，未重排，请人工检查。\n`)
}

async function scanMain(repo, gh, write, now) {
  const actions = `repos/${repo}/actions`
  try {
    for (const status of ['queued', 'in_progress']) {
      const runs = listRuns(gh, `${actions}/workflows/quality-gate.yml/runs?branch=main&status=${status}&per_page=100`)
      for (const run of runs) await recoverQueuedRun(actions, run, gh, write, now)
    }
  } catch (error) {
    write(`Capacity requeue: main 排队检查出错，请核对运行状态：${String(error?.message ?? error).split('\n')[0]}\n`)
  }
}

export function runCapacityRequeue({ env = process.env, gh = defaultGh, write = (s) => fs.appendFileSync(env.GITHUB_STEP_SUMMARY ?? '/dev/null', s), now = Date.now() } = {}) {
  const repo = env.GITHUB_REPOSITORY
  if (env.GITHUB_EVENT_NAME === 'schedule') return scanMain(repo, gh, write, now)
  const run = JSON.parse(env.NOMI_WORKFLOW_RUN)
  try {
    const jobs = (gh([`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`]))?.jobs ?? []
    const annotationsByJob = {}
    for (const job of jobs.filter((j) => j.conclusion === 'cancelled')) {
      annotationsByJob[job.id] = gh([`repos/${repo}/check-runs/${job.id}/annotations`]) ?? []
    }
    const currentHeadSha = currentHeadOf({ run, repo }, gh)
    const decision = decideRequeue({ run, jobs, annotationsByJob, currentHeadSha, now })
    if (!decision.requeue) {
      write(`Capacity requeue: 不重排。${decision.reason}\n`)
      return decision
    }
    gh([`repos/${repo}/actions/runs/${run.id}/rerun-failed-jobs`], 'POST')
    write(`Capacity requeue: 已自动重排。run ${run.id}，重排的 job：${decision.jobs.join('、')}；${decision.reason}\n`)
    return decision
  } catch (error) {
    // 这里出错不能连累别的检查：只记下来，退出码保持 0。
    write(`Capacity requeue: 取数或重排调用出错，未重排：${String(error?.message ?? error).split('\n')[0]}\n`)
    return { requeue: false, reason: 'api-error', jobs: [] }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await runCapacityRequeue()
