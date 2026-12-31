/**
 * 约价的时序（设计卡 ★4「加载」「过期」）：真挂钩子（react-reconciler 测试渲染器），计时器是假的、问价的口由测试手动回。
 * - 新价 300 毫秒内回来：键上从旧数直接换成新数，中间不闪成没有数；
 * - 超过 300 毫秒没回来：收成没有数，回来再显示；
 * - 旧响应后到：只采用和当前参数对得上的那一次。
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import type { VendorPricePreview, VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const harness = vi.hoisted(() => ({
  reads: [] as Array<{ duration: unknown; resolve: (quote: unknown) => void; reject: (error: unknown) => void }>,
}))

vi.mock('../runner/catalogTaskActions', () => ({
  buildCatalogTaskRequest: (node: { prompt?: string; meta?: { duration?: number; vendor?: string } }) => ({
    vendor: node.meta?.vendor ?? 'apimart',
    request: { kind: 'text_to_video', prompt: node.prompt, extras: { modelKey: 'm', archetypeInput: { duration: node.meta?.duration } } },
  }),
}))
vi.mock('../runner/generationReferenceResolver', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runner/generationReferenceResolver')>()),
  resolveGenerationReferences: () => ({}),
}))
vi.mock('../../../desktop/bridge', () => ({
  getDesktopBridge: () => ({
    onboarding: {
      vendorPricePreview: (payload: VendorPriceRequest) => new Promise((resolve, reject) => {
        harness.reads.push({ duration: (payload.request.extras as { archetypeInput: { duration: number } }).archetypeInput.duration, resolve, reject })
      }),
    },
  }),
}))

import { PRICE_DEBOUNCE_MS, PRICE_HOLD_MS, priceRequest, useNodePricePreview, useNodesPricePreview } from './useNodePricePreview'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import type { ModelOption } from '../../../config/models'

const price = (credits: number): VendorPricePreview => ({ kind: 'estimate', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', credits, usd: credits / 10, creditsConversionAsOf: '2026-11-23', source: 'fake' })
const node = (duration: number, vendor = 'apimart') => ({ id: 'n', kind: 'video', prompt: 'p', meta: { duration, vendor } }) as unknown as GenerationCanvasNode
const graph = { nodes: [], edges: [] }

function mount() {
  const frames: Array<number | null> = []
  function Probe({ target }: { target: GenerationCanvasNode }) {
    const { quote } = useNodePricePreview(target, graph)
    frames.push(quote && quote.kind !== 'unknown' && quote.kind !== 'local' ? (quote.credits ?? null) : null)
    return null
  }
  const renderer = createReactTestRenderer()
  const flush = async () => { for (let i = 0; i < 4; i++) { await Promise.resolve(); renderer.flushPassiveEffects() } }
  return {
    frames,
    async show(target: GenerationCanvasNode) { renderer.render(<Probe target={target} />); await flush() },
    async advance(ms: number) { vi.advanceTimersByTime(ms); await flush() },
    async answer(duration: number, quote: VendorPricePreview | null) {
      const index = harness.reads.findIndex(read => read.duration === duration)
      expect(index, 'asked for ' + duration).toBeGreaterThanOrEqual(0)
      harness.reads.splice(index, 1)[0].resolve(quote)
      await flush()
    },
    close: () => renderer.close(),
  }
}

beforeEach(() => {
  harness.reads.length = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  ;(globalThis as { window?: unknown }).window = globalThis
})
afterEach(() => { vi.useRealTimers() })

describe('useNodePricePreview 时序', () => {
  it('新价 300 毫秒内回来：只出现过旧数和新数，中间不闪成没有数', async () => {
    const view = mount()
    await view.show(node(5))
    await view.advance(PRICE_DEBOUNCE_MS)
    await view.answer(5, price(1.95))
    expect(view.frames.at(-1)).toBe(1.95)
    const from = view.frames.length
    await view.show(node(10))
    await view.advance(PRICE_DEBOUNCE_MS)
    await view.advance(50)
    await view.answer(10, price(3.9))
    const during = view.frames.slice(from)
    expect(during.at(-1)).toBe(3.9)
    expect(new Set(during)).toEqual(new Set([1.95, 3.9]))
    view.close()
  })

  it('超过 300 毫秒没回来：收成没有数；回来后显示新数', async () => {
    const view = mount()
    await view.show(node(5))
    await view.advance(PRICE_DEBOUNCE_MS)
    await view.answer(5, price(1.95))
    await view.show(node(10))
    expect(view.frames.at(-1)).toBe(1.95)
    await view.advance(PRICE_HOLD_MS)
    expect(view.frames.at(-1)).toBeNull()
    await view.answer(10, price(3.9))
    expect(view.frames.at(-1)).toBe(3.9)
    view.close()
  })

  it('旧响应后到：最终是当前参数的价', async () => {
    const view = mount()
    await view.show(node(5))
    await view.advance(PRICE_DEBOUNCE_MS)
    await view.show(node(10))
    await view.advance(PRICE_DEBOUNCE_MS)
    await view.answer(10, price(3.9))
    await view.answer(5, price(1.95))
    expect(view.frames.at(-1)).toBe(3.9)
    expect(view.frames).not.toContain(1.95)
    view.close()
  })

  it('连着改只问最后一次；读不到（拒绝）= 没有数', async () => {
    const view = mount()
    await view.show(node(5))
    await view.advance(PRICE_DEBOUNCE_MS / 2)
    await view.show(node(10))
    await view.advance(PRICE_DEBOUNCE_MS)
    expect(harness.reads.map(read => read.duration)).toEqual([10])
    harness.reads.splice(0, 1)[0].reject(new Error('500'))
    await view.advance(0)
    expect(view.frames.at(-1)).toBeNull()
    view.close()
  })

  it('由后端快照决定是否走公开价：任意供应商都经 IPC 问价，后端回 null 则保持无价', async () => {
    const view = mount()
    await view.show(node(5, 'kie'))
    await view.advance(PRICE_DEBOUNCE_MS)
    expect(harness.reads.map(read => read.duration)).toEqual([5])
    await view.answer(5, null)
    expect(view.frames.every(frame => frame === null)).toBe(true)
    view.close()
  })
})

/**
 * 一组节点的约价（Agent 卡逐镜、批量条）和发送键同一条暂留规则：某一镜改了参数、新价还没回来时，整组上一次的价先留着，
 * 卡上逐镜明细不先消失一下（展开的也不被收起）；过了 PRICE_HOLD_MS 还没回来才收成「还没全回来」。
 */
