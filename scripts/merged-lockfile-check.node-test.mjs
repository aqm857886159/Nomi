// scripts/lib/mergedLockfileCheck.mjs 的行为与反例测试：
//   反例 1a：真实历史提交 52e2157452 + 4ae71d0622a50b75119af7d2ebbbaab0985b81d1（若本机存在）→ ok: false, state: 'mismatch'
//   反例 1b：自包含临时仓库双分支把同一包分别加进 devDependencies 与 dependencies（真实 pnpm）→ ok: false, state: 'mismatch'
//   正例 1：依赖文件未变动 / 合并树与 PR 头一致 → runPnpm 调用 0 次，ok: true, state: 'unchanged'
//   正例 2：双分支各自新增不同依赖且锁文件匹配（真实 pnpm）→ ok: true, state: 'ok'
//   未核成：runPnpm 抛 ENOENT 或返回网络 / 版本错误 → ok: false, state: 'unverified'，文案明写「没核成」
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { mergedLockfileCheckVerdict } from './lib/mergedLockfileCheck.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const realRepoRoot = path.resolve(here, '..')
const repoPackageManager = JSON.parse(fs.readFileSync(path.join(realRepoRoot, 'package.json'), 'utf8')).packageManager

const REAL_BASE_SHA = '52e2157452'
const REAL_HEAD_SHA = '4ae71d0622a50b75119af7d2ebbbaab0985b81d1'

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

function hasCommit(git, sha) {
  try {
    git(['cat-file', '-e', `${sha}^{commit}`])
    return true
  } catch {
    return false
  }
}

