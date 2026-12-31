import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { calculatorClientJs, renderCalculatorPage } from './calculator-page.mjs'
import { loadReleaseEntries, parseReleaseNote, renderChangelogPage } from './changelog-page.mjs'
import { shared } from './content.mjs'
import {
  CALCULATOR_CATALOG,
  CALCULATOR_CHECKED,
  CALCULATOR_DEFAULT_STATE,
  PRICE_CHECKED,
  SNAPSHOT_CALCULATOR_ROWS,
  buildCalculatorCatalog,
  computeCalculatorEstimate,
  parseUsdRate,
  renderPriceCalculator,
} from './prices.mjs'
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
  assert.ok(row, `pricing row ${id} exists in SNAPSHOT_CALCULATOR_ROWS`)
  return parseUsdRate(row.apimart)
}

test('calculator video options dynamically mirror every unit===second row in SNAPSHOT_CALCULATOR_ROWS', () => {
  const expectedIds = SNAPSHOT_CALCULATOR_ROWS.filter((row) => row.unit === 'second').map((row) => row.id)
  assert.deepEqual(
    CALCULATOR_CATALOG.videos.map((v) => v.id),
    expectedIds,
  )
  assert.equal(CALCULATOR_CATALOG.videos.length, 13)
})

test('calculator arithmetic case 1: default 30s ad matches formula from priceSnapshot.json with a single date on the page', () => {
  const est = computeCalculatorEstimate(CALCULATOR_DEFAULT_STATE)
  const expectedVideo = 6 * 5 * 2 * rateOf('kling-3-720p')
  const expectedImage = 6 * 2 * rateOf('seedream-5-5-2k')
  const expectedTotal = expectedVideo + expectedImage
  const expectedPerSecond = expectedTotal / (6 * 5)

  assert.equal(est.formatted.videoCost, `$${expectedVideo.toFixed(2)}`)
  assert.equal(est.formatted.imageCost, `$${expectedImage.toFixed(2)}`)
  assert.equal(est.formatted.total, `$${expectedTotal.toFixed(2)}`)
  assert.equal(est.formatted.perSecond, `$${expectedPerSecond.toFixed(2)}`)

  for (const locale of ['zh-CN', 'en']) {
    const html = renderCalculatorPage(locale, runtimeFacts)
    assert.ok(html.includes(est.formatted.total), `${locale} static HTML renders default total`)
    assert.ok(html.includes(est.formatted.perSecond), `${locale} static HTML renders per-second rate`)
    assert.ok(html.includes(CALCULATOR_CHECKED), `${locale} static HTML includes CALCULATOR_CHECKED`)
    assert.ok(!html.includes(PRICE_CHECKED), `${locale} calculator page carries only one date (no stale ${PRICE_CHECKED})`)
    assert.ok(!html.includes('priceSnapshot.json'), `${locale} calculator page hides internal filename`)
    assert.ok(html.includes('<nav class="crumbs"'), `${locale} calculator keeps breadcrumbs`)
    assert.ok(!html.includes('class="eyebrow"'), `${locale} calculator omits duplicate eyebrow`)
    const footerHtml = /<footer class="footer"[\s\S]*?<\/footer>/.exec(html)?.[0] ?? ''
    assert.ok(!footerHtml.includes('Nomi/releases"'), `${locale} footer omits duplicate GitHub Releases link`)
  }
})

test('calculator arithmetic case 2: Seedance 2.5 at 10s per shot matches priceSnapshot.json', () => {
  const est = computeCalculatorEstimate({
    ...CALCULATOR_DEFAULT_STATE,
    preset: 'custom',
    shots: 12,
    secs: 10,
    video: 'seedance-2-5-720p',
    image: 'nano-banana-pro-2k',
  })
  const expectedVideo = 12 * 10 * 2 * rateOf('seedance-2-5-720p')
  const expectedImage = 12 * 2 * rateOf('nano-banana-pro-2k')
  const expectedTotal = expectedVideo + expectedImage

  assert.equal(est.seconds, 120)
  assert.equal(est.formatted.videoCost, `$${expectedVideo.toFixed(2)}`)
  assert.equal(est.formatted.total, `$${expectedTotal.toFixed(2)}`)
  assert.equal(est.formatted.perSecond, `$${(expectedTotal / 120).toFixed(2)}`)
})

