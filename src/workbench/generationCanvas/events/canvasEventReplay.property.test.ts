// 断开重开的安全网：任意改动之后，「存过一次盘 + 从日志接回后面的」必须和「正常存盘再打开」一样。
// 走真的写入、真的读回（store/testSupport/canvasEventDisk），存盘位置故意比存下的内容旧几笔——⌘R 时就是这样。
// 每个会改项目文档的动作都在 DRIVE 里（类型逼着写全）：存了盘、没写日志的写法在这里现形。
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from './canvasPatchHistory'
import { referenceChangeBetween } from '../store/referenceChange'
import { beginCanvasEventSession, setCanvasEventProjectIdProvider, setCanvasEventSinkForTests, type CanvasShadowEvent } from './canvasEventEmitter'
import { startWriting } from '../runner/textGenerationDocument'
import { openEventDisk, throughDisk } from '../store/testSupport/canvasEventDisk'
import { applyCanvasEvent, replayCanvasEvents, type CanvasProjection } from './canvasEventReducer'
import type { CanvasWriteAction } from './canvasWriteBoundary'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { createEdgeId } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

import { normalizePayload } from '../../project/projectNormalize'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { assertWorkbenchProjectMediaUrlsPersistable } from '../../project/projectMediaMigration'

const store = () => useGenerationCanvasStore.getState()
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

type Dice = Readonly<{ a: number; b: number; x: number; y: number; text: string; flag: boolean }>
const diceArbitrary: fc.Arbitrary<Dice> = fc.record({
  a: fc.nat(99), b: fc.nat(99), x: fc.integer({ min: -900, max: 900 }), y: fc.integer({ min: -900, max: 900 }), text: fc.string({ maxLength: 24 }), flag: fc.boolean(),
})
/** 单走一个动作时用的那一把：两次挑中的不是同一个。 */
const DICE: Dice = { a: 0, b: 1, x: 40, y: -30, text: '风铃 hi@nomi.example', flag: true }

const at = <T,>(items: readonly T[], index: number): T | undefined => items[index % Math.max(1, items.length)]
const node = (d: Dice) => at(store().nodes, d.a)?.id ?? ''
const other = (d: Dice) => at(store().nodes, d.b)?.id ?? ''
const edge = (d: Dice) => at(store().edges, d.a)?.id ?? ''
const group = (d: Dice) => at(store().groups, d.a)?.id ?? ''
const media = (id: string, type: 'image' | 'video' = 'image') => ({ id, type, url: `nomi-local://asset/p/${id}`, createdAt: 2 }) as const
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] }) as never
const liveRun = (id: string) => at(store().nodes.find((candidate) => candidate.id === id)?.runs ?? [], 0)?.id
const pickTwo = (d: Dice) => store().selectNodes([node(d), other(d)])
const modes = ['reference', 'first_frame', 'last_frame', 'style_ref', 'character_ref'] as const

