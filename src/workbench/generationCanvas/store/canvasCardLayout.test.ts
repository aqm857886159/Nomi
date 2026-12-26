import { describe, expect, it } from 'vitest'
import { applyCanvasToolCall } from '../agent/applyCanvasToolCall'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { NODE_RENDER_SAFETY } from '../model/generationNodeKinds'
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
})
