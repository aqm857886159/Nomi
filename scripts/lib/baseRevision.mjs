// 「这次改动从主线哪里分出来」「那时的那份登记是什么」只在这里读。读不到就抛，不给空：
// 给了空，拿它比的检查就会说「没有新增」「没有变多」，坏了也照样放行。
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { gitPaths } from './gitPaths.mjs'

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

// 交叉合并可能有多个最佳祖先。固定头在前，取 Git 返回的一个，不能让 diff --merge-base 自己选（会直接失败）。
export function mergeBase(cwd, head, target) {
  try {
    return git(cwd, ['merge-base', '--', head, target]).trim()
  } catch {
    throw new Error(`找不到 ${head} 和 ${target} 的共同祖先，请先 git fetch origin 再试`)
  }
}

export const isGitHubCommit = (sha) => typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) && !/^0+$/.test(sha)

// CI 和签字工具从可信版本调用，在被审仓库中执行，只接受 GitHub 提供的完整提交号。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const refs = process.argv.slice(2)
  if (refs.length !== 2 || !refs.every(isGitHubCommit)) throw new Error('需要 PR 头和目标分支的两个完整提交号')
  console.log(mergeBase(process.cwd(), refs[0], refs[1]))
}

/** 比对的起点：云端给的那个提交（`given` 里第一个有值的），没给就用和 origin/main 的分叉点。 */
export function baseRevision(cwd, ...given) {
  const ref = given.map((value) => value?.trim()).find((value) => value && !/^0+$/.test(value))
  try {
    return ref ? git(cwd, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim() : mergeBase(cwd, 'HEAD', 'origin/main')
  } catch {
    throw new Error(ref ? `读不到比对用的提交 ${ref}` : '读不到和主线的分叉点，这次什么也比不了：先 git fetch origin main 再跑')
  }
}

/** 某个提交上的一份 JSON。那时还没有这个文件，给 null；别的读不到都抛。 */
export function jsonAtRevision(cwd, rev, file) {
  return gitPaths(['ls-tree', '--name-only', rev, '--', file], { cwd }).length ? JSON.parse(git(cwd, ['show', `${rev}:${file}`])) : null
}
