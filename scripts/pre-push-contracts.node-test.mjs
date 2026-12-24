// scripts/pre-push-contracts.mjs（pre-push 钩子入口）的「真实路径」行为测试（慢：起 git 副本、spawn 真入口、tsc 探针、超时）。
// 纯函数 / 结构 / 契约用例在 scripts/pre-push-structure.node-test.mjs（快，推送前钩子自己会跑它）。
// 红测试走真实路径：在一个真实 git 仓库副本（共享对象的 clone，整仓检出约 0.87G——不是稀疏检出；克隆 + 检出本机约 5 秒、CI 整个文件除用例外的开销合计约 9 秒，
// 不是成本所在，成本在重门岗被重复跑，见下面「重门岗只跑几次」一节）里改文件、提交、再用真实的入口脚本跑——
// 不 mock 门岗，门岗红就是门岗脚本真的 exit 1。
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { killProcessTree, processTreeSpawnOptions } from './lib/processTree.mjs'
import { touchesGateInputs } from './pre-push-gate-inputs.mjs'
import { PRE_PUSH_GATES, SCAN_TESTS, TAG_IN_MAIN_NOTICE, runNode, runWithDeadline } from './pre-push-contracts.mjs'
import { relatedTests } from './pre-push-related-tests.mjs'
import { tscCommand } from './lib/tsc-run.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const CARD = [
  '## 设计卡',
  '| ★1 用户怎么用 | 谁在什么时刻 | 创作者推送前就看到全部门岗结果以便当场改掉 | 人工 |',
  '| ★2 谁说了算 | 状态归谁 | 门岗清单归 package.json 的 gates:contracts | git grep |',
  '| ★3 一致与复用 | 同类别处 | 复用 pr-body-criteria，没有第二份定义 | git grep |',
  '| ★4 全状态 | 每个状态 | 全过 红 取不到基线 无 PR 各一句话 | 截图 |',
  '| ★9 验收与回滚 | 验收 | 本测试表加回滚 revert 本提交 | 命令 |',
].join('\n')

// ── 真实路径：真 git 仓库副本里跑真入口 ──────────────────────────────────────────

let work
let baseSha
const ZERO = '0'.repeat(40)
const run = (cwd, command, args, options = {}) => spawnSync(command, args, { cwd, encoding: 'utf8', ...options })
const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8' }).trim()

/**
 * 这组用例测的是钩子怎么选门、怎么报，不是「版本钉今天到没到期」。夹具是真仓库的副本，真登记表一过期，
 * 每个夹具提交都会被 check:supply-chain-pins 拦红（2026-12-15 实发：5 条用例跟着日历一起红）。
 * 所以夹具基线提交里把每条钉的复查日期重写成「今天复查、30 天后到期」——只动夹具副本，真登记表原样；
 * 「真登记表过期后门岗自己仍然红」由 check-supply-chain-pins.node-test.mjs 单独证明。
 */
export function withCalendarIndependentPins(registryText, nowMs = Date.now()) {
  const registry = JSON.parse(registryText)
  const day = (offset) => new Date(nowMs + offset * 86_400_000).toISOString().slice(0, 10)
  for (const pin of registry.pins) {
    pin.pinnedAt = day(-1)
    pin.lastReviewed = day(-1)
    pin.reviewBy = day(30)
  }
  return `${JSON.stringify(registry, null, 2)}\n`
}

function gitSetup() {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  work = path.join(makeTempDir('nomi-prepush-'), 'repo')
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', repoRoot, work])
  git('checkout', '-q', '--detach', head)
  git('update-ref', 'refs/remotes/origin/main', head)
  const registryPath = path.join(work, 'docs/engineering/supply-chain-pins.json')
  fs.writeFileSync(registryPath, withCalendarIndependentPins(fs.readFileSync(registryPath, 'utf8')))
  git('add', 'docs/engineering/supply-chain-pins.json')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'fixture: calendar-independent supply-chain pins')
  baseSha = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', baseSha)
  // 依赖门岗（tokens / vocabularies 要 typescript）需要 node_modules：junction 指回真仓库；退出前先只摘链接（rmdir 不跟进目标）
  nodeModulesLink = path.join(work, 'node_modules')
  fs.symlinkSync(path.join(repoRoot, 'node_modules'), nodeModulesLink, 'junction')
}
let nodeModulesLink = null
after(() => { try { if (nodeModulesLink) fs.rmdirSync(nodeModulesLink) } catch { /* 已不在 */ } })

function commitChange(edit) {
  git('reset', '-q', '--hard', baseSha)
  edit()
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'test change')
}

/**
 * 这些测试要的是「夹具仓库里这一次提交」的判据。CI 的 Contracts job 把 PR 的 base SHA 放进
 * PRIOR_ART_BASE_REF / ROOT_CAUSE_BASE_REF 等环境变量，子进程继承后会拿整个 PR 的 diff 当夹具的 diff
 * （比如 PR 改过 self-written.json，夹具里的 check:prior-art 就判「改了登记表、要先查别人」而变红）。
 * 清掉外层的 *_BASE_REF / NOMI_CHANGED_BASE，让每道门岗只用夹具自己的 origin/main。
 */
