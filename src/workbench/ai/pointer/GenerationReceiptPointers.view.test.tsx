// @vitest-environment jsdom
// 打开和关闭出价共用一组指向，关闭后每次渲染都从画布读回结果。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./revealNodeFromChat', () => ({ revealNodeFromChat: vi.fn(), returnToChat: vi.fn() }))

import i18n from '../../../i18n'
import { enModelDisplayText } from '../../../i18n/locales/modelDisplayText'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { KLING_3_ARCHETYPE } from '../../../../electron/shared/videoCapabilities/kling'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { createSpendOfferRowsStore, SpendOfferRowsContext, type SpendOfferRows } from '../v4/spendCardOfferRows'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { generationFeedback } from '../../observability/generationFeedback'
import { revealNodeFromChat } from './revealNodeFromChat'
import { GenerationReceiptPointers } from './GenerationReceiptPointers'
import { NodePointer } from './NodePointer'

let host: HTMLDivElement
let root: Root
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)]
const rows = () => all('[data-node-pointer="line"]')
const receipt = () => host.querySelector<HTMLElement>('[data-v4-block="generation-receipt-line"]')

const video = (id: string): GenerationCanvasNode => ({
  id, kind: 'video', title: `shot-${id}`, prompt: '', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle',
  meta: { modelKey: 'seedance-2', modelVendor: 'apimart', aspect_ratio: '16:9', duration: 4 },
} as GenerationCanvasNode)

const offer = (count: number, patch: Partial<SpendOfferRows> = {}): SpendOfferRows => ({
  operationId: 'op-1',
  pointers: Array.from({ length: count }, (_, index) => ({
    shotId: `s${index}`, nodeId: `n${index}`, shotRef: `镜 ${index + 1}`, removed: false,
    exclusion: index === 1 ? 'restore' as const : 'exclude' as const,
  })),
  busy: false,
  onExclude: vi.fn(),
  onRestore: vi.fn(),
  ...patch,
})

async function mount(operationId: string, value: SpendOfferRows | null, stopped = false): Promise<void> {
  const store = createSpendOfferRowsStore()
  store.setState({ offer: value })
  await act(async () => root.render(<SpendOfferRowsContext.Provider value={store}><GenerationReceiptPointers operationId={operationId} stopped={stopped} /></SpendOfferRowsContext.Provider>))
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: Array.from({ length: 12 }, (_, index) => video(`n${index}`)), edges: [], groups: [] }, 'project-receipt')
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  useProductionCanvasLandingStore.getState().reset()
  useGenerationQueueStore.setState({ entries: [] })
  vi.clearAllMocks()
})

function closedBatch(nodes: GenerationCanvasNode[], stop?: 'sent' | 'unsent') {
  const at = '2026-12-19T00:00:00Z'
  const shotIds = nodes.map(node => node.id)
  const run = {
    runId: 'batch', gates: [], jobs: [],
    generationPlan: {
      operationId: 'op-1',
      shots: shotIds.map(shotId => ({ shotId, nodeId: shotId })),
      presentations: [{
        shotIds, fromGate: 0, openedAt: at, closed: { at, by: stop === 'unsent' ? 'stopped' : 'handed_to_canvas' },
        handOvers: stop === 'unsent' ? [] : shotIds.map(shotId => ({ shotId, by: 'gesture', at, canvasRunId: `canvas-${shotId}`, settled: { at, outcome: 'accepted' } })),
      }],
    },
  }
  useProductionCanvasLandingStore.getState().setRuns('project-receipt', { batch: run } as never)
  useGenerationCanvasStore.setState({ nodes })
}

/** 一条都没失败、只是没出全：平平地说出好了几条，没有图标、不转圈、不用警示色。 */
function expectQuietCount(copy: string): void {
  const line = receipt()!
  expect(line.dataset.receiptPhase).toBe('incomplete')
  expect(line.className).toContain('text-nomi-ink-60')
  expect(line.className).not.toMatch(/warning|danger/)
  expect(line.textContent).toBe(copy)
  expect(line.querySelector('svg')).toBeNull()
  expect(all('.animate-spin')).toHaveLength(0)
}

/** 已删除的那一行：划掉的名字 | 状态那一小段。 */
function gone(): string {
  const row = host.querySelector('[data-node-pointer-face="removed"]')!
  return `${row.querySelector('.line-through')!.textContent}|${row.querySelector('[data-line-state]')?.textContent ?? ''}`
}

