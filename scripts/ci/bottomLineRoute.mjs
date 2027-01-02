#!/usr/bin/env node
// 底线分流 CheckRun（.github/workflows/bottom-line-route.yml 唯一实现，纯 Node 内置模块零第三方依赖）。
//
// 由 workflow_run（跟在 PR Body 的 completed 后）在默认分支（main）上下文触发：
// 只读主线 scripts/lib/bottomLinePaths.mjs 与 GitHub API 的 PR 改动文件清单，绝不检出、不执行 PR 代码。
// 结论按精确提交号（workflow_run.head_sha）落成同名 CheckRun「Bottom Line Route」：
//   · 未碰底线 → conclusion = success（Mergify default 队列，batch_size: 4）
//   · 命中底线 → conclusion = neutral（Mergify bottom-line 队列，batch_size: 1）
//   · fork PR / 拿不到同仓打开中的 PR / mergify/merge-queue/* 草稿 → 不上报（队列保持 fail-closed）
//   · 异常 / 文件列表截断 → conclusion = failure 且退出 1（两条队列都不进，fail-closed）
//   · 读取期间 PR 已推更新提交（head.sha != workflow_run.head_sha）→ 跳过旧头落盘，交给新头的运行处理。
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { bottomLineRulesOf } from '../lib/bottomLinePaths.mjs'
import { MERGIFY_QUEUE_BRANCH_PREFIX } from '../lib/mergifyQueue.mjs'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

export const BOTTOM_LINE_ROUTE_CHECK_NAME = 'Bottom Line Route'
const SHA40_RE = /^[0-9a-f]{40}$/i
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const NOT_FOUND_SHA_RE = /\bHTTP (?:404|422)\b|No commit found for SHA/i
const GH_TIMEOUT_MS = 20_000

const STATUS_MAP = Object.freeze({
  added: 'A',
  modified: 'M',
  removed: 'D',
  renamed: 'R',
  copied: 'C',
  changed: 'M',
  unchanged: 'M',
})

/** 对 GitHub pulls/{n}/files 返回的条目调用唯一真源 bottomLineRulesOf（重命名同时检查新旧两个路径）。 */
export function classifyPullRequestFiles(files = []) {
  const hits = []
  const byCategory = new Map()
  const record = (filePath, status) => {
    for (const rule of bottomLineRulesOf(filePath, status)) {
      hits.push({ category: rule.category, label: rule.label, path: filePath })
      if (!byCategory.has(rule.category)) byCategory.set(rule.category, { label: rule.label, paths: [] })
      byCategory.get(rule.category).paths.push(filePath)
    }
  }
  for (const item of files) {
    const filename = String(item?.filename ?? item?.path ?? '').trim()
    if (!filename) continue
    const rawStatus = String(item?.status ?? 'modified').toLowerCase()
    const status = STATUS_MAP[rawStatus] ?? 'M'
    record(filename, status === 'R' ? 'M' : status)
    if (rawStatus === 'renamed' && item?.previous_filename) {
      record(String(item.previous_filename).trim(), 'D')
    }
  }
  const categories = [...byCategory.keys()]
  const labels = categories.map((id) => byCategory.get(id).label)
  return { hit: categories.length > 0, categories, labels, hits }
}

function buildCheckPayload({ headSha, conclusion, title, summary }) {
  return {
    name: BOTTOM_LINE_ROUTE_CHECK_NAME,
    head_sha: headSha,
    status: 'completed',
    conclusion,
    output: { title, summary },
  }
}

function sameSlug(a, b) {
  return Boolean(a && b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase()
}

function isForkWorkflowRun(run, repoSlug) {
  if (run.head_repository === null) return true
  if (run.head_repository?.full_name && !sameSlug(run.head_repository.full_name, repoSlug)) return true
  if (run.repository?.id != null && run.head_repository?.id != null && run.head_repository.id !== run.repository.id) {
    return true
  }
  return false
}

function parseWorkflowRun(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  }
  return null
}

function flattenPaginatedJson(rawText, label) {
  const raw = JSON.parse(rawText)
  if (!Array.isArray(raw)) throw new Error(`${label}返回非数组`)
  return Array.isArray(raw[0]) ? raw.flat() : raw
}

function pickPullNumberFromEvent(run, headSha, headBranch) {
  const list = Array.isArray(run.pull_requests) ? run.pull_requests : []
  const baseRepoId = run.repository?.id ?? null
  const valid = list.filter((pr) => {
    if (!Number.isSafeInteger(pr?.number) || pr.number <= 0) return false
    if (baseRepoId != null && pr?.head?.repo?.id != null && pr.head.repo.id !== baseRepoId) return false
    return true
  })
  if (valid.length === 0) return null
  const exactSha = valid.filter((pr) => String(pr?.head?.sha ?? '').toLowerCase() === headSha.toLowerCase())
  const pool = exactSha.length > 0 ? exactSha : valid
  const byBranch = headBranch ? pool.find((pr) => String(pr?.head?.ref ?? '') === headBranch) : null
  const chosen = byBranch ?? pool[0]
  return String(chosen.number)
}

