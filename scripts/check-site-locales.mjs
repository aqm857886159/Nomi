#!/usr/bin/env node
// 中英全站成对。日文只覆盖已发布的页面，同组每一页与 sitemap 的语言地址必须完全一致。
// 英文页检查中文串漏出、句间空格；日文页检查未替换的变量和漏译的标题、正文与辅助文字。
// 用法：node scripts/check-site-locales.mjs [--root <官网副本目录>]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { shared } from './marketing/content.mjs'
import { alternatesOf, canonicalOf, decodeEntities, h1TextOf, htmlLangOf, listIndexableHtmlFiles, metaContent, proseText, readRelative, rootFromArgs, titleOf, visibleText } from './marketing/html-scan.mjs'
import { baseRoute, localeOfOutput, outputPathFromRoute, routeFromOutputPath } from './marketing/routes.mjs'
import { lessons } from './marketing/watch-lessons.mjs'

const SINGLE_LOCALE_ROUTES = new Set(lessons.filter((item) => item['zh-CN'] && !item.en).map((item) => '/watch/' + item.slug))

const HAN = /\p{Script=Han}/u
const RUN_TOGETHER = /[a-z0-9)’”][.!?][A-Z][a-z]/g
const RUN_TOGETHER_REPORTED_PER_PAGE = 3
const asTable = (alternates) => Object.fromEntries([...alternates].sort((left, right) => left.lang.localeCompare(right.lang)).map(({ lang, href }) => [lang, href]))

/** sitemap.xml → `Map<loc, Array<{ lang, href }>>`；同一个 loc 出现两次会报重复。 */
export function parseSitemap(xml) {
  const entries = []
  for (const block of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(block[1])?.[1]?.trim()
    const alternates = [...block[1].matchAll(/<xhtml:link\b[^>]*>/g)].map((link) => ({
      lang: /hreflang="([^"]*)"/.exec(link[0])?.[1] ?? '',
      href: /href="([^"]*)"/.exec(link[0])?.[1] ?? '',
    }))
    entries.push({ loc, alternates })
  }
  return entries
}

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const LEAK = /\{[^{}]+\}|\b(?:TODO|TBD|FIXME|undefined|null|NaN|placeholder|lorem ipsum|free download|see all features|section titled)\b|立即下载|免费下载|快速上手|常见问题|查看全部|开始使用|使用教程/i

