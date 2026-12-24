import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CanvasGroupBox } from '../components/GroupFrame'
import { planCanvasFrameMembership } from '../components/useCanvasFrameMembership'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { replayCanvasEvents, type CanvasProjection } from '../events/canvasEventReducer'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { commitCanvasKeyboardPositions, commitCanvasNodeDragStop } from '../reactFlow/canvasDragWriteback'
import { toGenerationFlowNode } from '../reactFlow/generationCanvasReactFlowAdapter'
import { applyBatchNodeMovesWithWholeGroups } from './canvasGroupMoveActions'
import { throughDisk } from '../events/canvasEventDiskTestUtils'
import { useGenerationCanvasStore } from './generationCanvasStore'

const canvas = useGenerationCanvasStore.getState
const frame = { x: 10.25, y: -20.75, w: 1000.5, h: 600.25 }
const delta = { x: 1200, y: -53 }
const events: CanvasShadowEvent[] = []

function group(id: string, nodeIds: string[], extra: Partial<NodeGroup> = {}): NodeGroup {
  return { id, name: id, categoryId: 'shots', nodeIds, createdAt: 1, updatedAt: 1, frameBounds: frame, ...extra }
}

function node(id: string, x: number, y: number, groupId?: string): GenerationCanvasNode {
  return { id, title: id, kind: 'image', categoryId: 'shots', groupId, position: { x, y }, prompt: '' }
}

function projection(): CanvasProjection {
  const { nodes, groups, edges } = canvas()
  return { nodes, groups, edges }
}

function open(groups: NodeGroup[], selected: string[], nodes = [
  node('a', 100, 80, 'g'), node('b', 510, 150, 'g'), node('outside', 3000, 90),
]) {
  // Old event tails can contain groups without frameBounds even though loading a snapshot backfills them.
  canvas().restoreSnapshot({ nodes, groups: [], edges: [] })
  canvas().applyEventTail(throughDisk(groups.map(g => ({ type: 'canvas.group.created', payload: { group: g } }))))
  canvas().selectNodes(selected)
  events.length = 0
  setCanvasEventSinkForTests(batch => events.push(...batch))
  return projection()
}

afterEach(() => {
  setCanvasEventSinkForTests(null)
  vi.unstubAllGlobals()
})

function targets(ids: string[], offset = delta) {
  return canvas().nodes.filter(n => ids.includes(n.id)).map(({ id, position }) => ({
    nodeId: id, position: { x: position.x + offset.x, y: position.y + offset.y },
  }))
}

function expectGesture(before: CanvasProjection, movedIds: string[], groupIds: string[]) {
  const after = projection()
  expect(events.map(({ type, payload }) => ({ type, payload }))).toEqual([
    ...after.nodes.filter(n => movedIds.includes(n.id)).map(n => ({
      type: 'canvas.node.moved', payload: { nodeId: n.id, position: n.position },
    })),
    ...after.groups.filter(g => groupIds.includes(g.id)).map(g => ({ type: 'canvas.group.updated', payload: { group: g } })),
  ])
  expect(new Set(events.map(event => event.txnId)).size).toBe(1)
  expect(replayCanvasEvents(events, before)).toEqual(after)
  canvas().undo()
  expect(projection()).toEqual(before)
  expect(canvas().canUndo).toBe(false)
  canvas().redo()
  expect(projection()).toEqual(after)
}

describe.each(['moveSelectedNodes', 'moveNodes'] as const)('%s moves whole groups', action => {
  it.each([
    { name: 'expanded', groups: [group('g', ['a', 'b'], { frameBounds: { x: 0, y: 0, w: 900, h: 500 } })] },
    { name: 'fractional', groups: [group('g', ['a', 'b'])] },
    { name: 'collapsed', groups: [group('g', ['a', 'b'], { collapsed: true })] },
    { name: 'legacy', groups: [group('g', ['a', 'b'], { frameBounds: undefined })] },
    { name: 'with outside node', groups: [group('g', ['a', 'b'])], outside: true },
    { name: 'multiple groups', groups: [group('g', ['a', 'b']), group('h', ['c', 'd'], { frameBounds: { ...frame, x: 1400 } })] },
  ])('$name translates once, replays and undoes in one step', ({ groups, outside }) => {
    const ids = groups.flatMap(g => g.nodeIds)
    if (outside) ids.push('outside')
    const before = open(groups, ids, [
      node('a', 100, 80, 'g'), node('b', 510, 150, 'g'), node('outside', 3000, 90),
      ...(groups.length > 1 ? [node('c', 1500, 100, 'h'), node('d', 1900, 130, 'h')] : []),
    ])
    const expected = targets(ids)
    const revision = canvas().persistRevision
    canvas().captureHistory()
    if (action === 'moveSelectedNodes') canvas().moveSelectedNodes(delta)
    else canvas().moveNodes(expected.slice().reverse())
    expect(canvas().persistRevision).toBe(revision + 1)
    expect(targets(ids, { x: 0, y: 0 })).toEqual(expected)
    expect(canvas().nodes.find(n => n.id === 'outside')?.position.x).toBe(outside ? 4200 : 3000)
    for (const g of before.groups) {
      const moved = canvas().groups.find(candidate => candidate.id === g.id)!
      expect(moved.frameBounds).toEqual(g.frameBounds && {
        ...g.frameBounds, x: g.frameBounds.x + delta.x, y: g.frameBounds.y + delta.y,
      })
      expect(moved.updatedAt).toBeGreaterThan(g.updatedAt)
      expect(moved.collapsed).toBe(g.collapsed)
    }
    expectGesture(before, ids, groups.map(g => g.id))
  })
})

