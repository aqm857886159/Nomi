// 界面图变了，写的人看过没有（2026-12-27，docs/engineering/direction-checks/2026-12-27-ci-second-cut.md）。
//
// 只防一件事：图变了而写的人不知道。画面对照（design-lab-pair.yml）给出变了几格和这批图的编号；
// 写的人打开那些图看完，在 PR 正文写一句「图看过 <图号>」。没变、或写了这一批的图号，就过；其余都拦。
// 图号只由变了的那些图算出（tests/ux/design-lab/relativeReview.mjs），别处再推几次、重跑几次，图没变就不用再写。
//
// 判在 Quality Gate 的汇总作业里：它本来就等所有作业，不多占机器，也不多一个必过项。
// 正文后来才补上时，由 PR Body 工作流带 --recheck 只重跑那个汇总作业，别的作业一个不动。
// 汇总作业没有检出仓库，只有 scope 传下来的几份文件，所以这里只引用 node 内置和重试边界。
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

const SEEN = '图看过'
const SUMMARY_WORKFLOW = 'quality-gate.yml'
const visibleText = (body) => String(body ?? '').replace(/<!--[\s\S]*?(?:-->|$)/gu, '')
const seenMarks = (body) => [...visibleText(body).matchAll(/图看过[\s:：`]*([0-9a-f]{12})(?![0-9a-f])/gu)].map((match) => match[1])

/** 读不到结果不等于没变：一律拦。 */
export function labChangesVerdict({ changed, mark, body }) {
  if (!/^\d+$/u.test(String(changed ?? ''))) return { ok: false, reason: '没读到画面对照的结果，不能当成没变。重跑「Design Lab changes」。' }
  if (Number(changed) === 0) return { ok: true, reason: '原来就有的格子，画面都没变。' }
  if (!/^[0-9a-f]{12}$/u.test(String(mark ?? ''))) return { ok: false, reason: `有 ${changed} 格画面变了，但没读到图号。重跑「Design Lab changes」。` }
  if (seenMarks(body).includes(mark)) return { ok: true, reason: `有 ${changed} 格画面变了，正文写了「${SEEN} ${mark}」。` }
  return { ok: false, reason: `有 ${changed} 格画面变了，还没人说看过。打开本轮产物 lab-review 里的 index.html，逐格看「变化」，确认都是你要的，再在 PR 正文写一句「${SEEN} ${mark}」。写完会自动重判，不用重推。` }
}

/** 只有「别的都过了，就差汇总这一个红着」才值得重跑它。 */
export function recheckDecision(jobs, summaryName) {
  const summary = jobs.find((job) => job.name === summaryName)
  const rest = jobs.filter((job) => job !== summary)
  if (!summary || rest.some((job) => job.status !== 'completed')) return { action: 'stop', reason: '这一轮还没跑完，汇总到时会读最新的正文。' }
  if (rest.some((job) => !['success', 'skipped'].includes(job.conclusion))) return { action: 'stop', reason: '还有别的检查没过，先处理它们。' }
  if (summary.status !== 'completed') return { action: 'wait', reason: '汇总正在跑，读到的可能是旧正文。' }
  if (summary.conclusion !== 'failure') return { action: 'stop', reason: '汇总已经过了。' }
  return { action: 'rerun', jobId: summary.id, reason: '别的检查都过了，重跑汇总。' }
}

/** 读走带重试的口子；写只发一次，重试可能把它做两次。 */
const defaultGh = (route, method = 'GET') => {
  if (method !== 'GET') return void execGhWriteSync(['api', '--method', method, route], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 })
  return JSON.parse(execGhReadSync(['api', route], { timeout: 30_000, maxBuffer: 32 * 1024 * 1024 }))
}

export async function recheck({ env, gh = defaultGh, sleep = delay, polls = 12 }) {
  const repo = `repos/${env.GITHUB_REPOSITORY}`
  const pull = gh(`${repo}/pulls/${env.NOMI_PR_NUMBER}`)
  if (!seenMarks(pull.body).length) return '正文里没有图号，不用重判。'
  const { workflow_runs: [run] } = gh(`${repo}/actions/workflows/${SUMMARY_WORKFLOW}/runs?event=pull_request&head_sha=${pull.head.sha}&per_page=1`)
  if (!run) return '这一头还没有 Quality Gate，等它跑到汇总会读最新的正文。'
  for (let poll = 0; poll < polls; poll += 1) {
    const { jobs } = gh(`${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`)
    const decision = recheckDecision(jobs, run.name)
    if (decision.action === 'stop') return decision.reason
    if (decision.action === 'rerun') {
      gh(`${repo}/actions/jobs/${decision.jobId}/rerun`, 'POST')
      return decision.reason
    }
    await sleep(10_000)
  }
  return '汇总一直没结束。它要是红了，请点一次「Re-run failed jobs」。'
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { env } = process
  const say = (text) => {
    console.log(text)
    if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`)
  }
  if (process.argv.includes('--recheck')) {
    // 重跑不成不改变正文判据的结论：汇总还红着，合不进去。
    say(await recheck({ env }).catch((error) => `没能重跑汇总，请在这一轮 Quality Gate 上点一次「Re-run failed jobs」：${String(error?.message ?? error).split('\n')[0]}`))
  } else {
    const { changed, mark } = { changed: env.NOMI_LAB_CHANGED, mark: env.NOMI_LAB_MARK }
    const body = Number(changed) > 0 ? defaultGh(`repos/${env.GITHUB_REPOSITORY}/pulls/${env.NOMI_PR_NUMBER}`).body : ''
    const verdict = labChangesVerdict({ changed, mark, body })
    say(`${verdict.ok ? '✅' : '❌'} ${verdict.reason}`)
    if (!verdict.ok) process.exitCode = 1
  }
}
