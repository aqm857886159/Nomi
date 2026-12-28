import { describe, expect, it } from 'vitest'
import i18next from 'i18next'
import type { VendorAccountBalance } from '../../../../electron/shared/contracts/vendorAccountBalance'
import type { VendorPriceQuote, VendorPriceRough } from '../../../../electron/shared/contracts/vendorPricePreview'
import { enGenerationCommon, zhGenerationCommon } from '../../../i18n/locales/generationCommon'
import { resolveSendCostLowBalance } from './sendCostLowBalance'

const QUOTE: VendorPriceQuote = { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', usd: 1, credits: 10, creditsConversionAsOf: '2026-11-23', vendorName: 'APIMart', source: 'https://api.apimart.ai/api/pricing/model' }
const TOP_UP_URL = 'https://apimart.ai/register?aff=t55VtP'

function makeBalance(overrides: Partial<VendorAccountBalance> = {}): VendorAccountBalance {
  return {
    remainCredits: 2.4,
    remainUsd: 0.24,
    unlimited: false,
    topUpUrl: TOP_UP_URL,
    fetchedAt: 1_763_800_000_000,
    ...overrides,
  }
}

async function initT(locale: 'zh-CN' | 'en') {
  const inst = i18next.createInstance()
  await inst.init({
    lng: locale,
    resources: {
      [locale]: { translation: { generationCommon: locale === 'en' ? enGenerationCommon : zhGenerationCommon } },
    },
  })
  return inst.t.bind(inst)
}

it('rejects a rough preview even if an untyped caller sends one with credits', async () => {
  const t = await initT('en')
  const rough: VendorPriceRough = {
    kind: 'rough', mediaKind: 'image', origin: 'snapshot', source: 'test', basis: 'flag-assumed', sourceReason: 'not-listed',
    asOf: '2026-12-20', unit: 'credits', credits: 100,
  }
  // @ts-expect-error A rough preview cannot be a shortfall quote.
  expect(resolveSendCostLowBalance(rough, makeBalance(), t, 'en')).toBeNull()
})

describe('resolveSendCostLowBalance（板 ModelSurfaces cost.low-balance）', () => {
  it.each(['zh-CN', 'en'] as const)('%s：余额小于本次约价时返回精确缺额与去充值链接', async (locale) => {
    const t = await initT(locale)
    const out = resolveSendCostLowBalance(QUOTE, makeBalance({ remainCredits: 2.4 }), t, locale)
    expect(out).not.toBeNull()
    expect(out?.shortfallCredits).toBeCloseTo(7.6, 6)
    expect(out?.topUpUrl).toBe(TOP_UP_URL)
    if (locale === 'zh-CN') {
      expect(out?.shortfallText).toBe('还差 7.6 积分')
      expect(out?.topUpLabel).toBe('去充值')
      expect(out?.topUpAriaLabel).toBe('去 APIMart 充值（还差 7.6 积分）')
      expect(out?.description).toContain('2.4')
      expect(out?.description).toContain('10')
      expect(out?.description).toContain('7.6')
    } else {
      expect(out?.shortfallText).toBe('Short 7.6 credits')
      expect(out?.topUpLabel).toBe('Top up')
      expect(out?.topUpAriaLabel).toBe('Top up on APIMart (short 7.6 credits)')
    }
  })

  // Seed Audio 1.5 念一句台词约三分钱，但提交时先押六分钟的钱：押不够发不出去，所以按押的数判，话里说清多的会退。
  it.each([
    ['zh-CN', ['只花 0.3 积分', 'APIMart 会先押 9 积分', '按实际扣，多的退回', '还差 4 积分']],
    ['en', ['about 0.3 credits', 'APIMart first holds 9 credits', 'returns the rest', '4 short of the hold']],
  ] as const)('%s：供应商先押一笔更大的，按押的数判', async (locale, parts) => {
    const t = await initT(locale)
    const held: VendorPriceQuote = { ...QUOTE, usd: 0.03, credits: 0.3, creditsConversionAsOf: '2026-11-23', unit: 'usd', heldCredits: 9 }
    const out = resolveSendCostLowBalance(held, makeBalance({ remainCredits: 5 }), t, locale)
    expect(out?.shortfallCredits).toBeCloseTo(4, 6)
    for (const part of parts) expect(out?.description).toContain(part)
    expect(resolveSendCostLowBalance(held, makeBalance({ remainCredits: 9 }), t, locale)).toBeNull()
  })

  it.each(['zh-CN', 'en'] as const)('%s：非 APIMart 供应商与缺省 vendorName 兜底均正确渲染 topUpAriaLabel', async (locale) => {
    const t = await initT(locale)
    const acmeOut = resolveSendCostLowBalance(
      { ...QUOTE, vendorName: 'Acme Cloud' },
      makeBalance({ remainCredits: 2.4 }),
      t,
      locale,
    )
    expect(acmeOut?.topUpAriaLabel).toBe(locale === 'zh-CN' ? '去 Acme Cloud 充值（还差 7.6 积分）' : 'Top up on Acme Cloud (short 7.6 credits)')
    expect(acmeOut?.topUpAriaLabel).not.toContain('APIMart')

    const metasoOut = resolveSendCostLowBalance({ ...QUOTE, vendorName: '秘塔 AI' }, makeBalance(), t, locale)
    expect(metasoOut?.topUpAriaLabel).toBe(locale === 'zh-CN' ? '去秘塔 AI 充值（还差 7.6 积分）' : 'Top up on 秘塔 AI (short 7.6 credits)')
    expect(metasoOut?.topUpAriaLabel).not.toContain('  ')

    const { vendorName: _omitted, ...quoteWithoutVendor } = QUOTE
    const fallbackOut = resolveSendCostLowBalance(quoteWithoutVendor, makeBalance({ remainCredits: 2.4 }), t, locale)
    expect(fallbackOut?.topUpAriaLabel).toBe(locale === 'zh-CN' ? '去当前供应商充值（还差 7.6 积分）' : 'Top up on the vendor (short 7.6 credits)')

    const overrideOut = resolveSendCostLowBalance(quoteWithoutVendor, makeBalance({ remainCredits: 2.4 }), t, locale, 'Acme Override')
    expect(overrideOut?.topUpAriaLabel).toBe(locale === 'zh-CN' ? '去 Acme Override 充值（还差 7.6 积分）' : 'Top up on Acme Override (short 7.6 credits)')
  })

  it('反例：余额足够、无限额度(-1)、余额未知/过期、无约价 → 一律返回 null（不拦截发送）', async () => {
    const t = await initT('zh-CN')
    expect(resolveSendCostLowBalance(QUOTE, makeBalance({ remainCredits: 10 }), t, 'zh-CN')).toBeNull()
    expect(resolveSendCostLowBalance(QUOTE, makeBalance({ remainCredits: 25 }), t, 'zh-CN')).toBeNull()
    expect(resolveSendCostLowBalance(QUOTE, makeBalance({ unlimited: true, remainCredits: null }), t, 'zh-CN')).toBeNull()
    expect(resolveSendCostLowBalance(QUOTE, makeBalance({ unlimited: true, remainCredits: 0 }), t, 'zh-CN')).toBeNull()
    expect(resolveSendCostLowBalance(QUOTE, null, t, 'zh-CN')).toBeNull()
    expect(resolveSendCostLowBalance(null, makeBalance({ remainCredits: 0 }), t, 'zh-CN')).toBeNull()
  })
})
