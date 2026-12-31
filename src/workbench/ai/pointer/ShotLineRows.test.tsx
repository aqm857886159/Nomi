// @vitest-environment jsdom
// 对话里那一组行（所有人一种）：等他点头时写「谁、第几条、说什么」，点了「生成」原地变成在出，出好变成那条的小图；全摊开，不折。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./revealNodeFromChat', () => ({ revealNodeFromChat: vi.fn(), returnToChat: vi.fn() }))

const seen = vi.hoisted(() => ({ rowPaints: 0 }))
vi.mock('../../generation/list/generationListModelLabels', async (original) => {
  const real = await original<typeof import('../../generation/list/generationListModelLabels')>()
  // 每画一行问一次型号名：数它就知道画了几行。
  return { ...real, useModelLabels: () => { seen.rowPaints += 1; return real.useModelLabels() } }
})

import i18n from '../../../i18n'
import { sumPricesByUnit } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { resetGenerationModelDefaultsForTest } from '../../generationCanvas/model/generationModelDefaults'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useNodeExternalHighlightStore } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { createSpendOfferRowsStore, SpendOfferRowsContext, type SpendOfferRows } from '../v4/spendCardOfferRows'
import { GenerationReceiptPointers } from './GenerationReceiptPointers'
import { revealNodeFromChat } from './revealNodeFromChat'

const PROMPTS = ['小周站在门口说：「您好，外卖到了。」', '陈阿姨愣住：“小周？你是……”他没有回答：“嗯。”', '画面 3\n第二行']
const usd = (amount: number) => ({ kind: 'estimate' as const, origin: 'snapshot' as const, asOf: '2026-12-27', unit: 'usd' as const, usd: amount, credits: amount * 10, creditsConversionAsOf: '2026-12-27', source: 'test' })

function shots(patch: (index: number) => Partial<GenerationCanvasNode> = () => ({})): GenerationCanvasNode[] {
  return PROMPTS.map((prompt, index) => ({
    id: `n${index}`, kind: 'video', title: `镜${index + 1}`, prompt, categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle',
    meta: { modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'mini' }, modelAuto: true, resolution: '480p', size: '9:16', duration: 5 },
    ...patch(index),
  } as unknown as GenerationCanvasNode))
}

const offer: SpendOfferRows = {
  operationId: 'op-1', busy: false, onExclude: vi.fn(), onRestore: vi.fn(),
  pointers: PROMPTS.map((_, index) => ({ shotId: `s${index}`, nodeId: `n${index}`, shotRef: `镜 ${index + 1}`, removed: false, exclusion: 'exclude' as const })),
  asking: { nodeIds: ['n0', 'n1', 'n2'], totals: sumPricesByUnit(PROMPTS.map(() => ({ vendorKey: 'apimart', price: usd(0.090756) }))) },
}

let host: HTMLDivElement
let root: Root
const store = createSpendOfferRowsStore()

const paint = (nodes: GenerationCanvasNode[]) => act(async () => useGenerationCanvasStore.setState({ nodes, edges: [], groups: [], isReady: true }))
const lines = () => [...host.querySelectorAll<HTMLElement>('[data-node-pointer="line"]')]

