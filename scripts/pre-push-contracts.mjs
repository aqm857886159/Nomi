#!/usr/bin/env node
// 每次推送从 contractGates 取同一套本机检查，整套 Node 和所有结构测试都跑。另按改动找相关 Vitest。
// 手动重跑用 node scripts/pre-push-contracts.mjs [--list]，不读 stdin。只有 Git 分发器传来的 ref 才参与豁免判定。
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { makeTempDir, reclaimNote, terminateAndReclaim } from './_test-temp.mjs'
import { comparisonTarget, prMergeBase } from './check-fresh-base.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { recordBlockEvent } from './lib/blockEvents.mjs'
import { parsePushRefs, pushDecision } from './lib/pushRound.mjs'
import { pushBodyEnv, resolvePullRequestBody } from './lib/prBody.mjs'
import { gateSpawnOptions, gateTimer, HOOK_TIMEOUT_MS } from './lib/gateProcess.mjs'
import { startTreeGuard } from './lib/processTree.mjs'
import { TYPECHECK_ENTRY } from './lib/typecheckProjects.mjs'
import { contractGates } from './run-gates-contracts.mjs'
import { RELATED_TESTS_GATE, relatedTests, runRelatedTests } from './pre-push-related-tests.mjs'
import { failedGuardSummary, readVitestJsonReport, scanGuardVitestArgs, structureTests, SCAN_GUARDS_GATE, VITEST_ENTRY } from './pre-push-scan-guards.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/** 这一次被拦在哪一档、哪几道（main 一路填，命令行入口在阻断出口写一条本机记录，见 scripts/lib/blockEvents.mjs）。 */
const blockContext = { stage: 'quick', gates: [] }

/** 同时跑几个门岗，给类型检查和多进程测试留出余量。 */
export const CONCURRENCY = Math.min(6, Math.max(3, os.availableParallelism() - 2))
/** 多进程检查与全库依赖图共用重门岗并发上限，避免挤占相关单测的预算。 */
export const MAX_HEAVY_CONCURRENCY = 2
/** 按优先顺序排：test:related 排首位最先起，避免在 5 份 tsc + 批量 vitest 夹击下超时。 */
const NODE_SUITE = 'test:node-suites'
const NODE_SUITE_ENTRY = 'scripts/run-node-test-suites.mjs'
const FAST_GATES_BUDGET_MS = 30_000
const GUARD_BUDGET_MS = 180_000
export const HEAVY_GATES = Object.freeze([RELATED_TESTS_GATE.name, NODE_SUITE, SCAN_GUARDS_GATE, 'typecheck', 'check:boundaries'])
export const FAILURE_TAIL_LINES = 25
const isFastGate = (name) => name.startsWith('check:fast:')

// 检查原样执行 package.json 中的命令，含命令自带的单测。类型检查直接连 IPC，等共享槽位时不计单门预算。
export function localChecks(scripts) {
  return contractGates(scripts, { local: true }).map((name) => ({
    name,
    argv: name === 'typecheck' ? [TYPECHECK_ENTRY, '--incremental'] : ['--run', name],
  }))
}

/** 正文类（需要 PR 正文）：正文取不到时只说「今天没查成」（CI 的「PR Body」仍然 fail-closed）。名字沿用被拦记录里的老名字，不是 package.json 里的命令。 */
export const BODY_GATES = Object.freeze(['check:pr-judgement'])

export { parsePushRefs, pushDecision, TAG_IN_MAIN_NOTICE } from './lib/pushRound.mjs'

export function readTreeSnapshot(cwd = repoRoot) {
  const options = {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
  }
  const head = execFileSync('git', ['rev-parse', 'HEAD'], options).trim()
  const reflogRaw = execFileSync('git', ['reflog'], options)
  const reflog = reflogRaw.split(/\r?\n/).filter(Boolean)
  const status = execFileSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain'], options)
  return { head, reflog, reflogCount: reflog.length, status }
}

