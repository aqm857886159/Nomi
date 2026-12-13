#!/usr/bin/env node
// 官网短末行门岗（2026-12-13）：构建好的每一页（中英）在 1440 / 1024 / 390 三种宽度下，
// 任何一段文字的最后一行都不许只剩 1–2 个真字（量具与判据：scripts/lib/orphanLineProbe.mjs）。
//
// 修法归官网生成器的基础样式（scripts/marketing/styles.mjs 的 baseCss：正文 `text-wrap: pretty`、
// 短文本 `balance`），不逐页逐处手调。排不好的写进 `scripts/marketing/orphan-lines-allowlist.json`（带理由，只减不增；
// 条目指不到当前的违例也判红，防止清单过期留着）。
//
// 外部请求（Google 字体等）一律拦掉：页面用本机后备字，后备字已按网页字的字宽缩放（styles.mjs 的 size-adjust），
// 这样同一份构建在哪台机器上量都一样，不因为网络好坏时红时绿。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { isListedOnly, probeOrphanLines } from './lib/orphanLineProbe.mjs'
import { midWordHits } from './lib/phraseBreakJudge.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const SITE_ORPHAN_WIDTHS = Object.freeze([1440, 1024, 390])
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' }

export function listSitePages(siteDir) {
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { if (!['pagefind', '_astro', 'assets', 'data', 'content', 'docs-media'].includes(entry.name)) walk(full) }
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

export { isListedOnly }

export const orphanKey = (hit) => `${hit.page}|${hit.width}|${hit.tag}.${hit.className}|${hit.lastLine}`

/** 量一组页面。`css` 可以注入额外样式（反例测试用它把 text-wrap 关掉）。返回违例列表。 */
export async function measureSite({ siteDir, pages, widths = SITE_ORPHAN_WIDTHS, css = '', concurrency = 4 }) {
  const { server, origin } = await startStaticServer(siteDir)
  const browser = await chromium.launch()
  const found = []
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
        for (const hit of await tab.evaluate(probeOrphanLines)) found.push({ page: job.page, ...hit })
        for (const hit of midWordHits(await tab.evaluate(probeOrphanLines, 'breaks'))) found.push({ page: job.page, ...hit })
      }
      await context.close()
    }
    await Promise.all(Array.from({ length: concurrency }, worker))
  } finally {
    await browser.close()
    server.close()
  }
  return found.sort((a, b) => orphanKey(a).localeCompare(orphanKey(b)))
}

export function loadAllowlist(file = path.join(repoRoot, 'scripts/marketing/orphan-lines-allowlist.json')) {
  const { entries } = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const [key, why] of Object.entries(entries)) if (typeof why !== 'string' || why.trim().length < 12) throw new Error(`短末行白名单条目缺理由：${key}`)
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
  const found = await measureSite({ siteDir, pages })
  const listedOnly = found.filter(isListedOnly)
  const { violations, stale } = applyAllowlist(found.filter((hit) => !isListedOnly(hit)), loadAllowlist())
  if (listedOnly.length) console.log(`  · 另列、不判红：${listedOnly.length} 处（短标签在窄格子里折行 ${listedOnly.filter((hit) => hit.shortLabel).length}，布局问题；超过 6 行的长块 ${listedOnly.filter((hit) => hit.longBlock && !hit.shortLabel).length}，引擎不平衡）`)
  for (const hit of violations) console.error(hit.midWord
    ? `  ✗ ${hit.page} @${hit.width}px <${hit.tag}.${hit.className}> ${hit.lines}行，换行把词拆开了「${hit.lastLine}」：${hit.text}`
    : `  ✗ ${hit.page} @${hit.width}px <${hit.tag}.${hit.className}> ${hit.lines}行，末行「${hit.lastLine}」：${hit.text}`)
  for (const key of stale) console.error(`  ✗ 白名单条目已经没有对应违例，删掉它：${key}`)
  if (violations.length || stale.length) {
    console.error(`\n❌ 官网短末行：${violations.length} 处违例、${stale.length} 条过期白名单。修法在 scripts/marketing/styles.mjs 的基础样式（text-wrap），不逐处手调。`)
    return 1
  }
  console.log(`✅ 官网短末行：${pages.length} 页 × ${SITE_ORPHAN_WIDTHS.join(' / ')}px，没有末行只剩 1–2 个真字的文字`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()
