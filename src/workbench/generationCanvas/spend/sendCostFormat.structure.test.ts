import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import i18next from 'i18next'
import { readSource, readSourceComments } from '../../../../tests/setup/readTestInput'
import { toPosix } from '../../../../scripts/lib/repoPaths.mjs'
import { hasConvertedCredits, hasConvertedUsd, sumPricesByUnit, type PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { ROUGH_PRICE_BASES, type VendorPriceRough, type VendorPriceQuote } from '../../../../electron/shared/contracts/vendorPricePreview'
import { enGenerationCommon, zhGenerationCommon } from '../../../i18n/locales/generationCommon'
import { filmCosts, takeCost } from './filmCost'
import {
  priceOrUnknown,
  BUILTIN_USD_TO_CNY_DATE,
  BUILTIN_USD_TO_CNY_RATE,
  builtinExchangeRatePair,
  formatCreditValue,
  formatPriceAsOf,
  formatSendCostVendorName,
  publicEstimateCny,
  publicEstimateUsd,
  resolveSendCostUnit,
  resolveSendCostVendorLabel,
  printableQuote,
  printableRough,
  priceLinesText,
  priceTotalsText,
  sendCostRoughPrinted,
  sendCostUnitSwitchAria,
  sendCostRoughDescription,
  sendCostDescription,
  sendCostPillText,
  sendCostUnitOptions,
  sendCostUnknownDescription,
  sendCostUnknownPill,
  priceTotalsForDisplay,
} from './sendCostFormat'

const amount: VendorPriceQuote = {
  kind: 'estimate',
  origin: 'snapshot',
  asOf: '2026-12-14',
  unit: 'usd',
  credits: 2,
  usd: 0.2,
  creditsConversionAsOf: '2026-11-23',
  vendorName: 'APIMart',
  source: 'https://api.apimart.ai/api/pricing/model',
}

/** 带价目日期的悬停句 = 词典原句 + 日期那一句。 */
const dated = (locale: 'zh-CN' | 'en', text: string) => `${text} ${DICT[locale].asOf.replace('{{date}}', formatPriceAsOf('2026-12-14', locale))}`

/** 词典里的原文。逐字钉住在 scripts/check-i18n-no-cost-claims.mjs 的 COST_LABEL_EXACT（唯一一份登记），这里只从词典取。 */
const DICT = { 'zh-CN': zhGenerationCommon.composer.sendCost, en: enGenerationCommon.composer.sendCost } as const

describe('一条片子的预算行', () => {
  const usd = (value: number, over: Partial<VendorPriceQuote> = {}) => ({ vendorKey: 'apimart', price: { ...amount, usd: value, credits: value * 10, ...over } as VendorPriceQuote })
  const numbers = (lines: ReturnType<typeof priceLinesText>['lines'][number]) => lines.map((line) => Number(line.text.replace(/[^\d.]/g, '')))
  const zhT = (key: string, opts?: Record<string, unknown>) => {
    if (key === 'generationCommon.composer.sendCost.amount.credits') return DICT['zh-CN'].amount.credits.replace('{{value}}', String(opts?.value ?? ''))
    return key
  }

  it('几段印出来的数加起来正好是总数，整行一种单位', () => {
    // 0.0145、0.0145、0.0145 元各自取整是 0.01，直接加原数会印成 0.04。
    for (const unit of ['cny', 'usd', 'credits'] as const) {
      const { lines, total, atLeast } = priceLinesText([[usd(0.00216)], [usd(0.00216)], [usd(0.00216)], [usd(0.0726), usd(0.0726)]], 'zh-CN', unit, zhT)
      const sum = lines.flatMap(numbers).reduce((left, right) => left + right, 0)
      expect(numbers(total)[0]).toBeCloseTo(sum, 6)
      expect(new Set([...lines.flat(), ...total].map((part) => part.unit))).toEqual(new Set([unit]))
      expect(atLeast).toBe(false)
    }
  })

  it('有一段估不出：那段不印数，总数说「至少」', () => {
    expect(priceLinesText([[usd(0.2)], [{ vendorKey: 'apimart', price: null }]], 'zh-CN', 'cny', zhT)).toMatchObject({ lines: [[{ unit: 'cny' }], []], total: [{ unit: 'cny' }], atLeast: true })
    expect(priceLinesText([[], []], 'zh-CN', 'cny', zhT)).toEqual({ lines: [[], []], total: [], atLeast: false })
  })

  it('供应商实扣 0 是已知金额，未结算的零报价仍是未知', () => {
    const settled = takeCost({ id: 'done', type: 'video', url: 'nomi-local://done.mp4', createdAt: 1, settledCredits: 0 }, 'apimart')
    const { lines, total, atLeast } = priceLinesText([[settled], [usd(0.2)]], 'zh-CN', 'credits', zhT)
    expect(numbers(lines[0]!)).toEqual([0])
    expect(numbers(total)).toEqual([2])
    expect(atLeast).toBe(false)
    expect(priceTotalsForDisplay([usd(0)])).toMatchObject({ unknownCount: 1, subtotals: [] })
  })

  it('供应商自己的点数不换成钱，和美元分开写', () => {
    const own = { vendorKey: 'metaso', price: { ...amount, unit: 'credits', credits: 5, usd: undefined } as unknown as VendorPriceQuote }
    expect(priceLinesText([[usd(0.2), own]], 'zh-CN', 'cny', zhT).total.map((part) => part.unit)).toEqual(['cny', 'credits'])
  })
})

describe('两家的积分混在一句里：每一段写清是哪家', () => {
  // APIMart 与秘塔的 1 积分差两百倍，同名并排会被当成能相加。
  const apimartImage = { vendorKey: 'apimart', price: { ...amount, usd: 0.8, credits: 8, vendorName: 'APIMart' } as VendorPriceQuote }
  const metasoVideo = { vendorKey: 'metaso', price: { ...amount, unit: 'credits', credits: 3, usd: undefined, vendorName: '秘塔 AI' } as unknown as VendorPriceQuote }
  const init = async (locale: 'zh-CN' | 'en') => {
    const inst = i18next.createInstance()
    await inst.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    return inst.t.bind(inst)
  }

  it.each([['zh-CN', '秘塔 AI'], ['en', 'Metaso AI']] as const)('合计和预算行都带两家的名字（%s）', async (locale, metaso) => {
    const t = await init(locale)
    const w = words(locale)
    const apimart = `APIMart ${w.credits('8')}`
    const other = `${metaso} ${w.credits('3')}`
    expect(priceTotalsText(sumPricesByUnit([apimartImage, metasoVideo]), locale, 'credits', t).amount).toBe(`${w.about(apimart)} + ${other}`)
    const film = priceLinesText([[apimartImage], [metasoVideo]], locale, 'credits', t)
    expect([...film.lines.flat(), ...film.total].map((part) => part.text)).toEqual([apimart, other, apimart, other])
  })

  it('两家都已经出过、真扣了费的片子预算行也带名字', async () => {
    // 结果上只记着扣了多少，没记供应商叫什么；名字从卡上现在这份报价认。
    const t = await init('zh-CN')
    const w = words('zh-CN')
    const shot = (id: string, provider: string, settledCredits: number, card: PricedItem) => ({
      node: { id, result: { id, type: 'video', url: `nomi-local://${id}`, createdAt: 1, taskId: id, settledCredits, provenance: { provider } } },
      card,
    }) as unknown as Parameters<typeof filmCosts>[0][number]
    const costs = filmCosts([shot('a', 'apimart', 8, apimartImage), shot('b', 'metaso', 3, metasoVideo)])
    expect(priceLinesText(costs.map((cost) => cost.now), 'zh-CN', 'credits', t).total.map((part) => part.text))
      .toEqual([`APIMart ${w.credits('8')}`, `秘塔 AI ${w.credits('3')}`])
  })

  it('只有一种积分时不加名字', async () => {
    const t = await init('zh-CN')
    const w = words('zh-CN')
    expect(priceTotalsText(sumPricesByUnit([metasoVideo]), 'zh-CN', 'credits', t).amount).toBe(w.about(w.credits('3')))
    expect(priceTotalsText(sumPricesByUnit([apimartImage, metasoVideo]), 'zh-CN', 'cny', t).amount).not.toContain('秘塔')
  })

  it('换算那一段说不出是哪家时写美元，不编名字', async () => {
    const t = await init('zh-CN')
    const unnamed = { vendorKey: 'apimart', price: { ...amount, usd: 0.8, credits: 8, vendorName: undefined } as VendorPriceQuote }
    const said = priceTotalsText(sumPricesByUnit([unnamed, metasoVideo]), 'zh-CN', 'credits', t)
    expect(said.parts.map((part) => part.unit)).toEqual(['usd', 'credits'])
    expect(said.amount).not.toContain('秘塔')
  })
})

describe('印给人看的合计', () => {
  const rough = {
    kind: 'rough', mediaKind: 'image', basis: 'official-token', sourceReason: 'token', origin: 'snapshot', source: 'test',
    unit: 'usd', usd: 0.04, asOf: '2026-12-14',
  } as const satisfies VendorPriceRough
  const items = [{ vendorKey: 'apimart', price: { ...rough, kind: 'estimate', usd: 0.1 } }, { vendorKey: 'apimart', price: rough }] as const satisfies readonly PricedItem[]

  it('按用量结算的那份按粗估加进来；授权那条合计照旧不算它', () => {
    expect(priceTotalsForDisplay(items)).toMatchObject({ unknownCount: 0, subtotals: [{ usd: 0.14 }] })
    expect(sumPricesByUnit(items)).toMatchObject({ unknownCount: 1, subtotals: [{ usd: 0.1 }] })
  })

  it('真没有价目的才算估不出', () => {
    expect(priceTotalsForDisplay([{ vendorKey: 'apimart', price: null }])).toMatchObject({ subtotals: [], unknownCount: 1 })
  })
})

/** 键上那一句该是什么字：直接从词典拼（数带单位 → 「约 / 最多 / 至少」）。 */
const words = (locale: 'zh-CN' | 'en') => ({
  credits: (value: string) => DICT[locale].amount.credits.replace('{{value}}', value),
  about: (amount: string) => DICT[locale].amount.about.replace('{{amount}}', amount),
  atMost: (amount: string) => DICT[locale].amount.atMost.replace('{{amount}}', amount),
  atLeast: (amount: string) => DICT[locale].amount.atLeast.replace('{{amount}}', amount),
})

describe('一批的价钱：约多少', () => {
  const quote = (usd: number, kind: 'estimate' | 'lower-bound' = 'estimate'): VendorPriceQuote => ({ ...amount, kind, usd, credits: usd * 10 })
  const local = { kind: 'local', origin: 'local', source: 'comfy', unit: 'usd', usd: 0 } as const
  const said = async (locale: 'zh-CN' | 'en', prices: readonly (VendorPriceQuote | typeof local | null)[], unit: 'credits' | 'cny' = 'credits') => {
    const inst = i18next.createInstance()
    await inst.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    const t = inst.t.bind(inst)
    return priceOrUnknown(priceTotalsText(sumPricesByUnit(prices.map((price) => ({ vendorKey: 'apimart', price }))), locale, unit, t), t)
  }

  it('有数写「约」；有估不出或下限写「至少」；一个都估不出写「价未知」；全在本机跑不写钱', async () => {
    const zh = words('zh-CN')
    const en = words('en')
    expect(await said('zh-CN', [quote(0.09), quote(0.09), quote(0.09)])).toBe(zh.about(zh.credits('2.7')))
    expect(await said('zh-CN', [quote(0.09), null])).toBe(zh.atLeast(zh.credits('0.9')))
    expect(await said('zh-CN', [quote(0.09, 'lower-bound')], 'cny')).toBe(zh.atLeast('¥0.60'))
    expect(await said('zh-CN', [null, local])).toBe(DICT['zh-CN'].unknownPill)
    expect(await said('zh-CN', [local])).toBeNull()
    expect(await said('en', [quote(0.09)])).toBe(en.about(en.credits('0.9')))
    expect(await said('en', [quote(0.09), null])).toBe(en.atLeast(en.credits('0.9')))
  })
})

describe('rough display is isolated from confirmation prices', () => {
  const rough = {
    kind: 'rough', mediaKind: 'image', basis: 'official-token', sourceReason: 'token', origin: 'snapshot', source: 'test',
    unit: 'usd', usd: 0.2, credits: 2, creditsConversionAsOf: '2026-11-23', asOf: '2026-12-14',
  } as const satisfies VendorPriceRough
  async function initT(locale: 'zh-CN' | 'en') {
    const inst = i18next.createInstance()
    const generationCommon = locale === 'en' ? enGenerationCommon : zhGenerationCommon
    await inst.init({ lng: locale, resources: { [locale]: { translation: { generationCommon } } } })
    return inst.t.bind(inst)
  }
  it.each(['zh-CN', 'en'] as const)('%s shows each basis and a dated estimate in every available unit', async locale => {
    const t = await initT(locale)
    const dict = DICT[locale]
    const reasons = [dict.roughToken, dict.roughTier, dict.roughReserve, dict.roughDefaultImage, dict.roughInput, dict.roughFlag]
    for (const [i, basis] of ROUGH_PRICE_BASES.entries()) {
      const price = { ...rough, basis }
      expect(printableQuote(price)).toBeNull()
      expect(printableRough(price)).toBe(price)
      const options = sendCostUnitOptions(price, t, locale)
      expect(options.map(o => o.unit)).toEqual(['credits', 'cny', 'usd'])
      for (const { unit, formatted } of options) {
        const w = words(locale)
        const text = w.about(unit === 'credits' ? w.credits(formatted) : formatted)
        expect(sendCostRoughPrinted(price, locale, unit, t)).toEqual({ unit, text })
        expect(sendCostUnitSwitchAria(sendCostRoughPrinted(price, locale, unit, t), t)).toContain(text)
        const description = sendCostRoughDescription(price, t, locale, unit, 'Cloud')
        expect(description).not.toMatch(/视频|时长|秒|video|duration|seconds/i)
        expect(description).toContain(reasons[i])
        expect(description).toContain(text)
        expect(description).toContain('Cloud')
        expect(description).toContain(formatPriceAsOf(price.asOf, locale))
        expect(description).not.toContain('{{')
      }
    }
    const native: VendorPriceRough = { kind: 'rough', mediaKind: 'video', basis: 'flag-assumed', sourceReason: 'not-listed',
      origin: 'snapshot', source: 't', unit: 'credits', credits: 3, asOf: rough.asOf }
    expect(sendCostRoughPrinted(native, locale, 'usd', t)).toEqual({ text: words(locale).about(words(locale).credits('3')), unit: 'credits' })
    expect(sendCostUnitOptions(native, t, locale)).toEqual([])
  })
  it.each(['zh-CN', 'en'] as const)('%s explains image count and unspecified video duration separately', async locale => {
    const t = await initT(locale)
    const hover = (mediaKind: 'image' | 'video') => sendCostRoughDescription({
      ...rough, mediaKind, basis: 'auto-param-default', sourceReason: 'auto-param',
    }, t, locale, 'credits', 'APIMart')
    const image = hover('image')
    expect(image).toMatch(/张|per image/i)
    expect(image).not.toMatch(/视频|时长|秒|video|duration|seconds/i)
    const video = hover('video')
    expect(video).toMatch(/5 秒|5 seconds/)
    expect(video).not.toMatch(/张|per image/i)
    for (const text of [image, video]) {
      expect(text.match(/约|about|粗估|rough estimate/gi)).toHaveLength(1)
      expect(text).toContain('APIMart')
    }
  })
  it('rejects damaged amounts, missing conversion dates and regular quotes', () => {
    expect(printableRough(amount)).toBeNull()
    for (const invalid of [0, -1, Infinity, NaN]) {
      expect(printableRough({ ...rough, usd: invalid })).toBeNull()
      expect(printableRough({ ...rough, credits: invalid })).toBeNull()
    }
    expect(printableRough({ ...rough, creditsConversionAsOf: '' })).toBeNull()
  })
})

it('键上那一句逐字：单位写成字，不画硬币（用户 12-27）', async () => {
  const text = async (locale: 'zh-CN' | 'en', quote: VendorPriceQuote, unit: 'credits' | 'cny' | 'usd') => {
    const inst = i18next.createInstance()
    await inst.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    return sendCostPillText(quote, locale, unit, inst.t.bind(inst))
  }
  const upper: VendorPriceQuote = { ...amount, kind: 'upper-bound', bound: { by: 'layers' } }
  expect(await text('zh-CN', amount, 'credits')).toBe('约 2 积分')
  expect(await text('en', amount, 'credits')).toBe('about 2 credits')
  expect(await text('zh-CN', upper, 'credits')).toBe('最多 2 积分')
  expect(await text('en', { ...amount, kind: 'lower-bound' }, 'usd')).toBe('at least $0.20')
  expect(await text('zh-CN', { ...amount, kind: 'lower-bound' }, 'cny')).toBe('至少 ¥1.34')
})

describe('约价怎么印（唯一一处格式化：积分与货币一样写「约」（用户 12-20 拍板）、菜单组标题统一标预计）', () => {
  it.each(['zh-CN', 'en'] as const)('%s：有价、估不出和省略语言的调用按供应商名两端分别留空', async (locale) => {
    const inst = i18next.createInstance()
    const dict = DICT[locale]
    const generationCommon = locale === 'en' ? enGenerationCommon : zhGenerationCommon
    await inst.init({ lng: locale, resources: { [locale]: { translation: { generationCommon } } } })
    const tf = inst.t.bind(inst)
    // 显式语言优先于兜底文案，且语言码不区分大小写。
    expect(formatSendCostVendorName('APIMart', 'ZH-Hans')).toBe(' APIMart ')
    expect(formatSendCostVendorName('秘塔 AI', 'zh-CN')).toBe('秘塔 AI ')
    expect(formatSendCostVendorName('APIMart', 'en-US')).toBe('APIMart')
    expect(resolveSendCostVendorLabel(tf, 'APIMart', 'ZH-Hans')).toBe(' APIMart ')
    expect(resolveSendCostVendorLabel(tf, 'APIMart', 'en-US')).toBe('APIMart')

    const { vendorName: _omitted, ...quote } = amount
    for (const [name, zhLabel, enLabel] of [
      ['APIMart', ' APIMart ', 'APIMart'],
      ['秘塔 AI', '秘塔 AI ', '秘塔 AI'],
      [' 3号云 ', ' 3号云', '3号云'],
      ['云2', '云2 ', '云2'],
      [undefined, dict.vendorFallback, dict.vendorFallback],
      ['', dict.vendorFallback, dict.vendorFallback],
    ] as const) {
      const label = locale === 'zh-CN' ? zhLabel : enLabel
      expect(resolveSendCostVendorLabel(tf, name, locale)).toBe(label)
      expect(resolveSendCostVendorLabel(tf, name)).toBe(label)

      const estimate = sendCostDescription(quote, tf, locale, 'credits', name)
      const unknown = sendCostUnknownDescription({ kind: 'unknown', reason: 'not-listed', asOf: '2026-12-14' }, tf, locale, name)
      expect(estimate).toBe(dated(locale, dict.estimate.replace('{{value}}', '2').replace('{{usd}}', '$0.20').replace(/\{\{vendor\}\}/g, label)))
      expect(unknown).toBe(dated(locale, dict.unknown.notListed.replace('{{vendor}}', label)))
      if (locale === 'zh-CN') {
        expect(estimate).toContain(`按${label}公开价估`)
        expect(estimate).toContain(`按${label}实际扣费记`)
        expect(unknown).toContain(`按${label}实际扣费记`)
      } else {
        expect(estimate).not.toContain('  ')
        expect(unknown).not.toContain('  ')
      }
    }
  })

  it.each(['zh-CN', 'en'] as const)('%s：三种单位悬停句与估不出态均按词典输出，无括号内重复「约/~」，人民币带人民银行中间价与日期', async (locale) => {
    const t = i18next.createInstance()
    await t.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    const tf = t.t.bind(t) as Parameters<typeof sendCostDescription>[1]
    const vendor = resolveSendCostVendorLabel(tf, 'APIMart', locale)
    const pair = builtinExchangeRatePair(locale)
    const cnyText = publicEstimateCny({ ...amount, usd: 1.95, credits: 19.5 }, locale)

    expect(sendCostDescription({ ...amount, usd: 1.95, credits: 19.5 }, tf, locale, 'credits'))
      .toBe(dated(locale, DICT[locale].estimate.replace('{{value}}', '19.5').replace('{{usd}}', '$1.95').replace(/\{\{vendor\}\}/g, vendor)))
    expect(sendCostDescription({ ...amount, usd: 0.034776, credits: 0.34776, kind: 'output-estimate' }, tf, locale, 'credits'))
      .toBe(dated(locale, DICT[locale].outputEstimate.replace('{{value}}', '0.35').replace('{{usd}}', '$0.035').replace(/\{\{vendor\}\}/g, vendor)))

    const cnyDesc = sendCostDescription({ ...amount, usd: 1.95, credits: 19.5 }, tf, locale, 'cny')
    expect(cnyDesc).toContain(cnyText)
    expect(cnyDesc).toContain(BUILTIN_USD_TO_CNY_DATE)
    expect(cnyDesc).toContain(pair)
    expect(cnyDesc).toContain('APIMart')
    expect(cnyDesc).not.toMatch(/（约\s|\(~/)

    const usdDesc = sendCostDescription({ ...amount, usd: 1.95, credits: 19.5 }, tf, locale, 'usd')
    expect(usdDesc).toContain('$1.95')
    expect(usdDesc).toContain('19.5')
    expect(usdDesc).toContain('APIMart')
    expect(usdDesc).not.toMatch(/（约\s|\(~/)

    // 估不出：按原因说，带供应商名与价目日期；未传 vendorName 时回退到通用词典名。
    const reasons = ['input-media', 'token', 'tiered', 'auto-param', 'not-listed'] as const
    const sentences = reasons.map((reason) => sendCostUnknownDescription({ kind: 'unknown', reason, asOf: '2026-12-14', vendorName: 'Acme Cloud' }, tf, locale))
    expect(new Set(sentences).size).toBe(5)
    for (const sentence of sentences) expect(sentence).toContain(formatPriceAsOf('2026-12-14', locale))
    expect(sentences[0]).toContain('Acme Cloud')
    expect(sendCostUnknownDescription({ kind: 'unknown', reason: 'not-listed', asOf: '2026-12-14' }, tf, locale)).toContain(DICT[locale].vendorFallback)
    expect(sendCostUnknownPill(tf)).toBe(DICT[locale].unknownPill)
  })

  // 板 2026-11-26-layer-split · layers.send-price：按上限预扣的约价（图层分离）键上写「最多」，换单位不丢；悬停说按层数上限估。
  // 反例：口径 upper-bound 被当普通约价印（不写「最多」/ 悬停说「这次约」）→ 这条红。
  it.each(['zh-CN', 'en'] as const)('%s：upper-bound 三种单位都写「最多」，悬停用上限那一句，单位菜单仍是裸数', async (locale) => {
    const t = i18next.createInstance()
    await t.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    const tf = t.t.bind(t) as Parameters<typeof sendCostDescription>[1]
    const vendor = resolveSendCostVendorLabel(tf, 'APIMart', locale)
    const q: VendorPriceQuote = { ...amount, usd: 0.8464, credits: 8.464, kind: 'upper-bound', bound: { by: 'layers' } }
    const layers = DICT[locale].upperBoundBasis.layers
    const basis = (text: string) => text.replace('{{bound}}', layers.bound).replace('{{settle}}', layers.settle)
    expect(sendCostPillText(q, locale, 'credits', tf)).toBe(words(locale).atMost(words(locale).credits('8.46')))
    expect(sendCostPillText(q, locale, 'usd', tf)).toBe(words(locale).atMost(publicEstimateUsd(q, locale)))
    expect(sendCostPillText(q, locale, 'cny', tf)).toBe(words(locale).atMost(publicEstimateCny(q, locale)))
    expect(sendCostDescription(q, tf, locale, 'credits'))
      .toBe(dated(locale, basis(DICT[locale].upperBound).replace('{{value}}', '8.46').replace('{{usd}}', publicEstimateUsd(q, locale)).replace(/\{\{vendor\}\}/g, vendor)))
    expect(sendCostDescription(q, tf, locale, 'usd'))
      .toBe(dated(locale, basis(DICT[locale].upperBoundUsd).replace('{{usd}}', publicEstimateUsd(q, locale)).replace('{{value}}', '8.46').replace(/\{\{vendor\}\}/g, vendor)))
    const cnyDesc = sendCostDescription(q, tf, locale, 'cny')
    expect(cnyDesc.startsWith(DICT[locale].upperBoundCny.split('{{cny}}')[0])).toBe(true)
    expect(cnyDesc).toContain(publicEstimateCny(q, locale))
    expect(cnyDesc).toContain(BUILTIN_USD_TO_CNY_DATE)
    expect(sendCostUnitOptions(q, tf, locale).map((option) => option.formatted)).toEqual(['8.46', publicEstimateCny(q, locale), publicEstimateUsd(q, locale)])
  })

  // D-1220-duration-auto：时长选「自动」按最长秒数给上限，键上写「最多」，悬停说「自动时长的最长 N 秒」、实际按模型选的时长结算，不提层数。
  // 反例：悬停沿用图层分离那一句（说层数）、或不说 N 秒 → 这条红。
  it.each(['zh-CN', 'en'] as const)('%s：时长「自动」的上限写「最多」，悬停说按自动时长的最长 N 秒估', async (locale) => {
    const t = i18next.createInstance()
    await t.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    const tf = t.t.bind(t) as Parameters<typeof sendCostDescription>[1]
    const q: VendorPriceQuote = { ...amount, usd: 6.48, credits: 64.8, kind: 'upper-bound', bound: { by: 'auto-duration', seconds: 30 } }
    expect(sendCostPillText(q, locale, 'credits', tf)).toBe(words(locale).atMost(words(locale).credits('64.8')))
    for (const unit of ['credits', 'usd', 'cny'] as const) {
      const hover = sendCostDescription(q, tf, locale, unit)
      expect(hover).toContain(DICT[locale].upperBoundBasis.autoDuration.bound.replace('{{seconds}}', '30'))
      expect(hover).toContain(DICT[locale].upperBoundBasis.autoDuration.settle)
      expect(hover).not.toContain(DICT[locale].upperBoundBasis.layers.bound)
      expect(hover).not.toMatch(/\{\{/)
    }
  })

  it.each(['zh-CN', 'en'] as const)('%s：积分胶囊和人民币/美元胶囊一样写「约」、单位写成字（估价不印成像实扣的纯数字），单位菜单列出纯净三项数值', async (locale) => {
    const t = i18next.createInstance()
    await t.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    const tf = t.t.bind(t) as Parameters<typeof sendCostDescription>[1]
    const q = { ...amount, usd: 1.95, credits: 19.5 }
    const options = sendCostUnitOptions(q, tf, locale)
    expect(options).toEqual([
      { unit: 'credits', label: DICT[locale].unitCredits, formatted: '19.5' },
      { unit: 'cny', label: DICT[locale].unitCny, formatted: publicEstimateCny(q, locale) },
      { unit: 'usd', label: DICT[locale].unitUsd, formatted: '$1.95' },
    ])
    expect(sendCostPillText(q, locale, 'credits', tf)).toBe(words(locale).about(words(locale).credits('19.5')))
    expect(sendCostPillText({ ...q, kind: 'output-estimate' }, locale, 'credits', tf)).toBe(words(locale).about(words(locale).credits('19.5')))
    expect(sendCostPillText(q, locale, 'cny', tf)).toBe(words(locale).about(publicEstimateCny(q, locale)))
    expect(sendCostPillText(q, locale, 'usd', tf)).toBe(words(locale).about('$1.95'))
  })

  it.each(['zh-CN', 'en'])('%s：美元与人民币约数的精度，小额不印成 0', (locale) => {
    expect(publicEstimateUsd({ ...amount, usd: 0.034776 }, locale)).toBe('$0.035')
    expect(publicEstimateUsd({ ...amount, usd: 0.195 }, locale)).toBe('$0.195')
    expect(publicEstimateUsd({ ...amount, usd: 0.00000651 }, locale)).toBe('$0.0000065')
    expect(publicEstimateCny({ ...amount, usd: 0.2 }, locale)).toBe('¥1.34')
    expect(publicEstimateCny({ ...amount, usd: 0.0001 }, locale)).toBe('¥0.00067')
  })

  it('积分数：两位小数，一分以下按两位有效数字，不印成 0', () => {
    expect(formatCreditValue(0.34776, 'en')).toBe('0.35')
    expect(formatCreditValue(0.000006, 'en')).toBe('0.000006')
    expect(formatCreditValue(1234.56, 'en')).toBe('1,234.56')
  })

  it.each(['zh-CN', 'en'] as const)('%s：纯点数供应商（无 usd / 带 usdConversionAsOf）与纯美元、双单位非 APIMart 供应商按 unit 精确分支', async (locale) => {
    const t = i18next.createInstance()
    await t.init({ lng: locale, resources: { [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } } } })
    const tf = t.t.bind(t) as Parameters<typeof sendCostDescription>[1]
    const q15: VendorPriceQuote = {
      kind: 'estimate',
      origin: 'snapshot',
      asOf: '2026-12-15',
      unit: 'credits',
      credits: 153,
      vendorName: 'Acme Cloud',
      source: 'https://api.acme-cloud.example/pricing/acme-video-pro',
    }
    const q16: VendorPriceQuote = {
      ...q15,
      credits: 326.4,
      durationMultiplier: { afterSeconds: 15, multiplier: 2 },
    }
    const qConverted: VendorPriceQuote = {
      ...q15,
      usd: 7.65,
      usdConversionAsOf: '2026-12-01',
    }
    const qUsdOnly: VendorPriceQuote = {
      kind: 'estimate',
      origin: 'snapshot',
      asOf: '2026-12-15',
      unit: 'usd',
      usd: 0.5,
      vendorName: 'Acme USD',
      source: 'https://api.acme-usd.example/pricing',
    }
    const qDualNonApimart: VendorPriceQuote = {
      kind: 'estimate',
      origin: 'snapshot',
      asOf: '2026-12-15',
      unit: 'usd',
      usd: 1.95,
      credits: 19.5,
      creditsConversionAsOf: '2026-11-23',
      vendorName: 'Acme Dual',
      source: 'https://api.acme-dual.example/pricing',
    }

    expect(hasConvertedCredits(amount)).toBe(true)
    expect(hasConvertedCredits(qUsdOnly)).toBe(false)
    expect(hasConvertedUsd(q15)).toBe(false)
    expect(hasConvertedUsd(qConverted)).toBe(true)

    // 纯点数供应商
    expect(sendCostUnitOptions(q15, tf, locale)).toEqual([])
    expect(resolveSendCostUnit(q15, 'usd')).toBe('credits')
    expect(sendCostPillText(q15, locale, 'credits', tf)).toBe(words(locale).about(words(locale).credits('153')))
    expect(sendCostPillText(q15, locale, 'cny', tf)).toBe(words(locale).about(words(locale).credits('153')))
    expect(sendCostPillText(q16, locale, 'usd', tf)).toBe(words(locale).about(words(locale).credits('326.4')))
    expect(sendCostPillText({ ...q15, kind: 'lower-bound' }, locale, 'credits', tf)).toBe(words(locale).atLeast(words(locale).credits('153')))
    expect(sendCostPillText({ ...q15, kind: 'upper-bound', bound: { by: 'layers' } }, locale, 'credits', tf)).toBe(words(locale).atMost(words(locale).credits('153')))
    expect(sendCostPillText({ ...q15, kind: 'output-estimate' }, locale, 'credits', tf)).toBe(words(locale).about(words(locale).credits('153')))

    const cloud = resolveSendCostVendorLabel(tf, 'Acme Cloud', locale)
    const desc15 = sendCostDescription(q15, tf, locale, 'credits')
    expect(desc15).toBe(`${DICT[locale].creditsEstimate.replace('{{amount}}', words(locale).credits('153')).replace(/\{\{vendor\}\}/g, cloud)} ${DICT[locale].asOf.replace('{{date}}', formatPriceAsOf('2026-12-15', locale))}`)
    expect(desc15).not.toContain('APIMart')

    const desc16 = sendCostDescription(q16, tf, locale, 'credits')
    expect(desc16).toBe(
      `${DICT[locale].creditsEstimate.replace('{{amount}}', words(locale).credits('326.4')).replace(/\{\{vendor\}\}/g, cloud)} ${DICT[locale].durationDouble.replace('{{after}}', '15')} ${DICT[locale].asOf.replace('{{date}}', formatPriceAsOf('2026-12-15', locale))}`,
    )

    const desc3x = sendCostDescription({ ...q16, durationMultiplier: { afterSeconds: 15, multiplier: 3 } }, tf, locale, 'credits')
    expect(desc3x).toContain(DICT[locale].durationMultiplier.replace('{{after}}', '15').replace('{{multiplier}}', '3'))

    // 点数 + 换算美元（悬停含换算口径与 formatPriceAsOf 同格式日期，菜单仍为 []）
    expect(sendCostUnitOptions(qConverted, tf, locale)).toEqual([])
    expect(sendCostPillText(qConverted, locale, 'usd', tf)).toBe(words(locale).about(words(locale).credits('153')))
    const descConverted = sendCostDescription(qConverted, tf, locale, 'credits')
    const expectedConvDate = formatPriceAsOf('2026-12-01', locale)
    expect(expectedConvDate).toBe(locale === 'zh-CN' ? '12月1日' : 'December 1')
    expect(descConverted).toContain(DICT[locale].creditsUsdConversion.replace('{{usd}}', '$7.65').replace('{{date}}', expectedConvDate))
    expect(descConverted).not.toContain('2026-12-01')
    expect(descConverted).toContain('Acme Cloud')
    expect(descConverted).toContain(formatPriceAsOf('2026-12-15', locale))

    // 纯美元供应商（无 credits，菜单只有 CNY/USD 两项，prefer='credits' 回退到美元，绝不印 0 积分）
    expect(sendCostUnitOptions(qUsdOnly, tf, locale).map((o) => o.unit)).toEqual(['cny', 'usd'])
    expect(resolveSendCostUnit(qUsdOnly, 'credits')).toBe('usd')
    expect(sendCostPillText(qUsdOnly, locale, 'credits', tf)).toBe(words(locale).about('$0.50'))
    expect(sendCostPillText(qUsdOnly, locale, 'usd', tf)).toBe(words(locale).about('$0.50'))
    expect(sendCostPillText(qUsdOnly, locale, 'cny', tf)).toBe(words(locale).about(publicEstimateCny(qUsdOnly, locale)))
    const usdOnlyDesc = sendCostDescription(qUsdOnly, tf, locale, 'usd')
    expect(usdOnlyDesc).toContain('Acme USD')
    expect(usdOnlyDesc).not.toContain('APIMart')
    expect(usdOnlyDesc).toBe(`${DICT[locale].usdOnlyEstimate.replace('{{usd}}', '$0.50').replace(/\{\{vendor\}\}/g, resolveSendCostVendorLabel(tf, 'Acme USD', locale))} ${DICT[locale].asOf.replace('{{date}}', formatPriceAsOf('2026-12-15', locale))}`)
    const usdOnlyCnyDesc = sendCostDescription(qUsdOnly, tf, locale, 'cny')
    expect(usdOnlyCnyDesc).toContain(publicEstimateCny(qUsdOnly, locale))
    expect(usdOnlyCnyDesc).toContain('Acme USD')

    // 双单位非 APIMart 供应商
    expect(sendCostUnitOptions(qDualNonApimart, tf, locale).map((o) => o.unit)).toEqual(['credits', 'cny', 'usd'])
    const dualDesc = sendCostDescription(qDualNonApimart, tf, locale, 'credits')
    expect(dualDesc).toContain('Acme Dual')
    expect(dualDesc).not.toContain('APIMart')
  })

  it('sendCost 与 sendCostLowBalance 词典全量零供应商硬编码（所有可见文案供应商名走 {{vendor}} 占位）', () => {
    const collectLeaves = (node: unknown): string[] => {
      if (typeof node === 'string') return [node]
      if (!node || typeof node !== 'object') return []
      return Object.values(node).flatMap(collectLeaves)
    }
    const leaves = [
      ...collectLeaves(zhGenerationCommon.composer.sendCost),
      ...collectLeaves(enGenerationCommon.composer.sendCost),
      ...collectLeaves(zhGenerationCommon.composer.sendCostLowBalance),
      ...collectLeaves(enGenerationCommon.composer.sendCostLowBalance),
    ]
    for (const leaf of leaves) {
      expect(leaf).not.toMatch(/\b(apimart|kie|volcengine|minimax|higgsfield|runway|replicate|fal)\b/i)
    }
  })
})

/**
 * 「价格只有一个读取处、格式化只有一处」（设计卡 ★9 末段：这一类还会从哪里回来）。
 * 以后给别的发送键加约价、第二步加单位、第三步接账户时，同一件事不许在第二个地方再写一遍。
 */
describe('约价链：一个读取处、一处格式化、链上不发生成也不授权、与账户余额解耦', () => {
  const root = path.resolve(__dirname, '../../../..')
  const production = fs.globSync(['src/**/*', 'electron/**/*'], { cwd: root, exclude: ['**/node_modules/**'] })
    .filter(file => /\.(?:c|m)?[jt]sx?$/.test(file) && !/\.d\.[cm]?ts$|\.test\.|\.node-test\.|TestUtils\./.test(file))
    .map(file => ({ file: toPosix(file), source: readSource(path.join(root, file)) }))
  const users = (pattern: RegExp) => production.filter(p => pattern.test(p.source)).map(p => p.file).sort()

  // 用 TypeScript 读真实通道字面量，同一文件重复使用也逐次计数。注释和文档里的简称不占一个入口。
  const channelUses = (channel: string) => production.flatMap(({ file, source }) => {
    if (!source.includes(channel)) return []
    const found: string[] = []
    function visit(node: ts.Node) {
      if (ts.isStringLiteralLike(node) && node.text === channel) found.push(file)
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest))
    return found
  }).sort()

  it('两种分隔符指向同一出口时保留两次命中，异目录同名出口仍可区分', () => {
    const paths = ['src\\spend\\sendCostFormat.ts', 'src/spend/sendCostFormat.ts', 'src\\other\\sendCostFormat.ts']
    expect(paths.map(toPosix)).toEqual(['src/spend/sendCostFormat.ts', 'src/spend/sendCostFormat.ts', 'src/other/sendCostFormat.ts'])
  })

  it('单项和整卡各有一条询价通道，共用最终请求报价。余额独立', () => {
    expect(users(/\.vendorPricePreview\b|vendorPricePreview\s*\(/)).toEqual([
      'src/workbench/generationCanvas/spend/useNodePricePreview.ts',
    ])
    expect(channelUses('nomi:onboarding:vendor-price-preview')).toEqual([
      'electron/ai/onboarding/onboardingIpc.ts',
      'electron/preload.ts',
    ])
    expect(channelUses('nomi:tasks:canvas-quote')).toEqual([
      'electron/preload/runtimeBridge.ts',
      'electron/tasks/taskIpcHandlers.ts',
    ])
    // 两种询价和发前复核都调用相同的报价函数。
    expect(users(/\bquote(?:FinalRequest|SpendLine)\s*\(|import\s*\{[^}]*\bquote(?:FinalRequest|SpendLine)\b[^}]*\}/)).toEqual([
      'electron/ai/onboarding/onboardingIpc.ts',
      'electron/ai/onboarding/vendorPricePreview.ts',
      // 主进程自己拿到的那份请求再报一次：和点头时的价对不上就不发。
      'electron/capabilityCore/appIntegration.ts',
      'electron/productionRun/appSpendDecision.ts',
      'electron/productionRun/runApprovedAdmission.ts',
      'electron/tasks/taskIpcHandlers.ts',
    ])
    expect(users(/\.vendorAccountBalance\b|vendorAccountBalance\s*\(/)).toEqual([
      'src/workbench/generationCanvas/spend/useVendorBalance.ts',
    ])
    // 同一条余额 IPC 另有接入页「再查一次」入口（main 上 S6 接入页，带 source: 'apimart-connect' 分流到 checkVendorAccountBalance）。
    expect(users(/vendor-account-balance/)).toEqual([
      'electron/ai/onboarding/onboardingIpc.ts',
      'electron/preload.ts',
      'electron/preload/modelOnboardingBridge.ts',
    ])
    expect(users(/\bpublicPricing\b/)).toEqual([
      'electron/catalog/apimartVendor.ts',
      'electron/catalog/builtinVendorSeeds.ts',
    ])
  })

  it('美元兑人民币参考汇率全仓产品代码只有一份（sendCostFormat.ts），别处不许再写汇率名、汇率数或私调人民币格式化', () => {
    const owner = 'src/workbench/generationCanvas/spend/sendCostFormat.ts'
    // 汇率类命名（覆盖 USD/DOLLAR × CNY/RMB/YUAN 及各类 rate 命名）：再长第二份汇率或换算函数就红。
    expect(users(/\b(?:BUILTIN_USD_TO_CNY_\w+|(?:usd|dollar)_?(?:to|per|in)?_?(?:cny|rmb|yuan)\w*|(?:cny|rmb|yuan)_?(?:to|per|in)?_?(?:usd|dollar)\w*|(?:cny|rmb|yuan)_?rate\w*|exchange_?rate\w*|fx_?rate\w*)\b/i)).toEqual([owner])
    // 汇率字面量（含末尾补零如 6.7120）与人民币展示格式化出口：别处换个普通名字硬乘或私自 formatMoney/NumberFormat CNY 也红。
    const literal = new RegExp(`(?<![\\d.])${String(BUILTIN_USD_TO_CNY_RATE).replace('.', '\\.')}0*(?!\\d)`)
    expect(users(literal)).toEqual([owner])
    expect(users(/formatMoney\s*\([^)]*['"]CNY['"]/)).toEqual([owner])
    expect(users(/Intl\.NumberFormat[\s\S]{0,120}?currency\s*:\s*['"]CNY['"]/)).toEqual([])
    // 出处与日期都在：日期是 YYYY-MM-DD，人民币悬停说明写明权威出处名（人民银行中间价 / PBOC midpoint）。
    expect(BUILTIN_USD_TO_CNY_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(zhGenerationCommon.composer.sendCost.estimateCny).toContain('人民银行中间价')
    expect(enGenerationCommon.composer.sendCost.estimateCny).toContain('PBOC midpoint')
    expect(readSourceComments(path.join(root, owner))).toContain('https://www.chinamoney.com.cn/chinese/bkccpr/')
  })

  it('画面上的合计只从 priceTotalsForDisplay 出：同一份价不会在菜单里有数、到付费条上变成「价未知」', () => {
    expect(users(/\bpriceTotalsForDisplay\s*\(/)).toContain('src/workbench/generationCanvas/spend/sendCostFormat.ts')
    expect(users(/\bsumPricesByUnit\b/).filter((file) => file.startsWith('src/'))).toEqual([])
  })

  it('约价与缺额数字只在 sendCostFormat 格式化；发送键只管画', () => {
    const button = 'src/workbench/generationCanvas/nodes/ComposerSendButton.tsx'
    const preview = 'src/workbench/generationCanvas/spend/useNodePricePreview.ts'
    // 换参考后要能识别卡上是否还印着旧价，只准拿可展示性判据，不在这里格式化。
    expect(readSource(path.join(root, preview)).split(/\r?\n/).filter(line => line.includes('sendCostFormat'))).toEqual([
      "import { printableCost } from './sendCostFormat'",
    ])
    expect(readSource(path.join(root, button)).split(/\r?\n/).filter(line => line.includes('sendCostFormat'))).toEqual([
      "import type { SendCostLabel } from '../spend/sendCostFormat'",
    ])
    expect(users(/from '\.\/sendCostFormat'|from '\.\.\/spend\/sendCostFormat'/)).toEqual([
      // 批量条的合计：和付费条、「重拍」菜单同一个 priceTotalsForDisplay。
      'src/workbench/generationCanvas/components/useBatchPlanCost.ts',
      button,
      'src/workbench/generationCanvas/spend/MultiShotContractSummary.tsx',
      // 一批的按单位合计（A2.1）：批量条和「开始生成」确认卡共用这一格，印字同样只经格式化出口。
      'src/workbench/generationCanvas/spend/PriceTotalsEstimate.tsx',
      // 开拍前几张确认卡上的数（approvalPointsText）和展示合计都走这一个出口，不自己格式化数字。
      'src/workbench/generationCanvas/spend/SpendConfirmDialog.tsx',
      'src/workbench/generationCanvas/spend/sendCostLowBalance.ts',
      // 拆解表底那一行（一条片子一共多少）：几段的数和总数都由 priceLinesText 印。
      'src/workbench/generationCanvas/spend/useFilmCost.ts',
      preview,
      // 「帮写」的悬停里写的约价：只拿格式化好的那句字。
      'src/workbench/generationCanvas/spend/useRewriteCost.ts',
      'src/workbench/generationCanvas/spend/useSendCost.ts',
    ])
    expect(users(/generationCommon\.composer\.sendCost\./)).toEqual([
      'src/workbench/generationCanvas/spend/sendCostFormat.ts',
    ])
  })

  it('约价链上的文件不碰任务提交、花钱授权、账户读取', () => {
    const chain = [
      'electron/ai/onboarding/vendorPriceRequest.ts',
      'electron/ai/onboarding/vendorPricePreview.ts',
      'electron/shared/contracts/vendorPricePreview.ts',
      'src/workbench/generationCanvas/spend/useNodePricePreview.ts',
      'src/workbench/generationCanvas/spend/useSendCost.ts',
      'src/workbench/generationCanvas/spend/useRewriteCost.ts',
      'src/workbench/generationCanvas/spend/sendCostFormat.ts',
    ]
    for (const file of chain) {
      const source = readSource(path.join(root, file))
      const imports = [...source.matchAll(/from ['"]([^'"]+)['"]/g)].map(m => m[1])
      expect(imports.filter(spec => /runCatalogTask|taskApi|spendConfirm|approval|runner\/(?!catalogTaskActions$|generationReferenceResolver$)|capabilityCore|runTask|submit/i.test(spec)), file).toEqual([])
      expect(source.match(/\b(runCatalogTask|confirmAndRunNode|submitTask|runTask|createApproval|grantSpend|sendProfileJson)\b/g), file).toBeNull()
      expect(source.match(/account|balance|(?<!p)recharge|top.?up|shortfall|充值|余额|账户/gi), file).toBeNull()
      // 约价链上不另写一份域名（价目主人只读快照，地址只在种子与刷新脚本里）。
      expect(source.match(/https?:\/\/[^\s'"`]*(apimart|apib|aiuxu|aishuch)/gi), file).toBeNull()
    }
    const reader = readSource(path.join(root, 'electron/ai/onboarding/vendorPricePreview.ts'))
    // 价目主人不联网：读入仓的带日期快照；刷新只在发版前的脚本里做。
    expect(reader).not.toMatch(/\b(appFetch|fetchVendorWithBaseFallback|fetch)\s*\(/)
    expect(reader).not.toMatch(/readAuthenticatedDiscountedPrice|decryptApiKeyRecord/)
  })
})
