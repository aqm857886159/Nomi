import { describe, expect, it } from 'vitest'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { nodeCost } from './filmCost'

const quoted: PricedItem = { vendorKey: 'apimart', price: { kind: 'estimate', origin: 'snapshot', source: 'test', asOf: '2026-11-23', unit: 'usd', usd: 0.1, credits: 1, creditsConversionAsOf: '2026-11-23' } }
const take = (id: string, extra: Partial<GenerationNodeResult> = {}): GenerationNodeResult => ({ id, type: 'video', url: `nomi-local://${id}.mp4`, createdAt: 1, ...extra })
const node = (extra: Partial<GenerationCanvasNode>): GenerationCanvasNode => ({ id: 'n', kind: 'video', title: '', prompt: 'p', position: { x: 0, y: 0 }, ...extra })
const usd = (item: PricedItem) => (item.price && 'usd' in item.price ? item.price.usd : null)

describe('一镜花了多少', () => {
  it('拍过的按真扣费算，不按报价；重拍过的，从前那几条另算一笔，不丢也不算两遍', () => {
    const now = take('b', { settledCredits: 2 })
    const cost = nodeCost(node({ result: now, history: [now, take('a', { settledCredits: 3 })] }), quoted)
    expect([usd(cost.now), cost.earlier.map(usd)]).toEqual([0.2, [expect.closeTo(0.3)]])
  })

  it('供应商没回扣了多少：这一条仍按报价估，从前那条估不出就留空，不当成没花钱', () => {
    const cost = nodeCost(node({ result: take('b'), history: [take('b'), take('a', { provenance: { prompt: 'p' } as GenerationNodeResult['provenance'] })] }), quoted)
    expect([usd(cost.now), cost.earlier.map(usd)]).toEqual([0.1, [null]])
  })

  it('他自己传进来的旧条不算花过钱', () => {
    expect(nodeCost(node({ history: [take('own')] }), quoted).earlier).toEqual([])
  })
})