function japaneseCopyProblems(html, originals) {
  const problems = []
  const title = titleOf(html)
  const description = metaContent(html, 'name', 'description')
  for (const value of [title, description, h1TextOf(html)]) {
    if (!KANA.test(value ?? '')) problems.push('日文文案缺少假名：' + value)
  }
  // 整段照搬中英文也要报。保留产品名、厂商名、命令和语言切换本身。
  const segments = (source) => {
    const body = source
      .replace(/<a\b[^>]*\bdata-locale-choice=[^>]*>[\s\S]*?<\/a>/gi, '')
      .replace(/<(head|script|style|code)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    return [...body.split(/<[^>]*>/), ...[...body.matchAll(/\b(?:alt|aria-label|data-prompt|title)="([^"]+)"/g)].map((m) => m[1])]
      .map((text) => decodeEntities(text).trim()).filter(Boolean)
  }
  const foreign = new Set(originals.flatMap(segments).filter((text) => /[\u4e00-\u9fff]{4}|(?:\b[a-z]+\b\s+){2}[a-z]+/.test(text)))
  const copy = segments(html)
  const marker = [title, description, visibleText(html), ...copy].find((value) => LEAK.test(value))
  if (marker) problems.push('日文文案含占位符或未翻译文字：' + marker.match(LEAK)[0])
  for (const text of new Set(copy)) {
    if (foreign.has(text) && !KANA.test(text)) problems.push('日文文案与原文相同：' + text.slice(0, 70))
  }
  return problems
}

export function findLocaleProblems({ pages, siteUrl, sitemapXml = null, singleLocaleRoutes = SINGLE_LOCALE_ROUTES }) {
  const problems = []
  for (const [file, html] of pages) {
    const report = (message) => problems.push(file + ': ' + message)
    const locale = localeOfOutput(file)
    const route = routeFromOutputPath(file)
    const base = baseRoute(route)
    const singleZh = singleLocaleRoutes.has(base)
    const variants = singleZh ? { 'zh-CN': base } : { 'zh-CN': base, en: '/en' + base }
    if (!singleZh && pages.has(outputPathFromRoute('/ja' + base))) variants.ja = '/ja' + base
    if (singleZh && locale !== 'zh-CN') report('单语中文页不应存在 ' + locale + ' 译本')
    const originals = []
    for (const [language, target] of Object.entries(variants)) {
      const counterpart = outputPathFromRoute(target)
      if (!pages.has(counterpart)) report('没有对应的' + (language === 'en' ? '英文' : '中文') + '页 ' + counterpart)
      else if (language !== locale) originals.push(pages.get(counterpart))
    }
    const lang = htmlLangOf(html)
    if (lang !== locale) report('<html lang> 是 ' + JSON.stringify(lang) + '，应该是 ' + locale)
    if (canonicalOf(html) !== siteUrl + route) report('canonical 是 ' + canonicalOf(html) + '，应该是 ' + siteUrl + route)
    const alternates = alternatesOf(html)
    const expected = { ...variants, 'x-default': base }
    if (alternates.length !== Object.keys(expected).length) {
      const countLabel = { 2: '两', 3: '三', 4: '四' }[Object.keys(expected).length] ?? String(Object.keys(expected).length)
      report('hreflang 应该恰好' + countLabel + '条，现在是 ' + alternates.length + ' 条')
    }
    const table = asTable(alternates)
    for (const [key, target] of Object.entries(expected)) {
      const href = siteUrl + target
      if (table[key] !== href) report('hreflang ' + key + ' 是 ' + (table[key] ?? '（没有）') + '，应该是 ' + href)
    }
    if (locale === 'ja') {
      for (const problem of japaneseCopyProblems(html, originals)) report(problem)
    }
    if (locale === 'en') {
      for (const [label, text] of [['标题', titleOf(html)], ['描述', metaContent(html, 'name', 'description')], ['<h1>', h1TextOf(html)]]) {
        if (text && HAN.test(text)) problems.push(`${file}: 英文页的${label}里混进了中文「${text.match(HAN)[0]}」：${text.slice(0, 50)}`)
      }
      const prose = proseText(html)
      const joined = [...new Set([...prose.matchAll(RUN_TOGETHER)].map((match) => prose.slice(Math.max(0, match.index - 20), match.index + 30)))]
      for (const context of joined.slice(0, RUN_TOGETHER_REPORTED_PER_PAGE)) problems.push(`${file}: 英文页正文里两句话贴在一起（句号后面没有空格）：…${context}…`)
    }
  }

  if (sitemapXml !== null) {
    const entries = parseSitemap(sitemapXml)
    const seen = new Set()
    const routes = new Map([...pages.keys()].map((file) => [`${siteUrl}${routeFromOutputPath(file)}`, file]))
    for (const { loc, alternates } of entries) {
      if (seen.has(loc)) problems.push(`sitemap.xml: ${loc} 出现了不止一次`)
      seen.add(loc)
      const file = routes.get(loc)
      if (!file) {
        problems.push(`sitemap.xml: ${loc} 没有对应的页面`)
        continue
      }
      const head = alternatesOf(pages.get(file))
      if (alternates.length !== head.length || JSON.stringify(asTable(alternates)) !== JSON.stringify(asTable(head))) {
        problems.push(`sitemap.xml: ${loc} 的 xhtml:link 跟页面 ${file} <head> 里的 hreflang 不一致`)
      }
    }
    for (const [loc, file] of routes) if (!seen.has(loc)) problems.push(`sitemap.xml: 缺 ${loc}（${file}）`)
  }
  return problems
}

export function main({ root = rootFromArgs(), log = console.log, error = console.error } = {}) {
  const files = listIndexableHtmlFiles(root)
  const pages = new Map(files.map((file) => [file, readRelative(root, file)]))
  const sitemapXml = fs.readFileSync(path.join(root, 'marketing/sitemap.xml'), 'utf8')
  const problems = findLocaleProblems({ pages, siteUrl: shared.siteUrl, sitemapXml })
  if (problems.length) {
    error(`✖ 语言对应门岗未通过：${problems.length} 处`)
    for (const problem of problems) error(`  - ${problem}`)
    return 1
  }
  log(`✅ 语言对应门岗通过：${files.length} 个页面，hreflang 同组一致，sitemap 列的就是这些页面`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main()
