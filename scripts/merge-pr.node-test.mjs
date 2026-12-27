// scripts/merge-pr.mjs 的行为与反例测试：
//   反例 1：合并树超过 self-written-loc-baseline.json（#2181+#2182 形状）→ 必拦，永不调 gh pr merge
//   反例 2：本地 scripts/merge-preflight.mjs 或其导入闭包与 origin/main 不一致（过期检出 / 本地改过）→ 必拦，永不调 gh pr merge
//   反例 3：PR headRefOid 在扫描与合并之间移动 → 必拦，永不调 gh pr merge
//   反例 4：检查失败 / 在跑 / 为空 / mergeStateStatus 非 CLEAN / 危险参数（--squash / --admin 等）→ 必拦
//   正例：干净 PR 经真实 runPreflight 放行后，精确执行 gh pr merge <N> --merge --match-head-commit <scannedSha>
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { collectRelativeDeps } from '../evals/t-text/scriptClosure.mjs'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import {
  DEFAULT_GUARD_DATA,
  DEFAULT_GUARD_ENTRIES,
  checkCheckoutFresh,
  main as mergePrMain,
  parseMergePrArgs,
  verifyChecksGreen,
} from './merge-pr.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const realRepoRoot = path.resolve(here, '..')

const FULL_CARD = [
  '## 设计卡',
  '线/负责人：线 A',
  '| ★1 用户怎么用 | 谁在什么时刻 | 当创作者批量生成时我想先看到总价以便决定 | 人工 |',
  '| ★2 谁说了算 | 状态归谁 | 生成批次归 production.run 主进程 owner | door-map |',
  '| ★3 一致与复用 | 同类别处 | 复用 spendCard，没有第二份定义 | git grep |',
  '| ★4 全状态 | 每个状态 | 空 加载 成功 失败 取消中 各一句话 | 截图 |',
  '| 5 中途表 | 打断 | 关窗时不扣费，回执在账本 | 脚本 |',
  '| 6 外部数据与失败 | 外部来源 | 供应商返回异常时提示重试，不甩锅给 key | 文档 |',
  '| 7 性能预算 | 规模 | 不适用：本改动不碰渲染热路径 | 人工 |',
  '| 8 真实条件 | 条件 | Windows 英文界面最小窗口已跑 | 截图 |',
  '| ★9 验收与回滚 | 验收 | 另一条线跑 pnpm run test:core-smoke，回滚 revert 本提交 | 命令 |',
  '',
  '## 独立验收',
  '报告：https://example.com/report 验收线：线 B',
].join('\n')

const GLUE_PR = {
  title: 'feat: 扩展示例逻辑',
  body: `${FULL_CARD}\n归谁：唯一主人（src/glue.ts）`,
}

const SELF_WRITTEN_REGISTRY = {
  enforceFrom: '2026-01-01',
  domainRoots: [],
  entries: [{
    id: 'sample-glue',
    capability: 'sample',
    status: 'justified',
    paths: ['src/glue.ts'],
    alternativesChecked: [{ name: 'x', source: 'https://example.com' }],
    whyNotIntegrated: '领域约束',
    revisitWhen: 'later',
  }],
}

const GREEN_CHECKS = [
  {
    __typename: 'CheckRun',
    name: 'Quality Gate',
    workflowName: 'Quality Gate',
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
    startedAt: '2026-12-23T01:00:00Z',
    completedAt: '2026-12-23T01:02:00Z',
  },
  {
    __typename: 'CheckRun',
    name: 'PR Body',
    workflowName: 'PR Body',
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
    startedAt: '2026-12-23T01:00:00Z',
    completedAt: '2026-12-23T01:00:10Z',
  },
]

const runGit = (cwd, args) => execFileSync('git', args, {
  cwd,
  encoding: 'utf8',
  env: {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
  },
})

function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  }
}

