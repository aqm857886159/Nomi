// @vitest-environment jsdom
// 新装的人那一组行：等他点头时写「谁、第几条、说什么」，点了「生成」原地变成在出，出好变成那条的小图；老用户那一组一个字不变。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./revealNodeFromChat', () => ({ revealNodeFromChat: vi.fn(), returnToChat: vi.fn() }))

import i18n from '../../../i18n'
import { sumPricesByUnit } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { resetGenerationModelDefaultsForTest } from '../../generationCanvas/model/generationModelDefaults'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { createSpendOfferRowsStore, SpendOfferRowsContext, type SpendOfferRows } from '../v4/spendCardOfferRows'
import { GenerationReceiptPointers } from './GenerationReceiptPointers'
import { revealNodeFromChat } from './revealNodeFromChat'

const DIALOGUE = ['小周：您好，外卖到了。', '陈阿姨：小周？你是……', '']
const usd = (amount: number) => ({ kind: 'estimate' as const, origin: 'snapshot' as const, asOf: '2026-12-27', unit: 'usd' as const, usd: amount, source: 'test' })

function shots(patch: (index: number) => Partial<GenerationCanvasNode> = () => ({})): GenerationCanvasNode[] {
  return DIALOGUE.map((dialogue, index) => ({
    id: `n${index}`, kind: 'video', title: `镜${index + 1}`, prompt: `画面 ${index + 1}\n第二行`, categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle',
    meta: { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'mini' }, modelAuto: true, resolution: '480p', size: '9:16', duration: 5, dialogue },
    ...patch(index),
  } as unknown as GenerationCanvasNode))
}

const offer: SpendOfferRows = {
  operationId: 'op-1', busy: false, onExclude: vi.fn(), onRestore: vi.fn(),
  pointers: DIALOGUE.map((_, index) => ({ shotId: `s${index}`, nodeId: `n${index}`, shotRef: `镜 ${index + 1}`, removed: false, exclusion: 'exclude' as const })),
  asking: { nodeIds: ['n0', 'n1', 'n2'], totals: sumPricesByUnit(DIALOGUE.map(() => ({ vendorKey: 'apimart', price: usd(0.090756) }))) },
}

let host: HTMLDivElement
let root: Root
const store = createSpendOfferRowsStore()

const paint = (nodes: GenerationCanvasNode[]) => act(async () => useGenerationCanvasStore.setState({ nodes, edges: [], groups: [], isReady: true }))
const lines = () => [...host.querySelectorAll<HTMLElement>('[data-node-pointer="line"]')]

/** 主进程记下的那一份：这几条交出去了，卡已经收掉。 */
function handedOver(shotIds = ['s0', 's1', 's2']): void {
  const at = '2026-12-27T00:00:00Z'
  useProductionCanvasLandingStore.getState().setRuns('p1', { batch: {
    runId: 'batch', gates: [], jobs: [],
    generationPlan: {
      operationId: 'op-1', shots: DIALOGUE.map((_, index) => ({ shotId: `s${index}`, nodeId: `n${index}` })),
      presentations: [{
        shotIds: DIALOGUE.map((_, index) => `s${index}`), fromGate: 0, openedAt: at, closed: { at, by: 'handed_to_canvas' },
        handOvers: shotIds.map((shotId) => ({ shotId, by: 'gesture', at, canvasRunId: shotId, settled: { at, outcome: 'accepted' } })),
      }],
    },
  } } as never)
}

const mount = () => act(async () => root.render(<SpendOfferRowsContext.Provider value={store}><GenerationReceiptPointers operationId="op-1" /></SpendOfferRowsContext.Provider>))

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  resetGenerationModelDefaultsForTest({ starter: '480p', loaded: true })
  store.setState({ offer, asked: { ...offer.asking!, operationId: 'op-1' } })
  // 面板里那一块对话流：高度由窗口给。
  host = document.body.appendChild(document.createElement('div'))
  host.setAttribute('data-v4-flow', 'true')
  Object.defineProperty(host, 'clientHeight', { value: 700 })
  root = createRoot(host)
  await paint(shots())
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  useProductionCanvasLandingStore.getState().reset()
  resetGenerationModelDefaultsForTest()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('等他点头的时候', () => {
  it('每行写第几条和原话，不写是谁说的；没人说话的写画面头一句，不带引号', async () => {
    await mount()
    expect(lines().map((line) => line.textContent)).toEqual(['1「您好，外卖到了。」', '2「小周？你是……」', '3画面 3'])
  })

  it('点哪一行去哪一张；不点画布不动', async () => {
    await mount()
    expect(revealNodeFromChat).not.toHaveBeenCalled()
    await act(async () => lines()[1]!.click())
    expect(revealNodeFromChat).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'n1' }))
  })

  it('他在节点里改了对白，这一行跟着变', async () => {
    await mount()
    await paint(shots((index) => (index === 0 ? { meta: { ...shots()[0]!.meta, dialogue: '小周：有人在家吗？' } } : {})))
    expect(lines()[0]!.textContent).toBe('1「有人在家吗？」')
  })

  it('老用户（在设置里定过、或从来没有便宜档）：还是以前那一组行', async () => {
    resetGenerationModelDefaultsForTest({ loaded: true })
    await mount()
    expect(lines()).toHaveLength(0)
    expect(host.querySelectorAll('[data-node-pointer="row"]')).toHaveLength(3)
  })
})

describe('点了「生成」以后', () => {
  const sent = async (patch: (index: number) => Partial<GenerationCanvasNode>) => {
    await mount()
    await paint(shots(patch))
    await act(async () => { handedOver(); store.setState({ offer: null }) })
  }

  it('同样三行原地变成在出：写走到哪、百分之几；下面说三条都发出去了、扣多少', async () => {
    await sent(() => ({ status: 'running', progress: { report: { phase: 'generating', percent: 25, updatedAt: Date.now() }, updatedAt: Date.now() } }))
    expect(lines()).toHaveLength(3)
    expect(lines()[0]!.textContent).toMatch(/^1「您好，外卖到了。」生成中.*25%$/)
    expect(host.querySelector('[data-v4-block="generation-sent-line"]')!.textContent).toBe('3 条都发出去了，扣约 ¥1.83。')
  })

  it('没交全（中途停下）不说「都发出去了」，也不写那个整批的数', async () => {
    await mount()
    await paint(shots(() => ({ status: 'running' })))
    await act(async () => { handedOver(['s0', 's1']); store.setState({ offer: null }) })
    expect(host.querySelector('[data-v4-block="generation-sent-line"]')).toBeNull()
    expect(host.textContent).not.toContain('¥')
  })

  it('出好了是那条的小图，没出成的红字让他点开看', async () => {
    await sent((index) => (index === 0
      ? { status: 'success', result: { id: 'r', type: 'video', url: 'nomi-local://a.mp4', thumbnailUrl: 'nomi-local://a.jpg' } } as unknown as Partial<GenerationCanvasNode>
      : { status: 'error', error: 'boom' }))
    expect(lines()[0]!.querySelector('img')).not.toBeNull()
    expect(lines()[0]!.textContent).toBe('1「您好，外卖到了。」好了')
    expect(lines()[1]!.textContent).toBe('2「小周？你是……」没出成，点开看原因')
  })
})