describe('useNodesPricePreview 时序', () => {
  const seed = (durations: readonly number[]) => useGenerationCanvasStore.setState({
    nodes: durations.map((duration, index) => ({ ...node(duration), id: `n${index + 1}` })),
    edges: [],
  })
  function mountMany() {
    const frames: Array<string> = []
    function Probe() {
      const { items } = useNodesPricePreview(['n1', 'n2'])
      frames.push(items ? items.map((item) => (item.price && item.price.kind !== 'unknown' && item.price.kind !== 'local' ? String(item.price.credits) : '-')).join(',') : 'none')
      return null
    }
    const renderer = createReactTestRenderer()
    const flush = async () => { for (let i = 0; i < 4; i++) { await Promise.resolve(); renderer.flushPassiveEffects() } }
    return {
      frames,
      async show() { renderer.render(<Probe />); await flush() },
      async set(durations: readonly number[]) { seed(durations); await flush() },
      async advance(ms: number) { vi.advanceTimersByTime(ms); await flush() },
      async answer(duration: number, credits: number) {
        const index = harness.reads.findIndex(read => read.duration === duration)
        expect(index, 'asked for ' + duration).toBeGreaterThanOrEqual(0)
        harness.reads.splice(index, 1)[0].resolve(price(credits))
        await flush()
      },
      close: () => renderer.close(),
    }
  }

  it('一镜改参数、新价 300 毫秒内回来：整组从旧价直接换成新价，中间不出现「还没全回来」', async () => {
    seed([5, 8])
    const view = mountMany()
    await view.show()
    await view.answer(5, 1)
    await view.answer(8, 2)
    expect(view.frames.at(-1)).toBe('1,2')
    const settled = view.frames.length
    await view.set([5, 10])
    expect(view.frames.at(-1), '新价还没回来：旧的整组留着').toBe('1,2')
    await view.answer(5, 1)
    await view.answer(10, 3)
    expect(view.frames.at(-1)).toBe('1,3')
    expect(view.frames.slice(settled)).not.toContain('none')
    view.close()
  })

  it('超过 300 毫秒没回来：收成「还没全回来」；回来后是新价', async () => {
    seed([5, 8])
    const view = mountMany()
    await view.show()
    await view.answer(5, 1)
    await view.answer(8, 2)
    await view.set([5, 10])
    await view.advance(PRICE_HOLD_MS)
    expect(view.frames.at(-1)).toBe('none')
    await view.answer(5, 1)
    await view.answer(10, 3)
    expect(view.frames.at(-1)).toBe('1,3')
    view.close()
  })
})

describe('priceRequest & useNodePricePreview 没连模型不印假约价 (Item u3-55)', () => {
  const health = { ok: true, counts: { vendors: 1, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 }, byKind: [], issues: [] } as Parameters<typeof seedModelCatalogForTests>[0]
  const option = (modelKey: string, vendor = 'apimart'): ModelOption => ({ value: modelKey, label: modelKey, vendor, modelKey, kind: 'video' } as ModelOption)
  const savedNode = { id: 'n', kind: 'video', prompt: 'p', meta: { duration: 5, modelVendor: 'apimart', modelKey: 'm' } } as unknown as GenerationCanvasNode

  afterEach(resetCatalogStoreForTests)

  it('目录已确认无可用模型时返回 null 且不发起约价请求', async () => {
    seedModelCatalogForTests(health, [{ kind: 'video', requiredMode: 'text_to_video', options: [] }])
    expect(priceRequest(savedNode, graph)).toBeNull()
    const view = mount()
    await view.show(savedNode)
    await view.advance(PRICE_DEBOUNCE_MS)
    expect(harness.reads).toHaveLength(0)
    expect(view.frames.every(frame => frame === null)).toBe(true)
    view.close()
  })

  it('卡片保存的模型不在已连接 modelOptions 中时返回 null；匹配时正常返回约价请求', () => {
    seedModelCatalogForTests(health, [{ kind: 'video', requiredMode: 'text_to_video', options: [option('other-model')] }])
    expect(priceRequest(savedNode, graph)).toBeNull()

    seedModelCatalogForTests(health, [{ kind: 'video', requiredMode: 'text_to_video', options: [option('m', 'apimart')] }])
    expect(priceRequest(savedNode, graph)).not.toBeNull()
  })
})
