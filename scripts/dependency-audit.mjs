#!/usr/bin/env node
// 依赖漏洞扫描。查漏洞、认版本交给 google/osv-scanner，它只出原始结果；
// 这里只做它没有的三件事：下载钉死校验和的官方二进制、只让高危以上拦人、按「包名+版本+公告号」放有期限的例外
// （v2.8.1 的 IgnoredVulns 只认公告号，PackageOverrides 只能整包忽略，都接不住）。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { writeFileAtomicSync } from './lib/atomicFile.mjs'

export const OSV_SCANNER_VERSION = '2.8.1'
export const OSV_SCANNER_ASSETS = Object.freeze({
  'darwin-arm64': ['osv-scanner_darwin_arm64', '93c32a5854767fe0d99a5065ee082d9d9f62a20499b3dae2d0d7d21e62d84fe5'],
  'darwin-x64': ['osv-scanner_darwin_amd64', 'a4c9f489224ef5e0696fb7bb4d85bacdf24b668107af0c072f91298d68662c45'],
  'linux-arm64': ['osv-scanner_linux_arm64', '883a9bd165b837e92a745ec87d7a307d663420009f553d1a78415a399a7d63fc'],
  'linux-x64': ['osv-scanner_linux_amd64', '57f5f728d1d2e5fe74c38e9e900d3ce707316b206360cfc3a798eb997d183b1f'],
  'win32-arm64': ['osv-scanner_windows_arm64.exe', 'b69ad6146847a06e01047dd1f67512745fd725289b67394235608943f6a087d9'],
  'win32-x64': ['osv-scanner_windows_amd64.exe', 'aa70d283726977941ff7a0f227601f763b359b68d81f24e8514e7fe7b90809af'],
})

export const LOCKFILES = ['pnpm-lock.yaml', 'marketing-docs/pnpm-lock.yaml']
export const CANARY = { lockfile: 'scripts/fixtures/dependency-canary/pnpm-lock.yaml', ids: ['GHSA-4r6h-8v6p-xvw6', 'GHSA-5pgg-2g8v-p4x9'] }
export const EXCEPTIONS = 'scripts/dependency-exceptions.json'
const EXCEPTION_FIELDS = ['name', 'version', 'id', 'reason', 'until']
const BLOCK_AT = 7 // CVSS 7.0 起算高危
const MAX_EXCEPTION_DAYS = 90

/** 高危、严重，以及没给分的（恶意包公告就没有分数）一律拦。 */
export function blockingFindings(report) {
  const found = []
  for (const result of report.results ?? []) {
    for (const entry of result.packages ?? []) {
      for (const group of entry.groups ?? []) {
        const score = Number.parseFloat(group.max_severity)
        if (score < BLOCK_AT) continue
        // 一组里每个公告号各算一条，各自要有例外。没带公告号的组留一条放不掉的。
        for (const id of group.ids?.length ? group.ids : [null]) {
          found.push({
            lockfile: result.source.path,
            name: entry.package.name,
            version: entry.package.version,
            id,
            severity: group.max_severity || '未评分',
          })
        }
      }
    }
  }
  return found
}

/** 每份锁文件都得真解析出包来，否则「零漏洞」什么也没说明。 */
export function unparsedLockfiles(report, root, lockfiles) {
  return lockfiles.filter((lockfile) => !(report.results ?? []).some(
    // 要整条路径相等：按结尾比，marketing-docs 那份会顶掉根目录那份。
    (result) => path.resolve(result.source.path) === path.resolve(root, lockfile) && result.packages?.length > 0,
  ))
}

/**
 * 读例外表。每条恰好五个字段、有理由、到期日在今天之后 90 天内；不合格的那条不生效（对应的发现照样红）。
 * 多出来的字段也红：写了却不起作用的字段会让人以为它在放行。
 */
export function readExceptions(text, today) {
  const file = JSON.parse(text)
  const { exceptions } = file
  const errors = Object.keys(file).filter((key) => key !== 'note' && key !== 'exceptions').map((key) => `${EXCEPTIONS} 有不认识的键 ${key}`)
  if (!Array.isArray(exceptions)) return { errors: [...errors, `${EXCEPTIONS} 缺 exceptions 数组`], active: [] }
  const active = []
  for (const [index, entry] of exceptions.entries()) {
    const label = `例外 #${index + 1}（${entry?.name}@${entry?.version} ${entry?.id}）`
    const keys = Object.keys(entry ?? {})
    if (keys.length !== EXCEPTION_FIELDS.length || !EXCEPTION_FIELDS.every((field) => typeof entry[field] === 'string' && entry[field].trim())) {
      errors.push(`${label}要恰好写 ${EXCEPTION_FIELDS.join(' / ')}，且都不为空`)
      continue
    }
    const at = Date.parse(`${entry.until}T00:00:00Z`)
    // 解析后再写回来必须一字不差：2 月 30 日这种会被顺延成 3 月，算没写。
    if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== entry.until) { errors.push(`${label}的 until 要是真实存在的 YYYY-MM-DD`); continue }
    const days = (at - today.getTime()) / 86_400_000
    if (days <= 0) errors.push(`${label}已到期（${entry.until}）`)
    else if (days > MAX_EXCEPTION_DAYS) errors.push(`${label}的到期日超过 ${MAX_EXCEPTION_DAYS} 天（${entry.until}）`)
    else active.push(entry)
  }
  return { errors, active }
}

