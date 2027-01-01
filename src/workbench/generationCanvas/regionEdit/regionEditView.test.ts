// 改一块的那一版落到哪、小条此刻说什么：都从节点上的版本和运行记录算。
import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { nodeRunOutcomePatch } from '../store/nodeRunOutcome'
import { regionEditView } from './regionEditView'

const version = (id: string, createdAt: number): GenerationNodeResult => ({ id, type: 'image', url: `nomi-local://asset/p/${id}.png`, createdAt })
const [v1, v2] = [version('v1', 1), version('v2', 20)]
const RUN = { id: 'edit', status: 'running', startedAt: 10, updatedAt: 10, attempt: { editedFrom: 'v1' } } as unknown as GenerationNodeRunRecord
const DRAFT = { rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 } }

const card = (over: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id: 'n', kind: 'image', title: '图', prompt: '', position: { x: 0, y: 0 }, size: { width: 340, height: 340 }, meta: {},
  status: 'running', result: { ...v1, versionNo: 1 }, history: [{ ...v1, versionNo: 1 }], resultVersionMax: 1, runs: [RUN], ...over,
}) as GenerationCanvasNode
const apply = (node: GenerationCanvasNode, outcome: Parameters<typeof nodeRunOutcomePatch>[1]): GenerationCanvasNode => ({ ...node, ...nodeRunOutcomePatch(node, outcome) })

describe('改好的那一版', () => {
  it('旧任务可找回时，只用仍在排队的改图记录显示进度', () => {
    const node = card({ status: 'queued', runs: [
      { ...RUN, id: 'recover', status: 'recoverable', startedAt: 20 },
      { ...RUN, status: 'queued' },
    ] })
    expect(regionEditView(node, 5, DRAFT)).toEqual({ kind: 'running', startedAt: RUN.startedAt })
  })

  it('原位多一版，旧版还在，能和改之前对比', () => {
    const done = apply(card(), { kind: 'result', result: v2, runId: 'edit' })
    expect(done.result?.id).toBe('v2')
    expect(done.history?.map((entry) => entry.id)).toEqual(['v2', 'v1'])
    expect(regionEditView(done, 5, DRAFT)).toEqual({ kind: 'edited', before: { identity: 'v1', url: v1.url } })
  })

  it('途中换了主图：只进历史，不顶掉他后来选的，小条说在第几版', () => {
    const later = version('other', 3)
    const switched = card({ result: { ...later, versionNo: 2 }, history: [{ ...later, versionNo: 2 }, { ...v1, versionNo: 1 }], resultVersionMax: 2 })
    const done = apply(switched, { kind: 'result', result: v2, runId: 'edit' })
    expect(done.result?.id).toBe('other')
    expect(done.history?.some((entry) => entry.id === 'v2')).toBe(true)
    expect(regionEditView(done, 5, DRAFT)).toEqual({ kind: 'landed', versionNo: 3, identity: 'v2' })
  })

  it('没改成：图还在、卡照成功画，原因只由小条说', () => {
    const failed = apply(card(), { kind: 'status', status: 'error', error: '上游拒了', runId: 'edit' })
    expect(failed.status).toBe('success')
    expect(failed.result?.id).toBe('v1')
    expect(regionEditView(failed, 5, DRAFT)).toEqual({ kind: 'failed', error: '上游拒了' })
    // 他又动了框：上一回的失败收起。
    expect(regionEditView(failed, Date.now() + 1_000, DRAFT)).toEqual({ kind: 'draw', hasRect: true })
  })
})
