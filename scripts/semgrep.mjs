#!/usr/bin/env node
// Semgrep 统一入口：只用仓内 .semgrep/ 规则，关闭遥测与版本检查，不登录、不从网上拉规则。
//   pnpm run semgrep           全仓扫描 src / electron / scripts，按规则数数（--list 同时列出文件:行）
//   pnpm run semgrep -- --test 跑 .semgrep/ 全部规则的 ruleid / ok 单测
//   pnpm run check:semgrep     先跑规则自测，再用 --baseline-commit <合并基点> 只拦本次新增的命中
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { baseRevision } from './lib/baseRevision.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { killProcessTree, processTreeSpawnOptions } from './lib/processTree.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PINNED_SEMGREP_VERSION = '1.190.0'
export const SCAN_TARGETS = Object.freeze(['src', 'electron', 'scripts'])
export const OVERLAY_TARGETS = Object.freeze([...SCAN_TARGETS, '.semgrep'])
export const SCRUBBED_GIT_ENV_KEYS = Object.freeze(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX'])
export const LOCAL_MISSING_NOTICE = '这台没装，没查，云端会查'

const CODE_FILE_RE = /\.(?:tsx?|jsx?|[cm][jt]s)$/
const IGNORED_PATH_RE = /(?:^|\/)(?:__tests__|testkit|devlab|siteDemo|i18n)\/|\.(?:test|spec|node-test|testkit)\.|TestUtils/

export function isCiEnv(env = process.env) {
  const value = String(env.CI ?? '').trim().toLowerCase()
  return Boolean(value) && value !== '0' && value !== 'false'
}

export function installHint() {
  return [
    `找不到 semgrep（需要开源版 ${PINNED_SEMGREP_VERSION}）。`,
    `安装方式：pip install semgrep==${PINNED_SEMGREP_VERSION}（或用虚拟环境装好后把 bin 加入 PATH，或设 NOMI_SEMGREP_BIN 指向 semgrep 可执行文件）`,
  ].join('\n')
}

export function handleMissingSemgrep({
  env = process.env,
  log = (msg) => console.log(msg),
  error = (msg) => console.error(msg),
} = {}) {
  if (isCiEnv(env)) {
    error(installHint())
    return 1
  }
  log(LOCAL_MISSING_NOTICE)
  return 0
}

function isExecutableFile(candidate) {
  if (!candidate) return false
  try {
    const stat = fs.statSync(candidate)
    if (!stat.isFile()) return false
    if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function resolveSemgrepBin({
  env = process.env,
  exists = isExecutableFile,
  platform = process.platform,
} = {}) {
  if (env.NOMI_SEMGREP_BIN) {
    return exists(env.NOMI_SEMGREP_BIN) ? env.NOMI_SEMGREP_BIN : null
  }
  const names = platform === 'win32' ? ['semgrep.exe', 'semgrep.cmd', 'semgrep'] : ['semgrep']
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (exists(candidate)) return candidate
    }
  }
  return null
}

export function cleanGitEnv(baseEnv = process.env) {
  const env = { ...baseEnv }
  for (const key of SCRUBBED_GIT_ENV_KEYS) delete env[key]
  return env
}

function withCleanProcessGitEnv(fn) {
  const saved = []
  for (const key of SCRUBBED_GIT_ENV_KEYS) {
    if (Object.hasOwn(process.env, key)) {
      saved.push([key, process.env[key]])
      delete process.env[key]
    }
  }
  try {
    return fn()
  } finally {
    for (const [key, value] of saved) process.env[key] = value
  }
}

export function semgrepEnv(baseEnv = process.env, { platform = process.platform, certExists = (p) => fs.existsSync(p) } = {}) {
  const env = {
    ...cleanGitEnv(baseEnv),
    SEMGREP_SEND_METRICS: 'off',
    SEMGREP_ENABLE_VERSION_CHECK: '0',
  }
  if (platform === 'darwin' && !env.SSL_CERT_FILE && certExists('/etc/ssl/cert.pem')) {
    env.SSL_CERT_FILE = '/etc/ssl/cert.pem'
  }
  return env
}

export function normalizeFindingPath(filePath, worktreeDir) {
  const raw = String(filePath ?? '')
  if (!raw) return raw
  if (worktreeDir && path.isAbsolute(raw)) {
    const rel = path.relative(worktreeDir, raw)
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.replace(/\\/g, '/')
  }
  return raw.replace(/\\/g, '/')
}

export function summarizeFindings(results, { worktreeDir } = {}) {
  const byRule = new Map()
  for (const item of results) {
    const ruleId = String(item.check_id || '').replace(/^semgrep\.(?:one-home\.)?/, '')
    const location = `${normalizeFindingPath(item.path, worktreeDir)}:${item.start?.line ?? 0}`
    if (!byRule.has(ruleId)) byRule.set(ruleId, [])
    byRule.get(ruleId).push(location)
  }
  const rows = [...byRule.entries()]
    .map(([ruleId, locations]) => ({ ruleId, count: locations.length, locations }))
    .sort((a, b) => b.count - a.count || a.ruleId.localeCompare(b.ruleId))
  return { total: results.length, rows }
}

export function filterScannableCodeFiles(files, targets = SCAN_TARGETS) {
  const prefixes = targets.map((dir) => `${dir.replace(/\/$/, '')}/`)
  return [...new Set(files)]
    .map((file) => String(file).replace(/\\/g, '/').trim())
    .filter((file) => file && prefixes.some((prefix) => file.startsWith(prefix)) && CODE_FILE_RE.test(file) && !IGNORED_PATH_RE.test(file))
}

export function changedScannableFiles(cwd, base, targets = SCAN_TARGETS) {
  return withCleanProcessGitEnv(() => {
    const diffFiles = gitPaths(['diff', '--name-only', '--diff-filter=ACMRTUXB', base, '--', ...targets], { cwd })
    const untrackedFiles = gitPaths(['ls-files', '--others', '--exclude-standard', '--', ...targets], { cwd })
    return filterScannableCodeFiles([...diffFiles, ...untrackedFiles], targets)
  })
}

export function checkFullScanCoverage(scannedCount) {
  if (!Number.isFinite(scannedCount) || scannedCount <= 0) {
    return {
      ok: false,
      message: '✖ semgrep 全仓扫描实际扫了 0 份文件（规则路径或工作目录不对，不能算通过）',
    }
  }
  return { ok: true, message: '' }
}

export function checkBaselineScanCoverage(scannedCount, changedFiles) {
  if (changedFiles.length > 0 && (!Number.isFinite(scannedCount) || scannedCount <= 0)) {
    return {
      ok: false,
      message: `✖ check:semgrep 改动了 ${changedFiles.length} 份受检代码文件但实际扫了 0 份（规则路径或工作目录不对，不能算通过）`,
    }
  }
  return { ok: true, message: '' }
}

function jobsFlag() {
  return String(Math.max(1, Math.min(4, os.availableParallelism())))
}

function runGit(args, { cwd = repoRoot, env = process.env, input } = {}) {
  return spawnSync('git', args, {
    cwd,
    env: cleanGitEnv(env),
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  })
}

function runCommand(bin, args, { cwd = repoRoot, env = semgrepEnv(), capture = false } = {}) {
  const result = spawnSync(bin, args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  })
  if (result.error) throw result.error
  return result
}

