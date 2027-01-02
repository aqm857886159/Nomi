// Mergify 合并队列（mergify/merge-queue/*）草稿 PR 的统一识别与批次 PR Body 核验（纯 Node 内置模块，零第三方依赖）。
//
// 职责边界：
//   1. 身份判据（isTrustedMergifyQueuePr）：同时核对 pull_request 事件、开 PR 的机器人是 mergify[bot]、
//      来源仓库等于本仓（防 fork 伪造）、以及 head 分支以 mergify/merge-queue/ 开头；缺一项即拒。
//   2. 批次原 PR Body 核验（verifyMergifyBatchPrBodies）：Mergify 并车草稿的正文由机器人自动生成，
//      不按人工正文模板判；改为从该提交的官方 Git note（refs/notes/mergify/*）读出本批包含的每份原 PR，
//      逐份向 GitHub 核验原 PR 当前 HEAD 上的「PR Body」检查是否由 github-actions 跑出且最新结论严格为 SUCCESS。
//      读不到 note、批次为空、任一原 PR 查不到 / 是草稿 / 未合入关闭 / 检查缺失 / 在跑 / 非 SUCCESS，一律 fail-closed 判红。
import { execFileSync } from 'node:child_process'

import { PR_BODY_CHECK_NAME, prBodyCheckVerdict } from './prBodyCheck.mjs'
import { execGhReadSync } from './transientRetry.mjs'

export const MERGIFY_BOT_LOGIN = 'mergify[bot]'
export const MERGIFY_QUEUE_BRANCH_PREFIX = 'mergify/merge-queue/'
const MERGIFY_NOTES_PREFIX = 'refs/notes/mergify'
const SHA40_RE = /^[0-9a-f]{40}$/i
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const GH_TIMEOUT_MS = 20_000

export function isTrustedMergifyQueuePr({
  eventName,
  authorLogin,
  headRef,
  headRepoFullName,
  repository,
} = {}) {
  if (String(eventName ?? '').trim() !== 'pull_request') return false
  if (String(authorLogin ?? '').trim() !== MERGIFY_BOT_LOGIN) return false
  const repo = String(repository ?? '').trim().toLowerCase()
  const headRepo = String(headRepoFullName ?? '').trim().toLowerCase()
  if (!repo || !REPO_SLUG_RE.test(repo) || headRepo !== repo) return false
  return String(headRef ?? '').startsWith(MERGIFY_QUEUE_BRANCH_PREFIX)
}

function defaultGit(cwd) {
  return (args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

function parseNotePullRequests(raw, batchPrNumber) {
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'Mergify 批次元数据不是合法 JSON' }
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.pull_requests) || parsed.pull_requests.length === 0) {
    return { ok: false, reason: 'Mergify 批次元数据缺少非空的 pull_requests 数组' }
  }
  const selfNum = Number(batchPrNumber)
  const numbers = []
  for (const item of parsed.pull_requests) {
    const num = Number(item?.number)
    if (!Number.isSafeInteger(num) || num <= 0) {
      return { ok: false, reason: `Mergify 批次元数据包含无效的 PR 号：${JSON.stringify(item)}` }
    }
    if (Number.isSafeInteger(selfNum) && selfNum > 0 && num === selfNum) {
      return { ok: false, reason: `Mergify 批次元数据指向草稿 PR 自身（#${num}）` }
    }
    if (!numbers.includes(num)) numbers.push(num)
  }
  return { ok: true, numbers }
}

/**
 * 从当前提交的官方 Mergify Git note（refs/notes/mergify/*）读出本批原 PR 号清单。
 * 找不到、解析失败、多条 note 冲突或清单为空一律 fail-closed 返回 { ok: false }。
 */