function isCommitLookupNotFound(error) {
  const detail = [error?.message, error?.stderr].filter(Boolean).join('\n')
  return NOT_FOUND_SHA_RE.test(detail)
}

/** workflow_run.pull_requests 为空时，按 head_sha 向 commits/{sha}/pulls 反查同仓打开中的 PR。 */
function lookupPullBySha(execRead, repoSlug, headSha, headBranch) {
  let rawText
  try {
    rawText = execRead(['api', '--paginate', '--slurp', `repos/${repoSlug}/commits/${headSha}/pulls?per_page=100`])
  } catch (error) {
    if (isCommitLookupNotFound(error)) return { kind: 'not-found' }
    throw error
  }
  const prs = flattenPaginatedJson(rawText, 'commits/pulls')
  const onHead = prs.filter((pr) => (
    pr?.state === 'open'
    && String(pr?.head?.sha ?? '').toLowerCase() === headSha.toLowerCase()
    && (!pr?.base?.repo?.full_name || sameSlug(pr.base.repo.full_name, repoSlug))
  ))
  if (onHead.length === 0) return { kind: 'not-found' }

  const sameRepo = onHead.filter((pr) => sameSlug(pr?.head?.repo?.full_name, repoSlug))
  if (sameRepo.length === 0) return { kind: 'fork' }

  sameRepo.sort((a, b) => Number(a.number) - Number(b.number))
  const chosen = (headBranch ? sameRepo.find((pr) => String(pr?.head?.ref ?? '') === headBranch) : null) ?? sameRepo[0]
  if (!Number.isSafeInteger(chosen?.number) || chosen.number <= 0) return { kind: 'not-found' }
  if (String(chosen?.head?.ref ?? '').startsWith(MERGIFY_QUEUE_BRANCH_PREFIX)) {
    return { kind: 'mergify-queue', prNumber: String(chosen.number) }
  }
  return { kind: 'found', prNumber: String(chosen.number) }
}

function readPullMeta(execRead, repo, prNumber) {
  const pr = JSON.parse(execRead(['api', `repos/${repo}/pulls/${prNumber}`]))
  const currentHead = String(pr?.head?.sha ?? '').trim()
  const changedFiles = Number(pr?.changed_files)
  if (!SHA40_RE.test(currentHead) || !Number.isSafeInteger(changedFiles) || changedFiles < 0) {
    throw new Error('PR 元数据缺少合法的 head.sha 或 changed_files')
  }
  const headRef = String(pr?.head?.ref ?? '').trim()
  const headRepo = pr?.head?.repo
  const isFork = headRepo === null || (Boolean(headRepo?.full_name) && !sameSlug(headRepo.full_name, repo))
  const state = typeof pr?.state === 'string' ? pr.state.toLowerCase() : 'open'
  return { currentHead, changedFiles, headRef, isFork, state }
}

function readAllPullFiles(execRead, repo, prNumber) {
  const rawText = execRead(['api', '--paginate', '--slurp', `repos/${repo}/pulls/${prNumber}/files?per_page=100`])
  return flattenPaginatedJson(rawText, 'PR 文件列表')
}

