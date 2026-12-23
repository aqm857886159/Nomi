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
  body = FULL_CARD,
  checks = GREEN_CHECKS,
  mergeStateStatus = 'CLEAN',
  secondViewOverrides = null,
}) {
  const reads = []
  const writes = []
  let viewCount = 0
  const execRead = (args) => {
    reads.push(args)
    if (args[0] === 'pr' && args[1] === 'view') {
      viewCount += 1
      const jsonIdx = args.indexOf('--json')
      const fields = jsonIdx >= 0 ? args[jsonIdx + 1] : ''
      // 第 1 次是 merge-pr 的扫描前读；第 2 次是 runPreflight 读；第 3 次是 merge-pr 的合并前复核
      const isFinalView = viewCount >= 3 && fields.includes('mergeStateStatus')
      const base = {
        body,
        headRefOid: headSha,
        baseRefName: 'main',
        createdAt: '2026-12-23T00:00:00Z',
        statusCheckRollup: checks,
        state: 'OPEN',
        isDraft: false,
        mergeStateStatus,
      }
      return JSON.stringify(isFinalView && secondViewOverrides ? { ...base, ...secondViewOverrides } : base)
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
  const gh = makeFakeGh({ headSha: fixture.headSha })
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

test('反例 3：PR headRefOid 在扫描与合并之间变动必拒，永不调用 gh pr merge', (t) => {
  const fixture = createMergeFixture(t, {
    base: { 'docs/a.md': 'a\n' },
    head: { 'docs/a.md': 'b\n' },
  })
  const movedSha = 'f'.repeat(40)
  const gh = makeFakeGh({
    headSha: fixture.headSha,
    secondViewOverrides: { headRefOid: movedSha },
  })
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
  assert.deepEqual(gh.writes, [], 'head 移动后绝不能调用 gh pr merge')
  assert.match(out.text(), /发生了变动/)
})

test('正例：干净 PR 通过真实 merge-preflight 后，精确执行 gh pr merge --merge --match-head-commit <scannedSha>', (t) => {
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
  const gh = makeFakeGh({ headSha: fixture.headSha })
  const out = captureLogs()
  const code = mergePrMain(['42'], {
    execRead: gh.execRead,
    execWrite: gh.execWrite,
    git: fixture.git,
    root: fixture.work,
    log: out.log,
    err: out.err,
  })
  assert.equal(code, 0, out.text())
  assert.deepEqual(gh.writes, [['pr', 'merge', '42', '--merge', '--match-head-commit', fixture.headSha]])

  // --dry-run 不调 execWrite
  const dryGh = makeFakeGh({ headSha: fixture.headSha })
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
  assert.match(dryOut.text(), new RegExp(`DRY-RUN: gh pr merge 42 --merge --match-head-commit ${fixture.headSha}`))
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
  // 先红后重跑变绿：按最新一次算绿
  assert.equal(verifyChecksGreen([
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
