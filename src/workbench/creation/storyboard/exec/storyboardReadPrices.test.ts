// 单子 #464 条 7：问「这三镜要花多少钱」，助手通过 look_at_canvas 读得到与生成按钮一致的约价，真没价目的才写「价未知」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import type { PlanAnchor, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import type { VendorPricePreview, VendorPriceRequest } from '../../../../../electron/shared/contracts/vendorPricePreview'

vi.mock('./storyboardRowDrafts', () => ({
  currentShotRows: async (_ctx: unknown, shots: readonly PlanShot[]) => shots.map((shot) => ({ shot, mode: null })),
  lazyModelEntryIndex: () => async () => new Map(),
  shotRowArgs: async () => ({}),
  shotRowDrafts: async (_ctx: unknown, shot: PlanShot) => [{
    price: {
      rowId: shot.shotId ?? `shot-${shot.index}`,
      request: {
        vendorKey: shot.modelVendor ?? 'apimart',
        request: {
          kind: 'text_to_video',
          prompt: '',
          extras: { modelKey: shot.modelKey ?? 'kling-v2-master', seconds: shot.durationSec },
        },
      } satisfies VendorPriceRequest,
    },
  }],
  anchorCardArgs: async (_ctx: unknown, anchor: PlanAnchor) => (anchor.carrier === 'text' ? null : {}),
  anchorCardDraft: async (_ctx: unknown, anchor: PlanAnchor) => ({
    price: {
      rowId: anchor.id,
      request: {
        vendorKey: anchor.modelVendor ?? 'apimart',
        request: {
          kind: 'text_to_image',
          prompt: '',
          extras: { modelKey: anchor.modelKey ?? 'gpt-image-2' },
        },
      } satisfies VendorPriceRequest,
    },
  }),
}))

import { useWorkbenchStore } from '../../../workbenchStore'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { setSendCostUnit } from '../../../generationCanvas/spend/sendCostUnitStore'
import { createCanvasLaneTools } from '../../../../../electron/agentLane/laneCanvasTools'
import { readAgentPricedOverview } from './storyboardReceiptCosts'
import { cardPriceKey, readStoryboardRowPrices, shotPriceKey, storyboardRowCost, storyboardRowRequests } from './storyboardRowPrices'
import { currentShotRows } from './storyboardRowDrafts'

const pricedQuote = (usd: number, credits: number): VendorPricePreview => ({
  kind: 'estimate',
  origin: 'snapshot',
  asOf: '2026-12-25',
  unit: 'usd',
  usd,
  credits,
  creditsConversionAsOf: '2026-12-25',
  vendorName: 'APIMart',
  source: 'https://apimart.ai/pricing',
})

const unknownQuote = (): VendorPricePreview => ({
  kind: 'unknown',
  reason: 'not-listed',
  asOf: '2026-12-25',
  vendorName: 'Custom',
})

const plan = (modelKey: string, modelVendor: string): StoryboardPlan => ({
  title: '护手霜短片',
  aspectRatio: '9:16',
  anchors: [],
  shots: [1, 2, 3].map((index) => ({
    index,
    shotId: `shot-${index}`,
    shotKind: 'video' as const,
    durationSec: 5,
    anchorIds: [],
    prompt: `第 ${index} 镜护手霜画面`,
    modelKey,
    modelVendor,
  })),
})

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  setSendCostUnit('credits')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({
    doc: [{
      id: 'op-cream',
      documentId: 'doc',
      title: '护手霜短片',
      plan: plan('kling-v2-master', 'apimart'),
      committed: false,
      status: 'draft',
      sourceDocumentUpdatedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    }],
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  setSendCostUnit('credits')
})

describe('问「这三镜要花多少钱」：look_at_canvas 返回与生成按钮一致的约价（#464 条 7）', () => {
  it('画布还是空的（创作/分镜页未放入画布），look_at_canvas 仍读得出三镜约价与合计，和生成按钮逐字一致', async () => {
    vi.stubGlobal('window', {
      nomiDesktop: {
        onboarding: {
          vendorPricePreview: async (_payload: VendorPriceRequest) => pricedQuote(0.429, 4.29),
        },
      },
    })
    const design = useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc![0]!
    const ctx = { documentId: 'doc', designId: design.id, plan: design.plan }
    const rows = await currentShotRows(ctx, design.plan.shots)
    const { prices } = await readStoryboardRowPrices(await storyboardRowRequests(ctx, { shots: rows, cards: [] }))
    const buttonCost = storyboardRowCost(prices.get(shotPriceKey(design.plan.shots[0]!)) ?? [], i18n.t.bind(i18n), i18n.language, 'credits')!.text

    const lookAtCanvas = createCanvasLaneTools({
      read: async () => ({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }),
      readPricedOverview: async () => readAgentPricedOverview({ documentId: 'doc' }),
      write: async () => { throw new Error('read only') },
    }).find((t) => t.name === 'look_at_canvas')!

    const res = await lookAtCanvas.execute({}, { toolCallId: 'look-price', signal: new AbortController().signal })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.text).toContain('护手霜短片')
    expect(res.text).toContain(`cost=${buttonCost}`)
    expect(res.text).toContain('shot-1')
    expect(res.text).toContain('shot-2')
    expect(res.text).toContain('shot-3')
    expect(res.text).toContain('约 12.87 积分')
  })

  it('真没有价目的模型，才标「价未知」；有价目的不标未知', async () => {
    vi.stubGlobal('window', {
      nomiDesktop: {
        onboarding: {
          vendorPricePreview: async (_payload: VendorPriceRequest) => unknownQuote(),
        },
      },
    })
    const lookAtCanvas = createCanvasLaneTools({
      read: async () => ({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }),
      readPricedOverview: async () => readAgentPricedOverview({ documentId: 'doc' }),
      write: async () => { throw new Error('read only') },
    }).find((t) => t.name === 'look_at_canvas')!

    const res = await lookAtCanvas.execute({}, { toolCallId: 'look-unknown', signal: new AbortController().signal })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.text).toContain('cost=价未知')
    expect(res.text).toContain('镜头合计=价未知')
  })

  it('参考卡也有约价：和参考卡「生成」按钮一致，且跟随单位切换（人民币）', async () => {
    vi.stubGlobal('window', {
      nomiDesktop: {
        onboarding: {
          vendorPricePreview: async (_payload: VendorPriceRequest) => pricedQuote(0.1, 1.0),
        },
      },
    })
    setSendCostUnit('cny')
    const store = useWorkbenchStore.getState()
    const current = store.storyboardDesignsByDocumentId.doc![0]!
    const withAnchor: StoryboardPlan = {
      ...current.plan,
      anchors: [{ id: 'anchor-1', kind: 'prop', name: '护手霜主体', description: '磨砂铝管', carrier: 'visual', modelKey: 'gpt-image-2', modelVendor: 'apimart' }],
    }
    store.hydrateStoryboardDesigns({ doc: [{ ...current, plan: withAnchor }] })
    const ctx = { documentId: 'doc', designId: current.id, plan: withAnchor }
    const { prices } = await readStoryboardRowPrices(await storyboardRowRequests(ctx, { shots: [], cards: withAnchor.anchors }))
    const cardCost = storyboardRowCost(prices.get(cardPriceKey(withAnchor.anchors[0]!)) ?? [], i18n.t.bind(i18n), i18n.language, 'cny')!.text

    const overview = await readAgentPricedOverview({ documentId: 'doc' })
    expect(overview.storyboards[0]?.anchors[0]?.cost).toBe(cardCost)
    expect(cardCost).toContain('¥')
  })
})