function runCommandAsync(bin, args, { cwd = repoRoot, env = semgrepEnv(), trackChild } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...processTreeSpawnOptions(),
    })
    trackChild?.(child)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8') })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
    child.on('error', (err) => {
      trackChild?.(null)
      reject(err)
    })
    child.on('close', (status, signal) => {
      trackChild?.(null)
      resolve({ status, signal, stdout, stderr })
    })
  })
}

/** 把源工作树中尚未提交的改动（改过的、删掉的、未跟踪的；仅限受检目录和 .semgrep）盖到临时工作树。 */
export function overlayWorkingTree(sourceRoot, worktreeDir, targets = OVERLAY_TARGETS) {
  const changedPaths = withCleanProcessGitEnv(() => {
    const diffFiles = gitPaths(['diff', '--name-only', '--no-renames', 'HEAD', '--', ...targets], { cwd: sourceRoot })
    const untrackedFiles = gitPaths(['ls-files', '--others', '--exclude-standard', '--', ...targets], { cwd: sourceRoot })
    return [...new Set([...diffFiles, ...untrackedFiles])]
  })
  for (const rel of changedPaths) {
    const src = path.join(sourceRoot, rel)
    const dest = path.join(worktreeDir, rel)
    let stat
    try {
      stat = fs.lstatSync(src)
    } catch (err) {
      if (err?.code === 'ENOENT') {
        fs.rmSync(dest, { recursive: true, force: true })
        continue
      }
      throw err
    }
    if (stat.isSymbolicLink()) {
      fs.rmSync(dest, { recursive: true, force: true })
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.symlinkSync(fs.readlinkSync(src), dest)
      continue
    }
    if (stat.isFile()) {
      try {
        const destStat = fs.lstatSync(dest)
        if (!destStat.isFile()) fs.rmSync(dest, { recursive: true, force: true })
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(src, dest)
    }
  }
  return changedPaths
}

/**
 * 永远在独立临时 worktree（`<临时夹>/t`）里跑比对扫描：
 * semgrep 1.190.0 在干净树上会原地 `git reset --hard <base>` 再 reset 回来，破坏并发检查与正在编辑的文件。
 * 建不出临时树直接抛错并原样打出 git 报错，不许退回原地扫；正常结束或被信号打断都收掉临时树。
 */
export async function withIsolatedWorktree(
  root,
  fn,
  { env = process.env, overlayTargets = OVERLAY_TARGETS, createTempDir = makeTempDir, removeTempDir = cleanupTestTemp } = {},
) {
  const tempRoot = createTempDir('nomi-semgrep-')
  const worktreeDir = path.join(tempRoot, 't')
  const add = runGit(['worktree', 'add', '--detach', worktreeDir, 'HEAD'], { cwd: root, env })
  if (add.error || add.status !== 0) {
    try { removeTempDir(tempRoot) } catch { /* 留给 _test-temp 回收 */ }
    const detail = [add.stderr, add.stdout, add.error?.message].filter(Boolean).join('\n').trim()
    throw new Error(`创建 semgrep 临时工作树失败（git worktree add --detach）：\n${detail || `退出码 ${add.status}`}`)
  }

  let cleaned = false
  let activeChild = null
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    const removed = runGit(['worktree', 'remove', '--force', worktreeDir], { cwd: root, env })
    if (removed.error || removed.status !== 0) {
      runGit(['worktree', 'prune'], { cwd: root, env })
    }
    try { removeTempDir(tempRoot) } catch { /* 留给 _test-temp 回收 */ }
  }

  const onSignal = (signal) => {
    if (activeChild) killProcessTree(activeChild, 'SIGKILL')
    cleanup()
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)
  process.once('exit', cleanup)

  try {
    const overlaid = overlayWorkingTree(root, worktreeDir, overlayTargets)
    if (overlaid.length > 0) {
      // semgrep --baseline-commit 用 `git diff --cached <base>` 找变更文件；只在临时树里暂存覆盖过去的文件，
      // 这样未暂存修改和未跟踪新文件都能被扫到，而源仓库索引与工作树一字节不动。
      const stage = runGit(['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], {
        cwd: worktreeDir,
        env,
        input: overlaid.join('\0'),
      })
      if (stage.error || stage.status !== 0) {
        const detail = [stage.stderr, stage.stdout, stage.error?.message].filter(Boolean).join('\n').trim()
        throw new Error(`同步未提交改动到 semgrep 临时工作树失败：\n${detail || `退出码 ${stage.status}`}`)
      }
    }
    return await fn(worktreeDir, { trackChild: (child) => { activeChild = child } })
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    process.off('exit', cleanup)
    cleanup()
  }
}

