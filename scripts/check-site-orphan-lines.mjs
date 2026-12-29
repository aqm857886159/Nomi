#!/usr/bin/env node
// 官网短末行门岗（2026-12-13）：构建好的每一页（中英）在 1440 / 1024 / 390 三种宽度下，
// 任何一段文字的最后一行都不许只剩 1–2 个真字（量具与判据：scripts/lib/orphanLineProbe.mjs）。
//
// 修法归官网生成器的基础样式（scripts/marketing/styles.mjs 的 body `text-wrap: balance`；教程站在 marketing-docs 的 nomi.css），
// 不逐页逐处手调。白名单 `scripts/marketing/orphan-lines-allowlist.json` 只收表格单元格（td / th）：列宽由整张表的布局定，
// 换行规则救不了；别的标签写进去门岗直接红（「全部写进白名单」这条路走不通）。条目必须带理由，指不到当前违例的也判红；
// 条数只减不增（比 merge-base 上那份多就红）：有人在 td 上覆盖掉 text-wrap 再把整片表格写进来，也过不去。
//
// 外部请求（Google 字体等）一律拦掉：页面用本机后备字，后备字已按网页字的字宽缩放（styles.mjs 的 size-adjust），
// 这样网络好坏不会影响测量，本机字体差异仍可能改变断行。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { isListedOnly, probeOrphanLines, UNBALANCED_TEXT_SELECTOR } from './lib/orphanLineProbe.mjs'
import { readJsonAtRevision, resolveMergeBase } from './lib/walkthroughBaselineGuard.mjs'
import { noteShrunk } from './lib/baselineCompare.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const SITE_ORPHAN_WIDTHS = Object.freeze([1440, 1024, 390])
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' }

export function listSitePages(siteDir) {
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (['pagefind', '_astro', 'assets', 'data', 'content', 'docs-media'].includes(entry.name)) continue
        if (entry.name === 'files' && /^skills\/[^/]+$/.test(path.relative(siteDir, dir).split(path.sep).join('/'))) continue
        walk(full)
      }
      else if (entry.name.endsWith('.html')) out.push('/' + path.relative(siteDir, full).split(path.sep).join('/'))
    }
  }
  walk(siteDir)
  return out.sort()
}

export function startStaticServer(siteDir) {
  const server = http.createServer((request, response) => {
    const url = decodeURIComponent(new URL(request.url, 'http://x').pathname)
    const file = path.join(siteDir, url)
    if (!file.startsWith(siteDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404).end(); return }
    response.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' })
    fs.createReadStream(file).pipe(response)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })))
}

// 同页同宽下，标签和类名相同的单元格共用一个键。末行文字只用于排序和诊断。
export const orphanKey = (hit) => `${hit.page}|${hit.width}|${hit.tag}.${hit.className}`

/**
 * 量一组页面。`css` 可以注入额外样式（反例测试用它把 text-wrap 关掉）。
 * 返回 { found: 短末行命中, overflows: 页面横向溢出 }。溢出这一项让「全部拦下」（根上改成 nowrap，一行字撑出屏幕）
 * 也过不了门岗：短末行量具只认多行文字，nowrap 时它量到 0 条。
 */
export async function measureSite({ siteDir, pages, widths = SITE_ORPHAN_WIDTHS, css = '', concurrency = 4 }) {
  const { server, origin } = await startStaticServer(siteDir)
  const browser = await chromium.launch()
  const found = []
  const overflows = []
  try {
    const jobs = pages.flatMap((page) => widths.map((width) => ({ page, width })))
    const worker = async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      await context.route((url) => !url.href.startsWith(origin), (route) => route.abort())
      const tab = await context.newPage()
      for (let job = jobs.pop(); job; job = jobs.pop()) {
        await tab.setViewportSize({ width: job.width, height: 900 })
        await tab.goto(origin + job.page, { waitUntil: 'load' })
        if (css) await tab.addStyleTag({ content: css })
        await tab.evaluate(() => document.fonts.ready)
        for (const hit of await tab.evaluate(probeOrphanLines, UNBALANCED_TEXT_SELECTOR)) found.push({ page: job.page, ...hit })
        const overflow = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        if (overflow > 1) overflows.push({ page: job.page, width: job.width, overflow })
      }
      await context.close()
    }
    await Promise.all(Array.from({ length: concurrency }, worker))
  } finally {
    await browser.close()
    server.close()
  }
  return {
    found: found.sort((a, b) => orphanKey(a).localeCompare(orphanKey(b)) || String(a.lastLine).localeCompare(String(b.lastLine))),
    overflows: overflows.sort((a, b) => `${a.page}|${a.width}`.localeCompare(`${b.page}|${b.width}`)),
  }
}

