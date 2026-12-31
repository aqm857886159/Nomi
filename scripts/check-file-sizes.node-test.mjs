import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { makeTempDir } from './_test-temp.mjs'
import { analyzeSource, MAX_LINES, SCAN_DIRS, WARNING_LINES } from './check-file-sizes.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 生成恰好 `lines + 2` 行格式化代码（`export function name() {` + `lines` 条 const + `}`）。 */
function fixtureContent(lines, { name = 'fixture', comments = false } = {}) {
  const body = Array.from({ length: lines }, (_, index) => `  const ${name}_${index} = ${index}`)
  if (!comments) return `export function ${name}() {\n${body.join('\n')}\n}\n`
  return `export function ${name}() {\n${body.map((line) => `${line} // comment ${line}`).join('\n')}\n}\n`
}

function writeFiles(root, files) {
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, relative)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }
}

function createRepo(t, { baseFiles = {}, originRef = true } = {}) {
  const root = makeTempDir('nomi-file-sizes-')
  const links = ['node_modules', 'scripts/lib']
  t.after(() => {
    for (const name of links) {
      const link = path.join(root, name)
      try { fs.unlinkSync(link) } catch { try { fs.rmdirSync(link) } catch { /* already removed */ } }
    }
    fs.rmSync(root, { recursive: true, force: true })
  })
  // 入口从自身路径定位临时仓库。与 lint-changed 的夹具一致，让 Node 从真库加载所有传递依赖。
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true })
  fs.copyFileSync(path.join(repoRoot, 'scripts/check-file-sizes.mjs'), path.join(root, 'scripts/check-file-sizes.mjs'))
  for (const name of links) fs.symlinkSync(path.join(repoRoot, name), path.join(root, name), 'junction')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.mkdirSync(path.join(root, 'electron'), { recursive: true })
  // Windows 的联接是目录，Unix 的链接不是目录，忽略项末尾不能加斜杠。
  fs.writeFileSync(path.join(root, '.gitignore'), links.map(name => '/' + name + '\n').join(''))
  writeFiles(root, baseFiles)

  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  git('init', '--quiet', '-b', 'main')
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'Test')
  // 暂存前先验，规则漏掉时不用等 Git 走完真实依赖目录才能报错。
  for (const name of links) assert.equal(git('check-ignore', '--', name).trim(), name)
  git('add', '-A')
  assert.deepEqual(git('ls-files', '-z').split('\0').filter(Boolean).sort(), [
    '.gitignore', 'scripts/check-file-sizes.mjs', ...Object.keys(baseFiles),
  ].sort(), '临时仓库只收当前案例的材料')
  git('commit', '--quiet', '--no-verify', '-m', 'base')
  if (originRef) {
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  }
  return { root, git }
}

function runGate(root, extraEnv = {}, args = []) {
  const env = { ...process.env, ...extraEnv }
  delete env.NOMI_FILESIZE_PATHS
  delete env.NOMI_FILESIZE_BASE_REF
  delete env.NOMI_FILESIZE_ORIGIN_REF
  Object.assign(env, extraEnv)
  return spawnSync(process.execPath, [path.join(root, 'scripts/check-file-sizes.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env,
  })
}

test('SCAN_DIRS 保留 src / electron / scripts 且线控常量不变', () => {
  assert.deepEqual([...SCAN_DIRS], ['src', 'electron', 'scripts'])
  assert.equal(WARNING_LINES, 650)
  assert.equal(MAX_LINES, 800)
})

test('阳性回放（#1715）：新增 +1002 行巨壳文件必红，并点名最大顶层声明', (t) => {
  const { root, git } = createRepo(t, { baseFiles: { 'src/seed.ts': 'export const seed = 1\n' } })
  git('checkout', '--quiet', '-b', 'feat/bloated')
  writeFiles(root, { 'electron/harness/bloatedGenerated.ts': fixtureContent(1000, { name: 'bloatedBlob' }) })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'add +1002 line file')

  const result = runGate(root)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /electron\/harness\/bloatedGenerated\.ts: 1002 行 > 上限 800/)
  assert.match(result.stderr, /bloatedBlob/)
})

test('阳性回放（#1740）：基线已超 800 行的存量文件增长 1 行必红', (t) => {
  const { root, git } = createRepo(t, {
    baseFiles: { 'electron/catalog/seedBuiltins.ts': fixtureContent(898, { name: 'KIE_CURATED_MAPPINGS' }) },
  })
  git('checkout', '--quiet', '-b', 'fix/grow-oversized')
  writeFiles(root, { 'electron/catalog/seedBuiltins.ts': fixtureContent(899, { name: 'KIE_CURATED_MAPPINGS' }) })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'grow oversized by 1 line')

  const result = runGate(root)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /seedBuiltins\.ts: 901 行 > 基准上限 900 行（\+1 行/)
  assert.match(result.stderr, /KIE_CURATED_MAPPINGS/)
})