export function runBottomLineRoute({
  repo,
  workflowRun,
  cwd = process.cwd(),
  execRead = (args) => execGhReadSync(args, { cwd, timeout: GH_TIMEOUT_MS, killSignal: 'SIGKILL' }),
  execWrite = (args, input) => execGhWriteSync(args, { cwd, input, timeout: GH_TIMEOUT_MS, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'pipe'] }),
  log = console.log,
  err = console.error,
} = {}) {
  const repoSlug = String(repo ?? '').trim()
  let run
  try {
    run = parseWorkflowRun(workflowRun)
  } catch (error) {
    err(`✖ NOMI_WORKFLOW_RUN 不是合法 JSON：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }
  const sha = String(run?.head_sha ?? '').trim()
  if (!REPO_SLUG_RE.test(repoSlug) || !run || !SHA40_RE.test(sha)) {
    err(`✖ 参数非法（repo=${repoSlug || '空'} head_sha=${sha || '空'}），拒绝落盘`)
    return 1
  }

  if (run.event && run.event !== 'pull_request') {
    log(`⏭️ workflow_run 事件为 ${run.event}（非 pull_request），跳过底线分流`)
    return 0
  }
  const headBranch = String(run.head_branch ?? '').trim()
  if (headBranch.startsWith(MERGIFY_QUEUE_BRANCH_PREFIX)) {
    log(`⏭️ 跳过 Mergify 并车草稿分支 ${headBranch}`)
    return 0
  }
  if (isForkWorkflowRun(run, repoSlug)) {
    log(`⏭️ 提交 ${sha.slice(0, 10)} 来自 fork 仓库（${run.head_repository?.full_name ?? '已删除'}），不上报分流（队列保持关着）`)
    return 0
  }

  const post = (payload) => execWrite(['api', '-X', 'POST', `repos/${repoSlug}/check-runs`, '--input', '-'], JSON.stringify(payload))

  let num = null
  try {
    num = pickPullNumberFromEvent(run, sha, headBranch)
    if (!num) {
      const looked = lookupPullBySha(execRead, repoSlug, sha, headBranch)
      if (looked.kind === 'fork') {
        log(`⏭️ 提交 ${sha.slice(0, 10)} 仅匹配到 fork PR，不上报分流（队列保持关着）`)
        return 0
      }
      if (looked.kind === 'mergify-queue') {
        log(`⏭️ 提交 ${sha.slice(0, 10)} 属于 Mergify 并车草稿 #${looked.prNumber}，跳过`)
        return 0
      }
      if (looked.kind !== 'found') {
        log(`⏭️ 提交 ${sha.slice(0, 10)} 未找到同仓打开中的 PR（可能为 fork 或已合入/过时），不上报分流（队列保持关着）`)
        return 0
      }
      num = looked.prNumber
    }

    const before = readPullMeta(execRead, repoSlug, num)
    if (before.isFork) {
      log(`⏭️ PR #${num} 来自 fork 仓库，不上报分流（队列保持关着）`)
      return 0
    }
    if (before.headRef.startsWith(MERGIFY_QUEUE_BRANCH_PREFIX)) {
      log(`⏭️ PR #${num} 为 Mergify 并车草稿（${before.headRef}），跳过`)
      return 0
    }
    if (before.state !== 'open') {
      log(`⏭️ PR #${num} 状态为 ${before.state}（非 open），跳过旧头分流`)
      return 0
    }
    if (before.currentHead.toLowerCase() !== sha.toLowerCase()) {
      log(`⏭️ PR #${num} 已推新提交（当前 ${before.currentHead.slice(0, 10)} ≠ 事件 ${sha.slice(0, 10)}），跳过旧头分流`)
      return 0
    }
    const files = readAllPullFiles(execRead, repoSlug, num)
    const after = readPullMeta(execRead, repoSlug, num)
    if (after.currentHead.toLowerCase() !== sha.toLowerCase()) {
      log(`⏭️ 读取期间 PR #${num} 已推新提交（当前 ${after.currentHead.slice(0, 10)} ≠ 事件 ${sha.slice(0, 10)}），跳过旧头分流`)
      return 0
    }
    if (files.length < after.changedFiles) {
      const reason = `PR #${num} 改动文件数（${after.changedFiles}）超过 GitHub 文件接口返回量（${files.length}），无法完整核对底线（fail-closed）`
      post(buildCheckPayload({ headSha: sha, conclusion: 'failure', title: '文件数超上限，底线分流拒判', summary: reason }))
      err(`✖ ${reason}`)
      return 1
    }

    const result = classifyPullRequestFiles(files)
    const payload = result.hit
      ? buildCheckPayload({
          headSha: sha,
          conclusion: 'neutral',
          title: `命中底线（${result.labels.join('、')}）：走单批队列（batch_size: 1）`,
          summary: [
            `依据主线 \`scripts/lib/bottomLinePaths.mjs\` 核对 ${files.length} 个改动文件（提交 \`${sha}\`）：`,
            ...result.hits.slice(0, 20).map((h) => `- [${h.label}] \`${h.path}\``),
            ...(result.hits.length > 20 ? [`- … 其余 ${result.hits.length - 20} 处`] : []),
          ].join('\n'),
        })
      : buildCheckPayload({
          headSha: sha,
          conclusion: 'success',
          title: '未碰底线：走常规并车队列（batch_size: 4）',
          summary: `依据主线 \`scripts/lib/bottomLinePaths.mjs\` 核对 ${files.length} 个改动文件（提交 \`${sha}\`），未命中扣钱 / 放行权限 / 改存盘格式 / 动用户文件 / 改批过的样子。`,
        })
    post(payload)
    log(`✅ ${BOTTOM_LINE_ROUTE_CHECK_NAME} (${payload.conclusion}): ${payload.output.title}`)
    return 0
  } catch (error) {
    const message = String(error?.message ?? error).split('\n')[0]
    try {
      post(buildCheckPayload({
        headSha: sha,
        conclusion: 'failure',
        title: '底线分流计算失败（fail-closed）',
        summary: num
          ? `读取 PR #${num} 改动文件或判定底线失败：${message}`
          : `按提交 ${sha} 查找 PR 或判定底线失败：${message}`,
      }))
    } catch {
      // 上报失败本身不掩盖主错，仍然非零退出。
    }
    err(`✖ 底线分流失败（fail-closed）：${message}`)
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runBottomLineRoute({
    repo: process.env.GH_REPO || process.env.GITHUB_REPOSITORY,
    workflowRun: process.env.NOMI_WORKFLOW_RUN,
  })
}
