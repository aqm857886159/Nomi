// 推送前钩子的「结构 / 契约」用例（纯函数 + 读文件，不起 git 副本；唯一的子进程是下面 isolatedRun 起的假慢测试，几秒内跑完）。
//
// 为什么单独一个文件（2026-10-09 #1147 / #1141 实证）：这些用例原来和「真 git 副本里跑真入口」的慢用例同在
// pre-push-contracts.node-test.mjs，整份 > 90 秒所以推送前钩子跑不了，只在 CI 的 check:claude-hooks 里跑——
// 于是「往 GATE_INPUTS 加了门、没补 SCANNER_READS」「main 上新加的门没在门表声明」这类只改登记表的错，本机全绿、CI 才红。
// 拆出来以后它自己是推送前的一道门（SCAN_TESTS 的 test:pre-push-structure，输入范围在 GATE_INPUTS 登记），
// 改了 package.json / 门表 / 输入声明 / 入口脚本就会跑。慢用例（真入口、tsc 探针、超时）留在原文件，仍在 CI 跑。
// 拆法的取舍：按「文件」拆而不是用 --test-name-pattern 按名字挑——名字模式要靠人记得给新用例起对前缀，漏了就悄悄不跑；按文件拆，新增用例放哪个文件由「要不要起 git 副本」自然决定。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { readyTreeTimeout } from './_test-ready-timeout.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { TEST_FILE, scanEvidence, walkSites } from './lib/scanGuardDetect.mjs'
import { clearTypecheckCoverageCache, programRootFiles, touchesTypecheck } from './lib/typecheckCoverage.mjs'
import { TYPECHECK_PROJECTS, TYPECHECK_SHARED_CONFIGS } from './lib/typecheckProjects.mjs'

import { scanGuardCensusInputs } from './check-scan-guard-census.mjs'
import { judgeLint } from './lint-changed.mjs'
import { DERIVED_INPUT_GATES, GATE_INPUTS, implementationFiles, touchesGateInputs } from './pre-push-gate-inputs.mjs'
import { CI_ONLY, PARTIAL_LOCAL, PRE_PUSH_ALIASES, TYPECHECK_NOT_COVERED, declarationProblems, parseContractGates } from './pre-push-gate-table.mjs'
import {
  BODY_GATES,
  HEAVY_GATES,
  LINT_GATE,
  MAX_HEAVY_CONCURRENCY,
  PRE_PUSH_GATES,
  SCAN_TESTS,
  TAG_IN_MAIN_NOTICE,
  buildTaskQueue,
  formatSummary,
  runScanTest,
  gateCommands,
  gateEntryFiles,
  parsePushRefs,
  pushDecision,
  runNode,
  runRelatedGate,
  runWithDeadline,
  withUnfinished,
  scanGuardsToRun,
  selectGates,
} from './pre-push-contracts.mjs'
import { failedGuardSummary, NOT_SOURCE_SCANS, SCAN_GUARDS, SCAN_GUARD_CI_ONLY, SCAN_GUARD_COVERED_BY_GATE, SCAN_GUARDS_GATE, SCAN_MODULES, gateImplementation, moduleScanGuards, scanGuardProblems, touchesScanGuard } from './pre-push-scan-guards.mjs'
import { MAX_RELATED_FILES, NODE_TEST_ARGV_PREFIX, RELATED_TESTS_GATE, SLOW_TEST_FILES, relatedTests, runRelatedTests, startsBrowser, stemOf, tokenReferences } from './pre-push-related-tests.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8')
const pkg = JSON.parse(read('package.json'))

// 入口里不许有绕过开关：SKIP / NO_VERIFY / BYPASS 字样，或读任何带 SKIP / DISABLE / OFF 的环境变量（正文来源 NOMI_PR_BODY* 除外）
const BYPASS_PATTERN = /SKIP|NO_VERIFY|BYPASS|process\.env\.(?!NOMI_PR_BODY)\w*(?:SKIP|DISABLE|OFF)/i

// 仅登记不属于「spawn 出来的门岗子进程」的直接信号：Playwright 的 Electron 句柄由 Playwright 管生命周期，
// with-gates-lock 单测则故意给 wrapper 发单进程信号，验证继承的锁进程仍活着。其它 scripts/ 入口必须走 processTree。
const DIRECT_KILL_EXCEPTIONS = Object.freeze({
  'scripts/child-process-lifecycle.mjs': '启动器保留在终端前台进程组；终端关闭时内核向整组发送 SIGHUP，改成 detached 进程组会漏掉 Electron / Vite / Tailwind 后代。',
  'scripts/browser-live-capture-sweep.mjs': 'Playwright 管理 Electron app.close；8 秒兜底只处理 Playwright 未收掉的 app 句柄。',
  'scripts/with-gates-lock.node-test.mjs': '单测需要分别验证 wrapper 直接信号与其继承子进程的锁生命周期，不能改成整组终止。',
})


// ── 选择器与扫描器同一份声明：契约测试（10-09 复审：tokens 漏 .css 与依赖脚本、vocabularies 漏 .mts / .cts）──────────────

/** 每道门岗的扫描器「实际会读」的样例路径：新增 / 改动任何一个，选择器都必须选中它。改扫描范围不改 GATE_INPUTS，这条就红。 */
const SCANNER_READS = {
  'check:store-lifetime': ['src/workbench/x/useXStore.ts', 'src/ui/Y.tsx', 'scripts/check-store-lifetime.mjs'],
  'check:icon-semantics': ['src/ui/Icon.tsx', 'electron/x.ts', 'scripts/check-icon-semantics.mjs', 'scripts/icon-semantics-baseline.json', 'scripts/design-bypass-baseline.json', 'scripts/lib/designBypassScan.mjs', 'docs/design/nomi-design-system.md'],
  'check:error-registries': ['src/a.tsx', 'electron/b.mts', 'scripts/check-error-registries.mjs'],
  'check:error-surface': ['src/a.tsx', 'electron/b.ts', 'scripts/error-surface-baseline.json', 'scripts/check-error-surface.mjs'],
  'check:heavy-path': ['src/a.ts', 'electron/b.mts', 'electron/c.cts', 'scripts/heavy-path-baseline.json'],
  'check:read-path-writes': ['src/a.ts', 'electron/b.tsx', 'scripts/read-path-writes-baseline.json'],
  'check:capability-lifecycle': ['src/a.tsx', 'electron/b.ts', 'scripts/check-capability-lifecycle.mjs'],
  'check:no-default-overwrite': ['src/a.ts', 'electron/b.ts', 'workers/c.ts', 'scripts/no-default-overwrite-baseline.json'],
  'check:media-import-owner': ['electron/a.ts', 'src/b.tsx', 'scripts/media-import-owner-baseline.json'],
  'check:storyboard-owner': ['src/workbench/a.ts', 'src/workbench/creation/b.tsx', 'scripts/check-storyboard-owner.mjs', 'scripts/lib/repoPaths.mjs'],
  'check:dangling-tokens': ['src/theme/nomi-tokens.css', 'src/a.tsx', 'tailwind.config.ts', 'scripts/check-dangling-tokens.mjs'],
  'check:dangling-tailwind': ['src/a.css', 'src/b.tsx', 'tailwind.config.ts', 'scripts/dangling-tailwind-baseline.json'],
  'check:design-lab-mirrors': ['src/devlab/designLab/a.tsx', 'src/workbench/x/Y.tsx', 'tests/ux/design-lab/calibration.json', 'scripts/check-design-lab.mjs'],
  'check:site-data': ['skills/workbench-generation/SKILL.md', 'skills/x/assets/cover.svg', 'public/prompt-media/a.webp', 'electron/promptLibrary/promptLibrarySeed.json', 'electron/promptLibrary/builtinExpressionPack.json', 'marketing/data/site-data.json', 'marketing/data/site-media.json', 'scripts/site/export-site-data.mts', 'scripts/site/released-version.mjs', 'electron/shared/modelArchetypes/builtInCatalog.ts'],
  'check:walkthroughs': ['tests/ux/a.walk.mjs', 'tests/ux/g1/cases.node-test.mjs', 'tests/ux/x.json', 'src/a.css', 'src/b.tsx', 'scripts/walkthrough-baseline.json', 'scripts/check-walkthroughs.mjs'],
  'check:tokens': ['src/theme/nomi-tokens.css', 'src/ui/A.tsx', 'src/a.ts', 'src/a.mts', 'electron/x.ts', 'electron/theme.css', 'tailwind.config.ts', 'scripts/check-design-tokens.mjs', 'scripts/lib/colorMixHue.mjs', 'scripts/lib/scopedTokenScan.mjs', 'scripts/lib/overlayZScan.mjs', 'scripts/overlay-z-baseline.json', 'scripts/lib/gitPaths.mjs'],
  'check:vocabularies': ['src/a.ts', 'src/a.tsx', 'src/a.mts', 'src/a.cts', 'electron/b.cts', 'electron/b.mts', 'scripts/check-vocabularies.mjs', 'scripts/check-vocabularies-scan.mjs', 'scripts/vocabularies-baseline.json'],
  'check:controls': ['src/ui/B.tsx', 'scripts/check-control-contract.mjs', 'scripts/control-contract-copy.mjs', 'scripts/control-contract-discarded-commands.mjs', 'scripts/control-copy-baseline.json', 'scripts/design-bypass-baseline.json', 'scripts/lib/designBypassScan.mjs', 'src/design/iconTiers.ts'],
  'test:temp-helper': ['scripts/x.node-test.mjs', 'tests/ux/y.walk.mjs', 'tests/ux/z.probe.mjs', 'tests/ux/_helper.mjs', 'tests/agent-runtime/a.test.mts', 'scripts/b.test.cjs', 'tests/ux/c.tsx', 'scripts/check-test-temp-static.node-test.mjs', 'scripts/_test-temp.node-test.mjs', 'scripts/_test-temp.mjs', 'scripts/lib/systemTempScan.mjs', 'scripts/test-temp-bypass-baseline.json'],
  'check:i18n-visible-text': ['src/ui/A.tsx', 'src/i18n/locales/zh.ts', 'electron/b.ts', 'scripts/i18n-electron-baseline.json', 'scripts/check-i18n-visible-text.mjs'],
  'check:desktop-strings-single-home': ['electron/a.ts', 'electron/sub/b.tsx', 'scripts/check-desktop-strings-single-home.mjs', 'scripts/check-desktop-strings-single-home.node-test.mjs'],
  'check:root-cause-contracts': ['docs/fixes/2026-12-17-x.root-cause.json', 'scripts/check-root-cause-contracts.mjs'],
  'check:concept-owners': ['docs/fixes/2026-12-17-x.root-cause.json', 'docs/engineering/concept-owners/canvas.view.json', 'scripts/check-concept-owners.mjs', 'scripts/check-rule-aliases.mjs', 'src/a.ts', 'electron/x.mts'],
  'check:test-copy-literals': ['src/a.test.ts', 'electron/b.test.ts', 'scripts/c.node-test.mjs', 'tests/ux/d.walk.mjs', 'tests/ux/exempt.json', 'evals/e.test.mjs', 'packages/p/f.test.ts', 'src/i18n/locales/zh.ts', 'electron/desktopStrings.ts', 'scripts/check-test-copy-literals.mjs'],
  'test:control-contract': ['scripts/check-control-contract.test.mjs', 'scripts/control-contract-copy.mjs', 'scripts/control-contract-discarded-commands.mjs', 'scripts/_test-temp.mjs'],
  'test:pre-push-structure': ['scripts/x.mjs', 'package.json', 'scripts/git-hooks.json', 'scripts/pre-push-structure.node-test.mjs', 'scripts/pre-push-gate-table.mjs', 'scripts/pre-push-gate-inputs.mjs', 'scripts/pre-push-contracts.mjs', 'scripts/pre-push-related-tests.mjs'],
  // 被登记对象 = 任何位置的测试文件（新增 / 改名 / 删除）；加上 package.json、核对脚本、登记表
  'check:scan-guard-census': ['src/workbench/x/newGuard.test.ts', 'electron/newGuard.structure.test.ts', 'scripts/newGuard.node-test.mjs', 'tests/ux/y.test.mjs', 'packages/p/z.test.ts', 'package.json', 'scripts/check-scan-guard-census.mjs', 'scripts/pre-push-scan-guards.mjs'],
  'test:quit-lifecycle-guard': ['electron/quitLifecycleGuard.test.ts', 'electron/main.ts', 'electron/x.mts', 'eslint.config.mjs'],
}

// ── 本机与 CI 对齐：gates:contracts 的每一道门都必须在推送前表态（10-09：#1135 / #1133 / #1137 推送前全绿、CI 才红）────────────

const { gates: CI_GATES } = parseContractGates(pkg.scripts['gates:contracts'])
const PRE_PUSH_NAMES = new Set([...PRE_PUSH_GATES.map((gate) => gate.name), ...SCAN_TESTS.map((scan) => scan.name), LINT_GATE.name, ...BODY_GATES])


