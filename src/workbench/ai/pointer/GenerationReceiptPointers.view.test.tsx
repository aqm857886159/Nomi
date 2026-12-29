// 打开和关闭出价共用一组指向，关闭后每次渲染都从画布读回结果。
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./revealNodeFromChat', () => ({ revealNodeFromChat: vi.fn(), returnToChat: vi.fn() }))

import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { createReactTestRenderer } from '../v4/testReactRenderer'
import { createSpendOfferRowsStore, SpendOfferRowsContext, type SpendOfferRows } from '../v4/spendCardOfferRows'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import { useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { generationFeedback } from '../../observability/generationFeedback'
import { revealNodeFromChat } from './revealNodeFromChat'
import { useWorkbenchStore } from '../../workbenchStore'
import { GenerationReceiptPointers } from './GenerationReceiptPointers'
import { receiptLine, receiptNodeForLine, receiptShots } from './generationReceiptFacts'
import { canvasRunRecordIdOf } from '../../../../electron/shared/canvas/canvasRunIdentity'

type Host = { type: string; props: Record<string, unknown> }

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

function mount(element: React.ReactElement, value: SpendOfferRows | null) {
  const store = createSpendOfferRowsStore()
  store.setState({ offer: value })
  const hosts: Host[] = []
  const renderer = createReactTestRenderer<Host>({ createInstance: (type, props) => { const host = { type, props }; hosts.push(host); return host } })
  renderer.render(<SpendOfferRowsContext.Provider value={store}>{element}</SpendOfferRowsContext.Provider>)
  renderer.flushPassiveEffects()
  const live = () => hosts.filter((host) => host.props['data-v4-block'] === 'generation-receipt-pointers')
  return { renderer, hosts, live, store }
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: Array.from({ length: 12 }, (_, index) => video(`n${index}`)), edges: [], groups: [] }, 'project-receipt')
})
afterEach(() => {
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
  it('两回各说各的：第一回是放大的人物图，点「重出」替他说一句、不直接花钱；第二回是拍好的那一镜', () => {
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
    const shown = (presentationId: string) => {
      const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" presentationId={presentationId} />, null)
      const blocks = hosts.flatMap((host) => host.props['data-v4-block'] ?? [])
      return { renderer, hosts, blocks }
    }
    const first = shown('r1')
    const second = shown('r2')
    try {
      expect(first.blocks).toEqual(['remake-pictures'])
      expect(first.hosts.filter((host) => host.type === 'img').map((host) => host.props.src)).toEqual(['nomi-local://老叮.png', 'nomi-local://产品图.png'])
      const again = first.hosts.find((host) => host.props['aria-label'] === i18n.t('shotTable.remade.paintAgain', { name: '老叮' }))!
      ;(again.props.onClick as () => void)()
      expect(say).toHaveBeenCalledExactlyOnceWith({ text: expect.stringContaining('[node=老叮]'), options: { displayText: i18n.t('agentResident.repaintPicture', { name: '老叮' }) } })
      expect(second.blocks).toEqual(['remake-take'])
    } finally {
      first.renderer.close()
      second.renderer.close()
      useWorkbenchStore.setState({ remakeLauncher: null })
    }
  })

  it('停下之前已经发出去、后来拍成了的那一镜照样摆成片；只有旧片时不冒充', () => {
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
    const blocks = (runId: string) => {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shot(runId)], groups: [], edges: [] }, 'project-receipt')
      const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" presentationId="r1" stopped />, null)
      const found = hosts.flatMap((host) => host.props['data-v4-block'] ?? [])
      renderer.close()
      return found
    }
    expect(blocks('this')).toEqual(['remake-take'])
    expect(blocks('older')).not.toContain('remake-take')
  })

  it('停下时一镜说不准、一镜没决定：节点上只有上一回的旧片，不摆成这一回的成片；缺运行号也一样', () => {
    const at = '2026-12-27T00:00:00Z'
    const old: GenerationCanvasNode = {
      ...video('s1'), status: 'success', shotIndex: 1, result: { id: 'old', type: 'video', url: 'nomi-local://old.mp4', createdAt: 1 },
      runs: [{ id: 'older', status: 'success', startedAt: 0, updatedAt: 1 }], meta: { learnedFrom: { tableNodeId: 'table', rowIds: ['r1'] } },
    }
    const blocks = (shotIds: string[], handOver: Record<string, unknown>) => {
      useProductionCanvasLandingStore.getState().setRuns('project-receipt', { film: { runId: 'film', gates: [], jobs: [], generationPlan: {
        operationId: 'op-1', shots: shotIds.map((id) => ({ shotId: id, nodeId: id })), presentations: [{
          presentationId: 'r1', shotIds, fromGate: 0, openedAt: at, closed: { at, by: 'stopped' },
          handOvers: [{ shotId: 's1', by: 'gesture', at, ...handOver }],
        }],
      } } } as never)
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [old, video('s2')], groups: [], edges: [] }, 'project-receipt')
      const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" presentationId="r1" stopped />, null)
      const found = hosts.flatMap((host) => host.props['data-v4-block'] ?? [])
      renderer.close()
      return found
    }
    const unknown = { settled: { at, outcome: 'unknown' } }
    expect(blocks(['s1', 's2'], { canvasRunId: 'canvas-this', ...unknown })).not.toContain('remake-take')
    expect(blocks(['s1', 's2'], unknown)).not.toContain('remake-take')
    expect(blocks(['s1'], { settled: { at, outcome: 'accepted' } })).not.toContain('remake-take')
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

  it('同一单两回确认，第二回停下了：第一回的收据不变、第二回说「停下了」且不出成片卡', () => {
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

    const first = mount(<GenerationReceiptPointers operationId="op-1" presentationId="r1" />, null)
    const second = mount(<GenerationReceiptPointers operationId="op-1" presentationId="r2" stopped />, null)
    const third = mount(<GenerationReceiptPointers operationId="op-1" presentationId="r3" stopped />, null)
    try {
      expect(first.hosts.flatMap((host) => host.props['data-v4-block'] ?? [])).toEqual(['remake-take'])
      expect(second.hosts.flatMap((host) => host.props['data-v4-block'] ?? [])).toEqual([])
      const secondStatus = second.hosts.find((host) => host.props.role === 'status')!
      expect(secondStatus.props.children).toBe(i18n.t('agentToolFailure.generation_cancelled'))
      expect(third.hosts.some((host) => host.props['data-v4-block'] === 'remake-take')).toBe(false)
      const thirdLine = third.hosts.find((host) => host.props['data-v4-block'] === 'generation-receipt-line')!
      expect(thirdLine.props.children).toContain(i18n.t('agentPanelV4.spendCard.receiptUnsent'))
    } finally {
      first.renderer.close()
      second.renderer.close()
      third.renderer.close()
    }
  })
})

