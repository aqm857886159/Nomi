#!/usr/bin/env node
// pre-push 钩子的唯一入口（2026-10-08）：推送前自动跑「按改动范围选出的本机 Contracts 门岗」，一次跑完、一次列出全部失败项。
//
// 为什么要它（10-08 晚一小时实据）：#1129 / #1131 / #1114 / #1094 在 CI 的 Contracts 上白耗了好几轮（每轮约 40 分钟），
// 撞的全是本机几秒就能跑完的门岗——filesize、prior-art、self-written、test-waits、boundary-owners、mjs-parse、
// ipc-sender-binding、pr-judgement、lint。子 agent 的自述是「任务书没写要跑哪些」。靠任务书写是最弱的补法，
// 所以改成推送时自动跑：门岗清单与命令来自 package.json 的 gates:contracts（只此一份，不另抄命令），本文件只存「哪些快、
// 在哪些改动下才需要跑」。
//
// 三条边界（写死，别靠猜）：
//   · 没有绕过开关，也没有任何让门岗集合变小的参数：入口只认 --list，以及 git 钩子传入的 <remote名> <url> 两个位置参数
//     （不改变门岗集合），其余参数（含空值）一律报错退出。
//   · 只有作为钩子被调用（分发器设的 NOMI_GIT_HOOK_DISPATCH=pre-push 标记 + 收到 <remote名> <url>，缺一不可）才读 stdin 的 ref 行；手动跑（无参数）不读 stdin、按「推当前 HEAD」检查——
//     子 agent 的 shell 里 stdin 是永不关闭的管道，读它会一直挂（2026-10-09 挂了 600–1700 秒）。
//   · 取不到 origin/main = 全部门岗都跑（宁可多跑，不拿算不出来当通过）。
//   · 超过 60 秒的门岗不放进推送前（见 SLOW_GATES），它们仍在 CI 的 Contracts 里；清单和理由写在下面。
//
// 用法（钩子自动调；手动重跑同一套）：
//   node scripts/pre-push-contracts.mjs [--list]          手动跑；正文用 NOMI_PR_BODY / NOMI_PR_BODY_FILE，都没给则 gh 现取（有超时）
//   node scripts/pre-push-contracts.mjs <remote名> <url>   钩子调用（git 通过 stdin 传 ref 行）
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { reclaimNote, terminateAndReclaim } from './_test-temp.mjs'
import { recordBlockEvent } from './lib/blockEvents.mjs'
import { datedDebtWarnings } from './lib/datedDebts.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { resolvePullRequestBody } from './lib/prBody.mjs'
import { processTreeSpawnOptions } from './lib/processTree.mjs'
import { TEST_FILE } from './lib/scanGuardDetect.mjs'
import { implementationFiles, touchesGateInputs } from './pre-push-gate-inputs.mjs'
import { CHANGED_PATHS_ENV as TYPECHECK_CHANGED_PATHS_ENV } from './typecheck.mjs'
import { CI_ONLY, PARTIAL_LOCAL } from './pre-push-gate-table.mjs'
import { RELATED_TESTS_GATE, SOURCE_FILE, relatedTests, runRelatedTests } from './pre-push-related-tests.mjs'
import { SCAN_GUARDS, SCAN_GUARDS_GATE, SCAN_MODULES, moduleScanGuards, touchesScanGuard } from './pre-push-scan-guards.mjs'
import { classifyValidationPolicy } from './validation-policy.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
/** 这一次被拦在哪一档、哪几道（main 一路填，命令行入口在阻断出口写一条本机记录，见 scripts/lib/blockEvents.mjs）。 */
const blockContext = { stage: 'quick', gates: [] }

/** 同时跑几个门岗：mjs-parse 自己就开 8 个子进程，再叠太多反而更慢。 */
export const CONCURRENCY = Math.min(6, Math.max(3, os.availableParallelism() - 2))
/** 多进程重门岗（test:related / test:node-scan-guards / test:scan-guards / typecheck）同时最多跑几个：避免 4 个一起起大量子进程把 CPU 打满、饿死 75s 的相关单测。 */
export const MAX_HEAVY_CONCURRENCY = 2
/** 按优先顺序排：test:related 排首位最先起，避免在 5 份 tsc + 批量 vitest 夹击下超时。 */
export const HEAVY_GATES = Object.freeze([RELATED_TESTS_GATE.name, 'test:node-scan-guards', SCAN_GUARDS_GATE, 'typecheck'])
/** 失败时回放每个门岗输出的最后几行——够定位，不灌屏。 */
export const FAILURE_TAIL_LINES = 25

const CODE_FILE = /^(?:src|electron|evals|scripts|tests)\/.*\.(?:[cm]?[jt]sx?)$/

/**
 * 放进推送前的门岗。name 必须是 package.json gates:contracts 里的 check，命令取它的 package.json 脚本（见 gateCommands）。
 * when: 什么改动才需要跑（null = 总跑）。选的依据是「这道门看哪片地」：
 *   filesize / self-written / prior-art / boundary-owners 看的是登记表与全仓体积，改什么都可能碰到 → 总跑；
 *   test-waits / ipc-sender-binding 只看代码，且各自只看一片地 → 该片地没动就不跑。
 */
