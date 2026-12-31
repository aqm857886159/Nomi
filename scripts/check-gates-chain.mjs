#!/usr/bin/env node
// 门岗链完整性门岗（2026-08-26）。抓的是一类**没有任何报错的**失效：门岗从链里消失。
//
// 起因：package.json 的 "gates" 是一条几十节的 `&&` 长链。分支冲突十有八九落在这一行，
// 而解冲突时「取一边」就会**静默吞掉一个 check**——被吞的那个不会报错、不会警告，
// 它只是**再也不跑了**。2026-08-25 一晚上差点栽两次。
// 缺失的门岗和从未存在过的门岗，在 CI 输出里长得一模一样：都是一片绿。
//
// 规矩：package.json 里定义的每个 `check:*` 脚本，都必须能从 `gates` 链**传递可达**。
//
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'shell-quote'
import { TIER_COMMANDS } from './run-gates-tests.mjs'
import { SLOW_TEST_FILES } from './pre-push-related-tests.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** gates:contracts 的执行体；它的实参就是要跑的门岗清单（见 extractScriptRefs 的说明）。 */
const GATES_RUNNER = 'scripts/run-gates-contracts.mjs'
/**
 * gates 的**选测调度点**（2026-09-12，R22 分档）。它按风险面在 TIER_COMMANDS 声明的两档之间选一档跑，
 * 所以那两个脚本名都是「真的会被执行」的引用，必须算进可达集合——否则本门岗会以为默认档什么测试都不跑。
 *
 * 这不是假绿：调度点**必然**跑其中一档，且失败方向固定为升档（判不出来 → 全量）。两档的目标脚本
 * 从 TIER_COMMANDS 现取，不在这里抄第二份字面量（抄一份就等于又开一个会漂移的真相源）。
 */
const TIER_RUNNER = 'scripts/run-gates-tests.mjs'

/**
 * 蓄意不入链的 check:*——**每条都必须写清楚为什么**。
 *
 * 这份名单是本门岗唯一的逃生口，所以它必须小、必须带理由。
 * 想往这里加一条时先问：它到底是「不该拦 push」，还是「我只是想让红变绿」？
 * 后者就别加——那是在拆自己刚装的门。
 */
const INTENTIONALLY_OUT_OF_CHAIN = new Map([
  [
    'check:test-types',
    // 2026-10-01 用户按门岗账本拍板「test-types 与 typecheck 合成一次」：typecheck 编排器（scripts/typecheck.mjs）并发拉起它，
    // scripts/typecheck.node-test.mjs 钉死名单里有它。单独跑 `pnpm run check:test-types` 仍然可用。
    '由 typecheck 编排器并发驱动（scripts/typecheck.mjs 的 TYPECHECK_JOBS），不再在 gates:contracts 里单列、重复跑一遍',
  ],
  [
    'check:ledger',
    '交付账本按需运行 gen:ledger 和 check:ledger 核对，不进 PR 的 Contracts',
  ],
])

function readPackageJson() {
  const file = path.join(repoRoot, 'package.json')
  return { file, pkg: JSON.parse(fs.readFileSync(file, 'utf8')) }
}

/**
 * 从一条 shell 命令里取出它引用的所有 npm 脚本名。
 *
 * 认得三种写法：`pnpm run x` / `pnpm x` / `npm run x` / `yarn x`。
 * 不认得的写法宁可漏认（漏认 = 那个脚本没被算作已覆盖 = 报红），也不瞎认——
 * 本门岗的失败方向必须是「多报红」而不是「多报绿」：假红看得见，假绿看不见。
 */
function* gateInvocations(command) {
  const steps = [[]]
  for (const token of parse(command, name => '$' + name)) {
    if (['&&', '||', ';'].includes(token.op)) steps.push([])
    else steps.at(-1).push(token)
  }
  for (const argv of steps) {
    // 普通参数里写的命令只是文字。只有仓内锁的 --command 参数还要当作命令解析。
    if (argv[0] !== 'python3' || !['scripts/with-gates-lock.py', './scripts/with-gates-lock.py'].includes(argv[1])) yield argv
    else if (argv[2] === '--') yield argv.slice(3)
    else if (argv[2] === '--command' && typeof argv[3] === 'string') yield* gateInvocations(argv[3])
  }
}

