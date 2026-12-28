#!/usr/bin/env node
// 开工仍从最新 main 起步。推送时只拦真冲突：云端每一格测的都是和主干合好的那棵树，合得出来就照那棵树测，合不出来云端根本不开。
// 两边改了同一个文件但合得出来，不拦（2026-12-27：近 30 天这样拦了 60 次，每次并一次主干、重新排队，云端测的还是同一棵树）。
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

// 历史合并的浪费量具也用同一判据：合得出来，就不用为它并一次主干。
export function baseComparison(head, main, cwd = process.cwd()) {
  if (git(['merge-base', head, main], cwd) === main) return { behind: false }
  // 只在对象库里合一遍，不动索引或工作树。冲突时退出 1，树号后面跟着冲突的文件。
  try {
    return { behind: true, tree: git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', head, main], cwd).split('\0')[0] }
  } catch (error) {
    if (error.status === 1) return { behind: true, conflicts: error.stdout.split('\0').slice(1).filter(Boolean) }
    throw error
  }
}

export function checkFreshBase(cwd = process.cwd()) {
  const main = git(['rev-parse', '--verify', 'origin/main^{commit}'], cwd)
  const result = baseComparison('HEAD', main, cwd)
  if (result.conflicts) {
    const more = result.conflicts.length > 8 ? ` 等 ${result.conflicts.length} 个` : ''
    throw new Error(`合并有冲突：${result.conflicts.slice(0, 8).join('、')}${more}。请 git fetch origin main && git merge origin/main，解决冲突后重试。`)
  }
  const hours = (Date.now() / 1000 - Number(git(['log', '-1', '--format=%ct', main], cwd))) / 3600
  if (hours > 24) console.warn(`本地 origin/main 已有 ${Math.round(hours)} 小时，若很久没 fetch 请先 git fetch origin main。`)
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.CI === 'true') console.log('新鲜基线闸：CI 已检出目标树，跳过')
  else {
    try {
      const result = checkFreshBase()
      console.log('✅ 新鲜基线闸：' + (result.behind ? '落后但合得出来' : '已包含 origin/main'))
    } catch (error) {
      console.error('❌ 新鲜基线闸：', error.message, '请确认已 git fetch origin main，Git ≥ 2.38。')
      process.exitCode = 1
    }
  }
}
