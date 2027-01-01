import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { CENTER_PLACEMENT_ANCHOR } from '../model/canvasPlacement'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { createNodeFromDraggedResult, parseCanvasResultDrag, encodeCanvasResultDrag } from '../components/canvasResultDrag'

function imageNode(id: string, position: { x: number; y: number }, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return { id, kind: 'image', title: id, prompt: '', position, categoryId: 'shots', size: { width: 240, height: 160 }, ...extra }
}

function center(node: GenerationCanvasNode): { x: number; y: number } {
  const size = resolveNodeVisualSize(node)
  return { x: node.position.x + size.width / 2, y: node.position.y + size.height / 2 }
}

function pastedNodes(originals: readonly GenerationCanvasNode[]) {
  const originalIds = new Set(originals.map((node) => node.id))
  return useGenerationCanvasStore.getState().nodes.filter((node) => !originalIds.has(node.id))
}

describe('Cmd/Ctrl+V pastes the cluster centred on the pointer placement', () => {
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [imageNode('a', { x: 100, y: 200 }), imageNode('b', { x: 400, y: 260 })],
      edges: [{ id: 'edge-a-b', source: 'a', target: 'b' }],
      groups: [],
      selectedNodeIds: [],
    })
  })

  it('puts the centre of the pasted bounding box exactly on the point (not its top-left corner)', () => {
    const store = useGenerationCanvasStore.getState()
    store.selectNodes(['a', 'b'])
    store.copySelectedNodes()
    store.pasteNodes({ x: -900, y: 50 }, CENTER_PLACEMENT_ANCHOR)
    const pasted = pastedNodes(store.nodes)
    const left = Math.min(...pasted.map((node) => node.position.x))
    const right = Math.max(...pasted.map((node) => node.position.x + resolveNodeVisualSize(node).width))
    const top = Math.min(...pasted.map((node) => node.position.y))
    const bottom = Math.max(...pasted.map((node) => node.position.y + resolveNodeVisualSize(node).height))
    // 阳性对照：不传 anchor（旧左上角约定）时 left 会等于 -900，这两条都会红。
    expect(Math.abs((left + right) / 2 - -900)).toBeLessThanOrEqual(1)
    expect(Math.abs((top + bottom) / 2 - 50)).toBeLessThanOrEqual(1)
    // 簇内相对排布不变。
    expect(pasted[1].position.x - pasted[0].position.x).toBe(300)
    expect(pasted[1].position.y - pasted[0].position.y).toBe(60)
  })
  it('avoids overlapping existing nodes and clamps inside visible bounds including composer left overhang', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [imageNode('src', { x: 180, y: 180 }, { size: { width: 340, height: 340 } })],
      edges: [],
      groups: [],
      selectedNodeIds: [],
    })
    const store = useGenerationCanvasStore.getState()
    store.selectNodes(['src'])
    store.copySelectedNodes()
    const visibleBounds = { x: 0, y: 0, width: 1372, height: 812 }
    // Pointer was on the left half of the source node near the left edge of the stage.
    store.pasteNodes({ x: 200, y: 280 }, CENTER_PLACEMENT_ANCHOR, { visibleBounds, zoom: 1 })
    const state = useGenerationCanvasStore.getState()
    const pasted = pastedNodes(store.nodes)
    expect(pasted).toHaveLength(1)
    const copy = pasted[0]!
    const src = state.nodes.find((node) => node.id === 'src')!
    const copySize = resolveNodeVisualSize(copy)
    const srcSize = resolveNodeVisualSize(src)
    const overlapsSource = (
      copy.position.x < src.position.x + srcSize.width &&
      copy.position.x + copySize.width > src.position.x &&
      copy.position.y < src.position.y + srcSize.height &&
      copy.position.y + copySize.height > src.position.y
    )
    expect(overlapsSource).toBe(false)
    // Selected pasted image node mounts a 600px centered composer: its left edge must stay inside the stage left bound.
    const composerLeft = copy.position.x + copySize.width / 2 - 300
    expect(copy.position.x).toBeGreaterThanOrEqual(visibleBounds.x)
    expect(composerLeft).toBeGreaterThanOrEqual(visibleBounds.x)
    expect(copy.position.x + copySize.width).toBeLessThanOrEqual(visibleBounds.x + visibleBounds.width)
  })

  it('clamps near-left-edge paste even when no existing node collides', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [imageNode('far', { x: 900, y: 200 }, { size: { width: 340, height: 340 } })],
      edges: [],
      groups: [],
      selectedNodeIds: [],
    })
    const store = useGenerationCanvasStore.getState()
    store.selectNodes(['far'])
    store.copySelectedNodes()
    const visibleBounds = { x: 0, y: 0, width: 1372, height: 812 }
    store.pasteNodes({ x: 30, y: 260 }, CENTER_PLACEMENT_ANCHOR, { visibleBounds, zoom: 1 })
    const [copy] = pastedNodes(store.nodes)
    const copySize = resolveNodeVisualSize(copy)
    expect(copy.position.x).toBeGreaterThanOrEqual(visibleBounds.x)
    expect(copy.position.x + copySize.width / 2 - 300).toBeGreaterThanOrEqual(visibleBounds.x)
  })


})

