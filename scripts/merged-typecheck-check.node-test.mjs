// scripts/lib/mergedTypecheckCheck.mjs 的行为与反例测试（全部使用自包含临时仓库，毫秒级，不启动真实 tsc）：
//   反例 1：main 修改导出函数签名、PR 新增旧签名调用 → 合并树失败 → ok: false, state: 'failed'
//   正例 1：双分支互不冲突且合并树通过 → ok: true, state: 'ok'，且临时目录已清理、node_modules 完好、NOMI_TYPECHECK_PATHS 已清空
//   快路径 1：PR 已基于最新 base（treeOid === headTreeOid）→ runTypecheck 调用 0 次，ok: true, state: 'unchanged'
//   快路径 2：main 只改 docs / 未被编译引用的治理 JSON → runTypecheck 调用 0 次，ok: true, state: 'unchanged'
//   触发覆盖：main 改 tsconfig.json、scripts/test-types-baseline.json 或被 TS 引用的 JSON → 必触发核验
//   冲突：merge-tree 失败 → ok: false, state: 'conflict'
//   未核成：缺 node_modules / 合并树 package.json 或 pnpm-lock.yaml 与 root 不一致 / 缺 typecheck.mjs / spawn 报错或超时 / 非 TS 异常退出 → ok: false, state: 'unverified'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { mergedTypecheckCheckVerdict } from './lib/mergedTypecheckCheck.mjs'