export const PRE_PUSH_GATES = Object.freeze([
  { name: 'check:filesize', when: null },
  { name: 'check:board-parity', when: null },
  { name: 'check:self-written', when: null },
  { name: 'check:boundary-owners', when: null },
  { name: 'check:test-waits', when: (files) => files.some((file) => CODE_FILE.test(file)) },
  { name: 'check:ipc-sender-binding', when: (files) => files.some((file) => file.startsWith('electron/')) },
  // 2026-10-09 加：10-09 上午 #1133 / #1135 / #1128 / #1137 推送前全绿、CI Contracts 各红好几处，全是下面这几道（本机 Windows 实测 7–13 秒）
  // 2026-11-23 T-8 与 2026-11-28 SM-gates-B2 收口：纯语法 / 模块边门岗已迁入 eslint.config.mjs 与 .dependency-cruiser.mjs，推送前由 lint:changed 覆盖。
  { name: 'check:tokens', when: (files) => touchesGateInputs('check:tokens', files) },
  { name: 'check:vocabularies', when: (files) => touchesGateInputs('check:vocabularies', files) },
  { name: 'check:controls', when: (files) => touchesGateInputs('check:controls', files) },
  { name: 'check:store-lifetime', when: (files) => touchesGateInputs('check:store-lifetime', files) },
  { name: 'check:icon-semantics', when: (files) => touchesGateInputs('check:icon-semantics', files) },
  { name: 'check:error-registries', when: (files) => touchesGateInputs('check:error-registries', files) },
  { name: 'check:error-surface', when: (files) => touchesGateInputs('check:error-surface', files) },
  { name: 'check:heavy-path', when: (files) => touchesGateInputs('check:heavy-path', files) },
  { name: 'check:read-path-writes', when: (files) => touchesGateInputs('check:read-path-writes', files) },
  { name: 'check:capability-lifecycle', when: (files) => touchesGateInputs('check:capability-lifecycle', files) },
  { name: 'check:no-default-overwrite', when: (files) => touchesGateInputs('check:no-default-overwrite', files) },
  { name: 'check:media-import-owner', when: (files) => touchesGateInputs('check:media-import-owner', files) },
  { name: 'check:storyboard-owner', when: (files) => touchesGateInputs('check:storyboard-owner', files) },
  { name: 'check:dangling-tokens', when: (files) => touchesGateInputs('check:dangling-tokens', files) },
  { name: 'check:dangling-tailwind', when: (files) => touchesGateInputs('check:dangling-tailwind', files) },
  { name: 'check:walkthroughs', when: (files) => touchesGateInputs('check:walkthroughs', files) },
  // 全仓登记一致性类的小门岗（本机 Windows 实测每项 1–5 秒、main 上是绿的）：它们看的是登记表 / 文档 / 工作流 / 清单，几乎任何改动都可能碰到 → 总跑（和 filesize / self-written 同一口径）
  { name: 'check:gates-chain', when: null },
  { name: 'check:desktop-rc-workflow', when: null },
  { name: 'check:workflow-script-refs', when: null },
  { name: 'check:workflow-protected-writes', when: null },
  { name: 'check:icons', when: null },
  { name: 'check:platform-archetypes', when: null },
  { name: 'check:model-certification-coverage', when: null },
  { name: 'check:symlinks', when: null },
  { name: 'check:supply-chain-pins', when: null },
  { name: 'check:escape-ledger', when: null },
  // 2026-10-11：性能场景登记表结构（纯 node，亚秒级）
  { name: 'check:perf-scenarios', when: null },
  { name: 'check:skill-ipc-coverage', when: null },
  { name: 'check:skills-format', when: null },
  { name: 'check:announced-card', when: null },
  { name: 'check:canvas-gesture-determinism', when: null },
  { name: 'check:vitest-fair-share', when: null },
  { name: 'check:agents-sync', when: null },
  { name: 'check:model-facts', when: null },
  { name: 'check:rule-aliases', when: null },
  { name: 'check:push-bypass', when: null },
  { name: 'check:mockup-contracts', when: null },
  { name: 'check:feel', when: null },
  { name: 'check:full-walk-catalog', when: null },
  { name: 'check:real-media-fixture', when: null },
  { name: 'check:framework-boundary', when: null },
  { name: 'check:tikhub-search', when: null },
  { name: 'check:nul-bytes', when: null },
  { name: 'check:git-path-quoting', when: null },
])

const VITEST_ENTRY = 'node_modules/vitest/vitest.mjs'

/**
 * 一个实现闭包的缓存：门岗名（或守卫测试文件）→ 它的入口脚本及其相对 import 闭包。一次进程里只算一次：推送前登记了上百道门岗（含几十个扫描型守卫，
 * 闭包要走 electron / src 的生产模块），选一次门岗就把闭包全走一遍的话，结构测试里循环调用 selectGates 几百次会慢到几分钟。
 * 钩子是一次性进程，仓库文件在进程里不会变。
 */
const implementationCache = new Map()
function closureOf(key, entries) {
  let impl = implementationCache.get(key)
  if (!impl) {
    impl = entries.length === 0 ? new Set() : implementationFiles(entries, repoRoot)
    implementationCache.set(key, impl)
  }
  return impl
}

/** 批量跑红了：失败输出只回放最后几行，会只剩最后一个红的；这里把所有红的守卫测试文件点名，并给出只重跑它们的命令（放在输出末尾，回放时一定看得到）。 */
export function failedGuardSummary(output, ran) {
  const lines = String(output).split('\n').filter((line) => line.includes('FAIL'))
  const failed = ran.filter((file) => lines.some((line) => line.includes(file)))
  if (failed.length === 0) return '[pre-push] 批量守卫红了，但输出里没认出是哪几个（看上面的 FAIL 行）'
  return [`[pre-push] 红的守卫测试 ${failed.length} 个：`, ...failed.map((file) => `  ${file}`), `只重跑它们：node node_modules/vitest/vitest.mjs run ${failed.join(' ')}`].join('\n')
}

/**
 * 扫全仓 / 扫目录的守卫测试（登记表与理由见 pre-push-scan-guards.mjs）：同一个 vitest 进程批量跑，改到哪几个守卫扫的目录（或守卫测试自己 / 它 import 的模块）就只带哪几个。
 * 为什么要有：相关单测只挑「引用了改动文件」的测试，这类测试自己遍历源码，新增违规文件挑不中它（2026-10-10 一天漏 4 个）。
 * 为什么批量：逐个起 vitest 进程，改一个 electron 文件要起 15 个进程（实测总和约 150 秒 CPU、墙钟 +29 秒）；一个进程跑同样 15 个文件 18 秒。
 */
