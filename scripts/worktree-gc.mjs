#!/usr/bin/env node
// 跨平台工作树清理工具（纯 Node，零 POSIX lsof/find 依赖，兼容 macOS / Windows / Linux）：
// 安全回收「已合入基线且工作树干净、无活跃操作」的 linked worktree 及对应本地已合并分支。
// 默认 `--dry-run` 只打印计划；显式传 `--apply` 才实际移除。
//
// 用法：
//   node scripts/worktree-gc.mjs [--dry-run | --apply] [--repo <path>] [--base <ref>] [--grace-minutes <n>] [--json]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const PROTECTED_BRANCHES = Object.freeze(['main', 'master'])
export const PROTECTED_BASENAMES = Object.freeze(['coord-main', 'coord-rel', 'coord-review', 'warm-runner'])
export const DEFAULT_GRACE_MS = 15 * 60 * 1000
const ACTIVE_GIT_SENTINELS = Object.freeze([
  'index.lock',
  'HEAD.lock',
  'MERGE_HEAD',
  'REBASE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'BISECT_LOG',
  'locked',
])

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export function parseWorktreePorcelain(text) {
  const worktrees = []
  let current = null
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (!line) continue
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length), head: null, branch: null, detached: false, locked: false, prunable: false, bare: false }
      worktrees.push(current)
    } else if (!current) {
      continue
    } else if (line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length).trim()
    } else if (line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).trim()
    } else if (line === 'detached') {
      current.detached = true
    } else if (line === 'bare') {
      current.bare = true
    } else if (line === 'locked' || line.startsWith('locked ')) {
      current.locked = true
    } else if (line === 'prunable' || line.startsWith('prunable ')) {
      current.prunable = true
    }
  }
  return worktrees
}

export function shortBranchName(ref) {
  if (!ref) return null
  return ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref
}

function isSameOrInside(childPath, parentPath) {
  const child = path.resolve(childPath)
  const parent = path.resolve(parentPath)
  if (child === parent) return true
  const rel = path.relative(parent, child)
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * 纯决策函数：单棵 worktree 是否可安全回收（所有保护条件均 fail-closed）。
 * @returns {{ kind: 'remove' | 'prune-stale' | 'skip', reason: string, branch?: string | null }}
 */
export function classifyWorktree(entry, {
  mainRoot,
  cwd,
  exists,
  clean,
  merged,
  active,
  extraProtectedNames = [],
}) {
  const wtPath = path.resolve(entry.path)
  const baseName = path.basename(wtPath).toLowerCase()
  const branch = shortBranchName(entry.branch)

  if (entry.bare) return { kind: 'skip', reason: 'bare-repo' }
  if (path.resolve(mainRoot) === wtPath) return { kind: 'skip', reason: 'primary-worktree' }
  if (!exists || entry.prunable) return { kind: 'prune-stale', reason: 'missing-or-prunable' }
  if (entry.locked) return { kind: 'skip', reason: 'git-locked' }

  const protectedNames = new Set([...PROTECTED_BASENAMES, ...extraProtectedNames].map((n) => String(n).trim().toLowerCase()).filter(Boolean))
  if (protectedNames.has(baseName)) return { kind: 'skip', reason: 'protected-name' }
  if (branch && PROTECTED_BRANCHES.includes(branch)) return { kind: 'skip', reason: 'protected-branch' }
  if (cwd && isSameOrInside(cwd, wtPath)) return { kind: 'skip', reason: 'current-cwd' }

  if (active) return { kind: 'skip', reason: 'active-or-recent' }
  if (clean !== true) return { kind: 'skip', reason: 'dirty-or-unreadable' }
  if (entry.detached || !branch) return { kind: 'skip', reason: 'detached-head' }
  if (merged !== true) return { kind: 'skip', reason: 'unmerged-branch' }

  return { kind: 'remove', reason: 'merged-clean', branch }
}

function runGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function tryGit(cwd, args) {
  try {
    return runGit(cwd, args)
  } catch {
    return null
  }
}

/** 跨平台检测 worktree 是否正忙（锁文件 / 合并变基状态 / 宽限期内最近修改），不依赖 POSIX `lsof`。 */
export function detectWorktreeActive(wtPath, { now = Date.now(), graceMs = DEFAULT_GRACE_MS } = {}) {
  const gitDir = tryGit(wtPath, ['rev-parse', '--path-format=absolute', '--git-dir'])
  if (!gitDir) return true // 读不到 git 元信息一律 fail-closed 视作活跃

  for (const sentinel of ACTIVE_GIT_SENTINELS) {
    if (fs.existsSync(path.join(gitDir, sentinel))) return true
  }

  if (graceMs > 0) {
    const probes = [wtPath, path.join(wtPath, '.git'), path.join(gitDir, 'index'), path.join(gitDir, 'HEAD')]
    for (const probe of probes) {
      try {
        const stat = fs.statSync(probe)
        if (now - stat.mtimeMs < graceMs) return true
      } catch {
        // 跳过单个不存在探针
      }
    }
  }
  return false
}

function resolveBaseRef(repoRoot, explicitBase = null) {
  const candidates = explicitBase ? [explicitBase] : ['origin/main', 'main', 'master']
  for (const ref of candidates) {
    if (tryGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])) return ref
  }
  return null
}