const DRIVE: Record<CanvasWriteAction, (d: Dice) => unknown> = {
  captureHistory: () => store().captureHistory(),
  cutSelectedNodes: (d) => { pickTwo(d); store().cutSelectedNodes() },
  duplicateNodesForDrag: (d) => store().duplicateNodesForDrag([node(d), other(d)]),
  duplicateSelectedNodes: (d) => { pickTwo(d); store().duplicateSelectedNodes() },
  pasteNodes: (d) => { pickTwo(d); store().copySelectedNodes(); store().pasteNodes(d.flag ? { x: d.x, y: d.y } : undefined) },
  addNode: (d) => store().addNode({ kind: at(['image', 'video', 'text'] as const, d.a)!, title: d.text, prompt: d.text }),
  addNodes: (d) => store().addNodes([{ kind: 'image', prompt: d.text }, { kind: 'text', title: d.text }]),
  updateNode: (d) => store().updateNode(node(d), { title: d.text, ...(d.flag ? { error: undefined, progress: undefined } : { meta: { note: d.text } }) }),
  updateNodes: (d) => store().updateNodes([{ nodeId: node(d), patch: { title: d.text, size: undefined } }, { nodeId: other(d), patch: { meta: { note: d.text } } }]),
  updateNodePrompt: (d) => store().updateNodePrompt(node(d), d.text, d.flag),
  setNodeMainResult: (d) => { const old = at(store().nodes.find((candidate) => candidate.id === node(d))?.history ?? [], d.b); if (old) store().setNodeMainResult(node(d), old.id!) },
  writeNodeBody: (d) => store().writeNodeBody(node(d), doc(d.text)),
  restoreNodeBody: (d) => store().restoreNodeBody(node(d), d.flag ? null : doc(d.text)),
  setNodeText: (d) => store().setNodeText(node(d), d.text, d.flag ? 'append' : 'replace'),
  moveNode: (d) => store().moveNode(node(d), { x: d.x, y: d.y }),
  moveNodes: (d) => store().moveNodes([{ nodeId: node(d), position: { x: d.x, y: d.y } }, { nodeId: other(d), position: { x: d.y, y: d.x } }]),
  moveSelectedNodes: (d) => { pickTwo(d); store().moveSelectedNodes({ x: d.x, y: d.y }) },
  tidyCategory: () => store().tidyCategory('shots', 16 / 9),
  deleteSelectedNodes: (d) => { pickTwo(d); store().deleteSelectedNodes() },
  duplicateNodeForRegeneration: (d) => store().duplicateNodeForRegeneration(node(d)),
  reassignNodeCategory: (d) => store().reassignNodeCategory(node(d), at(['characters', 'scenes', 'shots'], d.b)!),
  copyNodeToCategory: (d) => store().copyNodeToCategory(node(d), at(['characters', 'shots'], d.b)!),
  deleteNode: (d) => store().deleteNode(node(d)),
  saveSelectedAsWorkflowTemplate: (d) => { pickTwo(d); store().saveSelectedAsWorkflowTemplate(d.text) },
  instantiateWorkflowTemplate: (d) => { pickTwo(d); const saved = store().saveSelectedAsWorkflowTemplate(d.text); if (saved) store().instantiateWorkflowTemplate(saved.id, { x: d.x, y: d.y }) },
  instantiateWorkflowTemplateSnapshot: (d) => { pickTwo(d); const saved = store().saveSelectedAsWorkflowTemplate(d.text); if (saved) store().instantiateWorkflowTemplateSnapshot(saved, { x: d.x, y: d.y }) },
  connectToNode: (d) => { store().clearSelection(); store().startConnection(node(d), d.flag ? 'right' : 'left'); store().connectToNode(other(d)) },
  connectNodes: (d) => { if (node(d) !== other(d)) store().connectNodes(node(d), other(d), at(modes, d.x + 900), undefined, d.flag ? 0 : undefined) },
  addDerivedOutput: (d) => store().addDerivedOutput({ sourceNodeId: store().nodes.find((candidate) => candidate.result?.type === 'video')?.id ?? '', kind: 'video-frame', node: { kind: 'image', title: d.text } }),
  connectToGroup: (d) => { store().startConnection(node(d), d.flag ? 'right' : 'left'); store().connectToGroup(group(d)) },
  selectVideoGenerationMode: () => {
    const shot = store().nodes.find((candidate) => candidate.id === 'shot')
    const archetype = shot && archetypeForNode(shot)
    if (archetype) store().selectVideoGenerationMode('shot', archetype, 'omni', null)
  },
  disconnectEdge: (d) => store().disconnectEdge(edge(d), d.flag ? { scope: 'parameter' } : undefined),
  moveGroupNodes: (d) => store().moveGroupNodes(group(d), { x: d.x, y: d.y }),
  duplicateGroupForDrag: (d) => store().duplicateGroupForDrag(group(d)),
  createGroup: (d) => store().createGroup('shots', d.text, d.flag ? { nodeIds: [node(d), other(d)] } : undefined),
  createFrame: (d) => store().createFrame('shots', { x: d.x, y: d.y, w: 200, h: 100 }, d.text, d.flag ? [node(d)] : undefined),
  groupSelectedNodes: (d) => { pickTwo(d); store().groupSelectedNodes('shots', d.text) },
  renameGroup: (d) => store().renameGroup(group(d), d.text),
  setGroupDescription: (d) => store().setGroupDescription(group(d), d.text),
  setGroupColor: (d) => store().setGroupColor(group(d), at(['red', 'blue', ''], d.b)!),
  arrangeGroup: (d) => store().arrangeGroup(group(d), at(['horizontal', 'vertical', 'grid'] as const, d.b)!),
  setGroupCollapsed: (d) => store().setGroupCollapsed(group(d), d.flag),
  ungroup: (d) => store().ungroup(group(d)),
  ungroupGroups: (d) => store().ungroupGroups([group(d), at(store().groups, d.b)?.id ?? '']),
  deleteGroup: (d) => store().deleteGroup(group(d), d.flag),
  moveNodeToGroup: (d) => store().moveNodeToGroup(node(d), at(store().groups, d.b)?.id ?? ''),
  removeNodeFromGroup: (d) => store().removeNodeFromGroup(store().nodes.find((candidate) => candidate.groupId)?.id ?? node(d)),
  reorderGroup: (d) => store().reorderGroup('shots', group(d), at(store().groups, d.b)?.id ?? ''),

  applyRunOutcome: (d) => store().applyRunOutcome(node(d), { kind: 'status', status: 'recoverable', error: d.text, runId: liveRun(node(d)) }),
  setNodeStatus: (d) => store().setNodeStatus(node(d), at(['error', 'running', 'success', 'idle', 'queued'] as const, d.b)!, d.text),
  dismissNodeError: (d) => { store().setNodeStatus(node(d), 'error', d.text); store().dismissNodeError(node(d)) },
  // 付费任务拿到编号的那一报：重开后找回结果全靠它。
  setNodeProgress: (d) => { const run = store().appendNodeRun(node(d), { status: 'running', startedAt: d.a }); store().setNodeProgress(node(d), { runId: run.id, taskId: `task-${d.b}` }) },
  appendNodeRun: (d) => store().appendNodeRun(node(d), { status: 'queued', startedAt: d.b }),
  trackNodeRun: (d) => { const run = store().appendNodeRun(node(d), { status: 'running', startedAt: d.b }); store().trackNodeRun(node(d), run.id, { status: 'error', error: d.text }) },
  addNodeResult: (d) => {
    const target = at(store().nodes, d.a)
    if (target?.kind === 'text') {
      const run = store().appendNodeRun(target.id, { status: 'running', writing: startWriting(target) })
      store().addNodeResult(target.id, { type: 'text', id: run.id, text: d.text, createdAt: 2 }, undefined, run.id)
    } else {
      store().addNodeResult(node(d), media(`${d.flag ? 'movie' : 'still'}-${d.b}`, d.flag ? 'video' : 'image'), { width: 640, height: 360 })
    }
  },
  holdRunOutcome: (d) => { const id = node(d); store().deleteNode(id); store().holdRunOutcome(id, { kind: 'result', result: media(`late-${d.b}`) }); store().undo() },

  undo: (d) => { store().renameGroup(group(d), `${d.text}!`); store().undo() },
  redo: (d) => { store().renameGroup(group(d), `${d.text}!`); store().undo(); store().redo() },
  applyExternalGraph: (d) => {
    const base = plain(store().readDocumentSnapshot())
    store().applyExternalGraph({ base, next: { ...base, nodes: base.nodes.map((candidate) => candidate.id === node(d) ? { ...candidate, prompt: `${d.text}?` } : candidate) } })
  },
  restoreGraph: (d) => {
    const removed = plain(store().nodes.filter((candidate) => candidate.id === node(d)))
    const edges = plain(store().edges.filter((candidate) => candidate.source === node(d) || candidate.target === node(d)))
    store().deleteNode(node(d))
    store().restoreGraph(removed, edges)
  },
  restoreNodeFields: (d) => store().restoreNodeFields(node(d), { note: d.text }, d.text),
  // 提示词框里 ⌘Z / 重做：断一条线再放回来，或者再放过去。
  replayReferenceChange: (d) => {
    const target = store().edges.find((candidate) => candidate.id === edge(d))?.target ?? 'shot'
    const before = store()
    if (d.flag) store().disconnectEdge(edge(d))
    else store().connectNodes('alone', target, 'reference')
    store().updateNode(target, { meta: { ...store().nodes.find((candidate) => candidate.id === target)?.meta, note: d.text } })
    const change = referenceChangeBetween(target, before, store())
    if (!change) return
    store().replayReferenceChange(change, 'inverse')
    store().replayReferenceChange(change, 'forward')
  },
}
const ACTIONS = Object.keys(DRIVE) as CanvasWriteAction[]
/** 只进撤销栈 / 只存模板：不改画布，日志里没有它们是对的。模板跟着项目文件存，断开时最多回到上一次存盘。 */
const NOT_ON_CANVAS: readonly CanvasWriteAction[] = ['captureHistory', 'saveSelectedAsWorkflowTemplate']

