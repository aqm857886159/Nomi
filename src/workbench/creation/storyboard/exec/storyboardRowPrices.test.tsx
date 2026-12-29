/**
 * 分镜表每行「生成」上的价：什么时候问、问几次、旧数留多久（真挂那一层，计时器是假的、价由测试手动回）。
 * 问的是不是真要发的那一份，在 `electron/parity/storyboardQuoteParity.matrix.test.ts`「单按一行」里对拍。
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VendorPriceRequest } from '../../../../../electron/shared/contracts/vendorPricePreview'
import { zhGenerationCommon } from '../../../../i18n/locales/generationCommon'
import { createReactTestRenderer } from '../../../ai/v4/testReactRenderer'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'

const harness = vi.hoisted(() => ({ reads: [] as Array<{ seconds: number; resolve: (quote: unknown) => void }> }))
vi.mock('./storyboardRowDrafts', () => ({
  lazyModelEntryIndex: () => async () => new Map(),
  shotRowArgs: async () => ({}),
  shotRowDrafts: async (_ctx: unknown, shot: { durationSec: number }) => {
    if (shot.durationSec < 0) throw new Error('没有可用模型')
    return [{ price: { rowId: 'r', request: { vendorKey: 'apimart', request: { kind: 'text_to_video', prompt: '', extras: { seconds: shot.durationSec } } } } }]
  },
  anchorCardArgs: async () => null,
  anchorCardDraft: async () => null,
}))
vi.mock('../../../common/useVendorPreference', () => { const order: string[] = []; return { useVendorPreferenceOrder: () => order } })

import { PRICE_DEBOUNCE_MS, PRICE_HOLD_MS } from '../../../generationCanvas/spend/useNodePricePreview'
import { StoryboardRowPricesProvider } from '../StoryboardRowPricesProvider'
import { StoryboardRowCostsContext } from './storyboardRowPrices'
import type { AnchorCardRuntime, ShotRowStatus, StoryboardRowRuntime } from './storyboardRowStatus'

const about = (value: string) => zhGenerationCommon.composer.sendCost.amount.about.replace('{{amount}}', value)
const price = (usd: number) => ({ kind: 'estimate', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', usd, source: 'fake' })
const shot = (index: number, durationSec: number, prompt = '挤一点护手霜'): PlanShot => ({ index, shotId: `shot-${index}`, shotKind: 'video', durationSec, anchorIds: [], prompt })
const NO_CARDS: AnchorCardRuntime[] = []

function mount() {
  const frames: Array<Record<string, string | null>> = []
  function Probe() {
    frames.push(Object.fromEntries([...React.useContext(StoryboardRowCostsContext)].map(([row, label]) => [row, label?.text ?? null])))
    return null
  }
  const renderer = createReactTestRenderer()
  const flush = async () => { for (let i = 0; i < 40; i++) { await Promise.resolve(); renderer.flushPassiveEffects() } }
  return {
    frames,
    async show(shots: PlanShot[], { status = 'ready' as ShotRowStatus, designId = 'design-1' } = {}) {
      const plan: StoryboardPlan = { title: '护手霜', anchors: [], shots }
      const rows = shots.map((row) => ({ shot: row, mode: null, exec: { status } }) as unknown as StoryboardRowRuntime)
      renderer.render(<StoryboardRowPricesProvider documentId="doc" designId={designId} plan={plan} rows={rows} cards={NO_CARDS}><Probe /></StoryboardRowPricesProvider>)
      await flush()
    },
    async advance(ms: number) { vi.advanceTimersByTime(ms); await flush() },
    async answer(usd: number) { harness.reads.splice(0).forEach((read) => read.resolve(price(usd * read.seconds))); await flush() },
    close: () => renderer.close(),
  }
}

beforeEach(() => {
  harness.reads.length = 0
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('window', { nomiDesktop: { onboarding: { vendorPricePreview: (payload: VendorPriceRequest) => new Promise((resolve) => {
    harness.reads.push({ seconds: (payload.request.extras as { seconds: number }).seconds, resolve })
  }) } } })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('分镜行上的价', () => {
  it('几行问的是同一份就只问一次，每一行都印上', async () => {
    const table = mount()
    await table.show([shot(1, 5), shot(2, 5), shot(3, 4)])
    await table.advance(PRICE_DEBOUNCE_MS)
    expect(harness.reads.map((read) => read.seconds)).toEqual([5, 4])
    await table.answer(0.1)
    expect(table.frames.at(-1)).toEqual({ 'shot:shot-1': about('$0.50'), 'shot:shot-2': about('$0.50'), 'shot:shot-3': about('$0.40') })
    table.close()
  })

  it('改提示词：数字不动，不重问，也不重画', async () => {
    const table = mount()
    await table.show([shot(1, 5)])
    await table.advance(PRICE_DEBOUNCE_MS)
    await table.answer(0.1)
    await table.show([shot(1, 5, '挤一点护手霜，慢慢抹开')])
    const painted = table.frames.length
    await table.advance(PRICE_DEBOUNCE_MS)
    await table.advance(PRICE_HOLD_MS)
    expect(harness.reads).toEqual([])
    expect(table.frames.length).toBe(painted)
    expect(table.frames.at(-1)).toEqual({ 'shot:shot-1': about('$0.50') })
    table.close()
  })

  it('改了秒数：只问改的那一行；旧数最多再留 300 毫秒，别的行一直在', async () => {
    const table = mount()
    await table.show([shot(1, 5), shot(2, 4)])
    await table.advance(PRICE_DEBOUNCE_MS)
    await table.answer(0.1)
    await table.show([shot(1, 10), shot(2, 4)])
    await table.advance(PRICE_DEBOUNCE_MS)
    expect(harness.reads.map((read) => read.seconds)).toEqual([10])
    expect(table.frames.at(-1)).toEqual({ 'shot:shot-1': about('$0.50'), 'shot:shot-2': about('$0.40') })
    await table.advance(PRICE_HOLD_MS)
    expect(table.frames.at(-1)).toEqual({ 'shot:shot-2': about('$0.40') })
    await table.answer(0.1)
    expect(table.frames.at(-1)).toEqual({ 'shot:shot-1': about('$1.00'), 'shot:shot-2': about('$0.40') })
    table.close()
  })

  it('没有「生成」可按的行不问价；换一份方案，不带着上一份的数', async () => {
    const table = mount()
    await table.show([shot(1, 5)], { status: 'done' })
    await table.advance(PRICE_DEBOUNCE_MS)
    expect(harness.reads).toEqual([])
    await table.show([shot(1, 5)])
    await table.advance(PRICE_DEBOUNCE_MS)
    await table.answer(0.1)
    expect(table.frames.at(-1)).toEqual({ 'shot:shot-1': about('$0.50') })
    await table.show([shot(1, 4)], { designId: 'design-2' })
    expect(table.frames.at(-1)).toEqual({})
    table.close()
  })

  it('还没有能用的模型：那一行不印价，别的行照印', async () => {
    const table = mount()
    await table.show([shot(1, -1), shot(2, 4)])
    await table.advance(PRICE_DEBOUNCE_MS)
    await table.answer(0.1)
    expect(table.frames.at(-1)).toEqual({ 'shot:shot-1': null, 'shot:shot-2': about('$0.40') })
    table.close()
  })
})