const makeGit = (cwd) => (args) => execFileSync('git', args, {
  cwd,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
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
    fs.writeFileSync(abs, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`)
  }
}

// 轻量替身 typecheck.mjs：核对 src/lib.ts 的 export function greet 声明与 src/caller.ts 调用参数个数，
// 用于在毫秒级验证真实的 git archive → tar → symlink node_modules → spawnSync 整条链路。
const MINI_TYPECHECK_SCRIPT = `import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const nm = path.join(root, 'node_modules')
if (!fs.lstatSync(nm).isSymbolicLink()) {
  console.error('node_modules must be symlinked from checkout')
  process.exit(2)
}
if (process.env.NOMI_TYPECHECK_PATHS !== undefined) {
  console.error('NOMI_TYPECHECK_PATHS must be cleared')
  process.exit(2)
}
if (!process.env.NOMI_TSC_BUILDINFO_DIR || !process.env.NOMI_TSC_BUILDINFO_DIR.startsWith(root)) {
  console.error('NOMI_TSC_BUILDINFO_DIR must point inside isolated temp dir')
  process.exit(2)
}
if (!process.argv.includes('--incremental')) {
  console.error('mergedTypecheckCheck must pass --incremental for warm cache')
  process.exit(2)
}
const lib = fs.readFileSync(path.join(root, 'src/lib.ts'), 'utf8')
const caller = fs.readFileSync(path.join(root, 'src/caller.ts'), 'utf8')
const decl = /export function greet\\(([^)]*)\\)/.exec(lib)
const expected = decl && decl[1].trim() ? decl[1].split(',').length : 0
const calls = [...caller.matchAll(/greet\\(([^)]*)\\)/g)]
for (const call of calls) {
  const actual = call[1].trim() ? call[1].split(',').length : 0
  if (actual !== expected) {
    console.log(\`src/caller.ts(1,1): error TS2554: Expected \${expected} arguments, but got \${actual}.\`)
    console.error('✖ 1 份类型检查未通过：tsc app')
    process.exit(1)
  }
}
console.log('✅ 5 份检查通过')
`

function createFixture(t, { fork, main = null, pr = null, withNodeModules = true }) {
  const dir = makeTempDir('merged-typecheck-test-')
  t.after(() => cleanupTestTemp(dir))
  const git = makeGit(dir)
  git(['init', '-q', '-b', 'main'])
  writeFiles(dir, fork)
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'fork'])
  const forkSha = git(['rev-parse', 'HEAD']).trim()

  git(['checkout', '-q', '-b', 'pr'])
  if (pr) {
    writeFiles(dir, pr)
    git(['add', '-A'])
    git(['commit', '-q', '-m', 'pr'])
  }
  const headSha = git(['rev-parse', 'HEAD']).trim()

  git(['checkout', '-q', 'main'])
  if (main) {
    writeFiles(dir, main)
    git(['add', '-A'])
    git(['commit', '-q', '-m', 'main'])
  }
  const baseSha = git(['rev-parse', 'HEAD']).trim()

  if (withNodeModules) {
    const nmDir = path.join(dir, 'node_modules')
    fs.mkdirSync(nmDir, { recursive: true })
    fs.writeFileSync(path.join(nmDir, '.keep'), 'sentinel\n')
  }

  return { dir, git, forkSha, baseSha, headSha }
}

const BASE_FILES = {
  'package.json': { name: 'mini', version: '1.0.0' },
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
  'scripts/typecheck.mjs': MINI_TYPECHECK_SCRIPT,
  'src/lib.ts': 'export function greet(name: string) { return name }\n',
  'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('hi')\n",
}

test('反例：main 改导出函数签名、PR 新增旧签名调用 → 真实解包并运行 typecheck 后报 failed', (t) => {
  const prevPaths = process.env.NOMI_TYPECHECK_PATHS
  const prevBuildInfo = process.env.NOMI_TSC_BUILDINFO_DIR
  t.after(() => {
    if (prevPaths === undefined) delete process.env.NOMI_TYPECHECK_PATHS
    else process.env.NOMI_TYPECHECK_PATHS = prevPaths
    if (prevBuildInfo === undefined) delete process.env.NOMI_TSC_BUILDINFO_DIR
    else process.env.NOMI_TSC_BUILDINFO_DIR = prevBuildInfo
  })
  process.env.NOMI_TYPECHECK_PATHS = '["src/only-one.ts"]'
  process.env.NOMI_TSC_BUILDINFO_DIR = 'stale-buildinfo-dir'

  const { dir, git, baseSha, headSha } = createFixture(t, {
    fork: BASE_FILES,
    main: {
      'src/lib.ts': 'export function greet(name: string, punctuation: string) { return name + punctuation }\n',
    },
    pr: {
      'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('a')\nexport const msg2 = greet('b')\n",
    },
  })

  const verdict = mergedTypecheckCheckVerdict({ git, baseSha, headSha, root: dir })
  assert.equal(verdict.ok, false, verdict.line ?? '')
  assert.equal(verdict.state, 'failed', verdict.line ?? '')
  assert.match(verdict.line ?? '', /error TS2554: Expected 2 arguments, but got 1/)
  assert.equal(fs.readFileSync(path.join(dir, 'node_modules', '.keep'), 'utf8'), 'sentinel\n')
})

test('正例：双分支兼容改动 → 解包、软链、清空 NOMI_TYPECHECK_PATHS 并通过后返回 ok', (t) => {
  const prevEnv = process.env.NOMI_TYPECHECK_PATHS
  t.after(() => {
    if (prevEnv === undefined) delete process.env.NOMI_TYPECHECK_PATHS
    else process.env.NOMI_TYPECHECK_PATHS = prevEnv
  })
  process.env.NOMI_TYPECHECK_PATHS = '["src/only-one.ts"]'

  const { dir, git, baseSha, headSha } = createFixture(t, {
    fork: BASE_FILES,
    main: {
      'src/other.ts': 'export const other = 1\n',
    },
    pr: {
      'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('updated')\n",
    },
  })

  const verdict = mergedTypecheckCheckVerdict({ git, baseSha, headSha, root: dir })
  assert.equal(verdict.ok, true, verdict.line ?? '')
  assert.equal(verdict.state, 'ok')
  assert.match(verdict.line ?? '', /合并后全量类型检查通过/)
  assert.equal(fs.readFileSync(path.join(dir, 'node_modules', '.keep'), 'utf8'), 'sentinel\n')
})

test('温缓存投喂：root/node_modules/.cache/nomi-typecheck 的 .tsbuildinfo 会复制到隔离临时目录供 --incremental 复用，不修改 root 源缓存', (t) => {
  const { dir, git, baseSha, headSha, forkSha } = createFixture(t, {
    fork: BASE_FILES,
    main: { 'src/other.ts': 'export const other = 2\n' },
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('warm')\n" },
  })
  const rootCacheDir = path.join(dir, 'node_modules', '.cache', 'nomi-typecheck')
  fs.mkdirSync(rootCacheDir, { recursive: true })
  fs.writeFileSync(path.join(rootCacheDir, 'tsc-app.tsbuildinfo'), '{"seed":true}\n')

  const seen = { hasSeed: false, passedIncremental: false, buildInfoDir: null }
  const verdict = mergedTypecheckCheckVerdict({
    git,
    baseSha,
    headSha,
    forkSha,
    root: dir,
    runTypecheck: (cwd) => {
      // 验证通过真实 defaultRunTypecheck 路径会在 cwd/.nomi-tsbuildinfo 落种子，此处也顺带验证自定义 runner 与预计算 forkSha/treeOid
      seen.buildInfoDir = cwd
      return { status: 0, stdout: '', stderr: '' }
    },
  })
  assert.equal(verdict.ok, true)
  assert.ok(seen.buildInfoDir)

  // 用真实 defaultRunTypecheck + 定制脚本验证 .tsbuildinfo 种子复制与只读隔离
  const checkSeedScript = `import fs from 'node:fs'
import path from 'node:path'
const dir = process.env.NOMI_TSC_BUILDINFO_DIR
if (!dir || !fs.existsSync(path.join(dir, 'tsc-app.tsbuildinfo'))) {
  console.error('missing seeded tsbuildinfo')
  process.exit(2)
}
fs.writeFileSync(path.join(dir, 'tsc-app.tsbuildinfo'), '{"mutated":true}\\n')
console.log('ok')
`
  const warmFixture = createFixture(t, {
    fork: { ...BASE_FILES, 'scripts/typecheck.mjs': checkSeedScript },
    main: { 'src/other.ts': 'export const other = 3\n' },
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('warm2')\n" },
  })
  const warmRootCache = path.join(warmFixture.dir, 'node_modules', '.cache', 'nomi-typecheck')
  fs.mkdirSync(warmRootCache, { recursive: true })
  fs.writeFileSync(path.join(warmRootCache, 'tsc-app.tsbuildinfo'), '{"seed":true}\n')
  const warmVerdict = mergedTypecheckCheckVerdict({
    git: warmFixture.git,
    baseSha: warmFixture.baseSha,
    headSha: warmFixture.headSha,
    root: warmFixture.dir,
  })
  assert.equal(warmVerdict.ok, true, warmVerdict.line ?? '')
  assert.equal(fs.readFileSync(path.join(warmRootCache, 'tsc-app.tsbuildinfo'), 'utf8'), '{"seed":true}\n', '绝不能改坏 root 的源缓存')
})

test('快路径 1：PR 已基于最新 base（treeOid === headTreeOid）→ 不执行 typecheck', (t) => {
  const { dir, git, baseSha, headSha } = createFixture(t, {
    fork: BASE_FILES,
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('tip')\n" },
    withNodeModules: false,
  })
  let calls = 0
  const verdict = mergedTypecheckCheckVerdict({
    git,
    baseSha,
    headSha,
    root: dir,
    runTypecheck: () => {
      calls += 1
      throw new Error('must not run on tip')
    },
  })
  assert.equal(calls, 0)
  assert.deepEqual(verdict, { ok: true, state: 'unchanged', reason: 'head already on base', line: null })
})

test('快路径 2：main 只改文档或未被引用的治理 JSON → 不执行 typecheck', (t) => {
  const { dir, git, baseSha, headSha } = createFixture(t, {
    fork: { ...BASE_FILES, 'docs/a.md': 'v1\n' },
    main: { 'docs/a.md': 'v2\n', 'scripts/self-written-loc-baseline.json': { maxLoc: 100 } },
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('docs')\n" },
    withNodeModules: false,
  })
  let calls = 0
  const verdict = mergedTypecheckCheckVerdict({
    git,
    baseSha,
    headSha,
    root: dir,
    runTypecheck: () => {
      calls += 1
      throw new Error('must not run for docs/unrelated json')
    },
  })
  assert.equal(calls, 0)
  assert.deepEqual(verdict, { ok: true, state: 'unchanged', reason: 'base touched no typecheck inputs', line: null })
})

test('触发面：main 改 tsconfig.json / test-types-baseline.json / src JSON → 必触发核验', (t) => {
  for (const [label, mainPatch] of [
    ['tsconfig.json', { 'tsconfig.json': { compilerOptions: { strict: true } } }],
    ['scripts/test-types-baseline.json', { 'scripts/test-types-baseline.json': { count: 0 } }],
    ['src/data.json', { 'src/data.json': { v: 2 } }],
  ]) {
    const { dir, git, baseSha, headSha } = createFixture(t, {
      fork: BASE_FILES,
      main: mainPatch,
      pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('ok')\n" },
    })
    let calls = 0
    const verdict = mergedTypecheckCheckVerdict({
      git,
      baseSha,
      headSha,
      root: dir,
      runTypecheck: () => {
        calls += 1
        return { status: 0, stdout: '', stderr: '' }
      },
    })
    assert.equal(calls, 1, label)
    assert.equal(verdict.ok, true, label)
    assert.equal(verdict.state, 'ok', label)
  }
})

test('合并冲突：merge-tree 失败 → conflict', (t) => {
  const { dir, git, baseSha, headSha } = createFixture(t, {
    fork: BASE_FILES,
    main: { 'src/lib.ts': 'export function greet(a: string) { return a }\n' },
    pr: { 'src/lib.ts': 'export function greet(b: number) { return String(b) }\n' },
  })
  const verdict = mergedTypecheckCheckVerdict({ git, baseSha, headSha, root: dir })
  assert.equal(verdict.ok, false)
  assert.equal(verdict.state, 'conflict')
  assert.match(verdict.line ?? '', /合并冲突/)
})

test('未核成：缺 node_modules / 依赖文件与本机检出漂移 / 缺 typecheck.mjs / spawn 错误 / 超时 / 非 TS 异常退出 → fail-closed unverified', (t) => {
  // 1. 缺 node_modules
  const noNm = createFixture(t, {
    fork: BASE_FILES,
    main: { 'src/other.ts': 'export const x = 1\n' },
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('a')\n" },
    withNodeModules: false,
  })
  const nmVerdict = mergedTypecheckCheckVerdict({ git: noNm.git, baseSha: noNm.baseSha, headSha: noNm.headSha, root: noNm.dir })
  assert.equal(nmVerdict.ok, false)
  assert.equal(nmVerdict.state, 'unverified')
  assert.match(nmVerdict.line ?? '', /缺少 node_modules/)

  // 2. 合并树 package.json 与 root 检出不同（symlinked node_modules 可能过期）
  const pkgSkew = createFixture(t, {
    fork: BASE_FILES,
    main: { 'src/other.ts': 'export const x = 1\n' },
    pr: { 'package.json': { name: 'mini', version: '2.0.0' } },
  })
  const pkgVerdict = mergedTypecheckCheckVerdict({ git: pkgSkew.git, baseSha: pkgSkew.baseSha, headSha: pkgSkew.headSha, root: pkgSkew.dir })
  assert.equal(pkgVerdict.ok, false)
  assert.equal(pkgVerdict.state, 'unverified')
  assert.match(pkgVerdict.line ?? '', /package\.json 与本机检出不一致/)

  // 3. 合并树 pnpm-lock.yaml 与 root 检出不同
  const lockSkew = createFixture(t, {
    fork: BASE_FILES,
    main: { 'src/other.ts': 'export const x = 1\n' },
    pr: { 'pnpm-lock.yaml': "lockfileVersion: '9.1'\n" },
  })
  const lockVerdict = mergedTypecheckCheckVerdict({ git: lockSkew.git, baseSha: lockSkew.baseSha, headSha: lockSkew.headSha, root: lockSkew.dir })
  assert.equal(lockVerdict.ok, false)
  assert.equal(lockVerdict.state, 'unverified')
  assert.match(lockVerdict.line ?? '', /pnpm-lock\.yaml 与本机检出不一致/)

  // 4. 合并树缺 scripts/typecheck.mjs
  const noScript = createFixture(t, {
    fork: Object.fromEntries(Object.entries(BASE_FILES).filter(([key]) => key !== 'scripts/typecheck.mjs')),
    main: { 'src/other.ts': 'export const x = 1\n' },
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('a')\n" },
  })
  const noScriptVerdict = mergedTypecheckCheckVerdict({ git: noScript.git, baseSha: noScript.baseSha, headSha: noScript.headSha, root: noScript.dir })
  assert.equal(noScriptVerdict.ok, false)
  assert.equal(noScriptVerdict.state, 'unverified')
  assert.match(noScriptVerdict.line ?? '', /缺少 scripts\/typecheck\.mjs/)

  // 5. spawn error / signal / non-TS crash
  const base = createFixture(t, {
    fork: BASE_FILES,
    main: { 'src/other.ts': 'export const x = 1\n' },
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('a')\n" },
  })
  for (const [label, runner] of [
    ['throw', () => { throw new Error('spawn ENOENT') }],
    ['error field', () => ({ status: null, error: new Error('ETIMEDOUT'), stdout: '', stderr: '' })],
    ['signal', () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '' })],
    ['non-TS exit', () => ({ status: 1, stdout: '', stderr: 'ERR_MODULE_NOT_FOUND: typescript' })],
  ]) {
    const verdict = mergedTypecheckCheckVerdict({ git: base.git, baseSha: base.baseSha, headSha: base.headSha, root: base.dir, runTypecheck: runner })
    assert.equal(verdict.ok, false, label)
    assert.equal(verdict.state, 'unverified', label)
    assert.match(verdict.line ?? '', /没核成/, label)
  }
})

