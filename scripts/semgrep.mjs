#!/usr/bin/env node
// Semgrep 统一入口：只用仓内 .semgrep/ 规则，关闭遥测与版本检查，不登录、不从网上拉规则。
//   pnpm run semgrep           全仓扫描 src / electron / scripts，按规则数数（--list 同时列出文件:行）
//   pnpm run semgrep -- --test 跑 .semgrep/ 全部规则的 ruleid / ok 单测
//   pnpm run check:semgrep     先跑规则自测，再用 --baseline-commit <合并基点> 只拦本次新增的命中
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { baseRevision } from './lib/baseRevision.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PINNED_SEMGREP_VERSION = '1.190.0'
export const LOCAL_SEMGREP_PATH = '/Users/aoqimin/Nomi-coord/ext/semgrep/.venv/bin/semgrep'
export const SCAN_TARGETS = Object.freeze(['src', 'electron', 'scripts'])

export function installHint() {
  return [
    `找不到 semgrep（需要开源版 ${PINNED_SEMGREP_VERSION}，不悄悄跳过）。`,
    `本机安装：python3 -m venv /Users/aoqimin/Nomi-coord/ext/semgrep/.venv && /Users/aoqimin/Nomi-coord/ext/semgrep/.venv/bin/pip install semgrep==${PINNED_SEMGREP_VERSION}`,
    `或装到 PATH：pip install semgrep==${PINNED_SEMGREP_VERSION}（或用 NOMI_SEMGREP_BIN 指向可执行文件）`,
  ].join('\n')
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
  localPath = LOCAL_SEMGREP_PATH,
  exists = isExecutableFile,
  platform = process.platform,
} = {}) {
  if (env.NOMI_SEMGREP_BIN) {
    return exists(env.NOMI_SEMGREP_BIN) ? env.NOMI_SEMGREP_BIN : null
  }
  if (exists(localPath)) return localPath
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
  const { total, rows } = summarizeFindings(parsed.results || [])
  const scanned = parsed.paths?.scanned?.length ?? 0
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
  const started = Date.now()
  const res = runCommand(
    bin,
    ['scan', '--config', '.semgrep/', '--baseline-commit', base, '--error', '--quiet', '-j', jobsFlag(), ...SCAN_TARGETS],
  )
  const seconds = ((Date.now() - started) / 1000).toFixed(2)
  if ((res.status ?? 1) === 0) {
    console.log(`✔ check:semgrep 通过（相对 ${base.slice(0, 10)} 无新增命中，${seconds}s）`)
    return 0
  }
  console.error(`✖ check:semgrep 拦下本次新增命中（相对 ${base.slice(0, 10)}，${seconds}s）`)
  return res.status ?? 1
}

function main() {
  const args = process.argv.slice(2)
  const bin = resolveSemgrepBin()
  if (!bin) {
    console.error(installHint())
    process.exit(1)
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