describe('GenerationReceiptPointers · the shots of one generation live in the chat', () => {
  it.each(['zh-CN', 'en'])('Stop at 42s, automatic result at 200s, then restore the saved run (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const image: GenerationCanvasNode = {
      ...video('n0'), kind: 'image', status: 'running',
      runs: [{ id: 'n0', status: 'running', startedAt: 0, updatedAt: 42000, taskId: 'submitted' }],
    }
    closedBatch([image], 'sent')
    const check = (expected: string) => {
      const line = receipt()!
      expect(line.textContent).toContain(expected)
      expect(line.className).not.toMatch(/danger|bg-/)
    }
    await mount('op-1', null, true)
    const ready = i18n.t('agentPanelV4.spendCard.receiptReady')
    const saved = JSON.stringify(useProductionCanvasLandingStore.getState().runs)
    check(i18n.t('agentPanelV4.spendCard.receiptFinishingImage'))
    const done: GenerationCanvasNode = {
      ...image, status: 'success',
      runs: [{ ...image.runs![0]!, status: 'success', updatedAt: 200000, completedAt: 200000 }],
    }
    await act(async () => { useGenerationCanvasStore.setState({ nodes: [done] }) })
    check(ready)
    await act(async () => {
      useGenerationCanvasStore.setState({ nodes: [{
        ...done, status: 'running',
        runs: [{ id: 'next', status: 'running', startedAt: 201000, updatedAt: 201000 }, ...done.runs!],
      }] })
    })
    check(ready)
    const nodes = JSON.stringify(useGenerationCanvasStore.getState().nodes)
    await act(async () => root.unmount())
    root = createRoot(host)
    useProductionCanvasLandingStore.getState().reset()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: JSON.parse(nodes), edges: [], groups: [] }, 'project-receipt')
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', JSON.parse(saved))
    await mount('op-1', null, true)
    check(ready)
  })

  it('stops before send even when a previous image succeeded', async () => {
    closedBatch([{ ...video('n0'), kind: 'image', status: 'success' }], 'unsent')
    await mount('op-1', null)
    expect(receipt()!.textContent).toContain(i18n.t('agentPanelV4.spendCard.receiptUnsent'))
  })

  it('offer open: every shot is on its own row, nothing folded, no receipt line yet; × and 恢复 sit beside the rows, never inside the row button', async () => {
    await mount('op-1', offer(12))
    expect(host.querySelector('[data-v4-block="generation-receipt-pointers"]')!.getAttribute('data-offer-open')).toBe('true')
    expect(rows()).toHaveLength(12)
    expect(receipt()).toBeNull()
    expect(all('[data-spend-exclusion="exclude"]')).toHaveLength(11)
    expect(all('[data-spend-exclusion="restore"]')).toHaveLength(1)
    expect(all('button button')).toHaveLength(0)
    expect(all('[data-node-pointer-row-dimmed="true"] [data-node-pointer-id]').map(row => row.dataset.nodePointerId)).toEqual(['n1'])
  })

  it('the row × and 恢复 call the host with that shot, and do not walk to the node', async () => {
    const value = offer(3)
    await mount('op-1', value)
    await act(async () => host.querySelector<HTMLElement>('[data-spend-exclusion="exclude"]')!.click())
    expect(value.onExclude).toHaveBeenCalledWith('s0')
    await act(async () => host.querySelector<HTMLElement>('[data-spend-exclusion="restore"]')!.click())
    expect(value.onRestore).toHaveBeenCalledWith('s1')
    expect(revealNodeFromChat).not.toHaveBeenCalled()
  })

  it('another generation’s record does not pick up this offer', async () => {
    await mount('op-other', offer(3))
    expect(host.childElementCount).toBe(0)
  })

  it.each(
    (['zh-CN', 'en'] as const).flatMap(locale => (['deleted', 'idle', 'recoverable'] as const).map(status => [locale, status] as const)),
  )('stops spinning and shows neutral count copy without warning color when the second image is %s (%s)', async (locale, status) => {
    await i18n.changeLanguage(locale)
    const image: GenerationCanvasNode = { ...video('n0'), kind: 'image', status: 'success' }
    const other: GenerationCanvasNode = { ...image, id: 'n1', status: 'idle' }
    closedBatch([image, other])
    useGenerationCanvasStore.setState({ nodes: status === 'deleted' ? [image] : [image, { ...other, status }] })
    await mount('op-1', null)
    expectQuietCount(i18n.t('agentPanelV4.spendCard.receiptGeneratedCountImage', { completed: 1 }))
    if (status === 'idle') expect(rows()[1]!.querySelector('[data-line-state]')!.textContent).toBe(i18n.t('agentPanelV4.spendCard.receiptNotGenerated'))
  })

  it.each(['zh-CN', 'en'] as const)('keeps detached shot (nodeId deleted by detachShotNodes) in total count as incomplete with original title (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const done: GenerationCanvasNode = { ...video('n0'), status: 'success' }
    const at = '2026-12-19T00:00:00Z'
    const detachedRun = {
      runId: 'batch', gates: [], jobs: [],
      generationPlan: {
        operationId: 'op-1',
        candidate: { candidateId: 'cand-1' },
        shots: [
          { shotId: 'n0', nodeId: 'n0' },
          { shotId: 'n1', canvasDetached: true, title: locale === 'en' ? 'Rain falls again' : '雨又落下' },
        ],
        presentations: [{
          shotIds: ['n0', 'n1'], fromGate: 0, openedAt: at, closed: { at, by: 'handed_to_canvas' },
          handOvers: [
            { shotId: 'n0', by: 'gesture', at, canvasRunId: 'canvas-n0', settled: { at, outcome: 'accepted' } },
            { shotId: 'n1', by: 'gesture', at, canvasRunId: 'canvas-n1', settled: { at, outcome: 'accepted' } },
          ],
        }],
      },
    }
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', { batch: detachedRun } as never)
    useGenerationCanvasStore.setState({ nodes: [done] })
    await mount('op-1', null)
    expectQuietCount(i18n.t('agentPanelV4.spendCard.receiptGeneratedCountVideo', { completed: 1 }))
    expect(gone()).toBe(`${i18n.t('generationList.shot', { index: '02' })} ${locale === 'en' ? 'Rain falls again' : '雨又落下'}|${i18n.t('nodePointer.deleted')}`)
  })

  it.each(['zh-CN', 'en'] as const)('shows only 已删除 / Deleted when a detached single-shot plan has no title (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const at = '2026-12-19T00:00:00Z'
    const singleDetachedRun = {
      runId: 'single', gates: [], jobs: [],
      generationPlan: {
        operationId: 'op-1',
        candidate: { candidateId: 'cand-1' },
        canvasDetached: true,
        presentations: [{
          shotIds: ['cand-1'], fromGate: 0, openedAt: at, closed: { at, by: 'handed_to_canvas' },
          handOvers: [{ shotId: 'cand-1', by: 'gesture', at, canvasRunId: 'canvas-c1', settled: { at, outcome: 'accepted' } }],
        }],
      },
    }
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', { single: singleDetachedRun } as never)
    useGenerationCanvasStore.setState({ nodes: [] })
    await mount('op-1', null)
    expect(gone()).toBe(`${i18n.t('nodePointer.deleted')}|`)
  })

  it.each(['zh-CN', 'en'] as const)('drops auto shot title on detached multi-shot row, keeping shot pill and 已删除 (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const at = '2026-12-19T00:00:00Z'
    const autoTitle = i18n.t('generationCommon.agentRuntime.shotTitle', { index: 2 })
    const autoDetachedRun = {
      runId: 'batch', gates: [], jobs: [],
      generationPlan: {
        operationId: 'op-1',
        candidate: { candidateId: 'cand-1' },
        shots: [
          { shotId: 'n0', nodeId: 'n0' },
          { shotId: 'n1', canvasDetached: true, title: autoTitle },
        ],
        presentations: [{
          shotIds: ['n0', 'n1'], fromGate: 0, openedAt: at, closed: { at, by: 'handed_to_canvas' },
          handOvers: [
            { shotId: 'n0', by: 'gesture', at, canvasRunId: 'canvas-n0', settled: { at, outcome: 'accepted' } },
            { shotId: 'n1', by: 'gesture', at, canvasRunId: 'canvas-n1', settled: { at, outcome: 'accepted' } },
          ],
        }],
      },
    }
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', { batch: autoDetachedRun } as never)
    useGenerationCanvasStore.setState({ nodes: [{ ...video('n0'), status: 'success' }] })
    await mount('op-1', null)
    expect(gone()).toBe(`${i18n.t('generationList.shot', { index: '02' })}|${i18n.t('nodePointer.deleted')}`)
  })

  it.each(['zh-CN', 'en'])('keeps receipt shot names literal and localizes only catalog models in card text and title (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const label = KLING_3_ARCHETYPE.label
    const option = { vendor: 'apimart', value: 'kling-v3', label }
    seedModelCatalogForTests(
      { ok: true, counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 }, byKind: [], issues: [] },
      [
        { kind: 'video', requiredMode: 'text_to_video', options: [option] },
        { kind: 'image', requiredMode: 'text_to_image', options: [] },
        { kind: 'audio', requiredMode: 'text_to_audio', options: [] },
      ],
    )
    const meta = { modelKey: option.value, modelVendor: option.vendor, duration: 5 }
    closedBatch([
      { ...video('n0'), title: label, status: 'success', meta },
      { ...video('n1'), status: 'success', meta: { ...meta, modelVendor: 'other', modelLabel: label } },
    ])
    try {
      await mount('op-1', null)
      const [shot] = rows()
      expect(shot.querySelector('[data-line-said]')?.textContent).toContain(label)
      expect(shot.title.split('\n')[0]).toBe(label)

      // 紧凑回执只列镜头。模型和时长由同一节点的指向卡片展示。
      await act(async () => root.render(<>
        <NodePointer subject={{ nodeId: 'n0' }} />
        <NodePointer subject={{ nodeId: 'n1' }} />
      </>))
      const expected = (locale === 'en' ? enModelDisplayText[label] : label) + ' · 5s'
      const cards = all('[data-node-pointer="card"]')
      expect(cards.map(card => {
        const detail = card.querySelector<HTMLElement>(':scope > span[title]:last-child')
        return [detail?.textContent, detail?.title]
      })).toEqual([
        [expected, expected], [label + ' · 5s', label + ' · 5s'],
      ])
      expect(cards[0].querySelector('[data-node-pointer-title]')?.textContent).toBe(label)
    } finally {
      resetCatalogStoreForTests()
    }
  })

  it.each(['zh-CN', 'en'])('reads live counts and verbatim canvas failures, with only one locate action per row (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const failed: GenerationCanvasNode = { ...video('n1'), status: 'error', error: 'Request timed out' }
    const done: GenerationCanvasNode = { ...video('n0'), status: 'success' }
    closedBatch([done, failed])
    await mount('op-1', null)
    const status = async (phase: string, copy: string, change?: () => void) => {
      if (change) await act(async () => change())
      expect(receipt()!.dataset.receiptPhase).toBe(phase)
      expect(receipt()!.textContent).toBe(copy)
    }
    await status('partial', i18n.t('agentPanelV4.spendCard.receiptPartialVideo', { completed: 1, failed: 1 }))
    expect(rows()[1]!.querySelector('[data-line-state]')!.textContent).toBe(generationFeedback(failed, Date.now())!.message)
    expect(all('button')).toHaveLength(2)
    await act(async () => rows()[1]!.click())
    expect(revealNodeFromChat).toHaveBeenCalledWith(expect.objectContaining({ nodeId: failed.id }))
    await status('failed', i18n.t('agentPanelV4.spendCard.receiptFailedVideo', { count: 2 }), () => useGenerationCanvasStore.setState({ nodes: [{ ...failed, id: done.id }, failed] }))
    await status('generating', i18n.t('agentPanelV4.spendCard.receiptGeneratingVideo', { completed: 1, count: 2 }), () => useGenerationCanvasStore.setState({ nodes: [done, { ...failed, status: 'running' }] }))
    await status('generated', i18n.t('agentPanelV4.spendCard.receiptGeneratedVideo', { count: 2 }), () => useGenerationCanvasStore.setState({ nodes: [done, { ...done, id: failed.id }] }))
    await status('generating', i18n.t('agentPanelV4.spendCard.receiptGeneratingVideo', { completed: 1, count: 2 }),
      () => useGenerationQueueStore.setState({ entries: [{ id: 'retry', nodeId: failed.id, state: 'queued', waveIndex: 0, batchId: 'retry', enqueuedAt: 1 }] }))
  })
})
