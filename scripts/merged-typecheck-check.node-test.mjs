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
  const prevEnv = process.env.NOMI_TYPECHECK_PATHS
  t.after(() => {
    if (prevEnv === undefined) delete process.env.NOMI_TYPECHECK_PATHS
    else process.env.NOMI_TYPECHECK_PATHS = prevEnv
  })
  process.env.NOMI_TYPECHECK_PATHS = '["src/only-one.ts"]'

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