const ALLOWLIST_FILE = 'scripts/marketing/orphan-lines-allowlist.json'

/**
 * 只减不增（同 #1136 的基线棘轮，git 读法复用 walkthroughBaselineGuard）：条目数不许多于 merge-base 上那份。
 * `before` 为 undefined = merge-base 上还没有这份清单（首发），只受「只收表格单元格」约束；为 null = 拿不到 merge-base，
 * 清单非空就红（fail-closed，同 judgeBaseUnavailable）。
 */
export function judgeAllowlistGrowth(now, before) {
  if (before === undefined) return []
  if (before === null) return now > 0 ? [`拿不到 merge-base，核对不了短末行白名单只减不增（现有 ${now} 条）：先 git fetch origin main 再跑`] : []
  return now > before ? [`短末行白名单从 ${before} 条加到 ${now} 条（只减不增）：先修根因，别往清单里加`] : []
}

function allowlistCountAtMergeBase() {
  const base = resolveMergeBase(repoRoot)
  if (!base) return null
  const atBase = readJsonAtRevision(repoRoot, base, ALLOWLIST_FILE)
  return atBase ? Object.keys(atBase.entries ?? {}).length : undefined
}

/** 白名单能收的只有表格单元格：键的第三段是「标签.类名」。 */
const ALLOWLIST_TAGS = new Set(['td', 'th'])

export function loadAllowlist(file = path.join(repoRoot, ALLOWLIST_FILE)) {
  return validateAllowlist(JSON.parse(fs.readFileSync(file, 'utf8')).entries)
}

/** 键只收三段，类名可空但点号必填。旧键多出的末行一律拒绝。 */
export function validateAllowlist(entries) {
  for (const [key, why] of Object.entries(entries)) {
    if (typeof why !== 'string' || why.trim().length < 12) throw new Error(`短末行白名单条目缺理由：${key}`)
    const match = key.match(/^\/[^|\s]+\|[1-9]\d*\|([a-z][a-z0-9]*)\.[^|\r\n]*$/)
    if (!match) throw new Error(`短末行白名单键格式应为 页面|宽度|标签.类名：${key}`)
    const tag = match[1]
    if (!ALLOWLIST_TAGS.has(tag)) throw new Error(`短末行白名单只收表格单元格（td / th），这条是 <${tag}>：${key}。修根因（styles.mjs 的 text-wrap 或页面结构），不进白名单`)
  }
  return entries
}

/** 白名单扣掉后：{ violations: 没被放行的违例, stale: 指不到当前违例的白名单键 }。 */
export function applyAllowlist(found, entries) {
  const keys = new Set(found.map(orphanKey))
  return {
    violations: found.filter((hit) => !(orphanKey(hit) in entries)),
    stale: Object.keys(entries).filter((key) => !keys.has(key)),
  }
}

async function main() {
  const siteDir = path.join(repoRoot, 'marketing')
  const pages = listSitePages(siteDir)
  const { found, overflows } = await measureSite({ siteDir, pages })
  const listedOnly = found.filter(isListedOnly)
  const entries = loadAllowlist()
  const { violations, stale } = applyAllowlist(found.filter((hit) => !isListedOnly(hit)), entries)
  const growth = judgeAllowlistGrowth(Object.keys(entries).length, allowlistCountAtMergeBase())
  if (listedOnly.length) console.log(`  · 另列、不判红：${listedOnly.length} 处（短标签在窄格子里折行 ${listedOnly.filter((hit) => hit.shortLabel).length}，布局问题；超过 6 行的长块 ${listedOnly.filter((hit) => hit.longBlock && !hit.shortLabel).length}，引擎不平衡）`)
  for (const hit of violations) console.error(`  ✗ ${hit.page} @${hit.width}px <${hit.tag}.${hit.className}> ${hit.lines}行，末行「${hit.lastLine}」：${hit.text}`)
  noteShrunk('官网短末行白名单', stale)
  for (const line of growth) console.error(`  ✗ ${line}`)
  for (const hit of overflows) console.error(`  ✗ ${hit.page} @${hit.width}px 页面横向溢出 ${hit.overflow}px（一行字或定宽块撑出了屏幕）`)
  if (violations.length || growth.length || overflows.length) {
    console.error(`\n❌ 官网短末行：${violations.length} 处违例、${overflows.length} 处页面横向溢出。修法在 scripts/marketing/styles.mjs 的基础样式（text-wrap），不逐处手调。`)
    return 1
  }
  console.log(`✅ 官网短末行：${pages.length} 页 × ${SITE_ORPHAN_WIDTHS.join(' / ')}px，没有末行只剩 1–2 个真字的文字，也没有页面横向溢出`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()
