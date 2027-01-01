import { describe, expect, it } from 'vitest'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { normalizeCatalogTaskResults } from '../runner/catalogTaskResultParse'
import { filmCosts } from './filmCost'

const card = (usd: number, vendorKey = 'apimart'): PricedItem => ({ vendorKey, price: { kind: 'estimate', origin: 'snapshot', source: 'test', asOf: '2026-11-23', unit: 'usd', usd, credits: usd * 10, creditsConversionAsOf: '2026-11-23' } })
/** 花钱出的一条：`agreed` 是他点头时键上的价；真扣费另给。 */
const take = (taskId: string, agreed?: number, extra: Partial<GenerationNodeResult> = {}): GenerationNodeResult => ({
  id: `${taskId}-1`, type: 'video', url: `nomi-local://${taskId}.mp4`, createdAt: 1, taskId,
  provenance: { provider: 'apimart', timestamp: 1, ...(agreed === undefined ? {} : { cost: { amount: agreed, currency: 'usd', unit: 'estimate' } }) }, ...extra,
})
const shot = (result?: GenerationNodeResult, ...earlier: GenerationNodeResult[]): GenerationCanvasNode =>
  ({ id: 'n', kind: 'video', title: '', prompt: 'p', position: { x: 0, y: 0 }, ...(result ? { result, history: [...earlier, result] } : {}) })
const dollars = (items: readonly PricedItem[]) => items.map((item) => (item.price && 'usd' in item.price ? Number(item.price.usd!.toFixed(4)) : null))
const costs = (...film: Parameters<typeof filmCosts>[0][number][]) => filmCosts(film).map(({ now, earlier }) => [dollars(now), dollars(earlier)])

describe('整条片子花了多少', () => {
  it('还没拍的按卡上现在的价；拍过的每一版按它自己那一笔，卡上后来换了模型、换了一家都不动', () => {
    const node = shot(take('c', 0.27), take('a', 0.05), take('b', 0.1, { settledCredits: 2 }))
    for (const now of [card(0.27), card(0.6), card(9, 'fal'), { vendorKey: 'apimart', price: null }]) {
      expect(costs({ node, card: now })).toEqual([[[0.27], [0.05, 0.2]]])
    }
    expect(costs({ node: shot(), card: card(0.6) })).toEqual([[[0.6], []]])
  })

  it('一次出几张、复制出来的卡是同一笔钱：整条片子里只算一次；他自己传进来的不算', () => {
    const [one, two] = normalizeCatalogTaskResults({
      id: 't', kind: 'text_to_image', status: 'succeeded', raw: {}, assets: [{ type: 'image', url: 'nomi-local://1.png' }, { type: 'image', url: 'nomi-local://2.png' }],
      priceAtLeast: true, provenance: { provider: 'apimart', timestamp: 1, cost: { amount: 0.2, currency: 'usd', unit: 'estimate' } },
    }, shot())
    const film = [{ node: shot(two!, one), card: card(1) }, { node: shot(one), card: card(1) }]
    expect(costs(...film)).toEqual([[[0.2], []], [[], []]])
    // 点头时键上说的是「至少」，拍完也还是「至少」。
    expect(filmCosts(film)[0]!.now[0]!.price?.kind).toBe('lower-bound')
    const own: GenerationNodeResult = { id: 'own', type: 'video', url: 'nomi-local://own.mp4', createdAt: 1 }
    expect(costs({ node: shot(own, { ...own, id: 'older' }), card: card(1) })).toEqual([[[], []]])
  })

  it('老项目没记下的那几条留空（界面说「至少」），不拿卡上现在的价去猜', () => {
    expect(costs({ node: shot(take('b'), take('a')), card: card(1) })).toEqual([[[null], [null]]])
    // 外部宿主点头拍的，以前落到卡上只有编号，没写哪一家、哪个任务；他自己传进来的那条还是不算。
    const landed = (id: string): GenerationNodeResult => ({ id, type: 'video', url: `nomi-local://${id}.mp4`, createdAt: 1 })
    expect(costs({ node: shot(landed('production-job-2'), landed('production-job-1'), landed('upload-1')), card: card(1) })).toEqual([[[null], [null]]])
  })
})
