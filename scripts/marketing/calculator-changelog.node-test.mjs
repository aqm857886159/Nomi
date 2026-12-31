import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { renderCalculatorPage } from './calculator-page.mjs'
import { loadReleaseEntries, parseReleaseNote, renderChangelogPage } from './changelog-page.mjs'
import { shared } from './content.mjs'
import { renderPriceCalculator } from './cost-calculator.mjs'
import {
  CALCULATOR_CATALOG,
  CALCULATOR_DEFAULT_STATE,
  OFFICIAL_PRICE_CHECKED,
  PRICE_CHECKED,
  buildCalculatorCatalog,
  calculatorInput,
  estimateFilm,
} from './prices.mjs'
import { SNAPSHOT_CALCULATOR_ROWS } from './snapshot-cost-breakdown.mjs'
import { renderPricingPage } from './pricing-page.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const officialReleaseVersions = fs.readdirSync(path.join(repoRoot, 'docs/release-notes'))
  .filter((name) => /^v\d+\.\d+\.\d+\.md$/.test(name))
  .map((name) => name.replace(/\.md$/, ''))
  .sort((a, b) => {
    const pa = a.slice(1).split('.').map(Number)
    const pb = b.slice(1).split('.').map(Number)
    for (let i = 0; i < 3; i += 1) {
      if (pa[i] !== pb[i]) return pb[i] - pa[i]
    }
    return 0
  })
