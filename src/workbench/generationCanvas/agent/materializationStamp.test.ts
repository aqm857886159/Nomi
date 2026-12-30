// 物化幂等章的类级测试：判据归**写边界**所有，而不是每个调用方各写一份。
//
// 2026-09-10 之前 capabilityApplyHandler 与 multiShotCanvasLanding 各手写了一份去重；
// 每多一个落地入口就多一份实现，漏掉任何一份，用户看到的就是 agent 重试堆出的重复节点。
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./availableModels', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./availableModels')>()),
  listAvailableModelsForAgent: vi.fn(async () => []),
}))

import { applyCanvasToolCall, resolveCanvasToolNodeId } from './applyCanvasToolCall'
import { resetClientIdRegistry, resolveCanvasNodeReference } from './clientIdRegistry'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import {
  indexMaterializedNodes,
  materializationKey,
  materializedNodeIdsByClientId,
  productionShotStampId,
  readNodeInputStamp,
} from './materializationStamp'
import { storyboardShotToCreateNodesArgs, type PlanShot } from './storyboardPlan'
import { listAvailableModelsForAgent } from './availableModels'

describe('materialization stamp (pure)', () => {
  it('旧版按位置写入的首帧章按帧号识别，旧项目无帧号的首图保持原键', () => {
    const operationId = 'storyboard:design'
    const meta = { shotId: 's1', materializationOperationId: operationId, storyboardKeyframe: true }
    const nodes = [
      { id: 'second', kind: 'image' as const, meta: { ...meta, storyboardFrameId: 'frame-2', materializationClientId: 's1-keyframe' } },
      { id: 'first', kind: 'image' as const, meta: { ...meta, storyboardFrameId: 'frame-1', materializationClientId: 's1-frame-frame-1' } },
    ]
    const targets = [{ clientId: 's1-keyframe' }, { clientId: 's1-frame-frame-2' }]
    const index = indexMaterializedNodes(nodes)
    const byClient = materializedNodeIdsByClientId(nodes, operationId, targets)
    for (const [clientId, id] of [['s1-keyframe', 'first'], ['s1-frame-frame-2', 'second']] as const) {
      expect(index.get(materializationKey({ operationId, clientId }))).toBe(id)
      expect(byClient.get(clientId)).toBe(id)
    }
    const legacy = [{ id: 'legacy', kind: 'image' as const, meta: { ...meta, materializationClientId: 's1-keyframe' } }]
    expect(materializedNodeIdsByClientId(legacy, operationId, targets)).toEqual(new Map([['s1-keyframe', 'legacy']]))
  })

  it('章的身份是两段：同 clientId 落在不同 operation 下是两个节点', () => {
    const index = indexMaterializedNodes([
      { id: 'n1', meta: { materializationOperationId: 'op-a', materializationClientId: 's1' } },
      { id: 'n2', meta: { materializationOperationId: 'op-b', materializationClientId: 's1' } },
    ])
    expect(index.get(materializationKey({ operationId: 'op-a', clientId: 's1' }))).toBe('n1')
    expect(index.get(materializationKey({ operationId: 'op-b', clientId: 's1' }))).toBe('n2')
  })

  it('缺任一段的节点不进索引（半个章不是身份）', () => {
    const index = indexMaterializedNodes([
      { id: 'n1', meta: { materializationOperationId: 'op-a' } },
      { id: 'n2', meta: { materializationClientId: 's1' } },
      { id: 'n3', meta: {} },
    ])
    expect(index.size).toBe(0)
  })

  it('入参里的脏 operationId 被挡住（不让脏章污染画布 meta）', () => {
    expect(readNodeInputStamp({ metadata: { materializationOperationId: 'op a b', materializationClientId: 's1' } })).toBeNull()
    expect(readNodeInputStamp({ metadata: { materializationOperationId: 'canvas-landing:run-1', materializationClientId: 's1' } }))
      .toEqual({ operationId: 'canvas-landing:run-1', clientId: 's1' })
  })

  it('materializedNodeIdsByClientId blocks cross-kind reuse while keeping legacy same-kind and untyped nodes compatible', () => {
    const op = 'canvas-landing:run-1'
    const nodes = [
      { id: 'n-legacy-img', kind: 'image' as const, meta: { materializationOperationId: op, materializationClientId: 's1', productionShotId: 's1' } },
      { id: 'n-bare-vid', kind: 'video' as const, meta: { materializationOperationId: op, materializationClientId: 's2' } },
      { id: 'n-untyped', meta: { materializationOperationId: op, materializationClientId: 's3' } },
      { id: 'n-anchor', kind: 'image' as const, meta: { materializationOperationId: op, materializationClientId: 'a1', productionShotId: 'a1', productionShotRole: 'anchor' } },
    ]
    const mismatched = materializedNodeIdsByClientId(nodes, op, [
      { clientId: 's1', stampId: productionShotStampId({ shotId: 's1' }, 'video'), kind: 'video' },
      { clientId: 's2', stampId: productionShotStampId({ shotId: 's2' }, 'image'), kind: 'image' },
      { clientId: 's3', stampId: productionShotStampId({ shotId: 's3' }, 'video'), kind: 'video' },
      { clientId: 'a1', stampId: productionShotStampId({ shotId: 'a1', role: 'anchor' }, 'image'), kind: 'image' },
    ])
    expect(mismatched.has('s1')).toBe(false)
    expect(mismatched.has('s2')).toBe(false)
    expect(mismatched.get('s3')).toBe('n-untyped')
    expect(mismatched.get('a1')).toBe('n-anchor')

    const matching = materializedNodeIdsByClientId(nodes, op, [
      { clientId: 's1', stampId: productionShotStampId({ shotId: 's1' }, 'image'), kind: 'image' },
      { clientId: 's2', stampId: productionShotStampId({ shotId: 's2' }, 'video'), kind: 'video' },
    ])
    expect(matching.get('s1')).toBe('n-legacy-img')
    expect(matching.get('s2')).toBe('n-bare-vid')

    const index = indexMaterializedNodes(nodes)
    expect(index.get(materializationKey({ operationId: op, clientId: 'image:s1' }))).toBe('n-legacy-img')
    expect(index.has(materializationKey({ operationId: op, clientId: 'video:s1' }))).toBe(false)
    expect(index.get(materializationKey({ operationId: op, clientId: 'a1' }))).toBe('n-anchor')
  })
})