function runRuleTests(bin, { root = repoRoot, env = process.env } = {}) {
  const semgrepDir = path.join(root, '.semgrep')
  const res = runCommand(bin, ['--test', '.'], { cwd: semgrepDir, env: semgrepEnv(env) })
  return res.status ?? 1
}

function runFullCount(bin, { list = false, root = repoRoot, targets = SCAN_TARGETS, env = process.env } = {}) {
  const started = Date.now()
  const res = runCommand(
    bin,
    ['scan', '--config', '.semgrep/', '--quiet', '-j', jobsFlag(), '--json', ...targets],
    { cwd: root, env: semgrepEnv(env), capture: true },
  )
  const seconds = ((Date.now() - started) / 1000).toFixed(2)
  if (res.status !== 0 && !res.stdout.trim()) {
    if (res.stderr) process.stderr.write(res.stderr)
    return res.status ?? 1
  }
  const parsed = JSON.parse(res.stdout)
  const scanned = parsed.paths?.scanned?.length ?? 0
  const coverage = checkFullScanCoverage(scanned)
  if (!coverage.ok) {
    console.error(coverage.message)
    return 1
  }
  const { total, rows } = summarizeFindings(parsed.results || [])
  console.log(`Semgrep 全仓扫描：${scanned} 份文件，${seconds}s，命中 ${total} 处（${rows.length} 条规则）`)
  for (const row of rows) {
    console.log(`  ${String(row.count).padStart(4)}  ${row.ruleId}`)
    if (list) {
      for (const loc of row.locations) console.log(`        ${loc}`)
    }
  }
  return 0
}

