import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { makeTempDir } from './_test-temp.mjs'
import {
  checkBaselineScanCoverage,
  checkFullScanCoverage,
  cleanGitEnv,
  filterScannableCodeFiles,
  handleMissingSemgrep,
  installHint,
  isCiEnv,
  LOCAL_MISSING_NOTICE,
  normalizeFindingPath,
  overlayWorkingTree,
  PINNED_SEMGREP_VERSION,
  resolveSemgrepBin,
  runBaselineGate,
  SCRUBBED_GIT_ENV_KEYS,
  semgrepEnv,
  summarizeFindings,
  withIsolatedWorktree,
} from './semgrep.mjs'

test('只认 NOMI_SEMGREP_BIN 和 PATH，不含任何本机写死路径；找不到返回 null', () => {
  assert.equal(
    resolveSemgrepBin({
      env: { NOMI_SEMGREP_BIN: '/custom/semgrep', PATH: '/usr/bin' },
      exists: (p) => p === '/custom/semgrep',
    }),
    '/custom/semgrep',
  )
  assert.equal(
    resolveSemgrepBin({
      env: { PATH: ['/opt/tools', '/usr/bin'].join(path.delimiter) },
      exists: (p) => p === path.join('/opt/tools', 'semgrep'),
      platform: 'linux',
    }),
    path.join('/opt/tools', 'semgrep'),
  )
  assert.equal(
    resolveSemgrepBin({
      env: { PATH: '/usr/bin' },
      exists: () => false,
    }),
    null,
  )
  assert.doesNotMatch(installHint(), /\/Users\//)
  assert.match(installHint(), new RegExp(`semgrep==${PINNED_SEMGREP_VERSION.replaceAll('.', '\\.')}`))
})

test('CI 环境下找不到 semgrep 必须红（退出 1）并提示锁定版本安装', () => {
  const logs = []
  const errors = []
  const code = handleMissingSemgrep({
    env: { CI: 'true' },
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  })
  assert.equal(code, 1)
  assert.equal(logs.length, 0)
  assert.match(errors.join('\n'), new RegExp(`semgrep==${PINNED_SEMGREP_VERSION.replaceAll('.', '\\.')}`))
})

test('本机未装 semgrep 时提示「这台没装，没查，云端会查」并退出 0，不卡住本机', () => {
  const logs = []
  const errors = []
  const code = handleMissingSemgrep({
    env: {},
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  })
  assert.equal(code, 0)
  assert.equal(errors.length, 0)
  assert.deepEqual(logs, [LOCAL_MISSING_NOTICE])
})

test('全仓扫描扫到 0 份文件必须红（拒绝假绿）', () => {
  const zero = checkFullScanCoverage(0)
  assert.equal(zero.ok, false)
  assert.match(zero.message, /0 份/)
  assert.equal(checkFullScanCoverage(12).ok, true)
})

test('基线门岗改了受检代码却扫到 0 份必须红；未改受检代码扫 0 份放行', () => {
  const bad = checkBaselineScanCoverage(0, ['src/a.ts'])
  assert.equal(bad.ok, false)
  assert.match(bad.message, /0 份/)
  assert.equal(checkBaselineScanCoverage(1, ['src/a.ts']).ok, true)
  assert.equal(checkBaselineScanCoverage(0, []).ok, true)
})

test('只把受检目录下的产品代码算进改动清单，测试与文档不算', () => {
  assert.deepEqual(
    filterScannableCodeFiles([
      'docs/engineering/commands.md',
      'src/workbench/a.ts',
      'src/workbench/a.test.ts',
      'electron/b.ts',
      'scripts/semgrep.mjs',
      'scripts/semgrep.node-test.mjs',
    ]),
    ['src/workbench/a.ts', 'electron/b.ts', 'scripts/semgrep.mjs'],
  )
})

test('运行环境始终关闭遥测与版本检查', () => {
  const env = semgrepEnv({ PATH: '/usr/bin', SEMGREP_SEND_METRICS: 'on' }, { platform: 'linux' })
  assert.equal(env.SEMGREP_SEND_METRICS, 'off')
  assert.equal(env.SEMGREP_ENABLE_VERSION_CHECK, '0')
})

test('按规则汇总命中数并去掉 semgrep 前缀，并把临时树绝对路径归一化回仓内相对路径', () => {
  const summary = summarizeFindings([
    { check_id: 'semgrep.auth-type-coerced-to-bearer', path: 'electron/a.ts', start: { line: 10 } },
    { check_id: 'semgrep.one-home.one-home-own-menu', path: 'src/b.tsx', start: { line: 20 } },
    { check_id: 'semgrep.auth-type-coerced-to-bearer', path: '/tmp/worktree/t/electron/c.ts', start: { line: 30 } },
  ], { worktreeDir: '/tmp/worktree/t' })
  assert.equal(summary.total, 3)
  assert.deepEqual(
    summary.rows.map((r) => [r.ruleId, r.count, r.locations]),
    [
      ['auth-type-coerced-to-bearer', 2, ['electron/a.ts:10', 'electron/c.ts:30']],
      ['one-home-own-menu', 1, ['src/b.tsx:20']],
    ],
  )
  assert.equal(normalizeFindingPath('/tmp/worktree/t/src/x.ts', '/tmp/worktree/t'), 'src/x.ts')
})

test('cleanGitEnv 与 semgrepEnv 清掉推送钩子带来的 GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE / GIT_PREFIX', () => {
  const dirty = {
    PATH: '/usr/bin',
    GIT_DIR: '/wrong/.git',
    GIT_WORK_TREE: '/wrong',
    GIT_INDEX_FILE: '/wrong/index',
    GIT_PREFIX: 'sub/',
    OTHER_VAR: 'keep',
  }
  for (const cleaned of [cleanGitEnv(dirty), semgrepEnv(dirty, { platform: 'linux' })]) {
    for (const key of SCRUBBED_GIT_ENV_KEYS) assert.equal(Object.hasOwn(cleaned, key), false, `${key} 必须被清掉`)
    assert.equal(cleaned.OTHER_VAR, 'keep')
  }
})

/** git 在 Windows 上也用正斜杠列工作树。 */
const worktreeListed = (git, dir) => git('worktree', 'list', '--porcelain').includes(dir.replaceAll('\\', '/'))

function initMiniRepo({ withRule = true } = {}) {
  const home = makeTempDir('nomi-semgrep-test-')
  const fakeHome = path.join(home, 'home')
  const repo = path.join(home, 'repo')
  fs.mkdirSync(fakeHome, { recursive: true })
  fs.mkdirSync(repo, { recursive: true })
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: cleanGitEnv(process.env) }).trim()
  const write = (rel, content) => {
    const file = path.join(repo, rel)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@example.com')
  // Windows 的 git 默认签出成 CRLF，固定住才能逐字比内容。
  git('config', 'core.autocrlf', 'false')
  if (withRule) {
    write('.semgrep/no-eval.yaml', [
      'rules:',
      '  - id: no-eval-probe',
      '    pattern: eval($X)',
      '    message: do not use eval',
      '    languages: [typescript]',
      '    severity: ERROR',
      '',
    ].join('\n'))
    write('.semgrep/no-eval.ts', '// ruleid: no-eval-probe\neval(x)\n// ok: no-eval-probe\nfoo(x)\n')
  }
  write('src/old.ts', 'export const oldVal = eval("1")\n')
  write('docs/readme.md', '# old\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'old commit')
  const oldSha = git('rev-parse', 'HEAD')

  write('src/old.ts', 'export const oldVal = eval("1")\nexport const extra = 2\n')
  write('src/added.ts', 'export const addedVal = 2\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'new commit')
  return { home, fakeHome, repo, oldSha, git, write }
}

test('withIsolatedWorktree：总是在独立临时树里跑、只覆盖受检目录和 .semgrep 的未提交改动、结束后彻底移除 worktree', async () => {
  const { repo, git, write } = initMiniRepo()
  // 未提交的三类改动：改过的、未跟踪的、删掉的，加上受检目录外的改动（不应被覆盖）
  write('src/old.ts', 'export const oldVal = "modified"\n')
  write('src/untracked.ts', 'export const u = 1\n')
  fs.rmSync(path.join(repo, 'src/added.ts'))
  write('.semgrep/extra.txt', 'rule-extra\n')
  write('docs/readme.md', '# outside-targets\n')

  let seenWorktree = ''
  await withIsolatedWorktree(
    repo,
    async (worktreeDir) => {
      seenWorktree = worktreeDir
      assert.notEqual(worktreeDir, repo)
      assert.equal(path.basename(worktreeDir), 't')
      assert.equal(fs.readFileSync(path.join(worktreeDir, 'src/old.ts'), 'utf8'), 'export const oldVal = "modified"\n')
      assert.equal(fs.readFileSync(path.join(worktreeDir, 'src/untracked.ts'), 'utf8'), 'export const u = 1\n')
      assert.equal(fs.existsSync(path.join(worktreeDir, 'src/added.ts')), false)
      assert.equal(fs.readFileSync(path.join(worktreeDir, '.semgrep/extra.txt'), 'utf8'), 'rule-extra\n')
      // docs 不在 SCAN_TARGETS + .semgrep 里，保持 HEAD 版本
      assert.equal(fs.readFileSync(path.join(worktreeDir, 'docs/readme.md'), 'utf8'), '# old\n')
    },
    { env: { ...process.env, GIT_DIR: '/bogus/.git', GIT_WORK_TREE: '/bogus' } },
  )

  assert.equal(fs.existsSync(seenWorktree), false, '临时 worktree 目录必须被移除')
  assert.equal(worktreeListed(git, seenWorktree), false, 'git worktree list 里不应残留临时树')
  // 还原源工作树只依赖测试结束自动清理，不影响断言
  assert.equal(typeof overlayWorkingTree, 'function')
})

test('开不出临时树时直接报错并原样打出 git 报错，绝不退回原地扫', async () => {
  const nonRepo = makeTempDir('nomi-semgrep-notgit-')
  let ranCallback = false
  await assert.rejects(
    () => withIsolatedWorktree(nonRepo, async () => { ranCallback = true }),
    (err) => {
      assert.match(err.message, /创建 semgrep 临时工作树失败/)
      assert.match(err.message, /not a git repository|fatal:/i)
      return true
    },
  )
  assert.equal(ranCallback, false)
})

test('进程中途收到 SIGTERM 被打断时，临时 worktree 也会被收掉', async () => {
  const { repo, git } = initMiniRepo()
  const marker = path.join(path.dirname(repo), 'wt-path.txt')
  const semgrepUrl = pathToFileURL(path.resolve(import.meta.dirname, 'semgrep.mjs')).href
  const script = [
    `import fs from 'node:fs'`,
    `import { withIsolatedWorktree } from ${JSON.stringify(semgrepUrl)}`,
    `process.on('message', () => process.emit('SIGTERM', 'SIGTERM'))`,
    `await withIsolatedWorktree(${JSON.stringify(repo)}, async (wt) => {`,
    `  fs.writeFileSync(${JSON.stringify(marker)}, wt)`,
    `  await new Promise((resolve) => { setInterval(() => {}, 1000); void resolve })`,
    `})`,
  ].join('\n')
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    cwd: repo,
    env: cleanGitEnv(process.env),
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const deadline = Date.now() + 10_000
  while (!fs.existsSync(marker) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 30))
  }
  assert.ok(fs.existsSync(marker), '子进程未进入 withIsolatedWorktree')
  const wtDir = fs.readFileSync(marker, 'utf8').trim()
  assert.ok(fs.existsSync(wtDir), '临时树应已建出')
  // Windows 没有 SIGTERM，process.kill 是强杀，收尾代码轮不到跑：那边让子进程自己触发同一个收尾。
  if (process.platform === 'win32') child.send('stop')
  else process.kill(child.pid, 'SIGTERM')
  const exitCode = await new Promise((resolve) => child.on('close', (code) => resolve(code)))
  assert.equal(exitCode, 143)
  assert.equal(fs.existsSync(wtDir), false, 'SIGTERM 后临时树目录必须已删除')
  assert.equal(worktreeListed(git, wtDir), false, 'SIGTERM 后 git worktree list 不应残留')
})

