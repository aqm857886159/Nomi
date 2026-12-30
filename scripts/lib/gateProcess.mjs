import { processTreeSpawnOptions } from './processTree.mjs'
import { TYPECHECK_STARTED } from './typecheckProjects.mjs'

/** 整个钩子的硬超时：超过就终止所有仍在跑的子进程，没跑完的门一样记「没跑完」，不会无限挂住。 */
export const HOOK_TIMEOUT_MS = 600_000

export function gateSpawnOptions(cwd, env, queued) {
  // env 里值为 undefined 的键 = 从子进程环境里删掉（如 NODE_TEST_CONTEXT：外层 node --test 设了它，子进程里的 node --test 就不真跑，假绿）
  const childEnv = { ...process.env, ...env }
  for (const [key, value] of Object.entries(childEnv)) if (value === undefined) delete childEnv[key]
  // git 跑钩子时会导出 GIT_DIR / GIT_INDEX_FILE 等（worktree 里指向真仓库）。子进程里的测试在临时目录 git init / git config，
  // 继承了它们就落到真仓库上：2026-10-10 推送时 check-vocabularies.node-test.mjs 的 `git init` 把真仓库重初始化成 core.bare=true、
  // `git config user.name Test` 写进真仓库配置，所有 worktree 一起失效。门岗与测试都按 cwd 找仓库，一律不继承 GIT_*。
  for (const key of Object.keys(childEnv)) if (/^GIT_/.test(key)) delete childEnv[key]
  const stdio = ['ignore', 'pipe', 'pipe']
  if (queued) stdio.push('ipc')
  return { cwd, env: childEnv, stdio, ...processTreeSpawnOptions() }
}

// 类型检查先在独立进程里等工作树共享的名额，收到开跑通知才计单门预算。整体期限仍由 runWithDeadline 守住。
export function gateTimer(child, queued, timeoutMs, expire) {
  let timer
  const arm = (limit) => {
    const started = Date.now()
    timer = setTimeout(() => {
      timer = null
      expire(Date.now() - started, limit)
    }, limit)
  }
  arm(queued ? HOOK_TIMEOUT_MS : timeoutMs)
  if (queued) child.once('message', (kind) => {
    if (kind !== TYPECHECK_STARTED || !timer) return
    clearTimeout(timer)
    arm(timeoutMs)
  })
  return () => { clearTimeout(timer); timer = null }
}