const SCAN_GUARDS_TEST_TIMEOUT = '--testTimeout=180000'

const isNodeTest = (file) => /\.node-test\.[cm]?[jt]s$/.test(file)

/**
 * 按模块登记带出来的守卫（SCAN_MODULES，见 pre-push-scan-guards.mjs）：import 了已登记模块、且证据全在这些模块里的测试。
 * 要走全部被跟踪测试的 import 闭包，所以只在改动碰到模块的 roots / 模块自己时才算（算不出改动 = 全算），算过缓存。
 */
let derivedGuardsCache = null
function derivedScanGuards(files, nodeTests) {
  const touchesModule = files === null || Object.entries(SCAN_MODULES).some(([file, entry]) => files.includes(file) || touchesScanGuard({ roots: entry.roots, exts: entry.exts }, files))
  if (!touchesModule) return []
  derivedGuardsCache ??= moduleScanGuards(repoRoot, gitPaths(['ls-files'], { cwd: repoRoot }).filter((file) => TEST_FILE.test(file)))
  return derivedGuardsCache.filter((guard) => isNodeTest(guard.file) === nodeTests && !SCAN_GUARDS.some((item) => item.file === guard.file))
}

/** 登记在 SCAN_GUARDS 里的守卫：算不出改动 = 全部（入口 argv 用它，不触发模块派生的整库识别）。 */
export function scanGuardsToRun(files, nodeTests = false) {
  const guards = SCAN_GUARDS.filter((guard) => isNodeTest(guard.file) === nodeTests)
  if (files === null) return guards
  return [...guards, ...derivedScanGuards(files, nodeTests)].filter((guard) => {
    if (touchesScanGuard(guard, files)) return true
    const impl = closureOf(`guard:${guard.file}`, [guard.file])
    return files.some((file) => impl.has(file))
  })
}

/** 批量门岗真正要跑的：登记的 + 模块派生的；算不出改动时派生的也全带。 */
function scanGuardBatch(files, nodeTests = false) {
  return files === null ? [...scanGuardsToRun(null, nodeTests), ...derivedScanGuards(null, nodeTests)] : scanGuardsToRun(files, nodeTests)
}

/**
 * 不是 package.json 的 check 脚本、但「整库扫描型 / 规则红绿证明型」的单测与扫描：按改动路径挑出来跑（同样只跑几秒到十几秒的）。
 * argv 是 node 的参数；rerun 是失败时给人看的重跑命令。超过 15 秒的（如 vocabularies 的 38 秒单测套件）不在这里，
 * 它只在改到它自己的文件时由 gateCommands 带上（见 gateCommands）。
 */
