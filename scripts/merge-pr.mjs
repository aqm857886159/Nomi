#!/usr/bin/env node
// 唯一合并入口（pnpm run merge:pr -- <PR 号> [--head <sha>] [--repo owner/name] [--dry-run]）：
// 绿了才按，按就是当场合（--match-head-commit 锁准提交号）。不挂 GitHub 自动合并：它等到绿就合，
// 不管那时主线走到了哪。合之前问两件（都在 stale-green.mjs）：绿灯还算不算数；主线又动过的话，试合上去类型检查过不过。
// 质量与底线判据归云端 Quality Gate + PR Body 检查，分支保护挡没过的。
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { execGhReadSync, execGhWriteSync } from './lib/transientRetry.mjs'
import { judgeGreen, trialMerge } from './stale-green.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHA_RE = /^[0-9a-f]{40,64}$/i
const HEAD_ARG_RE = /^[0-9a-f]{7,64}$/i
export const PR_VIEW_FIELDS = 'baseRefName,headRefOid,isDraft,state'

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

/** 对外入口：所有依赖均可注入供单测验证。成功返回 0，阻断/失败返回 1，用法错误返回 2。 */
export function main(argv = process.argv.slice(2), deps = {}) {
  const {
    execRead = execGhReadSync,
    execWrite = execGhWriteSync,
    judge = judgeGreen,
    trial = trialMerge,
    root = repoRoot,
    log = console.log,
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
    err(`✖ PR #${pr} 当前状态是 ${state || '未知'}（只合 OPEN 状态的 PR）`)
    return 1
  }
  if (prView.isDraft === true) {
    err(`✖ PR #${pr} 仍为 Draft，拒绝合并`)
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

  try {
    const { green, base, main: mainSha, stale } = judge({ head: headSha, cwd: root })
    const wait = stale || (!green ? '最新一轮检查还没绿，绿了再跑这条' : '')
      || (prView.baseRefName === 'main' ? trial({ head: headSha, base, main: mainSha, cwd: root, log }) : '')
    if (wait) {
      err(`✖ PR #${pr} 先不合：${wait}`)
      return 1
    }
  } catch (error) {
    err(`✖ PR #${pr} 没查成它能不能合：${errorTextOf(error).split('\n')[0]}`)
    return 1
  }

  // 远端分支由仓库设置在合并后删；这里不带 --delete-branch，它会去动本机的检出。
  const args = ['pr', 'merge', pr, '--merge', '--match-head-commit', headSha, ...repoArgs]
  if (dryRun) {
    log(`DRY-RUN: gh ${args.join(' ')}`)
    return 0
  }
  try {
    execWrite(args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    err(`✖ PR #${pr} 合并失败：${errorTextOf(error).split('\n').find((line) => line.trim()) || String(error)}`)
    return 1
  }
  log(`✅ PR #${pr} 已合并（精确提交 ${headSha}）`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