export function diffTreeSnapshots(before, after) {
  const lines = []
  if (before.head !== after.head) {
    lines.push(`  HEAD：${before.head} → ${after.head}`)
  }
  if (before.reflogCount !== after.reflogCount) {
    lines.push(`  git reflog 条数：${before.reflogCount} → ${after.reflogCount}`)
    if (after.reflogCount > before.reflogCount) {
      const added = after.reflog.slice(0, after.reflogCount - before.reflogCount)
      lines.push('  多出来的 reflog：')
      for (const entry of added) lines.push(`    ${entry}`)
    }
  }
  if (before.status !== after.status) {
    const previous = new Set(before.status.split(/\r?\n/).filter(Boolean))
    const current = new Set(after.status.split(/\r?\n/).filter(Boolean))
    lines.push('  git status --porcelain 变了：')
    for (const entry of previous) if (!current.has(entry)) lines.push(`    - ${entry}`)
    for (const entry of current) if (!previous.has(entry)) lines.push(`    + ${entry}`)
  }
  return { ok: lines.length === 0, lines }
}

function formatTreeMutationError(diff) {
  return [
    '[pre-push] BLOCKED：检查自己动了树（整趟检查前后工作树状态不一致）：',
    ...diff.lines,
    '检查只许读树或另开临时树，不许原地 reset / checkout / 改工作区文件。',
  ].join('\n')
}

function git(args, cwd = repoRoot) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

/** 分流时才知道真正的目标，按同一个起点挑门、查画板、判正文。 */
export function pushComparison(cwd, head, target) {
  try {
    const base = prMergeBase(cwd, head, target)
    const files = gitPaths(['diff', '--name-only', '--no-renames', base, head], { cwd })
    return { base, files }
  } catch (error) {
    if (target) throw error
    return { base: null, files: null }
  }
}

/** 单道门岗的硬超时（冷缓存首次 typecheck 约 100 秒是最长的一项）；超时终止子进程、打印门名和耗时，这道门记「没跑完」。 */
export const GATE_TIMEOUT_MS = 240_000
export { HOOK_TIMEOUT_MS }

/** 仍在跑的子进程：{ child → { name, started } }，给整体超时点名并终止用。 */
const running = new Map()
/** 每道门自成一组，钩子没了它们不会跟着没：都登记给看守。第一次要起门时才起它。 */
let guard

export function runNode(argv, env = {}, { timeoutMs = GATE_TIMEOUT_MS, name = argv.join(' ') } = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    const queued = argv[0] === TYPECHECK_ENTRY
    const child = spawn(process.execPath, argv, gateSpawnOptions(repoRoot, env, queued))
    running.set(child, { name, started })
    guard ??= startTreeGuard()
    guard.track(child)
    let output = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      stopTimer()
      running.delete(child)
      guard.release(child)
      resolve(result)
    }
    let timedOut = false
    const stopTimer = gateTimer(child, queued, timeoutMs, (elapsed, limit) => {
      timedOut = true
      running.delete(child) // 它已经归这一处收尾，整体超时不要再对它发第二次杀
      const notice = `[pre-push] 超时：${name} 跑了 ${(elapsed / 1000).toFixed(1)} 秒仍未结束（上限 ${limit / 1000} 秒），已终止`
      // 收尾期间 close 事件会先到（被杀的进程 status 为 null → 1），所以用 timedOut 挡住它改写结果；状态码恒为 124（formatSummary 照实报「没跑完」）
      terminateAndReclaim([child]).then((outcome) => finish({ status: TIMED_OUT, output: `${output}\n${notice}${reclaimNote(outcome)}`, ms: Date.now() - started }))
    })
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.on('error', (error) => { if (!timedOut) finish({ status: 1, output: `${output}${error.message}`, ms: Date.now() - started }) })
    child.on('close', (status) => { if (!timedOut) finish({ status: status ?? 1, output, ms: Date.now() - started }) })
  })
}

