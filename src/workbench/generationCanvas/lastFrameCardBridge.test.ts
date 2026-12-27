import { beforeEach, describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from './model/generationCanvasTypes'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from './events/canvasPatchHistory'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import { generationCanvasSnapshotSchema } from './model/generationCanvasSchema'

import { landPendingLastFrameCards } from './lastFrameCardBridge'

const video = { id: 'video', kind: 'video', title: 'Rain', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'success' } as GenerationCanvasNode
const result = (frame: string | null, id = 'r1'): GenerationNodeResult => ({ id, type: 'video', url: 'nomi-local://video', createdAt: 1, lastFrame: { url: frame } })
const state = () => useGenerationCanvasStore.getState()
const cards = () => state().nodes.filter((node) => node.id !== 'video')

beforeEach(() => {
  __resetGenerationCanvasHistoryForTests()
  state().restoreSnapshot({ nodes: [structuredClone(video)], edges: [], selectedNodeIds: [], groups: [] })
})

describe('返回尾帧 → 旁边落一张图', () => {
  it('和「截帧 → 尾帧」同一种卡、同一个名字、连着线；不抢选中', () => {
    state().addNodeResult('video', result('nomi-local://frame'))
    landPendingLastFrameCards()
    const [card] = cards()
    expect(card).toMatchObject({ kind: 'image', status: 'success', result: { type: 'image', url: 'nomi-local://frame' }, meta: { sourceVideoNodeId: 'video', sourceFrame: 'last' } })
    expect(card.title).toBe('Rain · 尾帧')
    expect(state().edges.map((edge) => [edge.source, edge.target])).toEqual([['video', card.id]])
    expect(state().selectedNodeIds).not.toContain(card.id)
  })

  it('同一条视频只落一张：再扫、换结果号再到、删掉卡、撤销之后都不再落', () => {
    state().addNodeResult('video', result('nomi-local://frame'))
    landPendingLastFrameCards()
    landPendingLastFrameCards()
    state().addNodeResult('video', result('nomi-local://frame', 'r2'))
    landPendingLastFrameCards()
    // 制作流程重开项目时会把同一版结果再投一次（不带卡号）：记号不能被盖掉。
    state().addNodeResult('video', result('nomi-local://frame', 'r2'))
    state().addNodeResult('video', result('nomi-local://frame'))
    landPendingLastFrameCards()
    expect(cards()).toHaveLength(1)
    state().undo()
    expect(cards()).toHaveLength(0)
    landPendingLastFrameCards()
    expect(cards()).toHaveLength(0)
  })

  it('这次没给：不落卡，视频照样是成功', () => {
    state().addNodeResult('video', result(null))
    landPendingLastFrameCards()
    expect(cards()).toHaveLength(0)
    expect(state().nodes[0].status).toBe('success')
  })

  it('没有待落的时候不写画布', () => {
    state().addNodeResult('video', result('nomi-local://frame'))
    landPendingLastFrameCards()
    const settled = state()
    landPendingLastFrameCards()
    expect(state()).toBe(settled)
  })

  it('这一栏能存盘再读回', () => {
    state().addNodeResult('video', result('nomi-local://frame'))
    landPendingLastFrameCards()
    const { nodes, edges, groups } = state()
    const reopened = generationCanvasSnapshotSchema.parse({ nodes, edges, groups, selectedNodeIds: [] })
    expect(reopened.nodes.find((node) => node.id === 'video')?.result?.lastFrame).toEqual({ url: 'nomi-local://frame', cardId: cards()[0].id })
  })
})