const realSemgrepBin = resolveSemgrepBin()
const skipWithoutRealSemgrep = !realSemgrepBin && !isCiEnv() ? LOCAL_MISSING_NOTICE : false

test('必红回归：干净小仓跑比对扫描，reflog 条数不变、旧文件与新文件的 inode 和 mtime 都纹丝不动', { skip: skipWithoutRealSemgrep }, async () => {
  assert.ok(realSemgrepBin, installHint())
  const { fakeHome, repo, oldSha, git } = initMiniRepo()
  const reflogBefore = git('reflog').split('\n').filter(Boolean)
  const oldStatBefore = fs.statSync(path.join(repo, 'src/old.ts'))
  const addedStatBefore = fs.statSync(path.join(repo, 'src/added.ts'))

  const logs = []
  const errors = []
  const code = await runBaselineGate(realSemgrepBin, oldSha, {
    root: repo,
    targets: ['src'],
    env: { ...process.env, HOME: fakeHome, GIT_DIR: '/wrong/.git', GIT_WORK_TREE: '/wrong' },
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
  })
  assert.equal(code, 0, errors.join('\n'))
  assert.match(logs.join('\n'), /check:semgrep 通过/)

  const reflogAfter = git('reflog').split('\n').filter(Boolean)
  const oldStatAfter = fs.statSync(path.join(repo, 'src/old.ts'))
  const addedStatAfter = fs.statSync(path.join(repo, 'src/added.ts'))
  assert.equal(reflogAfter.length, reflogBefore.length, `reflog 条数变了：\n${reflogAfter.join('\n')}`)
  assert.equal(oldStatAfter.ino, oldStatBefore.ino, 'src/old.ts inode 变了')
  assert.equal(oldStatAfter.mtimeMs, oldStatBefore.mtimeMs, 'src/old.ts mtime 变了')
  assert.equal(addedStatAfter.ino, addedStatBefore.ino, 'src/added.ts inode 变了')
  assert.equal(addedStatAfter.mtimeMs, addedStatBefore.mtimeMs, 'src/added.ts mtime 变了')
  assert.equal(git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length, 1)
})