/** 统一把重门岗标重并按 HEAVY_GATES 顺序排在队首（test:related 首位），其余轻量门岗跟在后面填满并发余量。 */
export function buildTaskQueue(namedTasks, { platform = process.platform, limit = CONCURRENCY } = {}) {
  const rank = new Map(HEAVY_GATES.map((name, index) => [name, index]))
  const heavy = namedTasks.filter((entry) => rank.has(entry.name)).sort((a, b) => rank.get(a.name) - rank.get(b.name))
  const light = namedTasks.filter((entry) => !rank.has(entry.name))
  // Windows 正式推送末尾的长检查会一起拖尾。保留首批，之后先跑 lint 和正文；只余一个普通槽时实测回放反而更慢。
  const first = limit - MAX_HEAVY_CONCURRENCY
  const early = ['lint:changed', ...BODY_GATES]
  if (platform === 'win32' && first > 1 && early.every(name => light.some(task => task.name === name))) {
    const pending = light.splice(first)
    light.push(...pending.filter(task => early.includes(task.name)), ...pending.filter(task => !early.includes(task.name)))
  }
  return [...heavy.map((entry) => Object.assign(entry.run, { heavy: true })), ...light.map((entry) => entry.run)]
}

/** 并发池：按序起动最多 limit 个任务，其中重门岗最多占 maxHeavy 个槽位，剩余槽位由轻量门岗补满。 */
async function pool(tasks, limit, maxHeavy = MAX_HEAVY_CONCURRENCY) {
  if (tasks.length === 0) return []
  const maxTotal = Math.max(1, limit)
  const capHeavy = Math.min(maxTotal, Math.max(1, maxHeavy))
  const results = new Array(tasks.length)
  const pending = tasks.map((task, index) => ({ index, task }))
  let total = 0
  let heavy = 0

  return new Promise((resolve, reject) => {
    let settled = false
    const pump = () => {
      if (settled) return
      if (pending.length === 0 && total === 0) { settled = true; resolve(results); return }
      while (total < maxTotal) {
        const slot = pending.findIndex(({ task }) => !task?.heavy || heavy < capHeavy)
        if (slot === -1) break
        const [{ index, task }] = pending.splice(slot, 1)
        const isHeavy = Boolean(task?.heavy)
        total += 1
        if (isHeavy) heavy += 1
        Promise.resolve().then(() => task()).then(
          (value) => { results[index] = value; total -= 1; if (isHeavy) heavy -= 1; pump() },
          (error) => { if (!settled) { settled = true; reject(error) } },
        )
      }
    }
    pump()
  })
}

/** 跑完所有任务，但整体最多 deadlineMs：到点就终止仍在跑的子进程并点名。返回 { results, timedOut, stillRunning }；到点时 results 是期限前真跑完的那几道。 */
export async function runWithDeadline(tasks, limit, deadlineMs, { maxHeavy = MAX_HEAVY_CONCURRENCY } = {}) {
  let timer
  // 期限一到先同步记下来：杀树 + 等树退干净 + 回收要几毫秒，这期间被杀子进程的 close 会让任务池先「跑完」。
  // 所以到期后 ① 池里还没开始的任务不再起（否则期限之后还在起新的门岗子进程）；② 池的结果让位给期限的结果，
  // 否则整体超时会被当成「全跑完了」（pre-push-contracts.node-test.mjs 的「整个钩子超过期限」用例守着）。
  let expired = false
  const finishedInTime = []
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      expired = true
      const stillRunning = [...running.values()].map((entry) => `${entry.name}（${((Date.now() - entry.started) / 1000).toFixed(0)}s）`)
      terminateAndReclaim([...running.keys()]).then((outcome) => resolve({ results: finishedInTime, timedOut: true, stillRunning, ...outcome }))
    }, deadlineMs)
  })
  // 期限之后才结束的不收：那是被我们杀掉的，它的非零不是真红。
  const guarded = tasks.map((task) => Object.assign(async () => {
    if (expired) return null
    const result = await task()
    if (!expired) finishedInTime.push(result)
    return result
  }, task?.heavy ? { heavy: true } : {}))
  const finished = pool(guarded, limit, maxHeavy).then((results) => (expired ? deadline : { results, timedOut: false, stillRunning: [] }))
  const outcome = await Promise.race([finished, deadline])
  clearTimeout(timer)
  return outcome
}

