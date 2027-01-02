// 纯函数与进程生命周期；真实仓库入口的分发在 pre-push-contracts.node-test.mjs。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { makeTempDir } from './_test-temp.mjs'
import { readyTreeTimeout } from './_test-ready-timeout.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { implementationFiles } from './lib/implementationFiles.mjs'
import { judgeLint } from './lint-changed.mjs'
import { HEAVY_GATES, MAX_HEAVY_CONCURRENCY, TAG_IN_MAIN_NOTICE, buildTaskQueue, formatSummary, parsePushRefs, pushDecision, pushTasks, runNode, runRelatedGate, runWithDeadline, withUnfinished } from './pre-push-contracts.mjs'
import { failedGuardSummary, readVitestJsonReport, scanGuardVitestArgs, structureTests } from './pre-push-scan-guards.mjs'
import { MAX_RELATED_FILES, NODE_TEST_ARGV_PREFIX, RELATED_TESTS_GATE, relatedTests, runRelatedTests, startsBrowser, stemOf, tokenReferences } from './pre-push-related-tests.mjs'
import { contractGates } from './run-gates-contracts.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8')
const pkg = JSON.parse(read('package.json'))

// 入口里不许有绕过开关：SKIP / NO_VERIFY / BYPASS 字样，或读任何带 SKIP / DISABLE / OFF 的环境变量（正文来源 NOMI_PR_BODY* 除外）
const BYPASS_PATTERN = /SKIP|NO_VERIFY|BYPASS|process\.env\.(?!NOMI_PR_BODY)\w*(?:SKIP|DISABLE|OFF)/i

// 仅登记不属于「spawn 出来的门岗子进程」的直接信号：Playwright 的 Electron 句柄由 Playwright 管生命周期，
const DIRECT_KILL_EXCEPTIONS = Object.freeze({
  'scripts/child-process-lifecycle.mjs': '启动器保留在终端前台进程组；终端关闭时内核向整组发送 SIGHUP，改成 detached 进程组会漏掉 Electron / Vite / Tailwind 后代。',
  'scripts/browser-live-capture-sweep.mjs': 'Playwright 管理 Electron app.close；8 秒兜底只处理 Playwright 未收掉的 app 句柄。',
})


test('改动路径和平台都不缩减契约、本机类型、Node 整套或结构守卫，新检查不需要登记', () => {
  const scripts = { ...pkg.scripts, 'check:new': 'node ./scripts/new.mjs', 'ci:browser': 'echo browser' }
  for (const platform of ['win32', 'darwin']) {
    for (const files of [[], null, ['docs/note.md'], ['scripts/check-no-secrets.mjs'], ['electron/x.mts'], ['src/x.cts']]) {
      const names = pushTasks(scripts, files, { platform, guards: [] }).map(({ name }) => name)
      assert.deepEqual(names.filter((name) => !name.startsWith('test:')), contractGates(scripts, { local: true }))
      assert.ok(names.includes('check:new') && names.includes('lint:changed') && names.includes('typecheck'))
      assert.ok(names.includes('test:node-suites') && names.includes('test:scan-guards'))
      assert.equal(names.includes('test:related'), platform !== 'win32')
      assert.ok(!names.includes('ci:browser') && !names.includes('lint:ci'))
      assert.equal(new Set(names).size, names.length)
    }
  }
})

test('守卫按文件名和真实车道认领，新文件自动加入，专用编译与真素材用例保留原车道', () => {
  const tracked = ['src/x.structure.test.tsx', 'scripts/x.structure.test.mjs', 'tests/agent-runtime/x.structure.test.mts',
    'src/x.test.ts', 'electron/x.structure.test.ts', 'src/x.structure.realMedia.test.ts', 'src/structure.test.ts']
  assert.deepEqual(structureTests(tracked), [tracked[0], tracked[1], tracked[4]])
})

