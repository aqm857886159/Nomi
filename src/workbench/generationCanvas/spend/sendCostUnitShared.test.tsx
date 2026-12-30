// 约价单位只有一份偏好、一个格式化函数（D-1126-sd-cost-unit）：发送键、节点下方「出高清」「重拍样片」、
// 第二次出高清确认框主钮四处都从 sendCostPillText + 发送键那份单位偏好出同一句字。
// 切一次单位，四处一起变；三种单位都是估价、都写「约」（用户 12-20 拍板），单位写成字、不画硬币（用户 12-27）。价是钉住的替身（不走真价目）。
import i18n from '../../../i18n'
import React from 'react'
import { MantineProvider } from '@mantine/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { sampleRowOf } from '../model/sampleFacts'
import { sendCostPillText } from './sendCostFormat'
import { resetSendCostUnitForTest, setSendCostUnit, type SendCostUnit } from './sendCostUnitStore'

const HOUR = 3_600_000
const T0 = 1_800_000_000_000
const QUOTE: VendorPricePreview = { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', usd: 2.16, credits: 21.6, creditsConversionAsOf: '2026-11-23', source: 'test-fixture' }
const env = vi.hoisted(() => ({ now: 0 }))

vi.mock('./useNodePricePreview', async (importOriginal) => {
  const priced = { vendorKey: 'apimart', quote: QUOTE, pending: false }
  return {
    ...(await importOriginal<typeof import('./useNodePricePreview')>()),
    useNodePricePreview: () => priced,
    usePricePreview: () => priced,
    sampleFinalPriceRequest: () => ({ vendorKey: 'apimart' }),
    readPricePreviewOnce: async () => priced.quote,
  }
})
vi.mock('../../observability/useGenerationFeedback', () => ({ useGenerationFeedbackClockValue: (read: (now: number) => unknown) => read(env.now) }))
vi.mock('../nodes/composerGraphSnapshot', () => ({ useComposerGraph: () => ({ nodes: [], edges: [] }) }))
vi.mock('../nodes/nodeOutsideRows', () => ({ useNodeOutsideRowsHidden: () => false }))
vi.mock('../runner/generationRunController', () => ({ confirmAndRunNode: vi.fn() }))
vi.mock('../nodes/composerRun', () => ({ startGenerationFromComposer: vi.fn() }))

const { useSendCost, sampleFinalCredits } = await import('./useSendCost')
const { ComposerSendButton } = await import('../nodes/ComposerSendButton')
const { NodeSampleRow } = await import('../nodes/sampleRow/NodeSampleRow')
const { SpendConfirmDialog } = await import('./SpendConfirmDialog')
const { confirmGenerationResend, useSpendConfirmStore } = await import('./spendConfirm')

const sampleArchetype = { id: 'seedance-2.5-apimart-sample', modeId: 'text_to_video' }
const sampleNode = {
  id: 'n1', kind: 'video', title: 'v', position: { x: 0, y: 0 }, status: 'success', history: [], runs: [],
  result: {
    id: 's1', type: 'video', url: 'nomi-local://asset/p/s1.mp4', taskId: 'draft-1', model: 'doubao-seedance-2.5-sample', createdAt: T0,
    provenance: { provider: 'apimart', timestamp: T0, params: { extras: { archetype: sampleArchetype, modelKey: 'doubao-seedance-2.5-sample', modelVendor: 'apimart' } } },
  } as unknown as GenerationNodeResult,
  meta: { modelKey: 'doubao-seedance-2.5-sample', modelVendor: 'apimart', archetype: sampleArchetype },
} as GenerationCanvasNode

/** 各处共享完整文字，浮框的圆形发送键另取紧凑写法。 */
function SendKey({ hud = false }: { hud?: boolean }): React.JSX.Element {
  const cost = useSendCost(sampleNode, { nodes: [], edges: [] }, { idle: true })
  return (
    <ComposerSendButton
      ariaLabel="send"
      onClick={() => undefined}
      cost={cost.description ? { ...cost, credits: hud ? cost.hudEstimate ?? cost.credits : cost.credits, description: cost.description } : undefined}
    />
  )
}

type Printed = { unit: string; text: string }
/** 一处约价的样子：data-*-unit 那一格里原样的内容（画了图标会露出标签，比不上纯字）。 */
function amountAt(html: string, attr: string): Printed {
  const open = new RegExp(`<(button|span)[^>]*${attr}="([a-z]+)"[^>]*>`).exec(html)
  if (!open) throw new Error(`没找到 ${attr}`)
  const rest = html.slice(open.index + open[0].length)
  const inner = rest.slice(0, rest.indexOf(`</${open[1]}>`))
  return { unit: open[2], text: inner }
}

async function confirmPrimary(unit: string): Promise<Printed> {
  const facts = sampleRowOf(sampleNode)
  if (!facts) throw new Error('样片事实没读出来')
  const price = await sampleFinalCredits(facts.sample, '1080p', i18n.language)
  // 同 generationRunController 第二次出高清那一句：价原样交给确认框。
  const decision = confirmGenerationResend({ resultUnknown: false, kind: 'video', secondSampleFinal: { resolution: '1080p', ...(price ? { credits: price } : {}) } })
  const server = useSpendConfirmStore.getInitialState()
  const saved = server.pending
  server.pending = useSpendConfirmStore.getState().pending
  try {
    const html = renderToStaticMarkup(<MantineProvider env="test"><SpendConfirmDialog /></MantineProvider>)
    const open = /<span[^>]*data-spend-confirm-credits=""[^>]*>/.exec(html)
    if (!open) throw new Error('确认框主钮上没有价')
    const rest = html.slice(open.index + open[0].length)
    return { unit, text: rest.slice(0, rest.indexOf('</span>')) }
  } finally {
    server.pending = saved
    useSpendConfirmStore.getState().resolvePending(false)
    await decision
  }
}

async function fourPlaces(unit: SendCostUnit): Promise<Record<'send' | 'hd' | 'redraft' | 'confirm', Printed>> {
  env.now = T0 + HOUR
  const send = amountAt(renderToStaticMarkup(<SendKey />), 'data-send-cost-unit')
  const hd = amountAt(renderToStaticMarkup(<NodeSampleRow node={sampleNode} onFeedback={() => undefined} />), 'data-sample-cost-unit')
  env.now = T0 + 168 * HOUR
  const redraft = amountAt(renderToStaticMarkup(<NodeSampleRow node={sampleNode} onFeedback={() => undefined} />), 'data-sample-cost-unit')
  return { send, hd, redraft, confirm: await confirmPrimary(unit) }
}

beforeEach(() => resetSendCostUnitForTest('credits'))
afterEach(() => resetSendCostUnitForTest('credits'))

describe('约价单位：发送键、出高清、重拍样片、确认框主钮同一份偏好、同一个格式化函数', () => {
  it('切一次单位，四处一起变，印的是同一句，不画硬币', async () => {
    const seen: Record<SendCostUnit, Awaited<ReturnType<typeof fourPlaces>>> = {} as never
    for (const unit of ['credits', 'cny', 'usd'] as const) {
      setSendCostUnit(unit)
      seen[unit] = await fourPlaces(unit)
      const expected = sendCostPillText(QUOTE, i18n.language, unit, i18n.t.bind(i18n))
      const hud = amountAt(renderToStaticMarkup(<SendKey hud />), 'data-send-cost-unit')
      const prefix: string = i18n.t('generationCommon.composer.sendCost.amount.about', { amount: '' })
      expect(expected.startsWith(prefix)).toBe(true)
      expect(hud).toEqual({ unit, text: `~${expected.slice(prefix.length)}` })
      for (const [place, amount] of Object.entries(seen[unit])) {
        expect({ place, ...amount }).toEqual({ place, unit, text: expected })
      }
    }
    expect(seen.credits.send.text).toBe('约 21.6 积分')
    // 三种单位印出来的字互不相同：四处确实跟着切了，不是碰巧一样。
    expect(new Set([seen.credits.send.text, seen.cny.send.text, seen.usd.send.text]).size).toBe(3)
  })
})