const image = (id: string, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'image', title: id, prompt: '', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'success', result: media(id), history: [media(id), media(`${id}-old`)], ...extra,
})
/** 打开的那个项目：每个动作都有东西可动（组里两张图、首尾帧连好的视频、一段成片、一张在跑的图）。 */
const OPENED: CanvasProjection = {
  nodes: [
    image('one', { groupId: 'pair' }),
    image('two', { groupId: 'pair', position: { x: 400, y: 0 } }),
    { id: 'shot', kind: 'video', title: 'shot', prompt: '', categoryId: 'shots', position: { x: 800, y: 0 }, meta: { modelKey: 'bytedance/seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'firstlast' } } },
    { id: 'film', kind: 'video', title: 'film', prompt: '', categoryId: 'shots', position: { x: 1200, y: 0 }, status: 'success', result: media('film', 'video') },
    { id: 'words', kind: 'text', title: 'words', prompt: '', categoryId: 'shots', position: { x: 0, y: 500 } },
    image('alone', { position: { x: 400, y: 500 }, groupId: undefined }),
  ],
  edges: [
    { id: createEdgeId('one', 'shot', 0), source: 'one', target: 'shot', mode: 'first_frame', order: 0 },
    { id: createEdgeId('two', 'shot', 1), source: 'two', target: 'shot', mode: 'last_frame', order: 1 },
  ],
  groups: [
    { id: 'pair', name: 'pair', categoryId: 'shots', nodeIds: ['one', 'two'], frameBounds: { x: -20, y: -40, w: 800, h: 300 }, createdAt: 1, updatedAt: 1 },
    { id: 'empty', name: 'empty', categoryId: 'shots', nodeIds: [], frameBounds: { x: 0, y: 900, w: 200, h: 100 }, createdAt: 1, updatedAt: 1 },
  ],
}

const live = (): CanvasProjection => plain({ nodes: store().nodes, edges: store().edges, groups: store().groups })
/** 百分比、心跳和记账时钟是瞬态：每 1.5 秒一跳，不存盘也不进日志。 */
const withoutTicks = ({ nodes, ...rest }: CanvasProjection): CanvasProjection => plain({
  ...rest,
  nodes: nodes.map(({ progress: _progress, runs, ...kept }) => ({ ...kept, ...(runs ? { runs: runs.map(({ progress: _tick, updatedAt: _at, durationSeconds: _spent, ...run }) => ({ ...run, updatedAt: 0 })) } : {}) })),
})

describe('存了盘的都写进了日志：断开重开 = 正常存盘再打开', () => {
  let disk: ReturnType<typeof openEventDisk>
  let events: CanvasShadowEvent[] = []

  beforeEach(() => { setCanvasEventProjectIdProvider(() => 'project') })
  afterEach(() => {
    setCanvasEventSinkForTests(null)
    setCanvasEventProjectIdProvider(() => null)
    disk?.close()
  })

  /** 每走一步：文档存了盘就必须有日志；记下这一步之后的画布和日志末尾。 */
  async function walk(steps: readonly { action: CanvasWriteAction; dice: Dice }[]) {
    disk?.close()
    disk = openEventDisk()
    __resetGenerationCanvasHistoryForTests()
    store().restoreSnapshot(plain(OPENED), 'project')
    beginCanvasEventSession('project', 0, live())
    setCanvasEventSinkForTests((batch) => events.push(...batch))
    let lastSeq = 0
    const saves = [{ document: plain(store().readDocumentSnapshot()), lastSeq }]
    for (const { action, dice } of steps) {
      events = []
      const revision = store().persistRevision
      const before = live()
      DRIVE[action](dice)
      await null // 派生写（方式偏好、首帧补位）最晚在微任务里落下
      if (store().persistRevision !== revision && JSON.stringify(withoutTicks(before)) !== JSON.stringify(withoutTicks(live()))) {
        expect(events.length, `${action} 存了盘，没写日志`).toBeGreaterThan(0)
      }
      lastSeq = disk.write(events).at(-1)?.seq ?? lastSeq
      saves.push({ document: plain(store().readDocumentSnapshot()), lastSeq })
    }
    return saves
  }
  /**
   * 打开时会补老形状缺的字段（组框的大小），所以接完尾巴再开一次才和「正常存盘再打开」可比。
   * 尾巴可能在更新的内容上再放一遍，「删掉又放回」的卡会排到末尾；存盘那刻在跑、没人接手的那次，打开时先记成取消。
   * 所以这里按编号比、没跑完的记成一样；先后和状态由「从头重放」那条严格比。
   */
  function reopened(document: unknown, tail: ReturnType<typeof disk.readBack>) {
    store().restoreSnapshot(document, 'project')
    store().applyEventTail(tail)
    store().restoreSnapshot(plain(store().readDocumentSnapshot()), 'project')
    const { nodes, edges, groups } = withoutTicks(live())
    const byId = <T extends { id: string }>(items: readonly T[]) => [...items].sort((left, right) => left.id < right.id ? -1 : 1)
    const settled = nodes.map(({ runs, ...kept }) => ({ ...kept, runs: runs?.map((run) => ({ ...run, status: ['queued', 'running', 'cancelled'].includes(run.status) ? 'unfinished' : run.status })) }))
    return { nodes: byId(settled), edges: byId(edges), groups }
  }

  it.each(ACTIONS)('%s', async (action) => {
    const saves = await walk([{ action, dice: DICE }])
    const last = saves[saves.length - 1]
    if (!NOT_ON_CANVAS.includes(action)) expect(withoutTicks(live()), '这一步得真的改了画布').not.toEqual(withoutTicks(plain(OPENED)))
    const tail = disk.readBack(0)
    const expected = reopened(last.document, [])
    expect(reopened(saves[0].document, tail)).toEqual(expected)
    expect(reopened(last.document, tail), '尾巴在更新的内容上再放一遍').toEqual(expected)
  })

  it('任意一串操作、任意一次存盘、存盘位置落后几笔', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ action: fc.constantFrom(...ACTIONS), dice: diceArbitrary }), { minLength: 1, maxLength: 30 }), fc.nat(99), fc.nat(3),
        async (steps, savedAt, behind) => {
          const saves = await walk(steps)
          const projection = withoutTicks(live())
          const last = saves[saves.length - 1]
          assertWorkbenchProjectMediaUrlsPersistable({ id: 'replay', name: 'Replay', createdAt: 1, updatedAt: 1, version: 1, payload: normalizePayload({ ...createDefaultWorkbenchProjectPayload(), generationCanvas: last.document }) })
          if (last.lastSeq) expect(withoutTicks(replayCanvasEvents(disk.readBack(0)))).toEqual(projection)
          const at = savedAt % saves.length
          const tail = disk.readBack(saves[Math.max(0, at - behind)].lastSeq)
          expect(reopened(saves[at].document, tail)).toEqual(reopened(last.document, []))
        },
      ),
      { numRuns: 200 },
    )
  })

  it('文字随运行结果一起定稿，重放到旧快照或重放两次都只写一份', async () => {
    const a = OPENED.nodes.findIndex((candidate) => candidate.id === 'words')
    const saves = await walk([{ action: 'addNodeResult', dice: { ...DICE, a } }])
    const tail = disk.readBack(0)
    const expected = reopened(saves[1].document, [])
    expect(expected.nodes.find((candidate) => candidate.id === 'words')?.contentJson).toEqual(doc(DICE.text))
    expect(reopened(saves[0].document, tail)).toEqual(expected)
    expect(reopened(saves[1].document, tail)).toEqual(expected)
  })

  it('打开项目、还没动过手，付费结果先到：重开还在', async () => {
    const saves = await walk([{ action: 'addNodeResult', dice: DICE }, { action: 'renameGroup', dice: DICE }])
    const names = reopened(saves[1].document, disk.readBack(0)).nodes.find((candidate) => candidate.id === 'one')?.history?.map((entry) => entry.id)
    expect(names).toContain('movie-1')
  })
})

