import fc from 'fast-check'
import { afterEach, expect, it } from 'vitest'
import { frameContainsNodeCenter } from '../components/canvasPointerGestureModel'
import { getCanvasGroupBoxes } from '../components/generationCanvasGeometry'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { COLLAPSED_GROUP_CARD_SIZE, projectCollapsedGroups } from '../model/canvasCardStackModel'
import { frameBoundsFromMembers, frameRectsOverlap, type CanvasFrameRect } from '../model/canvasFrameBounds'
import type { GenerationCanvasEdge, GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { throughDisk } from '../events/canvasEventDiskTestUtils'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { tidyCanvasLayout } from './tidyCanvasLayout'

type Canvas = { nodes: GenerationCanvasNode[]; groups: NodeGroup[]; edges: GenerationCanvasEdge[] }
type Point = GenerationCanvasNode['position']
type Generated<A> = A extends fc.Arbitrary<infer T> ? T : never
const store = useGenerationCanvasStore.getState
afterEach(() => setCanvasEventSinkForTests(null))

function node(id: string, kind: GenerationCanvasNode['kind'], x: number, y: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return { id, title: id, kind, position: { x, y }, categoryId: 'shots', ...extra }
}

function group(id: string, members: GenerationCanvasNode[], extra: Partial<NodeGroup> = {}): NodeGroup {
  return { id, name: id, categoryId: 'shots', nodeIds: members.map(n => n.id), createdAt: 1, updatedAt: 1, ...extra }
}

const visualRect = (n: GenerationCanvasNode) => ({ ...n.position, ...resolveNodeVisualSize(n) })
const offset = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y })

function category(canvas: Canvas, id: string) {
  const nodes = canvas.nodes.filter(n => n.categoryId === id)
  const ids = new Set(nodes.map(n => n.id))
  return {
    nodes,
    groups: canvas.groups.filter(g => g.categoryId === id),
    edges: canvas.edges.filter(e => ids.has(e.source) && ids.has(e.target)),
  }
}

function membership({ groups, nodes }: Canvas) {
  return {
    members: groups.map(g => [g.id, g.nodeIds]),
    owners: nodes.map(n => [n.id, n.groupId]),
  }
}

function positions({ groups, nodes }: Canvas) {
  return {
    frames: groups.map(g => [g.id, g.frameBounds]),
    nodes: nodes.map(n => [n.id, n.position]),
  }
}

function expandedBoxes({ groups, nodes }: Canvas) {
  const expanded = groups.filter(g => !g.collapsed)
  const boxes = getCanvasGroupBoxes(expanded, nodes)
  expect(boxes.map(b => b.group.id)).toEqual(expanded.map(g => g.id))
  return boxes.map(({ group, left, top, width, height, memberCount }) => {
    const rect = { x: left, y: top, w: width, h: height }
    const inside = nodes.filter(n => frameContainsNodeCenter(rect, visualRect(n))).map(n => n.id)
    return { group, rect, memberCount, inside: new Set(inside) }
  })
}

function checkGeometry(canvas: Canvas) {
  const { nodes, edges, groups } = canvas
  const boxes = expandedBoxes(canvas)
  const rects = new Map<string, CanvasFrameRect>(boxes.map(b => [b.group.id, b.rect]))
  const { cards } = projectCollapsedGroups(nodes, edges, groups)
  expect(cards).toHaveLength(groups.filter(g => g.collapsed).length)
  for (const card of cards) {
    rects.set(card.groupId, { ...card.position, w: COLLAPSED_GROUP_CARD_SIZE, h: COLLAPSED_GROUP_CARD_SIZE })
  }
  for (const n of nodes) {
    if (n.groupId) continue
    const { x, y, width, height } = visualRect(n)
    rects.set(n.id, { x, y, w: width, h: height })
  }
  const entries = [...rects]
  entries.forEach(([id, rect], i) => {
    for (const [otherId, other] of entries.slice(i + 1)) {
      expect(frameRectsOverlap(rect, other), JSON.stringify({ [id]: rect, [otherId]: other })).toBe(false)
    }
  })
  return new Map(boxes.map(b => [b.group.id, b.inside]))
}

