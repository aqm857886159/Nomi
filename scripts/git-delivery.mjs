import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import {
  BOARD_DEBT_OVERDUE_DAYS,
  formatBoardDebtReport,
  listBoardManifests,
  summarizeBoardDebt,
} from './check-board-parity.mjs'
import { baseComparison } from './check-fresh-base.mjs'
import { writeFileAtomicSync } from './lib/atomicFile.mjs'
import { DeliveryError, gitOutput, gitStatus } from './lib/deliveryGit.mjs'
import { mainPushChecks } from './ci/mainBatchBase.mjs'
import { collectEvidence, firstParentRange, validateReceipt } from './lib/batchMergedEvidence.mjs'
import { killProcessTree, processTreeSpawnOptions } from './lib/processTree.mjs'
import { retryTransient } from './lib/transientRetry.mjs'

export { DeliveryError } from './lib/deliveryGit.mjs'
export { evaluateRequiredChecks, mergedCheckRequirement, REQUIRED_MERGED_CHECKS } from './lib/batchMergedEvidence.mjs'

export const DEFAULT_FETCH_TIMEOUT_MS = 45_000
export const DEFAULT_CI_EVIDENCE_TIMEOUT_MS = 30 * 60_000
export const DEFAULT_CI_POLL_INTERVAL_MS = 10_000
const MAX_TRANSPORT_OUTPUT_CHARS = 256 * 1024
const SHA_PATTERN = /^[0-9a-f]{40}$/i

function boundedAppend(current, chunk) {
  const combined = `${current}${chunk}`
  return combined.length <= MAX_TRANSPORT_OUTPUT_CHARS ? combined : combined.slice(-MAX_TRANSPORT_OUTPUT_CHARS)
}

export function runBoundedCommand(
  command,
  args,
  { cwd = process.cwd(), env = process.env, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, spawnProcess = spawn } = {},
) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new DeliveryError('invalid_timeout', `Transport timeout must be positive; received ${timeoutMs}`)
  }

  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, args, {
      cwd,
      env,
      ...processTreeSpawnOptions(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let spawnError = null
    let timedOut = false
    let forceKillTimer = null

    child.stdout?.on('data', (chunk) => {
      stdout = boundedAppend(stdout, chunk)
    })
    child.stderr?.on('data', (chunk) => {
      stderr = boundedAppend(stderr, chunk)
    })
    child.once('error', (error) => {
      spawnError = error
    })

    const signalChild = (signal) => {
      try { killProcessTree(child, signal) } catch { /* process already exited */ }
    }

    const timeout = setTimeout(() => {
      timedOut = true
      signalChild('SIGTERM')
      forceKillTimer = setTimeout(() => signalChild('SIGKILL'), 1_000)
      forceKillTimer.unref?.()
    }, timeoutMs)
    timeout.unref?.()

    child.once('close', (exitCode, signal) => {
      clearTimeout(timeout)
      if (forceKillTimer) clearTimeout(forceKillTimer)
      const details = {
        command,
        args,
        cwd,
        timeoutMs,
        exitCode,
        signal,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      }
      if (timedOut) {
        reject(
          new DeliveryError(
            'transport_timeout',
            `Command exceeded ${timeoutMs}ms and was terminated after one attempt`,
            details,
          ),
        )
      } else if (spawnError) {
        reject(new DeliveryError('transport_spawn_failed', spawnError.message, details))
      } else if (exitCode !== 0) {
        reject(
          new DeliveryError(
            'transport_failed',
            `Command failed with exit code ${exitCode}; the runner itself never retries (read-only network callers wrap it in retryTransient)`,
            details,
          ),
        )
      } else {
        resolve(details)
      }
    })
  })
}

export async function fetchRemoteBase({
  cwd = process.cwd(),
  remote = 'origin',
  base = 'main',
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  runCommand = runBoundedCommand,
  retryOptions,
} = {}) {
  const refspec = `refs/heads/${base}:refs/remotes/${remote}/${base}`
  // 只读取远端：网络瞬断走共用重试边界（scripts/lib/transientRetry.mjs）。
  return retryTransient(() => runCommand('git', ['fetch', '--no-tags', remote, refspec], {
    cwd,
    timeoutMs,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }), { retryTimeouts: true, timeoutMs, ...retryOptions })
}

export function classifyIdentity({ headCommit, headTree, remoteCommit, remoteTree }) {
  if (headCommit === remoteCommit) return 'same-commit'
  if (headTree === remoteTree) return 'same-tree-different-commit'
  return 'different-tree'
}

