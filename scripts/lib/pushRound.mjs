import { checkFreshBase } from '../check-fresh-base.mjs'
import { parseGitHubRepository } from '../git-delivery.mjs'
import { execGhReadSync } from './transientRetry.mjs'

/** git push 钩子的 stdin：每行 `<local ref> <local sha> <remote ref> <remote sha>`。 */
export function parsePushRefs(text) {
  return String(text || '').split('\n').map((line) => line.trim().split(/\s+/)).filter((parts) => parts.length >= 4)
    .map(([localRef, localSha, remoteRef, remoteSha]) => ({ localRef, localSha, remoteRef, remoteSha }))
}

const ZERO_SHA = /^0+$/

/** 唯一的豁免规则（协调会话 2026-10-08 定）：tag 指向的提交已在 origin/main、CI 跑过，推 tag 不带进新内容。 */
export const TAG_IN_MAIN_NOTICE = 'tag 指向已在 origin/main 的提交，不带新内容，跳过门岗'
const isTagRef = (ref) => ref.remoteRef.startsWith('refs/tags/')

/**
 * 这次推送要不要判。依据是「远端 ref + 本地 SHA」，不看 localRef 的写法（`HEAD:refs/heads/x` 的 localRef 就是 HEAD）：
 *   · 本地 SHA 为零 = 删除 → 跳过（没有新内容）；
 *   · 具名豁免 TAG_IN_MAIN：只对 refs/tags/*，且本地 SHA 已是 origin/main 的祖先（inMain(sha)）→ 跳过并打印 TAG_IN_MAIN_NOTICE；
 *   · 其余所有非零更新（分支、非 tag 的 ref、不在 main 的 tag）→ 都要判，且 SHA 必须等于当前工作树 HEAD——
 *     门岗跑的是工作树，不一致就阻断（fail-closed），哪怕那个 SHA 在 main 上。
 * 没有任何 ref 行（手动重跑）= 判当前 HEAD。返回 { check, reason?, blocked?, notices? }。
 */
export function pushDecision(refs, headSha, inMain = () => false, options = {}) {
  const live = refs.filter((ref) => !ZERO_SHA.test(ref.localSha))
  if (refs.length > 0 && live.length === 0) return { check: false, reason: '这次只是删除远端 ref，没有新提交' }
  const exempt = live.filter((ref) => isTagRef(ref) && inMain(ref.localSha))
  const toCheck = live.filter((ref) => !exempt.includes(ref))
  if (refs.length > 0 && toCheck.length === 0) return { check: false, reason: TAG_IN_MAIN_NOTICE }
  const elsewhere = toCheck.filter((ref) => ref.localSha !== headSha)
  if (elsewhere.length > 0) {
    return { check: true, blocked: `要推的 ${elsewhere.map((ref) => `${ref.localRef}（${ref.localSha.slice(0, 12)}）`).join('、')} 不是当前工作树的 HEAD（${headSha.slice(0, 12)}），门岗跑的是工作树、查不到要推的东西——先 checkout 要推的提交再推` }
  }
  const branches = new Set(toCheck.filter(ref => ref.remoteRef.startsWith('refs/heads/'))
    .map(ref => ref.remoteRef.slice('refs/heads/'.length)))
  if (branches.size && options.remoteUrl) {
    try {
      checkPushRound(branches, options)
    } catch (error) {
      return { check: true, blocked: error.message }
    }
  }
  return { check: true }
}

// 只检查非删除的远端分支。手动快检、tag 和本地镜像没有对应的 Actions 运行。
function checkPushRound(branches, {
  remoteUrl, cwd = process.cwd(), checkBase = checkFreshBase,
  read = execGhReadSync, reason = process.env.NOMI_PUSH_SUPERSEDE_REASON, log = console.error,
}) {
  checkBase(cwd)
  let repo
  try { repo = parseGitHubRepository(remoteUrl) } catch {
    log('[pre-push] 非 GitHub 远端，未查询 Quality Gate。')
    return
  }
  for (const branch of branches) {
    // 先查排队再查运行中，不漏掉这期间从 queued 转为 in_progress 的任务。
    for (const status of ['queued', 'in_progress']) {
      const args = ['run', 'list', '--repo', repo, '--branch', branch, '--workflow', 'quality-gate.yml',
        '--status', status, '--limit', '1', '--json', 'databaseId,status']
      let runs
      try {
        runs = JSON.parse(read(args, { cwd, timeout: 8000, killSignal: 'SIGKILL' }, { attempts: 2 }))
        if (!Array.isArray(runs) || runs.some(run => !run?.databaseId || run.status !== status)) throw new Error('返回格式异常')
      } catch (error) {
        throw new Error(`gh run list 无法确认 ${branch} 在途状态，请核对网络和 gh auth status 后重试。\n${error.message}`, { cause: error })
      }
      if (!runs.length) continue
      const note = `${branch} Quality Gate #${runs[0].databaseId} (${status})`
      if (!reason?.trim()) throw new Error(`${note}，请等本轮结束。确需替换时设置 NOMI_PUSH_SUPERSEDE_REASON="具体原因"。`)
      log(`[pre-push] ${note}，替换原因：${JSON.stringify(reason.trim())}`)
      break
    }
  }
}