function extractScriptRefs(command, knownScripts) {
  const refs = new Set()
  for (const [bin, arg, ...args] of gateInvocations(command)) {
    if (['pnpm', 'npm', 'yarn'].includes(bin)) {
      const name = arg === 'run' ? args[0] : arg
      if (knownScripts.has(name)) refs.add(name)
    }
    if (bin !== 'node' || typeof arg !== 'string') continue
    const runner = arg.replace(/^\.\//, '')
    if (runner === GATES_RUNNER) {
      // runner 只执行独立实参，--advisory= 负责标记，不会另起一项。
      for (const name of args) if (knownScripts.has(name)) refs.add(name)
    }
    if (runner === TIER_RUNNER) {
      for (const tier of Object.values(TIER_COMMANDS)) {
        const name = tier.at(-1)
        if (knownScripts.has(name)) refs.add(name)
      }
    }
  }
  return refs
}

/**
 * 从某个入口做传递闭包：链里的脚本、它们引用的脚本、再往下……全部展开。
 *
 * **导出**（2026-09-05）：可达性判据只能有一份。原先 scripts/agent-runtime-wiring.test.mjs
 * 里另抄了一份只认 `pnpm run x` 的正则闭包，gates:contracts 改成 runner 实参后它立刻
 * 把「typecheck 不可达」这种假红报了出来——两份判据必然漂移，正是 R14.1 要拦的。
 */
export function resolveReachable(scripts, entry) {
  const reachable = new Set()
  const knownScripts = new Set(Object.keys(scripts))
  const queue = [entry]
  while (queue.length > 0) {
    const name = queue.shift()
    if (reachable.has(name)) continue
    reachable.add(name)
    const command = scripts[name]
    if (!command) continue
    for (const ref of extractScriptRefs(command, knownScripts)) {
      if (!reachable.has(ref)) queue.push(ref)
    }
  }
  return reachable
}

/**
 * 「慢测试整份只在 CI 跑」的名单（SLOW_TEST_FILES）里每个文件，必须被 gates 链里某个脚本的命令点名。
 * 否则把它从一条命令里挪走又没接到别处，就是一份测试再也没人跑——同样无声、同样 CI 一片绿。
 */
function* positiveTestFiles(command) {
  for (const invocation of gateInvocations(command)) {
    const argv = invocation[0] === 'pnpm' && invocation[1] === 'exec' ? invocation.slice(2) : invocation
    const [runner, action, ...args] = argv
    if (!(runner === 'vitest' && action === 'run') && !(['node', 'tsx'].includes(runner) && action === '--test')) continue
    const files = []
    const exclusions = []
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]
      if (typeof arg !== 'string') break
      if (arg === '--exclude' || arg.startsWith('--exclude=')) {
        const pattern = arg === '--exclude' ? args[++i] : arg.slice('--exclude='.length)
        if (typeof pattern !== 'string') break
        exclusions.push(pattern.replace(/^\.\//, ''))
      } else if (['--config', '-c', '--reporter', '--test-reporter'].includes(arg)) {
        i++
      } else if (arg.startsWith('-')) {
        // Unknown flags might consume a filename. Never count their operands.
        break
      } else files.push(arg.replace(/^\.\//, ''))
    }
    for (const file of files) {
      if (!exclusions.some(pattern => path.posix.matchesGlob(file, pattern))) yield file
    }
  }
}

export function slowTestFileProblems(scripts, reachable, slowFiles = SLOW_TEST_FILES, { fullLaneCoveredFiles = new Set() } = {}) {
  const covered = new Set([...reachable].flatMap(name => [...positiveTestFiles(scripts[name] ?? '')]))
  return Object.keys(slowFiles)
    .filter((file) => !(
      covered.has(file) ||
      (reachable.has('test:node-suites') && fullLaneCoveredFiles.has(file))
    ))
    .map((file) => `${file}：在 SLOW_TEST_FILES 里（只在 CI 跑），但既未被 gates 链可达命令点名，也未被 full 车道 Node 测试覆盖——这份测试没人跑`)
}

async function main() {
  const { file, pkg } = readPackageJson()
  const scripts = pkg.scripts ?? {}

  if (!scripts.gates) {
    console.error('❌ package.json 里没有 "gates" 脚本——门岗链本身不见了。')
    process.exit(1)
  }

  // 发现模块复用本文件的 resolveReachable，只在执行 CLI 时加载。
  const { collectFullLaneCoveredNodeTests, discoverFullLaneRunnerNodeTests, nodeTestCoverageProblems, readNodeTestExclusions, trackedNodeTests } = await import('./node-test-discovery.mjs')
  const nodeTests = trackedNodeTests(repoRoot)
  const inventory = { trackedFiles: nodeTests, exclusionsDoc: readNodeTestExclusions(repoRoot) }
  const fullLaneCoveredFiles = collectFullLaneCoveredNodeTests(repoRoot, { scripts, ...inventory })
  const coverageProblems = nodeTestCoverageProblems({ ...inventory, fullLaneCoveredFiles })
  if (coverageProblems.length > 0) {
    console.error('❌ CI full 车道的 Node 测试覆盖或排除登记有误：')
    for (const problem of coverageProblems) console.error(`   · ${problem}`)
    process.exit(1)
  }

  const reachable = resolveReachable(scripts, 'gates')
  const fullLaneRunnerFiles = new Set(discoverFullLaneRunnerNodeTests(repoRoot, { scripts, ...inventory }))
  const slowProblems = slowTestFileProblems(scripts, reachable, SLOW_TEST_FILES, { fullLaneCoveredFiles: fullLaneRunnerFiles })
  if (slowProblems.length > 0) {
    console.error('❌ 有「只在 CI 跑」的测试文件没人跑：')
    for (const problem of slowProblems) console.error(`   · ${problem}`)
    process.exit(1)
  }

  const { allChecks, missing, staleExclusions } = checkCoverage(scripts, reachable)
  if (staleExclusions.length > 0) {
    console.error('❌ 豁免名单过期：下面这些 check 已经在 gates 链里了，请把它们从 INTENTIONALLY_OUT_OF_CHAIN 删掉：')
    for (const name of staleExclusions) console.error(`   · ${name}`)
    console.error(`   → ${path.relative(repoRoot, fileURLToPath(import.meta.url))}`)
    process.exit(1)
  }

  if (missing.length > 0) {
    console.error(`❌ 有 ${missing.length} 个 check 脚本**不在 gates 链里**，等于定义了但从来不跑：`)
    for (const name of missing) {
      console.error(`   · ${name}  →  ${scripts[name]}`)
    }
    console.error('')
    console.error('  一个门岗从 gates 链里消失是**没有任何报错**的：它不会失败，它只是不再执行，')
    console.error('  CI 照样一片绿。最常见的来路是解 package.json 冲突时「取了一边」，静默吞掉一节。')
    console.error('')
    console.error(`  → 把它接回 ${path.relative(repoRoot, file)} 的 "gates" 链；`)
    console.error('  → 如果确实**蓄意**不入链，去 scripts/check-gates-chain.mjs 的')
    console.error('     INTENTIONALLY_OUT_OF_CHAIN 里登记，并写清楚为什么。')
    process.exit(1)
  }

  const excluded = [...INTENTIONALLY_OUT_OF_CHAIN.keys()]
  console.log(`✅ 门岗链完整：${allChecks.length} 个 check:* 全部可达（蓄意豁免 ${excluded.length} 个：${excluded.join('、') || '无'}）`)
}

// 被别的脚本/测试 import 时不执行 CLI（它们要的是上面的可达性判据，不是退出码）。
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()

export function checkCoverage(scripts, reachable = resolveReachable(scripts, 'gates')) {
  const allChecks = Object.keys(scripts).filter((name) => name.startsWith('check:'))
  return {
    allChecks,
    missing: allChecks.filter((name) => !reachable.has(name) && !INTENTIONALLY_OUT_OF_CHAIN.has(name)),
    staleExclusions: allChecks.filter((name) => reachable.has(name) && INTENTIONALLY_OUT_OF_CHAIN.has(name)),
  }
}
