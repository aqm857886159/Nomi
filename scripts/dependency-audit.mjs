#!/usr/bin/env node
// 依赖漏洞扫描。查漏洞、认版本、放例外都交给 google/osv-scanner（例外写 osv-scanner.toml）；
// 这里只做它没有的三件事：下载钉死校验和的官方二进制、只让高危以上拦人、拒绝无期限的例外。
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
export const CONFIG = 'osv-scanner.toml'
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
        found.push({
          lockfile: result.source.path,
          name: entry.package.name,
          version: entry.package.version,
          id: group.ids[0],
          severity: group.max_severity || '未评分',
        })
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

/** 例外必须带理由和到期日，到期日最远 90 天。过期的 osv-scanner 自己就不认了，这里再点名一次。 */
export function exceptionErrors(toml, today) {
  const errors = []
  const blocks = toml.split(/^\s*\[\[/m).slice(1)
  for (const block of blocks) {
    const name = /^\s*(?:id|name)\s*=\s*"([^"]+)"/m.exec(block)?.[1] ?? block.split('\n')[0]
    if (!/^\s*reason\s*=\s*"[^"]+"/m.test(block)) errors.push(`例外 ${name} 没写理由`)
    const until = /^\s*effectiveUntil\s*=\s*(\d{4}-\d{2}-\d{2})/m.exec(block)?.[1]
    if (!until) { errors.push(`例外 ${name} 没写到期日 effectiveUntil`); continue }
    const days = (Date.parse(`${until}T00:00:00Z`) - today.getTime()) / 86_400_000
    if (days <= 0) errors.push(`例外 ${name} 已到期（${until}）`)
    else if (days > MAX_EXCEPTION_DAYS) errors.push(`例外 ${name} 的到期日超过 ${MAX_EXCEPTION_DAYS} 天（${until}）`)
  }
  return errors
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
  const args = ['scan', 'source', '--config', CONFIG, '--format', 'json', '--all-packages']
  for (const lockfile of lockfiles) args.push('--lockfile', lockfile)
  const run = spawnSync(scanner, args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  // 0 = 没有漏洞，1 = 有漏洞；别的都是扫描本身没跑成。
  if (run.status !== 0 && run.status !== 1) throw new Error(`osv-scanner 没跑成（退出码 ${run.status}）：\n${run.stderr || run.error}`)
  return JSON.parse(run.stdout)
}

export async function audit({ root, reportFile, today = new Date() }) {
  const errors = exceptionErrors(fs.readFileSync(path.join(root, CONFIG), 'utf8'), today)
  const scanner = await ensureScanner(root)

  const canaryFound = blockingFindings(scan(scanner, root, [CANARY.lockfile])).map((finding) => finding.id)
  for (const id of CANARY.ids) {
    if (!canaryFound.includes(id)) errors.push(`阳性对照没报出 ${id}（xlsx 0.18.5）：扫描器失灵，或 ${CONFIG} 的例外放得太宽`)
  }

  const report = scan(scanner, root, LOCKFILES)
  if (reportFile) writeFileAtomicSync(reportFile, `${JSON.stringify(report)}\n`)
  for (const lockfile of unparsedLockfiles(report, root, LOCKFILES)) errors.push(`${lockfile}：一个包都没解析出来`)
  for (const f of blockingFindings(report)) {
    errors.push(`${path.relative(root, f.lockfile)}：${f.name}@${f.version} ${f.id}（${f.severity}） https://osv.dev/${f.id}`)
  }
  return errors
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reportFlag = process.argv.indexOf('--report')
  const errors = await audit({ root: process.cwd(), reportFile: reportFlag > 0 ? process.argv[reportFlag + 1] : undefined })
  if (errors.length > 0) {
    console.error(errors.map((error) => `✗ ${error}`).join('\n'))
    console.error('先升级依赖；升不了的在 osv-scanner.toml 里写一条带理由和到期日（最远 90 天）的例外。')
    process.exit(1)
  }
  console.log('✔ 依赖漏洞扫描：两份锁文件没有未处置的高危漏洞')
}
