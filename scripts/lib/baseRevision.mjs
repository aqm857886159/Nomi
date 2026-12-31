// 「这次改动从主线哪里分出来」「那时的那份登记是什么」只在这里读。读不到就抛，不给空：
// 给了空，拿它比的检查就会说「没有新增」「没有变多」，坏了也照样放行。
import { execFileSync } from 'node:child_process'
import { gitPaths } from './gitPaths.mjs'

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

/** 比对的起点：云端给的那个提交（`given` 里第一个有值的），没给就用和 origin/main 的分叉点。 */
export function baseRevision(cwd, ...given) {
  const ref = given.map((value) => value?.trim()).find((value) => value && !/^0+$/.test(value))
  try {
    return git(cwd, ref ? ['rev-parse', '--verify', `${ref}^{commit}`] : ['merge-base', 'HEAD', 'origin/main']).trim()
  } catch {
    throw new Error(ref ? `读不到比对用的提交 ${ref}` : '读不到和主线的分叉点，这次什么也比不了：先 git fetch origin main 再跑')
  }
}

/** 某个提交上的一份 JSON。那时还没有这个文件，给 null；别的读不到都抛。 */
export function jsonAtRevision(cwd, rev, file) {
  return gitPaths(['ls-tree', '--name-only', rev, '--', file], { cwd }).length ? JSON.parse(git(cwd, ['show', `${rev}:${file}`])) : null
}