test('Windows 保持首批并发，长检查接着跑；只余一个普通槽时沿用原顺序', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'lint:changed', 'f', 'check:pr-judgement']
  const order = (platform, limit) => buildTaskQueue(names.map((name) => ({ name, run: () => name })), { platform, limit }).map((run) => run())
  assert.deepEqual(order('win32', 6), ['a', 'b', 'c', 'd', 'lint:changed', 'check:pr-judgement', 'e', 'f'])
  assert.deepEqual(order('win32', 3), names)
  assert.deepEqual(order('darwin', 6), names)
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

test('推送汇总回放 check:pr-judgement 推送档的 ⚠ 提醒与紧跟的 → 提示，不吞掉新依赖警告', () => {
  const bodyOutput = [
    'PR 正文判据（推送档，正文取自 gh pr view）：底线命中 = 放行权限',
    '✅ 碰底线验收：通过',
    '⚠ 新引进的库 foo 没有「新依赖 foo：」这一行（推送档只提醒，合并档必过）',
    '  → 一个库一行：「新依赖 甲：甲 12,951 星（网址）…」',
    '普通通过说明',
  ].join('\n')
  const { text, failed } = formatSummary([
    { name: 'check:pr-judgement', status: 0, output: bodyOutput, ms: 120 },
    { name: 'check:filesize', status: 0, output: '⚠ 非正文门岗的普通提示不应混入', ms: 40 },
  ])
  assert.deepEqual(failed, [])
  assert.match(text, /\[pre-push\] ⚠ 新引进的库 foo/)
  assert.match(text, /\[pre-push\] {3}→ 一个库一行/)
  assert.doesNotMatch(text, /普通通过说明/)
  assert.doesNotMatch(text, /非正文门岗的普通提示/)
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

test('判据库入口：check-pr-judgement 从 pr-body-criteria.mjs 判，没有自己的设计卡实现，且旧 merge-preflight 已删除', () => {
  const file = 'scripts/check-pr-judgement.mjs'
  assert.match(read(file), /from '\.\/pr-body-criteria\.mjs'/, `${file} 没有 import 判据库`)
  assert.doesNotMatch(read(file), /function (?:checkDesignCard|checkIndependentAcceptance|checkEscapeContract|cellFilled|ledgerChanges)\b/, `${file} 里又长出了自己的判据实现`)
  assert.match(read('scripts/pr-body-criteria.mjs'), /export function checkDesignCard/)
  assert.ok(!fs.existsSync(path.join(repoRoot, 'scripts/check-pr-body-gates.mjs')), '旧的正文门岗入口应已并入 pre-push-contracts.mjs（P1）')
  assert.ok(!fs.existsSync(path.join(repoRoot, 'scripts/merge-preflight.mjs')), '旧本机合并前扫描应已删除（改由云端 PR Body + Auto-Merge 把关）')
})

test('钩子入口：pre-push 由分发入口 git-hook.mjs 指向 pre-push-contracts.mjs，钩子文件里不写脚本名，也没有绕过开关', () => {
  const table = JSON.parse(read('scripts/git-hooks.json'))
  assert.equal(table['commit-msg'], undefined)
  assert.deepEqual(table['pre-commit'], [['scripts/gen-agents-md.mjs'], ['scripts/check-no-secrets.mjs'], ['scripts/check-no-evidence-binaries.mjs'], ['scripts/check-test-copy-literals.mjs']])
  assert.ok(pushTasks(pkg.scripts, ['docs/evidence/shot.png']).some(({ name }) => name === 'check:no-evidence-binaries'))
  // 第一步查新推的提交，内容和说明（同一脚本认 NOMI_GIT_HOOK_DISPATCH），不读 stdin，ref 行原样留给第二步
  assert.deepEqual(table['pre-push'], [['scripts/check-no-secrets.mjs'], ['scripts/pre-push-contracts.mjs']])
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

/** 本文件里起子进程的唯一入口：CI 的 *_BASE_REF / NOMI_CHANGED_BASE 置空，子进程不会拿整个 PR 的 diff 当夹具 diff（协调会话 10-09 提醒）。 */
const isolatedRun = (argv, env, options) => {
  const blanked = Object.fromEntries(Object.keys(process.env).filter((key) => /_BASE_REF$/.test(key) || key === 'NOMI_CHANGED_BASE').map((key) => [key, '']))
  return runNode(argv, { ...blanked, ...env }, options)
}

test('必红：整体超时的「杀树 + 等树退净 + 回收」期间，被杀子进程的 close 不能让任务池先跑完——期限的结果压过池的结果，期限之后不再起新任务', async () => {
  // 杀树要等几毫秒，这期间被杀子进程的 close 事件会让两个任务先结束；早先 runWithDeadline 一到期就同步 resolve，现在要等回收，
  // 池要是先 resolve，整体超时就被当成「全跑完了」（同名用例在 CI 才红过一次）。第三个任务排在池里，期限一到就不许再起。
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
    .filter((file) => /\.(?:mjs|cjs|js)$/.test(file) && file !== 'scripts/lib/processTree.mjs' && fs.existsSync(path.join(repoRoot, file)))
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
  const done = await runRelatedTests({ vitest: [], node: [], browser: ['tests/ux/a.test.mjs', 'tests/ux/b.test.mjs'], truncated: 0 }, isolatedRun)
  assert.match(done.note, /2 个起浏览器的测试交给 CI/)
  assert.match(done.note, /tests\/ux\/a\.test\.mjs/)
  // 截掉的直说该跑几份、只跑了几份
  const capped = await runRelatedTests({ vitest: ['a.test.ts'], node: [], browser: [], truncated: 706 }, async () => ({ status: 0, output: '' }))
  assert.match(capped.note, /该跑 746 份，这里只跑 40 份，其余 706 份没验过/)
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
  for (const file of ['scripts/git-delivery.node-test.mjs', 'electron/logging/logger.test.ts', 'electron/quitLifecycleGuard.structure.test.ts']) {
    assert.ok(!all.includes(file), `${file} 只写了 'origin/main' 之类字样，不该被 src/main.tsx 选中`)
  }
})

test('选择规则：改动的测试自己、同名测试、按引号提到它的测试都选中；纯文档 / 配置不触发；node:test 与 vitest 分路', () => {
  assert.deepEqual(relatedTests(['docs/engineering/x.md', 'package.json'], { root: repoRoot }), { vitest: [], node: [], browser: [], truncated: 0 })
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

test('慢矩阵照常选中；结构测试和整套 Node 不挤占相关 Vitest 文件数', async () => {
  const matrix = 'electron/parity/officialWire.matrix.test.ts'
  const guard = 'electron/offLedgerEgress.structure.test.ts'
  const result = await runRelatedGate([matrix, guard, 'scripts/check-test-waits.node-test.mjs'], new Set([guard]), {
    run: async (selection) => selection,
  })
  assert.deepEqual(result.vitest, [matrix])
  assert.deepEqual(result.node, [])
})

test('假慢测试（永不退出）→ 到上限被终止、状态保持 124（不改成 0）、note 点名文件；真红的测试照样红', async (t) => {
  // 没跑完就写没跑完：这里只交状态，拦不拦由 formatSummary 一处定。
  const { result: timedOut, file: slow } = await readyTreeTimeout(t, (file, budgetMs) =>
    runRelatedTests({ vitest: [], node: [file], browser: [], truncated: 0 }, isolatedRun, { budgetMs }))
  assert.equal(timedOut.status, 124, '没跑完不许写成通过')
  assert.ok(timedOut.note.includes(slow), '要点名没跑完的文件')
  const dir = makeTempDir('nomi-related-red-')
  const red = path.join(dir, 'red.node-test.mjs')
  fs.writeFileSync(red, ["import test from 'node:test'", "import assert from 'node:assert/strict'", "test('red', () => assert.equal(1, 2))", ''].join('\n'))
  const failed = await runRelatedTests({ vitest: [], node: [red], browser: [], truncated: 0 }, isolatedRun, { budgetMs: 60_000 })
  assert.notEqual(failed.status, 0, '上限内真红必须拦')
})

test('必红：被选中的 node:test 要加载 .mts / .ts（CI 里是 tsx --test 跑的那类）→ 相关单测也能真跑通，不再 ERR_UNKNOWN_FILE_EXTENSION', async () => {
  const dir = makeTempDir('nomi-related-tsx-')
  const helper = path.join(dir, 'helper.mts')
  const needsTsx = path.join(dir, 'needs-tsx.node-test.mjs')
  fs.writeFileSync(helper, 'export const answer: number = 42')
  fs.writeFileSync(needsTsx, ["import test from 'node:test'", "import assert from 'node:assert/strict'", "import { pathToFileURL } from 'node:url'", "test('加载 .mts', async () => {", `  const mod = await import(pathToFileURL(${JSON.stringify(helper)}).href)`, '  assert.equal(mod.answer, 42)', '})', ''].join(String.fromCharCode(10)))
  const result = await runRelatedTests({ vitest: [], node: [needsTsx], browser: [], truncated: 0 }, isolatedRun, { budgetMs: 60_000 })
  assert.equal(result.status, 0, result.output)
  assert.match(result.note, /node:test 1 个文件通过/)
  assert.deepEqual([...NODE_TEST_ARGV_PREFIX], ['--import', 'tsx', '--test'])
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
  const picked = { vitest: ['a.test.ts'], node: [], browser: [], truncated: 0 }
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
  const hung = await hungGate('typecheck')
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
  const entry = 'scripts/pre-push-contracts.mjs'
  const first = implementationFiles([entry])
  assert.ok(first.has('scripts/lib/typecheckProjects.mjs'))
  const expected = new Set(first)
  first.clear()
  const stat = t.mock.method(fs, 'statSync')
  const read = t.mock.method(fs, 'readFileSync')
  const second = implementationFiles([entry])
  assert.equal(stat.mock.callCount(), 0)
  assert.equal(read.mock.callCount(), 0)
  assert.deepEqual(second, expected)
})

test('批量守卫红了：失败输出只回放最后 25 行，所以红的守卫测试文件要在输出末尾逐个点名，并给出只重跑它们的命令', () => {
  const output = [' FAIL  electron/fileIdentity.structure.test.ts > class guard > x', 'AssertionError: …', ' FAIL  electron/shared/mcpClientRegistry.structure.test.ts > y', '…', ' Test Files  2 failed | 13 passed (15)'].join('\n')
  const ran = ['electron/fileIdentity.structure.test.ts', 'electron/offLedgerEgress.structure.test.ts', 'electron/shared/mcpClientRegistry.structure.test.ts']
  const summary = failedGuardSummary(output, ran)
  assert.match(summary, /红的守卫测试 2 个/)
  assert.match(summary, /electron\/fileIdentity\.structure\.test\.ts/)
  assert.match(summary, /electron\/shared\/mcpClientRegistry\.structure\.test\.ts/)
  assert.doesNotMatch(summary, /offLedgerEgress/, '绿的不点名')
  assert.match(summary, /vitest\.mjs run electron\/fileIdentity\.structure\.test\.ts electron\/shared\/mcpClientRegistry\.structure\.test\.ts/)
  assert.match(failedGuardSummary('boom', ran), /没认出是哪几个/)
})

test('必红：批量守卫从 Vitest JSON 结果提取每个红的测试的用例名与报错第一行，不靠解析颜色文本，且末尾回放必看得到', () => {
  const ran = [
    'src/workbench/generationCanvas/model/derivedOutput.structure.test.ts',
    'electron/offLedgerEgress.structure.test.ts',
    'electron/brokenImport.structure.test.ts',
  ]
  const report = {
    testResults: [
      {
        name: `${repoRoot}/src/workbench/generationCanvas/model/derivedOutput.structure.test.ts`,
        status: 'failed',
        message: '',
        assertionResults: [
          {
            fullName: 'no forgeable provenance identity exists src contains no "meta.derivedFrom"',
            title: 'src contains no "meta.derivedFrom"',
            status: 'failed',
            failureMessages: [
              "Error: ENOENT: no such file or directory, open '/tmp/vanished.ts'\n    at Object.readFileSync (node:fs:441:20)\n    at readSource (tests/setup/readTestInput.ts:19:16)",
            ],
          },
          {
            fullName: 'derived output rules shot-table',
            title: 'shot-table',
            status: 'passed',
            failureMessages: [],
          },
        ],
      },
      {
        name: `${repoRoot}/electron/offLedgerEgress.structure.test.ts`,
        status: 'passed',
        message: '',
        assertionResults: [{ fullName: 'ok', title: 'ok', status: 'passed', failureMessages: [] }],
      },
      {
        name: `${repoRoot}/electron/brokenImport.structure.test.ts`,
        status: 'failed',
        message: "SyntaxError: Unexpected token '}'\n    at compileSourceTextModule",
        assertionResults: [],
      },
    ],
  }
  // 即使原始输出里没有任何 FAIL 文本（模拟只靠 JSON 结果而非解析彩色文本），也能完整列出文件、用例名与报错第一行。
  const summary = failedGuardSummary('plain stderr without ansi', ran, { report, repoRoot })
  assert.match(summary, /红的守卫测试 2 个/)
  assert.match(summary, /src\/workbench\/generationCanvas\/model\/derivedOutput\.structure\.test\.ts/)
  assert.match(summary, /no forgeable provenance identity exists src contains no "meta\.derivedFrom"/)
  assert.match(summary, /Error: ENOENT: no such file or directory, open '\/tmp\/vanished\.ts'/)
  assert.doesNotMatch(summary, /at Object\.readFileSync/, '只放报错第一行，不把整段堆栈塞进末尾 25 行')
  assert.match(summary, /electron\/brokenImport\.structure\.test\.ts/)
  assert.match(summary, /SyntaxError: Unexpected token '\}'/)
  assert.doesNotMatch(summary, /offLedgerEgress/, '绿的不点名')
  assert.match(summary, /vitest\.mjs run src\/workbench\/generationCanvas\/model\/derivedOutput\.structure\.test\.ts electron\/brokenImport\.structure\.test\.ts/)

  // 验证真实写盘与读取 JSON 报告 + 命令行参数包含 JSON 报告器。
  const dir = makeTempDir('nomi-guard-report-')
  const reportFile = path.join(dir, 'report.json')
  fs.writeFileSync(reportFile, JSON.stringify(report))
  assert.deepEqual(readVitestJsonReport(reportFile), report)
  assert.equal(readVitestJsonReport(path.join(dir, 'missing.json')), null)
  const argv = scanGuardVitestArgs(ran, { timeoutMs: 180_000, reportFile })
  assert.ok(argv.includes('--reporter=json'))
  assert.ok(argv.includes(`--outputFile.json=${reportFile}`))
  assert.ok(argv.includes('--reporter=default'))
  assert.match(read('scripts/pre-push-contracts.mjs'), /scanGuardVitestArgs\(/, '批量守卫入口必须开启 Vitest JSON 报告')
  assert.match(read('scripts/pre-push-contracts.mjs'), /readVitestJsonReport\(/, '批量守卫入口必须从 Vitest JSON 报告取失败摘要')
})

test('必红：重门岗并发上限为 2，test:related 排在最前，轻门岗继续填满 CONCURRENCY 剩余槽位', async () => {
  assert.equal(MAX_HEAVY_CONCURRENCY, 2)
  assert.deepEqual([...HEAVY_GATES].sort(), ['check:boundaries', 'test:node-suites', 'test:related', 'test:scan-guards', 'typecheck'])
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
    { name: 'test:node-suites', run: makeGate('test:node-suites') },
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

  // 等初始槽位全部起动（2 重 + 4 轻 = 6）：这里没有定时器，排着的 Promise 跑完就是全部起动
  await new Promise(setImmediate)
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
  await new Promise(setImmediate)
  assert.equal(activeHeavy, 2)
  assert.equal(activeTotal, 6)

  // 放行全部在跑的轻门岗与第一个重门岗（test:related），下一个重门岗顶上
  release(RELATED_TESTS_GATE.name)
  release('check:tokens')
  release('check:vocabularies')
  release('check:controls')
  release('lint:changed')
  await new Promise(setImmediate)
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
    ['typecheck', 'test:scan-guards', 'test:node-suites', RELATED_TESTS_GATE.name].map((name) => ({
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
