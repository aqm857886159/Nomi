// @vitest-environment jsdom
/**
 * 批量条那一格合计（A2.1 验收第 2 轮）：同一组镜头，条上画出来的合计 === 发送键那一套格式函数对 `sumPricesByUnit` 结果印的字，
 * 而且每个单位小计都带发送键同一个单位记号（积分带硬币）——不是一个裸数。中文、英文各一条。
 * 取价钩子换成定好的合计（取价本身由 useNodePricePreview.test 管）；条本身、React Flow 外壳、格式函数、词典、单位偏好都是真的。
 */
import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sumPricesByUnit, type PriceTotals, type PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'

const harness = vi.hoisted(() => ({ totals: null as PriceTotals | null }))

vi.mock('./useBatchPlanCost', () => ({ useBatchPlanCost: () => harness.totals }))

import { ReactFlowProvider } from '@xyflow/react'
import i18n from '../../../i18n'
import { resources } from '../../../i18n/resources'
import { BatchPlanOverlay } from './BatchPlanOverlay'
import { useBatchPlanPreviewStore } from './batchPlanPreview'
import { priceTotalsText } from '../spend/sendCostFormat'
import { getSendCostUnit } from '../spend/sendCostUnitStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { planOfWaves } from '../runner/generationScopeTestPlans.testkit'

const asOf = '2026-12-14'
const apimart = (credits: number): VendorPricePreview => ({
  kind: 'estimate', origin: 'snapshot', asOf, unit: 'usd', usd: credits / 10, credits, creditsConversionAsOf: '2026-11-23', source: 'fake',
})
const kie = (credits: number): VendorPricePreview => ({ kind: 'estimate', origin: 'catalog', unit: 'credits', credits, source: 'catalog', vendorName: 'Kie' })

// 真窗那一组：A（APIMart 0.1）+ C（APIMart 0.21）+ B 估不出；再混一家点数供应商，看多单位怎么连。
const items: PricedItem[] = [
  { vendorKey: 'apimart', price: apimart(0.1) },
  { vendorKey: 'apimart', price: apimart(0.21) },
  { vendorKey: 'apimart', price: null },
  { vendorKey: 'kie', price: kie(5) },
]

// 真挂到 DOM 上（服务端渲染读的是 store 的初始值，看不到测试摆好的计划）。
function renderBar(): HTMLElement {
  const host = document.createElement('div')
  const root = createRoot(host)
  flushSync(() => root.render(<ReactFlowProvider><BatchPlanOverlay /></ReactFlowProvider>))
  unmounts.push(() => flushSync(() => root.unmount()))
  return host
}
const unmounts: Array<() => void> = []

beforeEach(() => {
  harness.totals = sumPricesByUnit(items)
  // 四个镜头一波：计划经共用主人规划（不手拼）；条上的计数、徽标不是这里要验的，只要条画出来。
  useGenerationCanvasStore.setState({ nodes: [], edges: [] })
  const ids = ['A', 'C', 'B', 'K'].map((name) => useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: `镜头 ${name}` }).id)
  useBatchPlanPreviewStore.setState({ plan: planOfWaves([ids]) })
})
afterEach(() => { for (const unmount of unmounts.splice(0)) unmount() })
afterAll(() => {
  useBatchPlanPreviewStore.setState({ plan: null })
  useGenerationCanvasStore.setState({ nodes: [], edges: [] })
})

describe('批量条合计 = 发送键那一套格式函数印的字，单位记号也一样', () => {
  for (const locale of ['zh-CN', 'en'] as const) {
    it(locale, async () => {
      await i18n.changeLanguage(locale)
      const { creditsPill } = resources[locale].translation.generationCommon.composer.sendCost
      const expected = priceTotalsText(sumPricesByUnit(items), locale, getSendCostUnit(), (key, options) => {
        if (key !== 'generationCommon.composer.sendCost.creditsPill' || typeof options?.value !== 'string') {
          throw new Error(`Unexpected price translation: ${key}`)
        }
        return creditsPill.replace('{{value}}', options.value)
      })
      expect(expected.parts.length, '这一组有两种单位（APIMart 一桶、Kie 一桶）').toBe(2)
      // 字面钉住前缀（期望值都由同一个函数算，比不出「≥≈」这种叠字）：有一项价未知 → 第一段只带「≥」，其余段各带一个「≈」。
      expect(expected.parts.map((part) => part.text.match(/[≥≈≤]/g)?.join(''))).toEqual(['≥', '≈'])

      const amount = renderBar().querySelector('[data-batch-plan-cost-amount]')
      expect(amount, '条上有合计那一格').not.toBeNull()
      expect(amount!.textContent).toBe(expected.amount)

      // 每段都是发送键那一格：单位记号跟着那一段走，积分那一段带硬币（裸数没有这些）。
      const segments = [...amount!.querySelectorAll('[data-price-unit]')]
      expect(segments.map((segment) => [segment.textContent, segment.getAttribute('data-price-unit')]))
        .toEqual(expected.parts.map((part) => [part.text, part.unit]))
      for (const segment of segments) {
        const coin = segment.querySelector('svg') !== null
        expect(coin, `「${segment.textContent}」的单位记号`).toBe(segment.getAttribute('data-price-unit') === 'credits')
      }
    })
  }
})
