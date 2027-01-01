import { describe, expect, it } from 'vitest'
import { loadCanvas, saveCanvas } from './canvasSavedForm'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const knownImage = (id = 'n1', over: Record<string, unknown> = {}) => ({
  id,
  kind: 'image',
  title: 'Card 1',
  position: { x: 10, y: 20 },
  categoryId: 'shots',
  ...over,
})

const unknownNode = (id = 'u1', over: Record<string, unknown> = {}) => ({
  id,
  kind: 'future-custom-kind',
  title: 'Future Card',
  position: { x: 320, y: 20 },
  meta: { customFlag: true, nested: { a: 1 } },
  futureTopField: { tag: 'v9' },
  ...over,
})

describe('canvasSavedForm — 保留新版画布未知内容', () => {
  it('round-trips a plain reference upload count with old edges and unknown edge fields', () => {
    const file = {
      nodes: [knownImage('n1'), knownImage('n2')],
      groups: [],
      edges: [
        { id: 'legacy', source: 'n1', target: 'n2', mode: 'reference' },
        { id: 'interleaved', source: 'n2', target: 'n1', mode: 'reference', order: 1, uploadsBefore: 2, futureEdge: true },
        { id: 'invalid', source: 'n2', target: 'n1', mode: 'style_ref', uploadsBefore: -1 },
      ],
    }
    const loaded = loadCanvas(file)
    expect(loaded.snapshot.edges.map(({ id, uploadsBefore }) => [id, uploadsBefore])).toEqual([
      ['legacy', undefined], ['interleaved', 2], ['invalid', undefined],
    ])
    const saved = saveCanvas(loaded.snapshot, loaded.unread)
    expect(saved.edges).toEqual([file.edges[0], file.edges[1], { id: 'invalid', source: 'n2', target: 'n1', mode: 'style_ref' }])
    expect(loadCanvas(saved).snapshot.edges).toEqual(loaded.snapshot.edges)
  })

  it('未知节点类型、元数据、连线、分组引用与顶层新字段：改认识的节点并连存两次后全部完整', () => {
    const file = {
      version: 2,
      canvasSettings: { grid: 'hex' },
      nodes: [knownImage('n1'), unknownNode('u1')],
      edges: [
        { id: 'e-known-to-unknown', source: 'n1', target: 'u1', mode: 'reference', extraEdge: 42 },
        { id: 'e-unknown-to-known', source: 'u1', target: 'n1', mode: 'motion_guide' },
      ],
      groups: [
        {
          id: 'g-mixed',
          name: 'Mixed',
          categoryId: 'shots',
          nodeIds: ['n1', 'u1'],
          frameBounds: { x: 0, y: 0, w: 600, h: 300 },
          inputLinks: [{ sourceNodeId: 'u1', mode: 'motion_guide' }],
          outputLinks: [{ targetNodeId: 'u1' }],
          futureGroupProp: 'keep-group-prop',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'g-unknown-only',
          name: 'UnknownOnly',
          categoryId: 'shots',
          nodeIds: ['u1'],
          createdAt: 2,
          updatedAt: 2,
        },
      ],
    }

    const first = loadCanvas(file)
    expect(first.unread).not.toBeNull()
    expect(first.unread?.malformed).toEqual([])
    expect(first.unread?.unrecognized).toBeTruthy()
    expect(first.snapshot.nodes.map((n) => n.id)).toEqual(['n1'])
    expect(first.snapshot.edges).toEqual([])
    // 纯未知节点组不画成空框；混合组只含认识的成员。
    expect(first.snapshot.groups.map((g) => [g.id, g.nodeIds])).toEqual([['g-mixed', ['n1']]])

    // 改认识的节点标题，模拟第一次保存 → 重新打开 → 第二次保存
    const editedNodes: GenerationCanvasNode[] = first.snapshot.nodes.map((n) =>
      n.id === 'n1' ? { ...n, title: 'Renamed 1' } : n,
    )
    const saved1 = saveCanvas({ ...first.snapshot, nodes: editedNodes }, first.unread) as Record<string, unknown>
    const second = loadCanvas(saved1)
    expect(second.unread?.unrecognized).toBe(first.unread?.unrecognized)
    const editedNodes2: GenerationCanvasNode[] = second.snapshot.nodes.map((n) =>
      n.id === 'n1' ? { ...n, title: 'Renamed 2' } : n,
    )
    const saved2 = saveCanvas({ ...second.snapshot, nodes: editedNodes2 }, second.unread) as Record<string, unknown>

    expect(saved2.version).toBe(2)
    expect(saved2.canvasSettings).toEqual({ grid: 'hex' })
    expect(saved2.nodes).toEqual([knownImage('n1', { title: 'Renamed 2', shotIndex: 1 }), unknownNode('u1')])
    expect(saved2.edges).toEqual(file.edges)
    expect(saved2.groups).toEqual(file.groups)
  })

  it('认识的节点 / 边 / 组上的新字段和未知枚举值也原样保留；改已知字段不丢未知字段', () => {
    const file = {
      nodes: [
        knownImage('n1', { futureFlag: true, renderKind: 'future-card', status: 'future-status' }),
        knownImage('n2', { position: { x: 200, y: 20 } }),
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', mode: 'motion_guide', curveType: 'bezier' },
      ],
      groups: [
        {
          id: 'g1',
          name: 'Old',
          categoryId: 'shots',
          nodeIds: ['n1'],
          frameBounds: { x: 0, y: 0, w: 400, h: 300 },
          layoutMode: 'masonry',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    }

    const { snapshot, unread } = loadCanvas(file)
    expect(unread?.unrecognized).toBeTruthy()
    const saved = saveCanvas({
      ...snapshot,
      nodes: snapshot.nodes.map((n) => n.id === 'n1' ? { ...n, title: 'Edited' } : n),
      groups: snapshot.groups.map((g) => ({ ...g, name: 'New', nodeIds: ['n1', 'n2'] })),
    }, unread) as Record<string, unknown>

    expect((saved.nodes as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: 'n1',
      title: 'Edited',
      futureFlag: true,
      renderKind: 'future-card',
      status: 'future-status',
    })
    expect(saved.edges).toEqual(file.edges)
    expect((saved.groups as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: 'g1',
      name: 'New',
      nodeIds: ['n1', 'n2'],
      layoutMode: 'masonry',
    })
  })

  it('混合组新增已知成员或删掉唯一已知成员，都不会丢掉未知节点引用', () => {
    const file = {
      nodes: [knownImage('n1'), knownImage('n2'), unknownNode('u1')],
      edges: [],
      groups: [
        {
          id: 'g-mixed',
          name: 'Mixed',
          categoryId: 'shots',
          nodeIds: ['n1', 'u1'],
          frameBounds: { x: 0, y: 0, w: 500, h: 300 },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    }

    const { snapshot, unread } = loadCanvas(file)
    const added = saveCanvas({
      ...snapshot,
      groups: snapshot.groups.map((g) => ({ ...g, nodeIds: ['n1', 'n2'] })),
    }, unread) as { groups: Array<{ nodeIds: string[] }> }
    expect(added.groups[0].nodeIds).toEqual(['n1', 'u1', 'n2'])

    const emptied = saveCanvas({
      ...snapshot,
      nodes: snapshot.nodes.filter((n) => n.id !== 'n1'),
      groups: [],
    }, unread) as { groups: Array<{ id: string; nodeIds: string[] }> }
    expect(emptied.groups).toEqual([expect.objectContaining({ id: 'g-mixed', nodeIds: ['u1'] })])
  })

  it('混合组改名、改框大小不改变 unrecognized 哈希；未知 mode 入参和整组不可解析的组都能原样留着', () => {
    const unknownOnlyBad = { id: 'g-unparseable', name: 'Bad', categoryId: 'shots', nodeIds: ['n1'], createdAt: 'not-a-number', updatedAt: 1 }
    const file = {
      nodes: [knownImage('n1'), unknownNode('u1')],
      edges: [],
      groups: [
        {
          id: 'g-mixed',
          name: 'Mixed',
          categoryId: 'shots',
          nodeIds: ['n1', 'u1'],
          frameBounds: { x: 0, y: 0, w: 600, h: 300 },
          inputLinks: [{ sourceNodeId: 'n1', mode: 'reference' }, { sourceNodeId: 'u1', mode: 'motion_guide' }],
          outputLinks: [{ targetNodeId: 'u1' }],
          createdAt: 1,
          updatedAt: 1,
        },
        unknownOnlyBad,
      ],
    }

    const first = loadCanvas(file)
    expect(first.snapshot.groups.map((g) => g.id)).toEqual(['g-mixed'])
    expect(first.snapshot.groups[0].inputLinks).toEqual([{ sourceNodeId: 'n1', mode: 'reference' }])

    const saved = saveCanvas({
      ...first.snapshot,
      groups: first.snapshot.groups.map((g) => ({
        ...g,
        name: 'Renamed Mixed',
        frameBounds: { x: 20, y: 30, w: 700, h: 350 },
        updatedAt: 999,
      })),
    }, first.unread) as { groups: Array<Record<string, unknown>> }

    const reopened = loadCanvas(saved)
    expect(reopened.unread?.unrecognized).toBe(first.unread?.unrecognized)
    expect(saved.groups[0]).toMatchObject({
      id: 'g-mixed',
      name: 'Renamed Mixed',
      frameBounds: { x: 20, y: 30, w: 700, h: 350 },
      updatedAt: 999,
      nodeIds: ['n1', 'u1'],
      inputLinks: [{ sourceNodeId: 'n1', mode: 'reference' }, { sourceNodeId: 'u1', mode: 'motion_guide' }],
      outputLinks: [{ targetNodeId: 'u1' }],
    })
    expect(saved.groups[1]).toEqual(unknownOnlyBad)
  })

  it('认不出的内容字符串与顺序无关、改已知节点不变，改未知内容才变', () => {
    const a = {
      nodes: [knownImage('n1'), unknownNode('u1'), unknownNode('u2')],
      edges: [{ id: 'e1', source: 'n1', target: 'u1' }, { id: 'e2', source: 'n1', target: 'u2' }],
      groups: [],
    }
    const b = {
      nodes: [unknownNode('u2'), knownImage('n1'), unknownNode('u1')],
      edges: [{ id: 'e2', source: 'n1', target: 'u2' }, { id: 'e1', source: 'n1', target: 'u1' }],
      groups: [],
    }
    const base = loadCanvas(a).unread?.unrecognized
    expect(base).toBeTruthy()
    expect(loadCanvas(b).unread?.unrecognized).toBe(base)
    const changed = loadCanvas({ ...a, nodes: [knownImage('n1'), unknownNode('u1', { meta: { customFlag: false } }), unknownNode('u2')] }).unread?.unrecognized
    expect(changed).not.toBe(base)
  })

  it('老 scene3d、已退役 locked、普通旧画布都不算新版内容（unread 为 null）', () => {
    const legacy = {
      nodes: [
        knownImage('n1', { locked: true }),
        { id: 'legacy-3d', kind: 'scene3d', title: '3D', position: { x: 10, y: 20 } },
        knownImage('n2', { status: 'running', progress: { phase: 'waiting', taskId: 't-1', updatedAt: 1 } }),
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', mode: 'reference' }],
      groups: [{ id: 'g1', name: 'G', categoryId: 'shots', nodeIds: ['n1'], color: '#3b82f6', createdAt: 1, updatedAt: 1 }],
    }
    const { snapshot, unread } = loadCanvas(legacy)
    expect(unread).toBeNull()
    expect(snapshot.nodes.find((n) => n.id === 'legacy-3d')?.kind).toBe('director')
    expect(snapshot.nodes.find((n) => n.id === 'n1')).not.toHaveProperty('locked')
  })

  it('坏形状（非列表 / 非对象 / 缺 id）记入 malformed，未动时原样写回', () => {
    const file = { nodes: [knownImage('n1')], edges: 'broken', groups: { bad: 1 } }
    const { snapshot, unread } = loadCanvas(file)
    expect(unread?.unrecognized).toBe('')
    expect(unread?.malformed).toEqual([
      { field: 'groups', raw: { bad: 1 } },
      { field: 'edges', raw: 'broken' },
    ])
    expect(saveCanvas(snapshot, unread)).toEqual({ ...file, nodes: [knownImage('n1', { shotIndex: 1 })] })
  })

  it('store restoreSnapshot 挂上 unreadCanvasContent，经 updateNode 修改后 saveCanvas 仍保住未知内容', () => {
    __resetGenerationCanvasHistoryForTests()
    const file = {
      nodes: [knownImage('n1'), unknownNode('u1')],
      edges: [{ id: 'e1', source: 'n1', target: 'u1', mode: 'reference' }],
      groups: [],
    }
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot(file, 'proj-1')
    expect(useGenerationCanvasStore.getState().unreadCanvasContent?.unrecognized).toBeTruthy()
    store.updateNode('n1', { title: 'Updated via store' })
    const saved = saveCanvas(
      useGenerationCanvasStore.getState().readDocumentSnapshot(),
      useGenerationCanvasStore.getState().unreadCanvasContent,
    )
    expect(saved.nodes).toEqual([knownImage('n1', { title: 'Updated via store', shotIndex: 1 }), unknownNode('u1')])
    expect(saved.edges).toEqual(file.edges)
  })

  it('自定义分页（cat-6）上的组框在连续保存与重载两次后仍完整保留、不进未知组隐藏', () => {
    const file = {
      nodes: [knownImage('ep2-n1', { categoryId: 'cat-6' })],
      edges: [],
      groups: [
        {
          id: 'g-ep2',
          name: '第二集开场',
          categoryId: 'cat-6',
          nodeIds: ['ep2-n1'],
          frameBounds: { x: 0, y: 0, w: 640, h: 360 },
          createdAt: 10,
          updatedAt: 20,
        },
      ],
    }

    const first = loadCanvas(file)
    expect(first.unread).toBeNull()
    expect(first.snapshot.groups).toHaveLength(1)
    expect(first.snapshot.groups[0]).toMatchObject({ id: 'g-ep2', categoryId: 'cat-6', nodeIds: ['ep2-n1'] })

    const saved1 = saveCanvas(first.snapshot, first.unread)
    const second = loadCanvas(saved1)
    expect(second.unread).toBeNull()
    expect(second.snapshot.groups).toHaveLength(1)
    expect(second.snapshot.groups[0]).toMatchObject({ id: 'g-ep2', categoryId: 'cat-6', nodeIds: ['ep2-n1'] })

    const saved2 = saveCanvas(second.snapshot, second.unread) as { groups: Array<Record<string, unknown>> }
    expect(saved2.groups).toEqual(file.groups)
  })
})