test('阳性对照：原本 <=800 行的文件涨过 800 必红；压行代码经 Prettier 展开超 800 必红；scripts/ 新增超限 .mjs 必红', (t) => {
  const { root, git } = createRepo(t, {
    baseFiles: { 'src/harness/nearLimit.ts': fixtureContent(798, { name: 'nearLimit' }) },
  })
  git('checkout', '--quiet', '-b', 'feat/cross-and-compress')
  const compressed = Array.from({ length: 850 }, (_, i) => `const c${i}=${i};`).join('')
  writeFiles(root, {
    'src/harness/nearLimit.ts': fixtureContent(799, { name: 'nearLimit' }),
    'src/harness/compressed.ts': compressed,
    'scripts/new-giant-gate.mjs': fixtureContent(799, { name: 'giantGate' }),
  })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'cross limits')

  const result = runGate(root)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /nearLimit\.ts: 801 行 > 上限 800/)
  assert.match(result.stderr, /compressed\.ts: 850 行 > 上限 800/)
  assert.match(result.stderr, /scripts\/new-giant-gate\.mjs: 801 行 > 上限 800/)
})

test('阳性对照：复制（cp）存量超线文件到新路径必红（不能伪装成重命名逃逸）', (t) => {
  const big = fixtureContent(850, { name: 'legacyShell' })
  const { root, git } = createRepo(t, { baseFiles: { 'src/legacyShell.ts': big } })
  git('checkout', '--quiet', '-b', 'feat/copy-giant')
  writeFiles(root, { 'src/legacyShellCopy.ts': big })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'copy oversized file')

  const result = runGate(root)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /src\/legacyShellCopy\.ts: 852 行 > 上限 800（新文件巨壳/)
})

test('阳性对照：在 main 上直接提交（merge-base === HEAD）回退 HEAD~1，增长超线文件必红', (t) => {
  const { root, git } = createRepo(t, {
    baseFiles: { 'electron/bigLegacy.ts': fixtureContent(850, { name: 'bigLegacy' }) },
  })
  writeFiles(root, { 'electron/bigLegacy.ts': fixtureContent(851, { name: 'bigLegacy' }) })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'main commit growing oversized file')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')

  const result = runGate(root)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /head-parent/)
  assert.match(result.stderr, /electron\/bigLegacy\.ts: 853 行 > 基准上限 852 行（\+1 行/)
})

test('阳性对照：git mv 重命名超线文件同时增行必红', (t) => {
  const { root, git } = createRepo(t, {
    baseFiles: { 'src/oldBig.ts': fixtureContent(850, { name: 'oldBig' }) },
  })
  git('checkout', '--quiet', '-b', 'refactor/rename-and-grow')
  git('mv', 'src/oldBig.ts', 'src/newBig.ts')
  writeFiles(root, { 'src/newBig.ts': fixtureContent(852, { name: 'oldBig' }) })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'rename and grow')

  const result = runGate(root)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /src\/newBig\.ts: 854 行 > 基准上限 852 行（\+2 行/)
})

test('阴性对照（0% 误伤）：无害重命名（含中文路径）、持平修改、瘦身与降回 <=800 全部通过且无需改任何 JSON', (t) => {
  const { root, git } = createRepo(t, {
    baseFiles: {
      'src/renameTarget.ts': fixtureContent(850, { name: 'renameTarget' }),
      'src/shrinkTarget.ts': fixtureContent(860, { name: 'shrinkTarget' }),
      'src/retireTarget.ts': fixtureContent(820, { name: 'retireTarget' }),
      'src/holdTarget.ts': fixtureContent(840, { name: 'holdTarget' }),
    },
  })
  git('checkout', '--quiet', '-b', 'refactor/harmless-changes')
  git('mv', 'src/renameTarget.ts', 'src/改名后的文件.ts')
  writeFiles(root, {
    'src/shrinkTarget.ts': fixtureContent(845, { name: 'shrinkTarget' }),
    'src/retireTarget.ts': fixtureContent(790, { name: 'retireTarget' }),
    'src/holdTarget.ts': fixtureContent(840, { name: 'holdTarget' }),
  })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'rename, shrink, retire, hold')

  const result = runGate(root)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /已瘦身 -15 行，合并后自动锁紧/)
  assert.match(result.stderr, /retireTarget\.ts: 792 行达到黄牌/)
  assert.equal(fs.existsSync(path.join(root, 'scripts/file-size-baseline.json')), false)

  // 合并到 main 后，下一次分支在瘦身后的 847 行基础上哪怕多加 1 行也会被自动锁紧拦住
  git('checkout', '--quiet', 'main')
  git('merge', '--quiet', '--ff-only', 'refactor/harmless-changes')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '--quiet', '-b', 'fix/regrow-after-shrink')
  writeFiles(root, { 'src/shrinkTarget.ts': fixtureContent(846, { name: 'shrinkTarget' }) })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'regrow after automatic tightening')

  const regrow = runGate(root)
  assert.equal(regrow.status, 1, regrow.stdout + regrow.stderr)
  assert.match(regrow.stderr, /shrinkTarget\.ts: 848 行 > 基准上限 847 行（\+1 行/)
})

