#!/usr/bin/env node
// 官网版面门岗：两把尺子，同一次开页量完。
//
// 一、底子（2026-12-31，规则和量法在 lib/siteStyleRules.mjs）：很多人先后往同一个站添东西，怎么让它始终像一个人做的。
//   写不出来 = 页面样式里直接写一个字号、颜色、圆角、间距、宽度的数就红，数只活在 marketing/tokens.css；
//   整页量   = 1440 宽时字号 ≤6 种、主内容左边线 ≤2 条、右边线 1 条、居中的字落在页面正中、整宽画面上面那段字居中、同一行卡片标题齐平、大标题不带句号；390 宽没有吸住压正文的目录、开头的图不超过半屏、一问一答的短说明不从一截中间折、整宽画面上面的字不是有的居中有的靠左。
//   390 左右晃由 check-site-orphan-lines 逐页量，不写第二遍。
//
// 二、图文两栏（2026-12-20）。毛病：左边的图和右边的文字排不齐（用户 12-20）。老首页价格区左栏比右栏长 107px，格子等高也看不出来。
// 所以这里不量格子，量「看得见的内容」：
//   两栏 = 按真实版面认（不看类名）：某元素是 grid 或横向 flex，恰有两个并排的可见子块，一块带图/表/svg 等媒体、另一块有文字。
//   对齐 = 两栏各自内容块（文字行、图片、表格的并集）的竖直中线差 ≤8px，1440 和 1024 宽、中英都量。
//   外壳 = 认出的两栏只许三种，styles.mjs 里各一份：`.pair`（图文各半，量中线）、`.cols`（各自很长的内容并排，居中会难看，量上沿 ≤4px）、
//   `.reading`（左边一条标签、右边正文；右边就是一张图时按图文行量中线，否则量上沿）。自己再写一个两栏就红。
//
// 三、标题的字（2027-01-01）：标题那款字每页只带自己用到的。漏带一个，浏览器悄悄换成电脑自带的，样式上看不出来，一行里就粗细不一。
//   所以不看样式，直接问浏览器：每一处用标题那款字写的字，真是自带那款画的吗。全部页面都问，技能附属资料小页也问。
// 外部请求一律拦掉，页面用本机后备字（同短末行门岗）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { isStandalonePage, listHtmlFiles, readRelative } from './marketing/html-scan.mjs'
import { baseRoute } from './marketing/routes.mjs'
import { listSitePages, startStaticServer } from './check-site-orphan-lines.mjs'
import { foundationProblems, probeFoundation, rawPageStyles, rawStyleValues } from './lib/siteStyleRules.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const PAIR_WIDTHS = Object.freeze([1440, 1024])
export const PAIR_MIDLINE_TOLERANCE_PX = 8
export const PAIR_TOP_TOLERANCE_PX = 4
export const PHONE_WIDTH = 390
/** 文档站自己的那份样式：框架带来的 CSS 不归我们，这份归。 */
export const DOCS_CSS = 'marketing-docs/src/styles/nomi.css'
/** 文档站（Starlight，另一套生成器）与技能附属资料小页（noindex，仅作内容载体）：不量两栏和边线。 */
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
      // 有底色或边框的（按钮、标签）按看得见的框算，不按里面那行字算。
      const { backgroundColor, borderTopWidth } = getComputedStyle(node)
      if (node.matches(MEDIA) || (node !== block && (backgroundColor !== 'rgba(0, 0, 0, 0)' || Number.parseFloat(borderTopWidth)))) { take(node.getBoundingClientRect()); return }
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
      shell: parent.classList.contains('pair') ? 'pair' : parent.classList.contains('cols') ? 'cols' : parent.classList.contains('reading') ? (parent.matches(':has(> figure)') ? 'pair' : 'cols') : '',
      topDelta: Math.abs(a.top - b.top),
      midlineDelta: Math.abs((ca.top + ca.bottom) / 2 - (cb.top + cb.bottom) / 2),
    })
  }
  return rows
}