function checkRigidTranslation(before: Canvas, after: Canvas) {
  const from = new Map(before.nodes.map(n => [n.id, n.position]))
  const to = new Map(after.nodes.map(n => [n.id, n.position]))
  for (const g of before.groups) {
    const frame = g.frameBounds
    const next = after.groups.find(other => other.id === g.id)!.frameBounds
    const first = g.nodeIds[0]
    // 从整数成员求位移再加回原框，避免对带小数的框做浮点减法比较。
    const delta = first ? offset(from.get(first)!, to.get(first)!) : offset(frame!, next!)
    if (frame) {
      expect(next).toEqual({ ...frame, x: frame.x + delta.x, y: frame.y + delta.y })
    } else {
      expect(next).toBeUndefined()
    }
    g.nodeIds.forEach((id, i) => {
      expect(offset(from.get(id)!, to.get(id)!)).toEqual(delta)
      for (const other of g.nodeIds.slice(i + 1)) {
        expect(offset(to.get(id)!, to.get(other)!)).toEqual(offset(from.get(id)!, from.get(other)!))
      }
    })
  }
}

const nodeSpec = fc.record({
  kind: fc.constantFrom('image', 'video', 'text', 'character', 'scene'),
  size: fc.option(fc.record({
    width: fc.integer({ min: 240, max: 520 }),
    height: fc.integer({ min: 120, max: 480 }),
  }), { nil: undefined, freq: 2 }),
  aspectRatio: fc.option(fc.constantFrom('16:9', '9:16', '1:1'), { nil: undefined, freq: 2 }),
  source: fc.option(fc.nat(22), { nil: undefined, freq: 3 }),
  shotIndex: fc.option(fc.integer({ min: 1, max: 30 }), { nil: undefined, freq: 2 }),
})

const frameMembers = fc.array(nodeSpec, { minLength: 1, maxLength: 4 })
const fraction = fc.integer({ min: 1, max: 9 }).map(n => n / 10)
const groupSpec = fc.oneof(
  fc.record({ mode: fc.constantFrom('expanded', 'legacy'), members: frameMembers }),
  fc.record({ mode: fc.constant('fractional'), members: frameMembers, dx: fraction, dy: fraction }),
  fc.record({ mode: fc.constant('collapsed'), members: fc.array(nodeSpec, { minLength: 1, maxLength: 3 }) }),
  fc.record({ mode: fc.constant('empty'), members: fc.constant([]) }),
)

const randomCanvas = fc.record({
  frames: fc.array(groupSpec, { maxLength: 4 }),
  loose: fc.array(nodeSpec, { maxLength: 7 }),
  links: fc.array(fc.tuple(fc.nat(22), fc.nat(22)), { maxLength: 12 }),
  targetAspect: fc.integer({ min: 80, max: 400 }).map(n => n / 100),
})

