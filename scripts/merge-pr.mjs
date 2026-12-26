#!/usr/bin/env node
// 唯一合并入口（pnpm run merge:pr -- <PR 号> [--repo owner/name] [--dry-run]）：
// 把 fetch → 核对本地扫描代码与 origin/main 一致 → merge-preflight.mjs → 复核检查全绿与 head 未动 → --merge --match-head-commit
// 收成一条 fail-closed 命令，避免过期本地检出或裸 `gh pr merge` 绕过合并树自写源码容量等核验。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { collectRelativeDeps } from '../evals/t-text/scriptClosure.mjs'
import { verifyChecksGreen } from './lib/statusCheckRollup.mjs'
import { execGhReadSync, execGhWriteSync, retryTransientSync } from './lib/transientRetry.mjs'
import { PreflightDataError, repoSlugOfOrigin, runPreflight } from './merge-preflight.mjs'
import { ROUTING_FILE } from './pr-judgement-lib.mjs'

export { verifyChecksGreen }

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const PR_VIEW_FIELDS = 'headRefOid,baseRefName,state,isDraft,mergeStateStatus,statusCheckRollup'

export const DEFAULT_GUARD_ENTRIES = Object.freeze(['scripts/merge-preflight.mjs', 'scripts/merge-pr.mjs'])
export const DEFAULT_GUARD_DATA = Object.freeze([
  ROUTING_FILE,
  'scripts/lib/context-attribution.json',
  'docs/engineering/design-card.md',
])

const realGit = (args, cwd = repoRoot) => execFileSync('git', args, {
  cwd,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
})

const toPosix = (value) => value.split(path.sep).join('/')

/** 逐文件对比本机工作树内容哈希与 origin/main 上的 blob：缺文件、未提交修改、落后/分叉一律拒合。 */
export function checkCheckoutFresh({
  git,
  root,
  ref = 'origin/main',
  entryFiles = DEFAULT_GUARD_ENTRIES,
  dataFiles = DEFAULT_GUARD_DATA,
}) {
  const presentEntries = []
  const missingEntries = []
  for (const entry of entryFiles) {
    const rel = toPosix(entry)
    const abs = path.resolve(root, rel)
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) presentEntries.push(rel)
    else missingEntries.push(rel)
  }
  let closureFiles = []
  if (presentEntries.length > 0) {
    try {
      closureFiles = collectRelativeDeps(root, presentEntries, { allowedRoot: '', onMissing: 'throw' })
    } catch (error) {
      const reason = String(error?.message ?? error).split('\n')[0]
      const drifted = [`${reason}（本机依赖缺失或无法解析）`]
      return {
        ok: false,
        drifted,
        line: `✖ 本机检出与 ${ref} 不一致，拒绝用过期/已改动的合并脚本运行：\n${drifted.map((item) => `  - ${item}`).join('\n')}\n请切到已同步最新 ${ref} 的 worktree 后重跑 pnpm run merge:pr`,
      }
    }
  }
  const files = [...new Set([...missingEntries, ...closureFiles, ...dataFiles.map(toPosix)])].sort()
  const drifted = []
  let version
  try {
    version = SHA_RE.test(ref) ? ref : git(['rev-parse', '--verify', `${ref}^{commit}`]).trim()
    if (!SHA_RE.test(version)) throw new Error('无效闭包基线')
    const available = files.filter(rel => {
      if (fs.lstatSync(path.resolve(root, rel), { throwIfNoEntry: false })?.isFile()) return true
      drifted.push(`${rel}（本机缺失或非普通文件）`)
      return false
    })
    if (available.length) {
      const expected = new Map()
      for (const line of git(['ls-tree', '-z', version, '--', ...available]).split('\0').filter(Boolean)) {
        const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/s.exec(line)
        if (match) expected.set(match[2], match[1])
      }
      const actual = git(['hash-object', '--', ...available]).trim().split('\n')
      if (actual.length !== available.length) throw new Error('本机闭包哈希数不符')
      available.forEach((rel, index) => {
        if (!SHA_RE.test(actual[index]) || expected.get(rel) !== actual[index]) drifted.push(`${rel}（与 ${version} 不一致）`)
      })
    }
  } catch (error) {
    drifted.push(`无法核对闭包：${error.message.split('\n')[0]}`)
  }
  if (drifted.length > 0) {
    return {
      ok: false,
      drifted,
      line: `✖ 本机检出与 ${ref} 不一致，拒绝用过期/已改动的合并脚本运行：\n${drifted.map((item) => `  - ${item}`).join('\n')}\n请切到已同步最新 ${ref} 的 worktree 后重跑 pnpm run merge:pr`,
    }
  }
  return { ok: true, version, drifted: [], files, line: `✅ 本机合并脚本闭包（${files.length} 个文件）与 ${version} 一致` }
}

