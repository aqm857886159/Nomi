import { expect, it } from 'vitest'
import { sentReferenceSlots } from '../nodes/controls/archetypeMeta'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { resolveReferencePlacement } from '../runner/referenceSlots'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyCanvasToolCall } from './applyCanvasToolCall'
import { reconcileProposal } from './reconcile'

it('助手明确只作参考的普通图片，在换模型后给创作者上传的首尾图让位', async () => {
  const store = useGenerationCanvasStore.getState
  const refUrl = 'https://media.test/assistant.png'
  const uploaded = ['https://media.test/first.png', 'https://media.test/last.png']
  const source = store().addNode({ kind: 'image', title: '氛围参考图' })
  store().updateNode(source.id, { result: { id: 'image-result', type: 'image', url: refUrl, createdAt: 0 } })
  const target = store().addNode({ kind: 'video', title: '雨夜镜头', meta: { archetype: { id: 'seedance-2', modeId: 'omni' } } })
  const args = { edges: [{ sourceClientId: source.id, targetClientId: target.id, mode: 'reference' }] }
  const result = await applyCanvasToolCall('connect_canvas_edges', args)
  expect(result).toMatchObject({ connectedCount: 1 })

  store().updateNode(target.id, { meta: {
    archetype: { id: 'kling-3.0', modeId: 'i2v' },
    modelKey: 'kling-3.0', vendor: 'apimart', referenceImageUrls: uploaded,
  } })
  const { nodes, edges } = store()
  const current = nodes.find(node => node.id === target.id)!
  const refs = resolveGenerationReferences(current, { nodes, edges })
  expect.soft(sentReferenceSlots(current.meta, refs.archetypeMode!.mode, refs).slots.flat()).toEqual(uploaded)
  expect.soft(resolveReferencePlacement(current, nodes, edges).heldCards).toEqual([source.id])
  expect.soft(edges).toMatchObject([{ mode: 'character_ref' }])
  expect(reconcileProposal({
    steps: [{ toolName: 'connect_canvas_edges', effectiveArgs: args, result }],
    clientIdToNodeId: {},
    nodes,
    edges,
  })).toMatchObject({ ok: true })
})