/** 该跑的门里没有结果的（总时限到了还在跑、或还没轮到）补成「没跑完」，和单道超时走同一条判定。 */
export const withUnfinished = (results, names) => [
  ...results,
  ...names.filter((name) => !results.some((result) => result.name === name)).map((name) => ({ name, status: TIMED_OUT, output: '', ms: 0 })),
]

const tail = (text, lines) => String(text).trimEnd().split('\n').slice(-lines).join('\n')

/** 单道门岗的重跑命令（不走钩子入口：钩子不接受缩小门岗集合的参数）。 */
export const rerunCommand = (name) => {
  if (name === NODE_SUITE) return 'node ' + NODE_SUITE_ENTRY
  if (name === SCAN_GUARDS_GATE) return 'node ' + VITEST_ENTRY + ' run .structure.test.'
  if (name === RELATED_TESTS_GATE.name) return '用上面点名的测试重跑：node ' + VITEST_ENTRY + ' run <文件>'
  if (BODY_GATES.includes(name)) return 'node scripts/check-pr-judgement.mjs --pr --stage=push'
  return `pnpm run ${name}`
}

/**
 * runNode 超时恒给 124：那道门没跑完，既不是「过了」也不是「没过」，照实写，永远不改成 0。
 * 普通门岗只有没跑完、没有一条真红 → 放行：云端一条不少地再跑，红了合不进主线。`check:fast:` 须先验完才放行。2026-12-05 起这里曾经拦，
 * 机器一忙就把没错的代码拦在外面，重推又让机器更忙；2026-12-27 换回放行，来历见
 * docs/engineering/direction-checks/2026-12-05-pre-push-timeout-soft-pass.md 开头。
 */
export const TIMED_OUT = 124

const isSoftTimeout = (result) => result.status === TIMED_OUT && !isFastGate(result.name)
const markOf = (result) => (result.status === 0 ? '✅' : isSoftTimeout(result) ? '⏱' : '✖')
function verdictOf(result) {
  if (result.status !== TIMED_OUT) return ''
  return isSoftTimeout(result) ? ' 没跑完，云端会跑完整的，红了照样合不进主线' : ' 没跑完，推送已阻断'
}

/** 正文门岗推送档只提醒不拦（新依赖、待补底线复核等）；status=0 时把它的 `⚠` 行和紧跟的 `→` 提示原样回放，免得推完静默到 CI「PR Body」才红。 */
function bodyGateWarnings(result) {
  if (!BODY_GATES.includes(result.name) || result.status !== 0) return []
  const warnings = []
  let keepHint = false
  for (const raw of String(result.output ?? '').split(/\r?\n/)) {
    const trimmed = raw.trim()
    if (trimmed.startsWith('⚠')) {
      warnings.push(`[pre-push] ${trimmed}`)
      keepHint = true
    } else if (keepHint && trimmed.startsWith('→')) {
      warnings.push(`[pre-push]   ${trimmed}`)
    } else {
      keepHint = false
    }
  }
  return warnings
}

/** 快门岗必须通过；其他没跑完的门岗各打一行，不进 failed。 */
export function formatSummary(results) {
  const failed = results.filter((result) => result.status !== 0 && !isSoftTimeout(result))
  const out = []
  for (const result of results) out.push(`[pre-push] ${markOf(result)} ${result.name}（${(result.ms / 1000).toFixed(1)}s）${verdictOf(result)}${result.note ? ` ${result.note}` : ''}`)
  for (const result of results) if (result.status === 0) out.push(...bodyGateWarnings(result))
  if (failed.length === 0) return { text: out.join('\n'), failed }
  out.push('')
  for (const result of failed) out.push(`──── ${markOf(result)} ${result.name} ────`, tail(result.output, FAILURE_TAIL_LINES), '')
  out.push(`[pre-push] BLOCKED：${failed.length} 项没过：${failed.map((result) => result.name).join('、')}`)
  out.push('先在本机改好（这些都是几秒到几十秒的事），别推出去换一轮 40 分钟的 CI。单独重跑那一道：')
  for (const result of failed) out.push(`  ${rerunCommand(result.name)}`)
  return { text: out.join('\n'), failed }
}