function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`)
  }
}

function makePkg({ deps = {}, devDeps = {} } = {}) {
  return {
    name: 'merged-lockfile-fixture',
    version: '1.0.0',
    packageManager: repoPackageManager,
    dependencies: deps,
    devDependencies: devDeps,
  }
}

function makeLock({ deps = [], devDeps = [], packages = [], snapshots = [] } = {}) {
  const lines = [
    "lockfileVersion: '9.0'",
    'settings:',
    '  autoInstallPeers: true',
    '  excludeLinksFromLockfile: false',
    'importers:',
    '  .:',
  ]
  if (deps.length > 0) {
    lines.push('    dependencies:')
    for (const [name, spec, ver] of deps) {
      lines.push(`      ${name}:`, `        specifier: ${spec}`, `        version: ${ver}`)
    }
  }
  if (devDeps.length > 0) {
    lines.push('    devDependencies:')
    for (const [name, spec, ver] of devDeps) {
      lines.push(`      ${name}:`, `        specifier: ${spec}`, `        version: ${ver}`)
    }
  }
  if (packages.length > 0) {
    lines.push('packages:', ...packages)
    lines.push('snapshots:', ...snapshots)
  }
  return `${lines.join('\n')}\n`
}

const CLSX_PKG = [
  '  clsx@2.1.1:',
  '    resolution: {integrity: sha512-eYm0QWBtUrBWZWG0d386OGAw16Z995PiOVo2B7bjWSbHedGl5e0ZWaq65kOGgUSNesEIDkB9ISbTg/JK9dhCZA==}',
]
const FFLATE_PKG = [
  '  fflate@0.8.4:',
  '    resolution: {integrity: sha512-31zLjOeUJqsPvFbeH42HtJbWsD1yuoqmx8qkBr34rC7FbWbN8R8wdFydoXLcT2zM+LjOdXZxUQ6e7lcub5vuo==}',
]
const LRU_PKG = [
  '  lru-cache@11.6.0:',
  '    resolution: {integrity: sha512-YkzBl7mf6lJnQyG73hQg/cP4ScPVne3glI5MWlBRdHawpugolNHSQE6hQQ98JhSLldiMpC0JC38DUgZsKqXrDQ==}',
]
const BASE_DEPS = { 'a-anchor': '0.0.0', 'lru-cache': '11.6.0', 'z-anchor': '0.0.0' }
const BASE_DEV_DEPS = { 'm-anchor': '0.0.0', 'n-anchor': '0.0.0', 'w-anchor': '0.0.0' }
const BASE_LOCK_DEPS = [['a-anchor', '0.0.0', '0.0.0'], ['lru-cache', '11.6.0', '11.6.0'], ['z-anchor', '0.0.0', '0.0.0']]
const BASE_LOCK_DEV_DEPS = [['m-anchor', '0.0.0', '0.0.0'], ['n-anchor', '0.0.0', '0.0.0'], ['w-anchor', '0.0.0', '0.0.0']]
const ANCHOR_PKGS = [
  '  a-anchor@0.0.0:',
  '    resolution: {integrity: sha512-00000000000000000000000000000000000000000000000000000000000000000000000000000000000000==}',
  ...LRU_PKG,
  '  m-anchor@0.0.0:',
  '    resolution: {integrity: sha512-00000000000000000000000000000000000000000000000000000000000000000000000000000000000000==}',
  '  n-anchor@0.0.0:',
  '    resolution: {integrity: sha512-00000000000000000000000000000000000000000000000000000000000000000000000000000000000000==}',
  '  w-anchor@0.0.0:',
  '    resolution: {integrity: sha512-00000000000000000000000000000000000000000000000000000000000000000000000000000000000000==}',
  '  z-anchor@0.0.0:',
  '    resolution: {integrity: sha512-00000000000000000000000000000000000000000000000000000000000000000000000000000000000000==}',
]
const ANCHOR_SNAPS = [
  '  a-anchor@0.0.0: {}',
  '  lru-cache@11.6.0: {}',
  '  m-anchor@0.0.0: {}',
  '  n-anchor@0.0.0: {}',
  '  w-anchor@0.0.0: {}',
  '  z-anchor@0.0.0: {}',
]

function makeSharedBase() {
  return {
    'package.json': makePkg({ deps: BASE_DEPS, devDeps: BASE_DEV_DEPS }),
    'pnpm-lock.yaml': makeLock({ deps: BASE_LOCK_DEPS, devDeps: BASE_LOCK_DEV_DEPS, packages: ANCHOR_PKGS, snapshots: ANCHOR_SNAPS }),
  }
}

function createTwoBranchRepo(t, { fork, main, pr }) {
  const dir = makeTempDir('merged-lockfile-test-')
  t.after(() => cleanupTestTemp(dir))
  const git = makeGit(dir)
  git(['init', '-q', '-b', 'main'])
  writeFiles(dir, fork)
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'fork'])
  git(['checkout', '-q', '-b', 'pr'])
  writeFiles(dir, pr)
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'pr'])
  const headSha = git(['rev-parse', 'HEAD']).trim()
  git(['checkout', '-q', 'main'])
  writeFiles(dir, main)
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'main'])
  const baseSha = git(['rev-parse', 'HEAD']).trim()
  return { dir, git, baseSha, headSha }
}

test('反例 1a：真实历史提交 52e2157452 + 4ae71d0622a50b75119af7d2ebbbaab0985b81d1 必须报 mismatch', (t) => {
  const git = makeGit(realRepoRoot)
  if (!hasCommit(git, REAL_BASE_SHA) || !hasCommit(git, REAL_HEAD_SHA)) {
    t.skip('local repo does not contain historical commits 52e2157452 / 4ae71d0622a50b75119af7d2ebbbaab0985b81d1')
    return
  }
  const verdict = mergedLockfileCheckVerdict({ git, baseSha: REAL_BASE_SHA, headSha: REAL_HEAD_SHA })
  assert.equal(verdict.ok, false, verdict.line ?? '')
  assert.equal(verdict.state, 'mismatch', verdict.line ?? '')
  assert.match(verdict.line ?? '', /冻结核对未通过/)
})

test('反例 1b：双分支把同一包分别加进 devDependencies 与 dependencies（真实 pnpm）→ mismatch', (t) => {
  const { git, baseSha, headSha } = createTwoBranchRepo(t, {
    fork: makeSharedBase(),
    main: {
      'package.json': makePkg({ deps: BASE_DEPS, devDeps: { ...BASE_DEV_DEPS, clsx: '^2.1.1' } }),
      'pnpm-lock.yaml': makeLock({
        deps: BASE_LOCK_DEPS,
        devDeps: [['clsx', '^2.1.1', '2.1.1'], ...BASE_LOCK_DEV_DEPS],
        packages: [...ANCHOR_PKGS.slice(0, 2), ...CLSX_PKG, ...ANCHOR_PKGS.slice(2)],
        snapshots: [ANCHOR_SNAPS[0], '  clsx@2.1.1: {}', ...ANCHOR_SNAPS.slice(1)],
      }),
    },
    pr: {
      'package.json': makePkg({ deps: { ...BASE_DEPS, clsx: '^2.1.1' }, devDeps: BASE_DEV_DEPS }),
      'pnpm-lock.yaml': makeLock({
        deps: [...BASE_LOCK_DEPS.slice(0, 1), ['clsx', '^2.1.1', '2.1.1'], ...BASE_LOCK_DEPS.slice(1)],
        devDeps: BASE_LOCK_DEV_DEPS,
        packages: [...ANCHOR_PKGS.slice(0, 2), ...CLSX_PKG, ...ANCHOR_PKGS.slice(2)],
        snapshots: [ANCHOR_SNAPS[0], '  clsx@2.1.1: {}', ...ANCHOR_SNAPS.slice(1)],
      }),
    },
  })
  const verdict = mergedLockfileCheckVerdict({ git, baseSha, headSha })
  assert.equal(verdict.ok, false, verdict.line ?? '')
  assert.equal(verdict.state, 'mismatch', verdict.line ?? '')
  assert.match(verdict.line ?? '', /ERR_PNPM_OUTDATED_LOCKFILE/)
})

test('正例 1：依赖文件未变动（合并树与 PR 头一致）→ 不启动 pnpm，直接返回 unchanged', (t) => {
  const { git, baseSha, headSha } = createTwoBranchRepo(t, {
    fork: {
      ...makeSharedBase(),
      'README.md': 'base\n',
    },
    main: { 'README.md': 'base\nmain\n' },
    pr: { 'src/a.txt': 'pr\n' },
  })
  let calls = 0
  const verdict = mergedLockfileCheckVerdict({
    git,
    baseSha,
    headSha,
    runPnpm: () => {
      calls += 1
      throw new Error('must not run pnpm when deps are unchanged')
    },
  })
  assert.equal(calls, 0)
  assert.deepEqual(verdict, { ok: true, state: 'unchanged', line: null })
})

const TWO_DIFF_DEPS = {
  fork: makeSharedBase(),
  main: {
    'package.json': makePkg({ deps: BASE_DEPS, devDeps: { clsx: '^2.1.1', ...BASE_DEV_DEPS } }),
    'pnpm-lock.yaml': makeLock({
      deps: BASE_LOCK_DEPS,
      devDeps: [['clsx', '^2.1.1', '2.1.1'], ...BASE_LOCK_DEV_DEPS],
      packages: [...ANCHOR_PKGS.slice(0, 2), ...CLSX_PKG, ...ANCHOR_PKGS.slice(2)],
      snapshots: [ANCHOR_SNAPS[0], '  clsx@2.1.1: {}', ...ANCHOR_SNAPS.slice(1)],
    }),
  },
  pr: {
    'package.json': makePkg({ deps: { 'a-anchor': '0.0.0', fflate: '0.8.4', 'lru-cache': '11.6.0', 'z-anchor': '0.0.0' }, devDeps: BASE_DEV_DEPS }),
    'pnpm-lock.yaml': makeLock({
      deps: [BASE_LOCK_DEPS[0], ['fflate', '0.8.4', '0.8.4'], ...BASE_LOCK_DEPS.slice(1)],
      devDeps: BASE_LOCK_DEV_DEPS,
      packages: [...ANCHOR_PKGS.slice(0, 4), ...FFLATE_PKG, ...ANCHOR_PKGS.slice(4)],
      snapshots: [...ANCHOR_SNAPS.slice(0, 2), '  fflate@0.8.4: {}', ...ANCHOR_SNAPS.slice(2)],
    }),
  },
}

test('正例 2：双分支各自新增不同依赖且锁文件匹配（真实 pnpm）→ ok', (t) => {
  const { git, baseSha, headSha } = createTwoBranchRepo(t, TWO_DIFF_DEPS)
  const verdict = mergedLockfileCheckVerdict({ git, baseSha, headSha })
  assert.equal(verdict.ok, true, verdict.line ?? '')
  assert.equal(verdict.state, 'ok')
  assert.match(verdict.line ?? '', /冻结核对通过/)
})

test('未核成：runPnpm 抛 ENOENT 或返回网络/版本错误 → fail-closed unverified，文案明确「没核成」', (t) => {
  const { git, baseSha, headSha } = createTwoBranchRepo(t, TWO_DIFF_DEPS)

  const enoentVerdict = mergedLockfileCheckVerdict({
    git,
    baseSha,
    headSha,
    runPnpm: () => {
      const err = new Error('spawnSync pnpm ENOENT')
      err.code = 'ENOENT'
      throw err
    },
  })
  assert.equal(enoentVerdict.ok, false)
  assert.equal(enoentVerdict.state, 'unverified')
  assert.match(enoentVerdict.line ?? '', /没核成/)

  const networkVerdict = mergedLockfileCheckVerdict({
    git,
    baseSha,
    headSha,
    runPnpm: () => ({ status: 1, stdout: '', stderr: 'ERR_PNPM_FETCH_502 Bad Gateway' }),
  })
  assert.equal(networkVerdict.ok, false)
  assert.equal(networkVerdict.state, 'unverified')
  assert.match(networkVerdict.line ?? '', /没核成/)

  const spawnErrVerdict = mergedLockfileCheckVerdict({
    git,
    baseSha,
    headSha,
    runPnpm: () => ({ status: null, error: new Error('ETIMEDOUT'), stdout: '', stderr: '' }),
  })
  assert.equal(spawnErrVerdict.ok, false)
  assert.equal(spawnErrVerdict.state, 'unverified')
  assert.match(spawnErrVerdict.line ?? '', /没核成/)
})

test('合并冲突：merge-tree 失败时返回 conflict 且 fail-closed', (t) => {
  const { git, baseSha, headSha } = createTwoBranchRepo(t, {
    fork: { 'package.json': makePkg(), 'pnpm-lock.yaml': makeLock() },
    main: { 'package.json': makePkg({ deps: { clsx: '^2.1.0' } }) },
    pr: { 'package.json': makePkg({ deps: { clsx: '^2.1.1' } }) },
  })
  const verdict = mergedLockfileCheckVerdict({ git, baseSha, headSha })
  assert.equal(verdict.ok, false)
  assert.equal(verdict.state, 'conflict')
  assert.match(verdict.line ?? '', /合并冲突/)
})
