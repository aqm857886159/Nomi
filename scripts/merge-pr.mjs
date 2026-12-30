#!/usr/bin/env node
// 唯一合并入口（pnpm run merge:pr -- <PR 号> [--head <sha>] [--repo owner/name] [--dry-run]）：
// 只做一件事：读取 PR 状态与精确 headRefOid，并开启 GitHub Auto-Merge（精确锁定 --match-head-commit）。
// 若 PR 已全绿且 GitHub 提示无需 --auto（in clean status / already mergeable），自动回退为同提交号直接合并。
// 零本机二次扫描（质量与底线判据全部归云端 Quality Gate + PR Body 检查）；只多问一句绿灯还算不算数（stale-green.mjs）。
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { execGhReadSync, execGhWriteSync } from './lib/transientRetry.mjs'
import { judgeGreen } from './stale-green.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHA_RE = /^[0-9a-f]{40,64}$/i
const HEAD_ARG_RE = /^[0-9a-f]{7,64}$/i
export const PR_VIEW_FIELDS = 'headRefOid,isCrossRepository,isDraft,state'

export const AUTO_MERGE_ALREADY_CLEAN_RE = /pull request is in clean status|already mergeable|auto-?merge.*not needed|is not in a state where auto-?merge/i
export const AUTO_MERGE_REPO_DISABLED_RE = /pull request auto[- ]?merge is not allowed for this repository/i

function errorTextOf(error) {
  if (!error) return ''
  const parts = [error.message, error.stderr, error.stdout]
  return parts
    .filter((part) => part !== undefined && part !== null)
    .map((part) => (Buffer.isBuffer(part) ? part.toString('utf8') : String(part)))
    .join('\n')
}

/** 严格解析 CLI 参数：只允许 <PR 号>、[--head <sha>]、[--repo owner/name]、[--dry-run]，拒绝危险合并参数。 */
export function parseMergePrArgs(argv) {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv]
  let pr = null
  let repo
  let head
  let dryRun = false
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]
    if (token === '--dry-run') {
      dryRun = true
    } else if (token === '--repo') {
      const value = args[i + 1]
      if (!value || value.startsWith('-')) return { ok: false, error: '--repo 需要 owner/name 参数' }
      repo = value
      i += 1
    } else if (token === '--head') {
      const value = args[i + 1]
      if (!value || !HEAD_ARG_RE.test(value)) return { ok: false, error: '--head 需要 7–64 位提交号（hex）' }
      head = value.toLowerCase()
      i += 1
    } else if (/^[1-9]\d*$/.test(token)) {
      if (pr !== null) return { ok: false, error: `只接受一个 PR 号，收到重复参数：${token}` }
      pr = token
    } else {
      return { ok: false, error: `不支持的参数：${token}（禁止传 --squash / --rebase / --admin / --auto 等参数）` }
    }
  }
  if (!pr) return { ok: false, error: '需要指定正整数 PR 号' }
  return { ok: true, pr, repo, head, dryRun }
}

/**
 * 为指定 PR 挂载 GitHub Auto-Merge（锁定 --match-head-commit）。
 * - 若 PR 已全绿且 GitHub 提示无需 --auto，自动回退直接 --merge --match-head-commit；
 * - 若 allowRepoDisabled=true 且 GitHub 返回「Pull request Auto merge is not allowed for this repository」，打印警告并返回 { ok: true, mode: 'disabled' }。
 */
