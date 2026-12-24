#!/usr/bin/env node
// 唯一合并入口（pnpm run merge:pr -- <PR 号> [--repo owner/name] [--dry-run]）：
// 把 fetch → 核对本地扫描代码与 origin/main 一致 → merge-preflight.mjs → 复核检查全绿与 head 未动 → --merge --match-head-commit
// 收成一条 fail-closed 命令，避免过期本地检出或裸 `gh pr merge` 绕过合并树自写源码容量等核验。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { collectRelativeDeps } from '../evals/t-text/scriptClosure.mjs'
import { PR_BODY_CHECK_NAME, PR_BODY_WORKFLOW_NAME, isPrBodyCheckEntry, prBodyCheckVerdict } from './lib/prBodyCheck.mjs'
import { execGhReadSync, execGhWriteSync, retryTransientSync } from './lib/transientRetry.mjs'
import { PreflightDataError, runPreflight } from './merge-preflight.mjs'
import { ROUTING_FILE } from './pr-judgement-lib.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHA_RE = /^[0-9a-f]{40,64}$/
const PR_VIEW_FIELDS = 'headRefOid,state,isDraft,mergeStateStatus,statusCheckRollup'
const SUCCESS_CONCLUSIONS = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL'])
const PENDING_STATUS_STATES = new Set(['PENDING', 'EXPECTED'])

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
  for (const rel of files) {
    const abs = path.resolve(root, rel)
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      drifted.push(`${rel}（本机缺失）`)
      continue
    }
    let expectedOid
    try {
      expectedOid = git(['rev-parse', '--verify', `${ref}:${rel}`]).trim()
    } catch {
      drifted.push(`${rel}（${ref} 上不存在）`)
      continue
    }
    let actualOid
    try {
      actualOid = git(['hash-object', '--', abs]).trim()
    } catch {
      drifted.push(`${rel}（无法计算本机哈希）`)
      continue
    }
    if (expectedOid !== actualOid) {
      drifted.push(`${rel}（与 ${ref} 不一致：local ${actualOid.slice(0, 9)} ≠ ${ref} ${expectedOid.slice(0, 9)}）`)
    }
  }
  if (drifted.length > 0) {
    return {
      ok: false,
      drifted,
      line: `✖ 本机检出与 ${ref} 不一致，拒绝用过期/已改动的合并脚本运行：\n${drifted.map((item) => `  - ${item}`).join('\n')}\n请切到已同步最新 ${ref} 的 worktree 后重跑 pnpm run merge:pr`,
    }
  }
  return { ok: true, drifted: [], files, line: `✅ 本机合并脚本闭包（${files.length} 个文件）与 ${ref} 一致` }
}

const checkTimestamp = (value) => {
  const ms = Date.parse(value ?? '')
  return Number.isFinite(ms) ? ms : 0
}

const ACTIONS_RUN_PATH_RE = /^\/([^/]+\/[^/]+)\/actions\/runs\/([1-9]\d*)(?:\/|$)/

