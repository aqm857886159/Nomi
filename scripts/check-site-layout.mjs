#!/usr/bin/env node
// 官网图文两栏版面门岗（2026-12-20）。
//
// 毛病：左边的图和右边的文字排不齐（用户 12-20）。老首页价格区左栏比右栏长 107px，格子等高也看不出来。
// 所以这里不量格子，量「看得见的内容」：
//   两栏 = 按真实版面认（不看类名）：某元素是 grid 或横向 flex，恰有两个并排的可见子块，一块带图/表/svg 等媒体、另一块有文字。
//   对齐 = 两栏各自内容块（文字行、图片、表格的并集）的竖直中线差 ≤8px，1440 和 1024 宽、中英都量。
//   外壳 = 认出的两栏只许两种：`.pair`（图文行，量中线）和 `.cols`（各自很长的内容并排，居中会难看，量上沿 ≤4px）；styles.mjs 里各一份。自己再写一个两栏就红。
// 外部请求一律拦掉，页面用本机后备字（同短末行门岗）。
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { baseRoute } from './marketing/routes.mjs'
import { listSitePages, startStaticServer } from './check-site-orphan-lines.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PAIR_WIDTHS = Object.freeze([1440, 1024])
export const PAIR_MIDLINE_TOLERANCE_PX = 8
export const PAIR_TOP_TOLERANCE_PX = 4
/** 文档站（Starlight，另一套生成器）与技能附属资料小页（noindex，仅作内容载体）不归这条门岗。 */
export const isGeneratedPage = (page) => !/^\/docs(?:[./]|$)/.test(baseRoute(page)) && !/^\/skills\/[^/]+\/files\//.test(baseRoute(page))

/** 浏览器里：找出所有图文两栏，量两栏内容块的竖直中线。 */
export function probePairs() {
  const MEDIA = 'img,svg,picture,video,canvas,table,iframe'
  const visible = (el) => {
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    const box = el.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  }
  const contentBox = (block) => {
    let top = Infinity
    let bottom = -Infinity
    const take = (rect) => { if (rect.width > 0 && rect.height > 0) { top = Math.min(top, rect.top); bottom = Math.max(bottom, rect.bottom) } }
    const walk = (node) => {
      if (node.nodeType === 3) {
        if (!node.textContent.trim()) return
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const rect of range.getClientRects()) take(rect)
        return
      }
      if (node.nodeType !== 1 || !visible(node)) return
      if (node.matches(MEDIA)) { take(node.getBoundingClientRect()); return }
      for (const child of node.childNodes) walk(child)
    }
    walk(block)
    return top === Infinity ? null : { top, bottom }
  }
  const rows = []
  for (const parent of document.body.querySelectorAll('*')) {
    if (!visible(parent)) continue
    const style = getComputedStyle(parent)
    const grid = style.display === 'grid' || style.display === 'inline-grid'
    const flexRow = (style.display === 'flex' || style.display === 'inline-flex') && style.flexDirection.startsWith('row') && style.flexWrap === 'nowrap'
    if (!grid && !flexRow) continue
    const kids = [...parent.children].filter(visible)
    if (kids.length !== 2) continue
    const [a, b] = kids.map((kid) => kid.getBoundingClientRect())
    const sideBySide = a.right <= b.left + 1 || b.right <= a.left + 1
    const wide = Math.min(a.width, b.width) >= parent.getBoundingClientRect().width * 0.25
    if (!sideBySide || !wide) continue
    // 图文两栏 = 一栏是「图」（媒体元素占满这栏内容高度的六成以上），另一栏是「文」（有字、没有媒体）。
    const roles = kids.map((kid) => {
      const box = contentBox(kid)
      if (!box) return 'empty'
      const media = [...kid.querySelectorAll(MEDIA), ...(kid.matches(MEDIA) ? [kid] : [])].filter(visible)
      if (!media.length) return (kid.textContent || '').trim().length >= 12 ? 'copy' : 'empty'
      const mediaTop = Math.min(...media.map((m) => m.getBoundingClientRect().top))
      const mediaBottom = Math.max(...media.map((m) => m.getBoundingClientRect().bottom))
      return (mediaBottom - mediaTop) >= 0.6 * (box.bottom - box.top) ? 'visual' : 'mixed'
    })
    const imageText = roles.includes('visual') && roles.includes('copy')
    if (!imageText) continue
    const [ca, cb] = kids.map(contentBox)
    if (!ca || !cb) continue
    rows.push({
      selector: `${parent.tagName.toLowerCase()}${parent.className && typeof parent.className === 'string' ? '.' + parent.className.trim().split(/\s+/).join('.') : ''}`,
      id: parent.closest('[id]')?.id ?? '',
      shell: parent.classList.contains('pair') ? 'pair' : parent.classList.contains('cols') ? 'cols' : '',
      topDelta: Math.abs(a.top - b.top),
      midlineDelta: Math.abs((ca.top + ca.bottom) / 2 - (cb.top + cb.bottom) / 2),
    })
  }
  return rows
}