function isMergedInto(repoRoot, headSha, baseRef) {
  if (!headSha || !baseRef) return false
  try {
    execFileSync('git', ['-C', repoRoot, 'merge-base', '--is-ancestor', headSha, baseRef], {
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    return true
  } catch {
    return false
  }
}

export function gcWorktrees({
  repoRoot = defaultRepoRoot,
  apply = false,
  baseRef = null,
  now = Date.now(),
  graceMs = DEFAULT_GRACE_MS,
  cwd = process.cwd(),
  env = process.env,
} = {}) {
  const root = path.resolve(repoRoot)
  const commonDir = runGit(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const mainRoot = path.resolve(path.dirname(commonDir))
  const resolvedBase = resolveBaseRef(mainRoot, baseRef)
  if (!resolvedBase) throw new Error(`找不到有效基线提交（尝试了 ${baseRef ?? 'origin/main、main、master'}）`)

  const extraProtectedNames = String(env?.NOMI_WORKTREE_GC_PROTECT ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)

  const entries = parseWorktreePorcelain(runGit(mainRoot, ['worktree', 'list', '--porcelain']))
  const plan = []
  let hasStale = false

  for (const entry of entries) {
    const exists = fs.existsSync(entry.path)
    let clean = false
    let active = false
    let merged = false
    if (exists && !entry.bare && !entry.prunable && path.resolve(entry.path) !== mainRoot) {
      const status = tryGit(entry.path, ['status', '--porcelain', '--untracked-files=all'])
      clean = status === ''
      active = detectWorktreeActive(entry.path, { now, graceMs })
      merged = isMergedInto(mainRoot, entry.head, resolvedBase)
    }
    const decision = classifyWorktree(entry, {
      mainRoot,
      cwd,
      exists,
      clean,
      merged,
      active,
      extraProtectedNames,
    })
    if (decision.kind === 'prune-stale') hasStale = true
    plan.push({ path: path.resolve(entry.path), branch: shortBranchName(entry.branch), head: entry.head, decision })
  }

  const removed = []
  const deletedBranches = []
  const errors = []

  if (apply) {
    for (const item of plan) {
      if (item.decision.kind !== 'remove') continue
      try {
        runGit(mainRoot, ['worktree', 'remove', item.path])
        removed.push(item.path)
        if (item.decision.branch && !PROTECTED_BRANCHES.includes(item.decision.branch)) {
          try {
            runGit(mainRoot, ['branch', '-d', item.decision.branch])
            deletedBranches.push(item.decision.branch)
          } catch (error) {
            errors.push(`删除已合并分支 ${item.decision.branch} 失败：${String(error?.message ?? error).split('\n')[0]}`)
          }
        }
      } catch (error) {
        errors.push(`移除工作树 ${item.path} 失败：${String(error?.message ?? error).split('\n')[0]}`)
      }
    }
    if (hasStale) {
      try {
        runGit(mainRoot, ['worktree', 'prune'])
      } catch (error) {
        errors.push(`git worktree prune 失败：${String(error?.message ?? error).split('\n')[0]}`)
      }
    }
  }

  return { mode: apply ? 'apply' : 'dry-run', mainRoot, baseRef: resolvedBase, plan, removed, deletedBranches, hasStale, errors }
}

export function parseCliArgs(argv) {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv]
  let apply = false
  let json = false
  let repoRoot = defaultRepoRoot
  let baseRef = null
  let graceMs = DEFAULT_GRACE_MS
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]
    if (token === '--apply') apply = true
    else if (token === '--dry-run') apply = false
    else if (token === '--json') json = true
    else if (token === '--repo') {
      repoRoot = args[i + 1]
      if (!repoRoot || repoRoot.startsWith('-')) throw new Error('--repo 需要仓库路径')
      i += 1
    } else if (token === '--base') {
      baseRef = args[i + 1]
      if (!baseRef || baseRef.startsWith('-')) throw new Error('--base 需要基线引用名')
      i += 1
    } else if (token === '--grace-minutes') {
      const minutes = Number(args[i + 1])
      if (!Number.isFinite(minutes) || minutes < 0) throw new Error('--grace-minutes 需要非负数字')
      graceMs = minutes * 60 * 1000
      i += 1
    } else {
      throw new Error(`不支持的参数：${token}`)
    }
  }
  return { apply, json, repoRoot, baseRef, graceMs }
}

function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseCliArgs(argv)
    const report = gcWorktrees(opts)
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      const candidates = report.plan.filter((item) => item.decision.kind === 'remove')
      const stale = report.plan.filter((item) => item.decision.kind === 'prune-stale')
      const kept = report.plan.filter((item) => item.decision.kind === 'skip')
      console.log(`worktree-gc (${report.mode}, base=${report.baseRef}): 总计 ${report.plan.length} 棵 · 可回收 ${candidates.length} · 失效登记 ${stale.length} · 保护跳过 ${kept.length}`)
      for (const item of candidates) {
        const prefix = opts.apply ? 'removed' : 'would-remove'
        console.log(`  [${prefix}] ${item.path} (branch=${item.branch}, reason=${item.decision.reason})`)
      }
      for (const item of stale) {
        console.log(`  [${opts.apply ? 'pruned' : 'would-prune'}] ${item.path} (${item.decision.reason})`)
      }
      for (const err of report.errors) console.error(`  ✖ ${err}`)
    }
    return report.errors.length > 0 ? 1 : 0
  } catch (error) {
    console.error(`[worktree-gc] ✖ ${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
