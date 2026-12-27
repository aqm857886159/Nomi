// Quality Gate 里没分到机器、被 GitHub 取消的检查，自动补排。
//
// 为什么只能事后重排、不能在源头消掉：根因是 GitHub 托管 macOS arm64 池在美国白天的容量，不在我们手里；
// 换池的路都量过否掉了（Intel 托管机慢 1.5–2 倍且官方 2027 年停；像素搬 Linux 字体栈不是 Mac 创作者看到的；
// 付费大机器 / 自托管个人公开仓库用不了）。所以这里只认「调度器没分到机器」这一种取消，不碰任何我们自己的判定：
// 步骤失败、像素差异、孤字、超时、被同 PR 新推送顶掉的取消，一律不重排。
//
// 每次触发都把全仓看一遍，不看是哪一轮触发的：工作流全仓同时最多一份在跑、一份在等，后来的会挤掉在等的那份，
// 只看触发它的那一轮，被挤掉的就没人补了。写着五分钟一次的定时，GitHub 实际几小时才跑一次（2026-12-25 到 27 日中位 227 分钟），靠不住。
// 还在排队的一律不动。以前另有一段：主干那轮有一台排了 15 分钟、后来的检查先领到机器，就强制取消、整轮重跑。
// 机器满的时候 GitHub 本来就不按先来后到分；12-20 到 27 日它动手 6 次，6 次都杀掉正在跑的主干轮次，白跑 879 台分，已删。

import fs from 'node:fs'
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
function currentHeadOf({ run, repo }, gh) {
  if (run.event === 'pull_request') {
    const number = run.pull_requests?.[0]?.number
    return number ? gh([`repos/${repo}/pulls/${number}`])?.head?.sha ?? null : null
  }
  if (run.event === 'push' && run.head_branch === 'main') return gh([`repos/${repo}/branches/main`])?.commit?.sha ?? null
  if (run.event === 'workflow_dispatch' && run.head_branch === 'main') return run.head_sha
  return null
}

// 100 条完整 run 会超过 execFileSync 默认的 1 MiB，只取用得到的字段。
function* listRuns(gh, url) {
  for (let page = 1; ; page++) {
    const runs = gh([`${url}&page=${page}`, '--jq', '[.workflow_runs[] | {id,name,event,head_branch,head_sha,status,conclusion,run_attempt,created_at,pull_requests:[.pull_requests[]|{number}]}]'])
    yield* runs
    if (runs.length < 100) return
  }
}

/** 同一处只看最新一轮：旧的那轮重跑会顶掉新的。合并请求按号分，主干的推送算一处，主干上手动起的各算各的；其余不管。 */
function placeOf(run) {
  if (run.event === 'pull_request') return run.pull_requests?.[0]?.number ?? null
  if (run.head_branch !== 'main') return null
  return { push: 'main', workflow_dispatch: `run ${run.id}` }[run.event] ?? null
}

function refillRun(repo, run, gh, write, now) {
  const url = `repos/${repo}/actions/runs/${run.id}`
  try {
    const { jobs } = gh([`${url}/jobs?filter=latest&per_page=100`])
    const annotationsByJob = {}
    // 问到一个「没分到机器」解释不了的就停：结论已经定了，不用再问别的注解和当前头。
    const onlyCapacity = jobs.filter((job) => job.name !== run.name && !['success', 'skipped'].includes(job.conclusion)).every((job) => {
      if (job.conclusion === 'cancelled') annotationsByJob[job.id] = gh([`repos/${repo}/check-runs/${job.id}/annotations`]) ?? []
      return isNotAcquired(job, annotationsByJob)
    })
    const decision = decideRequeue({ run, jobs, annotationsByJob, currentHeadSha: onlyCapacity ? currentHeadOf({ run, repo }, gh) : null, now })
    if (decision.requeue) gh([`${url}/rerun-failed-jobs`], 'POST')
    write(`Capacity requeue: run ${run.id} ${decision.requeue ? `已自动重排，重排的 job：${decision.jobs.join('、')}；` : '不重排。'}${decision.reason}\n`)
  } catch (error) {
    // 一轮出错不连累别的轮次。
    write(`Capacity requeue: run ${run.id} 取数或重排调用出错，未重排：${String(error?.message ?? error).split('\n')[0]}\n`)
  }
}

export function runCapacityRequeue({ env = process.env, gh = defaultGh, write = (s) => fs.appendFileSync(env.GITHUB_STEP_SUMMARY ?? '/dev/null', s), now = Date.now() } = {}) {
  const repo = env.GITHUB_REPOSITORY
  const since = new Date(now - REQUEUE_WINDOW_MS).toISOString().replace(/\.\d+Z$/, 'Z')
  const latest = new Map()
  try {
    // 列表从新到旧，每一处先见到的就是最新一轮。
    for (const run of listRuns(gh, `repos/${repo}/actions/workflows/quality-gate.yml/runs?created=%3E%3D${since}&per_page=100`)) {
      const place = placeOf(run)
      if (place && !latest.has(place)) latest.set(place, run)
    }
  } catch (error) {
    // 出错不能连累别的检查：只记下来，退出码保持 0。
    write(`Capacity requeue: 取不到最近的轮次，这次没补：${String(error?.message ?? error).split('\n')[0]}\n`)
    return
  }
  for (const run of latest.values()) {
    if (run.status === 'completed' && ['cancelled', 'failure'].includes(run.conclusion)) refillRun(repo, run, gh, write, now)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) runCapacityRequeue()
