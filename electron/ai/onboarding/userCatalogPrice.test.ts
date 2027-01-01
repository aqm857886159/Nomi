import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// 只包一层计数、照原样调用：看价目主人每一步吃进去的是不是同一个对象（行为一个字节不变）。
vi.mock('../../catalog/taskParams', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../catalog/taskParams')>()
  return { ...real, prepareHeadlessTaskParams: vi.fn(real.prepareHeadlessTaskParams) }
})
vi.mock('../../catalog/profileHttpRequest', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../catalog/profileHttpRequest')>()
  return { ...real, compileProfileOperationSync: vi.fn(real.compileProfileOperationSync) }
})
vi.mock('../../productionRun/shotPricing', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../productionRun/shotPricing')>()
  return { ...real, deriveShotPrice: vi.fn(real.deriveShotPrice) }
})

import i18n from '../../../src/i18n'
import { zhGenerationCommon } from '../../../src/i18n/locales/generationCommon'
import type { PendingSpendConfirm, PendingSpendShot } from '../../../src/desktop/productionRunBridgeTypes'
import { projectSpendCard, type SpendCardShotFacts } from '../../../src/workbench/ai/v4/agentPanelSpendCard'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import type { GenerationCanvasNode } from '../../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { printableQuote, sendCostDescription, sendCostPrinted } from '../../../src/workbench/generationCanvas/spend/sendCostFormat'
import { priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'
import { buildWorld } from '../../../tests/world'
import { readCatalog } from '../../catalog/catalogStore'
import { buildNoMappingImageFallbackBody, compileProfileOperationSync } from '../../catalog/profileHttpRequest'
import { prepareHeadlessTaskParams } from '../../catalog/taskParams'
import { deriveShotPrice } from '../../productionRun/shotPricing'
import { OUTPUT_COUNT_KEYS, type VendorPricePreview } from '../../shared/contracts/vendorPricePreview'
import { sumPricesByUnit } from '../../shared/contracts/vendorPriceTotals'
import { quoteFinalRequest, quoteSpendLine } from './vendorPricePreview'

// 用户在目录里给模型填的价（「基价 2，时长 8 秒再加 3」）——价目主人「用户填了价」那一支。
const pricing = { enabled: true, cost: 2, specCosts: [{ specKey: 'duration:8', enabled: true, cost: 3 }] }
const RELAY = 'acme-relay'

beforeAll(() => {
  const world = buildWorld({
    projects: [],
    catalog: {
      // 自建中转：入仓价目快照里没有这家（不走官方公开价目），只有用户填的价。
      vendors: [{ key: RELAY, name: 'Acme Relay', authType: 'none', baseUrlHint: 'https://relay.example.com' }],
      models: [
        { vendorKey: RELAY, modelKey: 'sora-2', kind: 'video', labelZh: 'Sora 2', pricing, selectable: true },
        { vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5', pricing },
        { vendorKey: 'kie', modelKey: 'topaz/image-upscale', pricing },
        // 目录模板渲染不了的两类（价目主人第 ② 步选不中映射）：自定义调用脚本、没有映射的图片（运行时走回落）。
        { vendorKey: RELAY, modelKey: 'relay-custom', kind: 'video', labelZh: 'Relay Custom', pricing, customCall: { script: 'return 1', updatedAt: '2026-12-15T00:00:00Z' } },
        { vendorKey: RELAY, modelKey: 'relay-image-nomap', kind: 'image', labelZh: 'Relay Image', pricing },
        // 名单里每个张数键各一行：往名单里加新键，下面那条自动带上。
        ...OUTPUT_COUNT_KEYS.map((key) => ({
          vendorKey: RELAY, modelKey: `relay-count-${key}`, kind: 'image' as const, labelZh: key, pricing,
          meta: { parameters: [{ key, label: '张数', type: 'select', options: [1, 4], defaultValue: 1 }] },
        })),
      ],
    },
  })
  const restore = world.activate()
  return () => {
    restore()
    world.cleanup()
  }
})

afterEach(() => { vi.clearAllMocks() })

function node(kind: 'image' | 'video', meta: Record<string, unknown>): GenerationCanvasNode {
  const created = createGenerationNode({ id: `n-${Object.values(meta).join('-')}`, kind, prompt: 'Waves breaking' })
  created.meta = meta
  return created
}

/** 发送键：节点 → `priceRequest` → IPC 处理函数的那一行 `quoteFinalRequest(payload, readCatalog())`。 */
function sendKey(target: GenerationCanvasNode): VendorPricePreview | null {
  const payload = priceRequest(target, { nodes: [target], edges: [] })
  expect(payload).not.toBeNull()
  return quoteFinalRequest(payload!, readCatalog())
}

const defaultsCalls = () => vi.mocked(prepareHeadlessTaskParams).mock.results
const deriveCalls = () => vi.mocked(deriveShotPrice).mock.calls
const renderCalls = () => vi.mocked(compileProfileOperationSync).mock.calls

describe('同源：用户目录价用的参数，就是渲染报文吃进去的那一个对象（默认值只补一次）', () => {
  it('用户填了价（APIMart Seedance 2.5）：补默认值 1 次；算价的参数 === 补完的那个对象 === 渲染报文的 request.extras', () => {
    const price = sendKey(node('video', { modelVendor: 'apimart', modelKey: 'doubao-seedance-2.5', duration: 8, resolution: '1080p' }))
    expect(price).toMatchObject({ kind: 'estimate', origin: 'catalog', credits: 5 })
    expect(price).not.toHaveProperty('partialSelection')
    expect(defaultsCalls()).toHaveLength(1)
    const filled = defaultsCalls()[0]!.value.extras
    expect(defaultsCalls()[0]!.type).toBe('return')
    expect(deriveCalls()).toHaveLength(1)
    expect(deriveCalls()[0]![0].candidate.parameters).toBe(filled)
    expect(renderCalls().length).toBeGreaterThan(0)
    for (const [input] of renderCalls()) expect(input.request.extras).toBe(filled)
  })

  it('没填价、走官方价目（APIMart GPT Image 2）：同样只补 1 次，报文渲染吃的也是那个对象，用户价那一支不跑', () => {
    const price = sendKey(node('image', { modelVendor: 'apimart', modelKey: 'gpt-image-2' }))
    expect(price).toMatchObject({ origin: 'snapshot' })
    expect(defaultsCalls()).toHaveLength(1)
    const filled = defaultsCalls()[0]!.value.extras
    expect(deriveCalls()).toHaveLength(0)
    expect(renderCalls()).toHaveLength(1)
    expect(renderCalls()[0]![0].request.extras).toBe(filled)
  })

  it('草稿凑不成一次能发的请求（放大没放图）：补默认值被拒，算价用的是创作者已选的那份原样参数，不另补、不渲染', () => {
    const target = node('image', { modelVendor: 'kie', modelKey: 'topaz/image-upscale', upscale_factor: 2 })
    const payload = priceRequest(target, { nodes: [target], edges: [] })!
    const price = quoteFinalRequest(payload, readCatalog())
    expect(defaultsCalls()).toHaveLength(1)
    expect(defaultsCalls()[0]!.type).toBe('throw')
    expect(deriveCalls()[0]![0].candidate.parameters).toBe(payload.request.extras)
    expect(renderCalls()).toHaveLength(0)
    expect(price).toMatchObject({ kind: 'estimate', origin: 'catalog', unit: 'credits', credits: 2, partialSelection: true })
  })
})

describe('参数没选全：照印用户填的基价，悬停说「按已选参数估」（和删掉的旧算式一样有数，不变成不印）', () => {
  it('放大模型还没放图：印基价 2，悬停带那一句；选全了的不带', () => {
    const partial = sendKey(node('image', { modelVendor: 'kie', modelKey: 'topaz/image-upscale', upscale_factor: 2 }))
    const quote = printableQuote(partial)!
    expect(quote).toMatchObject({ credits: 2, partialSelection: true })
    const zh = i18n.getFixedT('zh-CN') as unknown as Parameters<typeof sendCostDescription>[1]
    expect(sendCostDescription(quote, zh, 'zh-CN')).toContain(zhGenerationCommon.composer.sendCost.catalogPartialSelection)
    const complete = printableQuote(sendKey(node('video', { modelVendor: RELAY, modelKey: 'sora-2', duration: 8 })))!
    expect(sendCostDescription(complete, zh, 'zh-CN')).not.toContain(zhGenerationCommon.composer.sendCost.catalogPartialSelection)
  })
})

describe('没有官方价目快照的供应商：用户填的目录价在发送键、Agent 卡、发之前重报的价、批量条上是同一个数', () => {
  const t = i18n.getFixedT('zh-CN') as unknown as (key: string, options?: Record<string, unknown>) => string
  const shot = (index: number): PendingSpendShot => ({ shotId: `s${index}`, nodeId: `n${index}`, index, kind: 'video', draftedModel: { providerId: RELAY, modelId: 'sora-2' }, offer: 'undecided' })
  const facts = (index: number, price: VendorPricePreview | null): SpendCardShotFacts => ({
    present: true, shotRef: `镜 0${index}`, model: 'Sora 2', aspect: '16:9', durationSec: 8, resolution: '720p',
    selected: { providerId: RELAY, modelId: 'sora-2' }, price,
  })
  const pending: PendingSpendConfirm = { projectId: 'p1', runId: 'r1', operationId: 'op-1', planVersion: 1, quoteId: 'q1', handOverRevision: 0, currency: 'CNY', shots: [shot(1), shot(2)] }

  it('中转站 Sora 2：键上 5 点 / 2 点；卡上逐镜逐字一样；发之前按同一份请求重报也是这两份价；批量条进「这一家的点数」一个桶', () => {
    const eight = node('video', { modelVendor: RELAY, modelKey: 'sora-2', duration: 8 })
    const plain = node('video', { modelVendor: RELAY, modelKey: 'sora-2' })
    const keys = [sendKey(eight), sendKey(plain)]
    expect(keys).toEqual([
      { kind: 'estimate', origin: 'catalog', vendorName: 'Acme Relay', source: `catalog:${RELAY}/sora-2`, unit: 'credits', credits: 5 },
      { kind: 'estimate', origin: 'catalog', vendorName: 'Acme Relay', source: `catalog:${RELAY}/sora-2`, unit: 'credits', credits: 2 },
    ])

    // Agent 卡：逐镜那一格 = 发送键那一格（同一个出口、同一个单位偏好）。
    const card = projectSpendCard(pending, [facts(1, keys[0]!), facts(2, keys[1]!)], { busy: false, stopping: false }, t, { locale: 'zh-CN', unit: 'credits' })!
    expect(card.slot.price?.perItem.map(({ amount, unit }) => ({ text: amount, unit })))
      .toEqual(keys.map((price) => sendCostPrinted(printableQuote(price)!, 'zh-CN', 'credits', t)))

    // 发之前重报的价：按这一镜真要发的请求问同一个主人。
    for (const [index, target] of [eight, plain].entries()) {
      const { vendor, request } = buildCatalogTaskRequest(target, { references: resolveGenerationReferences(target, { nodes: [target], edges: [] }) })
      expect(quoteSpendLine({ vendorKey: vendor!, modelKey: 'sora-2', request }, readCatalog()).price).toEqual(keys[index])
    }

    // 批量条：唯一的按单位合计，进这一家的点数桶，不和美元相加。
    const totals = sumPricesByUnit(keys.map((price) => ({ vendorKey: RELAY, price })))
    expect(totals).toMatchObject({ unknownCount: 0, itemCount: 2, subtotals: [{ bucket: `credits:${RELAY}`, unit: 'credits', credits: 7 }] })
  })
})

describe('查身份不绑在选映射上：自定义调用、没有映射的图片，用户填的价在发送键、Agent 卡、发之前重报的价、批量条上都有数', () => {
  const t = i18n.getFixedT('zh-CN') as unknown as (key: string, options?: Record<string, unknown>) => string
  it.each([
    // 卡上逐镜明细只在各镜价不同时出：另一镜挑一个不同价的中转 Sora 2。
    ['自定义调用脚本（8 秒）', 'video', 'relay-custom', { duration: 8 }, 5, {}],
    ['没有映射的图片', 'image', 'relay-image-nomap', {}, 2, { duration: 8 }],
  ] as const)('%s', (_name, kind, modelKey, params, credits, otherParams) => {
    const target = node(kind, { modelVendor: RELAY, modelKey, ...params })
    const key = sendKey(target)
    expect(key).toEqual({ kind: 'estimate', origin: 'catalog', vendorName: 'Acme Relay', source: `catalog:${RELAY}/${modelKey}`, unit: 'credits', credits })
    // 选不中映射就不是「参数没选全」：创作者给的那份就是全部，悬停不带「按已选参数估」。
    expect(sendCostDescription(printableQuote(key)!, t as never, 'zh-CN')).not.toContain(zhGenerationCommon.composer.sendCost.catalogPartialSelection)
    // Agent 卡逐镜那一格 = 发送键那一格。
    const shot: PendingSpendShot = { shotId: 's1', nodeId: 'n1', index: 1, kind, draftedModel: { providerId: RELAY, modelId: modelKey }, offer: 'undecided' }
    const other: PendingSpendShot = { ...shot, shotId: 's2', nodeId: 'n2', index: 2, draftedModel: { providerId: RELAY, modelId: 'sora-2' } }
    const pending: PendingSpendConfirm = { projectId: 'p1', runId: 'r1', operationId: 'op-1', planVersion: 1, quoteId: 'q1', handOverRevision: 0, currency: 'CNY', shots: [shot, other] }
    const otherKey = sendKey(node('video', { modelVendor: RELAY, modelKey: 'sora-2', ...otherParams }))
    const fact = (index: number, model: string, price: VendorPricePreview | null): SpendCardShotFacts => ({
      present: true, shotRef: `镜 0${index}`, model, aspect: '16:9', durationSec: 8, resolution: '720p', selected: { providerId: RELAY, modelId: model }, price,
    })
    const card = projectSpendCard(pending, [fact(1, modelKey, key), fact(2, 'sora-2', otherKey)], { busy: false, stopping: false }, t, { locale: 'zh-CN', unit: 'credits' })!
    const printed = sendCostPrinted(printableQuote(key)!, 'zh-CN', 'credits', t)
    expect(card.slot.price?.perItem[0]).toMatchObject({ amount: printed.text, unit: printed.unit })
    // 发之前重报的价：同一份请求问同一个主人。
    const { vendor, request } = buildCatalogTaskRequest(target, { references: resolveGenerationReferences(target, { nodes: [target], edges: [] }) })
    expect(quoteSpendLine({ vendorKey: vendor!, modelKey, request }, readCatalog()).price).toEqual(key)
    // 批量条：进这一家的点数桶，没有「估不出」。
    expect(sumPricesByUnit([{ vendorKey: RELAY, price: key }])).toMatchObject({ unknownCount: 0, subtotals: [{ bucket: `credits:${RELAY}`, credits }] })
  })
})

describe('官方价目只覆盖图片 / 视频：别的类别用户没填价就是「不走公开价目」（null，键上不印），不是「估不出」', () => {
  it.each([
    ['音频生成（目录里没有这一行）', { kind: 'text_to_audio', prompt: '', extras: { modelKey: 'not-a-model' } }],
    ['转写（目录里没有这一行）', { kind: 'transcribe', prompt: '', extras: { modelKey: 'not-a-model', language: 'zh' } }],
  ] as const)('APIMart 上的%s → null', (_name, request) => {
    expect(quoteFinalRequest({ vendorKey: 'apimart', request: request as never }, readCatalog())).toBeNull()
  })

  it('图片 / 视频选不中目录行仍是「估不出 · 价目里没有」（官方快照连接上的老口径不变）', () => {
    expect(quoteFinalRequest({ vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: '', extras: { modelKey: 'not-a-model' } } }, readCatalog()))
      .toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  })
})

describe('张数键只有一份：发出去几张，就按几张报价', () => {
  it.each([...OUTPUT_COUNT_KEYS])('%s 选 4：发 n=4，报价乘 4', (key) => {
    const modelKey = `relay-count-${key}`
    const request = { kind: 'text_to_image' as const, prompt: 'Waves breaking', extras: { modelKey, [key]: 4 } }
    const model = readCatalog().models.find((row) => row.modelKey === modelKey)!
    expect(buildNoMappingImageFallbackBody({ model, request }).n).toBe(4)
    expect(quoteFinalRequest({ vendorKey: RELAY, request }, readCatalog())).toMatchObject({ origin: 'catalog', credits: 8 })
  })
})
