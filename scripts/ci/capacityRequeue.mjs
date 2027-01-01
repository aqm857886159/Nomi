// Quality Gate 里有 job 没分到托管机、被调度器取消时，只重跑没分到的那几项，最多自动补一次。
//
// 为什么只能事后重排、不能在源头消掉：根因是 GitHub 托管 macOS arm64 池在美国白天的容量，不在我们手里；
// 换池的路都量过否掉了（Intel 托管机慢 1.5–2 倍且官方 2027 年停；像素搬 Linux 字体栈不是 Mac 创作者看到的；
// 付费大机器 / 自托管个人公开仓库用不了）。所以这里只认「调度器没分到机器」这一种取消，不碰任何我们自己的判定：
// 步骤失败、像素差异、孤字、超时、被同 PR 新推送顶掉的取消，一律不重排。
// 只看已经结束的一轮（GitHub 不让重跑没结束的），不扫正在跑的，也不取消任何一轮。

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

export const NOT_ACQUIRED_MARKER = 'not acquired by Runner of type hosted'
/** 只在第 1 次跑之后补；补过仍没分到就红着等人，不守着反复占机器。 */
export const LAST_REQUEUED_ATTEMPT = 1

const stepRan = (step) => step.status === 'in_progress' || (step.conclusion != null && step.conclusion !== 'skipped')
const annotationsOf = (annotationsByJob, job) => annotationsByJob?.[job.id] ?? []
const isNotAcquired = (job, annotationsByJob) => (
  job.conclusion === 'cancelled'
  && !(job.steps ?? []).some(stepRan)
  && annotationsOf(annotationsByJob, job).some((a) => String(a?.message ?? '').includes(NOT_ACQUIRED_MARKER))
)

/**
 * 不问注解就能定的「不重排」。注解要一个取消的 job 问一次接口（整仓每小时 1000 次，被顶掉的一轮有十来个），
 * 所以这几条先判。返回原因；还说不准返回 null。
 */
export function refusedWithoutAnnotations({ run, jobs, currentHeadSha }) {
  if (!(run.run_attempt <= LAST_REQUEUED_ATTEMPT)) {
    return `现在是第 ${run.run_attempt ?? '（没有次数）'} 次，已经补过一次，红着等人`
  }
  if (!currentHeadSha || run.head_sha !== currentHeadSha) {
    return `run 的 head ${String(run.head_sha).slice(0, 8)} 已不是当前头 ${String(currentHeadSha ?? '未知').slice(0, 8)}，重跑会顶掉新提交的 run`
  }
  const real = jobs.filter((j) => j.name !== run.name && j.conclusion !== 'success' && j.conclusion !== 'skipped'
    && !(j.conclusion === 'cancelled' && !(j.steps ?? []).some(stepRan)))
  if (real.length) return `有不是「排不上托管机」的非绿 job：${real.map((j) => `${j.name}（${j.conclusion}）`).join('、')}，交给人看`
  return null
}

/**
 * @returns {{ requeue: boolean, reason: string, jobs: string[] }}
 * 只有四条同时成立才重排：
 *  1. 有 job 被取消、没跑过任何 step、注解是「排不上托管机」；
 *  2. 汇总 job（名字等于 workflow 名 run.name，quality-gate.yml 里 `if: !cancelled()` 的那个）之外，
 *     其余每个非 success、非 skipped 的 job 都必须是上面那种「排不上」——有 failure / timed_out / 别的取消就不重排。
 *     汇总 job 自己的 failure 是下游：「Require every validation surface」见到被取消的 Design Lab 就跟着红，
 *     真实 run 49587931895 里 visual 被取消、汇总 job 同时 failure，所以它的红由第 2 条的「其余」来归因，不能一刀切算真红；
 *  3. run 的 head_sha 仍是当前头（旧提交的重跑会顶掉新提交的 run）；
 *  4. 这是第 1 次跑（LAST_REQUEUED_ATTEMPT；取不到次数也不重排）。
 */
export function decideRequeue({ run, jobs, annotationsByJob, currentHeadSha }) {
  const no = (reason) => ({ requeue: false, reason, jobs: [] })
  const early = refusedWithoutAnnotations({ run, jobs, currentHeadSha })
  if (early) return no(early)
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
  return {
    requeue: true,
    reason: `排不上托管机（注解含「${NOT_ACQUIRED_MARKER}」），补这一次`,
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

export function runCapacityRequeue({ env = process.env, gh = defaultGh, write = (s) => fs.appendFileSync(env.GITHUB_STEP_SUMMARY ?? '/dev/null', s) } = {}) {
  const repo = env.GITHUB_REPOSITORY
  const run = JSON.parse(env.NOMI_WORKFLOW_RUN)
  try {
    const jobs = (gh([`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`]))?.jobs ?? []
    const annotationsByJob = {}
    const currentHeadSha = currentHeadOf({ run, repo }, gh)
    if (!refusedWithoutAnnotations({ run, jobs, currentHeadSha })) {
      for (const job of jobs.filter((j) => j.conclusion === 'cancelled' && j.name !== run.name)) {
        annotationsByJob[job.id] = gh([`repos/${repo}/check-runs/${job.id}/annotations`]) ?? []
      }
    }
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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) runCapacityRequeue()
