// @vitest-environment jsdom
// 拆解表对他说的话要是真的：还在拆不写「0 镜」，停了不写「失败」，没读出来不写「生成失败」。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../../../i18n'
import { tagNomiError } from '../../../../../electron/shared/nomiErrorCodes'
import { desktopT } from '../../../../../electron/desktopStrings'
import type { DeconstructionShotTableDocument } from '../../../../../electron/shared/canvas/shotTable'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { createDeconstructionShotTable } from './shotTableFacts'
import ShotTableNode from './ShotTableNode'
import { resetCatalogStoreForTests } from '../../../../config/modelCatalogCache'
import { seedShotTableCatalog } from './shotTableCatalog.testkit'
import { getAssistantModelPref, setAssistantModelPref } from '../../../ai/assistantModelPref'
import type { VendorPriceRequest } from '../../../../../electron/shared/contracts/vendorPricePreview'
import { PRICE_DEBOUNCE_MS } from '../../spend/useNodePricePreview'

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

async function shows(density: 'card' | 'full', source: Partial<DeconstructionShotTableDocument['source']>, rows: DeconstructionShotTableDocument['rows'] = [], shot?: Pick<GenerationCanvasNode, 'result'>): Promise<string> {
  const table = createDeconstructionShotTable('film', '参考片')
  table.view.density = density
  Object.assign(table.source, source)
  table.rows = rows
  const node = { id: 'table', kind: 'shot_table' as const, title: '参考片', position: { x: 0, y: 0 }, size: { width: 960, height: 420 }, status: 'idle' as const, meta: { shotTable: table } }
  const filmed = shot && { id: 'shot', kind: 'video' as const, title: '', prompt: 'p', position: { x: 0, y: 0 }, meta: { learnedFrom: { tableNodeId: 'table', rowIds: [], seconds: 3 } }, ...shot }
  await act(async () => {
    useGenerationCanvasStore.setState({ nodes: filmed ? [node, filmed] : [node], edges: [] })
    root.render(<MantineProvider><ShotTableNode node={node} selected={false} /></MantineProvider>)
  })
  return host.textContent ?? ''
}
const NONE = () => i18n.t('shotTable.count', { count: 0 })

it('还在拆：远看的小卡和近看的表写同一句「读到第几镜」', async () => {
  const reading = { status: 'running' as const, phase: 1 as const, progressDetail: desktopT('deconstruct.progressShots', { done: '3', total: '8' }) }
  const far = await shows('card', reading)
  expect(far).toContain(reading.progressDetail)
  expect(far).not.toContain(NONE())
  const near = await shows('full', reading)
  expect(near).toContain(reading.progressDetail)
  expect(near).not.toContain(NONE())
  // 刚起步、还没有细话：说在哪个阶段。
  expect(await shows('card', { status: 'running', phase: 0, progressDetail: undefined })).toContain(i18n.t('generationCommon.node.deconstruct.phaseCuts'))
})

it('拆到一半停了，一镜都还没落表：小卡说停了，不写「0 镜」', async () => {
  const far = await shows('card', { status: 'interrupted' })
  expect(far).toContain(i18n.t('shotTable.stoppedPartway'))
  expect(far).not.toContain(NONE())
})

it.each(['full', 'card'] as const)('有报价等确认、结果尚未落表：%s 不能用空表行数冒充镜头数', async density => {
  const text = await shows(density, { status: 'failed', errorMessage: tagNomiError('price-changed', 'different wording') })
  expect(text).not.toContain(NONE())
  if (density === 'card') expect(text).toContain(i18n.t('shotTable.stoppedPartway'))
})