describe('GenerationReceiptPointers · the shots of one generation live in the chat', () => {
  it.each(['zh-CN', 'en'])('Stop at 42s, automatic result at 200s, then restore the saved run (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const image: GenerationCanvasNode = {
      ...video('n0'), kind: 'image', status: 'running',
      runs: [{ id: 'n0', status: 'running', startedAt: 0, updatedAt: 42000, taskId: 'submitted' }],
    }
    closedBatch([image], 'sent')
    const element = <GenerationReceiptPointers operationId="op-1" stopped />
    const check = (view: ReturnType<typeof mount>, expected: string) => {
      view.renderer.flushPassiveEffects()
      const line = view.hosts.find(host => host.props['data-v4-block'] === 'generation-receipt-line')!
      expect(line.props.children).toContain(expected)
      expect(line.props.className).not.toMatch(/danger|bg-/)
    }
    const live = mount(element, null)
    const ready = i18n.t('agentPanelV4.spendCard.receiptReady')
    const saved = JSON.stringify(useProductionCanvasLandingStore.getState().runs)
    try {
      check(live, i18n.t('agentPanelV4.spendCard.receiptFinishingImage'))
      const done: GenerationCanvasNode = {
        ...image, status: 'success',
        runs: [{ ...image.runs![0]!, status: 'success', updatedAt: 200000, completedAt: 200000 }],
      }
      useGenerationCanvasStore.setState({ nodes: [done] })
      check(live, ready)
      useGenerationCanvasStore.setState({ nodes: [{
        ...done, status: 'running',
        runs: [{ id: 'next', status: 'running', startedAt: 201000, updatedAt: 201000 }, ...done.runs!],
      }] })
      check(live, ready)
    } finally {
      live.renderer.close()
    }
    const nodes = JSON.stringify(useGenerationCanvasStore.getState().nodes)
    useProductionCanvasLandingStore.getState().reset()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: JSON.parse(nodes), edges: [], groups: [] }, 'project-receipt')
    useProductionCanvasLandingStore.getState().setRuns('project-receipt', JSON.parse(saved))
    const reopened = mount(element, null)
    try {
      check(reopened, ready)
    } finally {
      reopened.renderer.close()
    }
  })

  it('stops before send even when a previous image succeeded', () => {
    closedBatch([{ ...video('n0'), kind: 'image', status: 'success' }], 'unsent')
    const { hosts, renderer } = mount(<GenerationReceiptPointers operationId="op-1" />, null)
    try {
      const line = hosts.find(host => host.props['data-v4-block'] === 'generation-receipt-line')!
      expect(line.props.children).toContain(i18n.t('agentPanelV4.spendCard.receiptUnsent'))
    } finally {
      renderer.close()
    }
  })
  it('offer open: one row per shot, first four shown, no receipt line yet; × and 恢复 sit beside the rows', () => {
    const { renderer, hosts, live } = mount(<GenerationReceiptPointers operationId="op-1" />, offer(12))
    try {
      expect(live()).toHaveLength(1)
      expect(live()[0]!.props['data-offer-open']).toBe('true')
      const rows = hosts.filter((host) => host.type === 'button' && host.props['data-node-pointer'] === 'row')
      expect(rows).toHaveLength(4)
      expect(hosts.some((host) => host.props['data-node-pointer-more'] === 8)).toBe(true)
      expect(hosts.some((host) => host.props['data-v4-block'] === 'generation-receipt-line')).toBe(false)
      expect(hosts.filter((host) => host.props['data-spend-exclusion'] === 'exclude')).toHaveLength(3)
      expect(hosts.filter((host) => host.props['data-spend-exclusion'] === 'restore')).toHaveLength(1)
    } finally {
      renderer.close()
    }
  })

  it('the row × and 恢复 call the host with that shot', () => {
    const value = offer(3)
    const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" />, value)
    try {
      const exclude = hosts.find((host) => host.props['data-spend-exclusion'] === 'exclude')!
      ;(exclude.props.onClick as () => void)()
      expect(value.onExclude).toHaveBeenCalledWith('s0')
      const restore = hosts.find((host) => host.props['data-spend-exclusion'] === 'restore')!
      ;(restore.props.onClick as () => void)()
      expect(value.onRestore).toHaveBeenCalledWith('s1')
    } finally {
      renderer.close()
    }
  })

  it('another generation’s record does not pick up this offer', () => {
    const { renderer, live } = mount(<GenerationReceiptPointers operationId="op-other" />, offer(3))
    try {
      expect(live()).toHaveLength(0)
    } finally {
      renderer.close()
    }
  })

  it.each(
    (['zh-CN', 'en'] as const).flatMap(locale => (['deleted', 'idle', 'recoverable'] as const).map(status => [locale, status] as const)),
  )('stops spinning and shows neutral count copy without warning color when the second image is %s (%s)', async (locale, status) => {
    await i18n.changeLanguage(locale)
    const image: GenerationCanvasNode = { ...video('n0'), kind: 'image', status: 'success' }
    const other: GenerationCanvasNode = { ...image, id: 'n1', status: 'idle' }
    closedBatch([image, other])
    useGenerationCanvasStore.setState({ nodes: status === 'deleted' ? [image] : [image, { ...other, status }] })
    const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" />, null)
    try {
      const lineIndex = hosts.findIndex(host => host.props['data-v4-block'] === 'generation-receipt-line')
      const line = hosts[lineIndex]!
      expect(line.props['data-receipt-phase']).toBe('incomplete')
      expect(String(line.props.className)).toContain('text-nomi-ink-60')
      expect(String(line.props.className)).not.toContain('warning')
      expect(String(line.props.className)).not.toContain('danger')
      const expected = i18n.t('agentPanelV4.spendCard.receiptGeneratedCountImage', { completed: 1 })
      expect(line.props.children).toContain(expected)
      expect(hosts.some(host => String(host.props.className).includes('animate-spin'))).toBe(false)
      // No icon (no check, no warning triangle, no error circle) should be rendered for zero-failure incomplete batches.
      const lineChildren = Array.isArray(line.props.children) ? line.props.children : [line.props.children]
      expect(lineChildren.filter(Boolean)).toEqual([expected])
      if (status === 'idle') {
        expect(hosts.some(host => host.props['data-node-pointer-detail'] === '' && host.props.children === i18n.t('agentPanelV4.spendCard.receiptNotGenerated'))).toBe(true)
      }
    } finally {
      renderer.close()
    }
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
    const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" />, null)
    try {
      const line = hosts.find(host => host.props['data-v4-block'] === 'generation-receipt-line')!
      expect(line.props['data-receipt-phase']).toBe('incomplete')
      expect(String(line.props.className)).toContain('text-nomi-ink-60')
      expect(String(line.props.className)).not.toContain('warning')
      expect(String(line.props.className)).not.toContain('danger')
      const expected = i18n.t('agentPanelV4.spendCard.receiptGeneratedCountVideo', { completed: 1 })
      expect((Array.isArray(line.props.children) ? line.props.children : [line.props.children]).filter(Boolean)).toEqual([expected])
      expect(hosts.some(host => host.props['data-node-pointer-face'] === 'removed')).toBe(true)
      const shotPill = hosts.find(host => host.props['data-shot-snapshot'] === 'true')
      expect(shotPill?.props.children).toBe(i18n.t('generationList.shot', { index: '02' }))
      expect(hosts.some(host => host.props['data-node-pointer-title'] === '' && host.props.children === (locale === 'en' ? 'Rain falls again' : '雨又落下'))).toBe(true)
      expect(hosts.some(host => host.props['data-node-pointer-detail'] === '' && host.props.children === i18n.t('nodePointer.deleted'))).toBe(true)
      expect(hosts.some(host => host.props.children === i18n.t('nodePointer.untitled'))).toBe(false)
      expect(hosts.some(host => String(host.props.className).includes('animate-spin'))).toBe(false)
    } finally {
      renderer.close()
    }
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
    const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" />, null)
    try {
      const removedRow = hosts.find(host => host.props['data-node-pointer-face'] === 'removed')!
      expect(removedRow.props['aria-label']).toBe(i18n.t('nodePointer.deleted'))
      expect(hosts.some(host => host.props.children === i18n.t('nodePointer.untitled'))).toBe(false)
      expect(hosts.some(host => host.props['data-node-pointer-detail'] === '')).toBe(false)
      expect(hosts.filter(host => host.props.children === i18n.t('nodePointer.deleted'))).toHaveLength(1)
    } finally {
      renderer.close()
    }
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
    const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" />, null)
    try {
      expect(hosts.find(host => host.props['data-shot-snapshot'] === 'true')?.props.children).toBe(i18n.t('generationList.shot', { index: '02' }))
      expect(hosts.some(host => host.props['data-node-pointer-title'] === '' && host.props.children === autoTitle)).toBe(false)
      expect(hosts.some(host => host.props['data-node-pointer-detail'] === '' && host.props.children === i18n.t('nodePointer.deleted'))).toBe(true)
    } finally {
      renderer.close()
    }
  })

  it.each(['zh-CN', 'en'])('reads live counts and verbatim canvas failures, with only one locate action per row (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const failed: GenerationCanvasNode = { ...video('n1'), status: 'error', error: 'Request timed out' }
    const done: GenerationCanvasNode = { ...video('n0'), status: 'success' }
    closedBatch([done, failed])
    const { renderer, hosts } = mount(<GenerationReceiptPointers operationId="op-1" />, null)
    try {
      const line = () => hosts.find(host => host.props['data-v4-block'] === 'generation-receipt-line')!.props
      const status = (phase: string, copy: string) => {
        renderer.flushPassiveEffects()
        expect(line()['data-receipt-phase']).toBe(phase)
        expect(line().children).toContain(copy)
      }
      status('partial', i18n.t('agentPanelV4.spendCard.receiptPartialVideo', { completed: 1, failed: 1 }))
      const reason = generationFeedback(failed, Date.now())!.message
      expect(hosts.find(host => host.props.title === reason)?.props.children).toBe(reason)
      const buttons = hosts.filter(host => host.type === 'button')
      expect(buttons).toHaveLength(2)
      const row = buttons.find(host => host.props['data-node-pointer-id'] === failed.id)!
      ;(row.props.onClick as () => void)()
      expect(revealNodeFromChat).toHaveBeenCalledWith(expect.objectContaining({ nodeId: failed.id }))
      useGenerationCanvasStore.setState({ nodes: [{ ...failed, id: done.id }, failed] })
      status('failed', i18n.t('agentPanelV4.spendCard.receiptFailedVideo', { count: 2 }))
      useGenerationCanvasStore.setState({ nodes: [done, { ...failed, status: 'running' }] })
      status('generating', i18n.t('agentPanelV4.spendCard.receiptGeneratingVideo', { completed: 1, count: 2 }))
      useGenerationCanvasStore.setState({ nodes: [done, { ...done, id: failed.id }] })
      status('generated', i18n.t('agentPanelV4.spendCard.receiptGeneratedVideo', { count: 2 }))
      useGenerationQueueStore.setState({ entries: [{ id: 'retry', nodeId: failed.id, state: 'queued', waveIndex: 0, batchId: 'retry', enqueuedAt: 1 }] })
      status('generating', i18n.t('agentPanelV4.spendCard.receiptGeneratingVideo', { completed: 1, count: 2 }))
    } finally {
      renderer.close()
    }
  })
})
