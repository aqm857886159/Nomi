#!/usr/bin/env node
// Semgrep 统一入口：只用仓内 .semgrep/ 规则，关闭遥测与版本检查，不登录、不从网上拉规则。
//   pnpm run semgrep           全仓扫描 src / electron / scripts，按规则数数（--list 同时列出文件:行）
//   pnpm run semgrep -- --test 跑 .semgrep/ 全部规则的 ruleid / ok 单测
//   pnpm run check:semgrep     先跑规则自测，再用 --baseline-commit <合并基点> 只拦本次新增的命中
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { baseRevision } from './lib/baseRevision.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PINNED_SEMGREP_VERSION = '1.190.0'
export const SCAN_TARGETS = Object.freeze(['src', 'electron', 'scripts'])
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

export function semgrepEnv(baseEnv = process.env, { platform = process.platform, certExists = (p) => fs.existsSync(p) } = {}) {
  const env = {
    ...baseEnv,
    SEMGREP_SEND_METRICS: 'off',
    SEMGREP_ENABLE_VERSION_CHECK: '0',
  }
  if (platform === 'darwin' && !env.SSL_CERT_FILE && certExists('/etc/ssl/cert.pem')) {
    env.SSL_CERT_FILE = '/etc/ssl/cert.pem'
  }
  return env
}

export function summarizeFindings(results) {
  const byRule = new Map()
  for (const item of results) {
    const ruleId = String(item.check_id || '').replace(/^semgrep\.(?:one-home\.)?/, '')
    const location = `${item.path}:${item.start?.line ?? 0}`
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
  const opts = { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }
  const diffOut = execFileSync('git', ['-c', 'core.quotePath=false', 'diff', '--name-only', '--diff-filter=ACMRTUXB', base, '--', ...targets], opts)
  const untrackedOut = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '--', ...targets], opts)
  return filterScannableCodeFiles([...diffOut.split('\n'), ...untrackedOut.split('\n')], targets)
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

function runRuleTests(bin) {
  const semgrepDir = path.join(repoRoot, '.semgrep')
  const res = runCommand(bin, ['--test', '.'], { cwd: semgrepDir })
  return res.status ?? 1
}

function runFullCount(bin, { list = false } = {}) {
  const started = Date.now()
  const res = runCommand(
    bin,
    ['scan', '--config', '.semgrep/', '--quiet', '-j', jobsFlag(), '--json', ...SCAN_TARGETS],
    { capture: true },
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

function runBaselineGate(bin, baseOverride) {
  const testCode = runRuleTests(bin)
  if (testCode !== 0) {
    console.error('✖ semgrep 规则自测未通过（.semgrep/）')
    return testCode
  }
  const base = baseRevision(repoRoot, baseOverride, process.env.SEMGREP_BASE_REF, process.env.LINT_BASE_REF)
  const changed = changedScannableFiles(repoRoot, base)
  const started = Date.now()
  const res = runCommand(
    bin,
    ['scan', '--config', '.semgrep/', '--baseline-commit', base, '--error', '--quiet', '-j', jobsFlag(), '--json', ...SCAN_TARGETS],
    { capture: true },
  )
  const seconds = ((Date.now() - started) / 1000).toFixed(2)
  if (!res.stdout.trim()) {
    if (res.stderr) process.stderr.write(res.stderr)
    console.error(`✖ check:semgrep 未输出扫描结果（退出码 ${res.status ?? 1}，${seconds}s）`)
    return res.status || 1
  }
  const parsed = JSON.parse(res.stdout)
  const scanned = parsed.paths?.scanned?.length ?? 0
  const coverage = checkBaselineScanCoverage(scanned, changed)
  if (!coverage.ok) {
    console.error(coverage.message)
    return 1
  }
  const results = parsed.results || []
  if ((res.status ?? 1) === 0 && results.length === 0) {
    console.log(`✔ check:semgrep 通过（扫 ${scanned} 份，相对 ${base.slice(0, 10)} 无新增命中，${seconds}s）`)
    return 0
  }
  const { total, rows } = summarizeFindings(results)
  console.error(`✖ check:semgrep 拦下 ${total} 处本次新增命中（扫 ${scanned} 份，相对 ${base.slice(0, 10)}，${seconds}s）：`)
  for (const row of rows) {
    console.error(`  · ${row.ruleId} (${row.count})`)
    for (const loc of row.locations) console.error(`      ${loc}`)
  }
  return res.status || 1
}

function main() {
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
    process.exit(runBaselineGate(bin, baseOverride))
  }
  process.exit(runFullCount(bin, { list: args.includes('--list') || args.includes('--verbose') }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
