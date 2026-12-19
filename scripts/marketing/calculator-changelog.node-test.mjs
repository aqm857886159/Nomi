import assert from 'node:assert/strict'
import './alternatives.node-test.mjs' // 对比页的测试挂在已进 check:site 的这一份上（check-site.mjs 在 marketing/ 之外）
import test from 'node:test'
import { renderCalculatorPage } from './calculator-page.mjs'
import { loadReleaseEntries, parseReleaseNote, renderChangelogPage } from './changelog-page.mjs'
import { shared } from './content.mjs'
import {
  ALL_PRICING_ROWS,
  CALCULATOR_CATALOG,
  CALCULATOR_DEFAULT_STATE,
  CALCULATOR_MUSIC_TRACKS,
  PRICE_CHECKED,
  buildCalculatorCatalog,
  computeCalculatorEstimate,
  parseUsdRate,
  renderPriceCalculator,
} from './prices.mjs'
import { renderPricingPage } from './pricing-page.mjs'

const runtimeFacts = Object.freeze({ ...shared, version: '0.25.0' })
const rateOf = (id) => {
  const row = ALL_PRICING_ROWS.find((item) => item.id === id)
  assert.ok(row, `pricing row ${id} exists in prices.mjs`)
  return parseUsdRate(row.apimart)
}

test('calculator video options dynamically mirror every unit===second row in prices.mjs', () => {
  const expectedIds = ALL_PRICING_ROWS.filter((row) => row.unit === 'second').map((row) => row.id)
  assert.deepEqual(
    CALCULATOR_CATALOG.videos.map((v) => v.id),
    expectedIds,
  )
  assert.equal(CALCULATOR_CATALOG.videos.length, 8)
})

test('calculator arithmetic case 1: default 60s product video matches formula from prices.mjs', () => {
  const est = computeCalculatorEstimate(CALCULATOR_DEFAULT_STATE)
  const expectedVideo = 12 * 5 * 2 * rateOf('kling-3-720p')
  const expectedImage = 12 * 2 * rateOf('nano-banana-pro-2k')
  const expectedMusic = CALCULATOR_MUSIC_TRACKS * rateOf('suno-v6-music')
  const expectedTotal = expectedVideo + expectedImage + expectedMusic
  const expectedPerSecond = expectedTotal / (12 * 5)

  assert.equal(est.formatted.videoCost, `$${expectedVideo.toFixed(2)}`)
  assert.equal(est.formatted.imageCost, `$${expectedImage.toFixed(2)}`)
  assert.equal(est.formatted.musicCost, `$${expectedMusic.toFixed(2)}`)
  assert.equal(est.formatted.total, `$${expectedTotal.toFixed(2)}`)
  assert.equal(est.formatted.perSecond, `$${expectedPerSecond.toFixed(2)}`)

  for (const locale of ['zh-CN', 'en']) {
    const html = renderCalculatorPage(locale, runtimeFacts)
    assert.ok(html.includes(est.formatted.total), `${locale} static HTML renders default total`)
    assert.ok(html.includes(est.formatted.perSecond), `${locale} static HTML renders per-second rate`)
    assert.ok(html.includes(PRICE_CHECKED), `${locale} static HTML includes PRICE_CHECKED`)
    assert.ok(html.includes('<nav class="crumbs"'), `${locale} calculator keeps breadcrumbs`)
    assert.ok(!html.includes('class="eyebrow"'), `${locale} calculator omits duplicate eyebrow`)
    const footerHtml = /<footer class="footer"[\s\S]*?<\/footer>/.exec(html)?.[0] ?? ''
    assert.ok(!footerHtml.includes('Nomi/releases"'), `${locale} footer omits duplicate GitHub Releases link`)
  }
})

