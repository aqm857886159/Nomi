import assert from 'node:assert/strict'
import test from 'node:test'
import { findPriceMentions, pageText, priceBlockProblems, launchBlockProblems } from './check-site-pricing.mjs'
import {
  ALL_PRICING_ROWS,
  CALCULATOR_CHECKED,
  CALCULATOR_ESTIMATE_NOTES,
  PRICE_CHECKED,
  PRICE_EXAMPLES,
  estimateVideo10s1080p,
  renderAdCostBreakdown,
  renderModelDetailPriceTable,
  renderPriceCalculator as renderCalculator,
  renderPriceExamples,
  renderPriceTable as renderTable,
} from './marketing/prices.mjs'
import { readRelative, repoRoot, withoutBreakMarks } from './marketing/html-scan.mjs'

// 只管断行的记号不算字：比的是读者念到的那句话
const renderPriceCalculator = (...args) => withoutBreakMarks(renderCalculator(...args))
const renderPriceTable = (...args) => withoutBreakMarks(renderTable(...args))

const rules = (text) => findPriceMentions(text).map((mention) => mention.rule)

test('red: a currency symbol next to a number is a price', () => {
  for (const text of ['每张 ¥99 起', 'Only $5 per clip', '售价￥ 20', 'costs 100￥', '€3 a month', 'about £12']) {
    assert.ok(rules(text).includes('currency-next-to-number'), text)
  }
})

test('red: a number followed by 元 / 美元 / 积分 / credits is a price', () => {
  for (const text of ['99 元起', '9.9 美元', '一次 100 积分', '10 credits per run', '1 credit', '5元每次']) {
    assert.ok(rules(text).includes('number-with-price-unit'), text)
  }
})

test('red: per-unit billing wording is a price even without a number', () => {
  for (const text of ['按秒计费', '按次收费', '每张计费', '每次付费', 'The model is billed per second of video', 'charged per image', 'priced per generation', 'per image billing applies', 'per second pricing']) {
    assert.ok(rules(text).includes('billed-per-unit'), text)
  }
})

test('green: sentences that only talk about price-tag text drawn inside an image are not prices', () => {
  const sentences = [
    '价格、招牌、标语这类要出现在图里的文字，Meta 说这版渲染准确度更高。',
    '带清楚文字的海报、价签、招牌类素材。',
    '价格、标语这些要出现的文字，具体数字和文案直接写出来，别让模型自己编。',
    '海报上方留白写「秋季新品 · 全场 8 折」，字体简洁清晰可读。',
    'for baked-in text like prices, signage or taglines, Meta says rendering accuracy is stronger in this version.',
    'Posters, price tags or signage-style assets that need legible in-image text.',
    'Leave space at the top for the headline "Autumn Arrivals - 20% Off", clean and legible type.',
  ]
  for (const sentence of sentences) assert.deepEqual(findPriceMentions(sentence), [], sentence)
})

test('green: timing, counts and idioms that happen to contain unit-like words are not prices', () => {
  const sentences = [
    'As fast as 4 seconds per image: latency is dramatically reduced.',
    '时长按秒数字符串传：范围是 4–12 秒，不填默认 5 秒。',
    '时间轴可以按秒分段写，官方文档认这种写法。',
    '写一两个词效果会打折扣。',
    '多图合成时给每张图一个角色。',
    '每张参考图对应哪个元素要写清楚：最多 7 张参考图或参考视频。',
    '最多 5 个元素，3 元素也行，10 元数据字段，2 元宇宙场景。',
    'a 3 creditable reference and 2 credited authors',
  ]
  for (const sentence of sentences) assert.deepEqual(findPriceMentions(sentence), [], sentence)
})

test('a verbatim prompt block may contain a price the image model should draw; the same text in prose may not', () => {
  const promptBlock = '<main><pre class="prompt-text" id="p1">Launch poster, Price: &quot;$280&quot; Primary CTA</pre></main>'
  assert.deepEqual(findPriceMentions(pageText(promptBlock)), [])
  const prose = '<main><p>Launch poster, Price: $280 Primary CTA</p></main>'
  assert.ok(findPriceMentions(pageText(prose)).length >= 1)
})