test('阴性回放（#1745）：两条并行 PR 分别缩减不同超线文件，合并零冲突且全绿', (t) => {
  const { root, git } = createRepo(t, {
    baseFiles: {
      'src/oversizedA.ts': fixtureContent(860, { name: 'oversizedA' }),
      'electron/oversizedB.ts': fixtureContent(870, { name: 'oversizedB' }),
    },
  })
  git('checkout', '--quiet', '-b', 'pr-a')
  writeFiles(root, { 'src/oversizedA.ts': fixtureContent(840, { name: 'oversizedA' }) })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'pr-a shrink A')
  assert.equal(runGate(root).status, 0)

  git('checkout', '--quiet', 'main')
  git('checkout', '--quiet', '-b', 'pr-b')
  writeFiles(root, { 'electron/oversizedB.ts': fixtureContent(850, { name: 'oversizedB' }) })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'pr-b shrink B')
  assert.equal(runGate(root).status, 0)

  git('checkout', '--quiet', 'main')
  git('merge', '--quiet', '--no-ff', 'pr-a', '-m', 'merge pr-a')
  git('merge', '--quiet', '--no-ff', 'pr-b', '-m', 'merge pr-b')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  assert.equal(runGate(root).status, 0)
})

test('桌面双语词典只免静态文案，取词函数和计算值仍计入体积', async () => {
  const file = 'electron/desktopStrings.ts'
  const entries = Array.from({ length: MAX_LINES }, (_, i) => `"copy.${i}": "text"`).join(',')
  const dict = `export const desktopTranslations = { "zh-CN": {${entries}}, en: {${entries}} } as const`
  assert.ok((await analyzeSource(file, dict)).formattedLines < WARNING_LINES)
  assert.ok((await analyzeSource(file, dict + '\n' + fixtureContent(MAX_LINES))).formattedLines > MAX_LINES)
  assert.ok((await analyzeSource(file, dict.replaceAll('"text"', 'translate()'))).formattedLines > MAX_LINES)
})

test('阴性对照：删注释不改变格式化代码行数；测试 / .d.ts / .generated / i18n 豁免；NOMI_FILESIZE_PATHS 保留重命名溯源', (t) => {
  const { root, git } = createRepo(t, {
    baseFiles: {
      'src/commented.ts': fixtureContent(651, { name: 'commented', comments: true }),
      'src/renameViaEnv.ts': fixtureContent(830, { name: 'renameViaEnv' }),
    },
  })
  git('checkout', '--quiet', '-b', 'feat/exclusions')
  git('mv', 'src/renameViaEnv.ts', 'src/renamedViaEnv.ts')
  writeFiles(root, {
    'src/commented.ts': fixtureContent(651, { name: 'commented', comments: false }),
    'scripts/ok-gate.mjs': fixtureContent(798, { name: 'okGate' }),
    'scripts/ok-gate.node-test.mjs': fixtureContent(950, { name: 'ignoredNodeTest' }),
    'electron/harness/session.test.mts': fixtureContent(950, { name: 'ignoredTest' }),
    'electron/harness/session.d.mts': 'declare const ignored: number\n'.repeat(900),
    'electron/schema/validator.generated.cjs': fixtureContent(1200, { name: 'generated' }),
    'src/i18n/locales/huge.ts': fixtureContent(1200, { name: 'localeDict' }),
  })
  git('add', '-A')
  git('commit', '--quiet', '--no-verify', '-m', 'exclusions and rename')

  const fullResult = runGate(root)
  assert.equal(fullResult.status, 0, fullResult.stdout + fullResult.stderr)
  assert.match(fullResult.stderr, /commented\.ts: 653 行达到黄牌/)

  const envFiltered = runGate(root, { NOMI_FILESIZE_PATHS: JSON.stringify(['src/renamedViaEnv.ts']) })
  assert.equal(envFiltered.status, 0, envFiltered.stdout + envFiltered.stderr)
})

test('无基准提交的单提交夹具（fail-closed）：超 800 仍红，<=800 绿', (t) => {
  const { root } = createRepo(t, {
    originRef: false,
    baseFiles: { 'electron/singleCommitOversized.ts': fixtureContent(799, { name: 'singleCommit' }) },
  })
  const bad = runGate(root)
  assert.equal(bad.status, 1, bad.stdout + bad.stderr)
  assert.match(bad.stderr, /singleCommitOversized\.ts: 801 行 > 上限 800/)
})
