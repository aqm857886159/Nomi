import { describe, expect, it, vi } from 'vitest'
import type { VendorPricePreview, VendorPriceQuote, VendorPriceUnknown } from '../../../../electron/shared/contracts/vendorPricePreview'
import { sendCostState } from './useSendCost'

vi.mock('./useNodePricePreview', () => ({ useNodePricePreview: () => ({ quote: null, pending: false }) }))

/** 发送键那一格的三态（无话 / 估不出带原因 / 有价）（板 ModelSurfaces cost.send-pill / cost.hover；设计卡 ★4）。 */
const quote: VendorPriceQuote = { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', usd: 1.95, credits: 19.5, creditsConversionAsOf: '2026-11-23', source: 'test' }
const creditsOnlyQuote: VendorPriceQuote = { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-15', unit: 'credits', credits: 153, source: 'test' }
const creditsWithUsdQuote: VendorPriceQuote = { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-15', unit: 'credits', credits: 153, usd: 1.53, usdConversionAsOf: '2026-12-15', source: 'test' }
const usdOnlyQuote: VendorPriceQuote = { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-15', unit: 'usd', usd: 0.5, source: 'test' }
const unknown: VendorPriceUnknown = { kind: 'unknown', reason: 'input-media', asOf: '2026-12-14' }
const at = (q: VendorPricePreview | null, { vendorKey = 'apimart', pending = false, idle = true } = {}) =>
  sendCostState({ vendorKey, quote: q, pending }, { idle })

describe('sendCostState', () => {
  it('有价：覆盖闭合 4 分支（纯点数 / 点数+美元 / 纯美元 / 美元+积分）', () => {
    expect(at(quote)).toEqual({ kind: 'quote', quote })
    expect(at(creditsOnlyQuote, { vendorKey: 'acme-cloud' })).toEqual({ kind: 'quote', quote: creditsOnlyQuote })
    expect(at(creditsWithUsdQuote, { vendorKey: 'acme-cloud' })).toEqual({ kind: 'quote', quote: creditsWithUsdQuote })
    expect(at(usdOnlyQuote, { vendorKey: 'acme-usd' })).toEqual({ kind: 'quote', quote: usdOnlyQuote })
  })
  it('改参数、新价没回来但旧数还在暂留期：仍印旧数，不闪箭头', () => {
    expect(at(quote, { pending: true })).toEqual({ kind: 'quote', quote })
  })
  it('新价超过暂留期还没回来：只剩箭头，也不说「估不出」', () => {
    expect(at(null, { pending: true })).toEqual({ kind: 'none' })
  })
  it('估不出：价目主人说了原因（带价目日期）→ 原样带出，不印数、不印 0', () => {
    for (const reason of ['input-media', 'token', 'tiered', 'auto-param', 'not-listed'] as const) {
      expect(at({ ...unknown, reason })).toEqual({ kind: 'unknown', unknown: { ...unknown, reason } })
    }
  })
  it('反例：主单位或附带换算价为 0 / NaN / 负数 → 不印数也不印 0（只剩箭头）；null → 也只剩箭头', () => {
    const invalidCases: unknown[] = [
      null,
      { ...quote, credits: 0 },
      { ...quote, credits: Number.NaN },
      { ...quote, credits: -1 },
      { ...usdOnlyQuote, usd: 0 },
      { ...usdOnlyQuote, usd: Number.NaN },
      { ...usdOnlyQuote, usd: -0.5 },
      { ...creditsOnlyQuote, credits: 0 },
      { ...creditsOnlyQuote, credits: Number.NaN },
      { ...creditsOnlyQuote, credits: -5 },
      { ...creditsWithUsdQuote, usd: 0 },
      { ...creditsWithUsdQuote, usd: Number.NaN },
    ]
    for (const q of invalidCases) {
      expect(at(q as VendorPricePreview | null)).toEqual({ kind: 'none' })
    }
  })
  it('反例：忙着 / 不走公开价的那家 → 钮原样，什么都不多', () => {
    expect(at(quote, { idle: false })).toEqual({ kind: 'none' })
    expect(at(null, { idle: false })).toEqual({ kind: 'none' })
    expect(sendCostState({ quote, pending: false }, { idle: true })).toEqual({ kind: 'none' })
  })
})
