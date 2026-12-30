import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { VendorPriceRough } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { SampleFacts } from '../model/sampleFacts'
import '../../../i18n'
import { sampleFinalCredits, sendCostState, useSendCost, type SendCost } from './useSendCost'

const rough: VendorPriceRough = {
  kind: 'rough', mediaKind: 'video', basis: 'official-tier', sourceReason: 'tiered', unit: 'usd', usd: 2,
  credits: 20, creditsConversionAsOf: '2026-11-23', origin: 'snapshot', asOf: '2026-12-20', source: 'test', vendorName: 'Cloud',
}
vi.mock('./useNodePricePreview', () => ({
  useNodePricePreview: () => ({ vendorKey: 'cloud', quote: rough, pending: false }),
  readPricePreviewOnce: async () => rough,
  sampleFinalPriceRequest: () => ({ vendorKey: 'cloud' }),
}))

it('exposes the rough pill without a quote for downstream consumers or the confirmation button', async () => {
  expect(sendCostState({ vendorKey: 'cloud', quote: rough, pending: false }, { idle: true })).toEqual({ kind: 'rough', rough })
  const seen: SendCost[] = []
  function Probe() {
    const cost = useSendCost({} as GenerationCanvasNode, { nodes: [], edges: [] }, { idle: true })
    seen.push(cost)
    return null
  }
  renderToStaticMarkup(React.createElement(Probe))
  expect(seen[0]?.credits).toMatch(/^约 /)
  expect(seen[0]).toMatchObject({ hudEstimate: expect.stringMatching(/^~\d/) })
  expect(seen[0]?.description).toContain('Cloud')
  expect(seen[0]?.quote).toBeUndefined()
  expect(seen[0]).not.toHaveProperty('quote')
  expect(seen[0]?.unitOptions).toHaveLength(3)
  expect(await sampleFinalCredits({} as SampleFacts, '1080p', 'en')).toBeUndefined()
})