function isolatedFromCiBaseRefs(env) {
  const isolated = Object.fromEntries(Object.entries(env).filter(([key]) => !/_BASE_REF$/.test(key) && key !== 'NOMI_CHANGED_BASE'))
  // 浅检出的副本仍带浅边界。词表棘轮要求显式基准，只信 gitSetup 建的那次 origin/main 提交。
  // 夹具自己一把锁：单独跑这份测试时，不和本机真的推送检查互相等
  return { ...isolated, VOCAB_BASE_REF: baseSha, NOMI_PRE_PUSH_LOCK_PATH: path.join(path.dirname(work), 'turn.lock') }
}

// 真钩子调用时 git 会把 <remote名> <url> 作为参数传进来；脚本只有收到这两个参数才读 stdin 的 ref 行
const HOOK_ARGS = ['origin', 'https://example.invalid/r.git']
function prePush({ body = CARD, cwd = work, args = HOOK_ARGS, refLine, dispatched = true } = {}) {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim()
  // 外层 node --test 会设 NODE_TEST_CONTEXT，子进程里再 node --test 就不真跑了（假绿）——必须清掉
  const env = { ...isolatedFromCiBaseRefs(process.env), ...(body === undefined ? {} : { NOMI_PR_BODY: body }) }
  delete env.NODE_TEST_CONTEXT
  // 真钩子由分发器设内部标记；只给两个参数、没有标记的不算钩子
  if (dispatched) env.NOMI_GIT_HOOK_DISPATCH = 'pre-push'
  else delete env.NOMI_GIT_HOOK_DISPATCH
  const result = run(cwd, process.execPath, [path.join(cwd, 'scripts/pre-push-contracts.mjs'), ...args], {
    input: refLine ? refLine(sha) : `refs/heads/topic ${sha} refs/heads/topic ${ZERO}\n`,
    env,
  })
  if (runsHeavyGates(result.stderr)) heavyHookRuns += 1
  return result
}

// ── 重门岗只跑几次：同类证明共用一次真入口运行（设计卡 docs/plan/2026-10-28-contracts-speed.md）──────────────────────
// 改了 src / electron / scripts / tests 下的代码，钩子就选中整套重门岗（typecheck、扫描型守卫批量、相关单测、lint:changed 等），
// 而下面那些用例各自只断言某一道门红了 / 绿了。以前每条各提交一份改动、各跑一遍整套——同一批重门岗被重复跑了十几次：
// 2026-10-27 CI（889255e98）check:claude-hooks 898 秒，本文件 26 条用例合计 889 秒，其中改了代码的 10 条（11 次钩子运行）占 832 秒，
// 每次 39–166 秒；克隆 + 检出 + 收尾加起来约 9 秒（本机：克隆 0.06 秒 + 检出 5.1 秒，真入口运行占用例总耗时的 95%）。
// 「让夹具只触发它要测的那道门」做不到：check:filesize 只看 src / electron 的 ts，ipc-sender-binding 只看 electron，vocabularies /
// store-lifetime 只看 src，而 src / electron 下任何 ts 改动都选中 typecheck + 扫描型守卫 + lint + 相关单测。
// 所以改成：每条红 / 绿证明只贡献一份「改动」（RED_PROBES / GREEN_PROBES），同类的合成一次提交、钩子只跑一次，各用例断言自己那道门在这一次
// 输出里红了 / 绿了——断言一字没动。守住强度的两处：① 每条证明单独改动就必须选中自己那道门（下面第一条用例），合成一次运行不掩盖选择范围缩小；
// ② 每个红的原因仍然是各自那份探针（消息里点名探针，各用例的 match 照旧）。
// 只有这几种必须各自独立跑一次：红和绿不能同棵树（census 转绿要所有扫描型守卫都登记了），推送形态（分离 HEAD / 新 tag）各要自己的 stdin。
// 新的证明：把改动加进 RED_PROBES / GREEN_PROBES，不要另起一次运行（预算护栏在本文件最后一条用例）。
const HEAVY_GATES = Object.freeze(['typecheck', 'test:scan-guards', 'test:related'])
/** 钩子入口自己打的那行「改动 N 个文件，跑：a、b、c」里选中的门岗名。 */
const selectedGatesOf = (stderr) => (/\[pre-push\] 改动 [^\n]*?跑：([^\n]*)/.exec(stderr)?.[1] ?? '').split('、')
const runsHeavyGates = (stderr) => selectedGatesOf(stderr).some((gate) => HEAVY_GATES.includes(gate))
let heavyHookRuns = 0
/** 选中整套重门岗的真入口运行次数上限：按分片声明，未分片时等于三片之和（1 + 2 + 1 = 4）。 */
export const HOOK_ENTRY_SHARD_BUDGETS = Object.freeze({ 1: 1, 2: 2, 3: 1 })
export function parseHookEntryShard(raw = process.env.HOOK_ENTRY_SHARD) {
  if (raw === undefined || raw === '') return null
  if (raw === '1' || raw === '2' || raw === '3') return Number(raw)
  throw new Error(`HOOK_ENTRY_SHARD must be 1, 2, or 3; got ${JSON.stringify(raw)}`)
}
const ACTIVE_SHARD = parseHookEntryShard()
const HEAVY_HOOK_RUN_BUDGET = ACTIVE_SHARD === null ? 4 : HOOK_ENTRY_SHARD_BUDGETS[ACTIVE_SHARD]