async function runPhase(entries, deadlineMs, label) {
  const tasks = buildTaskQueue(entries)
  const outcome = await runWithDeadline(tasks, CONCURRENCY, deadlineMs, { maxHeavy: MAX_HEAVY_CONCURRENCY })
  if (outcome.timedOut) console.error(`[pre-push] ${label}超过 ${deadlineMs / 1000} 秒仍未结束，已终止。仍在跑：${outcome.stillRunning.join('、') || '（无）'}${reclaimNote(outcome)}`)
  const results = withUnfinished(outcome.results, entries.map((entry) => entry.name))
  const { text, failed } = formatSummary(results)
  console.error(text)
  return failed
}

async function runStructureTests(files) {
  const name = SCAN_GUARDS_GATE
  if (files.length === 0) return { name, status: 1, output: '没有找到 .structure.test 守卫测试', ms: 0 }
  const reportDir = makeTempDir('nomi-scan-guards-')
  const reportFile = path.join(reportDir, 'vitest-report.json')
  try {
    const argv = scanGuardVitestArgs(files, { timeoutMs: GUARD_BUDGET_MS, reportFile })
    const result = await runNode(argv, {}, { name, timeoutMs: GUARD_BUDGET_MS })
    if (result.status === 0) return { name, ...result, note: `${files.length} 个扫描型守卫测试一个进程批量跑` }
    const report = readVitestJsonReport(reportFile)
    return { name, ...result, output: [result.output, failedGuardSummary(result.output, files, { report, repoRoot })].join('\n') }
  } finally {
    fs.rmSync(reportDir, { recursive: true, force: true })
  }
}

// Windows 原有的整批相关测试单跑 293 / 332 秒，超过 75 秒预算，交给云端。整套 Node 和结构测试不受这个平台差异影响。
export function pushTasks(scripts, files, { platform = process.platform, guards = structureTests(), base } = {}) {
  const checks = [...localChecks(scripts), { name: NODE_SUITE, argv: [NODE_SUITE_ENTRY] }]
  // 和云端 Contracts 用同一个分叉点。各门只读自己的环境变量，不能继承上一轮的目标。
  const env = {
    NODE_TEST_CONTEXT: undefined,
    LINT_BASE_REF: base, VOCAB_BASE_REF: base, EVIDENCE_BASE_REF: base,
    ROOT_CAUSE_BASE_REF: base, PRIOR_ART_BASE_REF: base, DOOR_MAP_BASE_REF: base,
  }
  const entries = checks.map(({ name, argv }) => ({
    name,
    run: async () => ({ name, ...(await runNode(argv, env, { name })) }),
  }))
  entries.push({ name: SCAN_GUARDS_GATE, run: () => runStructureTests(guards) })
  if (platform !== 'win32') {
    entries.push({ name: RELATED_TESTS_GATE.name, run: () => runRelatedGate(files, new Set(guards)) })
  }
  return entries
}

/**
 * 相关单测这一道门。挑不出来（算不出改动 / 挑选报错）= 结果未知，非零拦下并说清原因和怎么重跑——
 * 不许写「CI 会跑」当通过（2026-12-06 同类收口，见 direction-checks/2026-12-05-pre-push-timeout-soft-pass.md）。
 * 相关单测没有「全量」可退（全量单测是 CI 的几个分片，本机钩子跑不完），所以只能如实拦下。
 * select / run 只给测试注入。
 */
