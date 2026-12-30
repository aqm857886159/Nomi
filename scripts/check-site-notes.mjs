#!/usr/bin/env node
// 官网说明小字门岗（2026-12-20，规则家：docs/design/nomi-design-system.md §1.5.2 第 5 条）。
//
// 规则：说明文字默认删；留下的只经 scripts/marketing/note.mjs 的 note() 写出，每页条数登记在
// scripts/marketing/note-baseline.json，只许减。本门岗四道，都扫构建好的页面或生成器源码，不信自报：
//   1. 条数：全站每一页（文档站除外）里 <p class="note"> 的条数必须等于基线（基线只登记有说明小字的页面，没登记的页面是 0）（多了红：新增一句要同时删一句；少了也红：把基线降下来，棘轮才会收紧）；
//   2. 类名：每一页里不许出现 *-note / *-hint / *-tip / *-caption 这类「手写小字」类名（locale-hint 是浮层按钮，不是说明句，单列豁免）；
//   3. 源头：生成器源码里 `class="note"` 只能出现在 note.mjs，样式 `.note {` 在 scripts/marketing 里只许定义一次；
//   4. 真实排版：每一页在 1440 宽下，没有一个字小于底子里最小的一档（tokens.css 的 --text-caption）。换个新类名、写得再短也绕不过。
// 基线本身只减不增：不得高于 merge-base 上那份，新登记的页面条数只能是 0（首发除外）。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { listHtmlFiles, readRelative, repoRoot as defaultRoot, rootFromArgs } from './marketing/html-scan.mjs'
import { readJsonAtRevision, resolveMergeBase } from './lib/walkthroughBaselineGuard.mjs'
import { startStaticServer } from './check-site-orphan-lines.mjs'
import { isGeneratedPage } from './check-site-layout.mjs'
import { noteShrunk } from './lib/baselineCompare.mjs'
import { siteTokensCss } from './lib/siteStyleRules.mjs'

export const NOTE_BASELINE_FILE = 'scripts/marketing/note-baseline.json'
/** 手写小字的类名形状。`locale-hint`：语言提示浮层的按钮，不是说明句。 */
export const DENIED_CLASS = /(?:^|-)(?:note|notes|hint|tip|caption|foot|footnote|fine|disclaimer)$/
export const CLASS_EXEMPT = new Set(['note', 'locale-hint'])
/** 全站最小的字：只认 tokens.css 那一档，这里不写第二个数。 */
export const SMALLEST_TEXT_PX = Number(/--text-caption:\s*(\d+)px/.exec(siteTokensCss())[1])

export const loadBaseline = (root = defaultRoot) => JSON.parse(fs.readFileSync(path.join(root, NOTE_BASELINE_FILE), 'utf8')).pages

export const noteCount = (html) => (html.match(/<p class="note"/g) ?? []).length

export function deniedClasses(html) {
  const found = new Set()
  for (const match of html.matchAll(/\sclass="([^"]*)"/g)) {
    for (const token of match[1].split(/\s+/).filter(Boolean)) if (DENIED_CLASS.test(token) && !CLASS_EXEMPT.has(token)) found.add(token)
  }
  return [...found].sort()
}

/** 页面登记表对不对：条数、类名。`pages` 是 { 页面路径: 页面 HTML }。 */
export function pageProblems(pages, baseline) {
  const problems = []
  noteShrunk(NOTE_BASELINE_FILE, Object.keys(baseline).filter((page) => pages[page] === undefined || noteCount(pages[page]) < baseline[page]))
  for (const [page, html] of Object.entries(pages)) {
    const expected = baseline[page] ?? 0
    const count = noteCount(html)
    if (count > expected) problems.push(`${page}：说明小字 ${count} 条，基线 ${expected} 条。新增一句就要同时删掉一句，不许加`)
    for (const token of deniedClasses(html)) problems.push(`${page}：出现手写小字类名「${token}」。说明句只能经 note() 写出`)
  }
  return problems
}