// 单一归属登记：每条业务用例只归属一个分片（1 | 2 | 3）；分片模式下只注册本片用例，未分片时全跑。
function shardTest(shard, name, fn) {
  if (![1, 2, 3].includes(shard)) throw new Error(`Invalid shard ${shard} for test ${name}`)
  if (ACTIVE_SHARD !== null && ACTIVE_SHARD !== shard) return
  test(name, fn)
}

// 登记类核对必须由「新增被登记对象」触发（2026-10-16 #1202 #1203 #1207 #1209 #1210 #1211：只新增一个扫源码的测试文件，触发不了只看自己输入的结构门岗，CI 才红）
const SCAN_PROBE_FILE = 'electron/prepushScanProbe.structure.test.ts'
const SCAN_PROBE = [
  "import fs from 'node:fs'",
  "import path from 'node:path'",
  "import { expect, test } from 'vitest'",
  'const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))',
  "test('没有违规', () => { for (const file of walk(path.join(process.cwd(), 'electron'))) expect(fs.readFileSync(file, 'utf8').includes('PREPUSH_PROBE_' + 'BAD')).toBe(false) })",
  '',
].join('\n')

// 界面里用拼出来的文案键：前缀没登记，词典里有没有这句谁都不知道（2026-12-24 时间轴那条推完、定了头，CI 才红）
const COPY_PROBE_FILE = 'src/prepushProbeCopy.ts'
const COPY_PROBE = "export const probeCopy = (t: (key: string) => string, name: string): string => t(`sidebar.${name}`)\n"

/**
 * 每条红证明：gate = 它要看红的那道门；files = 改动的路径（第一条用例用它核「单独改这些就选中 gate」）；apply = 往夹具工作树里写这份改动。
 * 彼此不改同一个文件；各门岗报出来的都是自己那份探针（用例的 match 点名探针）。合成的这一次里除了各用例点名的门，还会多出别的红
 * （check:self-written、test:related 等），没有用例断言它们——要断言某道门的绿，放进下面的 GREEN_PROBES，不要放这里。
 * 同一道门的两种不同的红（例如「超基线」和「新文件超 800 行」）不要共用一次运行，会互相替；另起一次并改预算、写明理由。
 */
const RED_PROBES = Object.freeze([
  {
    gate: 'check:filesize',
    files: ['electron/main.ts'],
    apply: () => {
      const file = path.join(work, 'electron/main.ts')
      fs.appendFileSync(file, `${Array.from({ length: 200 }, (_, i) => `export const prepushPadding${i} = ${i}`).join('\n')}\n`)
    },
  },
  {
    gate: 'check:ipc-sender-binding',
    files: ['electron/prepushUnboundIpc.ts'],
    apply: () => fs.writeFileSync(path.join(work, 'electron/prepushUnboundIpc.ts'), "import { ipcMain } from 'electron'\nipcMain.on('prepush:unbound', () => {})\n"),
  },
  {
    gate: 'test:temp-helper',
    files: ['tests/ux/prepush-probe.walk.mjs'],
    apply: () => {
      fs.mkdirSync(path.join(work, 'tests/ux'), { recursive: true })
      fs.writeFileSync(path.join(work, 'tests/ux/prepush-probe.walk.mjs'), "import fs from 'node:fs'\nimport os from 'node:os'\nimport path from 'node:path'\nexport const dir = fs.mkdtempSync(path.join(os.tmp" + "dir(), 'probe-'))\n")
    },
  },
  {
    gate: 'check:vocabularies',
    files: ['src/prepushProbeVocabulary.ts'],
    apply: () => fs.writeFileSync(path.join(work, 'src/prepushProbeVocabulary.ts'), "export type PrepushProbeState = 'queued' | 'running' | 'success'\n"),
  },
  {
    gate: 'check:i18n',
    files: [COPY_PROBE_FILE],
    apply: () => fs.writeFileSync(path.join(work, COPY_PROBE_FILE), COPY_PROBE),
  },
  {
    gate: 'check:store-lifetime',
    files: ['src/workbench/prepushProbe/useProbeStore.ts'],
    apply: () => {
      fs.mkdirSync(path.join(work, 'src/workbench/prepushProbe'), { recursive: true })
      fs.writeFileSync(path.join(work, 'src/workbench/prepushProbe/useProbeStore.ts'), "import { create } from 'zustand'\nexport const useProbeStore = create<{ value: number }>(() => ({ value: 1 }))\n")
    },
  },
  {
    gate: 'check:scan-guard-census',
    files: [SCAN_PROBE_FILE],
    apply: () => fs.writeFileSync(path.join(work, SCAN_PROBE_FILE), SCAN_PROBE),
  },
  {
    gate: 'test:pre-push-structure',
    files: ['scripts/pre-push-gate-inputs.mjs'],
    apply: () => {
      const file = path.join(work, 'scripts/pre-push-gate-inputs.mjs')
      const source = fs.readFileSync(file, 'utf8')
      const marker = 'export const GATE_INPUTS = Object.freeze({'
      assert.ok(source.includes(marker))
      fs.writeFileSync(file, source.replace(marker, `${marker}\n  'check:prepush-probe-gate': { roots: ['src'], exts: ['ts'], files: [], entries: [] },`))
    },
  },
])