test('门岗清单：每一项都在 package.json 的 gates:contracts 里、命令是 node 脚本（命令只此一份，不另抄）', () => {
  const contracts = pkg.scripts['gates:contracts']
  for (const name of [...PRE_PUSH_GATES.map((gate) => gate.name), ...BODY_GATES]) {
    assert.ok(contracts.split(/\s+/).includes(name), `${name} 不在 gates:contracts 里：推送前跑的门岗必须是 CI 也跑的那一个`)
    assert.doesNotThrow(() => gateCommands(pkg.scripts[name], []), `${name} 的命令不是 node 脚本`)
  }
  assert.ok(contracts.split(/\s+/).includes('lint:ci'), 'lint:changed 是 lint:ci 的子集，CI 侧必须还在跑 lint:ci')
  assert.equal(LINT_GATE.name, 'lint:changed')
})

test('命令选取：平时只跑检查脚本本体；改到门岗自己的单测 / 脚本时连单测一起跑', () => {
  const script = pkg.scripts['check:test-waits']
  assert.deepEqual(gateCommands(script, ['src/a.ts']), [['./scripts/check-test-waits.mjs']])
  const withTests = gateCommands(script, ['scripts/check-test-waits.node-test.mjs'])
  assert.equal(withTests.length, 2)
  assert.deepEqual(withTests[0].slice(0, 2), ['--test', './scripts/check-test-waits.node-test.mjs'])
  assert.throws(() => gateCommands('pnpm exec tsx scripts/x.ts', []), /只认 node 命令/)
})

test('按改动选门岗：该片地没动就不跑；纯文档只跑登记类；算不出改动全跑', () => {
  const always = PRE_PUSH_GATES.filter((gate) => gate.when === null).map((gate) => gate.name)
  assert.ok(always.includes('check:filesize') && always.includes('check:self-written') && always.includes('check:boundary-owners'))
  assert.deepEqual(selectGates(['docs/engineering/x.md']), always)
  const electron = selectGates(['electron/main.ts'])
  assert.ok(electron.includes('check:ipc-sender-binding') && electron.includes('check:test-waits') && electron.includes('lint:changed'))
  assert.ok(!electron.includes('test:temp-helper'), 'electron/ 下没有 scripts/tests 改动，不必跑 test:temp-helper')
  const scripts = selectGates(['scripts/foo.mjs'])
  assert.ok(scripts.includes('test:temp-helper') && scripts.includes('lint:changed') && !scripts.includes('check:ipc-sender-binding'))
  const everything = selectGates(null)
  for (const gate of PRE_PUSH_GATES) assert.ok(everything.includes(gate.name))
  assert.ok(everything.includes('lint:changed'))
})

test('推送判定：依据远端 ref + 本地 SHA，不看 localRef 写法；删除跳过；tag 看是否已在 origin/main；SHA ≠ HEAD 拒绝', () => {
  const head = 'a'.repeat(40)
  const zero = '0'.repeat(40)
  const decide = (line, inMain) => pushDecision(parsePushRefs(line + '\n'), head, inMain)
  assert.deepEqual(decide(`HEAD ${head} refs/heads/x ${zero}`), { check: true })
  assert.deepEqual(decide(`refs/heads/x ${head} refs/heads/x ${zero}`), { check: true })
  assert.equal(decide(`(delete) ${zero} refs/heads/x ${head}`).check, false)
  assert.equal(decide(`refs/tags/v1 ${head} refs/tags/v1 ${zero}`, () => false).check, true)
  assert.equal(decide(`refs/tags/v1 ${head} refs/tags/v1 ${zero}`, () => true).check, false)
  assert.match(decide(`refs/heads/y ${'b'.repeat(40)} refs/heads/y ${zero}`).blocked, /先 checkout/)
  assert.match(decide(`HEAD ${'b'.repeat(40)} refs/heads/y ${zero}`).blocked, /先 checkout/)
})

test('具名豁免：只对「已在 origin/main 的 tag」；其余非零更新一律先校验 SHA === HEAD', () => {
  const head = 'a'.repeat(40)
  const old = 'c'.repeat(40)
  const zero = '0'.repeat(40)
  const inMain = (sha) => sha === old
  const decide = (line) => pushDecision(parsePushRefs(line + '\n'), head, inMain)
  const tagInMain = decide(`refs/tags/v1 ${old} refs/tags/v1 ${zero}`)
  assert.equal(tagInMain.check, false)
  assert.equal(tagInMain.reason, TAG_IN_MAIN_NOTICE)
  assert.match(TAG_IN_MAIN_NOTICE, /tag 指向已在 origin\/main 的提交，不带新内容，跳过门岗/)
  assert.deepEqual(decide(`refs/tags/v1 ${head} refs/tags/v1 ${zero}`), { check: true }, '不在 main 的 tag（= HEAD）要跑门岗')
  assert.match(decide(`refs/tags/v1 ${'d'.repeat(40)} refs/tags/v1 ${zero}`).blocked, /先 checkout/, '不在 main 的 tag 且 ≠ HEAD：阻断')
  assert.match(decide(`refs/heads/x ${old} refs/heads/x ${zero}`).blocked, /先 checkout/, '分支指向 main 上的旧提交也不豁免')
  assert.match(decide(`refs/notes/x ${old} refs/notes/x ${zero}`).blocked, /先 checkout/, '非 tag 的其它 ref 同理')
  assert.match(decide(`refs/tags/v1 ${old} refs/heads/x ${zero}`).blocked, /先 checkout/, '远端 ref 不是 tag 就不豁免（看远端 ref，不看本地写法）')
})

test('推送汇总保留通过门岗的逐笔到期警告', () => {
  const output = '普通日志\n⚠️ [已过期] pi 已于 2026-09-14 到期\n⚠️ [14 天内到期] xyflow'
  const { text, failed } = formatSummary([{ name: 'check:framework-boundary', status: 0, output, ms: 50 }])
  assert.deepEqual(failed, [])
  assert.match(text, /⚠️ \[已过期\] pi 已于 2026-09-14 到期/)
  assert.match(text, /⚠️ \[14 天内到期\] xyflow/)
  assert.doesNotMatch(text, /普通日志/)
})

test('汇总：失败项一次全部列出（不是第一项红就停），并给出只重跑失败项的命令', () => {
  const { text, failed } = formatSummary([
    { name: 'check:filesize', status: 1, output: 'a\nb', ms: 1000 },
    { name: 'check:self-written', status: 0, output: '', ms: 500 },
    { name: 'check:ipc-sender-binding', status: 1, output: 'c', ms: 800 },
  ])
  assert.equal(failed.length, 2)
  assert.match(text, /BLOCKED：2 项没过：check:filesize、check:ipc-sender-binding/)
  assert.match(text, /pnpm run check:filesize/)
  assert.match(text, /pnpm run check:ipc-sender-binding/)
  assert.doesNotMatch(text, /--only/, '重跑提示不走钩子入口，也没有缩小门岗集合的参数')
})

test('lint 子集：错误一律拦；警告只在比 base 多时拦并指出新增的那几条', () => {
  const warn = (ruleId, message) => ({ severity: 1, ruleId, message, line: 1, column: 1 })
  const error = (ruleId, message) => ({ severity: 2, ruleId, message, line: 2, column: 1 })
  assert.deepEqual(judgeLint([{ file: 'a.ts', head: [warn('x', 'm')], base: [warn('x', 'm')] }]), [], '存量警告不拦')
  assert.deepEqual(judgeLint([{ file: 'a.ts', head: [], base: [warn('x', 'm')] }]), [], '瘦身不拦')
  const more = judgeLint([{ file: 'a.ts', head: [warn('x', 'm'), warn('y', 'new')], base: [warn('x', 'm')] }])
  assert.equal(more.length, 1)
  assert.match(more[0], /警告 1 → 2/)
  assert.match(more[0], /新增 1:1 y new/)
  assert.equal(judgeLint([{ file: 'a.ts', head: [error('z', 'bad')], base: [error('z', 'bad')] }]).length, 1, '错误不看 base')
})

test('必红：单文件 .mts / .cts 改动必须触发 lint:changed（与 lint-changed.mjs 的 LINTABLE 一致，防漏跑 judgeComplexityReplacements）', () => {
  for (const file of ['electron/foo.mts', 'electron/bar.cts']) {
    assert.equal(LINT_GATE.when([file]), true, `${file} 应触发 LINT_GATE`)
    assert.ok(selectGates([file]).includes('lint:changed'), `selectGates([${file}]) 应包含 lint:changed`)
  }
  assert.equal(LINT_GATE.when(['docs/engineering/x.md']), false, '纯文档不该触发 LINT_GATE')
})

test('判据库被两边共用：推送前入口（check-pr-judgement）与合并前扫描（merge-preflight）都从 pr-body-criteria.mjs 判，谁也没有自己的设计卡实现', () => {
  for (const file of ['scripts/check-pr-judgement.mjs', 'scripts/merge-preflight.mjs']) {
    assert.match(read(file), /from '\.\/pr-body-criteria\.mjs'/, `${file} 没有 import 判据库`)
    assert.doesNotMatch(read(file), /function (?:checkDesignCard|checkIndependentAcceptance|checkEscapeContract|cellFilled|ledgerChanges)\b/, `${file} 里又长出了自己的判据实现`)
  }
  assert.match(read('scripts/pr-body-criteria.mjs'), /export function checkDesignCard/)
  assert.ok(!fs.existsSync(path.join(repoRoot, 'scripts/check-pr-body-gates.mjs')), '旧的正文门岗入口应已并入 pre-push-contracts.mjs（P1）')
})

test('钩子入口：pre-push 由分发入口 git-hook.mjs 指向 pre-push-contracts.mjs，钩子文件里不写脚本名，也没有绕过开关', () => {
  const table = JSON.parse(read('scripts/git-hooks.json'))
  assert.deepEqual(table['commit-msg'], [['scripts/check-direction-trailer.mjs']])
  assert.deepEqual(table['pre-commit'], [['scripts/check-no-secrets.mjs'], ['scripts/check-no-evidence-binaries.mjs']])
  assert.ok(selectGates(['docs/evidence/shot.png']).includes('check:no-evidence-binaries'))
  assert.deepEqual(gateCommands(pkg.scripts['check:no-evidence-binaries'], []), [['./scripts/check-no-evidence-binaries.mjs', '--diff']])
  assert.deepEqual(table['pre-push'], [['scripts/pre-push-contracts.mjs']])
  assert.doesNotMatch(read('scripts/install-git-hooks.cjs'), /pre-push-contracts/, '安装器不许再写死脚本名')
  const entry = read('scripts/pre-push-contracts.mjs')
  // 门岗名（如 check:push-bypass）是被跑的对象，不是旁路开关：先摘掉带引号的 check: 名字再查
  assert.doesNotMatch(entry.replace(/'check:[a-z-]+'/g, "''"), BYPASS_PATTERN)
})

test('绕过开关的判据本身有牙：NOMI_SKIP / NOMI_DISABLE / NOMI_OFF 都被拒，正文变量不误伤', () => {
  assert.match('process.env.NOMI_SKIP', BYPASS_PATTERN)
  assert.match('process.env.NOMI_DISABLE_GATES', BYPASS_PATTERN)
  assert.match('process.env.NOMI_OFF', BYPASS_PATTERN)
  assert.doesNotMatch('process.env.NOMI_PR_BODY_FILE', BYPASS_PATTERN)
  assert.doesNotMatch('process.env.NOMI_GIT_HOOK_DISPATCH', BYPASS_PATTERN)
})

test('按改动路径选门岗：只改 docs 不跑新增的；改 tests/ 跑临时目录与抄文案；改 src tsx 跑 tokens / vocabularies / controls；改 electron 跑退出守卫', () => {
  const docs = selectGates(['docs/a.md'])
  for (const name of ['check:tokens', 'check:vocabularies', 'check:controls', 'test:temp-helper', 'check:test-copy-literals', 'test:quit-lifecycle-guard']) assert.ok(!docs.includes(name), `docs 改动不该跑 ${name}`)
  const tests = selectGates(['tests/ux/x.walk.mjs'])
  assert.ok(tests.includes('test:temp-helper') && tests.includes('check:test-copy-literals'))
  assert.ok(!tests.includes('check:tokens'))
  const tsx = selectGates(['src/ui/A.tsx'])
  for (const name of ['check:tokens', 'check:vocabularies', 'check:controls', 'check:test-copy-literals']) assert.ok(tsx.includes(name), name)
  assert.ok(selectGates(['electron/main.ts']).includes('test:quit-lifecycle-guard'))
  assert.ok(selectGates(['scripts/control-contract-copy.mjs']).includes('test:control-contract'))
  assert.ok(selectGates(null).includes('test:control-contract'), '算不出改动 = 全跑')
})

test('契约：每道按路径选的新门岗都在 GATE_INPUTS 里登记，且扫描器会读的样例路径（css / mts / cts / 依赖脚本 / 基线）都选得中', () => {
  assert.deepEqual(Object.keys(SCANNER_READS).sort(), Object.keys(GATE_INPUTS).sort(), '样例表与输入声明的门岗集合必须一致')
  for (const [name, samples] of Object.entries(SCANNER_READS)) {
    for (const sample of samples) assert.ok(touchesGateInputs(name, [sample]), `${name} 应被 ${sample} 选中（扫描器会读它）`)
    assert.ok(!touchesGateInputs(name, ['docs/engineering/x.md']), `${name} 不该被纯文档选中`)
  }
})

