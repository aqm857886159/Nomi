// Quality Gate 里有 job 被 GitHub 调度器以「排不上托管机」取消时，由仓库自己重新排队。
//
// 为什么只能事后重排、不能在源头消掉：根因是 GitHub 托管 macOS arm64 池在美国白天的容量，不在我们手里；
// 换池的路都量过否掉了（Intel 托管机慢 1.5–2 倍且官方 2027 年停；像素搬 Linux 字体栈不是 Mac 创作者看到的；
// 付费大机器 / 自托管个人公开仓库用不了）。所以这里只认「调度器没分到机器」这一种取消，不碰任何我们自己的判定：
// 步骤失败、像素差异、孤字、超时、被同 PR 新推送顶掉的取消，一律不重排。
//
// 判定是纯函数 decideRequeue；main 只负责取数据、调 rerun-failed-jobs、写 step summary。

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

export const NOT_ACQUIRED_MARKER = 'not acquired by Runner of type hosted'
/** 第 1 次、第 2 次可以重排（得到第 2、第 3 次），第 3 次还排不上就红着等人。 */
export const MAX_REQUEUE_ATTEMPT = 2
const REAL_RED = new Set(['failure', 'timed_out'])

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
 *  1. 有 job 被取消、没跑过任何 step、注解是「排不上托管机」，且本 run 里每个被取消的 job 都是这种；
 *  2. 没有任何 job 是 failure / timed_out；
 *  3. run 的 head_sha 还是当前头（旧提交的重跑会顶掉新提交的 run）；
 *  4. run_attempt ≤ 2。
 */
export function decideRequeue({ run, jobs, annotationsByJob, currentHeadSha }) {
  const no = (reason) => ({ requeue: false, reason, jobs: [] })
  const red = jobs.filter((j) => REAL_RED.has(j.conclusion))
  if (red.length) return no(`有真红：${red.map((j) => `${j.name}（${j.conclusion}）`).join('、')}，交给人看`)
  const cancelled = jobs.filter((j) => j.conclusion === 'cancelled')
  if (!cancelled.length) return no('没有被取消的 job')
  const other = cancelled.filter((j) => !isNotAcquired(j, annotationsByJob))
  if (other.length) {
    return no(`被取消的 job 不是「排不上托管机」：${other.map((j) => j.name).join('、')}（跑过 step、被新推送顶掉或别的原因）`)
  }
  if (!currentHeadSha || run.head_sha !== currentHeadSha) {
    return no(`run 的 head ${String(run.head_sha).slice(0, 8)} 已不是当前头 ${String(currentHeadSha ?? '未知').slice(0, 8)}，重跑会顶掉新提交的 run`)
  }
  if (!(run.run_attempt <= MAX_REQUEUE_ATTEMPT)) {
    return no(`已是第 ${run.run_attempt} 次，自动重排上限 ${MAX_REQUEUE_ATTEMPT} 次，红着等人`)
  }
  return {
    requeue: true,
    reason: `排不上托管机（注解含「${NOT_ACQUIRED_MARKER}」），第 ${run.run_attempt} 次重排到第 ${run.run_attempt + 1} 次`,
    jobs: cancelled.map((j) => j.name),
  }
}

const defaultGh = (args, method = 'GET') => JSON.parse(
  (method === 'GET' ? execGhReadSync(['api', ...args]) : execGhWriteSync(['api', '--method', method, ...args])) || 'null',
)

/** 当前头：pull_request 看 PR 当前 head，push 只认 main 当前 head；其它事件（含 fork PR 拿不到 PR 号）不重排。 */
export function currentHeadOf({ run, repo }, gh) {
  if (run.event === 'pull_request') {
    const number = run.pull_requests?.[0]?.number
    return number ? gh([`repos/${repo}/pulls/${number}`])?.head?.sha ?? null : null
  }
  if (run.event === 'push' && run.head_branch === 'main') return gh([`repos/${repo}/branches/main`])?.commit?.sha ?? null
  return null
}

export function main({ env = process.env, gh = defaultGh, write = (s) => fs.appendFileSync(env.GITHUB_STEP_SUMMARY ?? '/dev/null', s) } = {}) {
  const repo = env.GITHUB_REPOSITORY
  const run = JSON.parse(env.NOMI_WORKFLOW_RUN)
  try {
    const jobs = (gh([`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`]))?.jobs ?? []
    const annotationsByJob = {}
    for (const job of jobs.filter((j) => j.conclusion === 'cancelled')) {
      annotationsByJob[job.id] = gh([`repos/${repo}/check-runs/${job.id}/annotations`]) ?? []
    }
    const currentHeadSha = currentHeadOf({ run, repo }, gh)
    const decision = decideRequeue({ run, jobs, annotationsByJob, currentHeadSha })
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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