function createMergeFixture(t, { base = {}, head = {}, postForkMain = null } = {}) {
  const dir = makeTempDir('merge-pr-')
  t.after(() => cleanupTestTemp(dir))
  const origin = path.join(dir, 'origin.git')
  const work = path.join(dir, 'work')
  fs.mkdirSync(origin)
  fs.mkdirSync(work)
  runGit(origin, ['init', '-q', '--bare', '-b', 'main'])
  runGit(work, ['init', '-q', '-b', 'main'])
  runGit(work, ['remote', 'add', 'origin', origin])

  // 把真实合并脚本闭包和路由表同步进临时仓库，使 checkCheckoutFresh 在真实文件集合上跑（无 mock）
  const guardClosure = collectRelativeDeps(realRepoRoot, DEFAULT_GUARD_ENTRIES, { allowedRoot: '' })
  assert.ok(guardClosure.includes('scripts/merge-preflight.mjs'))
  assert.ok(guardClosure.includes('scripts/self-written-lib.mjs'))
  assert.ok(guardClosure.includes('evals/t-text/scriptClosure.mjs'))
  assert.ok(guardClosure.includes('scripts/lib/context-attribution.json'))
  assert.ok(guardClosure.includes('docs/engineering/generated-allowlist.json'))
  assert.ok(guardClosure.includes('docs/engineering/design-card.md'))
  const seed = {}
  for (const rel of [...guardClosure, ...DEFAULT_GUARD_DATA]) {
    seed[rel] = fs.readFileSync(path.join(realRepoRoot, rel), 'utf8')
  }
  writeFiles(work, { ...seed, ...base })
  runGit(work, ['add', '-A'])
  runGit(work, ['commit', '-q', '-m', 'base'])
  const baseSha = runGit(work, ['rev-parse', 'HEAD']).trim()
  runGit(work, ['push', '-q', 'origin', 'main'])

  runGit(work, ['checkout', '-q', '-b', 'pr-branch'])
  writeFiles(work, head)
  runGit(work, ['add', '-A'])
  runGit(work, ['commit', '-q', '-m', 'pr'])
  const headSha = runGit(work, ['rev-parse', 'HEAD']).trim()
  runGit(origin, ['fetch', '-q', work, `${headSha}:refs/pull/42/head`])

  // 回到 main，让 origin/main 与 work 同步；如有 postForkMain 则模拟并行 PR 先合入 main
  runGit(work, ['checkout', '-q', 'main'])
  if (postForkMain) {
    writeFiles(work, postForkMain)
    runGit(work, ['add', '-A'])
    runGit(work, ['commit', '-q', '-m', 'main advances'])
    runGit(work, ['push', '-q', 'origin', 'main'])
  }
  runGit(work, ['fetch', '-q', 'origin', 'main'])

  const git = (args) => execFileSync('git', args, {
    cwd: work,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  return { dir, origin, work, baseSha, headSha, git }
}

function makeFakeGh({
  headSha,
  title = 'docs: 更新示例说明',
  body = FULL_CARD,
  checks = GREEN_CHECKS,
  mergeStateStatus = 'CLEAN',
  isCrossRepository = false,
}) {
  const reads = []
  const writes = []
  const execRead = (args) => {
    reads.push(args)
    if (args[0] === 'pr' && args[1] === 'view') {
      const jsonIdx = args.indexOf('--json')
      const fields = jsonIdx >= 0 ? args[jsonIdx + 1] : ''
      const view = {
        title,
        body,
        headRefOid: headSha,
        baseRefName: 'main',
        createdAt: '2026-12-23T00:00:00Z',
        statusCheckRollup: checks,
        state: 'OPEN',
        isDraft: false,
        isCrossRepository,
        mergeStateStatus,
      }
      return JSON.stringify(Object.fromEntries(fields.split(',').map(key => [key, view[key]])))
    }
    throw new Error(`unexpected gh read: ${args.join(' ')}`)
  }
  const execWrite = (args) => {
    writes.push(args)
    return ''
  }
  return { reads, writes, execRead, execWrite }
}

function captureLogs() {
  const stdout = []
  const stderr = []
  return {
    stdout,
    stderr,
    log: (line) => stdout.push(String(line)),
    err: (line) => stderr.push(String(line)),
    text: () => `${stdout.join('\n')}\n${stderr.join('\n')}`,
  }
}

test('反例 1：合并树超过 self-written-loc-baseline.json 必拒，永不调用 gh pr merge', (t) => {
  const fixture = createMergeFixture(t, {
    base: {
      'docs/engineering/self-written.json': SELF_WRITTEN_REGISTRY,
      'src/glue.ts': 'a\nb\n',
    },
    head: {
      'src/glue.ts': 'a\nb\nc\nd\n',
    },
    postForkMain: {
      'scripts/self-written-loc-baseline.json': { maxLoc: 3 },
    },
  })
  const gh = makeFakeGh({ headSha: fixture.headSha, ...GLUE_PR })
  const out = captureLogs()
  const preflightStdout = []
  t.mock.method(console, 'log', (...args) => preflightStdout.push(args.map(String).join(' ')))

  const code = mergePrMain(['42'], {
    execRead: gh.execRead,
    execWrite: gh.execWrite,
    git: fixture.git,
    root: fixture.work,
    log: out.log,
    err: out.err,
  })
  assert.equal(code, 1, out.text())
  assert.deepEqual(gh.writes, [], '容量超限时绝不能调用 gh pr merge')
  assert.match(preflightStdout.join('\n'), /超出 1 行/, '必须由 merge-preflight 报告容量超限原因')
  assert.match(out.text(), /未通过 merge-preflight/)
})

test('反例 2：本地 scripts/merge-preflight.mjs 与 origin/main 不一致（过期或未提交改动）必拒，不调扫描也不合并', (t) => {
  const fixture = createMergeFixture(t, {
    base: { 'docs/a.md': 'a\n' },
    head: { 'docs/a.md': 'b\n' },
  })
  // 模拟本地检出落后 / 被改写过 scripts/merge-preflight.mjs
  const preflightPath = path.join(fixture.work, 'scripts/merge-preflight.mjs')
  fs.appendFileSync(preflightPath, '\n// stale local edit\n')

  let preflightCalled = false
  const gh = makeFakeGh({ headSha: fixture.headSha })
  const out = captureLogs()
  const code = mergePrMain(['42'], {
    execRead: gh.execRead,
    execWrite: gh.execWrite,
    git: fixture.git,
    root: fixture.work,
    preflight: () => {
      preflightCalled = true
      return { code: 0, blocked: false, headSha: fixture.headSha, baseSha: fixture.baseSha, report: null }
    },
    log: out.log,
    err: out.err,
  })
  assert.equal(code, 1, out.text())
  assert.equal(preflightCalled, false, '脚本过期时不能继续跑本地过期 preflight')
  assert.deepEqual(gh.writes, [], '脚本过期时绝不能调用 gh pr merge')
  assert.match(out.text(), /scripts\/merge-preflight\.mjs/)
  assert.match(out.text(), /与 origin\/main 不一致/)
})

test('反例 2b：非入口本地相对依赖缺失时 checkCheckoutFresh fail-closed 返回 ok: false', (t) => {
  const fixture = createMergeFixture(t, {
    base: { 'docs/a.md': 'a\n' },
    head: { 'docs/a.md': 'b\n' },
  })
  fs.unlinkSync(path.join(fixture.work, 'scripts/self-written-lib.mjs'))

  const fresh = checkCheckoutFresh({ git: fixture.git, root: fixture.work, ref: 'origin/main' })
  assert.equal(fresh.ok, false)
  assert.ok(fresh.drifted.length > 0)
  assert.match(fresh.line, /Missing relative import/)
  assert.match(fresh.line, /self-written-lib\.mjs/)
})

test('反例 3：PR headRefOid 与 fetch 到的提交不一致（或扫描期间移动）必拒，永不调用 gh pr merge', (t) => {
  const fixture = createMergeFixture(t, {
    base: { 'docs/a.md': 'a\n' },
    head: { 'docs/a.md': 'b\n' },
  })
  const movedSha = 'f'.repeat(40)
  const gh = makeFakeGh({ headSha: movedSha })
  const out = captureLogs()
  const code = mergePrMain(['42'], {
    execRead: gh.execRead,
    execWrite: gh.execWrite,
    git: fixture.git,
    root: fixture.work,
    log: out.log,
    err: out.err,
  })
  assert.equal(code, 1, out.text())
  assert.deepEqual(gh.writes, [], 'head 不一致时绝不能调用 gh pr merge')
  assert.match(out.text(), /和正文同一版的 PR head|发生了变动|变化或无效/)
})

test('正例：干净 PR 仅调 1× gh pr view、1× git fetch、1× merge-tree，同仓自动带 --delete-branch，fork 省去 --delete-branch', (t) => {
  const fixture = createMergeFixture(t, {
    base: {
      'docs/engineering/self-written.json': SELF_WRITTEN_REGISTRY,
      'scripts/self-written-loc-baseline.json': { maxLoc: 4 },
      'src/glue.ts': 'a\nb\n',
    },
    head: {
      'src/glue.ts': 'a\nb\nc\nd\n',
    },
  })
  const pr = { headSha: fixture.headSha, ...GLUE_PR }
  const gh = makeFakeGh(pr)
  let fetchCount = 0
  let mergeTreeCount = 0
  const countingGit = (args) => {
    if (args[0] === 'fetch') fetchCount += 1
    if (args[0] === 'merge-tree') mergeTreeCount += 1
    return fixture.git(args)
  }
  const out = captureLogs()
  const code = mergePrMain(['42'], {
    execRead: gh.execRead,
    execWrite: gh.execWrite,
    git: countingGit,
    root: fixture.work,
    log: out.log,
    err: out.err,
  })
  assert.equal(code, 0, out.text())
  assert.equal(gh.reads.length, 1, `gh pr view 应只调 1 次，实际 ${gh.reads.length}`)
  assert.equal(fetchCount, 1, `git fetch 应只调 1 次，实际 ${fetchCount}`)
  assert.equal(mergeTreeCount, 1, `git merge-tree 应只算 1 次，实际 ${mergeTreeCount}`)
  assert.deepEqual(gh.writes, [['pr', 'merge', '42', '--merge', '--delete-branch', '--match-head-commit', fixture.headSha]])

  // fork PR (isCrossRepository: true) 省略 --delete-branch
  const forkGh = makeFakeGh({ ...pr, isCrossRepository: true })
  const forkOut = captureLogs()
  assert.equal(mergePrMain(['42'], {
    execRead: forkGh.execRead,
    execWrite: forkGh.execWrite,
    git: fixture.git,
    root: fixture.work,
    log: forkOut.log,
    err: forkOut.err,
  }), 0, forkOut.text())
  assert.deepEqual(forkGh.writes, [['pr', 'merge', '42', '--merge', '--match-head-commit', fixture.headSha]])

  // --dry-run 不调 execWrite
  const dryGh = makeFakeGh(pr)
  const dryOut = captureLogs()
  const dryCode = mergePrMain(['--', '42', '--dry-run'], {
    execRead: dryGh.execRead,
    execWrite: dryGh.execWrite,
    git: fixture.git,
    root: fixture.work,
    log: dryOut.log,
    err: dryOut.err,
  })
  assert.equal(dryCode, 0, dryOut.text())
  assert.deepEqual(dryGh.writes, [])
  assert.match(dryOut.text(), new RegExp(`DRY-RUN \\([0-9.]+s\\): gh pr merge 42 --merge --delete-branch --match-head-commit ${fixture.headSha}`))
})

test('参数与检查守卫：拒绝危险参数、空/失败/取消/在跑检查与非 CLEAN 状态，支持重跑后变绿', (t) => {
  for (const bad of [[], ['42', '--squash'], ['42', '--rebase'], ['42', '--admin'], ['42', '--auto'], ['42', '43'], ['42', '--repo']]) {
    assert.equal(parseMergePrArgs(bad).ok, false, JSON.stringify(bad))
  }
  assert.deepEqual(parseMergePrArgs(['--', '42', '--repo', 'o/r', '--dry-run']), {
    ok: true,
    pr: '42',
    repo: 'o/r',
    dryRun: true,
  })

  assert.equal(verifyChecksGreen([]).ok, false)
  assert.equal(verifyChecksGreen(null).ok, false)
  assert.equal(verifyChecksGreen([{ __typename: 'CheckRun', name: 'CI', status: 'IN_PROGRESS', conclusion: '' }]).ok, false)
  assert.equal(verifyChecksGreen([{ __typename: 'CheckRun', name: 'CI', status: 'COMPLETED', conclusion: 'CANCELLED' }]).ok, false)
  assert.equal(verifyChecksGreen([{ __typename: 'StatusContext', context: 'deploy', state: 'FAILURE' }]).ok, false)
  // 先红后重跑变绿：按最新一次算绿（带绿色 Quality Gate）
  assert.equal(verifyChecksGreen([
    { __typename: 'CheckRun', name: 'Quality Gate', workflowName: 'Quality Gate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-12-23T01:05:00Z' },
    { __typename: 'CheckRun', name: 'CI', workflowName: 'Gate', status: 'COMPLETED', conclusion: 'FAILURE', completedAt: '2026-12-23T01:00:00Z' },
    { __typename: 'CheckRun', name: 'CI', workflowName: 'Gate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-12-23T01:05:00Z' },
  ]).ok, true)
  // 不同 workflow 同名 CheckRun 分桶：A 红 + B 绿（哪怕 B 更新）绝不能互相掩盖
  const crossWorkflow = verifyChecksGreen([
    { __typename: 'CheckRun', name: 'build', workflowName: 'Workflow A', status: 'COMPLETED', conclusion: 'FAILURE', completedAt: '2026-12-23T01:00:00Z' },
    { __typename: 'CheckRun', name: 'build', workflowName: 'Workflow B', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-12-23T01:05:00Z' },
  ])
  assert.equal(crossWorkflow.ok, false)
  assert.match(crossWorkflow.line, /Workflow A \/ build \(FAILURE\)/)
  // 缺少或并列时间戳的同名重跑：有红即 fail-closed，不盲信数组顺序
  assert.equal(verifyChecksGreen([
    { __typename: 'CheckRun', name: 'CI', workflowName: 'Gate', status: 'COMPLETED', conclusion: 'FAILURE' },
    { __typename: 'CheckRun', name: 'CI', workflowName: 'Gate', status: 'COMPLETED', conclusion: 'SUCCESS' },
  ]).ok, false)
  assert.equal(verifyChecksGreen([
    { __typename: 'CheckRun', name: 'CI', workflowName: 'Gate', status: 'COMPLETED', conclusion: 'FAILURE', completedAt: '2026-12-23T01:05:00Z' },
    { __typename: 'CheckRun', name: 'CI', workflowName: 'Gate', status: 'COMPLETED', conclusion: 'SUCCESS', completedAt: '2026-12-23T01:05:00Z' },
  ]).ok, false)
  // 守护数据清单含运行时读取的 JSON / 模板，且共享 AST 闭包内核覆盖静态/动态 import 与资源 URL，不误抓字符串字面量
  assert.ok(DEFAULT_GUARD_DATA.includes('scripts/lib/context-attribution.json'))
  assert.ok(DEFAULT_GUARD_DATA.includes('docs/engineering/design-card.md'))
  const closureDir = makeTempDir('merge-pr-closure-')
  t.after(() => cleanupTestTemp(closureDir))
  writeFiles(closureDir, {
    'scripts/entry.mjs': [
      "import fs from 'node:fs'",
      "const sample = './not-an-import.mjs'",
      "import { a, b } from './real.mjs'",
      "const mod = await import('../dyn.mjs')",
      "const tpl = new URL('../data/cfg.json', import.meta.url)",
      'void fs; void sample; void a; void b; void mod; void tpl',
    ].join('\n'),
    'scripts/real.mjs': 'export const a = 1; export const b = 2;\n',
    'scripts/not-an-import.mjs': 'export const nope = true;\n',
    'dyn.mjs': 'export default 1;\n',
    'data/cfg.json': '{}\n',
  })
  assert.deepEqual(
    collectRelativeDeps(closureDir, ['scripts/entry.mjs'], { allowedRoot: '' }),
    ['data/cfg.json', 'dyn.mjs', 'scripts/entry.mjs', 'scripts/real.mjs'],
  )

  const fixture = createMergeFixture(t, {
    base: { 'docs/a.md': 'a\n' },
    head: { 'docs/a.md': 'b\n' },
  })
  const ghBlocked = makeFakeGh({ headSha: fixture.headSha, mergeStateStatus: 'BEHIND' })
  const outBlocked = captureLogs()
  assert.equal(mergePrMain(['42'], {
    execRead: ghBlocked.execRead,
    execWrite: ghBlocked.execWrite,
    git: fixture.git,
    root: fixture.work,
    log: outBlocked.log,
    err: outBlocked.err,
  }), 1)
  assert.deepEqual(ghBlocked.writes, [])
  assert.match(outBlocked.text(), /mergeStateStatus 是 BEHIND/)

  const ghFetchFail = makeFakeGh({ headSha: fixture.headSha })
  const outFetchFail = captureLogs()
  assert.equal(mergePrMain(['42'], {
    execRead: ghFetchFail.execRead,
    execWrite: ghFetchFail.execWrite,
    git: (args) => {
      if (args[0] === 'fetch') throw new Error('network down')
      return fixture.git(args)
    },
    root: fixture.work,
    log: outFetchFail.log,
    err: outFetchFail.err,
  }), 1)
  assert.deepEqual(ghFetchFail.writes, [])
  assert.match(outFetchFail.text(), /git fetch origin main 失败/)
})

const ghCheck = (workflowName, name, runId, conclusion, {
  repo = 'aqm857886159/Nomi',
  jobId = '1',
  status = 'COMPLETED',
  startedAt = '2026-12-23T20:50:55Z',
  completedAt = '2026-12-23T20:50:55Z',
  detailsUrl = `https://github.com/${repo}/actions/runs/${runId}/job/${jobId}`,
} = {}) => ({
  __typename: 'CheckRun',
  workflowName,
  name,
  status,
  conclusion,
  startedAt,
  completedAt,
  detailsUrl,
})

// 真实 #2215 (4c800f5e04) 形状：旧轮 51435188647 在 matrix 展开前被取消，新轮 51435195022 全量展开且 Quality Gate 成功
const PR_2215_ROLLUP = [
  ghCheck('Desktop Preview', 'mac-preview', 51435188768, 'SKIPPED', { jobId: '158938098268', startedAt: '2026-12-23T20:50:59Z', completedAt: '2026-12-23T20:50:52Z' }),
  ghCheck('Desktop Preview', 'windows-preview', 51435188768, 'SKIPPED', { jobId: '158938095464', startedAt: '2026-12-23T20:50:58Z', completedAt: '2026-12-23T20:50:52Z' }),
  ghCheck('PR Body', 'PR Body', 51435188739, 'SUCCESS', { jobId: '158938031482', startedAt: '2026-12-23T20:52:10Z', completedAt: '2026-12-23T20:52:57Z' }),
  ghCheck('Win Installer Scenarios', 'Windows installer scenarios', 51435234113, 'SUCCESS', { jobId: '158938185662', startedAt: '2026-12-23T20:53:50Z', completedAt: '2026-12-23T21:15:31Z' }),
  // 旧轮 51435188647（全部 CANCELLED，含未展开的 matrix 占位名）
  ghCheck('Quality Gate', 'Validation Scope', 51435188647, 'CANCELLED', { jobId: '158938031794', startedAt: '2026-12-23T20:50:53Z' }),
  ghCheck('Quality Gate', 'Contracts', 51435188647, 'CANCELLED', { jobId: '158938060638' }),
  ghCheck('Quality Gate', 'Contracts (hook entrypoints)', 51435188647, 'CANCELLED', { jobId: '158938060526' }),
  ghCheck('Quality Gate', 'Unit', 51435188647, 'CANCELLED', { jobId: '158938060530' }),
  ghCheck('Quality Gate', 'E2E Walkthroughs (Linux)', 51435188647, 'CANCELLED', { jobId: '158938061359' }),
  ghCheck('Quality Gate', 'Canvas Acceptance (Linux)', 51435188647, 'CANCELLED', { jobId: '158938060505' }),
  ghCheck('Quality Gate', 'Canvas Performance (Linux)', 51435188647, 'CANCELLED', { jobId: '158938061334' }),
  ghCheck('Quality Gate', 'Core Flow Smoke (${{ matrix.fixture }})', 51435188647, 'CANCELLED', { jobId: '158938060313' }),
  ghCheck('Quality Gate', 'Mac Package', 51435188647, 'CANCELLED', { jobId: '158938061442' }),
  ghCheck('Quality Gate', 'Design Lab (macOS) visual', 51435188647, 'CANCELLED', { jobId: '158938060459' }),
  ghCheck('Quality Gate', 'Design Lab (macOS) orphan', 51435188647, 'CANCELLED', { jobId: '158938059878' }),
  ghCheck('Quality Gate', 'Quality Gate', 51435188647, 'CANCELLED', { jobId: '158938062072' }),
  // 新轮 51435195022（全部展开并通过，Quality Gate 为 SUCCESS）
  ghCheck('Quality Gate', 'Validation Scope', 51435195022, 'SUCCESS', { jobId: '158938063982', startedAt: '2026-12-23T20:52:59Z', completedAt: '2026-12-23T20:53:27Z' }),
  ghCheck('Quality Gate', 'Contracts', 51435195022, 'SUCCESS', { jobId: '158939700879', startedAt: '2026-12-23T20:54:57Z', completedAt: '2026-12-23T21:09:35Z' }),
  ghCheck('Quality Gate', 'Contracts (hook entrypoints)', 51435195022, 'SUCCESS', { jobId: '158939700792', startedAt: '2026-12-23T21:05:14Z', completedAt: '2026-12-23T21:14:15Z' }),
  ghCheck('Quality Gate', 'Unit (1)', 51435195022, 'SUCCESS', { jobId: '158939700921', startedAt: '2026-12-23T20:59:22Z', completedAt: '2026-12-23T21:13:21Z' }),
  ghCheck('Quality Gate', 'Unit (2)', 51435195022, 'SUCCESS', { jobId: '158939700917', startedAt: '2026-12-23T21:07:36Z', completedAt: '2026-12-23T21:21:36Z' }),
  ghCheck('Quality Gate', 'Unit (3)', 51435195022, 'SUCCESS', { jobId: '158939700952', startedAt: '2026-12-23T21:00:23Z', completedAt: '2026-12-23T21:16:48Z' }),
  ghCheck('Quality Gate', 'E2E Walkthroughs (Linux) (1)', 51435195022, 'SUCCESS', { jobId: '158939700977', startedAt: '2026-12-23T21:01:01Z', completedAt: '2026-12-23T21:13:56Z' }),
  ghCheck('Quality Gate', 'E2E Walkthroughs (Linux) (2)', 51435195022, 'SUCCESS', { jobId: '158939700941', startedAt: '2026-12-23T21:02:24Z', completedAt: '2026-12-23T21:18:14Z' }),
  ghCheck('Quality Gate', 'E2E Walkthroughs (Linux) (3)', 51435195022, 'SUCCESS', { jobId: '158939701000', startedAt: '2026-12-23T21:04:47Z', completedAt: '2026-12-23T21:20:34Z' }),
  ghCheck('Quality Gate', 'Canvas Acceptance (Linux) (1)', 51435195022, 'SUCCESS', { jobId: '158939700956', startedAt: '2026-12-23T20:53:51Z', completedAt: '2026-12-23T21:00:59Z' }),
  ghCheck('Quality Gate', 'Canvas Acceptance (Linux) (2)', 51435195022, 'SUCCESS', { jobId: '158939700820', startedAt: '2026-12-23T21:05:36Z', completedAt: '2026-12-23T21:12:45Z' }),
  ghCheck('Quality Gate', 'Canvas Performance (Linux)', 51435195022, 'SKIPPED', { jobId: '158939703068', startedAt: '2026-12-23T20:53:27Z', completedAt: '2026-12-23T20:53:27Z' }),
  ghCheck('Quality Gate', 'Core Flow Smoke (empty)', 51435195022, 'SUCCESS', { jobId: '158939700946', startedAt: '2026-12-23T21:05:41Z', completedAt: '2026-12-23T21:11:04Z' }),
  ghCheck('Quality Gate', 'Core Flow Smoke (used)', 51435195022, 'SUCCESS', { jobId: '158939700893', startedAt: '2026-12-23T21:06:51Z', completedAt: '2026-12-23T21:11:03Z' }),
  ghCheck('Quality Gate', 'Mac Package', 51435195022, 'SKIPPED', { jobId: '158939703687', startedAt: '2026-12-23T20:53:27Z', completedAt: '2026-12-23T20:53:27Z' }),
  ghCheck('Quality Gate', 'Design Lab (macOS) visual', 51435195022, 'SKIPPED', { jobId: '158939702931', startedAt: '2026-12-23T20:53:27Z', completedAt: '2026-12-23T20:53:27Z' }),
  ghCheck('Quality Gate', 'Design Lab (macOS) orphan', 51435195022, 'SKIPPED', { jobId: '158939703813', startedAt: '2026-12-23T20:53:27Z', completedAt: '2026-12-23T20:53:27Z' }),
  ghCheck('Quality Gate', 'Quality Gate', 51435195022, 'SUCCESS', { jobId: '158958022746', startedAt: '2026-12-23T21:23:54Z', completedAt: '2026-12-23T21:24:01Z' }),
]

test('被取代的取消轮 1：真实 #2215 形状（旧轮全 CANCELLED 含未展开占位名 + 新轮全展开且 Quality Gate SUCCESS）→ 放行', () => {
  const verdict = verifyChecksGreen(PR_2215_ROLLUP)
  assert.equal(verdict.ok, true, verdict.line)
  assert.equal(verdict.superseded, 12)
  assert.match(verdict.line, /已忽略被更新一轮 Quality Gate 成功取代的 12 条 CANCELLED 记录/)
})

test('被取代的取消轮 2：旧轮真实 FAILURE（即便新轮同工作流同名检查与 Quality Gate 全 SUCCESS）→ 仍必拦', () => {
  const withOldFailure = [
    ghCheck('Quality Gate', 'Contracts', 51435188647, 'FAILURE', { completedAt: '2026-12-23T20:50:55Z' }),
    ghCheck('Quality Gate', 'Core Flow Smoke (${{ matrix.fixture }})', 51435188647, 'CANCELLED'),
    ghCheck('Quality Gate', 'Contracts', 51435195022, 'SUCCESS', { completedAt: '2026-12-23T21:09:35Z' }),
    ghCheck('Quality Gate', 'Quality Gate', 51435195022, 'SUCCESS', { completedAt: '2026-12-23T21:24:01Z' }),
  ]
  const verdict = verifyChecksGreen(withOldFailure)
  assert.equal(verdict.ok, false)
  assert.match(verdict.line, /Quality Gate \/ Contracts \(FAILURE\)/)
})

test('被取代的取消轮 3：旧轮 CANCELLED + 新轮仍在跑（IN_PROGRESS / QUEUED）→ 仍必拦', () => {
  const stillRunning = [
    ghCheck('Quality Gate', 'Core Flow Smoke (${{ matrix.fixture }})', 51435188647, 'CANCELLED'),
    ghCheck('Quality Gate', 'Unit (1)', 51435195022, '', { status: 'IN_PROGRESS' }),
    ghCheck('Quality Gate', 'Quality Gate', 51435195022, 'SUCCESS', { completedAt: '2026-12-23T21:24:01Z' }),
  ]
  const verdict = verifyChecksGreen(stillRunning)
  assert.equal(verdict.ok, false)
  assert.match(verdict.line, /仍在跑：Quality Gate \/ Unit \(1\)/)
  assert.match(verdict.line, /Core Flow Smoke \(\$\{\{ matrix\.fixture \}\}\) \(CANCELLED\)/)

  const queued = [
    ghCheck('Quality Gate', 'Validation Scope', 51435188647, 'CANCELLED'),
    ghCheck('Quality Gate', 'Validation Scope', 51435195022, '', { status: 'QUEUED' }),
  ]
  assert.equal(verifyChecksGreen(queued).ok, false)
})

test('被取代的取消轮 4：旧轮 CANCELLED 且没有更新一轮（即便其他工作流成功）→ 仍必拦', () => {
  const noNewerRun = [
    ghCheck('PR Body', 'PR Body', 51435188739, 'SUCCESS'),
    ghCheck('Quality Gate', 'Validation Scope', 51435188647, 'CANCELLED'),
    ghCheck('Quality Gate', 'Quality Gate', 51435188647, 'CANCELLED'),
    ghCheck('Other Workflow', 'Quality Gate', 99999999999, 'SUCCESS'),
  ]
  const verdict = verifyChecksGreen(noNewerRun)
  assert.equal(verdict.ok, false)
  assert.match(verdict.line, /Quality Gate \/ Validation Scope \(CANCELLED\)/)
  assert.match(verdict.line, /Quality Gate \/ Quality Gate \(CANCELLED\)/)
})

test('被取代的取消轮边界：detailsUrl 缺失/不可解析、取消发生在更新的 runId（哪怕时间戳更早）→ fail-closed 必拦', () => {
  const missingUrl = [
    ghCheck('Quality Gate', 'Validation Scope', 51435188647, 'CANCELLED', { detailsUrl: '' }),
    ghCheck('Quality Gate', 'Validation Scope', 51435195022, 'SUCCESS', { detailsUrl: '' }),
    ghCheck('Quality Gate', 'Quality Gate', 51435195022, 'SUCCESS'),
  ]
  assert.equal(verifyChecksGreen(missingUrl).ok, false)

  const badUrl = [
    ghCheck('Quality Gate', 'Validation Scope', 51435188647, 'CANCELLED', { detailsUrl: 'https://evil.example/aqm857886159/Nomi/actions/runs/51435188647/job/1' }),
    ghCheck('Quality Gate', 'Quality Gate', 51435195022, 'SUCCESS'),
  ]
  assert.equal(verifyChecksGreen(badUrl).ok, false)

  const newerRunCancelled = [
    ghCheck('Quality Gate', 'Quality Gate', 51435195022, 'SUCCESS', { completedAt: '2026-12-23T22:00:00Z' }),
    ghCheck('Quality Gate', 'Validation Scope', 51435200000, 'CANCELLED', { completedAt: '2026-12-23T20:00:00Z' }),
  ]
  const newerVerdict = verifyChecksGreen(newerRunCancelled)
  assert.equal(newerVerdict.ok, false)
  assert.match(newerVerdict.line, /Quality Gate \/ Validation Scope \(CANCELLED\)/)

  // 同名不同 runId：旧轮完成时间被故意写得更晚时，依然只认数字 runId（51435195022 > 51435188647）
  const skewedClock = [
    ghCheck('Quality Gate', 'Validation Scope', 51435188647, 'CANCELLED', { completedAt: '2026-12-23T23:59:59Z' }),
    ghCheck('Quality Gate', 'Validation Scope', 51435195022, 'SUCCESS', { completedAt: '2026-12-23T20:53:27Z' }),
    ghCheck('Quality Gate', 'Quality Gate', 51435195022, 'SUCCESS', { completedAt: '2026-12-23T21:24:01Z' }),
  ]
  assert.equal(verifyChecksGreen(skewedClock).ok, true)
})

test('PR Body 单一主人：旧 FAILURE + 新 SUCCESS（含真实 #2261 形状）放行，倒退/在跑必拦，Quality Gate 仍严格 fail-closed', () => {
  // (a) 真实 #2261 形状：改 PR 正文触发新 PR Body run（51413527859 SUCCESS），同 commit 遗留旧 run（51412945759 FAILURE）
  const pr2261Like = [
    ghCheck('PR Body', 'PR Body', 51412945759, 'FAILURE', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:10:30Z' }),
    ghCheck('PR Body', 'PR Body', 51413527859, 'SUCCESS', { startedAt: '2026-12-23T21:20:00Z', completedAt: '2026-12-23T21:20:30Z' }),
    ghCheck('Quality Gate', 'Quality Gate', 51412945800, 'SUCCESS', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:19:00Z' }),
  ]
  const okVerdict = verifyChecksGreen(pr2261Like)
  assert.equal(okVerdict.ok, true, okVerdict.line)
  assert.match(okVerdict.line, /全部 2 项检查均已完成且通过/)

  // 仅包含 PR Body（缺少 Quality Gate）必须因缺 Quality Gate 拒合，而不是误报「没有有效条目」
  const onlyPrBody = [
    ghCheck('PR Body', 'PR Body', 51412945759, 'FAILURE', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:10:30Z' }),
    ghCheck('PR Body', 'PR Body', 51413527859, 'SUCCESS', { startedAt: '2026-12-23T21:20:00Z', completedAt: '2026-12-23T21:20:30Z' }),
  ]
  const onlyVerdict = verifyChecksGreen(onlyPrBody)
  assert.equal(onlyVerdict.ok, false)
  assert.deepEqual(onlyVerdict.failed, ['Quality Gate / Quality Gate (MISSING)'])

  // (b) 旧 SUCCESS + 新 FAILURE（正文又改坏了）→ 必拦，并携带最新结论
  const greenQg = ghCheck('Quality Gate', 'Quality Gate', 51412945800, 'SUCCESS', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:19:00Z' })
  const regressed = [
    greenQg,
    ghCheck('PR Body', 'PR Body', 51412945759, 'SUCCESS', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:10:30Z' }),
    ghCheck('PR Body', 'PR Body', 51413527859, 'FAILURE', { startedAt: '2026-12-23T21:20:00Z', completedAt: '2026-12-23T21:20:30Z' }),
  ]
  const regressedVerdict = verifyChecksGreen(regressed)
  assert.equal(regressedVerdict.ok, false)
  assert.deepEqual(regressedVerdict.failed, ['PR Body / PR Body (FAILURE)'])
  assert.match(regressedVerdict.line, /PR Body \/ PR Body \(FAILURE\)/)

  // 最新一次是 CANCELLED 同样按 prBodyCheckVerdict 判失败并带出精确结论
  const cancelledLatest = [
    greenQg,
    ghCheck('PR Body', 'PR Body', 51412945759, 'SUCCESS', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:10:30Z' }),
    ghCheck('PR Body', 'PR Body', 51413527859, 'CANCELLED', { startedAt: '2026-12-23T21:20:00Z', completedAt: '2026-12-23T21:20:30Z' }),
  ]
  const cancelledVerdict = verifyChecksGreen(cancelledLatest)
  assert.equal(cancelledVerdict.ok, false)
  assert.deepEqual(cancelledVerdict.failed, ['PR Body / PR Body (CANCELLED)'])

  // (c) 任一 PR Body run 仍在跑（IN_PROGRESS / QUEUED）→ 必拦并记入 pending
  for (const status of ['IN_PROGRESS', 'QUEUED']) {
    const running = [
      greenQg,
      ghCheck('PR Body', 'PR Body', 51412945759, 'SUCCESS', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:10:30Z' }),
      ghCheck('PR Body', 'PR Body', 51413527859, '', { status, startedAt: '0001-01-01T00:00:00Z', completedAt: '0001-01-01T00:00:00Z' }),
    ]
    const pendingVerdict = verifyChecksGreen(running)
    assert.equal(pendingVerdict.ok, false, status)
    assert.deepEqual(pendingVerdict.pending, ['PR Body / PR Body'], status)
    assert.match(pendingVerdict.line, /仍在跑：PR Body \/ PR Body/)
  }

  // (d) Quality Gate 旧 FAILURE run + 新 SUCCESS run 仍严格 fail-closed
  const qgOldFailure = [
    ghCheck('PR Body', 'PR Body', 51413527859, 'SUCCESS', { startedAt: '2026-12-23T21:20:00Z', completedAt: '2026-12-23T21:20:30Z' }),
    ghCheck('Quality Gate', 'Quality Gate', 51412945800, 'FAILURE', { startedAt: '2026-12-23T21:10:00Z', completedAt: '2026-12-23T21:15:00Z' }),
    ghCheck('Quality Gate', 'Quality Gate', 51413527900, 'SUCCESS', { startedAt: '2026-12-23T21:20:00Z', completedAt: '2026-12-23T21:30:00Z' }),
  ]
  const qgVerdict = verifyChecksGreen(qgOldFailure)
  assert.equal(qgVerdict.ok, false)
  assert.deepEqual(qgVerdict.failed, ['Quality Gate / Quality Gate (FAILURE)'])
})

test('反例 4：origin/main 在扫描与合并之间变动或 ls-remote 失败 → 必拒，永不调用 gh pr merge', (t) => {
  const fixture = createMergeFixture(t, {
    base: { 'docs/a.md': 'a\n' },
    head: { 'docs/a.md': 'b\n' },
  })
  const movedBase = 'e'.repeat(40)
  const ghMoved = makeFakeGh({ headSha: fixture.headSha })
  const outMoved = captureLogs()
  const movedCode = mergePrMain(['42'], {
    execRead: ghMoved.execRead,
    execWrite: ghMoved.execWrite,
    git: (args) => {
      if (args[0] === 'ls-remote') return `${movedBase}\trefs/heads/main\n`
      return fixture.git(args)
    },
    root: fixture.work,
    log: outMoved.log,
    err: outMoved.err,
  })
  assert.equal(movedCode, 1, outMoved.text())
  assert.deepEqual(ghMoved.writes, [], 'origin/main 移动后绝不能调用 gh pr merge')
  assert.match(outMoved.text(), /origin\/main 在扫描与合并之间发生了变动/)

  const ghFail = makeFakeGh({ headSha: fixture.headSha })
  const outFail = captureLogs()
  const failCode = mergePrMain(['42'], {
    execRead: ghFail.execRead,
    execWrite: ghFail.execWrite,
    git: (args) => {
      if (args[0] === 'ls-remote') throw new Error('ls-remote timeout')
      return fixture.git(args)
    },
    root: fixture.work,
    log: outFail.log,
    err: outFail.err,
  })
  assert.equal(failCode, 1, outFail.text())
  assert.deepEqual(ghFail.writes, [], 'ls-remote 失败后绝不能调用 gh pr merge')
  assert.match(outFail.text(), /合并前复核 origin\/main 失败/)
})
