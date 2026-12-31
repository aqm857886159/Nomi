// 样张每天比一次：现在该不该起、从哪一版比起（--start，main-full-round.yml 调）；比完把结果写到那条固定的 Issue（--publish，lab-daily.yml 调）；
// 没比成当天让主干红出来（--check，quality-gate.yml 仅主干调）。怎么拍、怎么比、怎么列，都在 tests/ux/design-lab；这里不碰。
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

const HOUR = 3_600_000
const WORKFLOW = 'lab-daily.yml'
const beijing = (ms) => new Date(ms + 8 * HOUR).toISOString()

/**
 * 每天北京 5 点以后起一次，9 点前看得到。runs 是这个工作流在主干上的运行，新的在前。
 * 没绿：同一版最多起两次；主干往前走了（多半是有人修了）就再起，一天到 6 次为止。
 * 比成了、每一格都画得出来，才算绿；下一次从最近那次绿的提交比起，所以红一天不会漏掉那一天的改动。
 * @returns {{ wait: string } | { base: string }}
 */
export function nextRound({ now, runs, head }) {
  const today = beijing(now).slice(0, 10)
  if (now < Date.parse(`${today}T05:00:00+08:00`)) return { wait: '还没到清早 5 点' }
  const rounds = runs.filter((run) => Date.parse(run.created_at) >= Date.parse(`${today}T05:00:00+08:00`))
  if (rounds.some((run) => run.status !== 'completed')) return { wait: '正在比' }
  if (rounds.some((run) => run.conclusion === 'success')) return { wait: '今天这一页出过了' }
  if (rounds.length >= 6) return { wait: '今天起过 6 次都没绿，原因在那条 Issue 上' }
  if (rounds.filter((run) => run.head_sha === head).length >= 2) return { wait: '这一版起过两次都没绿，等主干往前走；原因在那条 Issue 上' }
  const last = runs.find((run) => run.conclusion === 'success')
  if (!last) return { wait: `还没有一次绿的，第一次手动起：gh workflow run ${WORKFLOW} -f base=<主干上的提交>` }
  return { base: last.head_sha }
}

/**
 * 今天样张有没有比成（--check，quality-gate.yml 仅在主干上调）。
 * 没到清早 5 点、今天还没起、正在比、或今天已经绿过 → ok: true；
 * 今天跑过且全未绿（失败 / 超时 / 取消 / 有格画不出来）→ ok: false，让主干那条当天红出来，不许只留在 Issue 里。
 */
export function dailyHealth({ now, runs }) {
  const today = beijing(now).slice(0, 10)
  const cutoff = Date.parse(`${today}T05:00:00+08:00`)
  if (now < cutoff) return { ok: true, note: '还没到今天清早 5 点' }
  const rounds = runs.filter((run) => Date.parse(run.created_at) >= cutoff)
  if (!rounds.length) return { ok: true, note: '今天还没起' }
  if (rounds.some((run) => run.conclusion === 'success')) return { ok: true, note: '今天已比成' }
  if (rounds.some((run) => run.status !== 'completed')) return { ok: true, note: '今天正在比' }
  const latest = rounds[0]
  const lastGreen = runs.find((run) => run.conclusion === 'success')
  const rerun = lastGreen ? `gh workflow run ${WORKFLOW} -f base=${lastGreen.head_sha}` : `gh workflow run ${WORKFLOW} -f base=<主干提交>`
  return {
    ok: false,
    reason: `今天样张没比成（${rounds.length} 次均未绿，最近一次 ${latest.conclusion}：${latest.html_url ?? latest.id}）。修好后重跑：${rerun}`,
    url: latest.html_url,
  }
}

/** 那条 Issue 的标题和正文。review 是对照的产物（没比成就没有），problems 是这次运行里红掉的那几步。 */
export function dailyPage({ now, repo, run, review, problems }) {
  const [day, time] = beijing(now).split('T')
  const link = `https://github.com/${repo}/actions/runs/${run}`
  const { failed, changed } = review?.count ?? {}
  const verdict = !review ? '没比成' : `${failed ? `画不出来 ${failed} 格，` : ''}变了 ${changed} 格`
  const dir = `lab-${day.slice(5)}`
  return {
    title: `样张每天比一次 · ${day.slice(5)} ${verdict}`,
    body: [
      `${day} ${time.slice(0, 5)}（北京）· [这一次的运行](${link})`,
      '',
      ...(review
        ? [`看图：下载后打开 \`${dir}/index.html\`，改前、改后、差异三张并排；留 7 天。`, '```sh', `gh run download ${run} -R ${repo} -n lab-review -D ${dir}`, '```', '', review.summary]
        : ['**今天没比成，不等于没变。** 下一次还从上回比成的那一版比起，不会漏。', '', ...problems.map((line) => `- ${line}`)]),
    ].join('\n'),
  }
}

function start() {
  const repo = process.env.GITHUB_REPOSITORY
  const { workflow_runs: runs } = JSON.parse(execGhReadSync(['api', `repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=main&per_page=100`]))
  const { wait, base } = nextRound({ now: Date.now(), runs, head: process.env.GITHUB_SHA })
  if (base) execGhWriteSync(['workflow', 'run', WORKFLOW, '--ref', 'main', '--repo', repo, '-f', `base=${base}`])
  console.log(base ? `已起，从 ${base} 比起` : `不起：${wait}`)
}

// 红掉的作业、停在哪一步、脚本自己打的那句原因（::error::）。
function problemsOf(repo, run) {
  const { jobs } = JSON.parse(execGhReadSync(['api', `repos/${repo}/actions/runs/${run}/jobs?per_page=100`]))
  return jobs.filter((job) => job.conclusion && !['success', 'skipped'].includes(job.conclusion)).map((job) => {
    const step = job.steps.find((item) => item.conclusion === 'failure')?.name ?? job.conclusion
    const notes = JSON.parse(execGhReadSync(['api', `repos/${repo}/check-runs/${job.id}/annotations`]))
      .filter((note) => note.annotation_level === 'failure' && !note.message.startsWith('Process completed')).map((note) => note.message)
    return [`${job.name} · ${step}`, ...notes].join('：').replace(/\s+/g, ' ').slice(0, 800)
  })
}

function publish() {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, NOMI_LAB_ISSUE: issue } = process.env
  const dir = 'outputs/lab-review'
  const review = fs.existsSync(`${dir}/changes.json`)
    ? { ...JSON.parse(fs.readFileSync(`${dir}/changes.json`, 'utf8')), summary: fs.readFileSync(`${dir}/summary.md`, 'utf8') } : null
  const { title, body } = dailyPage({ now: Date.now(), repo, run, review, problems: review ? [] : problemsOf(repo, run) })
  fs.writeFileSync('lab-daily.md', body)
  execGhWriteSync(['issue', 'edit', issue, '--repo', repo, '--title', title, '--body-file', 'lab-daily.md'])
  console.log(title)
}

function check() {
  const repo = process.env.GITHUB_REPOSITORY
  const { workflow_runs: runs } = JSON.parse(execGhReadSync(['api', `repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=main&per_page=30`]))
  const verdict = dailyHealth({ now: Date.now(), runs })
  if (!verdict.ok) {
    console.error(`✖ ${verdict.reason}`)
    process.exitCode = 1
    return
  }
  console.log(`✅ 样张每天比一次：${verdict.note}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--start') start()
  else if (process.argv[2] === '--publish') publish()
  else if (process.argv[2] === '--check') check()
  else throw new Error('--start、--publish 或 --check')
}
