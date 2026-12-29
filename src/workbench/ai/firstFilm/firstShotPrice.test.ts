// 开户那张卡上的价：一把钥匙都没填的新装机也问得到，和发送键、花钱确认是同一个报价函数。
import { expect, it } from 'vitest'
import { quoteFinalRequest } from '../../../../electron/ai/onboarding/vendorPricePreview'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import { printableQuote, publicEstimateCny } from '../../generationCanvas/spend/sendCostFormat'
import { FIRST_SHOT_PRICE, FIRST_SHOT_SECONDS } from './firstShotPrice'

const freshInstall = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-27T00:00:00Z').state

it('没填过钥匙：便宜那档 480p、5 秒，报得出一个数，写出来是 ¥0.61', () => {
  const quote = quoteFinalRequest(FIRST_SHOT_PRICE[0].request!, freshInstall)
  expect(quote).toMatchObject({ kind: 'estimate', unit: 'usd' })
  expect(quote).toHaveProperty('usd', expect.closeTo(0.0181512 * FIRST_SHOT_SECONDS, 6))
  expect(publicEstimateCny(printableQuote(quote)!, 'zh-CN')).toBe('¥0.61')
})