export async function runRelatedGate(files, exclude, { select = relatedTests, run = runRelatedTests } = {}) {
  const name = RELATED_TESTS_GATE.name
  if (files === null) {
    return { name, status: 1, output: '', ms: 0, note: '算不出 origin/main...HEAD 的改动，相关单测无从挑选，结果未知（全量单测本机跑不完，不放行）。先 git fetch origin main，再重新推送' }
  }
  try {
    const selection = select(files, { root: repoRoot, exclude, vitestOnly: true })
    return await run(selection, runNode)
  } catch (error) {
    return { name, status: 1, output: String(error?.stack ?? error), ms: 0, note: `挑相关单测失败（${String(error?.message ?? error).split(/\r?\n/)[0]}），相关单测没跑，结果未知，不放行。修好挑选后重推；只想先看这次会挑中哪些：node -e "import('./scripts/pre-push-related-tests.mjs').then(m=>console.log(m.relatedTests(<改动文件数组>)))"` }
  }
}

export async function main(argv = process.argv.slice(2), { stdinText = null, hookTimeoutMs = HOOK_TIMEOUT_MS } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  // 入口只认 --list；任何别的参数（含空值）一律报错——推送钩子不能有让门岗集合变小的开关（P1）
  // 钩子形态 = 恰好两个位置参数 <remote名> <url>（git githooks 文档的 pre-push 约定），它们不影响门岗集合
  const shaped = argv.length === 2 && argv.every((arg) => arg !== '' && !arg.startsWith('-'))
  // 光有两个参数不算钩子（谁都能伪造）：必须同时见到分发器设的内部标记，才读 stdin、才走 ref 判定；否则一律按当前 HEAD 检查、不读 stdin
  const hooked = shaped && process.env.NOMI_GIT_HOOK_DISPATCH === 'pre-push'
  blockContext.stage = hooked ? 'push' : 'quick'
  const bad = shaped ? [] : argv.filter((arg) => arg !== '--list')
  if (bad.length > 0) {
    console.error(`[pre-push] 不接受参数：${bad.map((arg) => JSON.stringify(arg)).join('、')}（只有 --list，或 git 钩子传入的 <remote名> <url>；要单独重跑某道门岗请直接 pnpm run check:xxx）`)
    return 2
  }
  if (argv.includes('--list')) {
    console.log(`推送前门岗：${[...pushTasks(pkg.scripts, null).map(({ name }) => name), ...BODY_GATES].join('、')}`)
    return 0
  }
  const headSha = git(['rev-parse', 'HEAD']).trim()
  // 只有真作为钩子被调用才读 stdin；手动跑不读（stdin 可能是永不关闭的管道）
  if (!hooked) stdinText = ''
  if (stdinText === null && !process.stdin.isTTY) {
    try { stdinText = fs.readFileSync(0, 'utf8') } catch { stdinText = '' }
  }
  const inMain = (sha) => { try { git(['merge-base', '--is-ancestor', sha, 'origin/main']); return true } catch { return false } }
  const comparisons = new Map()
  const compare = (target) => {
    if (!comparisons.has(target)) comparisons.set(target, pushComparison(repoRoot, headSha, target))
    return comparisons.get(target)
  }
  const decision = pushDecision(parsePushRefs(stdinText), headSha, inMain, {
    remoteUrl: argv[1], cwd: repoRoot, changedFiles: (target) => compare(target).files,
  })
  if (!decision.check) {
    console.error(`[pre-push] 跳过：${decision.reason}`)
    return 0
  }
  if (decision.blocked) {
    console.error(`[pre-push] BLOCKED：${decision.blocked}`)
    blockContext.gates = ['pre-push:push-refs']
    return 1
  }

  const pr = decision.draft ? null : resolvePullRequestBody({ cwd: repoRoot, argv: [...process.argv, '--pr'], pushRequest: decision.pullRequest })
  // 手动提供的正文不能替换这次实际推往的远端分支目标。
  const recorded = [decision.pullRequest, decision, pr].find((source) => source?.baseRefOid)
  const target = comparisonTarget(repoRoot, recorded) ?? (hooked ? undefined : process.env.PR_JUDGEMENT_BASE_REF || undefined)
  let comparison
  try { comparison = compare(target) } catch (error) {
    console.error(`[pre-push] BLOCKED：${error.message}`)
    blockContext.gates = ['pre-push:push-refs']
    return 1
  }
  const { base, files } = comparison
  if (files === null) console.error('[pre-push] 算不出与目标分支的差异（本地没有 origin/main？）——全部门岗都跑')
  const entries = pushTasks(pkg.scripts, files, { base })
  const bodyGates = decision.draft ? [] : BODY_GATES
  const selected = [...entries.map(({ name }) => name), ...bodyGates]
  console.error(`[pre-push] 改动 ${files === null ? '（未知）' : `${files.length} 个文件`}，跑：${selected.join('、')}`)
  if (process.platform === 'win32') console.error('[pre-push] Windows 相关 Vitest 由 CI 全量覆盖，本机仍跑结构测试和整套 Node。')
  // 优先复用分流时查到的正式请求，显式给的正文、文件或编号仍优先。推送档只提醒独立验收的报告链接。
  if (bodyGates.length) {
    if (!pr.available && (pr.required || !hooked)) {
      // 指定了来源却读不了 / gh 超时，或手动重跑却拿不到正文：明确报错退出，不能当「查过了」
      console.error(`[pre-push] BLOCKED：取不到 PR 正文：${pr.reason}。手动跑请给 NOMI_PR_BODY 或 NOMI_PR_BODY_FILE，或先写好 .tmp-pr-body.md`)
      blockContext.gates = bodyGates
      return 1
    }
    const args = [path.join(repoRoot, 'scripts/check-pr-judgement.mjs')]
    const env = { NOMI_PR_JUDGEMENT_STAGE: 'push', PR_JUDGEMENT_HEAD_REF: headSha, PR_JUDGEMENT_BASE_REF: base ?? '' }
    if (pr.available) {
      console.error(`[pre-push] PR 正文取自 ${pr.source}`)
      args.push('--pr')
      Object.assign(env, pushBodyEnv(pr, decision.pullRequest))
    } else console.error(`[pre-push] 正文类门岗跳过正文，仍查机器产出重量：${pr.reason}；CI 的「PR Body」仍会查完整正文`)
    for (const name of bodyGates) entries.push({ name, run: async () => ({ name, ...(await runNode(args, env, { name })) }) })
  }

  const started = Date.now()
  const treeBefore = readTreeSnapshot(repoRoot)
  const verifyTreeUnchanged = () => {
    const diff = diffTreeSnapshots(treeBefore, readTreeSnapshot(repoRoot))
    if (!diff.ok) console.error(formatTreeMutationError(diff))
    return diff.ok
  }
  const fast = entries.filter(({ name }) => isFastGate(name))
  if (fast.length) {
    const failed = await runPhase(fast, Math.min(hookTimeoutMs, FAST_GATES_BUDGET_MS), '快门岗')
    if (failed.length) {
      const treeOk = verifyTreeUnchanged()
      blockContext.gates = [...failed.map((result) => result.name), ...(treeOk ? [] : ['pre-push:tree-mutated'])]
      return 1
    }
  }
  const remaining = entries.filter(({ name }) => !isFastGate(name))
  const failed = await runPhase(remaining, Math.max(0, hookTimeoutMs - (Date.now() - started)), '整个钩子')
  const treeOk = verifyTreeUnchanged()
  blockContext.gates = [...failed.map((result) => result.name), ...(treeOk ? [] : ['pre-push:tree-mutated'])]
  console.error(`[pre-push] 共 ${((Date.now() - started) / 1000).toFixed(1)}s；ci: 开头的检查和 lint:ci 由云端跑。CI 才是最终裁判。`)
  return failed.length === 0 && treeOk ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // 返回 1 = 被门岗拦下，留一条本机记录（2 是参数写错，不算被拦）。CI 里不写；写不成只警告，退出码不变。
  main().then((code) => {
    if (code === 1) recordBlockEvent({ stage: blockContext.stage, gates: blockContext.gates.length ? blockContext.gates : ['pre-push'], durationMs: process.uptime() * 1000, cwd: repoRoot })
    process.exitCode = code
  })
}