/** 从 GitHub Actions detailsUrl 解析 `{ repo, runId }`（BigInt）；缺失、非 https://github.com 或无法解析一律返回 null。 */
function extractActionsRunInfo(detailsUrl) {
  if (typeof detailsUrl !== 'string' || !detailsUrl.trim()) return null
  let parsed
  try {
    parsed = new URL(detailsUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com' || parsed.username || parsed.password) {
    return null
  }
  const match = ACTIONS_RUN_PATH_RE.exec(parsed.pathname)
  if (!match) return null
  return {
    repo: match[1].toLowerCase(),
    runId: BigInt(match[2]),
  }
}

function isCheckGroupPassing(entries, { strictSuccess = false } = {}) {
  const isGreen = strictSuccess
    ? (entry) => String(entry.conclusion ?? '').toUpperCase() === 'SUCCESS'
    : (entry) => SUCCESS_CONCLUSIONS.has(String(entry.conclusion ?? '').toUpperCase())
  if (entries.some((entry) => String(entry.status ?? '').toUpperCase() !== 'COMPLETED')) return false
  if (entries.length === 1) return isGreen(entries[0])
  const scored = entries.map((entry) => ({ entry, ts: checkTimestamp(entry.completedAt) || checkTimestamp(entry.startedAt) }))
  if (scored.some((item) => item.ts === 0)) return scored.every((item) => isGreen(item.entry))
  const maxTs = Math.max(...scored.map((item) => item.ts))
  return scored.filter((item) => item.ts === maxTs).every((item) => isGreen(item.entry))
}

/**
 * 找出每个 `(repo, workflowName)` 中已全部完成、无失败、且其 `Quality Gate` 检查结论严格为 `SUCCESS` 的最大数字 runId。
 * 仅用于判定同 commit 同 workflow 的旧一轮 `CANCELLED` 条目是否已被严格更新的一轮取代；其余结论与在跑条目绝不忽略。
 */
function findMaxGreenQualityGateRunIds(validEntries) {
  const runsByWorkflow = new Map()
  for (const entry of validEntries) {
    if (entry.__typename === 'StatusContext') continue
    const workflow = String(entry.workflowName ?? '').trim()
    if (!workflow) continue
    const runInfo = extractActionsRunInfo(entry.detailsUrl)
    if (!runInfo) continue
    const wfKey = `${runInfo.repo}::${workflow}`
    if (!runsByWorkflow.has(wfKey)) runsByWorkflow.set(wfKey, new Map())
    const runMap = runsByWorkflow.get(wfKey)
    if (!runMap.has(runInfo.runId)) runMap.set(runInfo.runId, [])
    runMap.get(runInfo.runId).push(entry)
  }

  const maxGreenRunId = new Map()
  for (const [wfKey, runMap] of runsByWorkflow.entries()) {
    for (const [runId, entries] of runMap.entries()) {
      const byName = new Map()
      for (const entry of entries) {
        const name = String(entry.name ?? '').trim() || '(unnamed)'
        if (!byName.has(name)) byName.set(name, [])
        byName.get(name).push(entry)
      }
      const gateEntries = byName.get('Quality Gate')
      if (!gateEntries || !isCheckGroupPassing(gateEntries, { strictSuccess: true })) continue
      if (![...byName.values()].every((group) => isCheckGroupPassing(group))) continue
      const current = maxGreenRunId.get(wfKey)
      if (current === undefined || runId > current) maxGreenRunId.set(wfKey, runId)
    }
  }
  return maxGreenRunId
}

/** 校验 head 上所有检查均已完成且非失败 / 非取消；空列表或非数组一律 fail-closed。 */
export function verifyChecksGreen(rollup) {
  if (!Array.isArray(rollup)) {
    return { ok: false, pending: [], failed: [], line: '✖ 无法读取 PR 检查列表（statusCheckRollup 缺失或不是数组）' }
  }
  if (rollup.length === 0) {
    return { ok: false, pending: [], failed: [], line: '✖ PR 当前 head 没有任何检查记录（statusCheckRollup 为空），拒绝合并' }
  }
  const validEntries = rollup.filter((entry) => entry && typeof entry === 'object')
  const maxGreenRunIds = findMaxGreenQualityGateRunIds(validEntries)
  const isSupersededCancelled = (entry) => {
    if (entry.__typename === 'StatusContext') return false
    if (String(entry.status ?? '').toUpperCase() !== 'COMPLETED') return false
    if (String(entry.conclusion ?? '').toUpperCase() !== 'CANCELLED') return false
    const workflow = String(entry.workflowName ?? '').trim()
    if (!workflow) return false
    const runInfo = extractActionsRunInfo(entry.detailsUrl)
    if (!runInfo) return false
    const newerRunId = maxGreenRunIds.get(`${runInfo.repo}::${workflow}`)
    return newerRunId !== undefined && newerRunId > runInfo.runId
  }

  const byKey = new Map()
  let superseded = 0
  for (const entry of validEntries) {
    if (isPrBodyCheckEntry(entry)) continue
    if (isSupersededCancelled(entry)) {
      superseded += 1
      continue
    }
    const isStatus = entry.__typename === 'StatusContext'
    const name = String(isStatus ? entry.context ?? '' : entry.name ?? '').trim() || '(unnamed)'
    const workflow = isStatus ? '' : String(entry.workflowName ?? '')
    const runInfo = isStatus ? null : extractActionsRunInfo(entry.detailsUrl)
    const isCancelledCheck = !isStatus
      && String(entry.status ?? '').toUpperCase() === 'COMPLETED'
      && String(entry.conclusion ?? '').toUpperCase() === 'CANCELLED'
    const key = isStatus
      ? `status:${name}`
      : runInfo
        ? `check:${workflow}::${name}::run:${runInfo.repo}:${runInfo.runId}`
        : isCancelledCheck
          ? `check:${workflow}::${name}::cancelled-unidentifiable`
          : `check:${workflow}::${name}`
    const label = !isStatus && workflow ? `${workflow} / ${name}` : name
    if (!byKey.has(key)) byKey.set(key, { label, runs: [] })
    byKey.get(key).runs.push(entry)
  }
  const prBodyLabel = `${PR_BODY_WORKFLOW_NAME} / ${PR_BODY_CHECK_NAME}`
  // PR Body 允许同 commit 随正文编辑反复重跑，唯一判据归 scripts/lib/prBodyCheck.mjs；缺失时由 merge-preflight 拦截，此处不拦无 PR Body 的旧夹具。
  const prBodyVerdict = prBodyCheckVerdict(validEntries)
  const hasPrBody = prBodyVerdict.state !== 'missing'
  if (byKey.size === 0 && !hasPrBody) {
    return { ok: false, pending: [], failed: [], line: '✖ PR 检查列表没有有效条目，拒绝合并' }
  }
  const isEntryGreen = (entry) => entry.__typename === 'StatusContext'
    ? String(entry.state ?? '').toUpperCase() === 'SUCCESS'
    : SUCCESS_CONCLUSIONS.has(String(entry.conclusion ?? '').toUpperCase())
  const statusOf = (entry) => entry.__typename === 'StatusContext'
    ? (String(entry.state ?? '').toUpperCase() || 'UNKNOWN')
    : (String(entry.conclusion ?? '').toUpperCase() || 'UNKNOWN')
  const pending = []
  const failed = []
  for (const { label, runs } of byKey.values()) {
    const isPending = (entry) => entry.__typename === 'StatusContext'
      ? PENDING_STATUS_STATES.has(String(entry.state ?? '').toUpperCase())
      : String(entry.status ?? '').toUpperCase() !== 'COMPLETED'
    if (runs.some(isPending)) {
      pending.push(label)
      continue
    }
    if (runs.length === 1) {
      if (!isEntryGreen(runs[0])) failed.push(`${label} (${statusOf(runs[0])})`)
      continue
    }
    const scored = runs.map((entry) => ({ entry, ts: checkTimestamp(entry.completedAt) || checkTimestamp(entry.startedAt) }))
    // 同名重跑中若有缺失时间戳，无法可靠判定先后 → 任一失败即 fail-closed
    if (scored.some((item) => item.ts === 0)) {
      const bad = scored.find((item) => !isEntryGreen(item.entry))
      if (bad) failed.push(`${label} (${statusOf(bad.entry)})`)
      continue
    }
    const maxTs = Math.max(...scored.map((item) => item.ts))
    const latestRuns = scored.filter((item) => item.ts === maxTs)
    const bad = latestRuns.find((item) => !isEntryGreen(item.entry))
    if (bad) failed.push(`${label} (${statusOf(bad.entry)})`)
  }
  if (hasPrBody) {
    if (prBodyVerdict.state === 'pending') pending.push(prBodyLabel)
    else if (prBodyVerdict.state === 'failure') failed.push(`${prBodyLabel} (${prBodyVerdict.conclusion || 'UNKNOWN'})`)
  }
  const totalChecks = byKey.size + (hasPrBody ? 1 : 0)
  if (pending.length > 0 || failed.length > 0) {
    const parts = []
    if (pending.length > 0) parts.push(`仍在跑：${pending.join('、')}`)
    if (failed.length > 0) parts.push(`未通过：${failed.join('、')}`)
    return { ok: false, pending, failed, line: `✖ PR 当前 head 检查未全部通过（${parts.join('；')}）` }
  }
  const suffix = superseded > 0 ? `（已忽略被更新一轮 Quality Gate 成功取代的 ${superseded} 条 CANCELLED 记录）` : ''
  return { ok: true, pending: [], failed: [], superseded, line: `✅ PR 当前 head 全部 ${totalChecks} 项检查均已完成且通过${suffix}` }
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
  if (view.isDraft === true) return `✖ ${stage}：PR 仍为 draft，拒绝合并`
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
  const repoArgs = repo ? ['--repo', repo] : []

  // Step 1: 刷新 origin/main（显式 refspec 兼容窄/单分支克隆，fail-closed）
  try {
    retryTransientSync(() => git(['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']), { retryTimeouts: true })
  } catch (error) {
    err(`✖ git fetch origin main 失败，拒绝继续：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }

  // Step 2: 拒绝过期或被改动过的本地合并脚本闭包
  const fresh = checkCheckoutFresh({ git, root, ref: 'origin/main', entryFiles: guardEntries, dataFiles: guardData })
  if (!fresh.ok) {
    err(fresh.line)
    return 1
  }
  log(fresh.line)

  // Step 3: 读取扫描前 PR headRefOid
  let initialView
  try {
    initialView = readPrView(execRead, pr, repoArgs, root)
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
    result = preflight([pr, ...repoArgs], execRead, git, root)
  } catch (error) {
    if (error instanceof PreflightDataError) {
      err(`✖ ${error.message}——取数不全，拒绝合并`)
      return 1
    }
    err(`✖ merge-preflight 执行异常，拒绝合并：${String(error?.message ?? error).split('\n')[0]}`)
    return 1
  }
  if (!result || result.code !== 0 || result.blocked) {
    err(`✖ PR #${pr} 未通过 merge-preflight，拒绝合并`)
    return 1
  }
  if (!SHA_RE.test(String(result.headSha ?? '')) || result.headSha !== initialHeadOid) {
    err(`✖ PR #${pr} head 在扫描期间变化或无效（扫描前 ${initialHeadOid.slice(0, 12)}，扫描得 ${String(result.headSha ?? 'null').slice(0, 12)}），拒绝合并`)
    return 1
  }
  const scannedSha = result.headSha

  // Step 5: 合并前一刻复核 PR head 未移动、mergeStateStatus 为 CLEAN、全部检查通过
  let finalView
  try {
    finalView = readPrView(execRead, pr, repoArgs, root)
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

  // Step 6: 仅合并已扫描的精确提交 SHA（禁裸 merge、禁 squash、禁 admin）
  const mergeArgs = ['pr', 'merge', pr, '--merge', '--match-head-commit', scannedSha, ...repoArgs]
  if (dryRun) {
    log(`DRY-RUN: gh ${mergeArgs.join(' ')}`)
    return 0
  }
  execWrite(mergeArgs, { cwd: root, stdio: 'inherit' })
  log(`✅ 已合并 PR #${pr}（精确提交 ${scannedSha}）`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
