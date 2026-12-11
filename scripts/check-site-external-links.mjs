#!/usr/bin/env node
// 门岗：资料卡（marketing/content/models/*.md）外部链接死链检查。
// 默认只检查相对基线（origin/main 或 ROOT_CAUSE_BASE_REF）本次改动到的资料卡，避免无关 PR 受外网抖动影响。
// 判据：HTTP 404 / 410 判红（阻断）；200–399 通过；其他失败（403 防爬、429 限流、5xx、超时、断网）只提示不判红。
//
// 用法：
//   node scripts/check-site-external-links.mjs [--root <目录>] [--base <git-ref>]
//   node scripts/check-site-external-links.mjs --files <file1> [file2 ...]
//   node scripts/check-site-external-links.mjs --all
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rootFromArgs } from './marketing/html-scan.mjs'
import { getBenchmark } from './marketing/library/benchmarks.mjs'
import { loadFront, splitEditorial } from './marketing/library/editorial.mjs'

const DOSSIER_PREFIX = 'marketing/content/models/'
const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const DEAD_STATUSES = new Set([404, 410])
const HEAD_FALLBACK_STATUSES = new Set([400, 403, 404, 405, 500, 501])

/** 从单份资料卡前言中提取所有外部链接（sources[].url、evaluation[].url、以及 evaluation[].benchmark 对应的登记网址）。 */
export function extractExternalUrls(raw, label = '<file>') {
  const parts = splitEditorial(raw)
  if (!parts) return []
  let front
  try {
    front = loadFront(parts.frontText)
  } catch {
    return []
  }
  const found = []
  if (Array.isArray(front?.sources)) {
    front.sources.forEach((source, index) => {
      if (typeof source?.url === 'string' && /^https?:\/\//i.test(source.url.trim())) {
        found.push({ url: source.url.trim(), where: `${label}: sources[${index}]` })
      }
    })
  }
  if (Array.isArray(front?.evaluation)) {
    front.evaluation.forEach((item, index) => {
      if (typeof item?.url === 'string' && /^https?:\/\//i.test(item.url.trim())) {
        found.push({ url: item.url.trim(), where: `${label}: evaluation[${index}]` })
      }
      if (typeof item?.benchmark === 'string') {
        const bench = getBenchmark(item.benchmark)
        if (bench?.url) found.push({ url: bench.url, where: `${label}: evaluation[${index}] (${bench.id})` })
      }
    })
  }
  return found
}

/** 探测单条外部链接：先 HEAD，若遇 400/403/404/405/5xx 或异常再用 GET 复核，避免反爬/不支持 HEAD 误判。 */
export async function probeUrl(url, { fetchImpl = fetch, timeoutMs = 12_000 } = {}) {
  const attempt = async (method) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(url, {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': DEFAULT_USER_AGENT, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      })
      await response.body?.cancel?.().catch(() => {})
      return { status: response.status, finalUrl: response.url || url }
    } finally {
      clearTimeout(timer)
    }
  }

  try {
    const head = await attempt('HEAD')
    if (!HEAD_FALLBACK_STATUSES.has(head.status)) return classifyProbe(url, head)
  } catch {
    // HEAD 失败（超时或连接断开）再用 GET 试一次
  }

  try {
    const get = await attempt('GET')
    return classifyProbe(url, get)
  } catch (error) {
    return {
      url,
      outcome: 'warn',
      status: null,
      reason: error?.name === 'AbortError' ? `请求超时（>${timeoutMs}ms）` : `网络异常：${error?.message || String(error)}`,
    }
  }
}

function classifyProbe(url, { status, finalUrl }) {
  if (DEAD_STATUSES.has(status)) {
    return { url, outcome: 'dead', status, finalUrl, reason: `HTTP ${status}` }
  }
  if (status >= 200 && status < 400) {
    return { url, outcome: 'ok', status, finalUrl, reason: `HTTP ${status}` }
  }
  return { url, outcome: 'warn', status, finalUrl, reason: `HTTP ${status}（非 404/410，按防爬或临时异常提示）` }
}