describe('interactive paste in the measured viewport', () => {
  const card = (id: string, x: number, y: number, kind: 'image' | 'text' = 'image') =>
    imageNode(id, { x, y }, { kind, size: { width: 280, height: 190 } })

  function paste(nodes: GenerationCanvasNode[], ids: string[], point: { x: number; y: number }, width: number, height: number, zoom: number) {
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
    store.selectNodes(ids)
    store.copySelectedNodes()
    store.pasteNodes(point, CENTER_PLACEMENT_ANCHOR, {
      visibleBounds: { x: 0, y: 0, width: width / zoom, height: height / zoom }, zoom,
    })
    return pastedNodes(nodes)
  }

  it.each([
    ['text', 1280, 0.5, 380, 16], ['text', 400, 0.5, 380, 10], ['image', 620, 1, 600, 10],
  ] as const)('keeps the %s composer inside both edges of a %ipx stage', (kind, width, zoom, composer, inset) => {
    for (const left of [true, false]) {
      const [copy] = paste([card('source', 3000, 24, kind)], ['source'], { x: left ? 0 : width / zoom, y: 260 }, width, 760, zoom)
      const mid = center(copy).x * zoom
      expect(left ? mid - composer / 2 : mid + composer / 2).toBe(left ? inset : width - inset)
    }
  })

  it.each([[0, 344], [24, 368]])('touches the source footprint at x=%i on an 820×440 stage', (x, expectedX) => {
    const source = card('source', x, 24)
    const [copy] = paste([source], ['source'], center(source), 820, 440, 1)
    expect(copy.position).toEqual({ x: expectedX, y: 24 })
    expect([center(copy).x - 300, center(copy).x + 300]).toEqual([expectedX - 160, expectedX + 440])
  })

  it('aligns an interior member with the middle obstacle on a 1090×300 stage', () => {
    const copies = paste([card('a', -2000, 24), card('b', -1300, 24), card('obstacle', 391, 24)],
      ['a', 'b'], { x: 490, y: 119 }, 1090, 300, 1)
    expect(copies.map((node) => node.position)).toEqual([{ x: 35, y: 24 }, { x: 735, y: 24 }])
  })
})