test('树里有未提交的坏写法（已跟踪修改 + 未跟踪新文件）照样抓得到，且报的是仓内相对路径', { skip: skipWithoutRealSemgrep }, async () => {
  assert.ok(realSemgrepBin, installHint())
  const { fakeHome, repo, oldSha, git, write } = initMiniRepo()

  // 1) 已跟踪文件里的未提交坏写法
  write('src/added.ts', 'export const addedVal = eval("bad")\n')
  const errorsMod = []
  const codeMod = await runBaselineGate(realSemgrepBin, oldSha, {
    root: repo,
    targets: ['src'],
    env: { ...process.env, HOME: fakeHome },
    log: () => {},
    error: (m) => errorsMod.push(m),
  })
  assert.notEqual(codeMod, 0, '未提交的修改坏写法必须被拦下')
  assert.match(errorsMod.join('\n'), /no-eval-probe/)
  assert.match(errorsMod.join('\n'), /src\/added\.ts:1/)
  assert.doesNotMatch(errorsMod.join('\n'), /nomi-semgrep-/, '输出路径必须是仓内相对路径，不能带临时目录前缀')

  // 2) 未跟踪新文件里的坏写法
  write('src/added.ts', 'export const addedVal = 2\n')
  write('src/untracked-bad.ts', 'export const bad = eval("untracked")\n')
  const errorsUntracked = []
  const codeUntracked = await runBaselineGate(realSemgrepBin, oldSha, {
    root: repo,
    targets: ['src'],
    env: { ...process.env, HOME: fakeHome },
    log: () => {},
    error: (m) => errorsUntracked.push(m),
  })
  assert.notEqual(codeUntracked, 0, '未跟踪新文件里的坏写法必须被拦下')
  assert.match(errorsUntracked.join('\n'), /src\/untracked-bad\.ts:1/)
  assert.doesNotMatch(errorsUntracked.join('\n'), /nomi-semgrep-/)
  // 源树 reflog 依然没动
  assert.equal(git('reflog').split('\n').filter(Boolean).length, 2)
})