it('moves complete groups and leaves partial frames untouched across random canvases and selections', () => {
  const coord = fc.integer({ min: -3000, max: 3000 })
  const point = fc.record({ x: coord, y: coord })
  const members = fc.array(fc.record({ position: point, selected: fc.boolean() }), { minLength: 2, maxLength: 7 })
  fc.assert(fc.property(members, point, point.filter(p => !!(p.x || p.y)), fc.boolean(), (items, origin, offset, useSelection) => {
    const nodes = items.map(({ position }, i) => node(String(i), position.x, position.y, 'g'))
    const bounds = { ...frame, x: origin.x + 0.25, y: origin.y + 0.75 }
    const g = group('g', nodes.map(n => n.id), { frameBounds: bounds })
    for (const all of [true, false]) {
      const ids = all ? g.nodeIds : g.nodeIds.filter((_, i) => i === 0 || (i < items.length - 1 && items[i].selected))
      const before = open([g], ids, nodes)
      canvas().captureHistory()
      if (useSelection) canvas().moveSelectedNodes(offset)
      else canvas().moveNodes(targets(ids, offset))
      expect(canvas().nodes.map(n => n.position)).toEqual(nodes.map(({ id, position: p }) =>
        ids.includes(id) ? { x: p.x + offset.x, y: p.y + offset.y } : p))
      expect(canvas().groups[0].frameBounds).toEqual(all
        ? { ...bounds, x: bounds.x + offset.x, y: bounds.y + offset.y } : bounds)
      if (!all) expect(canvas().groups[0]).toEqual(g)
      expectGesture(before, ids, all ? ['g'] : [])
    }
  }), { numRuns: 60 })
})

it('classifies each group independently, including a singleton and a partial group in the same batch', () => {
  const groups = [group('pair', ['a', 'b']), group('single', ['c']), group('partial', ['d', 'e'])]
  const nodes = [node('a', 0, 0), node('b', 50, 80), node('c', 25, 30), node('d', 0, 40), node('e', 10, 20)]
  const result = applyBatchNodeMovesWithWholeGroups({ nodes, groups }, [
    { nodeId: 'a', position: { x: 5, y: 0 } },
    { nodeId: 'b', position: { x: 55, y: 80 } },
    { nodeId: 'c', position: { x: 25, y: 20 } },
    { nodeId: 'd', position: { x: 8.5, y: 40 } },
  ], 123)
  expect(result.movedNodeIds).toEqual(new Set(['a', 'b', 'c', 'd']))
  expect(result.updatedGroups).toEqual(groups.slice(0, 2))
  expect(groups.map(g => g.updatedAt)).toEqual([123, 123, 1])
  expect(groups.map(g => g.frameBounds)).toEqual([{ ...frame, x: 15.25 }, { ...frame, y: -30.75 }, frame])
  expect(nodes[3].position).toEqual({ x: 8.5, y: 40 })
  expect(nodes[4].position).toEqual({ x: 10, y: 20 })
})

it('tolerates floating point noise, emitting only stored rounded positions for a rigid group', () => {
  const ids = ['a', 'b']
  const before = open([group('g', ids)], ids)
  const updates = targets(ids, { x: -12.6, y: 4.4 })
  updates[1].position.x += 0.0000005
  canvas().captureHistory()
  canvas().moveNodes(updates)
  expect(canvas().nodes.slice(0, 2).map(n => n.position)).toEqual([{ x: 87, y: 84 }, { x: 497, y: 154 }])
  expect(canvas().groups[0].frameBounds).toEqual({ ...frame, x: -2.75, y: -16.75 })
  expectGesture(before, ids, ['g'])
})

it('keeps non-uniform targets exact, even if both deltas would round to the same integer', () => {
  const ids = ['a', 'b']
  const before = open([group('g', ids)], ids)
  const updates = targets(ids)
  updates[1].position.y += 0.00001
  canvas().captureHistory()
  canvas().moveNodes(updates)
  expect(targets(ids, { x: 0, y: 0 })).toEqual(updates)
  expect(canvas().groups).toEqual(before.groups)
  expectGesture(before, ids, [])
})