export async function measurePairs({ siteDir, pages, widths = PAIR_WIDTHS, css = '' }) {
  const { server, origin } = await startStaticServer(siteDir)
  const browser = await chromium.launch()
  const rows = []
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await context.route((url) => !url.href.startsWith(origin), (route) => route.abort())
    const tab = await context.newPage()
    for (const page of pages) {
      for (const width of widths) {
        await tab.setViewportSize({ width, height: 900 })
        await tab.goto(origin + page, { waitUntil: 'load' })
        if (css) await tab.addStyleTag({ content: css })
        await tab.evaluate(() => document.fonts.ready)
        for (const row of await tab.evaluate(probePairs)) rows.push({ page, width, ...row })
      }
    }
  } finally {
    await browser.close()
    server.close()
  }
  return rows
}

export function pairProblems(rows, tolerance = PAIR_MIDLINE_TOLERANCE_PX) {
  const problems = []
  for (const row of rows) {
    const where = `${row.page} @${row.width}px ${row.selector}${row.id ? `（#${row.id}）` : ''}`
    if (!row.shell) problems.push(`${where}：自己写了两栏外壳。两栏只用 .pair（图文行）或 .cols（长内容并排）`)
    if (row.shell === 'cols' && row.topDelta > PAIR_TOP_TOLERANCE_PX) problems.push(`${where}：.cols 两栏上沿差 ${row.topDelta.toFixed(1)}px（容差 ${PAIR_TOP_TOLERANCE_PX}px）`)
    if (row.shell !== 'cols' && row.midlineDelta > tolerance) problems.push(`${where}：左右内容块竖直中线差 ${row.midlineDelta.toFixed(1)}px（容差 ${tolerance}px）`)
  }
  return problems
}

async function main() {
  const siteDir = path.join(repoRoot, 'marketing')
  const pages = listSitePages(siteDir).filter(isGeneratedPage)
  const rows = await measurePairs({ siteDir, pages })
  const problems = pairProblems(rows)
  if (!rows.length) problems.push('没有量到任何图文两栏：首页价格区和社区区本该有')
  if (problems.length) {
    console.error(`✖ 官网图文两栏版面门岗未通过（${problems.length} 处）`)
    for (const line of problems.slice(0, 40)) console.error(`  - ${line}`)
    console.error('  → 两栏只用 .pair / .cols（styles.mjs）；.pair 的内容块中线要对齐。')
    return 1
  }
  console.log(`✅ 官网图文两栏版面门岗通过：${pages.length} 页 × ${PAIR_WIDTHS.join(' / ')}px，共 ${rows.length} 个两栏，中线差都 ≤${PAIR_MIDLINE_TOLERANCE_PX}px，外壳都是 .pair / .cols`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()