test('red: 标题里夹着断行记号，报价照样认得出来', () => {
  assert.ok(findPriceMentions(pageText('<main><h2>视频<wbr>按<wbr>秒<wbr>计费</h2></main>')).length >= 1)
})

test('titles and meta descriptions are scanned too, scripts and JSON-LD are not', () => {
  const html = '<html><head><title>Kling 3.0 from $9 a month</title><meta name="description" content="99 元起" /><script type="application/ld+json">{"price":"$5"}</script></head><body><p>ok</p><script>var cost = "$5"</script></body></html>'
  const found = findPriceMentions(pageText(html)).map((mention) => mention.match)
  assert.ok(found.includes('$9'), JSON.stringify(found))
  assert.ok(found.includes('99 元'), JSON.stringify(found))
  assert.ok(!found.includes('$5'), 'code and JSON-LD are not page text')
})

// D-1207-site-style-a：价格只有一个家（prices.mjs 的 renderPriceTable）。块内合格的金额放行，块外照旧拦。
const page = (main) => `<html><head><title>Nomi</title></head><body><main>${main}</main></body></html>`

test('the one price table renders clean in both locales and its amounts are not page-text offenders', () => {
  for (const locale of ['zh-CN', 'en']) {
    const html = page(`<p>官方价与 APIMart 价对照</p>${renderPriceTable(locale)}`)
    assert.deepEqual(priceBlockProblems(html), [], locale)
    assert.deepEqual(findPriceMentions(pageText(html)), [], locale)
  }
})

test('red: the same amounts written outside the price table are still prices', () => {
  const html = page(`${renderPriceTable('zh-CN')}<p>可灵 3.0 只要 $0.0672 / 秒</p>`)
  assert.deepEqual(priceBlockProblems(html), [])
  assert.ok(findPriceMentions(pageText(html)).some((mention) => mention.match.includes('$0')), 'prose price outside the block stays red')
})

test('red: a price table with a stale date, no note or an amount not in PRICE_ROWS', () => {
  const table = renderPriceTable('en')
  const stale = table.replace(`data-checked="${PRICE_CHECKED}"`, 'data-checked="2026-01-01"')
  assert.ok(priceBlockProblems(page(stale)).some((problem) => problem.includes('2026-01-01')))
  // 2026-12-20：「预估」标在金额列名上、日期写一次；不再逐块要整句说明。
  const noEstimate = table.replace('APIMart price (est.)', 'APIMart price')
  assert.ok(priceBlockProblems(page(noEstimate)).some((problem) => problem.includes('预估')))
  const noDate = table.replace(`APIMart pricing page · ${PRICE_CHECKED}`, 'APIMart pricing page')
  assert.ok(priceBlockProblems(page(noDate)).some((problem) => problem.includes('核对日期')))
  const madeUp = table.replace('$0.0672', '$9.99')
  assert.ok(priceBlockProblems(page(madeUp)).some((problem) => problem.includes('$9.99')))
})

test('red: a hand-written block that only borrows the data attribute but changes the structure is not stripped', () => {
  const fake = `<div data-price-table data-checked="${PRICE_CHECKED}"><p>Kling $0.0672 / sec</p></div>`
  assert.ok(findPriceMentions(pageText(page(fake))).length >= 1)
})

test('green: the price calculator block renders clean in both locales and its amounts are not page-text offenders', () => {
  for (const locale of ['zh-CN', 'en']) {
    const html = page(renderPriceCalculator(locale))
    assert.deepEqual(priceBlockProblems(html), [], locale)
    assert.deepEqual(findPriceMentions(pageText(html)), [], locale)
  }
})