export async function runBaselineGate(
  bin,
  baseOverride,
  { root = repoRoot, targets = SCAN_TARGETS, env = process.env, log = (m) => console.log(m), error = (m) => console.error(m) } = {},
) {
  const testCode = runRuleTests(bin, { root, env })
  if (testCode !== 0) {
    error('✖ semgrep 规则自测未通过（.semgrep/）')
    return testCode
  }
  const base = withCleanProcessGitEnv(() => baseRevision(root, baseOverride, env.SEMGREP_BASE_REF, env.LINT_BASE_REF))
  const changed = changedScannableFiles(root, base, targets)
  const started = Date.now()
  let res
  let scannedWorktree
  try {
    res = await withIsolatedWorktree(
      root,
      async (worktreeDir, { trackChild }) => {
        scannedWorktree = worktreeDir
        return runCommandAsync(
          bin,
          ['scan', '--config', '.semgrep/', '--baseline-commit', base, '--error', '--quiet', '-j', jobsFlag(), '--json', ...targets],
          { cwd: worktreeDir, env: semgrepEnv(env), trackChild },
        )
      },
      { env, overlayTargets: [...targets, '.semgrep'] },
    )
  } catch (err) {
    error(`✖ ${err.message}`)
    return 1
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(2)
  if (!res.stdout.trim()) {
    if (res.stderr) error(res.stderr.trimEnd())
    error(`✖ check:semgrep 未输出扫描结果（退出码 ${res.status ?? 1}，${seconds}s）`)
    return res.status || 1
  }
  const parsed = JSON.parse(res.stdout)
  const scanned = parsed.paths?.scanned?.length ?? 0
  const coverage = checkBaselineScanCoverage(scanned, changed)
  if (!coverage.ok) {
    error(coverage.message)
    return 1
  }
  const results = parsed.results || []
  if ((res.status ?? 1) === 0 && results.length === 0) {
    log(`✔ check:semgrep 通过（扫 ${scanned} 份，相对 ${base.slice(0, 10)} 无新增命中，${seconds}s）`)
    return 0
  }
  const { total, rows } = summarizeFindings(results, { worktreeDir: scannedWorktree })
  error(`✖ check:semgrep 拦下 ${total} 处本次新增命中（扫 ${scanned} 份，相对 ${base.slice(0, 10)}，${seconds}s）：`)
  for (const row of rows) {
    error(`  · ${row.ruleId} (${row.count})`)
    for (const loc of row.locations) error(`      ${loc}`)
  }
  return res.status || 1
}

async function main() {
  const args = process.argv.slice(2)
  const bin = resolveSemgrepBin()
  if (!bin) {
    process.exit(handleMissingSemgrep())
  }
  if (args.includes('--test')) {
    process.exit(runRuleTests(bin))
  }
  if (args.includes('--gate')) {
    const baseIdx = args.indexOf('--baseline-commit')
    const baseOverride = baseIdx >= 0 ? args[baseIdx + 1] : undefined
    process.exit(await runBaselineGate(bin, baseOverride))
  }
  process.exit(runFullCount(bin, { list: args.includes('--list') || args.includes('--verbose') }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
