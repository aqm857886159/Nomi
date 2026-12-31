import { describe, expect, it } from 'vitest'
import { storyboardPlanToCreateNodesArgs } from '../agent/storyboardPlan'
import { applyCanvasToolCall } from '../agent/applyCanvasToolCall'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { NODE_RENDER_SAFETY } from '../../../../electron/shared/canvas/canvasNodeLayout'
import { resolveGroupFrameRect } from '../model/canvasGroupFrameRect'
import { buildAspectRatioNodePatch, resolveNodeVisualSize } from '../nodes/nodeSizing'
import { resolveAspectUpdates, type NodeBox } from './resolveInsertionPosition'

function checkSpacing(cards: NodeBox[]) {
  for (const [index, a] of cards.entries()) {
    const first = resolveNodeVisualSize(a)
    for (const b of cards.slice(index + 1)) {
      const second = resolveNodeVisualSize(b)
      const dx = Math.max(a.position.x - b.position.x - second.width, b.position.x - a.position.x - first.width)
      const dy = Math.max(a.position.y - b.position.y - second.height, b.position.y - a.position.y - first.height)
      expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(NODE_RENDER_SAFETY)
    }
  }
}

describe('portrait card placement', () => {
  it.each(['meta', 'control'])('keeps three 9:16 edits clear of a stationary card via %s', (source) => {
    const nodes = Array.from({ length: 4 }, (_, index) => ({
      id: String(index),
      title: 'image',
      kind: 'image' as const,
      size: { width: 381, height: 381 },
      meta: { aspect_ratio: '1:1' },
      position: { x: 100, y: index * 472 },
    }))
    const meta = { aspect_ratio: '9:16' }
    const updates = nodes.slice(1).map(node => ({
      nodeId: node.id,
      patch: source === 'meta' ? { meta } : buildAspectRatioNodePatch(node, meta, 9 / 16),
    }))
    const patches = resolveAspectUpdates(nodes, updates)
    expect(patches).toHaveLength(3)
    const cards = nodes.map(node => ({ ...node, ...patches.find(update => update.nodeId === node.id)?.patch }))
    expect(cards[0].position).toEqual({ x: 100, y: 0 })
    for (const card of cards.slice(1)) {
      const size = resolveNodeVisualSize(card)
      expect(size.width / size.height).toBeCloseTo(9 / 16, 2)
    }
    checkSpacing(cards)
  })

  it('reserves an empty hand-placed card even when it blocks the first free row', () => {
    const store = useGenerationCanvasStore.getState()
    const previous = store.readSnapshot()
    const first = { id: 'one', kind: 'image' as const, title: '', size: { width: 320, height: 360 }, position: { x: 0, y: 0 } }
    const height = resolveNodeVisualSize(first).height
    const second = { ...first, id: 'two', position: { x: 0, y: 1 } }
    const empty = { ...first, id: 'empty', position: { x: 0, y: height + 2 } }
    try {
      store.restoreSnapshot({ nodes: [first, second, empty], edges: [], groups: [] })
      store.tidyCategory('shots', 1.6)
      const nodes = useGenerationCanvasStore.getState().nodes
      expect(nodes.find(n => n.id === 'empty')?.position).toEqual(empty.position)
      expect(nodes.find(n => n.id === 'two')!.position.y).toBeGreaterThanOrEqual(empty.position.y + height)
    } finally {
      store.restoreSnapshot(previous)
    }
  })

  it.each([false, true])('repairs compressed storyboard rows with fixed references and manual cards (grouped=%s)', grouped => {
    const store = useGenerationCanvasStore.getState()
    const previous = store.readSnapshot()
    const cards = Array.from({ length: 15 }, (_, i) => ({
      id: String(i), title: String(i), categoryId: 'shots',
      kind: i < 3 ? 'image' as const : 'video' as const,
      groupId: grouped && i >= 3 ? 'shots-group' : undefined,
      meta: { aspect_ratio: i < 3 ? '16:9' : '9:16' },
      size: { width: i < 3 ? 720 : 380, height: 214 },
      position: i < 3 ? { x: i * 800, y: 0 } : { x: ((i - 3) % 4) * 600, y: 150 + Math.floor((i - 3) / 4) * 220 },
    }))
    const manual = { ...cards[0], id: 'empty', position: { x: 3400, y: 133 } }
    const member = { ...cards[3], id: 'manual', position: { x: 2500, y: 620 } }
    const nodes = [...cards, member, manual]
    const groups = grouped ? [{
      id: 'shots-group', name: 'shots', categoryId: 'shots', createdAt: 1, updatedAt: 1,
      nodeIds: [...cards.slice(3), member].map(n => n.id), frameBounds: { x: -24, y: 65, w: 3000, h: 700 },
    }] : []
    try {
      store.restoreSnapshot({ nodes, groups, edges: [] })
      const read = useGenerationCanvasStore.getState
      const before = read()
      const first = before.nodes[3]
      expect(first.position.y + resolveNodeVisualSize(first).height).toBeGreaterThan(before.nodes[7].position.y)
      before.tidyCategory('shots', 1.6)
      const after = read()
      checkSpacing(after.nodes)
      for (const fixed of [...cards.slice(0, 3), manual, member]) {
        expect(after.nodes.find(n => n.id === fixed.id)?.position).toEqual(fixed.position)
      }
      if (grouped) {
        const frame = after.groups[0].frameBounds!
        for (const ref of cards.slice(0, 3)) {
          expect(frame.y).toBeGreaterThanOrEqual(ref.position.y + resolveNodeVisualSize(ref).height)
        }
        for (const n of after.nodes.filter(n => n.groupId)) {
          expect(frame.y + frame.h).toBeGreaterThanOrEqual(n.position.y + resolveNodeVisualSize(n).height)
        }
      }
      after.tidyCategory('shots', 1.6)
      expect(read().persistRevision).toBe(after.persistRevision)
      read().undo()
      expect(read().nodes.map(n => n.position)).toEqual(before.nodes.map(n => n.position))
      expect(read().groups[0]?.frameBounds).toEqual(before.groups[0]?.frameBounds)
    } finally {
      store.restoreSnapshot(previous)
    }
  })

  it('preserves the script storyboard ratio before a model has been chosen', async () => {
    const store = useGenerationCanvasStore.getState()
    const previous = store.readSnapshot()
    try {
      store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
      const args = storyboardPlanToCreateNodesArgs({
        title: 'Rain', aspectRatio: '9:16', sourceScriptArtifactId: 'script',
        anchors: Array.from({ length: 3 }, (_, i) => ({
          id: 'ref-' + i, name: 'Scene ' + i, kind: 'scene' as const, carrier: 'visual' as const, description: 'street',
        })),
        shots: Array.from({ length: 12 }, (_, i) => ({
          index: i + 1, shotKind: 'video' as const, durationSec: 5, prompt: 'Rain', anchorIds: ['ref-' + (i % 3)],
        })),
      })
      await applyCanvasToolCall('create_canvas_nodes', args, { source: 'agent', txnId: 'script-plan' })
      const cards = useGenerationCanvasStore.getState().nodes
      expect(cards).toHaveLength(15)
      const shots = cards.filter(card => card.kind === 'video')
      expect(shots).toHaveLength(12)
      for (const shot of shots) {
        expect(shot.meta?.sourceScriptArtifactId).toBe('script')
        expect(shot.meta?.aspect_ratio).toBe('9:16')
      }
      checkSpacing(cards)
    } finally {
      store.restoreSnapshot(previous)
    }
  })

  it('lays twelve vertical shots below three scene anchors in four columns', async () => {
    const store = useGenerationCanvasStore.getState()
    const previous = store.readSnapshot()
    try {
      store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
      const nodes = Array.from({ length: 15 }, (_, index) => ({
        kind: index < 3 ? 'scene' : 'video',
        metadata: { aspect_ratio: '9:16' },
      }))
      await applyCanvasToolCall('create_canvas_nodes', {
        nodes,
        anchorCount: 3,
        groupCategoryId: 'shots',
      }, { source: 'agent', txnId: 'portrait-plan' })
      const cards = useGenerationCanvasStore.getState().nodes
      expect(cards).toHaveLength(15)
      expect(cards.filter(card => card.kind === 'scene')).toHaveLength(3)
      const shots = cards.filter(card => card.kind === 'video')
      expect(shots).toHaveLength(12)
      expect(new Set(shots.map(card => card.position.y)).size).toBe(3)
      for (const shot of shots) {
        const { height, width } = resolveNodeVisualSize(shot)
        expect(height).toBeGreaterThan(width)
      }
      checkSpacing(cards)
    } finally {
      store.restoreSnapshot(previous)
    }
  })

  it('frames a vertical plan as tightly before the films come back as after', async () => {
    const store = useGenerationCanvasStore.getState()
    const previous = store.readSnapshot()
    const read = () => useGenerationCanvasStore.getState()
    try {
      store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
      await applyCanvasToolCall('create_canvas_nodes', {
        nodes: Array.from({ length: 4 }, () => ({ kind: 'video', metadata: { size: '9:16' } })), groupCategoryId: 'shots',
      }, { source: 'agent', txnId: 'vertical-film' })
      read().createGroup('shots', 'Film', { nodeIds: read().nodes.map((node) => node.id) })
      const filmed = read().nodes.map((node) => ({
        ...node, meta: { ...node.meta, videoAspectRatio: 9 / 16 }, result: { id: node.id, type: 'video' as const, url: 'nomi-local://' + node.id, createdAt: 1 },
      }))
      const group = read().groups[0]!
      const byId = new Map(filmed.map((node) => [node.id, node]))
      const drawn = resolveGroupFrameRect(group, byId)!.rect
      const shrinkWrapped = resolveGroupFrameRect({ ...group, frameBounds: undefined }, byId)!.rect
      expect(drawn.w - shrinkWrapped.w).toBeLessThan(2)
      expect(drawn.h - shrinkWrapped.h).toBeLessThan(2)
    } finally {
      store.restoreSnapshot(previous)
    }
  })
})
