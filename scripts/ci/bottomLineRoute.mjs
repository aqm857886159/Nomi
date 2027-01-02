#!/usr/bin/env node
// 底线分流 CheckRun（.github/workflows/bottom-line-route.yml 唯一实现，纯 Node 内置模块零第三方依赖）。
//
// 只读目标主线里的 scripts/lib/bottomLinePaths.mjs 与 GitHub API 的 PR 改动文件清单，不检出、不执行 PR 代码。
// 结论按精确提交号（PR_HEAD_SHA）落成同名 CheckRun「Bottom Line Route」：
//   · 未碰底线 → conclusion = success（Mergify default 队列，batch_size: 4）
//   · 命中底线 → conclusion = neutral（Mergify bottom-line 队列，batch_size: 1）
//   · 异常 / 文件列表截断 → conclusion = failure 且退出 1（两条队列都不进，fail-closed）
//   · 读取期间 PR 已推更新提交（head.sha != PR_HEAD_SHA）→ 跳过旧头落盘，交给新头的 synchronize 运行处理。
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { bottomLineRulesOf } from '../lib/bottomLinePaths.mjs'
import { execGhReadSync, execGhWriteSync } from '../lib/transientRetry.mjs'

export const BOTTOM_LINE_ROUTE_CHECK_NAME = 'Bottom Line Route'
const SHA40_RE = /^[0-9a-f]{40}$/i
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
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

function readPullHead(execRead, repo, prNumber) {
  const pr = JSON.parse(execRead(['api', `repos/${repo}/pulls/${prNumber}`]))
  const currentHead = String(pr?.head?.sha ?? '').trim()
  const changedFiles = Number(pr?.changed_files)
  if (!SHA40_RE.test(currentHead) || !Number.isSafeInteger(changedFiles) || changedFiles < 0) {
    throw new Error('PR 元数据缺少合法的 head.sha 或 changed_files')
  }
  return { currentHead, changedFiles }
}

function readAllPullFiles(execRead, repo, prNumber) {
  const raw = JSON.parse(execRead(['api', '--paginate', '--slurp', `repos/${repo}/pulls/${prNumber}/files?per_page=100`]))
  if (!Array.isArray(raw)) throw new Error('PR 文件列表返回非数组')
  return Array.isArray(raw[0]) ? raw.flat() : raw
}

export function runBottomLineRoute({
  repo,
  prNumber,
  headSha,
  cwd = process.cwd(),
  execRead = (args) => execGhReadSync(args, { cwd, timeout: GH_TIMEOUT_MS, killSignal: 'SIGKILL' }),
  execWrite = (args, input) => execGhWriteSync(args, { cwd, input, timeout: GH_TIMEOUT_MS, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'pipe'] }),
  log = console.log,
  err = console.error,
} = {}) {
  const repoSlug = String(repo ?? '').trim()
  const num = String(prNumber ?? '').trim()
  const sha = String(headSha ?? '').trim()
  if (!REPO_SLUG_RE.test(repoSlug) || !/^[1-9]\d*$/.test(num) || !SHA40_RE.test(sha)) {
    err(`✖ 参数非法（repo=${repoSlug || '空'} pr=${num || '空'} head=${sha || '空'}），拒绝落盘`)
    return 1
  }

  const post = (payload) => execWrite(['api', '-X', 'POST', `repos/${repoSlug}/check-runs`, '--input', '-'], JSON.stringify(payload))

  try {
    const before = readPullHead(execRead, repoSlug, num)
    if (before.currentHead.toLowerCase() !== sha.toLowerCase()) {
      log(`⏭️ PR #${num} 已推新提交（当前 ${before.currentHead.slice(0, 10)} ≠ 事件 ${sha.slice(0, 10)}），跳过旧头分流`)
      return 0
    }
    const files = readAllPullFiles(execRead, repoSlug, num)
    const after = readPullHead(execRead, repoSlug, num)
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
        summary: `读取 PR #${num} 改动文件或判定底线失败：${message}`,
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
    prNumber: process.env.PR_NUMBER,
    headSha: process.env.PR_HEAD_SHA,
  })
}
