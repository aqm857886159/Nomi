#!/usr/bin/env node
// 开工仍从最新 main 起步。推送时只拦同改文件或合并冲突，CI 始终验证合并树。
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { gitPaths } from './lib/gitPaths.mjs'

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

// 历史合并的浪费量具也用同一判据。--no-renames 让改名前后的路径都参与交集。
export function baseComparison(head, main, cwd = process.cwd()) {
  const base = git(['merge-base', head, main], cwd)
  if (base === main) return { behind: false }
  const paths = ref => gitPaths(['diff', '--name-only', '--no-renames', base, ref, '--'], { cwd })
  const ours = new Set(paths(head))
  const overlap = paths(main).filter(file => ours.has(file))
  if (overlap.length) return { behind: true, overlap }
  // 不同路径也可能冲突（文件与同名目录、目录重命名）。只在对象库生成树，不动索引或工作树。
  try {
    return { behind: true, tree: git(['merge-tree', '--write-tree', head, main], cwd).split('\n')[0] }
  } catch (error) {
    if (error.status === 1) return { behind: true, conflict: true }
    throw error
  }
}

export function checkFreshBase(cwd = process.cwd()) {
  const main = git(['rev-parse', '--verify', 'origin/main^{commit}'], cwd)
  const result = baseComparison('HEAD', main, cwd)
  if (result.overlap || result.conflict) {
    const reason = result.conflict ? '合并有冲突' : '双方同改：' + result.overlap.slice(0, 8).join('、')
    throw new Error(`${reason}。请 git fetch origin main && git merge origin/main，解决冲突后重试。`)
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
      console.log('✅ 新鲜基线闸：' + (result.behind ? '落后但无同改文件或冲突' : '已包含 origin/main'))
    } catch (error) {
      console.error('❌ 新鲜基线闸：', error.message, '请确认已 git fetch origin main，Git ≥ 2.38。')
      process.exitCode = 1
    }
  }
}