test('calculator arithmetic case 2: Seedance 2.5 at 10s per shot matches prices.mjs', () => {
  const est = computeCalculatorEstimate({
    ...CALCULATOR_DEFAULT_STATE,
    preset: 'custom',
    secs: 10,
    video: 'seedance-2-5-720p',
  })
  const expectedVideo = 12 * 10 * 2 * rateOf('seedance-2-5-720p')
  const expectedImage = 12 * 2 * rateOf('nano-banana-pro-2k')
  const expectedMusic = CALCULATOR_MUSIC_TRACKS * rateOf('suno-v6-music')
  const expectedTotal = expectedVideo + expectedImage + expectedMusic

  assert.equal(est.seconds, 120)
  assert.equal(est.formatted.videoCost, `$${expectedVideo.toFixed(2)}`)
  assert.equal(est.formatted.total, `$${expectedTotal.toFixed(2)}`)
  assert.equal(est.formatted.perSecond, `$${(expectedTotal / 120).toFixed(2)}`)
})

test('calculator arithmetic case 3: no keyframes and no music computes video-only cost', () => {
  const est = computeCalculatorEstimate({
    ...CALCULATOR_DEFAULT_STATE,
    image: 'none',
    music: false,
  })
  const expectedVideo = 12 * 5 * 2 * rateOf('kling-3-720p')
  assert.equal(est.image, null)
  assert.equal(est.music, null)
  assert.equal(est.imageCost, 0)
  assert.equal(est.musicCost, 0)
  assert.equal(est.formatted.total, `$${expectedVideo.toFixed(2)}`)
  assert.equal(est.formatted.perSecond, `$${(expectedVideo / 60).toFixed(2)}`)
})

test('counterexample: removing a model from prices.mjs removes it from the calculator instead of showing 0', () => {
  const removedId = 'seedance-2-5-720p'
  const reducedRows = ALL_PRICING_ROWS.filter((row) => row.id !== removedId)
  const reducedCatalog = buildCalculatorCatalog(reducedRows)
  assert.ok(!reducedCatalog.videos.some((v) => v.id === removedId), 'deleted model disappears from catalog')
  const html = renderPriceCalculator('zh-CN', { catalog: reducedCatalog })
  assert.ok(!html.includes(`data-calc-video="${removedId}"`), 'deleted model disappears from rendered HTML')
  assert.ok(!html.includes('Seedance 2.5'), 'deleted model label disappears from rendered HTML')
  assert.throws(
    () => computeCalculatorEstimate({ ...CALCULATOR_DEFAULT_STATE, video: removedId }, reducedCatalog),
    /Unknown calculator video model/,
    'deleted model never silently computes 0',
  )
})

test('changelog loads official releases only, computes counts dynamically, and separates zh/en properly', () => {
  const entries = loadReleaseEntries()
  assert.equal(entries.length, 37)
  assert.equal(entries[0].version, 'v0.25.0')
  assert.equal(entries[0].latest, true)
  assert.ok(entries.every((e) => !e.version.includes('rule-health')))
  assert.ok(entries.every((e) => /^v\d+\.\d+\.\d+$/.test(e.version)))

  const zhHtml = renderChangelogPage('zh-CN', runtimeFacts, { entries })
  assert.ok(zhHtml.includes('<nav class="crumbs"'), 'zh changelog keeps breadcrumbs')
  assert.ok(!zhHtml.includes('class="eyebrow"'), 'zh changelog omits duplicate eyebrow')
  assert.ok(!zhHtml.includes(`共 ${entries.length} 个版本`), 'zh changelog omits redundant total count line')
  assert.ok(zhHtml.includes('最新'))
  assert.ok(zhHtml.includes(`更早 ${entries.length - 8} 个版本`))
  assert.ok(zhHtml.includes('/blob/main/docs/release-notes/v0.25.0.md'))
  assert.ok(zhHtml.includes('/releases/tag/v0.25.0'))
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
  assert.equal((enHtml.match(/class="cl-card"/g) || []).length, enEntriesWithEnglish.length)
  assert.equal((enHtml.match(/class="cl-archive-row"/g) || []).length, entries.length - enEntriesWithEnglish.length)
  const enFooter = /<footer class="footer"[\s\S]*?<\/footer>/.exec(enHtml)?.[0] ?? ''
  assert.ok(enFooter.includes('href="/en/changelog"'), 'en footer links to /en/changelog')
  assert.ok(!enFooter.includes('Release notes') && !enFooter.includes('Nomi/releases"'), 'en footer has single home for changelog')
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