function buildCanvas({ frames, loose, links }: Generated<typeof randomCanvas>): Canvas {
  const nodes: GenerationCanvasNode[] = []
  const groups: NodeGroup[] = []
  function place(spec: Generated<typeof nodeSpec>, x: number, y: number, groupId?: string) {
    const { kind, size, source, shotIndex, aspectRatio } = spec
    const parent = source !== undefined && nodes.length ? nodes[source % nodes.length] : undefined
    const n = node('n' + nodes.length, kind, x, y, {
      groupId, size, shotIndex,
      meta: { ...(aspectRatio && { aspectRatio }), ...(parent && { sourceNodeId: parent.id }) },
    })
    nodes.push(n)
    return n
  }

  // 每组独占一个格子，组内间距大于最大可视边长。收起时隐藏的成员也不与别组相交。
  frames.forEach((spec, i) => {
    const { mode, members } = spec
    const id = 'g' + i
    const x = 438 + (i % 2) * 1800
    const y = 225 + Math.floor(i / 2) * 1800
    const placed = members.map((spec, j) => place(spec, x + 25 + (j % 2) * 650, y + 73 + Math.floor(j / 2) * 650, id))
    const frame = frameBoundsFromMembers(placed.map(visualRect)) ?? { x, y, w: 450, h: 390 }
    const frameBounds = mode === 'fractional'
      ? { x: x + spec.dx, y: y + spec.dy, w: frame.w + 1.6, h: frame.h + 1.3 }
      : frame
    groups.push(group(id, placed, { collapsed: mode === 'collapsed', ...(mode !== 'legacy' && { frameBounds }) }))
  })
  loose.forEach((spec, i) => place(spec, 4200 + (i % 3) * 800, 300 + Math.floor(i / 3) * 800))
  const edges: GenerationCanvasEdge[] = []
  if (nodes.length > 1) {
    for (const [a, b] of links) {
      const source = nodes[a % nodes.length].id
      const target = nodes[b % nodes.length].id
      if (source === target || edges.some(e => e.source === source && e.target === target)) continue
      edges.push({ id: 'e' + edges.length, source, target, mode: 'reference' })
    }
  }
  const character = node('cast-member', 'character', 8000, 400, { categoryId: 'characters', groupId: 'cast-group' })
  nodes.push(character, node('cast-loose', 'character', 8800, 400, { categoryId: 'characters' }))
  groups.push(group('cast-group', [character], { categoryId: 'characters', frameBounds: frameBoundsFromMembers([visualRect(character)])! }))
  return { nodes, groups, edges }
}

it('random canvas x auto-arrange', () => {
  const short: Generated<typeof nodeSpec> = {
    kind: 'image', size: { width: 240, height: 120 }, aspectRatio: undefined, source: undefined, shotIndex: undefined,
  }
  const text: Generated<typeof nodeSpec> = { ...short, kind: 'text' }
  fc.assert(fc.property(randomCanvas, spec => {
    const snapshot = buildCanvas(spec)
    // 普通载入会自动回填 frameBounds 和 shotIndex，旧事件尾巴能保留这两种缺省形状。
    store().restoreSnapshot({ nodes: [], groups: [], edges: [] })
    store().applyEventTail(throughDisk([{ type: 'canvas.snapshot.restored', payload: { snapshot } }]))
    const before = store()
    const shots = category(before, 'shots')
    const inside = checkGeometry(shots)
    for (const g of shots.groups) {
      if (!g.collapsed) expect(inside.get(g.id)).toEqual(new Set(g.nodeIds))
      if (!g.frameBounds) continue
      const frame = g.frameBounds
      for (const id of g.nodeIds) {
        const r = visualRect(shots.nodes.find(n => n.id === id)!)
        expect(r.x >= frame.x && r.y >= frame.y && r.x + r.width <= frame.x + frame.w && r.y + r.height <= frame.y + frame.h).toBe(true)
      }
    }

    before.tidyCategory('shots', spec.targetAspect)
    const after = store()
    const tidied = category(after, 'shots')
    expect(membership(after)).toEqual(membership(before))
    expect(category(after, 'characters')).toEqual(category(before, 'characters'))
    checkRigidTranslation(shots, tidied)
    expect(checkGeometry(tidied)).toEqual(inside)
    if (shots.nodes.length) expect(positions(tidied)).not.toEqual(positions(shots))

    after.tidyCategory('shots', spec.targetAspect)
    expect(store().nodes).toEqual(after.nodes)
    expect(store().groups).toEqual(after.groups)
    expect(store().persistRevision).toBe(after.persistRevision)
    store().undo()
    expect(positions(store())).toEqual(positions(before))
    store().redo()
    expect(positions(store())).toEqual(positions(after))
  }), {
    numRuns: 83, seed: 18,
    examples: [
      // 窄画布强制换行，下一行要让出折叠卡或竖图的实际高度。
      [{ frames: [{ mode: 'collapsed', members: [short] }], loose: [short], links: [], targetAspect: 0.8 }],
      [{ frames: [], loose: [{ ...short, aspectRatio: '9:16' }, short], links: [], targetAspect: 0.8 }],
      // 同行两框取整平移后，左框 y 残差为正、右框为负。
      [{ frames: [
        { mode: 'fractional', members: [text], dx: 0.5, dy: 0.4 },
        { mode: 'fractional', members: [text], dx: 0.1, dy: 0.6 },
      ], loose: [], links: [], targetAspect: 4 }],
    ],
  })
})