/** 对一组资料卡文件内容去重探测外链，返回 { dead, warnings, ok, checkedUrls }。 */
export async function checkDossierExternalLinks(files, { fetchImpl = fetch, timeoutMs = 12_000, concurrency = 6 } = {}) {
  const refsByUrl = new Map()
  for (const [label, raw] of files) {
    for (const { url, where } of extractExternalUrls(raw, label)) {
      if (!refsByUrl.has(url)) refsByUrl.set(url, [])
      refsByUrl.get(url).push(where)
    }
  }

  const urls = [...refsByUrl.keys()]
  const results = new Array(urls.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(concurrency, urls.length) }, async () => {
    while (cursor < urls.length) {
      const idx = cursor
      cursor += 1
      const probe = await probeUrl(urls[idx], { fetchImpl, timeoutMs })
      results[idx] = { ...probe, refs: refsByUrl.get(urls[idx]) }
    }
  })
  await Promise.all(workers)

  return {
    checkedUrls: urls.length,
    dead: results.filter((entry) => entry.outcome === 'dead'),
    warnings: results.filter((entry) => entry.outcome === 'warn'),
    ok: results.filter((entry) => entry.outcome === 'ok'),
  }
}

function gitLines(root, args) {
  try {
    const out = execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  } catch {
    return []
  }
}

export function changedDossierPaths(root, { baseRef = process.env.SITE_LINKS_BASE_REF || process.env.ROOT_CAUSE_BASE_REF || 'origin/main' } = {}) {
  const found = new Set()
  const isDossier = (p) => p.startsWith(DOSSIER_PREFIX) && p.endsWith('.md')
  const baseCommit = baseRef && !/^0+$/.test(baseRef) ? gitLines(root, ['merge-base', 'HEAD', baseRef])[0] : null
  if (baseCommit) {
    for (const file of gitLines(root, ['diff', '--name-only', '--diff-filter=ACMR', `${baseCommit}...HEAD`, '--', DOSSIER_PREFIX])) {
      if (isDossier(file)) found.add(file)
    }
  }
  for (const args of [
    ['diff', '--name-only', '--diff-filter=ACMR', 'HEAD', '--', DOSSIER_PREFIX],
    ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '--', DOSSIER_PREFIX],
    ['ls-files', '--others', '--exclude-standard', '--', DOSSIER_PREFIX],
  ]) {
    for (const file of gitLines(root, args)) {
      if (isDossier(file)) found.add(file)
    }
  }
  return [...found].filter((rel) => fs.existsSync(path.join(root, rel))).sort()
}

function parseArgs(argv) {
  const options = { files: null, all: false, baseRef: undefined }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--all') {
      options.all = true
    } else if (arg === '--base') {
      options.baseRef = argv[++i]
    } else if (arg === '--root') {
      i += 1
    } else if (arg === '--files') {
      options.files = []
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        options.files.push(argv[++i])
      }
    }
  }
  return options
}

export async function main({ root = rootFromArgs(), argv = process.argv.slice(2), log = console.log, warn = console.warn, error = console.error, fetchImpl = fetch } = {}) {
  const opts = parseArgs(argv)
  let targets
  if (opts.files) {
    targets = opts.files
  } else if (opts.all) {
    const dir = path.join(root, DOSSIER_PREFIX)
    targets = fs.readdirSync(dir).filter((name) => name.endsWith('.md')).sort().map((name) => `${DOSSIER_PREFIX}${name}`)
  } else {
    targets = changedDossierPaths(root, { baseRef: opts.baseRef })
  }

  if (targets.length === 0) {
    log('⏭️ 资料卡外链门岗跳过：本次未改动 marketing/content/models/*.md')
    return 0
  }

  const files = new Map()
  for (const target of targets) {
    const abs = path.isAbsolute(target) ? target : path.join(root, target)
    const label = path.isAbsolute(target) ? path.relative(root, abs) : target
    files.set(label, fs.readFileSync(abs, 'utf8'))
  }

  const report = await checkDossierExternalLinks(files, { fetchImpl })
  for (const item of report.warnings) {
    warn(`⚠️ 外链提示（不阻断）：${item.url} — ${item.reason}（引用：${item.refs.join('、')}）`)
  }
  if (report.dead.length > 0) {
    error(`✖ 资料卡外链门岗未通过：发现 ${report.dead.length} 条死链（404/410）`)
    for (const item of report.dead) {
      error(`  - [${item.status}] ${item.url}（引用：${item.refs.join('、')}）`)
    }
    return 1
  }
  log(`✅ 资料卡外链门岗通过：检查 ${targets.length} 份资料卡的 ${report.checkedUrls} 条去重外链（${report.ok.length} 条可访问，${report.warnings.length} 条提示，0 条死链）`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main()
}
