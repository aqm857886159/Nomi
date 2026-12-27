// 主干每天全开两遍（北京清早 3–9 点、傍晚 15–21 点各一遍）：现在该不该起。由 .github/workflows/main-full-round.yml 在主干那一遍跑完时调。
import { fileURLToPath } from 'node:url'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

const HOUR = 3_600_000
const WINDOWS = [[3, 9], [15, 21]]

/** @returns {string | null} 不起的原因；null = 现在起。round 是最近一遍全开，night 是最近一次夜跑。 */
export function whyNotNow({ now, head, round, night }) {
  const hour = Math.floor((now / HOUR + 8) % 24)
  if (!WINDOWS.some(([from, to]) => hour >= from && hour < to)) return `北京 ${hour} 点，不在清早、傍晚两段里`
  if (round?.head_sha === head) return '主干没动过，上一遍全开跑的就是它'
  // 一段最长 6 小时：7 小时内起过，就是这一段已经跑过了。
  if (round && now - Date.parse(round.created_at) < 7 * HOUR) return `这一段已经跑过（${round.created_at}）`
  if (night && night.status !== 'completed') return '夜跑还没完，让它先走；下一次主干跑完再看'
  return null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY
  const latest = (file, query) => JSON.parse(execGhReadSync(['api', `repos/${repo}/actions/workflows/${file}/runs?${query}per_page=1`])).workflow_runs[0]
  const reason = whyNotNow({
    now: Date.now(),
    head: JSON.parse(execGhReadSync(['api', `repos/${repo}/branches/main`])).commit.sha,
    round: latest('quality-gate.yml', 'branch=main&event=workflow_dispatch&'),
    night: latest('nightly-walkthroughs.yml', ''),
  })
  if (!reason) execGhWriteSync(['workflow', 'run', 'quality-gate.yml', '--ref', 'main', '--repo', repo])
  console.log(reason ? `不起：${reason}` : '已起一遍主干全开')
}