// 反例只替换布局这一步，仍用真实的渲染矩形和拖动入组判据读取结果。
function flatTidy(canvas: Canvas, targetAspect: number): Canvas {
  const { nodes, edges } = category(canvas, 'shots')
  const placed = tidyCanvasLayout(nodes, edges, targetAspect)
  return { ...canvas, nodes: nodes.map(n => ({ ...n, position: placed.get(n.id)! })) }
}

const square = { width: 261, height: 261 }

it('removing whole-group handling deterministically fails', () => {
  const a = node('a', 'image', 1000, 400, { groupId: 'pair', size: square })
  const b = node('b', 'image', 1600, 440, { groupId: 'pair', size: square })
  const outside = node('outside', 'image', 2400, 500, { size: square })
  const frameBounds = frameBoundsFromMembers([visualRect(a), visualRect(b)])!
  const original = { nodes: [a, b, outside], groups: [group('pair', [a, b], { frameBounds })], edges: [] }
  expect(expandedBoxes(original)[0].inside).toEqual(new Set(['a', 'b']))
  const flat = flatTidy(original, 1.6)
  expect(expandedBoxes(flat)[0].inside).toEqual(new Set(['a', 'b', 'outside']))
  expect(offset(flat.nodes[0].position, flat.nodes[1].position)).not.toEqual(offset(a.position, b.position))

  store().restoreSnapshot(original)
  store().tidyCategory('shots', 1.6)
  expect(expandedBoxes(store())[0].inside).toEqual(new Set(['a', 'b']))
  checkRigidTranslation(original, store())
})

it('Round 18 Ocean screenshot preserves the one-member frame and undoes the whole move', () => {
  const left = node('left', 'image', 124, 293, { size: square })
  const center = node('center', 'image', 477, 278, { size: square, groupId: 'ocean' })
  const right = node('right', 'video', 886, 349, { size: { width: 322, height: 181 } })
  const frameBounds = { x: 438.5, y: 225.9, w: 337.6, h: 348.3 }
  const ocean = group('ocean', [center], { name: 'Ocean', colorToken: 'ocean', frameBounds })
  store().restoreSnapshot({ nodes: [left, center, right], edges: [], groups: [ocean] })
  const before = store()
  const original = expandedBoxes(before)[0]
  expect(original.inside).toEqual(new Set(['center']))
  expect(original.group).toMatchObject(ocean)

  const flat = flatTidy(before, 1.6)
  const stretched = expandedBoxes(flat)[0]
  expect(stretched.rect.w).toBeGreaterThan(original.rect.w)
  expect(stretched.inside.has('left')).toBe(true)
  expect(stretched.memberCount).toBe(1)
  expect(stretched.group.nodeIds).toEqual(['center'])
  expect(membership(flat)).toEqual(membership(before))

  const events: CanvasShadowEvent[] = []
  setCanvasEventSinkForTests(batch => events.push(...batch))
  before.tidyCategory('shots', 1.6)
  const after = store()
  const box = expandedBoxes(after)[0]
  expect(membership(after)).toEqual(membership(before))
  expect(box.memberCount).toBe(1)
  expect(box.inside).toEqual(new Set(['center']))
  expect(box.group.frameBounds).not.toEqual(frameBounds)
  checkRigidTranslation(before, after)
  const member = after.nodes.find(n => n.id === center.id)!
  expect(events).toContainEqual(expect.objectContaining({
    type: 'canvas.node.moved', payload: { nodeId: center.id, position: member.position },
  }))
  expect(events).toContainEqual(expect.objectContaining({
    type: 'canvas.group.updated', payload: { group: box.group },
  }))
  after.undo()
  expect(positions(store())).toEqual(positions(before))
})