export function inspectDeliveryState({ cwd = process.cwd(), remote = 'origin', base = 'main' } = {}) {
  const repoRoot = gitOutput(cwd, ['rev-parse', '--show-toplevel'])
  const remoteRef = `${remote}/${base}`
  const headCommit = gitOutput(cwd, ['rev-parse', 'HEAD'])
  const headTree = gitOutput(cwd, ['rev-parse', 'HEAD^{tree}'])
  const remoteCommit = gitOutput(cwd, ['rev-parse', remoteRef])
  const remoteTree = gitOutput(cwd, ['rev-parse', `${remoteRef}^{tree}`])
  const branchResult = gitStatus(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const ancestry = gitStatus(cwd, ['merge-base', '--is-ancestor', remoteRef, 'HEAD'])
  if (![0, 1].includes(ancestry.exitCode)) {
    throw new DeliveryError('git_state_failed', `Cannot compare HEAD with ${remoteRef}`, ancestry)
  }
  const commonDir = gitOutput(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const dirtyPaths = gitOutput(cwd, ['status', '--porcelain'])

  return {
    repoRoot,
    commonDir,
    branch: branchResult.exitCode === 0 ? branchResult.stdout : null,
    remote,
    base,
    remoteRef,
    headCommit,
    headTree,
    remoteCommit,
    remoteTree,
    relation: classifyIdentity({ headCommit, headTree, remoteCommit, remoteTree }),
    remoteBaseIsAncestor: ancestry.exitCode === 0,
    clean: dirtyPaths === '',
    dirtyPaths: dirtyPaths ? dirtyPaths.split(/\r?\n/) : [],
  }
}

export function assertPreflightState(state, { protectedBranches = ['main', 'master', state.base] } = {}) {
  if (!state.branch) {
    throw new DeliveryError(
      'detached_preflight',
      'Delivery preflight requires a named task branch, not detached HEAD',
      state,
    )
  }
  if (new Set(protectedBranches).has(state.branch)) {
    throw new DeliveryError('protected_branch', `Delivery work cannot start on protected branch ${state.branch}`, state)
  }
  if (!state.clean) {
    throw new DeliveryError(
      'dirty_worktree',
      `Delivery preflight failed because the worktree is not clean: ${state.dirtyPaths.join(', ')}`,
      {
        ...state,
      },
    )
  }
  if (!state.remoteBaseIsAncestor) {
    let comparison
    try {
      comparison = baseComparison(state.headCommit, state.remoteCommit, state.repoRoot)
    } catch (error) {
      throw new DeliveryError('git_state_failed', `Cannot compare task with ${state.remoteRef}: ${error.message}`, state)
    }
    if (comparison.conflicts) {
      throw new DeliveryError(
        'task_branch_conflict',
        `Task conflicts with ${state.remoteRef}: ${comparison.conflicts.slice(0, 8).join(', ')}`,
        { ...state, conflicts: comparison.conflicts },
      )
    }
    const baselineTree = gitOutput(state.repoRoot, ['rev-parse', `${state.remoteCommit}^{tree}`])
    if (!SHA_PATTERN.test(comparison.tree) || baselineTree !== state.remoteTree) {
      throw new DeliveryError('git_state_failed', `Cannot confirm merged tree against ${state.remoteRef}`, state)
    }
    // 续做只认合到新基准后仍有的改动。陈旧起点、空提交和已经合入的内容都不能算开过工。
    if (comparison.tree !== state.remoteTree) {
      return {
        ...state,
        baselineUpdate: {
          mergeTree: comparison.tree,
          notice: '基准已更新。任务可无冲突合并，分支未改动。旧验收不能代替新基准上的验证。',
        },
      }
    }
    throw new DeliveryError(
      'stale_task_branch',
      `Task branch ${state.branch} does not contain the refreshed remote baseline ${state.remoteRef}`,
      state,
    )
  }
  return state
}

export function assertMergedState(state, { expectedSha, cwd = state.repoRoot } = {}) {
  if (!SHA_PATTERN.test(String(expectedSha || ''))) {
    throw new DeliveryError(
      'invalid_expected_sha',
      'Merged verification requires an explicit full 40-character commit SHA',
    )
  }
  if (!state.clean) {
    throw new DeliveryError('dirty_worktree', 'Merged verification requires a clean worktree', state)
  }
  const expectedCommit = gitStatus(cwd, ['cat-file', '-e', `${expectedSha}^{commit}`])
  if (expectedCommit.exitCode !== 0) {
    throw new DeliveryError(
      'missing_expected_sha',
      `Expected merged commit is not available locally: ${expectedSha}`,
      { ...state, expectedSha, expectedCommit },
    )
  }
  const ancestry = gitStatus(cwd, ['merge-base', '--is-ancestor', expectedSha, state.remoteRef])
  if (![0, 1].includes(ancestry.exitCode)) {
    throw new DeliveryError(
      'git_state_failed',
      `Cannot compare expected merged commit with ${state.remoteRef}`,
      { ...state, expectedSha, ancestry },
    )
  }
  if (ancestry.exitCode !== 0) {
    throw new DeliveryError(
      'expected_sha_not_ancestor',
      `${state.remoteRef} does not contain expected merged commit ${expectedSha}; observed tip ${state.remoteCommit}`,
      { ...state, expectedSha, ancestry },
    )
  }
  return {
    ...state,
    expectedSha,
    verificationRelation: state.remoteCommit === expectedSha ? 'tip' : 'ancestor',
  }
}

export async function preflightDelivery({
  cwd = process.cwd(),
  remote = 'origin',
  base = 'main',
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  fetchRemote = fetchRemoteBase,
} = {}) {
  await fetchRemote({ cwd, remote, base, timeoutMs })
  return assertPreflightState(inspectDeliveryState({ cwd, remote, base }))
}

export function parseGitHubRepository(remoteUrl) {
  const value = String(remoteUrl || '').trim().replace(/\.git$/, '')
  const match = value.match(/^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+)$/i)
  if (!match) {
    throw new DeliveryError('unsupported_remote', `Cannot derive a GitHub repository from remote URL: ${remoteUrl}`)
  }
  return match[1]
}

export async function listCommitCheckRuns({
  repository,
  commitSha,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  runCommand = runBoundedCommand,
  retryOptions,
} = {}) {
  return mainPushChecks(commitSha, async (route) => {
    const response = await retryTransient(() => runCommand(
      'gh',
      ['api', '--method', 'GET', '-H', 'Accept: application/vnd.github+json', `/repos/${repository}/${route}`],
      { timeoutMs, env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
    ), { retryTimeouts: true, timeoutMs, ...retryOptions })
    return JSON.parse(response.stdout)
  }, { includeFailedJobs: true }).catch((error) => {
    if (error instanceof DeliveryError) throw error
    throw new DeliveryError('invalid_check_response', `Invalid GitHub check-runs response: ${error.message}`)
  })
}

function receiptPathFor(state, commitSha = state.expectedSha || state.headCommit) {
  return path.join(state.commonDir, 'nomi-delivery', 'merged-main', commitSha, 'ci-evidence.json')
}

function readReceipt(receiptPath) {
  if (!fs.existsSync(receiptPath)) return undefined
  try {
    return JSON.parse(fs.readFileSync(receiptPath, 'utf8'))
  } catch (error) {
    throw new DeliveryError('invalid_receipt', `Cannot read validation receipt ${receiptPath}: ${error.message}`, {
      receiptPath,
    })
  }
}

function writeReceipt(receiptPath, receipt) {
  writeFileAtomicSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function acquireEvidenceLock(receiptPath, startedAt) {
  const lockPath = `${receiptPath}.lock`
  fs.mkdirSync(path.dirname(lockPath), { recursive: true })
  const lock = { pid: process.pid, hostname: os.hostname(), startedAt }
  const create = () => {
    const descriptor = fs.openSync(lockPath, 'wx')
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify(lock)}\n`)
    } finally {
      fs.closeSync(descriptor)
    }
  }
  try {
    create()
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
    let existing = null
    try {
      existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'))
    } catch {
      /* malformed lock fails closed */
    }
    const staleLocalLock = existing?.hostname === os.hostname() && !processIsAlive(existing?.pid)
    if (!staleLocalLock) {
      throw new DeliveryError('evidence_in_progress', `CI evidence collection is already running: ${lockPath}`, {
        lockPath,
        lock: existing,
      })
    }
    fs.rmSync(lockPath)
    create()
  }
  return { release: () => fs.rmSync(lockPath, { force: true }) }
}

export async function verifyMergedDelivery({
  cwd = process.cwd(),
  expectedSha,
  remote = 'origin',
  base = 'main',
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  ciTimeoutMs = DEFAULT_CI_EVIDENCE_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_CI_POLL_INTERVAL_MS,
  repository,
  now = () => new Date(),
  fetchRemote = fetchRemoteBase,
  listCheckRuns = listCommitCheckRuns,
  sleep,
} = {}) {
  const refresh = async () => {
    await fetchRemote({ cwd, remote, base, timeoutMs })
    const state = assertMergedState(inspectDeliveryState({ cwd, remote, base }), { expectedSha, cwd })
    firstParentRange(cwd, expectedSha, state.remoteCommit)
    return state
  }
  let state = await refresh()
  const receiptPath = receiptPathFor(state, expectedSha)
  const resolvedRepository = repository || parseGitHubRepository(gitOutput(cwd, ['remote', 'get-url', remote]))
  const existing = readReceipt(receiptPath)
  if (existing !== undefined) {
    validateReceipt(existing, { cwd, state, repository: resolvedRepository })
    return { state, receiptPath, receipt: existing, reused: true }
  }

  const evidenceLock = acquireEvidenceLock(receiptPath, now().toISOString())
  try {
    const receipt = await collectEvidence({
      cwd, state, repository: resolvedRepository, ciTimeoutMs, pollIntervalMs, now, sleep,
      refresh: async () => (state = await refresh()),
      checksAt: (commitSha) => listCheckRuns({ repository: resolvedRepository, commitSha, timeoutMs }),
    })
    writeReceipt(receiptPath, receipt)
    return { state, receiptPath, receipt, reused: false }
  } finally {
    evidenceLock.release()
  }
}

export const DEFAULT_PR_LOOKUP_TIMEOUT_MS = 8_000

function isGitHubRemoteUrl(remoteUrl) {
  return /^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i.test(String(remoteUrl || '').trim())
}

/**
 * 收集当前仓库里未合入分支与开着的 PR，供开会话拍板图欠账汇总判断「有没有人在做」。
 * 只读；gh 失败或离线时不阻塞 preflight，如实记下 prLookupError。
 */
export async function collectActiveBoardWork({
  cwd = process.cwd(),
  remote = 'origin',
  base = 'main',
  timeoutMs = DEFAULT_PR_LOOKUP_TIMEOUT_MS,
  runCommand = runBoundedCommand,
  retryOptions,
} = {}) {
  const remoteRef = `${remote}/${base}`
  const ignored = new Set(['HEAD', 'main', 'master', base, `${remote}/HEAD`, `${remote}/main`, `${remote}/master`, remoteRef])
  const branchResult = gitStatus(cwd, ['branch', '-a', '--no-merged', remoteRef, '--format=%(refname:short)\t%(committerdate:unix)'])
  const branches = branchResult.exitCode === 0
    ? branchResult.stdout
      .split(/\r?\n/)
      .map((line) => {
        const [rawName, rawUnix] = line.split('\t')
        const name = String(rawName ?? '').trim()
        const unix = Number(rawUnix)
        return { name, committedAtMs: Number.isFinite(unix) && unix > 0 ? unix * 1000 : null }
      })
      .filter((entry) => entry.name && !ignored.has(entry.name))
    : []

  const remoteUrlResult = gitStatus(cwd, ['remote', 'get-url', remote])
  if (remoteUrlResult.exitCode !== 0 || !isGitHubRemoteUrl(remoteUrlResult.stdout)) {
    return { prs: [], branches, prLookupError: null }
  }

  try {
    const response = await retryTransient(
      () =>
        runCommand(
          'gh',
          ['pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,title,headRefName,body'],
          { cwd, timeoutMs, env: { ...process.env, GH_PROMPT_DISABLED: '1' } },
        ),
      { retryTimeouts: true, timeoutMs, attempts: 2, ...retryOptions },
    )
    const parsed = JSON.parse(response.stdout || '[]')
    const prs = Array.isArray(parsed) ? parsed : []
    return { prs, branches, prLookupError: null }
  } catch (error) {
    const firstLine = String(error instanceof Error ? error.message : error).split('\n')[0].trim()
    return { prs: [], branches, prLookupError: firstLine || 'gh pr list failed' }
  }
}

/** 复用 check-board-parity.mjs 的板读取与汇总，绝不另写第二份板读取器。 */
export async function inspectBoardDebt({
  cwd = process.cwd(),
  remote = 'origin',
  base = 'main',
  now = new Date(),
  overdueDays = BOARD_DEBT_OVERDUE_DAYS,
  collectActiveWork = collectActiveBoardWork,
} = {}) {
  const boardsRoot = path.join(cwd, 'docs/design/boards')
  const records = fs.existsSync(boardsRoot)
    ? listBoardManifests({ dir: path.join(boardsRoot, '2026-10-08'), root: boardsRoot })
    : []
  if (records.length === 0) {
    return summarizeBoardDebt([], { now, overdueDays })
  }
  const active = await collectActiveWork({ cwd, remote, base })
  return summarizeBoardDebt(records, {
    now,
    overdueDays,
    prs: active?.prs ?? [],
    branches: active?.branches ?? [],
    prLookupError: active?.prLookupError ?? null,
  })
}

export function parseCli(argv) {
  const [command, ...args] = argv
  const options = {}
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--') continue
    if (arg === '--expected-sha') options.expectedSha = args[++index]
    else if (arg === '--remote') options.remote = args[++index]
    else if (arg === '--base') options.base = args[++index]
    else if (arg === '--timeout-ms') options.timeoutMs = Number(args[++index])
    else if (arg === '--ci-timeout-ms') options.ciTimeoutMs = Number(args[++index])
    else if (arg === '--fail-on-overdue') options.failOnOverdue = true
    else if (arg === '--overdue-days') options.overdueDays = Number(args[++index])
    else throw new DeliveryError('unknown_argument', `Unknown delivery argument: ${arg}`)
  }
  return { command, options }
}

function printableState(state) {
  return {
    branch: state.branch,
    remoteRef: state.remoteRef,
    headCommit: state.headCommit,
    headTree: state.headTree,
    remoteCommit: state.remoteCommit,
    remoteTree: state.remoteTree,
    relation: state.relation,
    remoteBaseIsAncestor: state.remoteBaseIsAncestor,
    clean: state.clean,
  }
}

export async function runDeliveryCommand(
  argv = process.argv.slice(2),
  { cwd = process.cwd(), now, collectActiveWork, fetchRemote } = {},
) {
  const { command, options } = parseCli(argv)
  if (command === 'preflight') {
    const state = await preflightDelivery({ cwd, ...options, ...(fetchRemote ? { fetchRemote } : {}) })
    const summary = printableState(state)
    if (state.baselineUpdate) summary.baselineUpdate = state.baselineUpdate
    const boardDebt = await inspectBoardDebt({
      cwd: state.repoRoot,
      remote: state.remote,
      base: state.base,
      ...(now !== undefined ? { now } : {}),
      ...(options.overdueDays !== undefined ? { overdueDays: options.overdueDays } : {}),
      ...(collectActiveWork ? { collectActiveWork } : {}),
    })
    if (options.failOnOverdue && boardDebt.overdueBoards > 0) {
      throw new DeliveryError(
        'overdue_board_debt',
        `Found ${boardDebt.overdueBoards} approved board(s) overdue (>${boardDebt.overdueDays}d with missing elements and no active PR/branch)`,
        { state: summary, boardDebt },
      )
    }
    return { stage: 'preflight', state: summary, boardDebt }
  }
  if (command === 'verify-merged') {
    const result = await verifyMergedDelivery({ cwd, ...options })
    return {
      stage: 'verify-merged',
      state: printableState(result.state),
      reused: result.reused,
      receiptPath: result.receiptPath,
      receipt: result.receipt,
    }
  }
  throw new DeliveryError(
    'unknown_command',
    'Usage: pnpm run delivery:preflight [-- --fail-on-overdue] OR pnpm run delivery:verify-merged -- --expected-sha <40-char-sha> [--ci-timeout-ms <milliseconds>]',
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDeliveryCommand()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2))
      if (result.stage === 'preflight' && result.boardDebt && result.boardDebt.totalBoards > 0) {
        const useColor = Boolean(process.stderr.isTTY || process.env.FORCE_COLOR)
        console.error(`\n${formatBoardDebtReport(result.boardDebt, { color: useColor })}`)
      }
    })
    .catch((error) => {
      const payload =
        error instanceof DeliveryError
          ? { error: error.code, message: error.message, details: error.details }
          : { error: 'unexpected_error', message: error instanceof Error ? error.message : String(error) }
      console.error(JSON.stringify(payload, null, 2))
      process.exitCode = 1
    })
}