/** 严格解析 CLI 参数：只允许 <PR 号>、[--repo owner/name]、[--dry-run]，拒绝任何合并策略或绕过参数。 */
export function parseMergePrArgs(argv) {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv]
  let pr = null
  let repo
  let dryRun = false
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]
    if (token === '--dry-run') {
      dryRun = true
    } else if (token === '--repo') {
      if (repo !== undefined) return { ok: false, error: '只接受一个 --repo 参数' }
      const value = args[i + 1]
      if (!value || value.startsWith('-')) return { ok: false, error: '--repo 需要 owner/name 参数' }
      repo = value
      i += 1
    } else if (/^[1-9]\d*$/.test(token)) {
      if (pr !== null) return { ok: false, error: `只接受一个 PR 号，收到重复参数：${token}` }
      pr = token
    } else {
      return { ok: false, error: `不支持的参数：${token}（禁止传 --squash / --rebase / --admin / --auto 等参数）` }
    }
  }
  if (!pr) return { ok: false, error: '需要指定正整数 PR 号' }
  return { ok: true, pr, repo, dryRun }
}

function readPrView(execRead, pr, repoArgs, root) {
  const raw = execRead(['pr', 'view', pr, '--json', PR_VIEW_FIELDS, ...repoArgs], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object') throw new Error('gh pr view 返回非对象 JSON')
  return parsed
}

function checkOpenNonDraft(view, stage) {
  const state = String(view.state ?? '').toUpperCase()
  if (state !== 'OPEN') return `✖ ${stage}：PR 状态是 ${state || '未知'}（仅允许合并 OPEN 状态的 PR）`
  if (view.baseRefName !== 'main') return `✖ ${stage}：目标分支必须是 main`
  if (view.isDraft !== false) return `✖ ${stage}：PR 仍为 draft，拒绝合并`
  if (!SHA_RE.test(String(view.headRefOid ?? ''))) return `✖ ${stage}：PR headRefOid 无效（${String(view.headRefOid ?? '')}）`
  return null
}

/** 对外入口：所有依赖均可注入供单测验证。成功返回 0，阻断/失败返回 1，用法错误返回 2。 */
export function main(argv = process.argv.slice(2), deps = {}) {
  const {
    execRead = execGhReadSync,
    execWrite = execGhWriteSync,
    git = (args) => realGit(args, root),
    root = repoRoot,
    binary, today = new Date().toISOString().slice(0, 10),
    preflight = runPreflight,
    guardEntries = DEFAULT_GUARD_ENTRIES,
    guardData = DEFAULT_GUARD_DATA,
    log = console.log,
    err = console.error,
  } = deps

  const parsed = parseMergePrArgs(argv)
  if (!parsed.ok) {
    err(`用法：pnpm run merge:pr -- <PR 号> [--repo owner/name] [--dry-run]\n✖ ${parsed.error}`)
    return 2
  }
  const { pr, repo, dryRun } = parsed
  // 只允许 origin 指定证据仓。临时本地仓仅供同时注入 gh 读写的离线测试。
  let originUrl
  try {
    originUrl = git(['remote', 'get-url', 'origin']).trim()
  } catch {
    err('✖ 无法确定 origin 对应的仓库，拒绝继续')
    return 1
  }
  const target = repoSlugOfOrigin(originUrl)
  const localTest = execRead !== execGhReadSync && execWrite !== execGhWriteSync
    && (path.isAbsolute(originUrl) || originUrl.startsWith('file://'))
  const conflict = [repo, process.env.GH_REPO].some(value =>
    value && value.toLowerCase().replace(/^github\.com\//, '') !== target?.toLowerCase())
  if ((!target && !localTest) || conflict || (process.env.GH_HOST && process.env.GH_HOST.toLowerCase() !== 'github.com')) {
    err('✖ origin 无法绑定同一 GitHub 仓库，请核对 origin、--repo、GH_REPO 和 GH_HOST')
    return 1
  }
  const repoArgs = target ? ['--repo', target] : []
  const env = target ? { ...process.env, GH_HOST: 'github.com', GH_REPO: target } : process.env
  const read = (args, options) => execRead(args, { ...options, env })

  // Step 1: 刷新 origin/main（显式 refspec 兼容窄/单分支克隆，fail-closed）
  try {
    retryTransientSync(() => git(['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']), { retryTimeouts: true })
  } catch (error) {
    err(`✖ git fetch origin main 失败，拒绝继续：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }

  // Step 2: 拒绝过期或被改动过的本地合并脚本闭包
  let expectedBase
  try {
    expectedBase = git(['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}']).trim()
    if (!SHA_RE.test(expectedBase)) throw new Error('无效提交号')
  } catch (error) {
    err(`✖ 无法固定 origin/main M0：${error.message}`)
    return 1
  }
  const fresh = checkCheckoutFresh({ git, root, ref: expectedBase, entryFiles: guardEntries, dataFiles: guardData })
  if (!fresh.ok) {
    err(`✖ 与 origin/main 不一致（M0=${expectedBase}）\n${fresh.line}`)
    return 1
  }
  log(fresh.line)

  // Step 3: 读取扫描前 PR headRefOid
  let initialView
  try {
    initialView = readPrView(read, pr, repoArgs, root)
  } catch (error) {
    err(`✖ 读取 PR #${pr} 信息失败：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }
  const initialStateError = checkOpenNonDraft(initialView, '扫描前核对')
  if (initialStateError) {
    err(initialStateError)
    return 1
  }
  const initialHeadOid = initialView.headRefOid

  // Step 4: 复用 merge-preflight.mjs 完整扫描（不复制判据逻辑）
  let result
  try {
    result = preflight([pr, ...repoArgs], read, git, root, { expectedBase, expectedHead: initialHeadOid, expectedRepo: target, today, binary })
  } catch (error) {
    if (error instanceof PreflightDataError) {
      err(`✖ ${error.message}——取数不全，拒绝合并`)
      return 1
    }
    err(`✖ merge-preflight 执行异常，拒绝合并：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }
  if (!result || result.code !== 0 || result.blocked !== false) {
    err(`✖ PR #${pr} 未通过 merge-preflight，拒绝合并`)
    return 1
  }
  if (!SHA_RE.test(String(result.headSha ?? '')) || result.headSha !== initialHeadOid) {
    err(`✖ PR #${pr} head 在扫描期间变化或无效（扫描前 ${initialHeadOid.slice(0, 12)}，扫描得 ${String(result.headSha ?? 'null').slice(0, 12)}），拒绝合并`)
    return 1
  }
  if (result.baseSha !== expectedBase || result.verifiedBase !== expectedBase || result.today !== today
    || !SHA_RE.test(result.forkSha) || !SHA_RE.test(result.treeOid)) {
    err(`✖ 缺少有效基线或扫描证据不符，M0=${expectedBase} M1=${result.baseSha ?? '未取得'}，拒绝合并`)
    return 1
  }
  const scannedSha = result.headSha

  // Step 5: 合并前一刻复核 PR head 未移动、mergeStateStatus 为 CLEAN、全部检查通过
  let finalView
  try {
    finalView = readPrView(read, pr, repoArgs, root)
  } catch (error) {
    err(`✖ 合并前复核 PR #${pr} 信息失败：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }
  const finalStateError = checkOpenNonDraft(finalView, '合并前复核')
  if (finalStateError) {
    err(finalStateError)
    return 1
  }
  if (finalView.headRefOid !== scannedSha) {
    err(`✖ PR #${pr} head 在扫描与合并之间发生了变动（已扫描 ${scannedSha.slice(0, 12)}，当前 ${finalView.headRefOid.slice(0, 12)}），请重跑 pnpm run merge:pr -- ${pr}`)
    return 1
  }
  const mergeState = String(finalView.mergeStateStatus ?? '').toUpperCase()
  if (mergeState !== 'CLEAN') {
    err(`✖ PR #${pr} 当前 mergeStateStatus 是 ${mergeState || 'UNKNOWN'}（仅允许 CLEAN），拒绝合并`)
    return 1
  }
  const checksVerdict = verifyChecksGreen(finalView.statusCheckRollup)
  if (!checksVerdict.ok) {
    err(checksVerdict.line)
    return 1
  }
  log(checksVerdict.line)
  let currentBaseSha
  try {
    if (target && repoSlugOfOrigin(git(['remote', 'get-url', 'origin']))?.toLowerCase() !== target.toLowerCase()) {
      err('✖ 合并前 origin 仓库发生变化，拒绝合并')
      return 1
    }
    const lsRemote = retryTransientSync(() => git(['ls-remote', 'origin', 'refs/heads/main']), { retryTimeouts: true })
    const row = lsRemote.split('\n').find((line) => line.trim().endsWith('\trefs/heads/main'))
    currentBaseSha = row ? row.split('\t')[0].trim() : ''
  } catch (error) {
    err(`✖ 合并前复核 origin/main 失败，拒绝合并：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }
  if (!SHA_RE.test(currentBaseSha)) {
    err(`✖ 合并前复核 origin/main 拿不到有效提交号（收到 ${currentBaseSha || '空'}），拒绝合并`)
    return 1
  }
  if (currentBaseSha !== result.baseSha) {
    err(`✖ origin/main 在扫描与合并之间发生了变动（已扫描基线 ${result.baseSha.slice(0, 12)}，当前 ${currentBaseSha.slice(0, 12)}），请重跑 pnpm run merge:pr -- ${pr}`)
    return 1
  }

  log(`UTC=${today} M0=${expectedBase} M1=${result.baseSha} M2=${currentBaseSha} F=${result.forkSha} H=${scannedSha} T=${result.treeOid}`)

  // Step 6: 仅合并已扫描的精确提交 SHA（禁裸 merge、禁 squash、禁 admin）
  const mergeArgs = ['pr', 'merge', pr, '--merge', '--match-head-commit', scannedSha, ...repoArgs]
  if (dryRun) {
    log(`DRY-RUN: gh ${mergeArgs.join(' ')}`)
    return 0
  }
  execWrite(mergeArgs, { cwd: root, stdio: 'inherit', env })
  log(`✅ 已合并 PR #${pr}（精确提交 ${scannedSha}）`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