export function enableAutoMerge({
  pr,
  headSha,
  isCrossRepository = false,
  repo,
  dryRun = false,
  root = repoRoot,
  execWrite = execGhWriteSync,
  log = console.log,
  warn = console.warn,
  err = console.error,
  allowRepoDisabled = false,
}) {
  const repoArgs = repo ? ['--repo', repo] : []
  const deleteBranchArgs = isCrossRepository === true ? [] : ['--delete-branch']
  const autoArgs = ['pr', 'merge', String(pr), '--auto', '--merge', ...deleteBranchArgs, '--match-head-commit', headSha, ...repoArgs]
  const directArgs = ['pr', 'merge', String(pr), '--merge', ...deleteBranchArgs, '--match-head-commit', headSha, ...repoArgs]

  if (dryRun) {
    log(`DRY-RUN: gh ${autoArgs.join(' ')}`)
    return { ok: true, mode: 'dry-run', args: autoArgs }
  }

  try {
    execWrite(autoArgs, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
    log(`✅ 已为 PR #${pr} 开启 GitHub Auto-Merge（精确提交 ${headSha}；全部检查绿灯后自动合并）`)
    return { ok: true, mode: 'auto', args: autoArgs }
  } catch (error) {
    const details = errorTextOf(error)
    if (AUTO_MERGE_ALREADY_CLEAN_RE.test(details)) {
      execWrite(directArgs, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
      log(`✅ PR #${pr} 已满足全部合并条件，已直接合并（精确提交 ${headSha}）`)
      return { ok: true, mode: 'direct', args: directArgs }
    }
    if (allowRepoDisabled && AUTO_MERGE_REPO_DISABLED_RE.test(details)) {
      warn(`⚠ 仓库尚未开启 GitHub Auto-Merge（Pull request Auto merge is not allowed for this repository），PR #${pr} 已创建但未挂载自动合并；请在仓库设置开启 Allow auto-merge 后运行 pnpm run merge:pr -- ${pr}`)
      return { ok: true, mode: 'repo-disabled', args: autoArgs }
    }
    err(`✖ PR #${pr} 开启自动合并失败：${details.split('\n').find((line) => line.trim()) || String(error)}`)
    return { ok: false, mode: 'error', error }
  }
}

/** 对外入口：所有依赖均可注入供单测验证。成功返回 0，阻断/失败返回 1，用法错误返回 2。 */
export function main(argv = process.argv.slice(2), deps = {}) {
  const {
    execRead = execGhReadSync,
    execWrite = execGhWriteSync,
    judge = judgeGreen,
    root = repoRoot,
    log = console.log,
    warn = console.warn,
    err = console.error,
  } = deps

  const parsed = parseMergePrArgs(argv)
  if (!parsed.ok) {
    err(`用法：pnpm run merge:pr -- <PR 号> [--head <sha>] [--repo owner/name] [--dry-run]\n✖ ${parsed.error}`)
    return 2
  }
  const { pr, repo, head, dryRun } = parsed
  const repoArgs = repo ? ['--repo', repo] : []

  let prView
  try {
    const raw = execRead(['pr', 'view', pr, '--json', PR_VIEW_FIELDS, ...repoArgs], { cwd: root, maxBuffer: 16 * 1024 * 1024 })
    prView = JSON.parse(raw)
    if (!prView || typeof prView !== 'object') throw new Error('gh pr view 返回非对象 JSON')
  } catch (error) {
    err(`✖ 读取 PR #${pr} 信息失败：${errorTextOf(error).split('\n')[0]}`)
    return 1
  }

  const state = String(prView.state ?? '').toUpperCase()
  if (state !== 'OPEN') {
    err(`✖ PR #${pr} 当前状态是 ${state || '未知'}（仅允许对 OPEN 状态的 PR 开启自动合并）`)
    return 1
  }
  if (prView.isDraft === true) {
    err(`✖ PR #${pr} 仍为 Draft，拒绝开启自动合并`)
    return 1
  }
  const headSha = String(prView.headRefOid ?? '')
  if (!SHA_RE.test(headSha)) {
    err(`✖ PR #${pr} headRefOid 无效（${headSha || '空'}）`)
    return 1
  }
  if (head && !headSha.toLowerCase().startsWith(head)) {
    err(`✖ PR #${pr} 当前 head（${headSha}）与指定 --head（${head}）不一致，拒绝合并`)
    return 1
  }

  // 绿灯是对着哪一版主线的：对着旧主线、而两边有一边给全仓上了新锁，就先重查。判据只在 stale-green.mjs。
  try {
    const { green, locks, stale } = judge({ head: headSha, cwd: root })
    const wait = stale || (!green && locks.length ? `它给全仓上了新锁（${locks.join('、')}），绿了、并且是对着此刻的主线绿的才合` : '')
    if (wait) {
      err(`✖ PR #${pr} 先不合：${wait}`)
      return 1
    }
  } catch (error) {
    err(`✖ PR #${pr} 没查成它的绿灯对着哪一版主线：${errorTextOf(error).split('\n')[0]}`)
    return 1
  }

  const outcome = enableAutoMerge({
    pr,
    headSha,
    isCrossRepository: prView.isCrossRepository === true,
    repo,
    dryRun,
    root,
    execWrite,
    log,
    warn,
    err,
    allowRepoDisabled: false,
  })
  return outcome.ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