const latestVersion = officialReleaseVersions[0]
const runtimeFacts = shared
const rateOf = (id) => {
  const row = SNAPSHOT_CALCULATOR_ROWS.find((item) => item.id === id)
  assert.ok(row, `${id} 在单价清单里`)
  return Number(row.apimart.slice(1))
}
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}：${actual}，应为 ${expected}`)

test('一打开就算好一条 30 秒的：低清试两次、1080p 出一次、每镜两张图，页面上只有一个日期', () => {
  const total = 30 * 2 * rateOf('seedance-2-0-480p') + 30 * rateOf('seedance-2-0-1080p') + 12 * rateOf('seedream-5-5-2k')
  near(estimateFilm(calculatorInput(CALCULATOR_DEFAULT_STATE)).total, total, '总价')
  for (const locale of ['zh-CN', 'en']) {
    const html = renderCalculatorPage(locale, runtimeFacts)
    const shown = [...html.matchAll(/data-calc-total(?: aria-live="polite")?>([^<]+)</g)].map((match) => match[1])
    assert.deepEqual(shown, Array(2).fill(`$${total.toFixed(2)}`), `${locale}: 结果卡和手机底条各写一次总价`)
    assert.ok(html.includes(`data-checked="${PRICE_CHECKED}"`), locale)
    assert.ok(!html.includes(OFFICIAL_PRICE_CHECKED), `${locale}: 不混进另一个日期 ${OFFICIAL_PRICE_CHECKED}`)
    assert.ok(!html.includes('priceSnapshot.json'), `${locale}: 不露内部文件名`)
  }
})

test('多做几版：整条都换每版全部重做，只换开头每多一版多做 1 镜；不试拍、不出图就不算那笔钱', () => {
  const run = (state) => estimateFilm(calculatorInput({ ...CALCULATOR_DEFAULT_STATE, ...state }))
  const one = run({})
  near(run({ versions: 3 }).total, one.total * 3, '整条都换，3 版')
  assert.equal(run({ versions: 3, swap: 'opening' }).clips, 8)
  near(run({ versions: 3, swap: 'opening' }).total, (one.total / 6) * 8, '只换开头，3 版')
  near(run({ draft: 'none', image: 'none' }).total, 30 * rateOf('seedance-2-0-1080p'), '只出成片')
})

test('价格清单里没有的模型：页面上选不到，硬算就报错，不当成 0 元', () => {
  assert.deepEqual(CALCULATOR_CATALOG.videos.map((item) => item.id), SNAPSHOT_CALCULATOR_ROWS.filter((row) => row.unit === 'second').map((row) => row.id))
  const gone = 'seedance-2-5-720p'
  const reduced = buildCalculatorCatalog(SNAPSHOT_CALCULATOR_ROWS.filter((row) => row.id !== gone))
  assert.ok(renderPriceCalculator('zh-CN').includes(`value="${gone}"`))
  assert.ok(!renderPriceCalculator('zh-CN', { catalog: reduced }).includes(gone))
  assert.throws(() => calculatorInput({ ...CALCULATOR_DEFAULT_STATE, final: gone }, reduced), /Unknown calculator video model/)
})

test('changelog loads official releases only, computes counts dynamically, and separates zh/en properly', () => {
  const entries = loadReleaseEntries()
  assert.ok(officialReleaseVersions.length >= 37)
  assert.equal(entries.length, officialReleaseVersions.length)
  assert.equal(entries[0].version, latestVersion)
  assert.equal(entries[0].latest, true)
  assert.ok(entries.every((e) => !e.version.includes('rule-health')))
  assert.ok(entries.every((e) => /^v\d+\.\d+\.\d+$/.test(e.version)))

  const zhHtml = renderChangelogPage('zh-CN', runtimeFacts, { entries })
  assert.ok(zhHtml.includes('<nav class="crumbs"'), 'zh changelog keeps breadcrumbs')
  assert.ok(!zhHtml.includes('class="eyebrow"'), 'zh changelog omits duplicate eyebrow')
  assert.ok(!zhHtml.includes(`共 ${entries.length} 个版本`), 'zh changelog omits redundant total count line')
  assert.ok(zhHtml.includes('最新'))
  assert.ok(zhHtml.includes(`更早 ${entries.length - 8} 个版本`))
  assert.ok(zhHtml.includes(`/blob/main/docs/release-notes/${latestVersion}.md`))
  assert.ok(zhHtml.includes(`/releases/tag/${latestVersion}`))
  assert.ok(!zhHtml.includes('按主题看'), 'topic filter is dropped per coordinator decision')
  const zhFooter = /<footer class="footer"[\s\S]*?<\/footer>/.exec(zhHtml)?.[0] ?? ''
  assert.ok(zhFooter.includes('href="/changelog"'), 'zh footer links to /changelog')
  assert.ok(!zhFooter.includes('更新说明') && !zhFooter.includes('Nomi/releases"'), 'zh footer has single home for changelog')

  const enEntriesWithEnglish = entries.filter((e) => e.hasEnglish)
  const enHtml = renderChangelogPage('en', runtimeFacts, { entries })
  assert.ok(enHtml.includes('<nav class="crumbs"'), 'en changelog keeps breadcrumbs')
  assert.ok(!enHtml.includes('class="eyebrow"'), 'en changelog omits duplicate eyebrow')
  assert.ok(!enHtml.includes(`${entries.length} releases`), 'en changelog omits redundant total count line')
  assert.ok(enHtml.includes('Latest'))
  assert.ok(enHtml.includes(`${entries.length - enEntriesWithEnglish.length} earlier releases`))
  assert.ok(enHtml.includes('Chinese notes only'))
  assert.equal((enHtml.match(/class="block cl-release"/g) || []).length, enEntriesWithEnglish.length)
  const enArchive = /<ol class="cl-archive">[\s\S]*?<\/ol>/.exec(enHtml)?.[0] ?? ''
  assert.equal((enArchive.match(/<li /g) || []).length, entries.length - enEntriesWithEnglish.length)
  const enFooter = /<footer class="footer"[\s\S]*?<\/footer>/.exec(enHtml)?.[0] ?? ''
  assert.ok(enFooter.includes('href="/en/changelog"'), 'en footer links to /en/changelog')
  assert.ok(!enFooter.includes('Release notes') && !enFooter.includes('Nomi/releases"'), 'en footer has single home for changelog')
})

test('changelog renders and counts localized improvements without stringifying groups or leaving blank badge rows', () => {
  const card = (heading) => ({ title: 'Changes', points: [], improvements: [
    { heading, items: ['A < B', 'C & D'] }, { heading: 'More', items: ['<img>'] },
  ] })
  const latest = { version: 'v3.0.0', anchorId: 'new', latest: true, hasEnglish: true, zh: card('剪辑 & 字幕'), en: card('Edit & caption') }
  const flat = { title: 'Legacy', points: [], improvements: ['A & B'] }
  const entries = [latest, { version: 'v2.0.0', anchorId: 'old', hasEnglish: true, zh: flat, en: flat }]
  for (const [locale, heading, total] of [['zh-CN', '剪辑 &amp; 字幕', '另外 3 处改进'], ['en', 'Edit &amp; caption', '3 more improvements']]) {
    const html = renderChangelogPage(locale, runtimeFacts, { entries })
    const [current, older] = html.match(/<article class="block cl-release"[\s\S]*?<\/article>/g)
    assert.doesNotMatch(current, /\[object Object\]/)
    assert.ok(current.includes(`<summary>${total}</summary>`))
    assert.ok(current.includes(`<strong>${heading}</strong>`))
    assert.ok(current.includes('<strong>More</strong>'))
    assert.deepEqual(current.match(/<li>.*?<\/li>/g), ['<li>A &lt; B</li>', '<li>C &amp; D</li>', '<li>&lt;img&gt;</li>'])
    assert.ok(older.includes('<li>A &amp; B</li>'))
    if (locale === 'en') assert.ok(older.includes('<summary>1 more improvement</summary>'))
    assert.doesNotMatch(older, /data-board="changelog\.latest-badge"|[ \t]+$/m)
  }
})

test('changelog omits date when neither body nor git tag has one (never fabricates)', () => {
  const parsed = parseReleaseNote('v9.9.9', '# Nomi v9.9.9 — Test release\n\n## 修复\n\n- **测试**：只测无日期情况。\n', '')
  assert.equal(parsed.date, '')
})

test('pricing page links to the cost calculator in both locales without hardcoded prices', () => {
  const zhPricing = renderPricingPage('zh-CN', runtimeFacts)
  const enPricing = renderPricingPage('en', runtimeFacts)
  assert.ok(zhPricing.includes('href="/tools/ai-video-cost-calculator"'))
  assert.ok(enPricing.includes('href="/en/tools/ai-video-cost-calculator"'))
})
