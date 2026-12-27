import { describe, expect, it } from 'vitest'
import type { PricedItem } from '../../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { offeredReshoots, reshootCandidates, type ReshootChoice } from './reshootChoices'

const shot = (meta: Record<string, unknown>): GenerationCanvasNode => ({ id: 'n', kind: 'video', title: '', prompt: '挤出一条', position: { x: 0, y: 0 }, status: 'success', meta })
const seedance = shot({ modelVendor: 'apimart', modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 'omni', variantId: 'mini' }, resolution: '480p' })
const usd = (amount: number | null): PricedItem => ({ vendorKey: 'apimart', price: amount === null ? null : { kind: 'estimate', origin: 'catalog', source: 'test', unit: 'usd', usd: amount } })
const candidates = (node: GenerationCanvasNode) => reshootCandidates(node, { nodes: [node], edges: [] })
const ids = (choices: readonly ReshootChoice[]) => choices.map((choice) => choice.id)

describe('重拍菜单里摆哪几档', () => {
  it('分型号的：每个型号最省的和最清楚的都问价，换过去的那一档真写进了这个节点', () => {
    const all = candidates(seedance)
    expect(ids(all)).toEqual(expect.arrayContaining(['mini:480p', 'mini:720p', 'fast:720p', 'standard:1080p']))
    expect(all.filter((choice) => choice.current).map((choice) => choice.id)).toEqual(['mini:480p'])
    const fast = all.find((choice) => choice.id === 'fast:720p')!
    expect(candidates(fast.node).find((choice) => choice.current)!.id).toBe('fast:720p')
  })

  it('换了一家也照样有：不分型号的模型摆它自己那几档清晰度', () => {
    const h3 = shot({ modelVendor: 'metaso', modelKey: 'MiniMax-H3', archetype: { id: 'minimax-h3-metaso', modeId: 'ref' }, resolution: '480p' })
    const all = candidates(h3)
    expect(all.filter((choice) => choice.current).map((choice) => choice.id)).toEqual(['480p'])
    expect(all.length).toBeGreaterThan(2)
    expect(all.every((choice) => choice.variantId === undefined)).toBe(true)
  })

  it('便宜的在上，几个型号的省钱档只留最便宜的；有一档估不出就不说「越往下越贵」', () => {
    const all = candidates(seedance)
    const amount = (id: string) => ({ 'mini:480p': 1, 'fast:480p': 2, 'mini:720p': 3, 'standard:480p': 4, 'fast:720p': 5 })[id] ?? 9
    const { choices, ranked } = offeredReshoots(all, all.map((choice) => usd(amount(choice.id))))
    expect(ranked).toBe(true)
    expect(ids(choices)).toEqual(['mini:480p', 'mini:720p', 'fast:720p', 'standard:1080p'])
    const unpriced = offeredReshoots(all, all.map((choice) => usd(choice.id === 'fast:720p' ? null : amount(choice.id))))
    expect(unpriced.ranked).toBe(false)
    expect(unpriced.choices.map((choice) => choice.resolution)).toEqual(['480p', '720p', '720p', '1080p'])
  })
})