test('P1 回归：跨目录 JSON 改动遇 PR 新增 JSON import → 必触发；junction 摘除失败 → 跳过递归删除并报 unverified', (t) => {
  // 1. main 改 scripts/mcp-payload-baseline.json，PR 在测试里新增 import 该 JSON → 不能走快路径
  const crossDir = createFixture(t, {
    fork: { ...BASE_FILES, 'scripts/mcp-payload-baseline.json': { maxResultBytes: 100 } },
    main: { 'scripts/mcp-payload-baseline.json': { maxResultBytes: 50 } },
    pr: { 'electron/foo.test.ts': "import { maxResultBytes } from '../scripts/mcp-payload-baseline.json'\nexport const n = maxResultBytes\n" },
  })
  let calls = 0
  const crossVerdict = mergedTypecheckCheckVerdict({
    git: crossDir.git,
    baseSha: crossDir.baseSha,
    headSha: crossDir.headSha,
    root: crossDir.dir,
    runTypecheck: () => {
      calls += 1
      return { status: 1, stdout: 'electron/foo.test.ts:1  TS2305: Module has no exported member maxResultBytes.\n', stderr: '' }
    },
  })
  assert.equal(calls, 1)
  assert.equal(crossVerdict.ok, false)
  assert.equal(crossVerdict.state, 'failed')
  assert.match(crossVerdict.line ?? '', /electron\/foo\.test\.ts:1\s+TS2305:/)

  // 1b. 无任何 tsconfig 时，非已知治理 JSON 改动仍 fail-closed 触发（即使 PR 没新增 JSON import）
  const noCfg = createFixture(t, {
    fork: { ...BASE_FILES, 'scripts/mcp-payload-baseline.json': { maxResultBytes: 100 }, 'docs/n.md': 'a\n' },
    main: { 'scripts/mcp-payload-baseline.json': { maxResultBytes: 50 } },
    pr: { 'docs/n.md': 'b\n' },
  })
  let noCfgCalls = 0
  const noCfgVerdict = mergedTypecheckCheckVerdict({
    git: noCfg.git,
    baseSha: noCfg.baseSha,
    headSha: noCfg.headSha,
    root: noCfg.dir,
    runTypecheck: () => {
      noCfgCalls += 1
      return { status: 0, stdout: '', stderr: '' }
    },
  })
  assert.equal(noCfgCalls, 1)
  assert.equal(noCfgVerdict.ok, true)
  assert.equal(noCfgVerdict.state, 'ok')

  // 2. node_modules 链接无法摘除 → 拒绝递归清理临时目录，返回明确 unverified，且本地 node_modules 完好
  let seenDir = null
  const unlinkFail = mergedTypecheckCheckVerdict({
    git: crossDir.git,
    baseSha: crossDir.baseSha,
    headSha: crossDir.headSha,
    root: crossDir.dir,
    runTypecheck: (dir) => {
      seenDir = dir
      return { status: 0, stdout: '', stderr: '' }
    },
    removeLink: () => false,
  })
  t.after(() => {
    if (seenDir) {
      const linkPath = path.join(seenDir, 'node_modules')
      try { fs.unlinkSync(linkPath) } catch { /* ignore */ }
      cleanupTestTemp(seenDir)
    }
  })
  assert.equal(unlinkFail.ok, false)
  assert.equal(unlinkFail.state, 'unverified')
  assert.match(unlinkFail.line ?? '', /无法安全摘除临时 node_modules 链接/)
  assert.ok(seenDir && fs.existsSync(seenDir), '摘除失败时必须保留临时目录，不得递归删除')
  assert.equal(fs.readFileSync(path.join(crossDir.dir, 'node_modules', '.keep'), 'utf8'), 'sentinel\n')
})