/** 主进程记下的那一份：这几条交出去了，卡已经收掉。 */
function handedOver(shotIds = ['s0', 's1', 's2'], unclear?: string): void {
  const at = '2026-12-27T00:00:00Z'
  useProductionCanvasLandingStore.getState().setRuns('p1', { batch: {
    runId: 'batch', gates: [], jobs: [],
    generationPlan: {
      operationId: 'op-1', shots: PROMPTS.map((_, index) => ({ shotId: `s${index}`, nodeId: `n${index}` })),
      presentations: [{
        shotIds: PROMPTS.map((_, index) => `s${index}`), fromGate: 0, openedAt: at, closed: { at, by: unclear ? 'user_closed' : 'handed_to_canvas' },
        handOvers: shotIds.map((shotId) => ({ shotId, by: 'gesture', at, canvasRunId: shotId, settled: { at, outcome: shotId === unclear ? 'unknown' : 'accepted' } })),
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

  it.each([[8], [1, 2, 3, 4, 5, 6, 7, 9]].map(numbers => ({ numbers })))('按新片镜号显示和定位，单拍与其余镜不重编号 $numbers', async ({ numbers }) => {
    const film = Array.from({ length: 9 }, (_, index) => ({
      ...shots()[0]!, id: `take-${index + 1}`, shotIndex: 21 + index,
      meta: { learnedFrom: { tableNodeId: 'table', rowIds: [] } },
    }))
    await paint([...film].reverse())
    const pointers = numbers.map(n => ({ ...offer.pointers[0]!, nodeId: film[n - 1]!.id, shotId: `pick-${n}` }))
    store.setState({ offer: { ...offer, pointers, asking: undefined } })
    await mount()
    expect(lines().map(line => line.querySelector('[data-line-number]')?.textContent)).toEqual(numbers.map(String))
    const last = lines().at(-1)!
    await act(async () => last.click())
    expect(revealNodeFromChat).toHaveBeenCalledWith(expect.objectContaining({ nodeId: pointers.at(-1)!.nodeId }))
    expect(offer.onExclude).not.toHaveBeenCalled()
  })

  it('还没交的点哪一行去哪一张，生成框打开好改；不点画布不动', async () => {
    await mount()
    expect(revealNodeFromChat).not.toHaveBeenCalled()
    await act(async () => lines()[1]!.click())
    expect(revealNodeFromChat).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'n1', select: true }))
  })

  it('他在提示词里改了那句话，这一行跟着变；把引号里的话删掉就写画面', async () => {
    await mount()
    await paint(shots((index) => [{ prompt: '小周站在门口说："有人在家吗？"' }, { prompt: '门开了一半' }][index] ?? {}))
    expect(lines().map((line) => line.textContent)).toEqual(['1「有人在家吗？」', '2门开了一半', '3画面 3'])
  })

  it('老用户（在设置里定过、或从来没有便宜档）也是这一种行', async () => {
    resetGenerationModelDefaultsForTest({ loaded: true })
    await mount()
    expect(lines().map((line) => line.textContent)).toEqual(['1「您好，外卖到了。」', '2「小周？你是……」', '3画面 3'])
  })

  it.each([[12, '1'], [40, '2']])('%i 条全摊开：一列放得下就一列，放不下两列，没有要点开的按钮', async (count, columns) => {
    const nodes = Array.from({ length: count }, (_, index) => ({ ...shots()[0]!, id: `n${index}` }))
    store.setState({ offer: { ...offer, pointers: nodes.map((node, index) => ({ ...offer.pointers[0]!, shotId: `s${index}`, nodeId: node.id })) } })
    await mount()
    await paint(nodes)
    expect(lines()).toHaveLength(count)
    expect(host.querySelector('[data-node-pointer-group]')!.getAttribute('data-line-columns')).toBe(columns)
  })

  it('只出图的写名字，不写第几条；几个名字开头一样时先截开头，分得清', async () => {
    await mount()
    await paint(shots((index) => ({ kind: 'image', title: `雨后清晨的老街角 外卖员 ${index + 1}`, prompt: '招牌上写着「开业大吉」', meta: {} })))
    expect(lines().map((line) => line.textContent)).toEqual([1, 2, 3].map((index) => `雨后清晨的老街角 外卖员 ${index}`))
    expect(host.querySelectorAll('[data-line-number]')).toHaveLength(0)
    expect([...host.querySelectorAll('[data-node-pointer-title-tail]')].map((tail) => tail.textContent)).toEqual(['外卖员 1', '外卖员 2', '外卖员 3'])
  })

  it('悬停哪一行，画布上那一张跟着亮；离开就灭', async () => {
    await mount()
    const lit = () => useNodeExternalHighlightStore.getState().hoverNodeId
    const pointer = (type: 'pointerover' | 'pointerout') => act(async () => lines()[1]!.dispatchEvent(new MouseEvent(type, { bubbles: true })))
    await pointer('pointerover')
    expect(lit()).toBe('n1')
    await pointer('pointerout')
    expect(lit()).toBeNull()
  })

  it('改别的节点，这一行不重画', async () => {
    await mount()
    seen.rowPaints = 0
    await act(async () => useGenerationCanvasStore.getState().updateNode('n0', { prompt: '换了画面' }))
    expect(seen.rowPaints).toBe(1)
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
    expect(host.querySelector('[data-v4-block="generation-sent-line"]')!.textContent).toBe('3 条都发出去了，扣约 2.72 积分。')
  })

  it.each(['zh-CN', 'en'])('中间一镜待核对后关卡，不把三镜都说成已发出（%s）', async locale => {
    await i18n.changeLanguage(locale)
    await mount()
    await paint(shots(index => index === 1
      ? { status: 'success', result: { id: 'old', type: 'video', url: 'nomi-local://old.mp4', createdAt: 1 } }
      : { status: 'running' }))
    await act(async () => { handedOver(undefined, 's1'); store.setState({ offer: null }) })
    expect(host.querySelector('[data-v4-block="generation-sent-line"]')).toBeNull()
    expect(lines()[1]?.querySelector('[data-line-state]')?.textContent).toBe(i18n.t('agentPanelV4.spendCard.pointerUnclear'))
    expect(host.querySelector('[data-receipt-phase="generating"]')).not.toBeNull()
  })

  it('没交全（中途停下）不说「都发出去了」，也不写那个整批的数', async () => {
    await mount()
    await paint(shots(() => ({ status: 'running' })))
    await act(async () => { handedOver(['s0', 's1']); store.setState({ offer: null }) })
    expect(host.querySelector('[data-v4-block="generation-sent-line"]')).toBeNull()
    expect(host.textContent).not.toContain('积分')
  })

  it('交出去的点哪一行只去看一眼，不打开生成框', async () => {
    await sent(() => ({ status: 'running' }))
    await act(async () => lines()[1]!.click())
    expect(revealNodeFromChat).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'n1', select: false }))
  })

  it('出好了是那条的小图，没出成的红字写原因', async () => {
    await sent((index) => (index === 0
      ? { status: 'success', result: { id: 'r', type: 'video', url: 'nomi-local://a.mp4', thumbnailUrl: 'nomi-local://a.jpg' } } as unknown as Partial<GenerationCanvasNode>
      : { status: 'error', error: 'boom' }))
    expect(lines()[0]!.querySelector('img')).not.toBeNull()
    expect(lines()[0]!.textContent).toBe('1「您好，外卖到了。」好了')
    expect(lines()[1]!.textContent).toMatch(/^2「小周？你是……」boom$/)
  })
})
