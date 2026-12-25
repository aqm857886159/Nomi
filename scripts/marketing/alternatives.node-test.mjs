import assert from 'node:assert/strict'
import test from 'node:test'
import { libtvLines, libtvSources, lineProblems, nomiFacts, renderAlternativesPage } from './alternatives-page.mjs'
import { libtv } from './alternatives/libtv.mjs'
import { shared } from './content.mjs'
import { libraryGroups, loadSiteData, publicModels } from './library/data.mjs'
import { escapeText } from './shell.mjs'

const runtimeFacts = Object.freeze({ ...shared, version: '0.25.0' })
const siteData = loadSiteData()
const render = (locale, routes) => renderAlternativesPage(siteData, locale, runtimeFacts, { routes })
const LOCALES = ['zh-CN', 'en']

test('对方事实：每一行都有双语文案、至少一个 https 出处网址和 YYYY-MM-DD 核对日期', () => {
  const lines = libtvLines()
  assert.ok(lines.length >= 18, '简短回答 + 10 行 + 更合适若干条 + 问答')
  for (const item of lines) assert.deepEqual(lineProblems(item), [], item.text['zh-CN'])
})

test('反例：缺出处、缺日期、缺英文、非 https 的行各自判红；正例不误伤', () => {
  const ok = { text: { 'zh-CN': '甲', en: 'a' }, sources: ['https://example.com/'], checkedOn: '2026-12-19' }
  assert.deepEqual(lineProblems(ok), [])
  assert.deepEqual(lineProblems({ ...ok, sources: [] }), ['缺出处网址'])
  assert.deepEqual(lineProblems({ ...ok, checkedOn: '' }), ['缺核对日期'])
  assert.deepEqual(lineProblems({ ...ok, text: { 'zh-CN': '甲', en: '' } }), ['缺 en 文案'])
  assert.equal(lineProblems({ ...ok, sources: ['http://example.com/'] }).length, 1)
})

test('页面上每一句对方事实都在中英两页里，页尾列出全部出处和核对日期，并带商标说明', () => {
  for (const locale of LOCALES) {
    const html = render(locale, new Set())
    for (const item of libtvLines()) assert.ok(html.includes(escapeText(item.text[locale])), `${locale} 页面缺：${item.text[locale]}`)
    for (const url of libtvSources()) assert.ok(html.includes(`href="${url.replaceAll('&', '&amp;')}"`), `${locale} 页尾缺出处 ${url}`)
    assert.ok(html.includes(libtv.checkedOn), `${locale} 页面有核对日期`)
  }
  assert.ok(render('zh-CN', new Set()).includes('LibTV 是其所有者的商标。本页只做公开信息的事实对比，和 LibTV 没有合作关系。'))
  assert.ok(render('en', new Set()).includes('LibTV is a trademark of its owner. This page is a factual comparison of public information and is not affiliated with LibTV.'))
})

test('路由表里没有 /try：页面主体没有指向 /try 的链接，只有免费下载按钮；加上 /try 后在线试玩出现', () => {
  const mainOf = (html) => /<main id="main">([\s\S]*?)<\/main>/.exec(html)?.[1] ?? ''
  for (const locale of LOCALES) {
    const without = mainOf(render(locale, new Set(['/', '/faq'])))
    assert.ok(!/href="(\/en)?\/try"/.test(without), `${locale} 没有 /try 时主体不该链接到 /try`)
    assert.ok(!without.includes('在线试玩') && !without.includes('Try online'))
    assert.ok(without.includes('data-download-nomi'))
    const withTry = mainOf(render(locale, new Set(['/', '/try', '/en/try'])))
    assert.ok(withTry.includes(locale === 'zh-CN' ? 'href="/try"' : 'href="/en/try"'), `${locale} 有 /try 时按钮出现`)
    assert.ok(withTry.includes(locale === 'zh-CN' ? '在线试玩' : 'Try online'))
  }
})

test('Nomi 侧数字和 site-data.json 一致，许可证来自 package.json，导出分辨率来自导出类型', () => {
  const facts = nomiFacts(siteData)
  assert.equal(facts.modelCount, publicModels(siteData).length)
  assert.equal(facts.skillCount, siteData.library.filter((item) => item.kind === 'skill').length)
  assert.equal(facts.skillCount, libraryGroups(siteData, 'skill').reduce((sum, group) => sum + group.items.length, 0))
  assert.equal(facts.license, 'AGPL-3.0-only')
  assert.equal(facts.maxExportP, 1080)
  const zh = render('zh-CN', new Set())
  assert.ok(zh.includes(`收录 ${facts.modelCount} 个`) && zh.includes(`${facts.skillCount} 个 Agent 技能`) && zh.includes('最高 1080p'))
})

test('没有列表页：页面和结构化数据都不指向 /alternatives', () => {
  for (const locale of LOCALES) {
    const html = render(locale, new Set())
    assert.ok(!/href="(\/en)?\/alternatives"/.test(html))
    assert.ok(!/"item":"[^"]*\/alternatives"/.test(html))
    assert.ok(html.includes('"@type":"FAQPage"'))
  }
})