test('契约：选择器只用 GATE_INPUTS，pre-push-contracts.mjs 里没有手写的这七道门岗的路径正则', () => {
  const entry = read('scripts/pre-push-contracts.mjs')
  for (const name of [...Object.keys(GATE_INPUTS), ...DERIVED_INPUT_GATES]) {
    const line = entry.split('\n').find((text) => text.includes(`name: '${name}'`))
    assert.ok(line, `${name} 应在入口里登记`)
    assert.match(line, /touchesGateInputs\(/, `${name} 的选择器必须来自 GATE_INPUTS`)
    assert.doesNotMatch(line, /\.test\(file\)/, `${name} 不许再手写路径正则`)
  }
})

test('结构：gates:contracts 的完整门列表（不按名字前缀过滤）里，每道门恰好声明一次——推送前跑 / 别名 / 只在 CI + 理由', () => {
  assert.ok(CI_GATES.length >= 80, `解析出的门数量不对：${CI_GATES.length}`)
  assert.deepEqual(declarationProblems(CI_GATES, PRE_PUSH_NAMES), [])
})

test('必红：新登记的门（不管叫 check: / test: / run: 什么）没在选择表声明就红；改名、重复声明、别名指向无关门、陈旧项都红', () => {
  const base = { aliases: PRE_PUSH_ALIASES, ciOnly: CI_ONLY, partial: PARTIAL_LOCAL }
  // 新门：名字不带 check: 前缀也必须被要求声明
  assert.match(declarationProblems([...CI_GATES, 'test:new-gate'], PRE_PUSH_NAMES).join('\n'), /test:new-gate：没有声明/)
  assert.match(declarationProblems([...CI_GATES, 'run:policy'], PRE_PUSH_NAMES).join('\n'), /run:policy：没有声明/)
  // 改名：旧名还在声明里 = 陈旧项；新名没声明
  const renamed = CI_GATES.map((gate) => (gate === 'check:site' ? 'check:site-v2' : gate))
  const renamedProblems = declarationProblems(renamed, PRE_PUSH_NAMES).join('\n')
  assert.match(renamedProblems, /check:site-v2：没有声明/)
  assert.match(renamedProblems, /check:site：CI_ONLY 里的陈旧项/)
  // 重复声明：同一道门既推送前跑又只在 CI
  const dup = [...PRE_PUSH_NAMES].find((name) => CI_GATES.includes(name))
  assert.ok(dup)
  const dupOnly = [...CI_ONLY, { reason: '重复声明探针（故意）', gates: [dup] }]
  assert.match(declarationProblems(CI_GATES, PRE_PUSH_NAMES, { ...base, ciOnly: dupOnly }).join('\n'), new RegExp(`${dup}：重复声明`))
  // 别名指向不存在的推送前门岗
  const badAlias = { ...PRE_PUSH_ALIASES, 'check:test-temp-static': { by: 'check:no-such-gate', note: 'x' } }
  assert.match(declarationProblems(CI_GATES, PRE_PUSH_NAMES, { ...base, aliases: badAlias }).join('\n'), /别名指向不存在的推送前门岗/)
  // PARTIAL_LOCAL 里的门必须同时是 CI_ONLY
  const badPartial = { ...PARTIAL_LOCAL, 'check:filesize': { by: 'lint:changed', note: 'x' } }
  assert.match(declarationProblems(CI_GATES, PRE_PUSH_NAMES, { ...base, partial: badPartial }).join('\n'), /check:filesize：PARTIAL_LOCAL 里的门必须同时是 CI_ONLY/)
})

test('check:i18n 如实标成「只在 CI 跑」：不再有同名别名掩盖只覆盖了一部分，部分覆盖单独点名', () => {
  assert.ok(!('check:i18n' in PRE_PUSH_ALIASES))
  assert.ok(CI_ONLY.some((group) => group.gates.includes('check:i18n')))
  assert.equal(PARTIAL_LOCAL['check:i18n'].by, 'check:test-copy-literals')
  assert.ok(PRE_PUSH_NAMES.has('check:test-copy-literals'))
})

function typecheckFixture(t) {
  const root = makeTempDir('typecheck-selector-')
  t.after(() => {
    clearTypecheckCoverageCache()
    cleanupTestTemp(root)
  })
  const roots = ['covered.ts', 'covered-js.js', 'covered-jsx.jsx', 'covered-mjs.mjs', 'covered.cjs']
  for (const file of [...roots, 'uncovered.mjs']) fs.writeFileSync(path.join(root, file), 'export {}\n')
  for (const config of TYPECHECK_SHARED_CONFIGS) fs.writeFileSync(path.join(root, config), '{}\n')
  for (const [label, config] of Object.entries(TYPECHECK_PROJECTS)) {
    const dir = path.dirname(path.join(root, config))
    fs.mkdirSync(dir, { recursive: true })
    const files = label === 'nativeTest' ? roots : ['covered.ts']
    fs.writeFileSync(path.join(root, config), JSON.stringify({
      compilerOptions: { allowJs: label === 'nativeTest', jsx: 'preserve' },
      include: files.map((file) => path.relative(dir, path.join(root, file)).split(path.sep).join('/')),
    }))
  }
  return { root, roots }
}

test('typecheck 夹具：allowJs 的 CJS 根文件单独改必须选中，所有 JS 根文件同样遵循真实覆盖', (t) => {
  const { root, roots } = typecheckFixture(t)
  const compiled = programRootFiles(TYPECHECK_PROJECTS.nativeTest, root)
  for (const file of ['covered.cjs', ...roots]) {
    assert.ok(compiled.includes(file), `${file} 必须先被真实 tsconfig 展开为根文件`)
    assert.equal(touchesTypecheck([file], root), true, `${file} 是根文件，单独修改必须选中 typecheck`)
  }
})

test('typecheck 夹具反例：未覆盖 MJS 不选中；TS、配置、side inputs 与混合输入保持原语义', (t) => {
  const { root } = typecheckFixture(t)
  assert.equal(touchesTypecheck(['uncovered.mjs'], root), false)
  assert.equal(touchesTypecheck([], root), false)
  for (const file of ['covered.ts', ...Object.values(TYPECHECK_PROJECTS), ...TYPECHECK_SHARED_CONFIGS,
    'other/tsconfig.devlab.json', 'package.json', 'pnpm-lock.yaml', 'scripts/test-types-baseline.json']) {
    assert.equal(touchesTypecheck([file], root), true, file)
  }
  assert.equal(touchesTypecheck(['uncovered.mjs', 'covered.cjs'], root), true)
})

test('typecheck 不覆盖的目录诚实地不选中（tests/ux 的 tsx、evals 非 test、packages 等），（tsconfig 配置文件本身另测：任何 tsconfig*.json 都选中）', () => {
  for (const file of ['tests/ux/fixtures/foo.tsx', 'tests/ux/walk.ts', 'tests/agent-system/schema.mts', 'evals/director/binding.ts', 'packages/p/index.ts', 'workers/w.ts']) {
    assert.equal(touchesGateInputs('typecheck', [file]), false, `${file} 不在任何 tsc program 里，不该选中 typecheck`)
  }
  assert.ok(TYPECHECK_NOT_COVERED.length >= 4, '不覆盖的目录要在选择表里如实标明')
  // 影响结果的非根文件：依赖版本、棘轮基线、公共配置
  for (const file of ['package.json', 'pnpm-lock.yaml', 'scripts/test-types-baseline.json', 'tsconfig.base.json', 'tsconfig.app.json']) assert.ok(touchesGateInputs('typecheck', [file]), file)
})

test('解析器：gates:contracts 的门不按名字前缀过滤（test: / run: 开头的新门也解析得出来），--advisory 是参数不是门', () => {
  const parsed = parseContractGates('python3 scripts/with-gates-lock.py -- node scripts/run-gates-contracts.mjs --advisory=check:a check:b test:new-gate run:policy typecheck')
  assert.deepEqual(parsed.gates, ['check:b', 'test:new-gate', 'run:policy', 'typecheck'])
  assert.deepEqual(parsed.advisory, ['--advisory=check:a'])
  assert.throws(() => parseContractGates('node something-else.mjs a b'), /找不到 run-gates-contracts/)
})

test('必红：改了 typecheck 自己的入口脚本（typecheck.mjs / check-test-types.mjs / lib/typecheckProjects.mjs）或任何 tsconfig*.json → 选中 typecheck', () => {
  for (const file of ['scripts/typecheck.mjs', 'scripts/check-test-types.mjs', 'scripts/lib/typecheckProjects.mjs', 'tsconfig.devlab.json', 'tests/agent-system/tsconfig.json', 'electron/tsconfig.pi.json']) {
    assert.ok(touchesGateInputs('typecheck', [file]), `${file} 应选中 typecheck`)
    assert.ok(selectGates([file]).includes('typecheck'), `selectGates([${file}]) 应包含 typecheck`)
  }
})

test('通用规则：每道推送前门的实现脚本（package.json 命令 / argv 引用的脚本及其 import 闭包）被改时，选中这道门本身', () => {
  const names = [...PRE_PUSH_GATES.map((gate) => gate.name), ...SCAN_TESTS.map((scan) => scan.name), LINT_GATE.name]
  let checked = 0
  for (const name of names) {
    const entries = gateEntryFiles(name)
    if (entries.length === 0) continue // 命令里没有仓库内脚本（理论上不该发生）
    for (const entry of entries.filter((file) => /^scripts\//.test(file))) {
      assert.ok(selectGates([entry]).includes(name), `改了 ${entry} 应选中 ${name}`)
      checked += 1
    }
  }
  assert.ok(checked > 40, `核对的 (门, 实现脚本) 对太少：${checked}`)
  // 之前漏过的例子：ipc-sender-binding 只看 electron/，它自己的脚本被改却不会选中它
  assert.ok(selectGates(['scripts/check-ipc-sender-binding.mjs']).includes('check:ipc-sender-binding'))
})

// ── 相关单测（#1148：改了 build-electron.mjs，electron-build.test.mjs 必红，推送前只跑固定几条）──────────────────────

/** 本文件里起子进程的唯一入口：CI 的 *_BASE_REF / NOMI_CHANGED_BASE 置空，子进程不会拿整个 PR 的 diff 当夹具 diff（协调会话 10-09 提醒）。 */
const isolatedRun = (argv, env, options) => {
  const blanked = Object.fromEntries(Object.keys(process.env).filter((key) => /_BASE_REF$/.test(key) || key === 'NOMI_CHANGED_BASE').map((key) => [key, '']))
  return runNode(argv, { ...blanked, ...env }, options)
}

test('必红：整体超时的「杀树 + 等树退净 + 回收」期间，被杀子进程的 close 不能让任务池先跑完——期限的结果压过池的结果，期限之后不再起新任务', async () => {
  // 杀树要等几毫秒，这期间被杀子进程的 close 事件会让两个任务先结束；早先 runWithDeadline 一到期就同步 resolve，现在要等回收，
  // 池要是先 resolve，整体超时就被当成「全跑完了」（check:claude-hooks 的同名用例在 CI 才红过一次）。第三个任务排在池里，期限一到就不许再起。
  let started = 0
  const tasks = [0, 1, 2].map((index) => async () => {
    started += 1
    return { name: `probe:${index}`, ...(await isolatedRun(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 60_000, name: `probe:${index}` })) }
  })
  const outcome = await runWithDeadline(tasks, 2, 1500)
  assert.equal(outcome.timedOut, true, '整体超时被当成了「全跑完了」')
  assert.equal(outcome.stillRunning.length, 2)
  assert.equal(started, 2, '期限之后不该再起新任务')
})

test('结构：本文件里只有 isolatedRun 一处直接起子进程（runNode 只调用一次），谁绕开它就红', () => {
  const source = read('scripts/pre-push-structure.node-test.mjs')
  assert.equal(source.match(/\brunNode\(/g).length, 1, 'runNode 的调用只许出现在 isolatedRun 里')
  assert.doesNotMatch(source.replace(/^\s*\/\/.*$/gm, ''), /\b(?:spawn|spawnSync|execFileSync|execSync|exec)\(/, '本文件不许直接起子进程')
})

test('结构：scripts/ 里 spawn 出来的子进程统一走 processTree；直接 kill 只能是具名生命周期例外', () => {
  const files = gitPaths(['ls-files', 'scripts'], { cwd: repoRoot })
    .filter((file) => /\.(?:mjs|cjs|js)$/.test(file) && file !== 'scripts/lib/processTree.mjs')
  const directKillFiles = files.filter((file) => /\.kill\s*\(/.test(read(file).replace(/\bprocess\.kill\s*\(/g, '')))
  assert.deepEqual(directKillFiles.sort(), Object.keys(DIRECT_KILL_EXCEPTIONS).sort(), `未登记的直接 kill：${directKillFiles.join('、')}`)
  for (const [file, reason] of Object.entries(DIRECT_KILL_EXCEPTIONS)) {
    assert.ok(reason.length >= 20, `${file} 的直接 kill 例外理由太短`)
  }
  const helper = read('scripts/lib/processTree.mjs')
  assert.match(helper, /process\.kill\(-pid, signal\)/, 'POSIX 必须按负 pid 终止进程组；退回 child.kill 不能过结构门')
  assert.match(helper, /taskkill.*\/T.*\/F/s, 'Windows 必须保留 taskkill /T /F')
})

test('结构：杀进程树只在临时目录主人 _test-temp.mjs 的 terminateAndReclaim 里；推送前门岗一处直接杀都没有，单门超时与整体超时各经它一次', () => {
  // 2026-12-05 起杀后回收归临时目录的唯一主人（复盘 docs/engineering/direction-checks/2026-12-05-pre-push-timeout-soft-pass.md）。
  const callsIn = (file) => {
    const ast = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)
    const enclosingFunction = (node) => {
      for (let current = node.parent; current; current = current.parent) if (ts.isFunctionDeclaration(current) && current.name) return current.name.text
      return null
    }
    const kills = []
    const terminations = []
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        if (node.expression.text === 'killProcessTree') kills.push(enclosingFunction(node))
        if (node.expression.text === 'terminateAndReclaim') terminations.push(enclosingFunction(node))
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
    return { kills, terminations }
  }
  const owner = callsIn('scripts/_test-temp.mjs')
  assert.ok(owner.kills.length > 0, '没找到 killProcessTree 的调用：结构变了，这条测试要跟着改')
  assert.deepEqual([...new Set(owner.kills)], ['terminateAndReclaim'], `主人里直接杀进程树、不经 terminateAndReclaim 的口子：${JSON.stringify(owner.kills)}`)
  const runner = callsIn('scripts/pre-push-contracts.mjs')
  assert.deepEqual(runner.kills, [], '推送前门岗不许自己杀进程树（杀了就得收，收归临时目录主人）')
  assert.deepEqual(runner.terminations.sort(), ['runNode', 'runWithDeadline'], '单门超时（runNode）与整体超时（runWithDeadline）都要走 terminateAndReclaim')
  assert.doesNotMatch(read('scripts/pre-push-contracts.mjs'), /function treeGone|terminateAndReclaim\s*\(children\)\s*\{/, '杀后回收的实现不许回到门岗里')
})

test('必红：钩子环境里的 GIT_DIR / GIT_INDEX_FILE 等不传给门岗与测试子进程（10-10 测试的 git init 把真仓库改成 bare）', async () => {
  const probe = ['-e', 'process.stdout.write(JSON.stringify(Object.keys(process.env).filter((k) => /^GIT_/.test(k))))']
  const result = await isolatedRun(probe, { GIT_DIR: 'C:/should-not-leak/.git', GIT_INDEX_FILE: 'x', GIT_WORK_TREE: 'y', GIT_COMMON_DIR: 'z' }, { name: 'git-env-probe', timeoutMs: 20_000 })
  assert.equal(result.status, 0, result.output)
  assert.deepEqual(JSON.parse(result.output), [])
})

test('必红：造一个改了 build 脚本的改动集 → 选中 scripts/electron-build.test.mjs（vitest 依赖图看不见它：它用计算路径动态 import + 拷贝文件名清单）', () => {
  for (const changed of ['scripts/build-electron.mjs', 'scripts/electron-build-artifacts.mjs']) {
    const selection = relatedTests([changed], { root: repoRoot })
    assert.ok(selection.vitest.includes('scripts/electron-build.test.mjs'), `${changed} 应选中 electron-build.test.mjs，实际：${JSON.stringify(selection)}`)
  }
})

test('必红：起浏览器 / 页面服务的测试不进推送前（只在 CI 跑），列入 browser 计数；识别靠 import playwright 的结构信号', async () => {
  // 改动的就是这个浏览器测试：不进 vitest 车道，进 browser 清单
  const own = relatedTests(['tests/ux/creation-sidebar-delete.test.mjs'], { root: repoRoot })
  assert.ok(!own.vitest.includes('tests/ux/creation-sidebar-delete.test.mjs'), JSON.stringify(own))
  assert.ok(own.browser.includes('tests/ux/creation-sidebar-delete.test.mjs'), JSON.stringify(own))
  // 识别信号：静态 / 动态 import / require playwright(-core)；只在字符串里提到不算
  assert.equal(startsBrowser("import { chromium } from 'playwright'\n"), true)
  assert.equal(startsBrowser("const { _electron } = await import('playwright-core')\n"), true)
  assert.equal(startsBrowser("const { chromium } = require('playwright')\n"), true)
  assert.equal(startsBrowser("const text = 'see playwright docs'\n"), false)
  assert.equal(startsBrowser("import { createServer } from 'vite'\n"), false)
  assert.equal(startsBrowser("import {\n  chromium,\n} from 'playwright'\n"), true)
  // 钩子输出：点名「交给 CI」并给数量
  const done = await runRelatedTests({ vitest: [], node: [], browser: ['tests/ux/a.test.mjs', 'tests/ux/b.test.mjs'], skipped: [], truncated: 0 }, isolatedRun)
  assert.match(done.note, /2 个起浏览器的测试交给 CI/)
  assert.match(done.note, /tests\/ux\/a\.test\.mjs/)
})

test('必红：按真正的模块引用匹配，裸词 main 不再命中 origin/main（改 src/main.tsx 不连带选中一片测试）', () => {
  assert.equal(tokenReferences('origin/main', 'scripts/x.test.mjs', 'src/main.tsx'), false)
  assert.equal(tokenReferences('main', 'scripts/x.test.mjs', 'src/main.tsx'), false)
  assert.equal(tokenReferences('./main', 'src/main.test.tsx', 'src/main.tsx'), true)
  assert.equal(tokenReferences('../main', 'src/ui/a.test.tsx', 'src/main.tsx'), true)
  assert.equal(tokenReferences('../main', 'electron/a.test.ts', 'src/main.tsx'), false)
  assert.equal(tokenReferences('src/main', 'tests/a.test.mjs', 'src/main.tsx'), true)
  assert.equal(tokenReferences('@/main', 'src/ui/a.test.tsx', 'src/main.tsx'), true)
  assert.equal(tokenReferences('main.tsx', 'tests/a.test.mjs', 'src/main.tsx'), true)
  assert.equal(tokenReferences('build-electron.mjs', 'scripts/electron-build.test.mjs', 'scripts/build-electron.mjs'), true)
  assert.equal(tokenReferences('./Foo', 'src/a.test.tsx', 'src/Foo/index.ts'), true)
  assert.equal(tokenReferences('../Foo/index', 'src/x/a.test.tsx', 'src/Foo/index.ts'), true)
  const selection = relatedTests(['src/main.tsx'], { root: repoRoot })
  const all = [...selection.vitest, ...selection.node]
  for (const file of ['scripts/merge-preflight.node-test.mjs', 'scripts/git-delivery.node-test.mjs', 'electron/logging/logger.test.ts', 'electron/quitLifecycleGuard.test.ts']) {
    assert.ok(!all.includes(file), `${file} 只写了 'origin/main' 之类字样，不该被 src/main.tsx 选中`)
  }
})

test('选择规则：改动的测试自己、同名测试、按引号提到它的测试都选中；纯文档 / 配置不触发；node:test 与 vitest 分路', () => {
  assert.deepEqual(relatedTests(['docs/engineering/x.md', 'package.json'], { root: repoRoot }), { vitest: [], node: [], browser: [], skipped: [], truncated: 0 })
  // 改动的测试文件本身
  assert.deepEqual(relatedTests(['scripts/electron-build.test.mjs'], { root: repoRoot }).vitest, ['scripts/electron-build.test.mjs'])
  // 同名约定：foo.mjs ↔ foo.node-test.mjs
  assert.ok(relatedTests(['scripts/check-test-waits.mjs'], { root: repoRoot }).node.includes('scripts/check-test-waits.node-test.mjs'))
  // 已有别的门岗跑的测试不重复
  assert.ok(!relatedTests(['scripts/check-test-waits.mjs'], { root: repoRoot, exclude: new Set(['scripts/check-test-waits.node-test.mjs']) }).node.includes('scripts/check-test-waits.node-test.mjs'))
  // 文件主名规则
  assert.equal(stemOf('src/ui/Foo.test.tsx'), 'Foo')
  assert.equal(stemOf('scripts/a.node-test.mjs'), 'a')
  // 上限：超出的如实计数
  const capped = relatedTests(['scripts/_test-temp.mjs'], { root: repoRoot, maxFiles: 3 })
  assert.equal(capped.vitest.length + capped.node.length, 3)
  assert.ok(capped.truncated > 0)
  assert.ok(MAX_RELATED_FILES >= 10)
})

test('参数键矩阵三个供应商组都由原命令和共用量具的相关单测收集', () => {
  const prefix = 'electron/parity/paramsKeysByMode'
  assert.ok(pkg.scripts['test:parity-matrix'].split(/\s+/).includes(prefix), '完整命令不能只点一个文件')
  const selection = relatedTests(['tests/parity/paramsKeysByMode.testkit.ts'], { root: repoRoot })
  for (const group of ['', '.apimart', '.runway-kie']) {
    const file = `${prefix}${group}.matrix.test.ts`
    assert.ok(selection.vitest.includes(file), `改共用量具必须选中 ${file}`)
  }
})

test('慢测试不进相关单测：pre-push-contracts 与重 parity 矩阵被命中时进 skipped 并写明原因，快对拍单测仍在 vitest 选测中', () => {
  const selection = relatedTests(['scripts/pre-push-contracts.mjs'], { root: repoRoot })
  assert.ok(!selection.node.includes('scripts/pre-push-contracts.node-test.mjs'))
  assert.ok(selection.skipped.some((item) => item.file === 'scripts/pre-push-contracts.node-test.mjs' && /pre-push-structure/.test(item.reason)))

  const paritySelection = relatedTests(['electron/shared/modelArchetypes/index.ts'], { root: repoRoot })
  for (const matrixFile of [
    'electron/parity/officialWire.matrix.test.ts',
    'electron/parity/paramValueType.parity.test.ts',
    'electron/parity/draftNodeSendParity.test.ts',
  ]) {
    assert.ok(!paritySelection.vitest.includes(matrixFile), `${matrixFile} 不应拖垮 test:related 预算`)
    assert.ok(paritySelection.skipped.some((item) => item.file === matrixFile && /test:parity-matrix/.test(item.reason)), `应注明 ${matrixFile} 在 CI 与 test:parity-matrix 跑`)
  }
  assert.ok(paritySelection.vitest.some((file) => file.startsWith('electron/parity/') && !file.endsWith('.matrix.test.ts')), '快 parity 单测必须留在 test:related')

  for (const file of Object.keys(SLOW_TEST_FILES)) assert.ok(fs.existsSync(path.join(repoRoot, file)), `SLOW_TEST_FILES 里的 ${file} 已不存在`)
})

test('慢变异门岗自检不进相关单测，且仍由 gates:contracts 执行', () => {
  const contractTokens = new Set(pkg.scripts['gates:contracts'].split(/\s+/))
  const cases = [
    ['scripts/check-mcp-operation-constructible.mjs', 'scripts/check-mcp-operation-constructible.node-test.mjs', 'check:mcp-operation-constructible'],
    ['scripts/check-verb-host-conformance.mjs', 'scripts/check-verb-host-conformance.node-test.mjs', 'check:verb-host-conformance'],
    ['scripts/check-model-face-frozen.mjs', 'scripts/check-model-face-frozen.node-test.mjs', 'check:model-face-frozen'],
  ]
  for (const [gateFile, testFile, scriptName] of cases) {
    const selection = relatedTests([gateFile], { root: repoRoot })
    assert.ok(!selection.node.includes(testFile), `${testFile} 不应进入 test:related`)
    assert.ok(selection.skipped.some((item) => item.file === testFile && item.reason.includes(scriptName)), `skipped 原因应注明 ${scriptName}`)
    assert.ok(contractTokens.has(scriptName), `package.json gates:contracts 必须继续包含 ${scriptName}`)
  }
})

test('假慢测试（永不退出）→ 到上限被终止、状态保持 124（不改成 0）、note 点名文件；真红的测试照样红', async (t) => {
  // 没跑完就写没跑完：这里只交状态，拦不拦由 formatSummary 一处定。
  const { result: timedOut, file: slow } = await readyTreeTimeout(t, (file, budgetMs) =>
    runRelatedTests({ vitest: [], node: [file], browser: [], skipped: [], truncated: 0 }, isolatedRun, { budgetMs }))
  assert.equal(timedOut.status, 124, '没跑完不许写成通过')
  assert.ok(timedOut.note.includes(slow), '要点名没跑完的文件')
  const dir = makeTempDir('nomi-related-red-')
  const red = path.join(dir, 'red.node-test.mjs')
  fs.writeFileSync(red, ["import test from 'node:test'", "import assert from 'node:assert/strict'", "test('red', () => assert.equal(1, 2))", ''].join('\n'))
  const failed = await runRelatedTests({ vitest: [], node: [red], browser: [], skipped: [], truncated: 0 }, isolatedRun, { budgetMs: 60_000 })
  assert.notEqual(failed.status, 0, '上限内真红必须拦')
})

test('必红：被选中的 node:test 要加载 .mts / .ts（CI 里是 tsx --test 跑的那类）→ 相关单测也能真跑通，不再 ERR_UNKNOWN_FILE_EXTENSION', async () => {
  const dir = makeTempDir('nomi-related-tsx-')
  const helper = path.join(dir, 'helper.mts')
  const needsTsx = path.join(dir, 'needs-tsx.node-test.mjs')
  fs.writeFileSync(helper, 'export const answer: number = 42')
  fs.writeFileSync(needsTsx, ["import test from 'node:test'", "import assert from 'node:assert/strict'", "import { pathToFileURL } from 'node:url'", "test('加载 .mts', async () => {", `  const mod = await import(pathToFileURL(${JSON.stringify(helper)}).href)`, '  assert.equal(mod.answer, 42)', '})', ''].join(String.fromCharCode(10)))
  const result = await runRelatedTests({ vitest: [], node: [needsTsx], browser: [], skipped: [], truncated: 0 }, isolatedRun, { budgetMs: 60_000 })
  assert.equal(result.status, 0, result.output)
  assert.match(result.note, /node:test 1 个文件通过/)
  assert.deepEqual([...NODE_TEST_ARGV_PREFIX], ['--import', 'tsx', '--test'])
})

test('登记（C）：相关单测与结构门岗在选择表 / 输入声明 / 入口里都登记了，删掉任何一处这里就红', async () => {
  // 结构门岗：SCAN_TESTS + GATE_INPUTS + SCANNER_READS 三处
  assert.ok(SCAN_TESTS.some((scan) => scan.name === 'test:pre-push-structure' && scan.argv.includes('scripts/pre-push-structure.node-test.mjs')), 'SCAN_TESTS 缺 test:pre-push-structure')
  assert.ok('test:pre-push-structure' in GATE_INPUTS, 'GATE_INPUTS 缺 test:pre-push-structure')
  assert.ok('test:pre-push-structure' in SCANNER_READS, 'SCANNER_READS 缺 test:pre-push-structure')
  // 改了门岗登记相关文件 → 一定选中结构门岗（B）
  for (const file of ['package.json', 'scripts/pre-push-gate-inputs.mjs', 'scripts/pre-push-gate-table.mjs', 'scripts/pre-push-contracts.mjs', 'scripts/pre-push-related-tests.mjs', 'scripts/pre-push-structure.node-test.mjs']) {
    assert.ok(selectGates([file]).includes('test:pre-push-structure'), `改了 ${file} 应选中 test:pre-push-structure`)
  }
  assert.ok(!selectGates(['docs/engineering/x.md']).includes('test:pre-push-structure'))
  // CI 里仍然跑它（check:claude-hooks 的命令列着）；慢的那份真入口测试拆到 check:claude-hooks-real-entry，两处合起来一份不少
  assert.match(pkg.scripts['check:claude-hooks'], /pre-push-structure\.node-test\.mjs/)
  assert.doesNotMatch(pkg.scripts['check:claude-hooks'], /pre-push-contracts\.node-test\.mjs/, '重测试不能在两处各跑一遍')
  assert.match(pkg.scripts['check:claude-hooks-real-entry'], /pre-push-contracts\.node-test\.mjs/)
  assert.ok(CI_ONLY.some((group) => group.gates.includes('check:claude-hooks-real-entry')), '新拆出的门要在推送前门表里表态')
  // 改了门表 / 入口 / package.json 仍选中结构门岗（它盯着上面这几条）；真入口那份整份只在 CI
  for (const file of ['scripts/pre-push-contracts.mjs', 'scripts/pre-push-contracts.node-test.mjs', 'scripts/pre-push-gate-table.mjs', 'package.json']) {
    assert.ok(selectGates([file]).includes('test:pre-push-structure'), `改了 ${file} 应选中 test:pre-push-structure`)
  }
  // 三分片互不重叠且并集等于全部 30 条业务用例（除共用的重门岗预算护栏外，不允许裸 test( 绕过分片）
  const realEntrySource = read('scripts/pre-push-contracts.node-test.mjs')
  const bareTests = [...realEntrySource.matchAll(/^test\((.*)$/gm)].map((match) => match[1])
  assert.equal(bareTests.length, 1, `pre-push-contracts.node-test.mjs 只允许 1 条共用预算护栏用裸 test(，实际：${bareTests.join(' | ')}`)
  assert.match(bareTests[0], /HEAVY_HOOK_RUN_BUDGET/, '唯一的裸 test( 必须是每片都跑的预算护栏')
  const shardEntries = [...realEntrySource.matchAll(/^shardTest\(([^,]+),\s*'([^']+)'/gm)]
  const byShard = { 1: [], 2: [], 3: [] }
  const seenNames = new Set()
  for (const [, rawShard, title] of shardEntries) {
    assert.ok(['1', '2', '3'].includes(rawShard.trim()), `未知分片 ${rawShard}：${title}`)
    assert.ok(!seenNames.has(title), `重复用例名：${title}`)
    seenNames.add(title)
    byShard[Number(rawShard)].push(title)
  }
  assert.equal(byShard[1].length + byShard[2].length + byShard[3].length, 30, '三片业务用例并集必须恰好覆盖全部 30 条（零遗漏零重复）')
  assert.ok(byShard[1].length > 0 && byShard[2].length > 0 && byShard[3].length > 0, '每个分片都必须非空')
  assert.match(realEntrySource, /HOOK_ENTRY_SHARD_BUDGETS = Object\.freeze\(\{ 1: 1, 2: 2, 3: 1 \}\)/)
  // 相关单测：源码改动选中、纯文档不选、算不出改动全选；入口里真的接了线
  for (const platform of ['darwin', 'linux']) {
    assert.ok(selectGates(['src/ui/A.tsx'], platform).includes(RELATED_TESTS_GATE.name))
    assert.ok(selectGates(['scripts/foo.mjs'], platform).includes(RELATED_TESTS_GATE.name))
    assert.ok(!selectGates(['docs/engineering/x.md'], platform).includes(RELATED_TESTS_GATE.name))
    assert.ok(selectGates(null, platform).includes(RELATED_TESTS_GATE.name))
  }
  // Windows 只少相关单测这一项，类型、lint、合同一项不少
  for (const files of [['src/ui/A.tsx'], ['scripts/foo.mjs'], null]) {
    assert.deepEqual(selectGates(files, 'win32'), selectGates(files, 'linux').filter((name) => name !== RELATED_TESTS_GATE.name))
  }
  const entry = read('scripts/pre-push-contracts.mjs')
  assert.match(entry, /runRelatedGate\(files, selected\)/, '入口没接相关单测')
  assert.match(entry, /select\(files, \{ root: repoRoot, exclude \}\)[\s\S]{0,80}run\(selection, runNode\)/, '相关单测这道门要先挑再跑')
  const list = await isolatedRun(['scripts/pre-push-contracts.mjs', '--list'])
  assert.equal(list.status, 0, list.output)
  assert.equal(list.output.split('\n')[0], `推送前门岗：${[...selectGates(null), ...BODY_GATES].join('、')}`)
})

// ── 挑不出来 = 结果未知 = 不放行（2026-12-06 同类收口：以前「算不出改动」「挑选报错」都写 status 0 +「CI 会跑」）────────────
test('必红：相关单测挑不出来（算不出改动 / 挑选报错）→ 非零，说清原因和怎么重跑；不许写「CI 会跑」当通过', async () => {
  let ran = false
  const run = async () => { ran = true; return { name: RELATED_TESTS_GATE.name, status: 0, output: '', ms: 0 } }
  const unknown = await runRelatedGate(null, new Set(), { run })
  assert.notEqual(unknown.status, 0, '算不出改动不许当通过')
  assert.match(unknown.note, /结果未知/)
  assert.match(unknown.note, /git fetch origin main/, '要说怎么重跑')
  assert.doesNotMatch(unknown.note, /CI 会跑/)
  const broken = await runRelatedGate(['src/ui/A.tsx'], new Set(), { select: () => { throw new Error('依赖图读坏了') }, run })
  assert.notEqual(broken.status, 0, '挑选报错不许当通过')
  assert.match(broken.note, /挑相关单测失败（依赖图读坏了）/)
  assert.match(broken.note, /结果未知/)
  assert.doesNotMatch(broken.note, /CI 会跑/)
  assert.equal(ran, false, '挑不出来就不该假装跑过')
  const { text, failed } = formatSummary([{ name: RELATED_TESTS_GATE.name, ...broken }])
  assert.deepEqual(failed.map((result) => result.name), [RELATED_TESTS_GATE.name])
  assert.match(text, /BLOCKED/)
  assert.doesNotMatch(read('scripts/pre-push-contracts.mjs'), /status: 0,[^\n]*CI 会跑/, '入口里不许再有「status 0 + CI 会跑」')
})

test('正例：挑得出来时照常先挑再跑，跑的结果原样返回（绿就是绿）', async () => {
  const picked = { vitest: ['a.test.ts'], node: [], browser: [], skipped: [], truncated: 0 }
  let got = null
  const result = await runRelatedGate(['src/ui/A.tsx'], new Set(), {
    select: (files) => { assert.deepEqual(files, ['src/ui/A.tsx']); return picked },
    run: async (selection) => { got = selection; return { name: RELATED_TESTS_GATE.name, status: 0, output: 'ok', ms: 1 } },
  })
  assert.equal(got, picked)
  assert.equal(result.status, 0)
})

// ── 没跑完不拦，真红才拦（2026-12-27 换掉 2026-12-05 的「超时不放行」：机器一忙就把没错的代码拦在外面）──────────────

const hungGate = (name) => isolatedRun(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 1000, name }).then((result) => ({ name, ...result }))
const NOT_FINISHED = /⏱ typecheck[^\n]*没跑完，云端会跑完整的，红了照样合不进主线/

test('只有没跑完、没有真红 → 放行；照实写没跑完，不打绿勾', async () => {
  // 走和钩子同一个 runScanTest；改动清单真的交给了 typecheck（#1799 的三个文件）
  const files = ['electron/agentLane/laneProviderGuard.mts', 'electron/agentLane/laneHostDrive.mts', 'electron/agentLane/laneModelProvider.mts']
  assert.ok(selectGates(files).includes('typecheck'), '这三个文件必须选中 typecheck')
  const typecheck = SCAN_TESTS.find((scan) => scan.name === 'typecheck')
  assert.deepEqual(JSON.parse(typecheck.envFor(files).NOMI_TYPECHECK_PATHS), files, '按改动挑份：改动清单要交给 typecheck.mjs')
  assert.deepEqual(typecheck.envFor(null), {}, '算不出改动就不交，五份全跑')
  const hung = await runScanTest({ ...typecheck, argv: ['-e', 'setInterval(() => {}, 1000)'] }, files, { timeoutMs: 1000 })
  assert.equal(hung.status, 124, '状态照实是 124，不改成 0')
  const { text, failed } = formatSummary([hung, { name: 'check:filesize', status: 0, output: '', ms: 5 }])
  assert.deepEqual(failed, [], '没有真红就不拦')
  assert.match(text, NOT_FINISHED)
  assert.doesNotMatch(text, /✅ typecheck|BLOCKED/)
})

test('没跑完加一条真红 → 拦，只点名真红的；只有真红 → 拦', async () => {
  const red = { name: 'check:filesize', status: 1, output: '超了 3 行', ms: 5 }
  const mixed = formatSummary([await hungGate('typecheck'), red])
  assert.deepEqual(mixed.failed.map((result) => result.name), ['check:filesize'])
  assert.match(mixed.text, NOT_FINISHED)
  assert.match(mixed.text, /BLOCKED：1 项没过：check:filesize/)
  assert.deepEqual(formatSummary([red]).failed, [red])
})

test('整个钩子到总时限：期限前跑出的真红还在、照拦；被终止的和没轮到的都算没跑完、不算红', async () => {
  const tasks = (first) => [async () => first, () => hungForever('typecheck'), async () => ({ name: 'lint:changed', status: 1, output: '', ms: 1 })]
  const hungForever = async (name) => ({ name, ...(await isolatedRun(['-e', 'setInterval(() => {}, 1000)'], {}, { timeoutMs: 60_000, name })) })
  const names = ['check:filesize', 'typecheck', 'lint:changed']
  for (const [status, blocked] of [[1, ['check:filesize']], [0, []]]) {
    // 同时只跑一个：到期时第二道正在跑，第三道还没轮到
    const outcome = await runWithDeadline(tasks({ name: 'check:filesize', status, output: '', ms: 1 }), 1, 1500)
    assert.equal(outcome.timedOut, true)
    const results = withUnfinished(outcome.results, names)
    assert.deepEqual(results.map((result) => [result.name, result.status]), [['check:filesize', status], ['typecheck', 124], ['lint:changed', 124]])
    assert.deepEqual(formatSummary(results).failed.map((result) => result.name), blocked)
  }
})

// ── 扫全仓 / 扫目录的守卫测试必须有去处（2026-10-10 一天漏 4 个：#1156 offLedgerEgress.structure、#1142 fileIdentity / mcpClientRegistry / check-network-entry）──

// 输入整理与核对函数在 scripts/check-scan-guard-census.mjs（推送前独立成一道几秒的门 check:scan-guard-census，新增测试文件就触发；本测试在 CI 里同一份判据再跑一遍）
const scanGuardInputs = scanGuardCensusInputs

test('扫描型守卫：仓库里每个「遍历源码并对全集断言」的测试都有去处——推送前登记 / CI_ONLY（附理由）/ 已被推送前门岗覆盖 / 识别器误判（附理由）', () => {
  const tracked = gitPaths(['ls-files'], { cwd: repoRoot })
  const problems = scanGuardProblems(scanGuardInputs(repoRoot, tracked, pkg))
  assert.deepEqual(problems, [], `\n${problems.join('\n')}\n`)
  assert.ok(SCAN_GUARDS.length >= 40, `登记的扫描型守卫太少：${SCAN_GUARDS.length}`)
})

test('扫描型守卫登记：每条的测试文件、扫描目录、固定文件真实存在（改名或挪目录后这里红，不会悄悄不跑）；批量门岗按改动只带该带的', () => {
  const batch = SCAN_TESTS.find((scan) => scan.name === SCAN_GUARDS_GATE)
  const nodeBatch = SCAN_TESTS.find((scan) => scan.name === 'test:node-scan-guards')
  assert.ok(batch && typeof batch.argvFor === 'function', 'SCAN_TESTS 里缺批量门岗 test:scan-guards')
  assert.ok(nodeBatch && typeof nodeBatch.argvFor === 'function', 'node:test 守卫需要独立批次')
  assert.deepEqual(nodeBatch.argv.slice(0, 2), ['--import=tsx', '--test'])
  assert.deepEqual([...batch.argvFor(null), ...nodeBatch.argvFor(null)].filter((arg) => SCAN_GUARDS.some((guard) => guard.file === arg)).sort(), SCAN_GUARDS.map((guard) => guard.file).sort(), '算不出改动 = 每个守卫恰好跑一次')
  // 扫描耗时跟着机器负载走：批量必须带放宽的用例超时，否则满载时假红（2026-10-10 #1128 推送被 30 秒默认超时拦过一次）
  for (const argv of [batch.argv, batch.argvFor(null)]) {
    const timeout = argv.find((arg) => arg.startsWith('--testTimeout='))
    assert.ok(timeout && Number(timeout.split('=')[1]) >= 120000, '批量门岗没带放宽的 --testTimeout（≥ 120 秒）')
  }
  for (const guard of SCAN_GUARDS) {
    const owner = /\.node-test\.[cm]?[jt]s$/.test(guard.file) ? nodeBatch : batch
    const other = owner === batch ? nodeBatch : batch
    assert.ok(fs.existsSync(path.join(repoRoot, guard.file)), `${guard.file} 不存在`)
    for (const dir of guard.roots ?? []) assert.ok(fs.existsSync(path.join(repoRoot, dir)), `${guard.file} 登记的扫描目录 ${dir} 不存在`)
    for (const file of guard.files ?? []) assert.ok(fs.existsSync(path.join(repoRoot, file)), `${guard.file} 登记的固定文件 ${file} 不存在`)
    assert.ok(owner.argv.includes(guard.file), `批量门岗的入口里没有 ${guard.file}`)
    assert.ok(!other.argv.includes(guard.file), `守卫不能交给另一种 runner：${guard.file}`)
    assert.ok(selectGates([guard.file]).includes(owner.name), `改了守卫测试自己应选中批量门岗：${guard.file}`)
    assert.ok(owner.argvFor([guard.file]).includes(guard.file), `改了守卫测试自己，批量里要带上它：${guard.file}`)
  }
  assert.equal(new Set(SCAN_GUARDS.map((guard) => guard.file)).size, SCAN_GUARDS.length, '同一个守卫登记了两次')
  for (const group of SCAN_GUARD_CI_ONLY) for (const file of group.files) assert.ok(fs.existsSync(path.join(repoRoot, file)), `${file} 不存在`)
  for (const file of [...Object.keys(SCAN_GUARD_COVERED_BY_GATE), ...Object.keys(NOT_SOURCE_SCANS)]) assert.ok(fs.existsSync(path.join(repoRoot, file)), `${file} 不存在`)
})

test('node 守卫批次覆盖新增工作流与动作，真实失败不能吞掉', async () => {
  const batch = SCAN_TESTS.find((scan) => scan.name === 'test:node-scan-guards')
  assert.ok(batch, '必须存在 node 守卫批次')
  const guard = 'scripts/ci-external-download-cache.node-test.mjs'
  for (const file of ['.github/workflows/new.yml', '.github/workflows/new.yaml', '.github/actions/cache-external-downloads/action.yml', 'package.json', 'pnpm-lock.yaml']) {
    assert.ok(selectGates([file]).includes(batch.name), file)
    assert.ok(batch.argvFor([file]).includes(guard), file)
  }
  const work = fixtureRepo({ 'red.node-test.mjs': "import test from 'node:test'; import assert from 'node:assert/strict'; test('red', () => assert.fail('node-guard-failed'))" })
  const result = await isolatedRun([...batch.argv.slice(0, 2), path.join(work, 'red.node-test.mjs')], { NODE_TEST_CONTEXT: undefined }, { timeoutMs: 15000 })
  assert.notEqual(result.status, 0)
  assert.match(result.output, /node-guard-failed/)
})

test('扫描型守卫的选择规则：改到它扫的目录里的代码就跑；别的目录、非代码扩展名、纯文档不跑；exts 星号 = 任意扩展名；all = 除 docs 外任何改动', () => {
  const electronOnly = { file: 'x.test.ts', roots: ['electron'] }
  assert.ok(touchesScanGuard(electronOnly, ['electron/a/b.ts']))
  assert.ok(touchesScanGuard(electronOnly, ['electron/new/dir/zz.mts']))
  assert.ok(!touchesScanGuard(electronOnly, ['electron/readme.md']))
  assert.ok(!touchesScanGuard(electronOnly, ['src/a.ts']))
  assert.ok(!touchesScanGuard(electronOnly, ['electronic/a.ts']), '目录名前缀相同的兄弟目录不算')
  assert.ok(!touchesScanGuard(electronOnly, ['docs/engineering/x.md']))
  assert.ok(touchesScanGuard({ file: 'y.test.ts', roots: ['skills'], exts: '*' }, ['skills/new/SKILL.md']))
  assert.ok(touchesScanGuard({ file: 'z.test.ts', all: true, exts: '*' }, ['marketing/a.html']))
  assert.ok(!touchesScanGuard({ file: 'z.test.ts', all: true, exts: '*' }, ['docs/a.md']))
  assert.ok(touchesScanGuard({ file: 'w.test.ts', roots: ['a'], files: ['package.json'] }, ['package.json']))
})

/** 夹具仓库：造出各种写法的测试文件，喂识别器与核对函数。 */
function fixtureRepo(files) {
  const root = makeTempDir('nomi-scan-guard-')
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  return root
}

test('依赖图：夹具仓的入口没变，补齐、遮盖、移走被引用文件也必须重算', () => {
  const entry = 'scripts/example.mjs'
  const source = "import './target.js'"
  const root = fixtureRepo({ [entry]: source, 'scripts/nested/index.ts': "import '../example.mjs'" })
  const other = fixtureRepo({ [entry]: source })
  const collect = () => implementationFiles([entry], root)
  assert.deepEqual(collect(), new Set([entry]))
  fs.writeFileSync(path.join(root, 'scripts/target.ts'), "import './nested'")
  const transitive = new Set([entry, 'scripts/target.ts', 'scripts/nested/index.ts'])
  assert.deepEqual(collect(), transitive, '扩展名映射、目录入口、循环引用')
  assert.deepEqual(implementationFiles([entry], other), new Set([entry]), '同名文件不能跨仓命中')
  const direct = path.join(root, 'scripts/target.js')
  fs.writeFileSync(direct, 'export {}')
  assert.deepEqual(collect(), new Set([entry, 'scripts/target.js']), '先选已有的原路径')
  fs.unlinkSync(direct)
  assert.deepEqual(collect(), transitive)
})

test('依赖图：同一次推送再次查相同入口，不重读文件或检查路径，返回集合互不影响', (t) => {
  const entry = 'scripts/pre-push-gate-inputs.mjs'
  const first = implementationFiles([entry])
  assert.ok(first.has('scripts/lib/typecheckCoverage.mjs'))
  const expected = new Set(first)
  first.clear()
  const stat = t.mock.method(fs, 'statSync')
  const read = t.mock.method(fs, 'readFileSync')
  const second = implementationFiles([entry])
  assert.equal(stat.mock.callCount(), 0)
  assert.equal(read.mock.callCount(), 0)
  assert.deepEqual(second, expected)
})

const WALKS_ELECTRON = [
  "import fs from 'node:fs'",
  "import path from 'node:path'",
  'const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))',
  "const files = walk(path.join(process.cwd(), 'electron'))",
  "test('没有违规', () => { for (const file of files) if (fs.readFileSync(file, 'utf8').includes('BAD')) throw new Error(file) })",
].join('\n')

test('登记核对由「新增测试文件」触发：任何位置新增 / 改名 / 删除测试文件都选中 check:scan-guard-census；纯文档与普通源码不选；算不出改动全跑', () => {
  for (const file of ['src/a/x.test.ts', 'src/a/x.test.tsx', 'electron/x.structure.test.ts', 'scripts/x.node-test.mjs', 'scripts/x.test.mjs', 'tests/agent-runtime/x.test.mts', 'packages/p/x.test.cts', 'workers/w/x.test.js', 'evals/e/x.test.mjs']) {
    assert.ok(selectGates([file]).includes('check:scan-guard-census'), `新增测试文件 ${file} 应选中 check:scan-guard-census`)
  }
  for (const file of ['docs/engineering/x.md', 'src/a/x.ts', 'electron/main.ts']) assert.ok(!selectGates([file]).includes('check:scan-guard-census'), `${file} 不该选中`)
  assert.ok(selectGates(null).includes('check:scan-guard-census'))
  // 触发条件与识别器同一个正则：识别器认的测试扩展名，触发器一定认
  assert.equal(GATE_INPUTS['check:scan-guard-census'].match, TEST_FILE)
  // 整份结构测试 > 30 秒，不能当它的触发替身：这道门独立、几秒级
  assert.ok(SCAN_TESTS.some((scan) => scan.name === 'check:scan-guard-census' && scan.argv.includes('scripts/check-scan-guard-census.mjs')))
})

test('必红：新写一个扫 electron 的守卫测试，既没进 SCAN_GUARDS 也没进 CI_ONLY → 核对函数红并点名；登记后绿', () => {
  const root = fixtureRepo({ 'electron/a.ts': 'export {}', 'electron/newRule.structure.test.ts': WALKS_ELECTRON })
  const inputs = { root, testFiles: ['electron/newRule.structure.test.ts'], scanTests: new Set(), gateScripts: '', gateImplFiles: new Set(), prePushGates: new Set(), guards: [], ciOnly: [], covered: {}, notScans: {}, modules: {} }
  const red = scanGuardProblems(inputs)
  assert.equal(red.length, 1, red.join('\n'))
  assert.match(red[0], /electron\/newRule\.structure\.test\.ts：扫描型守卫测试没有去处/)
  assert.match(red[0], /SCAN_GUARDS/)
  assert.deepEqual(scanGuardProblems({ ...inputs, guards: [{ file: 'electron/newRule.structure.test.ts', roots: ['electron'] }] }), [])
  assert.deepEqual(scanGuardProblems({ ...inputs, ciOnly: [{ reason: '假设本机跑不了：需要编译产物', files: ['electron/newRule.structure.test.ts'] }] }), [])
  assert.deepEqual(scanGuardProblems({ ...inputs, notScans: { 'electron/newRule.structure.test.ts': '识别器误判的假设理由' } }), [])
  assert.deepEqual(scanGuardProblems({ ...inputs, scanTests: new Set(['electron/newRule.structure.test.ts']) }), [], '已在 SCAN_TESTS 里（别的门岗登记）也算有去处')
  // 理由写得空 / 写在两张表里 / 没写扫哪些目录，都红
  assert.match(scanGuardProblems({ ...inputs, ciOnly: [{ reason: '', files: ['electron/newRule.structure.test.ts'] }] }).join('\n'), /缺理由/)
  assert.match(scanGuardProblems({ ...inputs, guards: [{ file: 'electron/newRule.structure.test.ts', roots: ['electron'] }], notScans: { 'electron/newRule.structure.test.ts': '同时写在两张表里' } }).join('\n'), /同时声明在/)
  assert.match(scanGuardProblems({ ...inputs, guards: [{ file: 'electron/newRule.structure.test.ts' }] }).join('\n'), /没写它扫哪些目录/)
})

test('必红：登记了却不再是扫描型（文件改了不再遍历）/ 文件已不存在 → 陈旧项红；COVERED_BY_GATE 指向的门岗不在推送前也红', () => {
  const root = fixtureRepo({ 'electron/plain.test.ts': "test('x', () => {})" })
  const inputs = { root, testFiles: ['electron/plain.test.ts'], scanTests: new Set(), gateScripts: '', gateImplFiles: new Set(), prePushGates: new Set(['check:real']), guards: [], ciOnly: [], covered: {}, notScans: {}, modules: {} }
  assert.match(scanGuardProblems({ ...inputs, guards: [{ file: 'electron/plain.test.ts', roots: ['electron'] }] }).join('\n'), /不再被识别为扫描型守卫（陈旧项/)
  assert.match(scanGuardProblems({ ...inputs, guards: [{ file: 'electron/gone.test.ts', roots: ['electron'] }] }).join('\n'), /不是被跟踪的测试文件/)
  assert.match(scanGuardProblems({ ...inputs, covered: { 'electron/plain.test.ts': 'check:imaginary' } }).join('\n'), /不是推送前门岗/)
})

// ── 按模块登记（2026-11-22）：非测试模块里的 walk 点遍历的根是已知的，就在模块这一级登记一次，不逐个把「import 了它的测试」写进按文件的名单 ──
const OLD_DATA_ROSTER = [
  "import fs from 'node:fs'",
  "import path from 'node:path'",
  "import { fileURLToPath } from 'node:url'",
  "const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'old-user-data')",
  'export const listOldUserData = () => fs.readdirSync(root)',
].join('\n')
const ROSTER_MODULES = { 'tests/world/oldUserData.mjs': { roots: ['tests/fixtures/old-user-data'], exts: '*', reason: '旧用户数据名册：只列旧数据夹具目录' } }
const WORLD_USER = "import { buildWorld } from '../tests/world'\ntest('x', () => { buildWorld() })"
function rosterRepo(extraTest = WORLD_USER) {
  return fixtureRepo({
    'tests/world/index.ts': "export { listOldUserData as buildWorld } from './oldUserData.mjs'",
    'tests/world/oldUserData.mjs': OLD_DATA_ROSTER,
    'electron/a.ts': 'export {}',
    'electron/world.test.ts': extraTest,
    'tests/world/fixtures/x.ok.node-test.ts': "import { buildWorld } from '../index'\ntest('x', () => { buildWorld() })",
  })
}
const rosterInputs = (root, extra = {}) => ({ root, testFiles: ['electron/world.test.ts'], scanTests: new Set(), gateScripts: '', gateImplFiles: new Set(), prePushGates: new Set(), guards: [], ciOnly: [], covered: {}, notScans: {}, ...extra })

test('按模块登记：只 import 测试世界正门的测试不用逐个登记；没有模块登记时同一个测试报「没有去处」', () => {
  const root = rosterRepo()
  const without = scanGuardProblems(rosterInputs(root, { modules: {} }))
  assert.equal(without.length, 1, without.join('\n'))
  assert.match(without[0], /electron\/world\.test\.ts：扫描型守卫测试没有去处/)
  assert.deepEqual(scanGuardProblems(rosterInputs(root, { modules: ROSTER_MODULES })), [])
})

test('按模块登记：落在模块 roots 下的改动选中 import 了它的测试，落在别处不选', () => {
  const root = rosterInputs(rosterRepo(), { modules: ROSTER_MODULES }).root
  const derived = moduleScanGuards(root, ['electron/world.test.ts'], ROSTER_MODULES)
  assert.deepEqual(derived.map((guard) => guard.file), ['electron/world.test.ts'])
  assert.ok(touchesScanGuard(derived[0], ['tests/fixtures/old-user-data/text-quirks/v0.24.0/chat/model-catalog.json']))
  assert.ok(!touchesScanGuard(derived[0], ['src/ui/A.tsx']))
  assert.ok(!touchesScanGuard(derived[0], ['electron/a.ts']))
  // 夹具目录里的测试（元测试自己起子进程跑）不派生成批量守卫：批量跑它会假红
  assert.deepEqual(moduleScanGuards(root, ['electron/world.test.ts', 'tests/world/fixtures/x.ok.node-test.ts'], ROSTER_MODULES).map((guard) => guard.file), ['electron/world.test.ts'])
  // 真仓库：三个 #1595 的测试由模块登记带出，改旧数据夹具选中、改 src 不选
  const real = scanGuardsToRun(['tests/fixtures/old-user-data/text-quirks/v0.24.0/chat/model-catalog.json']).map((guard) => guard.file)
  for (const file of ['electron/agentLane/modelRequestParity.test.ts', 'electron/catalog/modelDeclarationFunnel.test.ts', 'electron/catalog/modelDeclarationOldUser.test.ts']) {
    assert.ok(real.includes(file), `改旧数据夹具应选中 ${file}`)
    assert.ok(!scanGuardsToRun(['src/ui/A.tsx']).some((guard) => guard.file === file), `改 src 不该选中 ${file}`)
  }
})

test('按模块登记：模块级登记不放过测试自己的遍历（又 import 了正门、又自己遍历 electron，仍要自己登记）', () => {
  const root = rosterRepo(`${WALKS_ELECTRON}\n${WORLD_USER}`)
  const problems = scanGuardProblems(rosterInputs(root, { modules: ROSTER_MODULES }))
  assert.equal(problems.length, 1, problems.join('\n'))
  assert.match(problems[0], /electron\/world\.test\.ts：扫描型守卫测试没有去处/)
  assert.match(problems[0], /electron\/world\.test\.ts:\d+/)
})

test('按模块登记：条目必须真被识别器认到（模块不存在 / 模块里没有 walk 点 / 缺理由 → 红）；已被模块覆盖的按文件条目是多余的', () => {
  const root = rosterRepo()
  assert.match(scanGuardProblems(rosterInputs(root, { modules: { 'tests/world/gone.mjs': { roots: ['x'], reason: '不存在的模块名册' } } })).join('\n'), /SCAN_MODULES：tests\/world\/gone\.mjs 不存在/)
  const quiet = fixtureRepo({ 'tests/world/quiet.mjs': 'export const x = 1', 'electron/world.test.ts': "test('x', () => {})" })
  assert.match(scanGuardProblems(rosterInputs(quiet, { modules: { 'tests/world/quiet.mjs': { roots: ['x'], reason: '里面没有遍历点的模块' } } })).join('\n'), /SCAN_MODULES：tests\/world\/quiet\.mjs 里没有遍历点/)
  assert.match(scanGuardProblems(rosterInputs(root, { modules: { ...ROSTER_MODULES, 'tests/world/oldUserData.mjs': { roots: ['tests/fixtures/old-user-data'], reason: '' } } })).join('\n'), /SCAN_MODULES：tests\/world\/oldUserData\.mjs 缺理由/)
  assert.match(scanGuardProblems(rosterInputs(root, { modules: ROSTER_MODULES, notScans: { 'electron/world.test.ts': '按文件又登记了一次的假设理由' } })).join('\n'), /已被 SCAN_MODULES 覆盖/)
})

test('按模块登记：真仓库里 SCAN_MODULES 的每条都成立，且被它覆盖的测试不出现在任何按文件的名单里', () => {
  assert.ok(Object.keys(SCAN_MODULES).includes('tests/world/oldUserData.mjs'))
  const byFile = new Set([...SCAN_GUARDS.map((guard) => guard.file), ...SCAN_GUARD_CI_ONLY.flatMap((group) => group.files), ...Object.keys(SCAN_GUARD_COVERED_BY_GATE), ...Object.keys(NOT_SOURCE_SCANS)])
  for (const file of ['electron/agentLane/modelRequestParity.test.ts', 'electron/catalog/modelDeclarationFunnel.test.ts', 'electron/catalog/modelDeclarationOldUser.test.ts', 'tests/world/fixtures/build-world.ok.node-test.ts']) {
    assert.ok(!byFile.has(file), `${file} 不该出现在按文件的名单里（模块级登记已覆盖）`)
  }
})

// 夹具文本里要写子进程调用名，但本文件自己不许出现直接起子进程的写法（上面的结构用例按文本查），所以拼出来
const RUN = ['exec', 'FileSync'].join('')
// 同理：临时目录助手的静态检查（check-test-temp-static）按文本查直接建系统临时目录的写法，夹具文本里的这一处也拼出来
const TMP = ['os', 'tmpdir'].join('.')

test('必红：用 git ls-files / git grep 扫全仓的测试、以及 import 了「在仓库里遍历」的扫描器模块的测试，同样被识别（#1142 的 check-network-entry.test.mjs 就是第二种）', () => {
  const root = fixtureRepo({
    'scripts/scanner.mjs': [
      "import { readdirSync } from 'node:fs'",
      "import path from 'node:path'",
      "const root = path.resolve(import.meta.dirname, '..')",
      'export function scanAll(directory = root) { return readdirSync(path.join(directory, "electron")) }',
    ].join('\n'),
    'scripts/scanner.test.mjs': "import { scanAll } from './scanner.mjs'\ntest('x', () => expect(scanAll()).toEqual([]))",
    'scripts/lsfiles.test.mjs': `import { ${RUN} } from 'node:child_process'\nconst files = ${RUN}('git', ['ls-files'], { cwd: process.cwd() })\ntest('x', () => files)`,
    'electron/gitgrep.test.ts': `import { ${RUN} } from 'node:child_process'\nconst hits = ${RUN}('git', ['grep', '-n', 'MARK'], { cwd: process.cwd() })\ntest('x', () => hits)`,
  })
  assert.deepEqual(scanEvidence('scripts/scanner.test.mjs', root).map((item) => item.file), ['scripts/scanner.mjs'])
  assert.equal(scanEvidence('scripts/lsfiles.test.mjs', root)[0].kind, 'git ls-files|grep')
  assert.equal(scanEvidence('electron/gitgrep.test.ts', root)[0].kind, 'git ls-files|grep')
})

test('不误伤：只在测试自建的临时目录里 readdir、遍历用户目录的生产模块、只读固定文件的测试，都不算扫描型守卫', () => {
  const root = fixtureRepo({
    'electron/tmpOnly.test.ts': [
      "import fs from 'node:fs'",
      "import os from 'node:os'",
      "import path from 'node:path'",
      `const dir = fs.mkdtempSync(path.join(${TMP}(), 'x-'))`,
      "test('x', () => { expect(fs.readdirSync(dir)).toEqual([]) })",
    ].join('\n'),
    'electron/userDirs.ts': "import fs from 'node:fs'\nexport const list = (dir: string) => fs.readdirSync(dir)",
    'electron/usesProduction.test.ts': "import { list } from './userDirs'\ntest('x', () => expect(list('/nowhere')).toEqual([]))",
    'electron/fixedFile.test.ts': "import fs from 'node:fs'\nconst text = fs.readFileSync(new URL('./a.ts', import.meta.url), 'utf8')\ntest('x', () => text)",
    'electron/a.ts': 'export {}',
  })
  for (const file of ['electron/tmpOnly.test.ts', 'electron/usesProduction.test.ts', 'electron/fixedFile.test.ts']) assert.deepEqual(scanEvidence(file, root), [], file)
  // 同一个文件里一处扫仓库、一处扫临时目录：同名变量不互相带偏
  const mixed = fixtureRepo({
    'electron/mixed.test.ts': [
      "import fs from 'node:fs'",
      "import os from 'node:os'",
      "import path from 'node:path'",
      'let root: string',
      `test('临时', () => { root = fs.mkdtempSync(path.join(${TMP}(), 'x-')); fs.readdirSync(root) })`,
      "test('扫仓库', () => { root = path.resolve(__dirname); fs.readdirSync(root) })",
    ].join('\n'),
  })
  assert.ok(walkSites('electron/mixed.test.ts', fs.readFileSync(path.join(mixed, 'electron/mixed.test.ts'), 'utf8')).some((site) => site.anchored), '扫仓库那一处要认得出')
})

test('回归：今天漏掉的 4 个守卫——对应的违规改动现在会在推送前选中它们，而旧的「相关单测」挑法挑不中', () => {
  const cases = [
    // #1156：electron 里新增一个 child_process 出网口没登记 → offLedgerEgress.structure.test.ts 红
    { change: ['electron/ipc/newChildProcessEgress.ts'], guard: 'electron/offLedgerEgress.structure.test.ts' },
    // #1142：手写 dev / ino 比较 → fileIdentity.test.ts
    { change: ['electron/storage/handRolledIdentity.ts'], guard: 'electron/fileIdentity.test.ts' },
    // #1142：手抄 MCP 客户端清单（src 或 electron 任一处）→ mcpClientRegistry.test.ts
    { change: ['src/settings/handCopiedClients.ts'], guard: 'electron/shared/mcpClientRegistry.test.ts' },
    { change: ['electron/settings/handCopiedClients.ts'], guard: 'electron/shared/mcpClientRegistry.test.ts' },
    // #1142：裸 fetch / 原生 http 客户端 → check-network-entry.test.mjs（扫描器 scripts/check-network-entry.mjs 在它的闭包里）
    { change: ['electron/net/bareFetch.ts'], guard: 'scripts/check-network-entry.test.mjs' },
  ]
  for (const { change, guard } of cases) {
    const selected = selectGates(change)
    assert.ok(selected.includes(SCAN_GUARDS_GATE), `改 ${change.join('、')} 应选中 ${SCAN_GUARDS_GATE}`)
    assert.ok(scanGuardsToRun(change).some((item) => item.file === guard), `改 ${change.join('、')} 批量里应带上 ${guard}`)
    // 旧机制为什么漏：新增的违规文件没有任何测试「引用」它，相关单测只能靠引用挑
    const related = relatedTests(change, { root: repoRoot })
    assert.ok(![...related.vitest, ...related.node].includes(guard), `相关单测不该靠引用挑中 ${guard}（挑中了就不是这类「不引用具体文件」的守卫了）`)
  }
  // 扫描器本身被改也选中；纯文档、不相干目录不跑；算不出改动 = 全跑
  assert.ok(scanGuardsToRun(['scripts/check-network-entry.mjs']).some((item) => item.file === 'scripts/check-network-entry.test.mjs'))
  assert.ok(!selectGates(['docs/engineering/x.md']).includes(SCAN_GUARDS_GATE))
  assert.ok(!scanGuardsToRun(['marketing/index.html']).some((item) => item.file === 'electron/offLedgerEgress.structure.test.ts'))
  assert.ok(!scanGuardsToRun(['src/ui/A.tsx']).some((item) => item.file === 'electron/offLedgerEgress.structure.test.ts'), '只改 src 不该带只扫 electron 的守卫')
  assert.ok(selectGates(null).includes(SCAN_GUARDS_GATE) && selectGates(null).includes('test:node-scan-guards'), '算不出改动 = 两个 runner 都跑')
  assert.equal(scanGuardsToRun(null).length + scanGuardsToRun(null, true).length, SCAN_GUARDS.length, '算不出改动 = 两个 runner 合计全跑')
})

test('批量守卫红了：失败输出只回放最后 25 行，所以红的守卫测试文件要在输出末尾逐个点名，并给出只重跑它们的命令', () => {
  const output = [' FAIL  electron/fileIdentity.test.ts > class guard > x', 'AssertionError: …', ' FAIL  electron/shared/mcpClientRegistry.test.ts > y', '…', ' Test Files  2 failed | 13 passed (15)'].join('\n')
  const ran = ['electron/fileIdentity.test.ts', 'electron/offLedgerEgress.structure.test.ts', 'electron/shared/mcpClientRegistry.test.ts']
  const summary = failedGuardSummary(output, ran)
  assert.match(summary, /红的守卫测试 2 个/)
  assert.match(summary, /electron\/fileIdentity\.test\.ts/)
  assert.match(summary, /electron\/shared\/mcpClientRegistry\.test\.ts/)
  assert.doesNotMatch(summary, /offLedgerEgress/, '绿的不点名')
  assert.match(summary, /vitest\.mjs run electron\/fileIdentity\.test\.ts electron\/shared\/mcpClientRegistry\.test\.ts/)
  assert.match(failedGuardSummary('boom', ran), /没认出是哪几个/)
})

test('必红：重门岗并发上限为 2，test:related 排在最前，轻门岗继续填满 CONCURRENCY 剩余槽位', async () => {
  assert.equal(MAX_HEAVY_CONCURRENCY, 2)
  assert.deepEqual([...HEAVY_GATES].sort(), ['test:node-scan-guards', 'test:related', 'test:scan-guards', 'typecheck'])
  assert.equal(HEAVY_GATES[0], RELATED_TESTS_GATE.name, 'test:related 必须排在重门岗队列首位')

  const gates = {}
  const makeGate = (name) => () => new Promise((resolve) => {
    gates[name] = resolve
  })

  let activeHeavy = 0
  let activeTotal = 0
  let maxHeavy = 0
  let maxTotal = 0
  let lightStartedWithTwoHeavy = 0
  const startOrder = []

  const named = [
    { name: 'check:filesize', run: makeGate('check:filesize') },
    { name: 'check:tokens', run: makeGate('check:tokens') },
    { name: 'typecheck', run: makeGate('typecheck') },
    { name: 'test:scan-guards', run: makeGate('test:scan-guards') },
    { name: 'test:node-scan-guards', run: makeGate('test:node-scan-guards') },
    { name: 'check:vocabularies', run: makeGate('check:vocabularies') },
    { name: 'check:controls', run: makeGate('check:controls') },
    { name: 'lint:changed', run: makeGate('lint:changed') },
    { name: 'check:pr-judgement', run: makeGate('check:pr-judgement') },
    { name: RELATED_TESTS_GATE.name, run: makeGate(RELATED_TESTS_GATE.name) },
  ].map(({ name, run }) => ({
    name,
    run: async () => {
      const heavy = HEAVY_GATES.includes(name)
      startOrder.push(name)
      activeTotal += 1
      if (heavy) activeHeavy += 1
      else if (activeHeavy === MAX_HEAVY_CONCURRENCY) lightStartedWithTwoHeavy += 1
      maxTotal = Math.max(maxTotal, activeTotal)
      maxHeavy = Math.max(maxHeavy, activeHeavy)
      await run()
      activeTotal -= 1
      if (heavy) activeHeavy -= 1
      return { name, status: 0, output: '', ms: 1 }
    },
  }))

  const queue = buildTaskQueue(named)
  const pending = runWithDeadline(queue, 6, 10_000)

  // 等初始槽位全部起动（2 重 + 4 轻 = 6）
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(startOrder[0], RELATED_TESTS_GATE.name, `test:related 必须首个启动，实际启动顺序：${startOrder.join(', ')}`)
  assert.equal(activeHeavy, 2, '同时跑的重门岗不能超过 2 个')
  assert.equal(activeTotal, 6, '轻门岗应填满剩余 4 个槽位到并发上限 6')
  assert.ok(lightStartedWithTwoHeavy >= 4, `重门岗占满 2 槽时轻门岗应继续并发启动，实际：${lightStartedWithTwoHeavy}`)
  assert.equal(startOrder.filter((name) => HEAVY_GATES.includes(name)).length, 2, '另外 2 个重门岗必须排队等待')

  const release = (name) => {
    const resolve = gates[name]
    assert.ok(resolve, `门岗 ${name} 尚未启动`)
    delete gates[name]
    resolve()
  }

  // 放行一个轻门岗，再补进另一个轻门岗，重门岗仍不得超过 2
  release('check:filesize')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(activeHeavy, 2)
  assert.equal(activeTotal, 6)

  // 放行全部在跑的轻门岗与第一个重门岗（test:related），下一个重门岗顶上
  release(RELATED_TESTS_GATE.name)
  release('check:tokens')
  release('check:vocabularies')
  release('check:controls')
  release('lint:changed')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(activeHeavy <= 2, `重门岗并发越界：${activeHeavy}`)

  // 放行其余全部任务（含排队后才启动的 typecheck）
  while (Object.keys(gates).length > 0) {
    for (const name of Object.keys(gates)) release(name)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const outcome = await pending
  assert.equal(outcome.timedOut, false)
  assert.equal(maxHeavy, 2, '全程重门岗并发峰值必须是 2')
  assert.equal(maxTotal, 6, '全程总并发峰值必须是 6')
  assert.equal(outcome.results.length, named.length)
  assert.deepEqual(outcome.results.map((item) => item.name).sort(), named.map((item) => item.name).sort())
})

test('边界与结构：纯重队列不死锁、普通无标任务池按总并发运行、main 统一经 buildTaskQueue 建队', async () => {
  let activeHeavy = 0
  let maxHeavy = 0
  const heavyOnly = buildTaskQueue(
    ['typecheck', 'test:scan-guards', 'test:node-scan-guards', RELATED_TESTS_GATE.name].map((name) => ({
      name,
      run: async () => {
        activeHeavy += 1
        maxHeavy = Math.max(maxHeavy, activeHeavy)
        await new Promise((resolve) => setTimeout(resolve, 15))
        activeHeavy -= 1
        return { name, status: 0, output: '', ms: 1 }
      },
    })),
  )
  const heavyOutcome = await runWithDeadline(heavyOnly, 6, 10_000)
  assert.equal(heavyOutcome.timedOut, false)
  assert.equal(maxHeavy, 2)
  assert.equal(heavyOutcome.results[0].name, RELATED_TESTS_GATE.name)

  let activePlain = 0
  let maxPlain = 0
  const plainOutcome = await runWithDeadline(
    [0, 1, 2, 3].map((index) => async () => {
      activePlain += 1
      maxPlain = Math.max(maxPlain, activePlain)
      await new Promise((resolve) => setTimeout(resolve, 15))
      activePlain -= 1
      return index
    }),
    4,
    10_000,
  )
  assert.equal(plainOutcome.timedOut, false)
  assert.equal(maxPlain, 4)
  assert.deepEqual(plainOutcome.results, [0, 1, 2, 3])

  const entry = read('scripts/pre-push-contracts.mjs')
  assert.match(entry, /buildTaskQueue\(/, 'main 必须通过 buildTaskQueue 统一标重并排序')
  assert.doesNotMatch(entry, /tasks\.unshift\(/, '不允许再用散落的 tasks.unshift 把全部重门岗堆在队首一起起')
})

test('官网数据过期核对：旧案（#1922 只改两份 SKILL.md、没重生成 site-data.json）推送前必红；无关改动不触发', () => {
  const site = SCAN_TESTS.find((scan) => scan.name === 'check:site-data')
  assert.ok(site, 'SCAN_TESTS 缺 check:site-data')
  // 旧案：只改 SKILL.md → 选中；真跑 --check 的退出码由 CI 同一条命令判（单跑约 2 秒）
  assert.ok(selectGates(['skills/workbench-generation/SKILL.md', 'skills/workbench-storyboard-planner/SKILL.md']).includes('check:site-data'))
  // 正例：只改文档 / 走查 / 无关的 src 组件，不触发这一项
  assert.ok(!selectGates(['docs/engineering/x.md']).includes('check:site-data'))
  assert.ok(!selectGates(['tests/ux/a.walk.mjs']).includes('check:site-data'))
  assert.ok(!selectGates(['marketing/en/index.html']).includes('check:site-data'))
  // 命令与 package.json 里 build:site 的第一段同一条（导出器的 --check），不另抄一份判据
  assert.match(pkg.scripts['build:site'], /node --import tsx scripts\/site\/export-site-data\.mts && /)
  assert.deepEqual(site.argv, ['--import', 'tsx', 'scripts/site/export-site-data.mts', '--check'])
})

test('便宜检查本体按改动碰到的输入进推送前：可见文案扫描 / 根因合同 schema / 概念主人登记；只改 tests/ 一个都不跑（2026-12-17 #2020 #2021 #2026）', () => {
  const cheap = ['check:i18n-visible-text', 'check:root-cause-contracts', 'check:concept-owners']
  for (const name of cheap) assert.ok(PRE_PUSH_GATES.some((gate) => gate.name === name), `PRE_PUSH_GATES 缺 ${name}`)
  for (const name of ['check:root-cause-contracts', 'check:concept-owners']) assert.ok(PRE_PUSH_GATES.find((gate) => gate.name === name).docsToo, `${name} 要 docsToo`)
  // 单测套件照 gateCommands 的规矩：平时只跑检查本体，改到合同检查自己的单测才连它一起跑
  assert.ok(selectGates(['scripts/check-root-cause-contracts.node-test.mjs']).includes('check:root-cause-contracts'))
  assert.equal(gateCommands(pkg.scripts['check:root-cause-contracts'], ['docs/fixes/x.root-cause.json']).length, 1)
  assert.equal(gateCommands(pkg.scripts['check:root-cause-contracts'], ['scripts/check-root-cause-contracts.node-test.mjs']).length, 2)
  const src = selectGates(['src/workbench/x/Y.tsx'])
  assert.ok(src.includes('check:i18n-visible-text') && !src.includes('check:root-cause-contracts') && src.includes('check:concept-owners'))
  // 2026-12-20 回放：#2082 只改了 scripts/check-rule-aliases.mjs 与测试，旧触发条件不跑它、CI 才红；现在改到 scripts / src / electron 的源码都跑
  for (const file of ['scripts/check-rule-aliases.mjs', 'scripts/check-rule-aliases.node-test.mjs', 'scripts/rules-x.mjs']) {
    assert.ok(selectGates([file]).includes('check:concept-owners'), `${file} 要触发 check:concept-owners`)
  }
  const contract = selectGates(['docs/fixes/2026-12-17-x.root-cause.json'])
  assert.ok(contract.includes('check:root-cause-contracts') && contract.includes('check:concept-owners') && !contract.includes('check:i18n-visible-text'))
  const owner = selectGates(['docs/engineering/concept-owners/canvas.view.json'])
  assert.ok(owner.includes('check:concept-owners') && !owner.includes('check:root-cause-contracts'))
  const testsOnly = selectGates(['tests/ux/a.walk.mjs', 'tests/agent-runtime/b.test.mts'])
  for (const name of cheap) assert.ok(!testsOnly.includes(name), `${name} 不该被只改 tests/ 选中`)
  assert.equal(selectGates(null).filter((name) => cheap.includes(name)).length, 3, '算不出改动 = 全跑')
})