/**
 * 转绿的证明同样合成一次：登记后 check:scan-guard-census 转绿 + 改 build 脚本后 test:related 选中并跑通。两份改动互不相干，也不互相带红——
 * 被登记的探针归扫描型守卫批量跑、不再混进「相关单测」，所以这一次里 test:related 挑到的仍然只有 build 脚本这条线的测试（和单独改它时同一批）。
 * 要的是一棵没有红探针的树（census 转绿要所有扫描型守卫都登记了），所以不和上面的红证明合并。
 */
const GREEN_PROBES = Object.freeze([
  {
    gate: 'check:i18n',
    files: [COPY_PROBE_FILE, 'scripts/lib/i18nDynamicKeyPrefixes.ts'],
    apply: () => {
      fs.writeFileSync(path.join(work, COPY_PROBE_FILE), COPY_PROBE)
      const file = path.join(work, 'scripts/lib/i18nDynamicKeyPrefixes.ts')
      const source = fs.readFileSync(file, 'utf8')
      const anchor = "  { prefix: 'feedbackReport.attachItem',"
      assert.ok(source.includes(anchor))
      fs.writeFileSync(file, source.replace(anchor, `  { prefix: 'sidebar', why: '动态：推送前探针。' },\n${anchor}`))
    },
  },
  {
    gate: 'check:scan-guard-census',
    files: [SCAN_PROBE_FILE, 'scripts/pre-push-scan-guards.mjs'],
    apply: () => {
      fs.writeFileSync(path.join(work, SCAN_PROBE_FILE), SCAN_PROBE)
      const file = path.join(work, 'scripts/pre-push-scan-guards.mjs')
      const source = fs.readFileSync(file, 'utf8')
      const anchor = 'export const SCAN_GUARDS = Object.freeze(['
      assert.ok(source.includes(anchor))
      fs.writeFileSync(file, source.replace(anchor, `${anchor}\n  { file: '${SCAN_PROBE_FILE}', roots: ['electron'] },`))
    },
  },
  {
    gate: 'test:related',
    files: ['scripts/build-electron.mjs'],
    apply: () => {
      const file = path.join(work, 'scripts/build-electron.mjs')
      fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n// prepush probe\n`)
    },
  },
])

/** 一组探针合成一次提交、钩子只跑一次；返回的是值（之后夹具被谁 reset 都不影响它），第一条用到它的用例付这次的时间，后面的直接读。 */
function sharedRun(probes) {
  commitChange(() => { for (const probe of probes) probe.apply() })
  // files 与 apply 必须同源：第一条护栏拿 files 核选择范围，apply 实际改了别的路径，它就核错了地方
  assert.deepEqual(gitPaths(['diff', '--name-only', baseSha, 'HEAD'], { cwd: work }).sort(), probes.flatMap((probe) => probe.files).sort())
  return { sha: git('rev-parse', 'HEAD'), result: prePush() }
}
let redRun = null
let greenRun = null
const sharedRedRun = () => (redRun ??= sharedRun(RED_PROBES))
const sharedGreenRun = () => (greenRun ??= sharedRun(GREEN_PROBES))

before(gitSetup)

shardTest(3, '浅检出也用夹具自己的词表基准，不继承 CI 的 PR 基准', async () => {
  const { resolveReferenceBaselines } = await import('./check-vocabularies.mjs')
  const environment = isolatedFromCiBaseRefs({ ...process.env, VOCAB_BASE_REF: 'unavailable-pr-base' })
  assert.equal(environment.VOCAB_BASE_REF, git('rev-parse', 'origin/main'))
  const { references, errors } = resolveReferenceBaselines({
    repoRoot: work, baselinePath: path.join(work, 'scripts/vocabularies-baseline.json'), environment,
  })
  assert.deepEqual(errors, [])
  assert.equal(references[0].commit, baseSha)
})