/** 浏览器里：每一处用标题那款字写的字做个记号，写上有几个字本来就可以由电脑自带的字画（字库里没有的符号 → ★ ① ⅓、不断行空格，夹在里面的小字）。 */
function markTitleText() {
  const face = (value) => value.split(',')[0].replace(/["']/g, '').trim()
  const titleFace = face(getComputedStyle(document.documentElement).getPropertyValue('--font-title'))
  if (!titleFace) return
  const titled = (el) => face(getComputedStyle(el).fontFamily) === titleFace
  for (const el of document.querySelectorAll('body, body *')) {
    if (el.closest('svg,script,style,noscript,template') || ![...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim()) || !titled(el)) continue
    let free = 0
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) free += (node.data.match(titled(node.parentElement) ? /[^\p{L}\p{Nd}\p{P}\s]|\u00a0/gu : /\S/gu) ?? []).length
    el.dataset.titleText = free
  }
}

/** 记过号的字，问浏览器是哪款字画的：自带以外的比本来就可以的多，就是漏带了字。
 *  日文技能页打开后才取一段中文原文插进来，那一段自带的字还在路上：红了就等字到齐再问，三回还红才算。
 *  哪份字拿不到也接着问：标题的那份拿不到，字就是电脑自带的画的，自然会红；后备字这台电脑没装，不关标题的事。 */
async function strayTitleText(tab, cdp, page, again = 2) {
  await tab.evaluate(() => Promise.allSettled([...document.fonts].map((font) => font.load())).then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))))
  await tab.evaluate(markTitleText)
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-title-text]' })
  const texts = await tab.evaluate(() => [...document.querySelectorAll('[data-title-text]')].map((el) => ({ free: Number(el.dataset.titleText), text: el.closest('h1,h2,h3,.t-big,.t-title')?.textContent.trim().slice(0, 24) ?? el.textContent.trim().slice(0, 24) })))
  const drawn = await Promise.all(nodeIds.map((nodeId) => cdp.send('CSS.getPlatformFontsForNode', { nodeId })))
  const stray = [...new Set(drawn.flatMap(({ fonts }, index) => {
    const others = fonts.filter((font) => !font.isCustomFont)
    const count = others.reduce((sum, font) => sum + font.glyphCount, 0)
    return count > texts[index].free ? [`${page}：标题「${texts[index].text}」里有字不是自带那款画的（${others.map((font) => font.familyName).join('、')}）`] : []
  }))]
  return stray.length && again ? strayTitleText(tab, cdp, page, again - 1) : stray
}

/** 逐页打开量一遍：rows = 图文两栏；foundation = 底子（文档站的版式是框架的，只量字号和卡片标题，不量边线）；letters = 标题的字，titlePages 里的页只量这一样。 */
export async function measureLayout({ siteDir, pages, titlePages = [], widths = PAIR_WIDTHS, css = '', concurrency = 4 }) {
  const { server, origin } = await startStaticServer(siteDir)
  const browser = await chromium.launch()
  const rows = []
  const foundation = []
  const letters = []
  const measured = new Set(pages)
  const queue = [...new Set([...pages, ...titlePages])]
  const worker = async () => {
    const context = await browser.newContext({ viewport: { width: widths[0], height: 900 } })
    await context.route((url) => !url.href.startsWith(origin), (route) => route.abort())
    const tab = await context.newPage()
    const cdp = await context.newCDPSession(tab)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    for (let page = queue.shift(); page; page = queue.shift()) {
      const generated = isGeneratedPage(page)
      await tab.setViewportSize({ width: widths[0], height: 900 })
      await tab.goto(origin + page, { waitUntil: 'load' })
      if (css) await tab.addStyleTag({ content: css })
      await tab.evaluate(() => document.fonts.ready)
      letters.push(...await strayTitleText(tab, cdp, page))
      if (!measured.has(page)) continue
      foundation.push(...foundationProblems(page, await tab.evaluate(probeFoundation, { edges: generated })))
      if (!generated) continue
      for (const width of widths) {
        await tab.setViewportSize({ width, height: 900 })
        for (const row of await tab.evaluate(probePairs)) rows.push({ page, width, ...row })
      }
      await tab.setViewportSize({ width: PHONE_WIDTH, height: 844 })
      foundation.push(...foundationProblems(page, await tab.evaluate(probeFoundation, { edges: false, phone: true }), { phone: true }))
    }
    await context.close()
  }
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
  } finally {
    await browser.close()
    server.close()
  }
  const byPage = (a, b) => (a.page === b.page ? b.width - a.width : a.page.localeCompare(b.page))
  return { rows: rows.sort(byPage), foundation: foundation.sort(), letters: letters.sort() }
}

