// 「PR Body」检查（.github/workflows/pr-body.yml）的名字、CheckRun 上报与结论读法——工作流、合并入口与测试共用，只此一份。
//
// 为什么由 PR Body (runner) 调 Checks API 写同名 CheckRun「PR Body」：
//   分支保护要求 app_id=15368（GitHub Actions）上报的「PR Body」为绿（不改仓库设置）。
//   Actions 作业自己退出时只能成功或失败，没法把「在等非作者签字」留成黄灯；
//   改由 runner 作业用 GITHUB_TOKEN 维护 exact head_sha 上的 CheckRun「PR Body」：
//     · 草稿 / 等签 / 底线改动后待重签 → status: queued（黄灯，挡合并，runner 退出 0 不报红）；
//     · 签字通过或未碰底线 → status: completed, conclusion: success（绿灯）；
//     · 不通过 / 签错提交 / 作者自签 / 判据报错 → status: completed, conclusion: failure（红灯，runner 退出 1）。
import { execGhReadSync, execGhWriteSync } from './transientRetry.mjs'

export const PR_BODY_WORKFLOW_FILE = '.github/workflows/pr-body.yml'
export const PR_BODY_WORKFLOW_NAME = 'PR Body'
export const PR_BODY_CHECK_NAME = 'PR Body'
export const PR_BODY_RUNNER_JOB_NAME = 'PR Body (runner)'

const SHA40_RE = /^[0-9a-f]{40}$/i
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const GH_TIMEOUT_MS = 20_000

const time = (value) => {
  const ms = Date.parse(value ?? '')
  return Number.isFinite(ms) && ms > 0 ? ms : 0
}

const appSlugOf = (entry) => entry?.app?.slug ?? entry?.appSlug ?? null

/**
 * 与 `prBodyCheckVerdict` 共用同一份过滤条件：只认检查名（加能拿到 app 时认 `github-actions`）。
 * 不看 `workflowName`：GitHub 会把 `GITHUB_TOKEN` 经 Checks API 写的 CheckRun 挂到同一提交上任意工作流名下
 * （真数据里同为程序写的「Bottom Line Route」分别挂在 Quality Gate / PR Body / Desktop Preview 下）。
 */
export const isPrBodyCheckEntry = (entry) => Boolean(entry)
  && entry.__typename !== 'StatusContext'
  && entry.name === PR_BODY_CHECK_NAME
  && (appSlugOf(entry) === null || appSlugOf(entry) === 'github-actions')

/**
 * @param {unknown[]} rollup `gh pr view --json statusCheckRollup` 的 statusCheckRollup（PR 当前 head 上的全部检查）
 * @returns {{ ok: boolean, state: 'success' | 'pending' | 'failure' | 'missing', conclusion?: string, line: string }}
 */
export function prBodyCheckVerdict(rollup) {
  const runs = (Array.isArray(rollup) ? rollup : []).filter(isPrBodyCheckEntry)
  if (runs.length === 0) {
    return {
      ok: false,
      state: 'missing',
      line: `✖ PR 当前 head 上没有「${PR_BODY_CHECK_NAME}」检查（本 PR 开得比这条检查早，或工作流没触发）：在 GitHub 上改一下正文（gh pr edit）或推一次，它就会跑，约 1 分钟`,
    }
  }
  if (runs.some((run) => String(run.status ?? '').toUpperCase() !== 'COMPLETED')) {
    return { ok: false, state: 'pending', line: `⏳ 「${PR_BODY_CHECK_NAME}」还在等非作者核对（或在跑）：核对通过变绿后再合` }
  }
  const latest = runs.reduce((a, b) => ((time(b.completedAt) || time(b.startedAt)) >= (time(a.completedAt) || time(a.startedAt)) ? b : a))
  const conclusion = String(latest.conclusion ?? '').toUpperCase()
  if (conclusion === 'SUCCESS') return { ok: true, state: 'success', conclusion, line: `✅ 「${PR_BODY_CHECK_NAME}」检查在 PR 当前 head 上是绿的（GitHub 上的合并档正文判据）` }
  return {
    ok: false,
    state: 'failure',
    conclusion: conclusion || 'UNKNOWN',
    line: `✖ 「${PR_BODY_CHECK_NAME}」检查最新一次是 ${conclusion || '未知结论'}${latest.detailsUrl ? `（${latest.detailsUrl}）` : ''}：照那一页写的原因处理后它会自动重判`,
  }
}