it('有几镜没读出来：认得出原因就写原因，认不出只说没读出来', async () => {
  const unread = (failureReason: string) => [{ rowId: 'r1', order: 1, startSeconds: 0, endSeconds: 2, durationSeconds: 2, carriedOver: false, visionFailed: true, failureReason, cells: {} }]
  const said = async (raw: string) => {
    await shows('full', { status: 'ready' }, unread(raw))
    return host.querySelector('[data-testid="shot-table-vision-failure-summary"]')?.textContent ?? ''
  }
  const unknown = await said('zzz')
  expect(unknown).toContain(i18n.t('shotTable.visionUnread', { count: 1 }))
  expect(unknown).not.toContain(i18n.t('generationCommon.observability.error.unknown.reason'))
  expect(await said('HTTP 402: insufficient balance')).toContain(i18n.t('shotTable.visionFailedSummary', { count: 1, reason: i18n.t('generationCommon.observability.error.balance.reason') }))
})

it('已拆片但没有可关联实收：还没拍也照实说拆片费用未知，尚未拆片才不记这笔', async () => {
  const unknown = i18n.t('shotTable.remade.spentUnknown')
  expect(await shows('full', { status: 'ready' }, [], { result: { id: 'r', type: 'video', url: 'nomi-local://r.mp4', taskId: 't', createdAt: 1 } })).toContain(unknown)
  expect(await shows('full', { status: 'ready' }, [], {})).toContain(unknown)
  expect(await shows('full', { status: 'idle' }, [], {})).not.toContain(unknown)
})

it('翻拍费用：已经读片的一笔没有可关联实收就保持未知；换读图偏好也不改已经拍过的实收', async () => {
  resetCatalogStoreForTests()
  seedShotTableCatalog(true)
  const oldPref = getAssistantModelPref()
  const before = { vendorKey: 'reader-1', modelKey: 'gemini-3.5-flash' }
  const after = { vendorKey: 'reader-2', modelKey: 'gemini-3.5-flash' }
  let active = before
  let price = 1
  const estimateDeconstruction = vi.fn(async () => ({ quoteId: 'now', vision: { ...active, price: null }, transcribe: null }))
  const vendorPricePreview = vi.fn(async (_request: VendorPriceRequest) => ({
    kind: 'estimate' as const, origin: 'catalog' as const, source: 'catalog:now', unit: 'credits' as const, credits: price,
  }))
  vi.stubGlobal('nomiDesktop', { video: { estimateDeconstruction }, onboarding: { vendorPricePreview } })
  const row = { rowId: 'r1', order: 1, startSeconds: 0, endSeconds: 2, durationSeconds: 2, carriedOver: false, cells: {} }
  const paid = { result: { id: 'r', type: 'video' as const, url: 'nomi-local://r.mp4', taskId: 't', createdAt: 1,
    settledCredits: 2, provenance: { provider: 'reader-1', timestamp: 1 } } }
  const costLine = () => host.querySelector('[data-testid="remade-cost"]')?.textContent ?? ''
  const receiptPrice = i18n.t('generationCommon.composer.sendCost.amount.credits', { value: '2' })
  const spent = i18n.t('shotTable.remade.spentAtLeast', { price: receiptPrice })
  try {
    vi.useFakeTimers()
    await act(async () => setAssistantModelPref(before))
    await shows('full', { status: 'ready' }, [row], paid)
    await act(async () => vi.advanceTimersByTimeAsync(PRICE_DEBOUNCE_MS * 2))
    expect(costLine()).toContain(spent)
    const oldCost = costLine()
    expect(oldCost).toContain(i18n.t('shotTable.remade.costReading'))
    expect(oldCost).toContain(i18n.t('generationCommon.production.batch.unknown'))
    active = after
    price = 9
    await act(async () => setAssistantModelPref(after))
    await shows('full', { status: 'ready', visionModel: after }, [row], paid)
    await act(async () => vi.advanceTimersByTimeAsync(PRICE_DEBOUNCE_MS * 2))
    expect(costLine()).toBe(oldCost)
    expect(estimateDeconstruction).not.toHaveBeenCalled()
    expect(vendorPricePreview.mock.calls.every(([request]) => request.request.kind !== 'image_to_prompt')).toBe(true)
  } finally {
    await act(async () => root.render(null))
    setAssistantModelPref(oldPref)
    vi.useRealTimers()
    resetCatalogStoreForTests()
  }
})