/** 样式里直接写的数：主站每一页真正发出去的样式，加文档站自己那份。同一条在很多页出现只报一次，后面写明多少页。 */
export function rawStyleProblems(pages, readPage, docsCss) {
  const seen = new Map()
  const note = (where, item) => {
    const key = `${item.kind}：${item.selector} { ${item.declaration} }`
    seen.set(key, [...(seen.get(key) ?? []), where])
  }
  for (const page of pages) for (const item of rawPageStyles(readPage(page))) note(page, item)
  for (const item of rawStyleValues(docsCss)) note(DOCS_CSS, item)
  return [...seen].map(([key, where]) => `直接写了${key}（${where[0]}${where.length > 1 ? ` 等 ${where.length} 页` : ''}）`)
}

export function pairProblems(rows, tolerance = PAIR_MIDLINE_TOLERANCE_PX) {
  const problems = []
  for (const row of rows) {
    const where = `${row.page} @${row.width}px ${row.selector}${row.id ? `（#${row.id}）` : ''}`
    if (!row.shell) problems.push(`${where}：自己写了两栏外壳。两栏只用 .pair（图文行）、.cols（长内容并排）或 .reading（左标签右正文）`)
    if (row.shell === 'cols' && row.topDelta > PAIR_TOP_TOLERANCE_PX) problems.push(`${where}：两栏上沿差 ${row.topDelta.toFixed(1)}px（容差 ${PAIR_TOP_TOLERANCE_PX}px）`)
    if (row.shell !== 'cols' && row.midlineDelta > tolerance) problems.push(`${where}：左右内容块竖直中线差 ${row.midlineDelta.toFixed(1)}px（容差 ${tolerance}px）`)
  }
  return problems
}

async function main() {
  const siteDir = path.join(repoRoot, 'marketing')
  const all = listSitePages(siteDir)
  const isDocs = (page) => /^\/docs(?:[./]|$)/.test(baseRoute(page))
  // 样式这把尺子连技能附属资料小页也扫：它们不量版面，但用的是同一份样式。
  const siteFiles = listHtmlFiles(repoRoot).filter((file) => !isStandalonePage(file))
  const styled = siteFiles.filter((file) => !isDocs(file.replace(/^marketing/, '')))
  const raw = rawStyleProblems(styled, (file) => readRelative(repoRoot, file), fs.readFileSync(path.join(repoRoot, DOCS_CSS), 'utf8'))
  const measured = all.filter((page) => isDocs(page) || isGeneratedPage(page))
  const titlePages = siteFiles.map((file) => file.replace(/^marketing/, ''))
  const { rows, foundation, letters } = await measureLayout({ siteDir, pages: measured, titlePages })
  const pairs = pairProblems(rows)
  if (!rows.length) pairs.push('没有量到任何图文两栏：首页的分镜步骤和下载区本该有')
  const report = (title, problems, fix) => {
    if (!problems.length) return
    console.error(`✖ ${title}（${problems.length} 处）`)
    for (const line of problems.slice(0, 40)) console.error(`  - ${line}`)
    console.error(`  → ${fix}`)
  }
  report('官网样式里直接写了数', raw, '改用 scripts/marketing/tokens.css 里的名字。名字不够用，先想是不是又多了一档；真要加，加在 tokens.css，不加在页面里。')
  report('官网整页没守住底子', foundation, '用现成零件（styles.mjs：.wrap / .reading / .card-grid / .card）摆，不为一页另开宽度、字号或缩进。')
  report('官网图文两栏没对齐', pairs, '两栏只用 .pair / .cols / .reading（styles.mjs）；.pair 的内容块中线要对齐。')
  report('官网标题漏带了字', letters, '字由 scripts/marketing/fonts.mjs 按 tokens.css 里用标题那款字的选择器收；收不到的，看这一处是不是绕开了那几个选择器。')
  if (raw.length + foundation.length + pairs.length + letters.length) return 1
  console.log(`✅ 官网版面门岗通过：${styled.length} 页样式里没有直接写的数；${titlePages.length} 页标题的字都由自带那款画；${measured.length} 页字号、边线、同行标题都守住底子；${rows.length} 个图文两栏中线差都 ≤${PAIR_MIDLINE_TOLERANCE_PX}px，外壳都是 .pair / .cols / .reading`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main()
