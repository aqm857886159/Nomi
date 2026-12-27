// 「不拍了 · 找回」：名单只记在拆解表上，画布那张卡不动；划掉的一镜谁来请求都不发，拍过的划不掉。
import { beforeEach, describe, expect, it } from 'vitest'
import { projectCanvasRead } from '../../../../../electron/shared/agentCapabilities/canvasRead'
import { formatCanvasForAgent } from '../../../../../electron/shared/agentCapabilities/canvasReadCompact'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { handOverPrecheck } from '../../../production/handOverPrecheck'
import { setShotDropped } from './shotTableActions'
import { createDeconstructionShotTable } from './shotTableFacts'

const at = { x: 0, y: 0 }
const shot = (index: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id: `new-${index}`, kind: 'video', title: `新 ${index}`, prompt: '挤出一条膏体', position: at, status: 'idle', shotIndex: index, ...extra,
  meta: {
    modelVendor: 'apimart', modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 't2v' },
    learnedFrom: { tableNodeId: 'table', rowIds: [`fact-${index}`] },
  },
})
const film = createDeconstructionShotTable('film', '原片')
const table: GenerationCanvasNode = {
  id: 'table', kind: 'shot_table', title: '分镜表', prompt: '', position: at, status: 'idle',
  meta: { shotTable: { ...film, source: { ...film.source, status: 'ready' }, rows: [1, 2, 3].map((index) => ({
    rowId: `fact-${index}`, order: index, startSeconds: index - 1, endSeconds: index, durationSeconds: 1, carriedOver: false, cells: { visual: `原片 ${index}` },
  })) } },
}
const SHOTS = [1, 2, 3].map((index) => shot(index))
const canvas = () => useGenerationCanvasStore.getState()
const codes = (ids: string[]) => Object.fromEntries([...handOverPrecheck(ids, canvas())].map(([id, failure]) => [id, failure.code]))

beforeEach(() => canvas().restoreSnapshot({ nodes: [structuredClone(table), ...structuredClone(SHOTS)], edges: [], groups: [], selectedNodeIds: [] }))

describe('这一镜不拍了', () => {
  it('划掉第 2 镜：助手点名三镜一起拍，第 2 镜发不出去，另外两镜照发；卡还在画布上', () => {
    setShotDropped('new-2', true)
    expect(codes(['new-1', 'new-2', 'new-3'])).toEqual({ 'new-2': 'shot_dropped' })
    expect(canvas().nodes.map((node) => node.id)).toContain('new-2')
  })

  it('划掉的镜，只给它用的静帧也不出；别的镜还用着的那张照出', () => {
    const still = (id: string): GenerationCanvasNode => ({ id, kind: 'image', title: '', prompt: '第一眼', position: at, status: 'idle',
      meta: { modelVendor: 'apimart', modelKey: 'gpt-image-2', anchorKind: 'frame' } })
    const uses = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, mode: 'reference' as const })
    canvas().restoreSnapshot({ nodes: [structuredClone(table), ...structuredClone(SHOTS), still('own'), still('shared')],
      edges: [uses('own', 'new-2'), uses('shared', 'new-2'), uses('shared', 'new-3')], groups: [], selectedNodeIds: [] })
    const stopped = () => Object.entries(codes(['own', 'shared', 'new-2'])).filter(([, code]) => code === 'shot_dropped').map(([id]) => id)
    expect(stopped()).toEqual([])
    setShotDropped('new-2', true)
    expect(stopped()).toEqual(['own', 'new-2'])
  })

  it('存盘再开，「不拍了」还在', () => {
    setShotDropped('new-2', true)
    canvas().restoreSnapshot(JSON.parse(JSON.stringify(canvas().readSnapshot())))
    expect(codes(['new-1', 'new-2'])).toEqual({ 'new-2': 'shot_dropped' })
  })

  it('找回、⌘Z 都回到三镜都能拍', () => {
    setShotDropped('new-2', true)
    setShotDropped('new-2', false)
    expect(codes(['new-1', 'new-2', 'new-3'])).toEqual({})
    setShotDropped('new-3', true)
    canvas().undo()
    expect(codes(['new-1', 'new-2', 'new-3'])).toEqual({})
  })

  it('划掉以后他自己在画布上拍了它：按拍过的算，不再说「不拍了」', () => {
    setShotDropped('new-2', true)
    canvas().updateNode('new-2', { status: 'success', result: { id: 'r', type: 'video', url: 'nomi-local://a.mp4', createdAt: 1 } })
    expect(codes(['new-2'])).toEqual({})
  })

  it('助手读画布时知道哪一镜被划掉了；没划过就一个字不多', () => {
    const read = () => projectCanvasRead({ nodes: canvas().nodes, edges: [], groups: [], selectedNodeIds: [] })
    const facts = () => read().nodes.find((node) => node.id === 'table')?.shotTable
    expect(facts()).toBeDefined()
    expect(facts()).not.toHaveProperty('droppedNodeIds')
    setShotDropped('new-2', true)
    expect(facts()?.droppedNodeIds).toEqual(['new-2'])
    expect(formatCanvasForAgent(read())).toContain('不拍的新镜头: new-2')
  })
})
