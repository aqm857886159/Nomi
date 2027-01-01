#!/usr/bin/env node
// 开工仍从最新 main 起步。推送时只拦真冲突：云端每一格测的都是和要进的那条分支合好的树，合得出来就照那棵树测，合不出来云端根本不开。
// 两边改了同一个文件但合得出来，不拦（2026-12-27：近 30 天这样拦了 60 次，每次并一次主干、重新排队，云端测的还是同一棵树）。
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { mergeBase } from './lib/baseRevision.mjs'

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

// 历史合并的浪费量具也用同一判据：合得出来，就不用为它并一次主干。
export function baseComparison(head, main, cwd = process.cwd()) {
  if (mergeBase(cwd, head, main) === main) return { behind: false }
  // 只在对象库里合一遍，不动索引或工作树。冲突时退出 1，树号后面跟着冲突的文件。
  try {
    return { behind: true, tree: git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', head, main], cwd).split('\0')[0] }
  } catch (error) {
    if (error.status === 1) return { behind: true, conflicts: error.stdout.split('\0').slice(1).filter(Boolean) }
    throw error
  }
}

/**
 * 推送前和谁比：从某条发版分支长出来的，和那条的头比；别的都和 main 比。
 * 长出来 = 和它的共同祖先不在 main 里，而且 HEAD 带着的 main 它都有。后半句留给把发版分支并回 main 的那种分支：它要进的是 main。
 */
function freshComparison(head, cwd) {
  const meet = (a, b) => mergeBase(cwd, a, b)
  const releases = git(['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/release'], cwd).split('\n').filter(Boolean)
  let base = 'origin/main'
  let shared = meet(head, base)
  for (const release of releases) {
    const at = meet(head, release)
    // 共同祖先严格走在前面：它不在 main 里，main 那边的它又都包着。好几条都算时，取最近的那条。
    if (at !== shared && meet(shared, at) === shared) [base, shared] = [release, at]
  }
  return { base, shared }
}

function hasRef(cwd, ref) {
  try { git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd); return true } catch { return false }
}

export function freshBaseRef(head = 'HEAD', cwd = process.cwd()) {
  return freshComparison(head, cwd).base
}

// 请求要和谁比，只在这里定；算改了哪些文件、查合不合得出来都用它给的这一个。
// 目标是 main 时用本机 origin/main：请求记的那个提交号要到下一次推送才更新，拿它比，主线的改动会全算到这份请求头上，
// 和现在的主线合不上也查不出来。目标不是 main、或本机没有 origin/main，才用请求记的。
export function comparisonTarget(cwd, request) {
  if (request?.baseRefName === 'main' && hasRef(cwd, 'origin/main')) return 'origin/main'
  return request?.baseRefOid
}

// 已有请求以 GitHub 的目标为准。只有尚无目标时才沿用本地发版分支识别。
export function prMergeBase(cwd, head, target) {
  return target ? mergeBase(cwd, head, target) : freshComparison(head, cwd).shared
}

export function checkFreshBase(cwd = process.cwd(), base = freshBaseRef('HEAD', cwd)) {
  const tip = git(['rev-parse', '--verify', `${base}^{commit}`], cwd)
  const result = { base, ...baseComparison('HEAD', tip, cwd) }
  if (result.conflicts) {
    const more = result.conflicts.length > 8 ? ` 等 ${result.conflicts.length} 个` : ''
    throw new Error(`和 ${base} 合并有冲突：${result.conflicts.slice(0, 8).join('、')}${more}。请 git fetch origin && git merge ${base}，解决冲突后重试。`)
  }
  const hours = (Date.now() / 1000 - Number(git(['log', '-1', '--format=%ct', tip], cwd))) / 3600
  if (hours > 24 && base.startsWith('origin/')) console.warn(`本地 ${base} 已有 ${Math.round(hours)} 小时，若很久没 fetch 请先 git fetch origin ${base.slice('origin/'.length)}。`)
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.CI === 'true') console.log('新鲜基线闸：CI 已检出目标树，跳过')
  else {
    try {
      const result = checkFreshBase()
      console.log('✅ 新鲜基线闸：' + `和 ${result.base} 比，${result.behind ? '落后但合得出来' : '已全部包含'}`)
    } catch (error) {
      console.error('❌ 新鲜基线闸：', error.message, '请确认已 git fetch origin，Git ≥ 2.38。')
      process.exitCode = 1
    }
  }
}
