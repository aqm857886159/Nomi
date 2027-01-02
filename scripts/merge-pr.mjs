#!/usr/bin/env node
// 唯一合并入口（pnpm run merge:pr -- <PR 号> [--head <sha>] [--repo owner/name] [--dry-run]）：
// 绿了才按，按就是当场合（--match-head-commit 锁准提交号）。不挂 GitHub 自动合并：它等到绿就合，
// 不管那时主线走到了哪。合之前问两件（都在 stale-green.mjs）：绿灯还算不算数；主线又动过的话，试合上去类型检查过不过。
// 还有一道让道（yieldReason）：有一份给全仓上了新锁的请求在等它那一轮，别的代码先不进主线。三台都走这个入口，只这一处。
// 质量与底线判据归云端 Quality Gate + PR Body 检查，分支保护挡没过的。
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { PR_BODY_CHECK_NAME, PR_BODY_RUNNER_JOB_NAME, prBodyCheckVerdict } from './lib/prBodyCheck.mjs'
import { execGhReadSync, execGhWriteSync } from './lib/transientRetry.mjs'
import { changesBetween, judgeGreen, touchesCode, trialMerge } from './stale-green.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHA_RE = /^[0-9a-f]{40,64}$/i
const HEAD_ARG_RE = /^[0-9a-f]{7,64}$/i
export const PR_VIEW_FIELDS = 'baseRefName,headRefOid,isDraft,state,statusCheckRollup'
export const PR_LIST_FIELDS = 'number,baseRefName,createdAt,headRefOid,isDraft,statusCheckRollup'
const QUIET_MS = 4 * 3600_000
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** 最新一轮有没有红（PR Body 不算）。同一个工作流只看最后那一轮：转正式时取消的旧一轮不算数。 */
function round(checks) {
  const run = (check) => Number(/\/runs\/(\d+)/.exec(check.detailsUrl ?? '')?.[1] ?? 0)
  const latest = new Map()
  for (const check of checks) latest.set(check.workflowName, Math.max(latest.get(check.workflowName) ?? 0, run(check)))
  const now = checks.filter((check) => run(check) === latest.get(check.workflowName) && check.name !== PR_BODY_CHECK_NAME && check.name !== PR_BODY_RUNNER_JOB_NAME)
  return {
    red: now.some((check) => ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ERROR'].includes(check.conclusion || check.state)),
    running: now.some((check) => (check.status && check.status !== 'COMPLETED') || check.state === 'PENDING'),
  }
}

/** 本机 git 里问的两件事：一份请求自己改了什么、上了哪几把锁；它最后一次提交在什么时候。 */
function looker(cwd) {
  const fetched = new Set()
  const need = (sha) => {
    if (fetched.has(sha)) return
    git(cwd, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main', sha)
    fetched.add(sha)
  }
  return {
    changes: (head) => { need(head); return changesBetween(cwd, git(cwd, 'merge-base', 'origin/main', head), head) },
    committedAt: (head) => { need(head); return Date.parse(git(cwd, 'show', '-s', '--format=%cI', head)) },
    contains: (head, other) => { need(head); need(other); try { git(cwd, 'merge-base', '--is-ancestor', other, head); return true } catch (error) { if (error.status === 1) return false; throw error } },
  }
}

/**
 * 要不要给别人让道。给全仓上了新锁的那份，要在不动的主线上查完一整轮才算数；别的代码一进主线，它就整轮作废
 * （2027-01-01 一晚三次：只有一台机器知道要让，另一台自己合了进去）。返回要等的原因，不用等是空字串。
 * 有冲突不算放行：作者正要并主线，这时候放别的进去，他又白并一次。开了四小时没新提交、也没在跑的不再让。
 */
export function yieldReason({ pr, head, open, changes, committedAt, contains, now = Date.now() }) {
  const own = changes(head)
  if (!touchesCode(own)) return ''
  const self = open.find((item) => String(item.number) === pr)
  for (const other of [...open].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (String(other.number) === pr || other.isDraft || other.baseRefName !== 'main') continue
    // 两份都上锁时先开的先走，不互相等。
    if (own.locks.length && self && self.createdAt.localeCompare(other.createdAt) < 0) continue
    const { red, running } = round(other.statusCheckRollup ?? [])
    if (red) continue
    const { locks } = changes(other.headRefOid)
    if (!locks.length || contains(head, other.headRefOid)) continue
    if (!running && now - Math.max(Date.parse(other.createdAt), committedAt(other.headRefOid)) > QUIET_MS) continue
    return `先等 #${other.number} 进主线：它给全仓上了新锁（${locks.join('、')}），这会儿合别的代码会让它整轮重跑`
  }
  return ''
}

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

/** 对外入口：所有依赖均可注入供单测验证。成功返回 0，阻断/失败返回 1，用法错误返回 2，在给别人让道返回 4。 */
export function main(argv = process.argv.slice(2), deps = {}) {
  const {
    execRead = execGhReadSync,
    execWrite = execGhWriteSync,
    judge = judgeGreen,
    trial = trialMerge,
    root = repoRoot,
    look = looker(root),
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
    const raw = execRead(['pr', 'view', pr, '--json', PR_VIEW_FIELDS, ...repoArgs], { cwd: root })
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

  // PR Body 为等待（黄）或失败（红）或缺失时直接拦住，不等到 gh pr merge 才报错。
  if (Array.isArray(prView.statusCheckRollup)) {
    const prBody = prBodyCheckVerdict(prView.statusCheckRollup)
    if (!prBody.ok) {
      err(`${prBody.state === 'pending' ? '⏳' : '✖'} PR #${pr} 先不合：${prBody.line}`)
      return 1
    }
  }

  // 退出码 4 = 在让道：不是这份有毛病，过会儿再来。放在试合前面，等的时候不白跑类型检查。
  if (prView.baseRefName === 'main') {
    try {
      const open = JSON.parse(execRead(['pr', 'list', '--state', 'open', '--limit', '200', '--json', PR_LIST_FIELDS, ...repoArgs], { cwd: root }))
      const why = yieldReason({ pr, head: headSha, open, ...look })
      if (why) {
        err(`✖ PR #${pr} 先不合：${why}`)
        return 4
      }
    } catch (error) {
      err(`✖ PR #${pr} 没查成要不要给别人让道：${errorTextOf(error).split('\n')[0]}`)
      return 1
    }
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