export const SCAN_TESTS = Object.freeze([
  // 设计实验室的纯 node 结构检查（#1145 在 CI 才撞到 mirrors 行号越界）；完整的 check:design-lab（tsc + 像素比对 + python 锁）留在 CI
  { name: 'check:design-lab-mirrors', argv: ['scripts/check-design-lab.mjs', '--mirrors-only'], rerun: 'node scripts/check-design-lab.mjs --mirrors-only', when: (files) => touchesGateInputs('check:design-lab-mirrors', files) },
  // 整库类型检查（10-09 #1137 合 main 后 3 处 TS2345，推送前不跑 typecheck）：增量模式复用 node_modules/.cache/nomi-typecheck 的缓存，首次约 100 秒、之后约 30 秒；最慢，排在任务队列最前。
  // 2026-12-05 起只跑被改动碰到的那几份（envFor 把改动交给 typecheck.mjs 的 typecheckJobsFor 挑），超时照实报「结果未知」、不放行
  { name: 'typecheck', argv: ['scripts/typecheck.mjs', '--incremental'], envFor: (files) => (files === null ? {} : { [TYPECHECK_CHANGED_PATHS_ENV]: JSON.stringify(files) }), rerun: 'node scripts/typecheck.mjs --incremental（只想重跑这次挑中的几份：用上面输出里「单独重跑这几份」那一行）', when: (files) => touchesGateInputs('typecheck', files) },
  { name: 'test:temp-helper', argv: ['--test', 'scripts/check-test-temp-static.node-test.mjs', 'scripts/_test-temp.node-test.mjs'], rerun: 'node --test scripts/check-test-temp-static.node-test.mjs scripts/_test-temp.node-test.mjs', when: (files) => touchesGateInputs('test:temp-helper', files) },
  // 官网数据过期核对：只跑 check:site 里的 site-data 一项（单跑约 2 秒，纯 node + tsx 加载）；完整 check:site 其余几项要构建产物，留在 CI
  { name: 'check:site-data', argv: ['--import', 'tsx', 'scripts/site/export-site-data.mts', '--check'], rerun: 'node --import tsx scripts/site/export-site-data.mts --check（过期就跑 pnpm run build:site 重新导出）', when: (files) => touchesGateInputs('check:site-data', files) },
  // 2026-12-17：下面三项是 CI_ONLY 大门（check:i18n / check:root-cause-contracts / check:concept-owners）里本机十几秒内能跑完的「检查本体」，按改动碰到的输入挑（输入范围见 GATE_INPUTS）；各自的单测套件仍只在 CI
  { name: 'check:i18n-visible-text', argv: ['scripts/check-i18n-visible-text.mjs'], rerun: 'node scripts/check-i18n-visible-text.mjs', when: (files) => touchesGateInputs('check:i18n-visible-text', files) },
  { name: 'check:root-cause-schema', docsToo: true, argv: ['scripts/check-root-cause-contracts.mjs'], rerun: 'node scripts/check-root-cause-contracts.mjs', when: (files) => touchesGateInputs('check:root-cause-schema', files) },
  { name: 'check:concept-owners-register', docsToo: true, argv: ['scripts/check-concept-owners.mjs'], rerun: 'node scripts/check-concept-owners.mjs', when: (files) => touchesGateInputs('check:concept-owners-register', files) },
  { name: 'check:test-copy-literals', argv: ['scripts/check-test-copy-literals.mjs'], rerun: 'node scripts/check-test-copy-literals.mjs', when: (files) => touchesGateInputs('check:test-copy-literals', files) },
  { name: 'test:control-contract', argv: [VITEST_ENTRY, 'run', 'scripts/check-control-contract.test.mjs'], rerun: 'node node_modules/vitest/vitest.mjs run scripts/check-control-contract.test.mjs', when: (files) => touchesGateInputs('test:control-contract', files) },
  // 本文件与门表 / 输入声明 / package.json 的契约 + 结构用例（几秒；整份 pre-push-contracts.node-test.mjs > 90 秒只在 CI，快的部分拆到这里，#1147 / #1141 在 CI 才红）
  { name: 'test:pre-push-structure', argv: ['--test', 'scripts/pre-push-structure.node-test.mjs', 'scripts/pre-push-tracked-scan.node-test.mjs'], rerun: 'node --test scripts/pre-push-structure.node-test.mjs scripts/pre-push-tracked-scan.node-test.mjs', when: (files) => touchesGateInputs('test:pre-push-structure', files) },
  // 扫描型守卫登记核对（几秒）：新增 / 改名 / 删除任何测试文件都触发（GATE_INPUTS 的 match），不再只在改到钩子自己的输入时才跑——#1202 #1203 #1207 #1209 #1210 #1211 在 CI 才红
  { name: 'check:scan-guard-census', argv: ['scripts/check-scan-guard-census.mjs'], rerun: 'node scripts/check-scan-guard-census.mjs', when: (files) => touchesGateInputs('check:scan-guard-census', files) },
  { name: 'test:quit-lifecycle-guard', argv: [VITEST_ENTRY, 'run', 'electron/quitLifecycleGuard.test.ts'], rerun: 'node node_modules/vitest/vitest.mjs run electron/quitLifecycleGuard.test.ts', when: (files) => touchesGateInputs('test:quit-lifecycle-guard', files) },
  // 扫全仓 / 扫目录的守卫测试（单跑 2–13 秒，批量一个进程）：入口文件 = 全部登记的守卫（给「实现闭包被改 → 选中」和相关单测排除用），实际要跑的由 argvFor 按改动挑
  {
    name: SCAN_GUARDS_GATE,
    // 扫描型测试的耗时跟着机器负载走（单跑最长约 13 秒，本机同时跑走查 / 构建时同一条超过 30 秒——2026-10-10 #1128 推送被它假红）。超时不是它们要报的信号，放宽到 3 分钟；真卡死由推送前钩子的总时限兜。
    argv: [VITEST_ENTRY, 'run', SCAN_GUARDS_TEST_TIMEOUT, ...scanGuardsToRun(null).map((guard) => guard.file)],
    argvFor: (files) => [VITEST_ENTRY, 'run', SCAN_GUARDS_TEST_TIMEOUT, ...scanGuardBatch(files).map((guard) => guard.file)],
    rerun: 'node node_modules/vitest/vitest.mjs run <上面输出里 FAIL 点名的守卫测试文件>',
    when: (files) => scanGuardsToRun(files).length > 0,
  },
  {
    name: 'test:node-scan-guards',
    argv: ['--import=tsx', '--test', ...scanGuardsToRun(null, true).map((guard) => guard.file)],
    argvFor: (files) => ['--import=tsx', '--test', ...scanGuardBatch(files, true).map((guard) => guard.file)],
    rerun: 'node --import tsx --test <上面输出里点名的 node 守卫测试文件>',
    when: (files) => scanGuardsToRun(files, true).length > 0,
  },
])

/** 正文类（需要 PR 正文）：prior-art 与 pr-judgement，正文取不到时只说「今天没查成」（CI 侧仍然 fail-closed）。 */
export const BODY_GATES = Object.freeze(['check:pr-judgement'])

/** 改动文件的 eslint 子集（警告数不得比 base 多、错误一律拦、批量抑制只减不增）；脚本是 scripts/lint-changed.mjs，不在 package.json 里。 */
export const LINT_GATE = Object.freeze({ name: 'lint:changed', script: 'scripts/lint-changed.mjs', when: (files) => files.some((file) => /\.(?:tsx?|jsx?|[cm]js)$/.test(file) || file === 'eslint-suppressions.json') })

/**
 * 没放进推送前的 Contracts 门岗及原因（只写在这里一处，报告与 --list 都读它）：
 *   · 整库类（typecheck、全量 lint:ci 的总警告数、check:walkthroughs 等）单项就超过 60 秒；
 *   · 需要 gh / 网络 / 浏览器 / 构建产物的（check:site、check:e2e-launch、check:package-budget 等）；
 *   · 自己的单测套件：只在改到该门岗自己的文件时才跑（见 gateCommands），不是每次都跑。
 */
export const SLOW_GATES_NOTE = '其余 Contracts 门岗仍在 CI 的 gates:contracts 里跑（整库类 > 60 秒，或要网络 / 浏览器 / 构建产物；check:i18n / check:root-cause-contracts / check:concept-owners 的检查本体已进推送前，其单测套件仍只在 CI）'

