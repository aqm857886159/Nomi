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
import { useWorkbenchStore } from '../../workbenchStore'
import { GenerationReceiptPointers } from './GenerationReceiptPointers'
import { receiptLine, receiptNodeForLine, receiptShots } from './generationReceiptFacts'
import { canvasRunRecordIdOf } from '../../../../electron/shared/canvas/canvasRunIdentity'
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

async function mount(operationId: string, value: SpendOfferRows | null, stopped = false, presentationId?: string): Promise<void> {
  const store = createSpendOfferRowsStore()
  store.setState({ offer: value })
  await act(async () => root.render(<SpendOfferRowsContext.Provider value={store}><GenerationReceiptPointers operationId={operationId} presentationId={presentationId} stopped={stopped || undefined} /></SpendOfferRowsContext.Provider>))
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

describe('照一条片子拍自己的：同一单先出人物图、再拍一镜', () => {
  it('两回各说各的：第一回是放大的人物图，点「重出」替他说一句、不直接花钱；第二回是拍好的那一镜', async () => {
    const at = '2026-12-27T00:00:00Z'
    const image = (id: string, prompt: string): GenerationCanvasNode => ({ ...video(id), kind: 'image', title: id, prompt, status: 'success', result: { id, type: 'image', url: `nomi-local://${id}.png`, createdAt: 1 } })
    const shot: GenerationCanvasNode = { ...video('shot'), status: 'success', shotIndex: 1, result: { id: 'take', type: 'video', url: 'nomi-local://take.mp4', createdAt: 1 }, meta: { modelKey: 'seedance-2', modelVendor: 'apimart', learnedFrom: { tableNodeId: 'table', rowIds: [] } } }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [image('老叮', '一只秒表'), image('产品图', ''), shot], groups: [],
      edges: ['老叮', '产品图'].map((source) => ({ id: source, source, target: 'shot', mode: 'reference' as const })),
    }, 'project-receipt')
    const round = (presentationId: string, shotId: string) => ({
      presentationId, shotIds: [shotId], fromGate: 0, openedAt: at, closed: { at, by: 'handed_to_canvas' },
      handOvers: [{ shotId, by: 'gesture', at, canvasRunId: shotId, settled: { at, outcome: 'accepted' } }],
    })
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', { film: { runId: 'film', gates: [], jobs: [], generationPlan: {
      operationId: 'op-1', shots: ['老叮', 'shot'].map((id) => ({ shotId: id, nodeId: id })), presentations: [round('r1', '老叮'), round('r2', 'shot')],
    } } } as never)
    const say = vi.fn()
    useWorkbenchStore.setState({ remakeLauncher: say })
    try {
      await mount('op-1', null, false, 'r1')
      expect(all('[data-v4-block]').map((el) => el.dataset.v4Block)).toEqual(['remake-pictures'])
      expect(all('img').map((el) => el.getAttribute('src'))).toEqual(['nomi-local://老叮.png', 'nomi-local://产品图.png'])
      const again = host.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('shotTable.remade.paintAgain', { name: '老叮' })}"]`)!
      await act(async () => { again.click() })
      expect(say).toHaveBeenCalledExactlyOnceWith({ text: expect.stringContaining('[node=老叮]'), options: { displayText: i18n.t('agentResident.repaintPicture', { name: '老叮' }) } })
      await mount('op-1', null, false, 'r2')
      expect(all('[data-v4-block]').map((el) => el.dataset.v4Block)).toEqual(['remake-take'])
    } finally {
      useWorkbenchStore.setState({ remakeLauncher: null })
    }
  })

  it.each(['zh-CN', 'en'])('交接结果未知后关卡，同一节点上的旧片不替这一回报成功（%s）', async locale => {
    await i18n.changeLanguage(locale)
    const at = '2026-12-27T00:00:00Z'
    const shot: GenerationCanvasNode = {
      ...video('shot'), status: 'success', shotIndex: 1, result: { id: 'take', type: 'video', url: 'nomi-local://take.mp4', createdAt: 1 },
      runs: [{ id: 'older', status: 'success', startedAt: 0, updatedAt: 1 }], meta: { learnedFrom: { tableNodeId: 'table', rowIds: ['r1'] } },
    }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shot], groups: [], edges: [] }, 'project-receipt')
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', { film: { runId: 'film', gates: [], jobs: [], generationPlan: {
      operationId: 'op-1', shots: [{ shotId: 'shot', nodeId: 'shot' }], presentations: [{
        presentationId: 'r1', shotIds: ['shot'], fromGate: 0, openedAt: at, closed: { at, by: 'user_closed' },
        handOvers: [{ shotId: 'shot', by: 'gesture', at, canvasRunId: 'canvas-this', settled: { at, outcome: 'unknown' } }],
      }],
    } } } as never)
    await mount('op-1', null, false, 'r1')
    expect(all('[data-v4-block]').map(el => el.dataset.v4Block)).not.toContain('remake-take')
    expect(receipt()?.dataset.receiptPhase).toBe('unknown')
    expect(rows()[0]?.querySelector('[data-line-state]')?.textContent).toBe(i18n.t('agentPanelV4.spendCard.pointerUnclear'))
    await act(async () => useGenerationCanvasStore.setState({ nodes: [{
      ...shot, result: { ...shot.result!, id: 'actual', url: 'nomi-local://actual.mp4' },
      runs: [{ id: 'this', resultId: 'actual', status: 'success', startedAt: 2, updatedAt: 3 }, ...shot.runs!],
    }] }))
    expect(all('[data-v4-block]').map(el => el.dataset.v4Block)).toEqual(['remake-take'])
  })

  it('停下之前已经发出去、后来拍成了的那一镜照样摆成片；只有旧片时不冒充', async () => {
    const at = '2026-12-27T00:00:00Z'
    const shot = (runId: string): GenerationCanvasNode => ({
      ...video('shot'), status: 'success', shotIndex: 1, result: { id: 'take', type: 'video', url: 'nomi-local://take.mp4', createdAt: 1 },
      runs: [{ id: runId, status: 'success', startedAt: 0, updatedAt: 1 }], meta: { learnedFrom: { tableNodeId: 'table', rowIds: ['r1'] } },
    })
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', { film: { runId: 'film', gates: [], jobs: [], generationPlan: {
      operationId: 'op-1', shots: [{ shotId: 'shot', nodeId: 'shot' }], presentations: [{
        presentationId: 'r1', shotIds: ['shot'], fromGate: 0, openedAt: at, closed: { at, by: 'handed_to_canvas' },
        handOvers: [{ shotId: 'shot', by: 'gesture', at, canvasRunId: 'canvas-this', settled: { at, outcome: 'accepted' } }],
      }],
    } } } as never)
    const blocks = async (runId: string) => {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shot(runId)], groups: [], edges: [] }, 'project-receipt')
      await mount('op-1', null, true, 'r1')
      return all('[data-v4-block]').map((el) => el.dataset.v4Block)
    }
    expect(await blocks('this')).toEqual(['remake-take'])
    expect(await blocks('older')).not.toContain('remake-take')
  })

  it('停下时一镜说不准、一镜没决定：节点上只有上一回的旧片，不摆成这一回的成片；缺运行号也一样', async () => {
    const at = '2026-12-27T00:00:00Z'
    const old: GenerationCanvasNode = {
      ...video('s1'), status: 'success', shotIndex: 1, result: { id: 'old', type: 'video', url: 'nomi-local://old.mp4', createdAt: 1 },
      runs: [{ id: 'older', status: 'success', startedAt: 0, updatedAt: 1 }], meta: { learnedFrom: { tableNodeId: 'table', rowIds: ['r1'] } },
    }
    const blocks = async (shotIds: string[], handOver: Record<string, unknown>) => {
      useProductionCanvasLandingStore.getState().setRuns('project-receipt', { film: { runId: 'film', gates: [], jobs: [], generationPlan: {
        operationId: 'op-1', shots: shotIds.map((id) => ({ shotId: id, nodeId: id })), presentations: [{
          presentationId: 'r1', shotIds, fromGate: 0, openedAt: at, closed: { at, by: 'stopped' },
          handOvers: [{ shotId: 's1', by: 'gesture', at, ...handOver }],
        }],
      } } } as never)
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [old, video('s2')], groups: [], edges: [] }, 'project-receipt')
      await mount('op-1', null, true, 'r1')
      return all('[data-v4-block]').map((el) => el.dataset.v4Block)
    }
    const unknown = { settled: { at, outcome: 'unknown' } }
    expect(await blocks(['s1', 's2'], { canvasRunId: 'canvas-this', ...unknown })).not.toContain('remake-take')
    expect(await blocks(['s1', 's2'], unknown)).not.toContain('remake-take')
    expect(await blocks(['s1'], { settled: { at, outcome: 'accepted' } })).not.toContain('remake-take')
  })

  it('停下时有一镜没发出去、节点上还留着旧片：算没成，不算这一回做好的；运行号都缺时仍按「段」数', () => {
    const at = '2026-12-27T00:00:00Z'
    const film = (id: string, runId: string): GenerationCanvasNode => ({ ...video(id), status: 'success', runs: [{ id: canvasRunRecordIdOf(runId), status: 'success', startedAt: 0, updatedAt: 1 }] })
    const nodes = [film('s1', 'canvas-this'), film('s2', 'canvas-older')]
    const line = (handOvers: Record<string, unknown>[]) => {
      const runs = { film: { runId: 'film', gates: [], jobs: [], generationPlan: {
        operationId: 'op-1', shots: ['s1', 's2'].map((id) => ({ shotId: id, nodeId: id })), presentations: [{
          presentationId: 'r1', shotIds: ['s1', 's2'], fromGate: 0, openedAt: at, closed: { at, by: 'stopped' },
          handOvers: handOvers.map((handOver) => ({ by: 'gesture', at, ...handOver })),
        }],
      } } } as never
      return receiptLine(receiptShots(runs, 'op-1', { presentationId: 'r1', stopped: true }).map((shot) => receiptNodeForLine(shot, nodes.find(({ id }) => id === shot.nodeId), false)))
    }
    const accepted = { shotId: 's1', canvasRunId: 'canvas-this', settled: { at, outcome: 'accepted' } }
    const notSent = { shotId: 's2', settled: { at, outcome: 'not_sent' } }
    expect(line([accepted, notSent])).toMatchObject({ phase: 'partial', total: 2, completed: 1, failed: 1 })
    expect(line([notSent])).toMatchObject({ unit: 'video', completed: 0 })
    expect(line([{ ...accepted, canvasRunId: undefined }])).toMatchObject({ unit: 'video', completed: 0 })
  })

  it('同一单两回确认，第二回停下了：第一回的收据不变、第二回说「停下了」且不出成片卡', async () => {
    const at = '2026-12-27T00:00:00Z'
    const takeNode = (id: string, shotIndex: number): GenerationCanvasNode => ({
      ...video(id), status: 'success', shotIndex,
      result: { id: `res-${id}`, type: 'video', url: `nomi-local://${id}.mp4`, createdAt: 1 },
      meta: { modelKey: 'seedance-2', modelVendor: 'apimart', learnedFrom: { tableNodeId: 'table', rowIds: [] } },
    })
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [takeNode('s1', 1), takeNode('s2', 2), takeNode('s3', 3)],
      edges: [],
      groups: [],
    }, 'project-receipt')
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', {
      film: {
        runId: 'film', gates: [], jobs: [],
        generationPlan: {
          operationId: 'op-1',
          shots: ['s1', 's2', 's3'].map((id) => ({ shotId: id, nodeId: id })),
          presentations: [
            {
              presentationId: 'r1', shotIds: ['s1'], fromGate: 0, openedAt: at,
              closed: { at, by: 'handed_to_canvas' },
              handOvers: [{ shotId: 's1', by: 'gesture', at, canvasRunId: 'canvas-s1', settled: { at, outcome: 'accepted' } }],
            },
            {
              presentationId: 'r2', shotIds: ['s2', 's3'], fromGate: 0, openedAt: at,
              closed: { at, by: 'stopped' },
              handOvers: [],
            },
            {
              presentationId: 'r3', shotIds: ['s2'], fromGate: 0, openedAt: at,
              closed: { at, by: 'stopped' },
              handOvers: [],
            },
          ],
        },
      },
    } as never)

    await mount('op-1', null, false, 'r1')
    expect(all('[data-v4-block]').map((el) => el.dataset.v4Block)).toEqual(['remake-take'])
    await mount('op-1', null, true, 'r2')
    expect(all('[data-v4-block]').map((el) => el.dataset.v4Block)).toEqual([])
    expect(host.querySelector('[role="status"]')?.textContent).toBe(i18n.t('agentToolFailure.generation_cancelled'))
    await mount('op-1', null, true, 'r3')
    expect(all('[data-v4-block]').map((el) => el.dataset.v4Block)).not.toContain('remake-take')
    expect(receipt()?.textContent).toContain(i18n.t('agentPanelV4.spendCard.receiptUnsent'))
  })
})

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