/** 包名、版本、公告号三样都对上才放过。 */
export function unexcepted(findings, active) {
  return findings.filter((finding) => !active.some(
    (entry) => entry.name === finding.name && entry.version === finding.version && entry.id === finding.id,
  ))
}

export function sha256Matches(bytes, expected) {
  return createHash('sha256').update(bytes).digest('hex') === expected
}

async function ensureScanner(root) {
  const asset = OSV_SCANNER_ASSETS[`${os.platform()}-${os.arch()}`]
  if (!asset) throw new Error(`osv-scanner 没有钉这个平台：${os.platform()}-${os.arch()}`)
  const [name, sha256] = asset
  const file = path.join(root, 'node_modules', '.cache', 'osv-scanner', OSV_SCANNER_VERSION, name)
  if (fs.existsSync(file) && sha256Matches(fs.readFileSync(file), sha256)) return file
  const url = `https://github.com/google/osv-scanner/releases/download/v${OSV_SCANNER_VERSION}/${name}`
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!response.ok) throw new Error(`下载 ${url} 失败：HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!sha256Matches(bytes, sha256)) throw new Error(`${name} 的 sha256 对不上钉的值，不运行它`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeFileAtomicSync(file, bytes)
  fs.chmodSync(file, 0o755)
  return file
}

function scan(scanner, root, lockfiles) {
  // 给一份空配置：锁文件旁边就算有人放了 osv-scanner.toml 也不生效，例外只有一个家。
  const emptyConfig = path.join(path.dirname(scanner), 'empty-config.toml')
  writeFileAtomicSync(emptyConfig, '')
  const args = ['scan', 'source', '--config', emptyConfig, '--format', 'json', '--all-packages']
  for (const lockfile of lockfiles) args.push('--lockfile', lockfile)
  const run = spawnSync(scanner, args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  // 0 = 没有漏洞，1 = 有漏洞；别的都是扫描本身没跑成。
  if (run.status !== 0 && run.status !== 1) throw new Error(`osv-scanner 没跑成（退出码 ${run.status}）：\n${run.stderr || run.error}`)
  return JSON.parse(run.stdout)
}

export async function audit({ root, reportFile, today = new Date() }) {
  const { errors, active } = readExceptions(fs.readFileSync(path.join(root, EXCEPTIONS), 'utf8'), today)
  const scanner = await ensureScanner(root)
  const blocked = (report) => unexcepted(blockingFindings(report), active)

  const canaryFound = blocked(scan(scanner, root, [CANARY.lockfile])).map((finding) => finding.id)
  for (const id of CANARY.ids) {
    if (!canaryFound.includes(id)) errors.push(`阳性对照没报出 ${id}（xlsx 0.18.5）：扫描器失灵，或 ${EXCEPTIONS} 的例外放得太宽`)
  }

  const report = scan(scanner, root, LOCKFILES)
  if (reportFile) writeFileAtomicSync(reportFile, `${JSON.stringify(report)}\n`)
  for (const lockfile of unparsedLockfiles(report, root, LOCKFILES)) errors.push(`${lockfile}：一个包都没解析出来`)
  for (const f of blocked(report)) {
    errors.push(`${path.relative(root, f.lockfile)}：${f.name}@${f.version} ${f.id}（${f.severity}） https://osv.dev/${f.id}`)
  }
  return errors
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reportFlag = process.argv.indexOf('--report')
  const errors = await audit({ root: process.cwd(), reportFile: reportFlag > 0 ? process.argv[reportFlag + 1] : undefined })
  if (errors.length > 0) {
    console.error(errors.map((error) => `✗ ${error}`).join('\n'))
    console.error('先升级依赖；升不了的在 scripts/dependency-exceptions.json 里写一条带理由和到期日（最远 90 天）的例外。')
    process.exit(1)
  }
  console.log('✔ 依赖漏洞扫描：两份锁文件没有未处置的高危漏洞')
}