describe('create_canvas_nodes idempotency lives in the write boundary', () => {
  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  })

  it.each(['legacy', 'current'])('keeps the %s image and materializes the same shot as video exactly once', async (version) => {
    const options = { storyboardDesignId: 'd', materializationOperationId: 'storyboard:d' }
    function row(shotKind: 'image' | 'video') {
      const shot: PlanShot = { index: 1, shotId: 's1', shotKind, durationSec: 5, anchorIds: [], prompt: '街口' }
      return storyboardShotToCreateNodesArgs({ title: '雨夜', anchors: [], shots: [shot] }, shot, options)
    }
    const image = row('image')
    if (version === 'legacy') {
      image.nodes[0].metadata = { ...image.nodes[0].metadata, materializationClientId: 's1' }
    }
    await applyCanvasToolCall('create_canvas_nodes', image)
    const original = structuredClone(useGenerationCanvasStore.getState().nodes[0])
    await applyCanvasToolCall('create_canvas_nodes', row('video'))
    await applyCanvasToolCall('create_canvas_nodes', row('video'))
    const reusedImage = (await applyCanvasToolCall('create_canvas_nodes', row('image'))) as {
      clientIdToNodeId: Record<string, string>
    }
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes).toHaveLength(2)
    expect(nodes.find(node => node.kind === 'image')).toEqual(original)
    const video = nodes.find(node => node.kind === 'video')
    expect(video?.meta).toMatchObject({ shotId: 's1', storyboardDesignId: 'd' })
    expect(reusedImage.clientIdToNodeId.s1).toBe(original.id)
    expect(resolveCanvasNodeReference('s1', nodes)).toEqual({
      kind: 'ambiguous',
      requestedId: 's1',
      candidates: expect.arrayContaining([
        expect.objectContaining({ id: original.id }),
        expect.objectContaining({ id: video!.id }),
      ]),
    })
    if (version === 'current') {
      expect(resolveCanvasToolNodeId('image:s1', nodes)).toBe(original.id)
    }
  })

  const args = () => ({
    nodes: [
      { clientId: 'a1', kind: 'image', title: '锚', metadata: { materializationOperationId: 'op-x', materializationClientId: 'a1' } },
      { clientId: 's1', kind: 'video', title: '镜 1', metadata: { materializationOperationId: 'op-x', materializationClientId: 's1' } },
    ],
    edges: [{ sourceClientId: 'a1', targetClientId: 's1', mode: 'reference' }],
    anchorCount: 1,
  })

  it('同一批重放两次：节点不翻倍，clientId 仍指得到已有节点', async () => {
    const first = (await applyCanvasToolCall('create_canvas_nodes', args())) as {
      createdNodeIds: string[]
      clientIdToNodeId: Record<string, string>
    }
    expect(first.createdNodeIds).toHaveLength(2)

    const second = (await applyCanvasToolCall('create_canvas_nodes', args())) as {
      createdNodeIds: string[]
      clientIdToNodeId: Record<string, string>
    }
    expect(second.createdNodeIds).toHaveLength(0)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    // 复用的映射照样回给调用方 + 进 clientId 注册表（后续连边 / set_prompt 指得到）。
    expect(second.clientIdToNodeId.s1).toBe(first.clientIdToNodeId.s1)
    expect(resolveCanvasToolNodeId('s1')).toBe(first.clientIdToNodeId.s1)
  })

  it('只有一半带章已存在：补建缺的那半，锚数跟着重算（布局不把镜头当成锚）', async () => {
    const first = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [args().nodes[0]],
      edges: [],
      anchorCount: 1,
    })) as { createdNodeIds: string[] }
    expect(first.createdNodeIds).toHaveLength(1)

    const second = (await applyCanvasToolCall('create_canvas_nodes', args())) as {
      createdNodeIds: string[]
      clientIdToNodeId: Record<string, string>
    }
    expect(second.createdNodeIds).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    // 边在补建之后仍然连得上（复用节点已登记进注册表）。
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(1)
  })

  it.each(['catalog', 'target'] as const)('concurrent repeated placement after %s wait creates one batch and one edge', async (boundary) => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const waiting = vi.fn(async () => { await held })
    vi.mocked(listAvailableModelsForAgent).mockImplementation(async () => { await waiting(); return [] })
    const input = args()
    const concurrentInput = boundary === 'catalog'
      ? {...input,nodes:input.nodes.map(node=>({...node,modelKey:'test-model'}))}
      : input
    const invoke = () => applyCanvasToolCall('create_canvas_nodes', concurrentInput, undefined, undefined, undefined, undefined,
      boundary === 'target' ? waiting : undefined)
    try {
      const first = invoke()
      const second = invoke()
      expect(waiting).toHaveBeenCalledTimes(2)
      release()
      const results = await Promise.all([first,second]) as Array<{createdNodeIds:string[];clientIdToNodeId:Record<string,string>}>
      expect(results.flatMap(result=>result.createdNodeIds)).toHaveLength(2)
      expect(results[0].clientIdToNodeId).toEqual(results[1].clientIdToNodeId)
      expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
      expect(useGenerationCanvasStore.getState().edges).toHaveLength(1)
    } finally {
      release()
      vi.mocked(listAvailableModelsForAgent).mockResolvedValue([])
    }
  })

  it('不带章的节点不受影响（agent 直接建卡照旧每次都建）', async () => {
    const plain = { nodes: [{ clientId: 'p1', kind: 'image', title: '卡' }], edges: [] }
    await applyCanvasToolCall('create_canvas_nodes', plain)
    await applyCanvasToolCall('create_canvas_nodes', plain)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
  })
})