describe('Alt/⌥ drag of a frame duplicates the frame with its members in one undo step', () => {
  const frame: NodeGroup = {
    id: 'frame-1', name: '雨夜', categoryId: 'shots', nodeIds: ['m1', 'm2'],
    frameBounds: { x: 60, y: 140, w: 700, h: 420 }, createdAt: 1, updatedAt: 1,
  }
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        imageNode('m1', { x: 100, y: 200 }, { groupId: 'frame-1' }),
        imageNode('m2', { x: 400, y: 260 }, { groupId: 'frame-1' }),
        imageNode('outside', { x: 1400, y: 200 }),
      ],
      edges: [
        { id: 'edge-m1-m2', source: 'm1', target: 'm2' },
        { id: 'edge-outside-m1', source: 'outside', target: 'm1' },
      ],
      groups: [frame],
      selectedNodeIds: [],
    })
  })

  it('copies members (in place), their internal edge and the frame rectangle; originals untouched', () => {
    const before = useGenerationCanvasStore.getState()
    const copyId = before.duplicateGroupForDrag('frame-1')
    const state = useGenerationCanvasStore.getState()
    const copy = state.groups.find((group) => group.id === copyId)
    expect(copy).toBeTruthy()
    expect(copy?.frameBounds).toEqual(frame.frameBounds)
    expect(copy?.nodeIds).toHaveLength(2)
    const copies = state.nodes.filter((node) => copy?.nodeIds.includes(node.id))
    expect(copies.map((node) => node.position)).toEqual([{ x: 100, y: 200 }, { x: 400, y: 260 }])
    expect(copies.every((node) => node.groupId === copyId)).toBe(true)
    // 成员之间那条边跟着复制；从框外连进来的边不复制（与 ⌘C/⌘V 同一边界）。
    expect(state.edges.filter((edge) => copy?.nodeIds.includes(edge.source) && copy?.nodeIds.includes(edge.target))).toHaveLength(1)
    expect(state.edges.filter((edge) => edge.source === 'outside')).toHaveLength(1)
    expect(state.groups.find((group) => group.id === 'frame-1')?.nodeIds).toEqual(['m1', 'm2'])
    expect(state.selectedNodeIds).toEqual(copy?.nodeIds)
  })

  it('then moving the copy leaves the original in place, and one undo removes the whole copy', () => {
    const store = useGenerationCanvasStore.getState()
    const copyId = store.duplicateGroupForDrag('frame-1')!
    store.moveGroupNodes(copyId, { x: 900, y: 40 }, { persist: false, emit: false })
    let state = useGenerationCanvasStore.getState()
    expect(state.groups.find((group) => group.id === copyId)?.frameBounds).toEqual({ x: 960, y: 180, w: 700, h: 420 })
    expect(state.nodes.find((node) => node.id === 'm1')?.position).toEqual({ x: 100, y: 200 })
    expect(state.groups.find((group) => group.id === 'frame-1')?.frameBounds).toEqual(frame.frameBounds)
    state.undo()
    state = useGenerationCanvasStore.getState()
    expect(state.groups.map((group) => group.id)).toEqual(['frame-1'])
    expect(state.nodes.map((node) => node.id).sort()).toEqual(['m1', 'm2', 'outside'])
    expect(state.edges).toHaveLength(2)
  })

  it('duplicates an empty frame too (the first step of "draw a frame, then fill it")', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [], edges: [], selectedNodeIds: [],
      groups: [{ ...frame, nodeIds: [] }],
    })
    const copyId = useGenerationCanvasStore.getState().duplicateGroupForDrag('frame-1')
    const copy = useGenerationCanvasStore.getState().groups.find((group) => group.id === copyId)
    expect(copy?.frameBounds).toEqual(frame.frameBounds)
    expect(copy?.nodeIds).toEqual([])
  })
})

describe('Alt/⌥ dragging one version out of the result stack', () => {
  const v1 = { id: 'r1', type: 'image' as const, url: 'nomi-local://p/v1.png', createdAt: 1 }
  const v2 = { id: 'r2', type: 'image' as const, url: 'nomi-local://p/v2.png', createdAt: 2 }
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [imageNode('gen', { x: 0, y: 0 }, { result: v1, history: [v1, v2], status: 'success' })],
      edges: [], groups: [], selectedNodeIds: [],
    })
  })

  it('round-trips the drag payload and rejects foreign data', () => {
    const raw = encodeCanvasResultDrag({ sourceNodeId: 'gen', resultIdentity: 'r2', width: 1600, height: 900 })
    expect(parseCanvasResultDrag(raw)).toEqual({ sourceNodeId: 'gen', resultIdentity: 'r2', width: 1600, height: 900 })
    expect(parseCanvasResultDrag('not json')).toBeNull()
    expect(parseCanvasResultDrag(JSON.stringify({ sourceNodeId: 'gen' }))).toBeNull()
  })

  it('creates an independent asset card centred on the release point; the source stack is unchanged', () => {
    const id = createNodeFromDraggedResult({ sourceNodeId: 'gen', resultIdentity: 'r2', width: 1600, height: 900 }, { x: -520, y: 330 })
    const state = useGenerationCanvasStore.getState()
    const created = state.nodes.find((node) => node.id === id)!
    expect(created.kind).toBe('asset')
    expect(created.result?.url).toBe(v2.url)
    expect(created.meta?.imageAspectRatio).toBeCloseTo(16 / 9)
    const c = center(created)
    expect(Math.abs(c.x - -520)).toBeLessThanOrEqual(1)
    expect(Math.abs(c.y - 330)).toBeLessThanOrEqual(1)
    const source = state.nodes.find((node) => node.id === 'gen')!
    expect(source.result).toEqual(v1)
    expect(source.history).toEqual([v1, v2])
  })

  it('is one undo step (card + its result)', () => {
    createNodeFromDraggedResult({ sourceNodeId: 'gen', resultIdentity: 'r2' }, { x: 0, y: 0 })
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes.map((node) => node.id)).toEqual(['gen'])
  })
})