describe('重放函数', () => {
  let captured: CanvasShadowEvent[] = []
  beforeEach(() => { captured = []; setCanvasEventSinkForTests((batch) => captured.push(...batch)) })
  afterEach(() => { setCanvasEventSinkForTests(null) })

  it('replays direct and dragged links after upload additions, replacement, swapping and deletion', () => {
    __resetGenerationCanvasHistoryForTests()
    store().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    const early = store().addNode({ kind: 'image', title: 'early', prompt: '' })
    const linked = store().addNode({ kind: 'image', title: 'linked', prompt: '' })
    const dragged = store().addNode({ kind: 'image', title: 'dragged', prompt: '' })
    const target = store().addNode({ kind: 'image', title: 'target', prompt: '' })
    const initial = { nodes: store().nodes, edges: store().edges, groups: store().groups }
    captured = []

    const uploadMeta = (...images: string[]) => ({
      ...store().nodes.find((node) => node.id === target.id)?.meta,
      referenceImageUrls: images.map((image) => `https://cdn.test/${image}.jpg`),
    })
    store().connectNodes(early.id, target.id)
    store().updateNode(target.id, { meta: uploadMeta('a', 'b') })
    store().connectNodes(linked.id, target.id)
    store().startConnection(dragged.id)
    expect(store().connectToNode(target.id).ok).toBe(true)
    const order = () => store().edges.map((edge) => [edge.order, edge.uploadsBefore])
    expect(order()).toEqual([[0, undefined], [1, 2], [2, 2]])
    store().updateNode(target.id, { meta: uploadMeta('b', 'a') })
    store().updateNode(target.id, { meta: uploadMeta('b', 'replaced') })
    store().updateNode(target.id, { meta: uploadMeta('b', 'replaced', 'late') })
    store().updateNode(target.id, { meta: uploadMeta('b', 'replaced') })
    expect(order()).toEqual([[0, undefined], [1, 2], [2, 2]])
    store().updateNodes([{ nodeId: target.id, patch: { meta: uploadMeta('replaced') } }])
    expect(order()).toEqual([[0, undefined], [1, 1], [2, 1]])
    store().updateNode(target.id, { meta: uploadMeta() })
    expect(store().edges.every((edge) => !Object.hasOwn(edge, 'uploadsBefore'))).toBe(true)
    expect(replayCanvasEvents(throughDisk(captured), initial).edges).toEqual(store().edges)
  })

  it('旧 connected 尾巴沿用旧 edge id，后续改标签与断开仍能命中', () => {
    const connected = applyCanvasEvent(
      { nodes: [], edges: [], groups: [] },
      { type: 'canvas.edge.connected', payload: { sourceNodeId: 'source', targetNodeId: 'target', mode: 'reference' } },
    )
    expect(connected.edges).toHaveLength(1)
    expect(connected.edges[0]?.id).toBe('edge-source-target')

    const relabeled = applyCanvasEvent(connected, {
      type: 'canvas.edge.mode-changed',
      payload: { edgeId: 'edge-source-target', mode: 'style_ref' },
    })
    expect(relabeled.edges[0]?.mode).toBe('style_ref')

    const disconnected = applyCanvasEvent(relabeled, {
      type: 'canvas.edge.disconnected',
      payload: { edgeId: 'edge-source-target' },
    })
    expect(disconnected.edges).toEqual([])
  })

  it('旧快照重复重放 connected 尾巴时按 legacy edge id 幂等，不生成双参考', () => {
    const snapshot = {
      nodes: [],
      groups: [],
      edges: [{ id: 'edge-source-target', source: 'source', target: 'target', mode: 'style_ref' as const, order: 0 }],
    }
    const repeatedConnect = applyCanvasEvent(snapshot, {
      type: 'canvas.edge.connected',
      payload: { sourceNodeId: 'source', targetNodeId: 'target', mode: 'reference' },
    })
    const relabeled = applyCanvasEvent(repeatedConnect, {
      type: 'canvas.edge.mode-changed',
      payload: { edgeId: 'edge-source-target', mode: 'style_ref' },
    })

    expect(relabeled.edges).toEqual(snapshot.edges)
  })

  it('新快照重复重放 full-edge added 尾巴时按 edge id 幂等', () => {
    const snapshot = {
      nodes: [],
      groups: [],
      edges: [{ id: 'edge-source::target::0', source: 'source', target: 'target', mode: 'style_ref' as const, order: 0 }],
    }
    const repeatedAdd = applyCanvasEvent(snapshot, {
      type: 'canvas.edge.added',
      payload: {
        edge: { id: 'edge-source::target::0', source: 'source', target: 'target', mode: 'reference', order: 0 },
      },
    })
    const relabeled = applyCanvasEvent(repeatedAdd, {
      type: 'canvas.edge.mode-changed',
      payload: { edgeId: 'edge-source::target::0', mode: 'style_ref' },
    })

    expect(relabeled.edges).toEqual(snapshot.edges)
  })

  it('重复 removed 尾巴按 edge id 删除已改过标签的边', () => {
    const snapshot = {
      nodes: [],
      groups: [],
      edges: [{ id: 'edge-source::target::0', source: 'source', target: 'target', mode: 'style_ref' as const, order: 0 }],
    }
    const removed = applyCanvasEvent(snapshot, {
      type: 'canvas.edge.removed',
      payload: {
        edge: { id: 'edge-source::target::0', source: 'source', target: 'target', mode: 'reference', order: 0 },
      },
    })

    expect(removed.edges).toEqual([])
    expect(applyCanvasEvent(removed, {
      type: 'canvas.edge.removed',
      payload: {
        edge: { id: 'edge-source::target::0', source: 'source', target: 'target', mode: 'reference', order: 0 },
      },
    })).toEqual(removed)
  })

  it('新连接事件携带完整边对象和真实 edge id', () => {
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    const source = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: 'source', prompt: '' })
    const target = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: 'target', prompt: '' })
    captured = []

    useGenerationCanvasStore.getState().connectNodes(source.id, target.id, 'reference')

    const edge = useGenerationCanvasStore.getState().edges[0]
    expect(edge).toBeDefined()
    expect(captured).toHaveLength(1)
    expect(captured[0]).toMatchObject({ type: 'canvas.edge.added', payload: { edge } })
  })

  it('setNodeProgress(轮询 tick)不发事件——瞬态不入日志(§4.3 终态收敛)', () => {
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: 'n', prompt: 'p' })
    captured = []
    useGenerationCanvasStore.getState().setNodeProgress(node.id, { heartbeat: { phase: 'generating', message: '生成中' } })
    useGenerationCanvasStore.getState().setNodeProgress(node.id, { heartbeat: { phase: 'generating', message: '还在生成' } })
    expect(captured).toEqual([])
  })
})