test('red: a price calculator block with stale date, missing disclaimer, or fabricated $9.99 fails', () => {
  const calc = renderPriceCalculator('zh-CN')
  const stale = calc.replace(`data-checked="${CALCULATOR_CHECKED}"`, 'data-checked="2026-01-01"')
  assert.ok(priceBlockProblems(page(stale)).some((problem) => problem.includes('2026-01-01')))
  const noDisclaimer = calc.replace(CALCULATOR_ESTIMATE_NOTES['zh-CN'], '')
  assert.ok(priceBlockProblems(page(noDisclaimer)).some((problem) => problem.includes('声明')))
  const fabricated = calc.replace('$0.0672', '$9.99')
  assert.ok(priceBlockProblems(page(fabricated)).some((problem) => problem.includes('$9.99')))
})

test('red: a hand-written section borrowing data-price-calculator without calculator structure is not stripped', () => {
  const fake = `<section data-price-calculator data-checked="${CALCULATOR_CHECKED}"><p>Estimate $9.99</p></section>`
  assert.ok(findPriceMentions(pageText(page(fake))).length >= 1)
})

test('red: amounts outside the price calculator block still fail', () => {
  const html = page(`${renderPriceCalculator('zh-CN')}<p>默认 60 秒片只要 $10.79</p>`)
  assert.deepEqual(priceBlockProblems(html), [])
  assert.ok(findPriceMentions(pageText(html)).some((mention) => mention.match.includes('$1')))
})

test('green: model detail price table and hero 10s 1080P estimate block pass when derived from prices.mjs', () => {
  const est = estimateVideo10s1080p('happywan')
  assert.equal(est?.formatted, '$1.71')
  for (const locale of ['zh-CN', 'en']) {
    const hero = `<section data-model-hero-price data-checked="${PRICE_CHECKED}"><div data-hero-price-stat><span>${est.formatted}</span><span>${locale === 'zh-CN' ? '10 秒 1080P 预估' : '10 s · 1080p, estimated'}</span></div></section>`
    const table = renderModelDetailPriceTable('happywan', locale)
    const html = page(`${hero}${table}`)
    assert.deepEqual(priceBlockProblems(html), [], locale)
    assert.deepEqual(findPriceMentions(pageText(html)), [], locale)
  }
})

test('red: model detail price block fails on stale date, missing estimate note, or fabricated $99.99', () => {
  const table = renderModelDetailPriceTable('happywan', 'zh-CN')
  assert.ok(priceBlockProblems(page(table.replace(`data-checked="${PRICE_CHECKED}"`, 'data-checked="2026-01-01"'))).some((p) => p.includes('2026-01-01')))
  assert.ok(priceBlockProblems(page(table.replace('预估', '扣费'))).some((p) => p.includes('预估') || p.includes('核对')))
  const hero = `<section data-model-hero-price data-checked="${PRICE_CHECKED}"><div data-hero-price-stat><span>$1.71</span><span>10 秒 1080P</span></div></section>`
  assert.ok(priceBlockProblems(page(hero)).some((p) => p.includes('预估')), 'hero price without 预估 label turns red')
  assert.ok(priceBlockProblems(page(table.replace('$1.71', '$99.99'))).some((p) => p.includes('$99.99')))
})

test('red: single-decimal price amounts like $0.1 fail check-site-pricing; vidu-q3 and suno-v6 render two decimals', () => {
  const viduTable = renderModelDetailPriceTable('vidu-q3', 'zh-CN')
  assert.ok(viduTable.includes('$0.10'), 'Vidu Q3 1080P rate must render as $0.10')
  assert.ok(!/\$0\.1(?!\d)/.test(viduTable), 'Vidu Q3 price table must not contain $0.1')
  assert.deepEqual(priceBlockProblems(page(viduTable)), [])

  const sunoTable = renderModelDetailPriceTable('suno-v6', 'zh-CN')
  assert.ok(sunoTable.includes('$0.10'), 'Suno V6 Max/stems rate must render as $0.10')
  assert.ok(!/\$0\.1(?!\d)/.test(sunoTable), 'Suno V6 price table must not contain $0.1')
  assert.deepEqual(priceBlockProblems(page(sunoTable)), [])

  const tamperedOneDecimal = viduTable.replace('$0.10', '$0.1')
  assert.ok(
    priceBlockProblems(page(tamperedOneDecimal)).some((p) => p.includes('$0.1') && p.includes('小数')),
    'single-decimal $0.1 in a price block must turn check-site-pricing red',
  )
})