/** 解析 package.json 里某个脚本，返回要跑的 node 命令（拆成 argv 数组）列表。改到门岗自己的文件时连它的单测一起跑。 */
export function gateCommands(scriptText, changedFiles) {
  const segments = String(scriptText).split(/\s+&&\s+/).map((segment) => segment.trim()).filter(Boolean)
  const check = segments[segments.length - 1]
  const tests = segments.slice(0, -1)
  const referenced = (segment) => (segment.match(/\.\/[^\s]+/g) ?? []).map((ref) => ref.replace(/^\.\//, ''))
  const changed = new Set(changedFiles)
  const commands = []
  for (const segment of tests) if (referenced(segment).some((file) => changed.has(file))) commands.push(segment)
  commands.push(check)
  return commands.map((command) => {
    const argv = command.split(/\s+/)
    if (argv[0] !== 'node') throw new Error(`推送前门岗只认 node 命令，遇到：${command}（要纳入就在 PRE_PUSH_GATES 里换成 node 脚本）`)
    return argv.slice(1)
  })
}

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
export function pushDecision(refs, headSha, inMain = () => false) {
  const live = refs.filter((ref) => !ZERO_SHA.test(ref.localSha))
  if (refs.length > 0 && live.length === 0) return { check: false, reason: '这次只是删除远端 ref，没有新提交' }
  const exempt = live.filter((ref) => isTagRef(ref) && inMain(ref.localSha))
  const toCheck = live.filter((ref) => !exempt.includes(ref))
  if (refs.length > 0 && toCheck.length === 0) return { check: false, reason: TAG_IN_MAIN_NOTICE }
  const elsewhere = toCheck.filter((ref) => ref.localSha !== headSha)
  if (elsewhere.length > 0) {
    return { check: true, blocked: `要推的 ${elsewhere.map((ref) => `${ref.localRef}（${ref.localSha.slice(0, 12)}）`).join('、')} 不是当前工作树的 HEAD（${headSha.slice(0, 12)}），门岗跑的是工作树、查不到要推的东西——先 checkout 要推的提交再推` }
  }
  return { check: true }
}

const SCRIPT_REF = /[A-Za-z0-9_./-]+\.(?:mjs|cjs|js|ts)\b/g

/**
 * 一道门自己的实现入口：它的 package.json 命令 / argv 里引用的脚本（含单测）。通用规则（10-09 复审 3）：
 * 门的实现脚本及其相对 import 闭包被改，必须选中这道门本身——不然 CI 红了本机却没跑（每道门各漏一次）。
 */
export function gateEntryFiles(name) {
  const scan = SCAN_TESTS.find((item) => item.name === name)
  let refs = []
  if (scan) refs = scan.argv.filter((arg) => !arg.startsWith('-') && !arg.startsWith('node_modules'))
  else if (name === LINT_GATE.name) refs = [LINT_GATE.script]
  else {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
    refs = String(pkg.scripts?.[name] ?? '').match(SCRIPT_REF) ?? []
  }
  return refs.map((ref) => ref.replace(/^\.\//, '')).filter((ref) => fs.existsSync(path.join(repoRoot, ref)))
}

export function touchesImplementation(name, files) {
  const impl = closureOf(name, gateEntryFiles(name))
  return files.some((file) => impl.has(file))
}

/** 选出本次要跑的门岗名（含 lint:changed）。files = 改动路径；null = 算不出改动 → 全跑。 */
export function selectGates(files) {
  if (files === null) return [...PRE_PUSH_GATES.map((gate) => gate.name), ...SCAN_TESTS.map((scan) => scan.name), LINT_GATE.name, RELATED_TESTS_GATE.name]
  // 纯文档改动：只跑「总跑」的登记类门岗（它们也管 docs 里的登记表），代码类不跑
  const policy = classifyValidationPolicy(files.map((file) => ({ path: file, status: 'M' })))
  const docsOnly = !policy.failClosed && policy.reason === 'docs_only'
  const picked = PRE_PUSH_GATES.filter((gate) => gate.when === null || (!docsOnly && (gate.when(files) || touchesImplementation(gate.name, files)))).map((gate) => gate.name)
  // docsToo：根因合同 / 概念登记本身就是 docs 下的 json，「纯文档」改动也要跑（2026-12-17 #2021 #2026 都是纯文档 diff 在 CI 才红）
  picked.push(...SCAN_TESTS.filter((scan) => (!docsOnly || scan.docsToo) && (scan.when(files) || touchesImplementation(scan.name, files))).map((scan) => scan.name))
  // 相关单测：改了 src / electron / scripts / tests 下的源码才找（找法与不用 vitest related 的原因见 pre-push-related-tests.mjs）
  if (!docsOnly && files.some((file) => SOURCE_FILE.test(file))) picked.push(RELATED_TESTS_GATE.name)
  if (!docsOnly && (LINT_GATE.when(files) || touchesImplementation(LINT_GATE.name, files))) picked.push(LINT_GATE.name)
  return picked
}

function git(args, cwd = repoRoot) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

/** origin/main...HEAD 的改动路径（-z，非 ASCII 路径不被转义）；取不到 = null。 */
export function changedFiles() {
  try {
    const base = git(['merge-base', 'HEAD', 'origin/main']).trim()
    return git(['diff', '-z', '--name-only', '--no-renames', base, 'HEAD']).split('\0').filter(Boolean)
  } catch {
    return null
  }
}

/** 单道门岗的硬超时（冷缓存首次 typecheck 约 100 秒是最长的一项）；超时终止子进程、打印门名和耗时、该门按红处理。 */
export const GATE_TIMEOUT_MS = 240_000
/** 整个钩子的硬超时：超过就终止所有仍在跑的子进程、点名它们、返回非零，不会无限挂住。 */
export const HOOK_TIMEOUT_MS = 600_000

/** 仍在跑的子进程：{ child → { name, started } }，给整体超时点名并终止用。 */
const running = new Map()

export function runNode(argv, env = {}, { timeoutMs = GATE_TIMEOUT_MS, name = argv.join(' ') } = {}) {
  return new Promise((resolve) => {
    const started = Date.now()
    // env 里值为 undefined 的键 = 从子进程环境里删掉（如 NODE_TEST_CONTEXT：外层 node --test 设了它，子进程里的 node --test 就不真跑，假绿）
    const childEnv = { ...process.env, ...env }
    for (const [key, value] of Object.entries(childEnv)) if (value === undefined) delete childEnv[key]
    // git 跑钩子时会导出 GIT_DIR / GIT_INDEX_FILE 等（worktree 里指向真仓库）。子进程里的测试在临时目录 git init / git config，
    // 继承了它们就落到真仓库上：2026-10-10 推送时 check-vocabularies.node-test.mjs 的 `git init` 把真仓库重初始化成 core.bare=true、
    // `git config user.name Test` 写进真仓库配置，所有 worktree 一起失效。门岗与测试都按 cwd 找仓库，一律不继承 GIT_*。
    for (const key of Object.keys(childEnv)) if (/^GIT_/.test(key)) delete childEnv[key]
    const child = spawn(process.execPath, argv, { cwd: repoRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], ...processTreeSpawnOptions() })
    running.set(child, { name, started })
    let output = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      running.delete(child)
      resolve(result)
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      running.delete(child) // 它已经归这一处收尾，整体超时不要再对它发第二次杀
      const notice = `[pre-push] 超时：${name} 跑了 ${((Date.now() - started) / 1000).toFixed(1)} 秒仍未结束（上限 ${timeoutMs / 1000} 秒），已终止`
      // 收尾期间 close 事件会先到（被杀的进程 status 为 null → 1），所以用 timedOut 挡住它改写结果；状态码恒为 124（formatSummary 照实报「超时，结果未知」，不放行）
      terminateAndReclaim([child]).then((outcome) => finish({ status: TIMED_OUT, output: `${output}\n${notice}${reclaimNote(outcome)}`, ms: Date.now() - started }))
    }, timeoutMs)
    child.stdout.on('data', (chunk) => { output += chunk })
    child.stderr.on('data', (chunk) => { output += chunk })
    child.on('error', (error) => { if (!timedOut) finish({ status: 1, output: `${output}${error.message}`, ms: Date.now() - started }) })
    child.on('close', (status) => { if (!timedOut) finish({ status: status ?? 1, output, ms: Date.now() - started }) })
  })
}

/** 统一把重门岗标重并按 HEAVY_GATES 顺序排在队首（test:related 首位），其余轻量门岗跟在后面填满并发余量。 */
export function buildTaskQueue(namedTasks) {
  const rank = new Map(HEAVY_GATES.map((name, index) => [name, index]))
  const heavy = namedTasks.filter((entry) => rank.has(entry.name)).sort((a, b) => rank.get(a.name) - rank.get(b.name))
  const light = namedTasks.filter((entry) => !rank.has(entry.name)).map((entry) => entry.run)
  return [...heavy.map((entry) => Object.assign(entry.run, { heavy: true })), ...light]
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

/** 跑完所有任务，但整体最多 deadlineMs：到点就终止仍在跑的子进程并点名。返回 { results, timedOut, stillRunning }。 */
export async function runWithDeadline(tasks, limit, deadlineMs, { maxHeavy = MAX_HEAVY_CONCURRENCY } = {}) {
  let timer
  // 期限一到先同步记下来：杀树 + 等树退干净 + 回收要几毫秒，这期间被杀子进程的 close 会让任务池先「跑完」。
  // 所以到期后 ① 池里还没开始的任务不再起（否则期限之后还在起新的门岗子进程）；② 池的结果让位给期限的结果，
  // 否则整体超时会被当成「全跑完了」（pre-push-contracts.node-test.mjs 的「整个钩子超过期限」用例守着）。
  let expired = false
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      expired = true
      const stillRunning = [...running.values()].map((entry) => `${entry.name}（${((Date.now() - entry.started) / 1000).toFixed(0)}s）`)
      terminateAndReclaim([...running.keys()]).then((outcome) => resolve({ results: [], timedOut: true, stillRunning, ...outcome }))
    }, deadlineMs)
  })
  const guarded = tasks.map((task) => Object.assign(() => (expired ? Promise.resolve(null) : task()), task?.heavy ? { heavy: true } : {}))
  const finished = pool(guarded, limit, maxHeavy).then((results) => (expired ? deadline : { results, timedOut: false, stillRunning: [] }))
  const outcome = await Promise.race([finished, deadline])
  clearTimeout(timer)
  return outcome
}