export function readMergifyBatchMembers({
  cwd = process.cwd(),
  headSha,
  batchPrNumber = null,
  fetchNotes = true,
  git = defaultGit(cwd),
} = {}) {
  const sha = String(headSha ?? '').trim()
  if (!SHA40_RE.test(sha)) {
    return { ok: false, numbers: [], reason: `无效的并车草稿提交号（${sha || '空'}）` }
  }
  if (fetchNotes) {
    try {
      git(['fetch', '--no-tags', '--quiet', 'origin', `+${MERGIFY_NOTES_PREFIX}/*:${MERGIFY_NOTES_PREFIX}/*`])
    } catch {
      // 远端无 notes ref 或网络失败时继续看本地；若本地也没有对应 note，下面仍 fail-closed。
    }
  }
  let refs
  try {
    refs = String(git(['for-each-ref', '--format=%(refname)', MERGIFY_NOTES_PREFIX]))
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  } catch (error) {
    return { ok: false, numbers: [], reason: `无法枚举 ${MERGIFY_NOTES_PREFIX}（${String(error?.message ?? error).split('\n')[0]}）` }
  }
  if (refs.length === 0) {
    return { ok: false, numbers: [], reason: `未找到任何 ${MERGIFY_NOTES_PREFIX}/* 元数据引用（请确认 Mergify 已推送批次 Git note）` }
  }

  let matched = null
  let matchedRef = null
  let parseError = null
  for (const ref of refs) {
    let noteText
    try {
      noteText = String(git(['notes', `--ref=${ref}`, 'show', sha]))
    } catch {
      continue
    }
    const parsed = parseNotePullRequests(noteText, batchPrNumber)
    if (!parsed.ok) {
      parseError = `${ref}：${parsed.reason}`
      continue
    }
    if (matched) {
      const same = matched.length === parsed.numbers.length && matched.every((n, i) => n === parsed.numbers[i])
      if (!same) {
        return { ok: false, numbers: [], reason: `多个 Mergify note（${matchedRef} 与 ${ref}）对提交 ${sha.slice(0, 10)} 给出的 PR 清单不一致` }
      }
    } else {
      matched = parsed.numbers
      matchedRef = ref
    }
  }
  if (!matched) {
    return {
      ok: false,
      numbers: [],
      reason: parseError
        ? `Mergify 批次元数据解析失败（${parseError}）`
        : `${MERGIFY_NOTES_PREFIX}/* 中找不到提交 ${sha.slice(0, 10)} 对应的批次元数据`,
    }
  }
  return { ok: true, numbers: matched, ref: matchedRef }
}

function parseCheckRunsPages(rawPages, headSha) {
  let pages
  try {
    pages = JSON.parse(rawPages)
  } catch {
    return { ok: false, reason: 'check-runs 接口返回非合法 JSON' }
  }
  const pageList = Array.isArray(pages) ? pages : [pages]
  let declaredTotal = null
  const runs = []
  for (const page of pageList) {
    if (!page || typeof page !== 'object' || !Array.isArray(page.check_runs)) {
      return { ok: false, reason: 'check-runs 接口返回结构异常（缺少 check_runs 数组）' }
    }
    if (typeof page.total_count === 'number' && declaredTotal === null) declaredTotal = page.total_count
    runs.push(...page.check_runs)
  }
  if (declaredTotal !== null && runs.length < declaredTotal) {
    return { ok: false, reason: `check-runs 分页不完整（收到 ${runs.length} / ${declaredTotal}）` }
  }
  const entries = runs
    .filter((run) => run && run.app?.slug === 'github-actions' && run.head_sha === headSha && run.name === PR_BODY_CHECK_NAME)
    .map((run) => ({
      name: run.name,
      app: run.app,
      status: run.status,
      conclusion: run.conclusion,
      startedAt: run.started_at,
      completedAt: run.completed_at,
      detailsUrl: run.html_url,
    }))
  return { ok: true, entries }
}

/**
 * 逐份核验 Mergify 批次里每份原 PR 当前 HEAD 上的「PR Body」检查是否严格为绿。
 * 任一份查不到、草稿、未合入关闭、在跑或非 SUCCESS，一律 fail-closed 返回 { ok: false }。
 */