test('green & red: minimax-h3 keeps APIMart USD table at 15s and checks Metaso credits block date, amounts, and decimals', () => {
  for (const locale of ['zh-CN', 'en']) {
    const table = renderModelDetailPriceTable('minimax-h3', locale)
    assert.ok(table.includes('$0.86') && table.includes('$1.37'))
    assert.ok(!table.includes('$1.71') && !table.includes('$2.74'))
    assert.ok(table.includes('data-vendor-price-table="metaso"'))
    const html = page(table)
    assert.deepEqual(priceBlockProblems(html), [], locale)
    assert.deepEqual(findPriceMentions(pageText(html)), [], locale)
  }

  const zhTable = renderModelDetailPriceTable('minimax-h3', 'zh-CN')
  assert.ok(
    priceBlockProblems(page(zhTable.replace('6.82\u00a0点', '99.99\u00a0点'))).some((p) => p.includes('99.99')),
    'tampered Metaso amount must turn check-site-pricing red',
  )
  assert.ok(
    priceBlockProblems(page(zhTable.replace('6.82\u00a0点', '6.8\u00a0点'))).some((p) => p.includes('6.8') && p.includes('小数')),
    'single-decimal Metaso amount must turn check-site-pricing red',
  )
  assert.ok(
    priceBlockProblems(page(zhTable.replace('data-vendor-price-table="metaso" data-checked="2026-12-15"', 'data-vendor-price-table="metaso" data-checked="2026-01-01"'))).some((p) => p.includes('2026-01-01')),
    'stale Metaso checkedAt date must turn check-site-pricing red',
  )
})

test('Metaso tables use the model duration, price and billing rule in both languages', () => {
  for (const locale of ['zh-CN', 'en']) {
    for (const [slug, range, rate, total] of [
      ['happywan', '2–45', '51.01', '2295.45'],
      ['seedance-2-0-mini', '4–15', '25.50', '382.50'],
      ['seedance-2-0-fast', '4–15', '103.32', '1549.80'],
      ['seedance-2-0', '4–15', '871.48', '13072.20'],
      ['seedance-2-5', '4–30', '645.28', '19358.40'],
    ]) {
      const table = renderModelDetailPriceTable(slug, locale)
      const block = [...table.matchAll(/<details [^>]*data-price-model="([^"]+)"[^>]*>[\s\S]*?<\/details>/g)]
        .find(match => match[1] === slug)?.[0]
      assert.ok(block?.includes(range) && block.includes(rate) && block.includes(total), slug)
      assert.doesNotMatch(block, /双倍|2×|\$/)
      if (range === '4–15') assert.doesNotMatch(block, /30 (秒|s)/)
      assert.deepEqual(priceBlockProblems(page(table)), [], slug)
      assert.ok(priceBlockProblems(page(table.replace(total, '6.82'))).length > 0)
      assert.ok(priceBlockProblems(page(table.replace(range, '4–30（双倍）'))).length > 0)
    }
    const family = renderModelDetailPriceTable('seedance-2-0', locale)
    assert.match(family, /Seedance 2\.0 Mini/)
    assert.match(family, /Seedance 2\.0 Fast/)
  }
})

test('green: the price table is clean with only the column mark and one source line (no long disclaimer sentence)', () => {
  for (const locale of ['zh-CN', 'en']) {
    const table = renderPriceTable(locale)
    assert.deepEqual(priceBlockProblems(page(table)), [], locale)
    assert.equal((table.match(new RegExp(PRICE_CHECKED, 'g')) ?? []).length, 2, `${locale}: 日期只在 data-checked 与出处一行各出现一次`)
  }
})

