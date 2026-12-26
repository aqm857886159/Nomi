import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { frameBoundsFromMembers, frameRectsOverlap, type CanvasFrameRect } from '../model/canvasFrameBounds'
import { resolveGroupFrameRect } from '../model/canvasGroupFrameRect'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'

// F5（2026-12-13 用户反馈）：整理画布只挪节点、不挪分组框 → 框外的被排进框里、框里的被拆开。
// 合同：没有碰撞的框和成员保留原位；没入组的节点排在所有框外；框与框、框与散节点不重叠。

function node(id: string, kind: GenerationCanvasNode['kind'], x: number, y: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return { id, kind, title: id, position: { x, y }, prompt: '', categoryId: 'shots', ...extra }
}
const sized = (n: GenerationCanvasNode) => ({ x: n.position.x, y: n.position.y, ...resolveNodeVisualSize(n) })
const rectOf = (n: GenerationCanvasNode): CanvasFrameRect => {
  const s = sized(n)
  return { x: s.x, y: s.y, w: s.width, h: s.height }
}
const frameOf = (members: GenerationCanvasNode[]) => frameBoundsFromMembers(members.map(sized))!
const store = () => useGenerationCanvasStore.getState()
const byId = (id: string) => store().nodes.find((n) => n.id === id)!
const groupById = (id: string) => store().groups.find((g) => g.id === id)!
const drawn = (id: string) => resolveGroupFrameRect(groupById(id), new Map(store().nodes.map((n) => [n.id, n])))!.rect

function group(id: string, nodeIds: string[], frameBounds?: CanvasFrameRect): NodeGroup {
  return { id, name: id, categoryId: 'shots', nodeIds, ...(frameBounds ? { frameBounds } : {}), createdAt: 1, updatedAt: 1 }
}

/** F5 复现场景：框里图片 → 视频，框外两个文本 + 一个空图片。 */
function seedScene() {
  const members = [node('img', 'image', 300, 400, { groupId: 'g' }), node('vid', 'video', 700, 400, { groupId: 'g' })]
  const outsiders = [node('t1', 'text', 1500, 100), node('t2', 'text', 1500, 700), node('empty', 'image', 2400, 100)]
  const frame = frameOf(members)
  store().restoreSnapshot({
    nodes: [...outsiders, ...members],
    edges: [{ id: 'e1', source: 'img', target: 'vid', mode: 'reference' }],
    groups: [group('g', ['img', 'vid'], frame)], selectedNodeIds: [],
  })
  return { frame, members }
}

describe('整理画布 × 分组框', () => {
  beforeEach(() => { seedScene() })
  afterEach(() => setCanvasEventSinkForTests(null))

  it('无重叠的框和成员全部原位保留', () => {
    const { frame, members } = seedScene()
    const before = members.map((m) => ({ ...m.position }))
    store().tidyCategory('shots', 1.6)
    const g = groupById('g')
    const dx = g.frameBounds!.x - frame.x
    const dy = g.frameBounds!.y - frame.y
    expect({ dx, dy }).toEqual({ dx: 0, dy: 0 })
    expect(g.frameBounds).toMatchObject({ w: frame.w, h: frame.h })
    members.forEach((m, i) => {
      expect(byId(m.id).position).toEqual({ x: before[i].x + dx, y: before[i].y + dy })
    })
  })

  it('框外的节点一个都没被排进框里；框里的仍在框里', () => {
    seedScene()
    store().tidyCategory('shots', 1.6)
    const box = drawn('g')
    for (const id of ['t1', 't2', 'empty']) expect(frameRectsOverlap(box, rectOf(byId(id)))).toBe(false)
    for (const id of ['img', 'vid']) {
      const r = rectOf(byId(id))
      expect(r.x >= box.x && r.y >= box.y && r.x + r.w <= box.x + box.w && r.y + r.h <= box.y + box.h).toBe(true)
    }
    expect(groupById('g').nodeIds).toEqual(['img', 'vid'])
  })

  it('整理前已分离的框与散节点保持原位', () => {
    seedScene()
    store().tidyCategory('shots', 1.6)
    const rects = [drawn('g'), ...['t1', 't2', 'empty'].map((id) => rectOf(byId(id)))]
    for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) expect(frameRectsOverlap(rects[i], rects[j])).toBe(false)
    expect(byId('t1').position).toEqual({ x: 1500, y: 100 })
    expect(byId('img').position).toEqual({ x: 300, y: 400 })
  })

  it('多个框、空框、旧组（没有 frameBounds）都按整块排，互不重叠', () => {
    const a = [node('a1', 'image', 300, 300, { groupId: 'ga' }), node('a2', 'image', 700, 300, { groupId: 'ga' })]
    const b = [node('b1', 'text', 320, 900, { groupId: 'gb' })]
    store().restoreSnapshot({
      nodes: [...a, ...b, node('loose', 'image', 400, 400)], edges: [],
      groups: [group('ga', ['a1', 'a2'], frameOf(a)), group('gb', ['b1']), group('gempty', [], { x: 400, y: 400, w: 400, h: 300 })],
      selectedNodeIds: [],
    })
    store().tidyCategory('shots', 1.6)
    const rects = [drawn('ga'), drawn('gb'), drawn('gempty'), rectOf(byId('loose'))]
    for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) expect(frameRectsOverlap(rects[i], rects[j])).toBe(false)
    expect(groupById('gempty').frameBounds).toMatchObject({ w: 400, h: 300 })
  })

  it('一次撤销同时还原坐标与框；整理两遍第二遍不打撤销点；事件带上框', () => {
    const { members, frame } = seedScene()
    const overlapping = { ...members[1], position: { x: 300, y: 500 } }
    store().restoreSnapshot({
      nodes: [members[0], overlapping], edges: [],
      groups: [group('g', ['img', 'vid'], frame)],
    })
    const before = groupById('g').frameBounds
    const events: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests((batch) => events.push(...batch))
    store().tidyCategory('shots', 1.6)
    expect(events.some((e) => e.type === 'canvas.group.updated')).toBe(true)
    expect(events.filter((e) => e.type === 'canvas.node.moved').map((e) => (e.payload as { nodeId: string }).nodeId).sort())
      .toEqual(['vid'])
    expect(frameRectsOverlap(rectOf(byId('img')), rectOf(byId('vid')))).toBe(false)
    const tidied = JSON.stringify([store().nodes, store().groups])
    store().tidyCategory('shots', 1.6)
    expect(JSON.stringify([store().nodes, store().groups])).toBe(tidied)
    store().undo()
    expect(groupById('g').frameBounds).toEqual(before)
    expect(byId('img').position).toEqual({ x: 300, y: 400 })
    expect(byId('vid').position).toEqual(overlapping.position)
  })

  it('没有分组时仍是原来的整理结果（不误伤）', () => {
    store().restoreSnapshot({ nodes: [node('a', 'image', 900, 900), node('b', 'image', 100, 100)], edges: [], groups: [], selectedNodeIds: [] })
    store().tidyCategory('shots', 1.6)
    expect(byId('a').position).toEqual({ x: 900, y: 900 })
    expect(frameRectsOverlap(rectOf(byId('a')), rectOf(byId('b')))).toBe(false)
  })
})
