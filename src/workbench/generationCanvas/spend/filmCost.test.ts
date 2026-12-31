import { describe, expect, it } from 'vitest'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { nodeCost } from './filmCost'
import { priceLinesText } from './sendCostFormat'

const quote = (credits: number): PricedItem => ({ vendorKey: 'apimart', price: { kind: 'estimate', origin: 'snapshot', source: 'test', asOf: '2026-11-23', unit: 'usd', usd: credits / 10, credits, creditsConversionAsOf: '2026-11-23' } })
const take = (id: string, extra: Partial<GenerationNodeResult> = {}): GenerationNodeResult => ({ id, type: 'video', url: `nomi-local://${id}.mp4`, createdAt: 1, ...extra })
const run = (resultId: string, approvedPrice: PricedItem): GenerationNodeRunRecord => ({
  id: `run-${resultId}`, status: 'success', resultId, approvedPrice, startedAt: 1, updatedAt: 2,
})
const node = (extra: Partial<GenerationCanvasNode>): GenerationCanvasNode => ({ id: 'n', kind: 'video', title: '', prompt: 'p', position: { x: 0, y: 0 }, ...extra })
const usd = (item: PricedItem) => (item.price && 'usd' in item.price ? item.price.usd : null)

describe('一镜花了多少', () => {
  it('拍过的按真扣费算，只借当时的报价换算；旧版另算，不丢也不算两遍', () => {
    const now = take('b', { settledCredits: 2 })
    const cost = nodeCost(node({
      result: now, history: [now, take('a', { settledCredits: 3 })], runs: [run('b', quote(1)), run('a', quote(1))],
    }), { vendorKey: 'other', price: null })
    expect([usd(cost.now), cost.earlier.map(usd)]).toEqual([0.2, [expect.closeTo(0.3)]])
  })

  it('重拍换档、改分辨率或时长、取消：只有没拍的镜头跟着新报价走', () => {
    const fast = quote(3.42)
    const filmed = node({ result: take('a'), runs: [run('a', fast)] })
    const choices = [fast, quote(14.18), quote(4.28), fast]
    expect(choices.map(item => nodeCost(filmed, item).now)).toEqual(choices.map(() => fast))
    expect(choices.map(item => nodeCost(node({}), item).now)).toEqual(choices)
  })

  it('没回实扣的原版和两次重拍按各自点头价相加，切回旧版不重复计费', () => {
    const history = [take('c'), take('b'), take('a')]
    const runs = [run('c', quote(14.18)), run('b', quote(3.42)), run('a', quote(0.73))]
    for (const result of history) {
      const { now, earlier } = nodeCost(node({ result, history, runs }), quote(99))
      expect(now).toEqual(runs.find(entry => entry.resultId === result.id)?.approvedPrice)
      expect([now, ...earlier]).toEqual(expect.arrayContaining(runs.map(entry => entry.approvedPrice)))
      expect(earlier).toHaveLength(2)
      expect(priceLinesText([[now], earlier], 'en', 'credits', (_, values) => String(values?.value)).total).toMatchObject([{ text: '18.33' }])
    }
  })

  it('旧运行只记了首个结果号，同一次生成的多张图切到哪张都只算一笔', () => {
    const history = ['a', 'b'].map(id => take(id, { type: 'image', taskId: 'same', settledCredits: 3 }))
    const runs: GenerationNodeRunRecord[] = [{ id: 'run', status: 'success', taskId: 'same', resultId: 'a', startedAt: 1, updatedAt: 2 }]
    for (const result of history) {
      const { now, earlier } = nodeCost(node({ result, history, runs }), quote(99))
      expect(now.price).toMatchObject({ credits: 3 })
      expect(earlier).toEqual([])
    }
  })

  it('旧项目没记录的生成价只让合计带「至少」，不拿今天的设置回填，也不算上传的旧条', () => {
    const result = take('b')
    const history = [result, take('a', { provenance: { timestamp: 1 } }), take('own')]
    const { now, earlier } = nodeCost(node({ result, history }), quote(99))
    expect([now, ...earlier].map(usd)).toEqual([null, null])
    const printed = priceLinesText([[quote(0.33)], [now], earlier], 'en', 'credits', (_, values) => String(values?.value))
    expect(printed).toMatchObject({ atLeast: true, total: [{ text: '0.33' }] })
  })
})