test('P2 回归：rev-parse / merge-base / diff-tree 抛错或 merge-base 返回空 → fail-closed unverified', (t) => {
  const base = createFixture(t, {
    fork: BASE_FILES,
    main: { 'src/other.ts': 'export const x = 1\n' },
    pr: { 'src/caller.ts': "import { greet } from './lib'\nexport const msg = greet('a')\n" },
  })
  for (const [label, override] of [
    ['rev-parse 失败', (args) => { if (args[0] === 'rev-parse' && String(args.at(-1)).endsWith('^{tree}')) throw new Error('bad rev'); return base.git(args) }],
    ['merge-base 失败', (args) => { if (args[0] === 'merge-base') throw new Error('no common ancestor'); return base.git(args) }],
    ['merge-base 返回空', (args) => { if (args[0] === 'merge-base') return '\n'; return base.git(args) }],
    ['diff-tree 失败', (args) => { if (args[0] === 'diff-tree') throw new Error('diff-tree failed'); return base.git(args) }],
  ]) {
    const verdict = mergedTypecheckCheckVerdict({ git: override, baseSha: base.baseSha, headSha: base.headSha, root: base.dir })
    assert.equal(verdict.ok, false, label)
    assert.equal(verdict.state, 'unverified', label)
    assert.match(verdict.line ?? '', /读取基线与 PR 提交关系失败/, label)
  }
})
