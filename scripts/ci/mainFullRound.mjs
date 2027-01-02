// 按点起的两样：主干全开每天两遍（北京清早 3–9 点、傍晚 15–21 点各一遍），夜跑每晚一次（北京 3–7 点）。现在该不该起。
// 由 .github/workflows/main-full-round.yml 调。
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

const HOUR = 3_600_000
const WINDOWS = [[3, 9], [15, 21]]
const NIGHT = [3, 7]
/** 夜跑工作流给按夜跑算的那次起的名字（nightly-walkthroughs.yml 的 run-name）；点名跑、性能对比叫别的。 */
export const NIGHTLY_RUN_NAME = 'Nightly Walkthroughs'
const beijingHour = (now) => Math.floor((now / HOUR + 8) % 24)

/** @returns {string | null} 不起的原因；null = 现在起。round 是最近一遍全开，night 是最近一次夜跑。 */
export function whyNotNow({ now, head, round, night }) {
  const hour = beijingHour(now)
  if (!WINDOWS.some(([from, to]) => hour >= from && hour < to)) return `北京 ${hour} 点，不在清早、傍晚两段里`
  if (round?.head_sha === head) return '主干没动过，上一遍全开跑的就是它'
  // 一段最长 6 小时：7 小时内起过，就是这一段已经跑过了。
  if (round && now - Date.parse(round.created_at) < 7 * HOUR) return `这一段已经跑过（${round.created_at}）`
  if (night && night.status !== 'completed') return '夜跑还没完，让它先走；下一次主干跑完再看'
  return null
}

/** @returns {string | null} 夜跑不起的原因；null = 现在起。runs 是夜跑工作流最近的运行。 */
export function whyNoNightly({ now, runs }) {
  const hour = beijingHour(now)
  if (hour < NIGHT[0] || hour >= NIGHT[1]) return `北京 ${hour} 点，不在夜里 ${NIGHT[0]}–${NIGHT[1]} 点`
  // 现在在夜里这一段，往回不到 4 小时的那次就是今晚的。
  const tonight = runs.find((run) => run.display_title === NIGHTLY_RUN_NAME && now - Date.parse(run.created_at) < (NIGHT[1] - NIGHT[0]) * HOUR)
  return tonight ? `今晚已经起过（${tonight.created_at}）` : null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY
  const latest = (file, query) => JSON.parse(execGhReadSync(['api', `repos/${repo}/actions/workflows/${file}/runs?${query}per_page=1`])).workflow_runs[0]
  // 夜跑先问：起了它，全开那一遍就照「夜跑还没完」让它先走。
  const nights = JSON.parse(execGhReadSync(['api', `repos/${repo}/actions/workflows/nightly-walkthroughs.yml/runs?branch=main&per_page=100`])).workflow_runs
  const noNight = whyNoNightly({ now: Date.now(), runs: nights })
  if (!noNight) execGhWriteSync(['workflow', 'run', 'nightly-walkthroughs.yml', '--ref', 'main', '--repo', repo, '-f', 'nightly=true'])
  console.log(noNight ? `夜跑不起：${noNight}` : '已起夜跑')
  const reason = whyNotNow({
    now: Date.now(),
    head: JSON.parse(execGhReadSync(['api', `repos/${repo}/branches/main`])).commit.sha,
    round: latest('quality-gate.yml', 'branch=main&event=workflow_dispatch&'),
    night: noNight ? nights[0] : { status: 'queued' },
  })
  if (!reason) execGhWriteSync(['workflow', 'run', 'quality-gate.yml', '--ref', 'main', '--repo', repo])
  console.log(reason ? `不起：${reason}` : '已起一遍主干全开')
}
