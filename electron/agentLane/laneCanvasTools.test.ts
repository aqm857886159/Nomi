import { describe, expect, it } from 'vitest'
import { createCanvasLaneTools } from './laneCanvasTools'
import { createLaneTools } from './laneTools.mts'
import type { CanvasWriteResult } from '../shared/agentCapabilities/canvasWrite'

describe('look_at_canvas · 本次发送的选区', () => {
  it('× 后的空选区不回填，主图换成第 3 版仍指第 2 版，删版不会改指主图', async () => {
    const node = { kind: 'image', title: '同名', prompt: '', hasResult: true, position: { x: 0, y: 0 }, status: 'success' }
    const history = ['r3', 'r2']
    const selected: string[] = []
    const handle = { id: 'canvas-node:b', targetId: 'b', revision: '41', kind: 'canvasNode', intentRole: 'subject',
      display: { title: '同名' }, locator: { type: 'canvasSelection', nodeIds: ['b'] }, canvasResult: { resultId: 'r2', versionNo: 2 } } as const
    const tool = createCanvasLaneTools({
      context: () => ({ target: { kind: 'canvas', nodeIds: selected }, contextSnapshot: { version: 1, handles: [
        { ...handle, targetId: 'a', intentRole: 'source', canvasResult: undefined, locator: undefined },
        ...(selected.length ? [handle] : []),
      ] } }),
      read: async () => ({ nodes: [{ ...node, id: 'a' }, { ...node, id: 'b', currentResultId: 'r3', resultIds: history }],
        selectedNodeIds: ['a'], edges: [], groups: [] }),
      write: async () => { throw new Error('read only') },
    }).find(t => t.name === 'look_at_canvas')!
    const read = () => tool.execute({}, { toolCallId: 'look', signal: new AbortController().signal })
    expect(await read()).toMatchObject({ ok: true, details: { selection: { total: 0 } } })
    selected.push('b')
    expect(await read()).toMatchObject({ ok: true, text: expect.stringMatching(/- b .*选中.*r2.*2/), details: { selection: { total: 1 } } })
    history.pop()
    expect(await read()).toMatchObject({ ok: false, failure: { code: 'capability_target_stale' } })
  })
})

describe('canvas write tool result closure', () => {
  it('puts the applied changeId in the model-visible tool result so the next undo turn can settle', async () => {
    const receipt: CanvasWriteResult = {
      applied: true,
      proposalId: 'proposal-1',
      changeId: 'canvas:v1:proposal-1',
      operation: 'create_canvas_nodes',
      affectedNodeIds: ['node-1'],
      affectedEdgeIds: [],
      clientIdToNodeId: { artifact: 'node-1' },
      connectedCount: 0,
      skippedEdges: [],
      reconciliation: { ok: true, deviationCount: 0 },
    }
    const [canvasDescriptor] = createCanvasLaneTools({
      read: async () => ({ nodes: [], edges: [], groups: [] }),
      write: async () => receipt,
    }).filter(tool => tool.name === 'make_artifact')
    if (!canvasDescriptor) throw new Error('make_artifact descriptor missing')
    const [tool] = createLaneTools([canvasDescriptor])
    const result = await tool.execute('call-1', {
      fileType: 'text', title: 'R13_UNDO_CANVAS', content: '真实回合画布撤销',
    }, undefined, (() => undefined) as never)
    const text = result.content.filter(part => part.type === 'text').map(part => part.text).join('')
    expect(text).toContain('changeId=canvas:v1:proposal-1')
    expect(result.details).toMatchObject({ changeId: 'canvas:v1:proposal-1' })
  })

})