const tail = (text, lines) => String(text).trimEnd().split('\n').slice(-lines).join('\n')

/** 单道门岗的重跑命令（不走钩子入口：钩子不接受缩小门岗集合的参数）。 */
export const rerunCommand = (name) => {
  if (name === LINT_GATE.name) return `node ${LINT_GATE.script}`
  if (name === RELATED_TESTS_GATE.name) return '用上面输出里点名的测试文件单独重跑：node node_modules/vitest/vitest.mjs run <文件> 或 node --test <文件>'
  const scan = SCAN_TESTS.find((item) => item.name === name)
  return scan ? scan.rerun : `pnpm run ${name}`
}

/** runNode 超时恒给 124：那道门**结果未知**——既不是「过了」也不是「没过」，照实这么写，但同样不放行（复盘 2026-12-05）。 */
export const TIMED_OUT = 124

const markOf = (result) => (result.status === 0 ? '✅' : result.status === TIMED_OUT ? '⏱' : '✖')
const verdictOf = (result) => (result.status === TIMED_OUT ? ' 超时，结果未知（没跑完，不放行）' : '')

export function formatSummary(results) {
  const failed = results.filter((result) => result.status !== 0)
  const out = []
  for (const result of results) out.push(`[pre-push] ${markOf(result)} ${result.name}（${(result.ms / 1000).toFixed(1)}s）${verdictOf(result)}${result.note ? ` ${result.note}` : ''}`)
  for (const result of results) if (result.status === 0) out.push(...datedDebtWarnings(result.output))
  if (failed.length === 0) return { text: out.join('\n'), failed }
  out.push('')
  for (const result of failed) out.push(`──── ${markOf(result)} ${result.name} ────`, tail(result.output, FAILURE_TAIL_LINES), '')
  const red = failed.filter((result) => result.status !== TIMED_OUT)
  const unknown = failed.filter((result) => result.status === TIMED_OUT)
  out.push(`[pre-push] BLOCKED：${[
    red.length ? `${red.length} 项没过：${red.map((result) => result.name).join('、')}` : '',
    unknown.length ? `${unknown.length} 项超时，结果未知：${unknown.map((result) => result.name).join('、')}` : '',
  ].filter(Boolean).join('；')}`)
  out.push('先在本机改好或跑完（这些都是几秒到几十秒的事），别推出去换一轮 40 分钟的 CI。单独重跑那一道：')
  for (const result of failed) out.push(`  ${rerunCommand(result.name)}`)
  return { text: out.join('\n'), failed }
}