it('ignores stale and foreign members, empty frames and unknown targets, with the last update winning', () => {
  const ids = ['a', 'b']
  const before = open([group('g', [...ids, 'missing', 'foreign']), group('empty', [])], ids, [
    node('a', 100, 80, 'g'), node('b', 510, 150, 'g'), { ...node('foreign', 1, 2), categoryId: 'cast' },
  ])
  canvas().captureHistory()
  canvas().moveNodes([{ nodeId: 'missing', position: delta }, { nodeId: 'a', position: delta }, ...targets(ids)])
  expect(canvas().groups[0].frameBounds).toEqual({ ...frame, x: 1210.25, y: -73.75 })
  expect(canvas().groups[1]).toEqual(before.groups[1])
  expect(canvas().nodes[2]).toEqual(before.nodes[2])
  expectGesture(before, ids, ['g'])
})

it('keeps zero movement and empty selections silent and respects preview options', () => {
  open([group('g', ['a', 'b'])], [])
  const initial = canvas()
  canvas().moveSelectedNodes(delta)
  expect(canvas()).toBe(initial)
  canvas().selectNodes(['a', 'b'])
  const selected = canvas()
  canvas().moveSelectedNodes({ x: 0, y: 0 })
  canvas().moveNodes(targets(['a', 'b'], { x: 0, y: 0 }))
  expect(canvas()).toBe(selected)
  canvas().moveSelectedNodes({ x: 1.8, y: -2.4 }, { persist: false, emit: false })
  expect(canvas().groups[0].frameBounds).toEqual({ ...frame, x: 12.25, y: -22.75 })
  expect(canvas().persistRevision).toBe(initial.persistRevision)
  expect(events).toEqual([])
})

describe('React Flow writeback', () => {
  it.each(['drag', 'keyboard', 'single card'])('%s commits one gesture and one revision', mode => {
    const ids = mode === 'single card' ? ['a'] : ['a', 'b']
    const before = open([group('g', ids)], ids)
    const revision = canvas().persistRevision
    const updates = targets(ids)
    if (mode === 'keyboard') {
      expect(commitCanvasKeyboardPositions(updates, true)).toBe(true)
    } else {
      vi.stubGlobal('document', { elementsFromPoint: () => [] })
      const draggedNodes = updates.map(({ nodeId, position }) =>
        toGenerationFlowNode({ ...before.nodes.find(n => n.id === nodeId)!, position }, true, false))
      commitCanvasNodeDragStop({
        event: { clientX: 20, clientY: 30 } as MouseEvent, draggedNode: draggedNodes[0], draggedNodes,
        readOnly: false, t: vi.fn() as never, draggingRef: { current: true },
        dragStartPositionsRef: { current: new Map(before.nodes.map(n => [n.id, n.position])) },
        moveNode: canvas().moveNode, commitPersistedChange: canvas().commitPersistedChange,
      })
    }
    expect(canvas().persistRevision).toBe(revision + 1)
    expect(targets(ids, { x: 0, y: 0 })).toEqual(updates)
    expect(canvas().groups[0].frameBounds).toEqual(mode === 'single card' ? frame : { ...frame, x: 1210.25, y: -73.75 })
    expectGesture(before, ids, mode === 'single card' ? [] : ['g'])
  })
})

describe('frame membership while dragging', () => {
  function box(ids: string[], id = 'g', left = 0): CanvasGroupBox {
    return { group: group(id, ids), left, top: 0, width: 400, height: 400, memberCount: ids.length, empty: !ids.length }
  }
  const outside = () => ({ x: 900, y: 100, width: 100, height: 100 })
  it('suppresses leave only for fully covered groups, preserving joins into a different frame', () => {
    const source = box(['a', 'b'])
    expect(planCanvasFrameMembership(['b', 'a'], [source], outside)).toBeNull()
    expect(planCanvasFrameMembership(['a', 'b', 'c'], [source, box(['c', 'd'], 'h')], outside))
      .toEqual({ change: 'leave', groupId: 'h', nodeIds: ['c'], nextCount: 1 })
    expect(planCanvasFrameMembership(['a', 'b'], [source, box([], 'target', 800)], outside))
      .toEqual({ change: 'join', groupId: 'target', nodeIds: ['a', 'b'], nextCount: 2 })
  })
  it.each([
    { members: ['a'], dragged: ['a'] },
    { members: ['a'], dragged: ['a', 'a'] },
    { members: ['a', 'b'], dragged: ['a'] },
    { members: ['a', 'b', 'c'], dragged: ['a', 'b'] },
  ])('allows single-card and partial exits for $dragged from $members', ({ members, dragged }) => {
    const ids = [...new Set(dragged)]
    expect(planCanvasFrameMembership(dragged, [box(members)], outside))
      .toEqual({ change: 'leave', groupId: 'g', nodeIds: ids, nextCount: members.length - ids.length })
  })
})