function listOpenPrBodyCheckRuns({ repo, headSha, execRead }) {
  const raw = JSON.parse(execRead([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/commits/${headSha}/check-runs?check_name=${encodeURIComponent(PR_BODY_CHECK_NAME)}&per_page=100`,
  ]))
  const pages = Array.isArray(raw) ? raw : [raw]
  const runs = []
  for (const page of pages) {
    if (Array.isArray(page?.check_runs)) runs.push(...page.check_runs)
  }
  return runs
    .filter((run) => run && run.app?.slug === 'github-actions' && run.name === PR_BODY_CHECK_NAME && run.head_sha === headSha && run.status !== 'completed')
    .sort((a, b) => Number(a.id) - Number(b.id))
}

/**
 * 向 GitHub Checks API 写入或更新 exact head_sha 上的「PR Body」CheckRun。
 *   · outcome: 'pass' | 'waiting' | 'draft' | 'failure'
 *   · waiting / draft → status: 'queued'（黄灯，挡合并）
 *   · pass / failure → status: 'completed', conclusion: 'success' | 'failure'（并收掉所有未完旧 CheckRun）
 */
export function reportPrBodyCheckRun({
  repo,
  headSha,
  outcome,
  title,
  summary,
  cwd = process.cwd(),
  now = () => new Date().toISOString(),
  execRead = (args) => execGhReadSync(args, { cwd, timeout: GH_TIMEOUT_MS, killSignal: 'SIGKILL' }),
  execWrite = (args, input) => execGhWriteSync(args, { cwd, input, timeout: GH_TIMEOUT_MS, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'pipe'] }),
}) {
  const repoSlug = String(repo ?? '').trim()
  const sha = String(headSha ?? '').trim()
  if (!REPO_SLUG_RE.test(repoSlug) || !SHA40_RE.test(sha)) {
    throw new Error(`上报 CheckRun 参数非法（repo=${repoSlug || '空'} head_sha=${sha || '空'}）`)
  }
  const output = { title: String(title ?? '').slice(0, 250), summary: String(summary ?? '').slice(0, 60000) }
  const openRuns = listOpenPrBodyCheckRuns({ repo: repoSlug, headSha: sha, execRead })
  const post = (payload) => execWrite(['api', '-X', 'POST', `repos/${repoSlug}/check-runs`, '--input', '-'], JSON.stringify(payload))
  const patch = (id, payload) => execWrite(['api', '-X', 'PATCH', `repos/${repoSlug}/check-runs/${id}`, '--input', '-'], JSON.stringify(payload))

  const startedAt = now()
  if (outcome === 'waiting' || outcome === 'draft') {
    if (openRuns.length > 0) {
      const latest = openRuns.at(-1)
      patch(latest.id, { status: 'queued', output })
      return { action: 'patched', id: latest.id, status: 'queued', conclusion: null }
    }
    post({ name: PR_BODY_CHECK_NAME, head_sha: sha, status: 'queued', started_at: startedAt, output })
    return { action: 'created', status: 'queued', conclusion: null }
  }

  const conclusion = outcome === 'pass' ? 'success' : 'failure'
  const completedAt = now()
  if (openRuns.length > 0) {
    for (const run of openRuns) {
      patch(run.id, { status: 'completed', conclusion, completed_at: completedAt, output })
    }
    return { action: 'patched', ids: openRuns.map((r) => r.id), status: 'completed', conclusion }
  }
  post({ name: PR_BODY_CHECK_NAME, head_sha: sha, status: 'completed', conclusion, started_at: startedAt, completed_at: completedAt, output })
  return { action: 'created', status: 'completed', conclusion }
}