shardTest(3, '夹具与日历解耦：真登记表日期改到过去，夹具里的 check:supply-chain-pins 照样绿；真门岗对同一份过期登记仍红', async () => {
  const { evaluate, collectSources, REGISTRY_FILE } = await import('./check-supply-chain-pins.mjs')
  const real = JSON.parse(fs.readFileSync(path.join(repoRoot, REGISTRY_FILE), 'utf8'))
  for (const pin of real.pins) Object.assign(pin, { pinnedAt: '2020-01-01', lastReviewed: '2020-01-02', reviewBy: '2020-02-01' })
  const sources = collectSources(repoRoot)
  const now = Date.now()
  assert.ok(evaluate({ registry: real, sources, today: now }).errors.length >= real.pins.length, '过期的真登记表，真门岗要红')
  const fixture = JSON.parse(withCalendarIndependentPins(JSON.stringify(real), now))
  assert.deepEqual(evaluate({ registry: fixture, sources, today: now }).errors, [])
  // 夹具里真跑入口脚本也是绿的（夹具基线提交已经把日期重写过）
  const result = run(work, process.execPath, ['scripts/check-supply-chain-pins.mjs'])
  assert.equal(result.status, 0, result.stderr)
})

shardTest(3, '共用一次运行不掩盖选择范围：每条证明单独改动就选中它自己那道门（选择器把范围缩小了，这里先红）', () => {
  const entries = [...PRE_PUSH_GATES, ...SCAN_TESTS]
  for (const probe of [...RED_PROBES, ...GREEN_PROBES]) {
    if (probe.gate === 'test:related') continue // 相关单测不在选择表里，下面单独核
    const entry = entries.find((item) => item.name === probe.gate)
    assert.ok(entry !== undefined && (entry.when === null || entry.when(probe.files)), `${probe.gate}：只改 ${probe.files.join('、')} 时选择器没有选中它（或这道门不在选择表里了）——选择范围缩小了；合成一次运行时别的探针会替它选中，所以在这里单独核`)
  }
  // build 脚本单独改动时，相关单测必须挑得出 electron-build.test.mjs（vitest 的依赖图看不见它：计算路径动态 import）；转绿那一次里它是 test:related 唯一的来源
  const related = relatedTests(['scripts/build-electron.mjs'], { root: repoRoot })
  assert.ok([...related.vitest, ...related.node].includes('scripts/electron-build.test.mjs'), '只改 build 脚本时相关单测没有挑出 scripts/electron-build.test.mjs——转绿那一次里 test:related 的绿就不再证明它')
})

shardTest(1, '必红：改了 electron/main.ts 超出基线 → 推送前检查红，且报出 check:filesize', () => {
  const { result } = sharedRedRun()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ check:filesize/)
  assert.match(result.stderr, /BLOCKED/)
})

shardTest(3, '对照：没改任何东西时同一个门岗是绿的（红不是环境造成的）', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const result = prePush()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /✅ check:filesize/, result.stderr)
})

shardTest(1, '必红：界面里拼出来的文案键没登记前缀 → 推送前红，写明哪个文件哪个前缀', () => {
  const { result } = sharedRedRun()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ check:i18n\b(?!-)/)
  assert.match(result.stderr, /src\/prepushProbeCopy\.ts:1[^\n]*static prefix: sidebar/)
})

shardTest(2, '转绿：登记前缀后 check:i18n 转绿', () => {
  const { result } = sharedGreenRun()
  assert.match(result.stderr, /✅ check:i18n\b(?!-)/, result.stderr)
})

shardTest(1, '必红：新增未加固的 ipcMain.on → 推送前红', () => {
  const { result } = sharedRedRun()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ check:ipc-sender-binding/)
})

shardTest(3, '必红：PR 正文用英文「## Design card」→ 推送前就红，并点明要中文标题（以前只有合并前红）', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const result = prePush({ body: CARD.replace('## 设计卡', '## Design card') })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /没有 `## 设计卡` 一节/)
  assert.match(result.stderr, /英文标题/)
})

shardTest(3, '必红：设计卡没有 ★ 格 → 推送前就红；写全了才绿（同一份正文，两边同一个口径）', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const empty = prePush({ body: '## 设计卡\n随便写写\n' })
  assert.equal(empty.status, 1, empty.stderr)
  assert.match(empty.stderr, /设计卡缺格：1、2、3、4、9/)
  const full = prePush({ body: CARD })
  assert.equal(full.status, 0, full.stderr)
  assert.match(full.stderr, /✅ check:pr-judgement/, full.stderr)
})

shardTest(3, '钩子入口不接受缩小门岗集合的参数：--only 被拒、空值被拒、未知值被拒（只认 --list）', () => {
  for (const arg of ['--only=check:filesize', '--only=', '--only', '', 'check:filesize']) {
    const result = prePush({ args: [arg] })
    assert.equal(result.status, 2, `参数 ${JSON.stringify(arg)} 应被拒：${result.stderr}`)
    assert.match(result.stderr, /不接受参数/)
  }
})