/**
 * 跑一道扫描型门岗（SCAN_TESTS 的一项），结果原样交回：超时就是 TIMED_OUT（124），这里不改判——
 * 2026-12-05 以前 typecheck 在这一步被「软超时」改判成 0（#1799 的 TS2345 因此漏到 CI）。timeoutMs 只给测试注入。
 */
export async function runScanTest(scan, files, { argv = scan.argvFor ? scan.argvFor(files) : scan.argv, timeoutMs = GATE_TIMEOUT_MS } = {}) {
  return { name: scan.name, ...(await runNode(argv, scan.envFor?.(files) ?? {}, { name: scan.name, timeoutMs })) }
}

/**
 * 相关单测这一道门。挑不出来（算不出改动 / 挑选报错）= 结果未知，非零拦下并说清原因和怎么重跑——
 * 不许写「CI 会跑」当通过（2026-12-06 同类收口，见 direction-checks/2026-12-05-pre-push-timeout-soft-pass.md）。
 * 算不出改动时 typecheck 等门已经全量跑（selectedGates(null) 全选、typecheck 不带改动清单 = 五份全跑）；
 * 相关单测没有「全量」可退（全量单测是 CI 的几个分片，本机钩子跑不完），所以只能如实拦下。
 * select / run 只给测试注入。
 */
export async function runRelatedGate(files, selected, { select = relatedTests, run = runRelatedTests } = {}) {
  const name = RELATED_TESTS_GATE.name
  if (files === null) {
    return { name, status: 1, output: '', ms: 0, note: '算不出 origin/main...HEAD 的改动，相关单测无从挑选，结果未知（全量单测本机跑不完，不放行）。先 git fetch origin main，再重新推送' }
  }
  try {
    // 只排除「这次真会由别的门岗跑」的测试：没被选中的扫描门岗不能连带吞掉相关单测对它的挑选
    const exclude = new Set(SCAN_TESTS.filter((scan) => selected.has(scan.name)).flatMap((scan) => (scan.argvFor ? scan.argvFor(files).slice(2) : gateEntryFiles(scan.name))))
    const selection = select(files, { root: repoRoot, exclude })
    return await run(selection, runNode)
  } catch (error) {
    return { name, status: 1, output: String(error?.stack ?? error), ms: 0, note: `挑相关单测失败（${String(error?.message ?? error).split(/\r?\n/)[0]}），相关单测没跑，结果未知，不放行。修好挑选后重推；只想先看这次会挑中哪些：node -e "import('./scripts/pre-push-related-tests.mjs').then(m=>console.log(m.relatedTests(<改动文件数组>)))"` }
  }
}