test('价格页的片型预估：现算的数放行，改过的数、块外的数都拦下', () => {
  const page = (body) => `<html><head><title>x</title></head><body>${body}</body></html>`
  for (const locale of ['zh-CN', 'en', 'ja']) {
    const block = renderPriceExamples(locale)
    assert.deepEqual(priceBlockProblems(page(block)), [])
    assert.deepEqual(findPriceMentions(pageText(page(block))), [])
    const amount = /\$\d+\.\d{2}/.exec(block)[0]
    assert.equal(priceBlockProblems(page(block.replace(amount, '$0.01'))).length, 1)
    assert.ok(findPriceMentions(pageText(page(`${block}<p>${amount}</p>`))).length > 0)
  }
})

// 目标：来价格页的人先看到「拍一条大概多少钱」和三个数，往下只有一张单价表。读的是生成好的页面：
// 标题删了、第二张表加回来、页面空了或整页被拦下，这条都红。
test('价格页先答「拍一条大概多少钱」，单价只有一张表（中英日）', () => {
  for (const [file, heading] of [
    ['pricing.html', '拍一条大概多少钱'],
    ['en/pricing.html', 'What one video costs'],
    ['ja/pricing.html', '1本作るといくら？'],
  ]) {
    const html = readRelative(repoRoot, `marketing/${file}`)
    const at = html.indexOf(`<h2>${heading}</h2>`)
    assert.equal(at, html.indexOf('<h2'), `${file}: 第一个小标题应是「${heading}」`)
    assert.ok(at > 0, `${file}: 缺「${heading}」`)
    const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/g)]
    assert.equal(tables.length, 1, `${file}: 单价表应只有一张，实际 ${tables.length} 张`)
    const answer = html.slice(at, tables[0].index)
    for (const { total } of PRICE_EXAMPLES) assert.ok(answer.includes(`<strong class="price-total t-big">${total}</strong>`), `${file}: 表前缺片型预估 ${total}`)
    assert.equal(tables[0][0].match(/class="price-apimart"/g)?.length, ALL_PRICING_ROWS.length, `${file}: 单价表行数不对`)
  }
})

test('30s ad cost breakdown shares single source with calculator, hides internal filenames, and rejects stale date or fabricated amounts', () => {
  for (const locale of ['zh-CN', 'en']) {
    const block = renderAdCostBreakdown(locale)
    const html = page(block)
    assert.deepEqual(priceBlockProblems(html), [], locale)
    assert.deepEqual(findPriceMentions(pageText(html)), [], locale)
    assert.ok(block.includes(CALCULATOR_CHECKED), `${locale}: includes unified snapshot date`)
    assert.ok(!block.includes('priceSnapshot.json') && !block.includes('仓内') && !block.includes('快照'), `${locale}: hides internal snapshot terms`)
    assert.ok(
      priceBlockProblems(page(block.replace(`data-checked="${CALCULATOR_CHECKED}"`, 'data-checked="2026-01-01"'))).length > 0,
      `${locale}: stale snapshot date fails`,
    )
    const sampleAmount = /\$\d+\.\d{2}/.exec(block)[0]
    assert.ok(
      priceBlockProblems(page(block.replace(sampleAmount, '$99.99'))).some((p) => p.includes('$99.99')),
      `${locale}: fabricated amount fails`,
    )
  }
})

test('新上架页：金额或取价日和价目表对不上就红', () => {
  const pricing = { alpha: { checkedAt: '2026-10-01', rows: [{ apimart: '$0.08' }] } }
  const block = (amount, day) => `<section data-price-launch data-price-model="alpha" data-checked="${day}"><p>${amount}（2026-10-01 查）</p></section>`
  assert.deepEqual(launchBlockProblems(block('$0.08', '2026-10-01'), pricing), [])
  assert.equal(launchBlockProblems(block('$0.80', '2026-10-01'), pricing).length, 1)
  assert.equal(launchBlockProblems(block('$0.08', '2026-09-01'), pricing).length, 1)
})