shardTest(2, '真入口：分离 HEAD 推分支（本地 ref 写 HEAD）照样跑门岗；红了就拦', () => {
  commitChange(() => fs.appendFileSync(path.join(work, 'electron/main.ts'), `${Array.from({ length: 200 }, (_, i) => `export const detached${i} = ${i}`).join('\n')}\n`))
  const result = prePush({ refLine: (sha) => `HEAD ${sha} refs/heads/topic ${ZERO}\n` })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ check:filesize/)
})

shardTest(3, '真入口：删分支（本地 SHA 为零）跳过，不跑门岗', () => {
  const result = prePush({ refLine: (sha) => `(delete) ${ZERO} refs/heads/topic ${sha}\n` })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /跳过/)
  assert.doesNotMatch(result.stderr, /check:filesize/)
})

shardTest(3, '真入口：推 tag——指向的提交不在 origin/main 就跑门岗；已在 origin/main 里才跳过', () => {
  commitChange(() => fs.appendFileSync(path.join(work, 'electron/main.ts'), `${Array.from({ length: 200 }, (_, i) => `export const tagged${i} = ${i}`).join('\n')}\n`))
  const tagLine = (sha) => `refs/tags/v9 ${sha} refs/tags/v9 ${ZERO}\n`
  const fresh = prePush({ refLine: tagLine })
  assert.equal(fresh.status, 1, fresh.stderr)
  assert.match(fresh.stderr, /✖ check:filesize/)
  git('reset', '-q', '--hard', baseSha)
  const merged = prePush({ refLine: tagLine })
  assert.equal(merged.status, 0, merged.stderr)
  assert.ok(merged.stderr.includes(TAG_IN_MAIN_NOTICE), merged.stderr)
  assert.doesNotMatch(merged.stderr, /✅ check:/, '豁免时一道门岗都不跑')
})

shardTest(3, '真入口：非 tag 的 ref 指向 main 上的旧提交、但 ≠ HEAD → 阻断（豁免只给 tag）', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  for (const remoteRef of ['refs/heads/old', 'refs/notes/old']) {
    const result = prePush({ refLine: () => `refs/heads/old ${baseSha} ${remoteRef} ${ZERO}\n` })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, /先 checkout 要推的提交再推/)
  }
})

shardTest(3, '真入口：要推的 SHA 和工作树 HEAD 不一致 → 拒绝（fail-closed），提示先 checkout', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const result = prePush({ refLine: () => `refs/heads/other ${'b'.repeat(40)} refs/heads/other ${ZERO}\n` })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /先 checkout 要推的提交再推/)
  assert.doesNotMatch(result.stderr, /✅ check:/, '拒绝时一道门岗都不跑')
})

// ── 手动跑不许挂住 / 正文来源 ────────────────────────────────────────────────────

shardTest(3, '必红：手动跑（无参数）+ 一个永远不关的 stdin 管道 → 几十秒内退出，不读 stdin（以前会挂 600–1700 秒）', async () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const child = spawn(process.execPath, [path.join(work, 'scripts/pre-push-contracts.mjs')], {
    cwd: work, env: { ...isolatedFromCiBaseRefs(process.env), NOMI_PR_BODY: CARD }, stdio: ['pipe', 'pipe', 'pipe'], ...processTreeSpawnOptions(),
  })
  child.stdin.on('error', () => {})
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += chunk })
  const outcome = await new Promise((resolve) => {
    const timer = setTimeout(() => { killProcessTree(child, 'SIGKILL'); resolve('HUNG') }, 90_000)
    child.on('close', (code) => { clearTimeout(timer); resolve(code) })
  })
  child.stdin.destroy()
  assert.equal(outcome, 0, `应正常退出，实际：${outcome}
${stderr}`)
  assert.match(stderr, /✅ check:filesize/)
})

// 手动跑的两条也要和 prePush() 一样隔离 CI 的 *_BASE_REF：否则 CI 上拿整个 PR 的 diff 当夹具的 diff（PR 改了 self-written.json → 夹具里 check:prior-art 红）
const envWithoutBody = () => { const env = isolatedFromCiBaseRefs(process.env); delete env.NOMI_PR_BODY; return env }

shardTest(3, '手动跑可以用 NOMI_PR_BODY_FILE 给正文；文件读不了 = 明确报错退出，不是跳过', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const bodyFile = path.join(path.dirname(work), 'body.md')
  fs.writeFileSync(bodyFile, CARD)
  const ok = run(work, process.execPath, [path.join(work, 'scripts/pre-push-contracts.mjs')], { input: '', env: { ...envWithoutBody(), NOMI_PR_BODY_FILE: bodyFile } })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stderr, /PR 正文取自 NOMI_PR_BODY_FILE/)
  const missing = run(work, process.execPath, [path.join(work, 'scripts/pre-push-contracts.mjs')], { input: '', env: { ...envWithoutBody(), NOMI_PR_BODY_FILE: path.join(path.dirname(work), 'nope.md') } })
  assert.equal(missing.status, 1, missing.stderr)
  assert.match(missing.stderr, /NOMI_PR_BODY_FILE/)
})