export async function main(argv = process.argv.slice(2), { stdinText = null, hookTimeoutMs = HOOK_TIMEOUT_MS } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  const known = [...PRE_PUSH_GATES.map((gate) => gate.name), ...SCAN_TESTS.map((scan) => scan.name), LINT_GATE.name, RELATED_TESTS_GATE.name, ...BODY_GATES]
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
    console.log(`推送前门岗：${known.join('、')}\n${SLOW_GATES_NOTE}`)
    return 0
  }
  const headSha = git(['rev-parse', 'HEAD']).trim()
  // 只有真作为钩子被调用才读 stdin；手动跑不读（stdin 可能是永不关闭的管道）
  if (!hooked) stdinText = ''
  if (stdinText === null && !process.stdin.isTTY) {
    try { stdinText = fs.readFileSync(0, 'utf8') } catch { stdinText = '' }
  }
  const inMain = (sha) => { try { git(['merge-base', '--is-ancestor', sha, 'origin/main']); return true } catch { return false } }
  const decision = pushDecision(parsePushRefs(stdinText), headSha, inMain)
  if (!decision.check) {
    console.error(`[pre-push] 跳过：${decision.reason}`)
    return 0
  }
  if (decision.blocked) {
    console.error(`[pre-push] BLOCKED：${decision.blocked}`)
    blockContext.gates = ['pre-push:push-refs']
    return 1
  }

  const files = changedFiles()
  if (files === null) console.error('[pre-push] 算不出 origin/main...HEAD 的改动（本地没有 origin/main？）——全部门岗都跑')
  const selected = new Set([...selectGates(files), ...BODY_GATES])
  const changed = files ?? []
  console.error(`[pre-push] 改动 ${files === null ? '（未知）' : `${files.length} 个文件`}，跑：${[...selected].join('、')}`)

  const entries = []
  for (const gate of PRE_PUSH_GATES) {
    if (!selected.has(gate.name)) continue
    const script = pkg.scripts?.[gate.name]
    if (!script) { console.error(`[pre-push] package.json 里没有 ${gate.name}——门岗清单与 package.json 漂了`); return 2 }
    entries.push({
      name: gate.name,
      run: async () => {
        const started = Date.now()
        let last = { status: 0, output: '' }
        for (const commandArgv of gateCommands(script, changed)) {
          const gateEnv = gate.name === 'check:filesize' && files !== null
            ? { NOMI_FILESIZE_PATHS: JSON.stringify(changed) }
            : {}
          last = await runNode(commandArgv, gateEnv, { name: gate.name })
          if (last.status !== 0) break
        }
        return { name: gate.name, status: last.status, output: last.output, ms: Date.now() - started }
      },
    })
  }
  for (const scan of SCAN_TESTS) {
    if (!selected.has(scan.name)) continue
    // 批量门岗（scan.argvFor）：按这次改动挑出要跑的守卫测试；files === null（算不出改动）= 全跑
    const argv = scan.argvFor ? scan.argvFor(files) : scan.argv
    const batch = scan.argvFor ? argv.length - 2 : 0
    const run = async () => {
      const result = await runScanTest(scan, files, { argv })
      if (batch === 0) return result
      if (result.status === 0) return { ...result, note: `${batch} 个扫描型守卫测试一个进程批量跑` }
      return { ...result, output: [result.output, failedGuardSummary(result.output, argv.slice(2))].join('\n') }
    }
    entries.push({ name: scan.name, run })
  }
  if (selected.has(RELATED_TESTS_GATE.name)) {
    entries.push({ name: RELATED_TESTS_GATE.name, run: () => runRelatedGate(files, selected) })
  }
  if (selected.has(LINT_GATE.name)) {
    entries.push({ name: LINT_GATE.name, run: async () => ({ name: LINT_GATE.name, ...(await runNode([path.join(repoRoot, LINT_GATE.script)], {}, { name: LINT_GATE.name })) }) })
  }
  // 正文类：正文一次取好（本机优先 gh pr view，没有 PR 就读 .tmp-pr-body.md 草稿），两道门岗用同一份
  const bodyGates = BODY_GATES.filter((name) => selected.has(name))
  if (bodyGates.length) {
    const pr = resolvePullRequestBody({ cwd: repoRoot, argv: [...process.argv, '--pr'] })
    if (!pr.available && (pr.required || !hooked)) {
      // 指定了来源却读不了 / gh 超时，或手动重跑却拿不到正文：明确报错退出，不能当「查过了」
      console.error(`[pre-push] BLOCKED：取不到 PR 正文：${pr.reason}。手动跑请给 NOMI_PR_BODY 或 NOMI_PR_BODY_FILE，或先写好 .tmp-pr-body.md`)
      blockContext.gates = bodyGates
      return 1
    }
    if (!pr.available) {
      console.error(`[pre-push] 正文类门岗跳过正文，仍查机器产出重量：${pr.reason}；CI 侧仍会查完整正文`)
      for (const name of bodyGates) {
        const script = 'scripts/check-pr-judgement.mjs'
        entries.push({ name, run: async () => ({ name, ...(await runNode([path.join(repoRoot, script)], { NOMI_PR_JUDGEMENT_STAGE: 'push' }, { name })) }) })
      }
    } else {
      console.error(`[pre-push] PR 正文取自 ${pr.source}`)
      for (const name of bodyGates) {
        const script = 'scripts/check-pr-judgement.mjs'
        // 推送这一步：独立验收的报告链接还不可能有，pr-judgement 只提醒；合并档由 GitHub 上的「PR Body」检查判（.github/workflows/pr-body.yml），见 resolveJudgementStage。
        entries.push({ name, run: async () => ({ name, ...(await runNode([path.join(repoRoot, script), '--pr'], { NOMI_PR_BODY: pr.body, NOMI_PR_JUDGEMENT_STAGE: 'push' }, { name })) }) })
      }
    }
  }

  const tasks = buildTaskQueue(entries)
  const started = Date.now()
  const outcome = await runWithDeadline(tasks, CONCURRENCY, hookTimeoutMs, { maxHeavy: MAX_HEAVY_CONCURRENCY })
  if (outcome.timedOut) {
    console.error(`[pre-push] BLOCKED：整个钩子超过 ${hookTimeoutMs / 1000} 秒仍未结束，已终止。仍在跑：${outcome.stillRunning.join('、') || '（无）'}${reclaimNote(outcome)}`)
    blockContext.gates = ['pre-push:timeout', ...outcome.stillRunning.map((entry) => entry.replace(/（\d+s）$/, ''))]
    return 1
  }
  const results = outcome.results
  const { text, failed } = formatSummary(results)
  console.error(text)
  blockContext.gates = failed.map((result) => result.name)
  const ciOnlyCount = CI_ONLY.reduce((total, group) => total + group.gates.length, 0)
  const partial = Object.entries(PARTIAL_LOCAL).map(([gate, { by }]) => `${gate}（本机只跑了 ${[by].flat().join(' + ')}）`).join('、')
  console.error(`[pre-push] 共 ${((Date.now() - started) / 1000).toFixed(1)}s；${SLOW_GATES_NOTE}`)
  console.error(`[pre-push] 只在 CI 跑的门共 ${ciOnlyCount} 道（名单与理由：scripts/pre-push-gate-table.mjs）；完整版只在 CI、本机只跑了一部分的：${partial}。推送前钩子是加速器，CI 才是最终裁判。`)
  return failed.length === 0 ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // 返回 1 = 被门岗拦下，留一条本机记录（2 是参数 / 清单写错，不算被拦）。CI 里不写；写不成只警告，退出码不变。
  main().then((code) => {
    if (code === 1) recordBlockEvent({ stage: blockContext.stage, gates: blockContext.gates.length ? blockContext.gates : ['pre-push'], durationMs: process.uptime() * 1000, cwd: repoRoot })
    process.exitCode = code
  })
}