test('calculator arithmetic case 3: no keyframes computes video-only cost', () => {
  const est = computeCalculatorEstimate({
    ...CALCULATOR_DEFAULT_STATE,
    image: 'none',
    music: false,
  })
  const expectedVideo = 6 * 5 * 2 * rateOf('kling-3-720p')
  assert.equal(est.image, null)
  assert.equal(est.music, null)
  assert.equal(est.imageCost, 0)
  assert.equal(est.musicCost, 0)
  assert.equal(est.formatted.total, `$${expectedVideo.toFixed(2)}`)
  assert.equal(est.formatted.perSecond, `$${(expectedVideo / 30).toFixed(2)}`)
})

test('counterexample: removing a model from SNAPSHOT_CALCULATOR_ROWS removes it from the calculator instead of showing 0', () => {
  const removedId = 'seedance-2-5-720p'
  const reducedRows = SNAPSHOT_CALCULATOR_ROWS.filter((row) => row.id !== removedId)
  const reducedCatalog = buildCalculatorCatalog(reducedRows)
  assert.ok(!reducedCatalog.videos.some((v) => v.id === removedId), 'deleted model disappears from catalog')
  const html = renderPriceCalculator('zh-CN', { catalog: reducedCatalog })
  assert.ok(!html.includes(`data-calc-video="${removedId}"`), 'deleted model disappears from rendered HTML')
  assert.throws(
    () => computeCalculatorEstimate({ ...CALCULATOR_DEFAULT_STATE, video: removedId }, reducedCatalog),
    /Unknown calculator video model/,
    'deleted model never silently computes 0',
  )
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
  assert.equal((enHtml.match(/class="cl-card"/g) || []).length, enEntriesWithEnglish.length)
  assert.equal((enHtml.match(/class="cl-archive-row"/g) || []).length, entries.length - enEntriesWithEnglish.length)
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
    const [current, older] = html.match(/<article class="cl-card"[\s\S]*?<\/article>/g)
    assert.doesNotMatch(current, /\[object Object\]/)
    assert.ok(current.includes(`<summary>${total}</summary>`))
    assert.ok(current.includes(`<span class="cl-point-head">${heading}</span>`))
    assert.ok(current.includes('<span class="cl-point-head">More</span>'))
    assert.deepEqual(current.match(/<li>.*?<\/li>/g), ['<li>A &lt; B</li>', '<li>C &amp; D</li>', '<li>&lt;img&gt;</li>'])
    assert.ok(older.includes('<li>A &amp; B</li>'))
    if (locale === 'en') assert.ok(older.includes('<summary>1 more improvement</summary>'))
    assert.doesNotMatch(older, /class="cl-badge"|[ \t]+$/m)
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

test('calculator uses the model durations across presets, model switches and large projects', () => {
  const dom = new JSDOM(renderPriceCalculator('en'), { runScripts: 'outside-only' })
  const doc = dom.window.document
  dom.window.eval(calculatorClientJs('en'))
  const click = selector => doc.querySelector(selector).click()
  click('[data-calc-video="veo3-1-fast-silent"]')
  assert.deepEqual([...doc.querySelectorAll('[data-calc-secs]')].map(b => b.dataset.calcSecs), ['4','6','8'])
  click('[data-calc-secs="8"]')
  assert.match(doc.querySelector('[data-calc-lines]').textContent, /8s/)
  click('[data-calc-preset="p30"]')
  assert.match(doc.querySelector('[data-calc-lines]').textContent, /4s/)
  assert.equal(doc.querySelector('[data-calc-preset="custom"]').getAttribute('aria-pressed'), 'true')
  for (let i = 6; i < 125; i++) click('[data-calc-plus]')
  assert.equal(doc.querySelector('[data-calc-shots]').textContent, '125')
  const estimate = computeCalculatorEstimate({ ...CALCULATOR_DEFAULT_STATE, shots: 125, video: 'veo3-1-fast-silent' })
  assert.equal(estimate.shots, 125)
  assert.equal(estimate.secs, 4)
  assert.equal(doc.querySelector('[data-calc-total]').textContent, estimate.formatted.total)
  dom.window.close()
})

test('calculator rejects invalid project counts instead of rounding or clamping', () => {
  for (const shots of [0, -1, 1.2, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, true]) {
    assert.throws(() => computeCalculatorEstimate({ ...CALCULATOR_DEFAULT_STATE, shots }), /Invalid calculator/)
  }
})