// ── 10-09 补进推送前的「几秒能跑完、却在 CI 才红」的门岗：必红 + 路径选择 ───────────────────

shardTest(1, '必红：走查新增 mkdtempSync(os.tmpdir()…) → 推送前就红，点名 test:temp-helper（CI 上 3 个 PR 撞过）', () => {
  const { result } = sharedRedRun()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ test:temp-helper/)
})

shardTest(1, '必红：src 新增未登记的 type union（生命周期词）→ 推送前红，点名 check:vocabularies', () => {
  const { result } = sharedRedRun()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ check:vocabularies/)
  assert.match(result.stderr, /PrepushProbeState/, '红的原因要是这个新 union，不是缺依赖')
})

shardTest(3, '必红：伪造两个参数、没有分发器标记，再从 stdin 塞一条删除 ref → 门岗照跑，不许当「只是删除」跳过', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const result = prePush({ body: CARD, dispatched: false, refLine: () => `(delete) ${ZERO} refs/heads/topic ${'c'.repeat(40)}\n` })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /✅ check:filesize/, '门岗必须真的跑了')
  assert.doesNotMatch(result.stderr, /只是删除远端 ref/)
})

shardTest(3, '有标记 + 两个参数才算钩子：同一条删除 ref 这时才允许跳过（对照）', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const result = prePush({ body: CARD, refLine: () => `(delete) ${ZERO} refs/heads/topic ${'c'.repeat(40)}\n` })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /只是删除远端 ref/)
})

shardTest(1, '必红：新增一个没有 declareStoreLifetime 的 zustand store → 推送前红，点名 check:store-lifetime（#1135 / #1133 在 CI 才撞到）', () => {
  const { result } = sharedRedRun()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ check:store-lifetime/)
  assert.match(result.stderr, /useProbeStore/, '红的原因要是这个新 store')
})

shardTest(1, '必红：只新增一个扫 electron 的测试文件、没登记 → 推送前红，点名 check:scan-guard-census 与该文件', () => {
  const red = sharedRedRun().result
  assert.equal(red.status, 1, red.stderr)
  assert.match(red.stderr, /✖ check:scan-guard-census/)
  assert.match(red.stderr, /electron\/prepushScanProbe\.structure\.test\.ts：扫描型守卫测试没有去处/)
  assert.match(red.stderr, /SCAN_GUARDS/, '沿用现有报错文字，点名该登记进哪张表')
})

shardTest(2, '转绿：登记扫 electron 的测试文件后 check:scan-guard-census 转绿', () => {
  const green = sharedGreenRun().result
  assert.match(green.stderr, /✅ check:scan-guard-census/, green.stderr)
})

shardTest(1, '必红：往 GATE_INPUTS 加了一道门、没补 SCANNER_READS → 推送前就红，点名 test:pre-push-structure（#1147 在 CI 才撞到）', () => {
  const { sha, result } = sharedRedRun()
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /✖ test:pre-push-structure/)
  // 失败输出只回放最后 25 行，红的具体用例名不一定在里面；是不是「SCANNER_READS 与 GATE_INPUTS 不一致」这一条红，对照下面一行
  // （合成的那次提交里还有别的探针会让结构测试里别的用例红，所以这一行单点名这条用例；夹具先回到那次提交的样子）
  git('reset', '-q', '--hard', sha)
  const direct = run(work, process.execPath, ['--test', '--test-name-pattern=每道按路径选的新门岗', 'scripts/pre-push-structure.node-test.mjs'], { env: { ...isolatedFromCiBaseRefs(process.env), NODE_TEST_CONTEXT: undefined } })
  assert.notEqual(direct.status, 0)
  assert.match(direct.stdout, /样例表与输入声明的门岗集合必须一致/)
})

shardTest(2, '必红：改了 build 脚本 → 推送前真入口选中并跑 test:related，且 electron-build.test.mjs 在被跑的文件里（#1148）', () => {
  const { result } = sharedGreenRun()
  assert.match(result.stderr, /test:related/, result.stderr)
  assert.match(result.stderr, /✅ test:related（[\d.]+s） vitest \d+ 个文件通过/, '被选中的 vitest 测试（含 electron-build.test.mjs）真的跑过且通过')
})

// ── typecheck 的选择范围从真实 tsconfig 派生：被选中就一定真被某个 program 编译 ────────────────────────────────