/** 生成器源码：`class="note"` 只许在 note.mjs；`.note {` 样式只许定义一次。 */
export function sourceProblems(root = defaultRoot) {
  const dir = path.join(root, 'scripts/marketing')
  const files = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.mjs') && !f.endsWith('.node-test.mjs') && !f.endsWith('.test.mjs'))
  const problems = []
  let definitions = 0
  for (const file of files) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8')
    if (file !== 'note.mjs' && /class=\\?["'`]note\b/.test(text)) problems.push(`scripts/marketing/${file}：手写了 class="note"。说明句只能经 note.mjs 的 note() 写出`)
    definitions += (text.match(/^\.note \{/gm) ?? []).length
  }
  if (definitions !== 1) problems.push(`.note 样式应在 scripts/marketing 里只定义一次，实际 ${definitions} 处`)
  return problems
}

/** 基线只减不增：已有页面不得高于 merge-base；新登记页面只能是 0。before 为 undefined = 首发；null = 拿不到 merge-base。 */
export function growthProblems(now, before) {
  if (before === undefined) return []
  if (before === null) return Object.values(now).some((n) => n > 0) ? ['拿不到 merge-base，核对不了说明小字基线只减不增：先 git fetch origin main 再跑'] : []
  const problems = []
  for (const [page, count] of Object.entries(now)) {
    if (page in before) { if (count > before[page]) problems.push(`${page}：基线从 ${before[page]} 上调到 ${count}（只减不增）`) }
    else if (count > 0) problems.push(`${page}：新登记的页面基线只能是 0，写了 ${count}`)
  }
  return problems
}

/** 浏览器里：比最小一档还小的文字（包括关着的弹窗里的）。svg 里的字随图缩放，由版面门岗按画出来的大小量；video 里的是放不了视频时才出现的替补链接。 */
export function probeSmallText(smallest) {
  const hits = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.textContent.replace(/\s+/g, ' ').trim()
    const element = node.parentElement
    if (!text || !element || element.closest('script,style,noscript,svg,video,.visually-hidden')) continue
    if (parseFloat(getComputedStyle(element).fontSize) >= smallest) continue
    hits.push({ tag: element.tagName.toLowerCase(), className: element.className, text: text.slice(0, 60) })
  }
  return hits
}

async function measureSmallText({ siteDir, pages, css = '', html = '' }) {
  const { server, origin } = await startStaticServer(siteDir)
  const browser = await chromium.launch()
  const found = []
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await context.route((url) => !url.href.startsWith(origin), (route) => route.abort())
    const tab = await context.newPage()
    for (const page of pages) {
      await tab.goto(origin + page, { waitUntil: 'load' })
      if (css) await tab.addStyleTag({ content: css })
      if (html) await tab.evaluate((markup) => document.querySelector('main').insertAdjacentHTML('beforeend', markup), html)
      for (const hit of await tab.evaluate(probeSmallText, SMALLEST_TEXT_PX)) found.push({ page, ...hit })
    }
  } finally {
    await browser.close()
    server.close()
  }
  return found
}
export { measureSmallText }

export function main({ root = rootFromArgs(), log = console.log, error = console.error } = {}) {
  const baseline = loadBaseline(root)
  const pages = Object.fromEntries(listHtmlFiles(root).map((file) => [file.replace(/^marketing/, ''), readRelative(root, file)]).filter(([page]) => isGeneratedPage(page)))
  const base = resolveMergeBase(root)
  const before = base ? (readJsonAtRevision(root, base, NOTE_BASELINE_FILE)?.pages ?? undefined) : null
  const problems = [...pageProblems(pages, baseline), ...sourceProblems(root), ...growthProblems(baseline, before)]
  return { baseline, pages: Object.keys(pages), problems, log, error, root }
}

async function run() {
  const { baseline, pages, problems, log, error, root } = main()
  const small = await measureSmallText({ siteDir: path.join(root, 'marketing'), pages })
  for (const hit of small) problems.push(`${hit.page}：<${hit.tag}.${hit.className}> 里有比最小一档（${SMALLEST_TEXT_PX}px）还小的字：「${hit.text}」`)
  if (problems.length) {
    error(`✖ 官网说明小字门岗未通过（${problems.length} 处）`)
    for (const line of problems) error(`  - ${line}`)
    error('  → 先问：删掉这句，用户会做错一步、白花钱、丢东西或卡住吗？不会就删；会，才经 note() 写、并登记基线。')
    return 1
  }
  log(`✅ 官网说明小字门岗通过：${pages.length} 页（基线登记 ${Object.keys(baseline).length} 页有说明小字，其余 0 条），条数与基线一致，没有手写小字类名，1440 宽下没有小于 ${SMALLEST_TEXT_PX}px 的字`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await run()
