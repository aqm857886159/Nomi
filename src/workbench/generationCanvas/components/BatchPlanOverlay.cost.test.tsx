// @vitest-environment jsdom
// 固定供应商报价，依赖图、询价钩子、合计和文案都走真实批量条。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { ReactFlowProvider } from '@xyflow/react'
import i18n from '../../../i18n'
import { BatchPlanOverlay } from './BatchPlanOverlay'
import { useBatchPlanPreviewStore } from './batchPlanPreview'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { planOfWaves } from '../runner/generationScopeTestPlans.testkit'

const harness = vi.hoisted(() => new Map<string, PricedItem>())
vi.mock('../runner/catalogTaskActions', () => ({
  buildCatalogTaskRequest: ({ id }: { id: string }, { references }: { references: { referenceImages: string[] } }) => ({
    vendor: harness.get(id)?.vendorKey,
    request: { kind: 'text_to_image', extras: { id, images: references.referenceImages.length } },
  }),
}))

const asOf = '2026-12-14'
function apimart(credits: number, kind: 'estimate' | 'lower-bound' | 'rough' = 'estimate'): PricedItem {
  const amount = { origin: 'snapshot', asOf, unit: 'usd', usd: credits / 10, credits, creditsConversionAsOf: '2026-11-23', source: 'test', vendorName: 'APIMart' } as const
  return {
    vendorKey: 'apimart',
    price: kind === 'rough'
      ? { ...amount, kind, mediaKind: 'image', basis: 'official-token', sourceReason: 'token' }
      : { ...amount, kind },
  }
}
const kie: PricedItem = { vendorKey: 'kie', price: { kind: 'estimate', origin: 'catalog', unit: 'credits', credits: 5, source: 'catalog', vendorName: 'Kie' } }
const rough = apimart(0.21, 'rough')
const needsReference = apimart(0.44, 'rough')
const unknown: PricedItem = { vendorKey: 'apimart', price: { kind: 'unknown', reason: 'token', asOf } }
const local: PricedItem = { vendorKey: 'comfy', price: { kind: 'local', origin: 'local', source: 'comfy', unit: 'usd', usd: 0 } }

// 真挂到 DOM 上（服务端渲染读的是 store 的初始值，看不到测试摆好的计划）。
async function renderBar(items: readonly PricedItem[] | undefined): Promise<HTMLElement> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('nomiDesktop', { onboarding: {
    vendorPricePreview: async ({ request }: { request: { extras: { id: string; images: number } } }) => {
      const item = harness.get(request.extras.id)
      if (!item) return new Promise(() => {})
      return item === needsReference && !request.extras.images ? null : item.price
    },
  } })
  harness.clear()
  useGenerationCanvasStore.setState({ nodes: [], edges: [] })
  const ids = Array.from({ length: items?.length ?? 2 }, (_, i) =>
    useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: `镜头 ${i}` }).id)
  items?.forEach((item, index) => harness.set(ids[index]!, item))
  const linked = items?.includes(needsReference)
  if (linked) useGenerationCanvasStore.setState({ edges: [{ id: 'ref', source: ids[0]!, target: ids[1]!, mode: 'reference' }] })
  useBatchPlanPreviewStore.setState({ plan: planOfWaves(linked ? ids.map(id => [id]) : [ids]) })
  const host = document.createElement('div')
  const root = createRoot(host)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(<ReactFlowProvider><BatchPlanOverlay /></ReactFlowProvider>))
  return host
}
const unmounts: Array<() => void> = []

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  vi.unstubAllGlobals()
})
afterAll(() => {
  useBatchPlanPreviewStore.setState({ plan: null })
  useGenerationCanvasStore.setState({ nodes: [], edges: [] })
})

describe.each(['zh-CN', 'en'])('批量条合计 %s', (locale) => {
  const zh = locale === 'zh-CN'
  const missing = zh ? '其中 1 项价未知，未计入' : '1 with no estimate, not included'
  it.each([
    { name: '多单位和缺价', items: [apimart(0.1), apimart(0.21), { vendorKey: 'apimart', price: null }, kie], amount: zh ? '至少 APIMart 0.31 积分 + Kie 5 积分' : 'at least APIMart 0.31 credits + Kie 5 credits', note: missing },
    { name: '报价加粗估', items: [apimart(0.1), rough], amount: zh ? '约 0.31 积分' : 'about 0.31 credits' },
    { name: '全粗估', items: [rough, rough], amount: zh ? '约 0.42 积分' : 'about 0.42 credits' },
    { name: '第二波引用同批第一波的图', items: [apimart(0.35, 'rough'), needsReference], amount: zh ? '约 0.79 积分' : 'about 0.79 credits' },
    { name: '粗估加真未知', items: [rough, unknown], amount: zh ? '至少 0.21 积分' : 'at least 0.21 credits', note: missing },
    { name: '下限加粗估和免费', items: [apimart(0.1, 'lower-bound'), rough, local], amount: zh ? '至少 0.31 积分' : 'at least 0.31 credits' },
  ])('$name', async ({ items, amount, note }) => {
    await i18n.changeLanguage(locale)
    const bar = await renderBar(items)
    expect(bar.querySelector('[data-batch-plan-cost-amount]')?.textContent).toBe(amount)
    expect(bar.querySelector('[data-batch-plan-cost-unknown]')?.textContent).toBe(note)
  })

  it.each([
    { name: '还在询价', items: undefined, label: undefined },
    { name: '全免费', items: [local], label: undefined },
    { name: '全未知', items: [unknown], label: zh ? '价未知' : 'No estimate' },
  ])('$name', async ({ items, label }) => {
    await i18n.changeLanguage(locale)
    const bar = await renderBar(items)
    expect(bar.querySelector('[data-batch-plan-overlay]')).not.toBeNull()
    expect(bar.querySelector('[data-batch-plan-cost]')?.textContent).toBe(label)
  })
})