shardTest(3, '探针：每份被 typecheck 实际编译的 tsconfig，取一个它展开的根文件——选择器选中它，且 tsc --listFilesOnly 真的列出它（选择范围 = 实际覆盖）', async () => {
  const { spawn } = await import('node:child_process')
  const { programRootFiles } = await import('./lib/typecheckCoverage.mjs')
  const { TYPECHECK_PROJECTS } = await import('./lib/typecheckProjects.mjs')
  const probes = Object.entries(TYPECHECK_PROJECTS).map(async ([label, config]) => {
    const roots = programRootFiles(config, repoRoot)
    assert.ok(roots.length > 0, `${config} 没有展开出任何根文件`)
    const sample = roots[roots.length - 1]
    assert.ok(touchesGateInputs('typecheck', [sample]), `${label}：${sample} 应选中 typecheck`)
    const listed = await new Promise((resolve) => {
      let out = ''
      const child = spawn(...tscCommand(['-p', config, '--listFilesOnly']), { cwd: repoRoot })
      child.stdout.on('data', (chunk) => { out += chunk })
      child.on('close', () => resolve(out))
    })
    const normalized = listed.split(path.sep).join('/').toLowerCase()
    assert.ok(normalized.includes(sample.toLowerCase()), `${label}（${config}）：tsc 没有编译 ${sample}——选择范围大于实际覆盖`)
  })
  await Promise.all(probes)
})

// ── 硬超时：任何一道门、整个钩子都不会无限挂住 ───────────────────────────────────────────────────────────

shardTest(3, '必红：一道门挂住（子进程永不退出）→ 超时被终止，门名和耗时写进输出，状态非零（不是无限等）', async () => {
  const started = Date.now()
  const result = await runNode(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 1500, name: 'probe:hang' })
  assert.ok(Date.now() - started < 20_000, '超时没生效')
  assert.notEqual(result.status, 0)
  assert.match(result.output, /超时：probe:hang/)
  assert.match(result.output, /已终止/)
})

shardTest(3, '必红：整个钩子超过期限 → 点名仍在跑的门、终止子进程、返回 timedOut（不会无限挂住）', async () => {
  const tasks = [
    async () => ({ name: 'probe:a', ...(await runNode(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 60_000, name: 'probe:a' })) }),
    async () => ({ name: 'probe:b', ...(await runNode(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 60_000, name: 'probe:b' })) }),
  ]
  const started = Date.now()
  const outcome = await runWithDeadline(tasks, 2, 1500)
  assert.ok(Date.now() - started < 20_000)
  assert.equal(outcome.timedOut, true)
  assert.equal(outcome.stillRunning.length, 2)
  assert.match(outcome.stillRunning.join(' '), /probe:a/)
  assert.match(outcome.stillRunning.join(' '), /probe:b/)
})

shardTest(3, '分发器每一步也有硬超时：脚本挂住 → 非零 + 原因 + 耗时', async () => {
  const gitHook = await import('./git-hook.mjs')
  const root = makeTempDir('nomi-hook-timeout-')
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(root, 'scripts/hang.mjs'), 'setInterval(() => {}, 1000)\n')
  fs.writeFileSync(path.join(root, 'scripts/t.json'), JSON.stringify({ 'pre-commit': [['scripts/hang.mjs']] }))
  const started = Date.now()
  const code = gitHook.runHook('pre-commit', [], { root, table: path.join(root, 'scripts/t.json'), stepTimeoutMs: 1500 })
  assert.ok(Date.now() - started < 20_000)
  assert.notEqual(code, 0)
})

// ── 推送前输出要如实说「哪些只在 CI」 ───────────────────────────────────────────────────────────────────

shardTest(3, '推送前输出点名：只在 CI 跑的门共 N 道，部分覆盖的（lint:ci 等）本机只跑了哪一部分；钩子是加速器、CI 是最终裁判', () => {
  commitChange(() => fs.writeFileSync(path.join(work, 'docs/engineering/prepush-note.md'), '# note\n'))
  const result = prePush()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /只在 CI 跑的门共 \d+ 道/)
  assert.match(result.stderr, /lint:ci（本机只跑了 lint:changed）/)
  assert.match(result.stderr, /CI 才是最终裁判/)
})

// ── 预算护栏：必须排在最后一条（它数的是前面所有用例里选中整套重门岗的真入口运行）────────────────────────────────

test(`护栏：选中整套重门岗的真入口运行不超过 ${HEAVY_HOOK_RUN_BUDGET} 次——新的证明加进 RED_PROBES / GREEN_PROBES 共用那一次，别另起一次（CI 上每次 40–160 秒）`, () => {
  assert.ok(heavyHookRuns <= HEAVY_HOOK_RUN_BUDGET, `本文件里选中 ${HEAVY_GATES.join(' / ')} 的钩子运行有 ${heavyHookRuns} 次，预算 ${HEAVY_HOOK_RUN_BUDGET}：每多一次，CI 的 check:claude-hooks 多 40–160 秒（2026-10-27 因此一轮 Contracts 28–30 分钟）。新的「必红 / 转绿」证明把改动加进 RED_PROBES / GREEN_PROBES（合成一次提交、钩子只跑一次），不要另起 commitChange + prePush；确需新增一次独立运行（例如新的推送形态）再改预算，并在 PR 里写明为什么不能共用`)
})

// ── 复审 3：门自己的实现脚本被改，必须选中这道门本身 ─────────────────────────────────────────────────────
