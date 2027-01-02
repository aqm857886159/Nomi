// one-home-price 规则测试夹具

declare function deriveShotPrice(): unknown
declare function sumPricesByUnit(): unknown
declare function publicEstimateUsd(v: unknown, loc: string): string
declare function publicEstimateCny(v: unknown, loc: string): string
declare function extractProviderCostActual(): unknown

export function testPriceRules(usd: number, row: { reportedBalance: number }, isCny: boolean) {
  // ruleid: one-home-old-catalog-price
  const a = deriveShotPrice()
  // ruleid: one-home-own-price-total
  const b = sumPricesByUnit()
  // ruleid: one-home-credits-times-ten
  const c1 = usd * 10
  // ruleid: one-home-credits-times-ten
  const c2 = row.reportedBalance * 10
  // ok: one-home-credits-times-ten
  const c3 = usd * 2
  // ruleid: one-home-own-money-format
  const fmt = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' })
  // ruleid: one-home-own-money-format
  const p1 = publicEstimateUsd({ unit: 'usd', usd: 1 }, 'en')
  // ruleid: one-home-own-money-format
  const fn = isCny ? publicEstimateCny : publicEstimateUsd
  // ok: one-home-own-money-format
  const nf = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
  // ruleid: one-home-read-charge-again
  const ch = extractProviderCostActual()
  return { a, b, c1, c2, c3, fmt, p1, fn, nf, ch }
}