export function verifyMergifyBatchPrBodies({
  cwd = process.cwd(),
  headSha,
  repo,
  batchPrNumber = null,
  fetchNotes = true,
  git = defaultGit(cwd),
  execGh = (args) => execGhReadSync(args, { cwd, timeout: GH_TIMEOUT_MS, killSignal: 'SIGKILL' }),
} = {}) {
  const repoSlug = String(repo ?? '').trim()
  if (!REPO_SLUG_RE.test(repoSlug)) {
    return { ok: false, members: [], lines: [`✖ 无效的仓库标识（${repoSlug || '空'}），无法核验 Mergify 批次原 PR（fail-closed）`] }
  }
  const batch = readMergifyBatchMembers({ cwd, headSha, batchPrNumber, fetchNotes, git })
  if (!batch.ok) {
    return { ok: false, members: [], lines: [`✖ 无法读取 Mergify 批次成员：${batch.reason}（fail-closed，查不到不许当成绿）`] }
  }

  const lines = [`· Mergify 并车批次核验（${batch.ref}，共 ${batch.numbers.length} 份：${batch.numbers.map((n) => `#${n}`).join('、')}）`]
  let allOk = true
  for (const num of batch.numbers) {
    let pr
    try {
      pr = JSON.parse(execGh(['api', `repos/${repoSlug}/pulls/${num}`]))
    } catch (error) {
      allOk = false
      lines.push(`✖ #${num}：读取原 PR 失败（${String(error?.message ?? error).split('\n')[0]}），查不到不许当成绿`)
      continue
    }
    const prHead = String(pr?.head?.sha ?? '').trim()
    if (!SHA40_RE.test(prHead)) {
      allOk = false
      lines.push(`✖ #${num}：原 PR 缺少有效的 head.sha（fail-closed）`)
      continue
    }
    if (pr.draft === true) {
      allOk = false
      lines.push(`✖ #${num}（head ${prHead.slice(0, 10)}）：原 PR 当前是草稿，拒绝放行`)
      continue
    }
    const state = String(pr.state ?? '').toLowerCase()
    if (state !== 'open' && pr.merged !== true) {
      allOk = false
      lines.push(`✖ #${num}（head ${prHead.slice(0, 10)}）：原 PR 状态为 ${state || '未知'} 且未合入，拒绝放行`)
      continue
    }

    let rawCheckRuns
    try {
      rawCheckRuns = execGh([
        'api',
        '--paginate',
        '--slurp',
        `repos/${repoSlug}/commits/${prHead}/check-runs?check_name=${encodeURIComponent(PR_BODY_CHECK_NAME)}&per_page=100`,
      ])
    } catch (error) {
      allOk = false
      lines.push(`✖ #${num}（head ${prHead.slice(0, 10)}）：查询「${PR_BODY_CHECK_NAME}」检查失败（${String(error?.message ?? error).split('\n')[0]}），查不到不许当成绿`)
      continue
    }

    const parsedRuns = parseCheckRunsPages(rawCheckRuns, prHead)
    if (!parsedRuns.ok) {
      allOk = false
      lines.push(`✖ #${num}（head ${prHead.slice(0, 10)}）：${parsedRuns.reason}（fail-closed）`)
      continue
    }
    const verdict = prBodyCheckVerdict(parsedRuns.entries)
    if (!verdict.ok) {
      allOk = false
      lines.push(`✖ #${num}（head ${prHead.slice(0, 10)}）：${verdict.line.replace(/^✖\s*/, '')}`)
    } else {
      lines.push(`✅ #${num}（head ${prHead.slice(0, 10)}）：原 PR 当前 head 的「${PR_BODY_CHECK_NAME}」检查为绿`)
    }
  }

  lines.push(allOk
    ? `✅ Mergify 并车批次「${PR_BODY_CHECK_NAME}」核验通过（共 ${batch.numbers.length} 份原 PR 均在各自当前 head 上为绿）`
    : `✖ Mergify 并车批次「${PR_BODY_CHECK_NAME}」核验未通过：请先让上述原 PR 在各自当前 head 上把「${PR_BODY_CHECK_NAME}」修绿`)
  return { ok: allOk, members: batch.numbers, lines }
}
