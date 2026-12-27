import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'
import { projectParameterReferenceSlots } from '../model/parameterReferenceSlots'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getClipboard } from './canvasClipboard'

const image = (id: string): GenerationCanvasNode => ({ id, title: id, kind: 'image', categoryId: 'shots', position: { x: 120, y: 100 }, meta: {} })
const video = (id: string): GenerationCanvasNode => ({ ...image(id), kind: 'video', meta: projectParameterReferenceSlots({ modelKey: 'multi', modelVendor: 'custom' }, { parameters: ['a', 'b'].map((key) => ({ key, label: key, type: 'image-url' })) }) })
const state = () => useGenerationCanvasStore.getState()
beforeEach(() => { __resetGenerationCanvasHistoryForTests(); state().restoreSnapshot({ nodes: [image('one'), image('two'), image('three'), video('target')], edges: [], groups: [] }) })

describe('multi-selection connection gesture', () => {
  it.each(['right', 'left'] as const)('fills capacity once and undoes all edges in one step, dragging from %s', (side) => {
    state().selectNodes(['one', 'two', 'three'])
    const before = state().readDocumentSnapshot()
    state().startConnection(side === 'right' ? 'one' : 'target', side)
    expect(state().connectToNode(side === 'right' ? 'target' : 'one')).toMatchObject({ ok: true, connected: 2, skipped: 1 })
    expect(state().edges.map((edge) => edge.targetParamKey)).toEqual(['a', 'b'])
    expect(state().edges.every((edge) => !edge.viaGroupId)).toBe(true)
    state().undo()
    expect(state().readDocumentSnapshot()).toEqual(before)
    state().redo()
    expect(state().edges).toHaveLength(2)
  })
  it('expands the destination selection, and skips existing edges without a new undo step', () => {
    state().restoreSnapshot({ nodes: [image('one'), video('a'), video('b')], edges: [], groups: [] })
    state().selectNodes(['a', 'b'])
    state().startConnection('one')
    expect(state().connectToNode('a')).toMatchObject({ connected: 2, skipped: 0 })
    state().startConnection('one')
    expect(state().connectToNode('b')).toMatchObject({ connected: 0, alreadyConnected: 2 })
    state().undo()
    expect(state().edges).toHaveLength(0)
  })
})

it('Alt drag copies selected graph, preserves original positions and clipboard, and undoes copy plus move together', () => {
  state().selectNodes(['one', 'two'])
  state().copySelectedNodes()
  const clipboard = getClipboard()
  const before = state().readDocumentSnapshot()
  const mapping = state().duplicateNodesForDrag(['one', 'two'])
  expect(mapping.size).toBe(2)
  expect(state().nodes).toHaveLength(6)
  for (const [original, copy] of mapping) {
    state().moveNode(copy, { x: 400, y: 300 })
    expect(state().nodes.find((node) => node.id === original)?.position).toEqual({ x: 120, y: 100 })
  }
  expect(getClipboard()).toBe(clipboard)
  state().undo()
  expect(state().readDocumentSnapshot()).toEqual(before)
  state().redo()
  expect(state().nodes.filter((node) => [...mapping.values()].includes(node.id)).every((node) => node.position.x === 400)).toBe(true)
})

it('shares the archetype total reference budget across uploaded audio, pending image edges and video edges', () => {
  const target: GenerationCanvasNode = { ...video('target'), meta: {
    archetype: { id: 'minimax-h3-apimart', modeId: 'ref' },
    referenceAudioUrls: ['https://example.com/a.mp3', 'https://example.com/b.mp3', 'https://example.com/c.mp3'],
  } }
  const images = Array.from({ length: 9 }, (_, i) => image(`image-${i}`))
  const clips = Array.from({ length: 3 }, (_, i) => ({ ...image(`clip-${i}`), kind: 'video' as const }))
  state().restoreSnapshot({ nodes: [target, ...images, ...clips], edges: [], groups: [] })
  state().selectNodes([...images, ...clips].map((node) => node.id))
  state().startConnection(images[0].id)
  expect(state().connectToNode('target')).toMatchObject({ connected: 9, skipped: 3 })
  expect(state().edges).toHaveLength(9)
})

it('Alt copies preserve the current paste grouping rule and internal edges without moving source membership', () => {
  state().connectNodes('one', 'two', 'reference')
  state().selectNodes(['two', 'one'])
  state().groupSelectedNodes('shots')
  const before = state().readDocumentSnapshot()
  const mapping = state().duplicateNodesForDrag(['two', 'one'])
  expect(state().groups).toEqual(before.groups)
  expect(state().edges.some((edge) => edge.source === mapping.get('one') && edge.target === mapping.get('two'))).toBe(true)
  expect(state().groups.every((group) => group.nodeIds.every((id) => ![...mapping.values()].includes(id)))).toBe(true)
  state().undo()
  expect(state().readDocumentSnapshot()).toEqual(before)
})

it('addNodes adds 40 nodes in one atomic batch with incrementing shotIndex, preserved meta, one subscriber fire, one persist bump, and one undo', () => {
  const before = state().readDocumentSnapshot()
  const beforeRevision = state().persistRevision
  let notifications = 0
  const unsubscribe = useGenerationCanvasStore.subscribe(() => { notifications += 1 })
  const batch = Array.from({ length: 40 }, (_, i) => ({
    kind: 'video' as const,
    categoryId: 'shots' as const,
    title: `Shot ${i + 1}`,
    prompt: `Prompt ${i + 1}`,
    position: { x: 100 + (i % 5) * 320, y: 100 + Math.floor(i / 5) * 240 },
    exactPosition: true,
    meta: { modelKey: 'seedance-2', productionShotId: `shot-${i + 1}` },
  }))
  const created = state().addNodes(batch)
  unsubscribe()

  expect(created).toHaveLength(40)
  expect(state().nodes).toHaveLength(before.nodes.length + 40)
  expect(notifications).toBe(1)
  expect(state().persistRevision).toBe(beforeRevision + 1)
  const indexes = created.map((node) => node.shotIndex)
  expect(new Set(indexes).size).toBe(40)
  for (let i = 1; i < indexes.length; i++) expect(indexes[i]!).toBe(indexes[i - 1]! + 1)
  expect(created[0]?.meta).toMatchObject({ modelKey: 'seedance-2', productionShotId: 'shot-1' })
  expect(created[39]?.meta).toMatchObject({ modelKey: 'seedance-2', productionShotId: 'shot-40' })
  expect(state().selectedNodeIds).toEqual([created[39]!.id])

  state().undo()
  expect(state().readDocumentSnapshot()).toEqual(before)
})
