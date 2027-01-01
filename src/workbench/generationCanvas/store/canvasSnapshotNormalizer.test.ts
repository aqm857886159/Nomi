import { describe, expect, it } from 'vitest'
import { productionRunRecordId } from '../../../../electron/shared/productionShotPhase'
import { normalizeStoreSnapshot } from './canvasSnapshotNormalizer'
import { tiptapDocFromPlainText } from '../../../../electron/shared/canvas/textNodeBody'
import { asksToWrite } from '../runner/textGenerationDocument'
import { throughDisk } from './testSupport/canvasEventDisk'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'
import { classifyGenerationError } from '../../observability/classifyError'
import { localStepRedoOf } from '../nodes/localStepRedo'
import { taskCancelRoute } from '../model/taskCancelRoute'

// 重启收敛：磁盘里 status 仍 running/queued 的节点（上次退出时正在生成，已无活轮询循环）→
// 有 taskId 收敛成 recoverable（可重新拉取，重启后也能），无 taskId 收敛成 idle。progress 一律清空。
/** v0.25.1 从素材盒拖一条提示词进画布，盘上留下的样子（components/canvasStageDrop.ts：prompt 和正文各写一份）。 */
describe('normalizeStoreSnapshot — 以前拖进来的提示词卡', () => {
  const PROMPT = '雨夜街道\n\n霓虹反光 '
  const saved = (more: Record<string, unknown> = {}) => ({
    id: 'n1', kind: 'text', title: '雨夜', position: { x: 0, y: 0 }, prompt: PROMPT, meta: { source: 'browser-asset', browserAssetId: 'a', fileName: '雨夜.md' },
    contentJson: tiptapDocFromPlainText(PROMPT), ...more,
  })
  const card = (more: Record<string, unknown> = {}) => normalizeStoreSnapshot({ nodes: [saved(more)] }).nodes[0]!

  it.each([
    ['没动过的', {}],
    ['换行是 Windows 那种的', { prompt: PROMPT.replace(/\n/g, '\r\n') }],
    ['只加粗了一句，字没变的', { contentJson: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', marks: [{ type: 'bold' }], text: '雨夜' }, { type: 'text', text: '街道' }] }, { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: '霓虹反光 ' }] },
    ] } }],
  ])('%s：他的字只在正文里，不算叫它写', (_label, more) => {
    expect(card(more)).toEqual({ ...card(more), prompt: '', contentJson: saved(more).contentJson })
    expect(asksToWrite(card(more))).toBe(false)
  })

  it('打开不算改：没有一步可撤，也不会因此存一次；上次没来得及存、靠日志补回来的那张也一样', () => {
    __resetGenerationCanvasHistoryForTests()
    const store = () => useGenerationCanvasStore.getState()
    const before = store().persistRevision
    store().restoreSnapshot({ nodes: [saved()], edges: [], groups: [] } as never, 'project-a')
    store().applyEventTail(throughDisk([{ type: 'canvas.node.added', payload: { node: saved({ id: 'n2' }) } }]))
    expect(store().nodes.map(({ id, prompt }) => [id, prompt])).toEqual([['n1', ''], ['n2', '']])
    expect({ canUndo: store().canUndo, saves: store().persistRevision - before }).toEqual({ canUndo: false, saves: 0 })
  })

  it.each([
    ['在「要怎么改」里写过别的', { prompt: '改短一点' }],
    ['正文改过，分不出那一栏是不是他写的', { contentJson: tiptapDocFromPlainText('雨夜码头') }],
    ['只差一个字', { contentJson: tiptapDocFromPlainText(PROMPT.replace('街道', '街')) }],
    ['只差行尾一个空格', { contentJson: tiptapDocFromPlainText(PROMPT.trimEnd()) }],
    ['只差中间一个空行', { contentJson: tiptapDocFromPlainText(PROMPT.replace('\n\n', '\n')) }],
    ['不是拖进来的', { meta: {} }],
  ])('%s：一个字不动', (_label, more) => {
    const { prompt, contentJson } = card(more)
    expect({ prompt, contentJson }).toEqual({ prompt: PROMPT, contentJson: tiptapDocFromPlainText(PROMPT), ...('meta' in more ? {} : more) })
  })
})

describe('normalizeStoreSnapshot — 重启收敛卡住的 mid-flight 节点', () => {
  function nodeWith(extra: Record<string, unknown>) {
    return { id: 'n1', kind: 'video', title: '镜头1', position: { x: 0, y: 0 }, ...extra }
  }

  it('running + runs[0].taskId → recoverable，progress 清空，run 记录同步 recoverable', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [nodeWith({
        status: 'running',
        progress: { phase: 'generating', message: '正在生成', updatedAt: 1, taskId: 'up-1' },
        runs: [{ id: 'r1', status: 'running', taskId: 'up-1', startedAt: 1, updatedAt: 2 }],
      })],
    })
    expect(snap.nodes).toHaveLength(1)
    expect(snap.nodes[0].status).toBe('recoverable')
    expect(snap.nodes[0].progress).toBeUndefined()
    expect(snap.nodes[0].runs?.[0].status).toBe('recoverable')
    expect(snap.nodes[0].runs?.[0].taskId).toBe('up-1')
  })

  // ★1c（2026-12-18 进度分栏）：升级前存盘的进度是一层扁平的（phase / percent / taskId 摆在一起）。
  // 载入时在跑的卡一律清掉进度，任务号照旧从顶层读出来补到运行记录上；旧记录没有声明停的路，这一次不给停止钮。
  it('升级前的旧扁平进度（任务号只在 progress 上）：照样收成可找回、补上任务号、进度清空、没有停止钮', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [nodeWith({
        status: 'running',
        progress: { phase: 'comfyui-node', message: '采样中', percent: 40, taskId: 'prompt-old', updatedAt: 1 },
        runs: [{ id: 'r1', status: 'running', startedAt: 1, updatedAt: 2 }],
      })],
    })
    expect(snap.nodes[0].status).toBe('recoverable')
    expect(snap.nodes[0].progress).toBeUndefined()
    expect(snap.nodes[0].runs?.[0]).toMatchObject({ status: 'recoverable', taskId: 'prompt-old' })
    expect(taskCancelRoute(snap.nodes[0])).toBeNull()
  })

  it('queued 但无 taskId（从没真发出去）→ idle，run 记录收敛 cancelled', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [nodeWith({
        status: 'queued',
        progress: { phase: 'queued', message: '准备生成', updatedAt: 1 },
        runs: [{ id: 'r1', status: 'queued', startedAt: 1, updatedAt: 2 }],
      })],
    })
    expect(snap.nodes[0].status).toBe('idle')
    expect(snap.nodes[0].progress).toBeUndefined()
    expect(snap.nodes[0].runs?.[0].status).toBe('cancelled')
  })

  it('终态节点（success / error）不被动到', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [
        nodeWith({ id: 'ok', status: 'success', result: { id: 'res', type: 'video', url: 'x', createdAt: 1 } }),
        nodeWith({ id: 'bad', status: 'error', error: '失败了' }),
      ],
    })
    expect(snap.nodes.find((n) => n.id === 'ok')?.status).toBe('success')
    expect(snap.nodes.find((n) => n.id === 'bad')?.status).toBe('error')
  })
})

// 2026-09-26 真付费 T5：两镜都在供应商那边跑，重开窗口后第 2 镜仍「生成中」、第 1 镜变成一张空白节点。
// 制作投影写的「生成中」记录没有任务号（任务住在主进程的 Run 里），重开收敛把它当幽灵转圈收成了空闲；
// 能不能回来全看事件尾巴里有没有它。这类记录只归制作投影管（主进程 Run 才知道它在不在跑），收敛不许碰。
describe('normalizeStoreSnapshot — 制作投影写的「生成中」只归制作投影管', () => {
  function productionNode(extra: Record<string, unknown>) {
    return { id: 'shot-1-node', kind: 'video', title: '镜头 1', position: { x: 0, y: 0 }, meta: { productionRunId: 'op-1' }, ...extra }
  }

  it.each(['running', 'queued'] as const)('%s + 制作投影的记录（没有任务号）→ 原样留着，不收成空闲', (status) => {
    const record = { id: productionRunRecordId('generation-op-1-shot-1-abc'), status, startedAt: 1, updatedAt: 2 }
    const snap = normalizeStoreSnapshot({ nodes: [productionNode({ status, runs: [record] })] })
    expect(snap.nodes[0].status).toBe(status)
    expect(snap.nodes[0].runs?.[0]).toMatchObject({ id: record.id, status })
  })

  it('同一个制作节点上用户自己跑的那一次（本地记录、没任务号）照旧收敛成空闲', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [productionNode({
        status: 'running',
        runs: [{ id: 'local-run-1', status: 'running', startedAt: 3, updatedAt: 4 }, { id: productionRunRecordId('job-0'), status: 'success', startedAt: 1, updatedAt: 2 }],
      })],
    })
    expect(snap.nodes[0].status).toBe('idle')
    expect(snap.nodes[0].runs?.[0]).toMatchObject({ id: 'local-run-1', status: 'cancelled' })
  })
})

describe('normalizeStoreSnapshot — 连线身份修复', () => {
  it('文件和日志里的旧快照用相同方式拆开重号连线，后续事件只断开一条', () => {
    const saved = {
      nodes: [
        { id: 'src', kind: 'image', title: 'src', position: { x: 0, y: 0 } },
        { id: 'dst', kind: 'video', title: 'dst', position: { x: 400, y: 0 } },
      ],
      edges: [
        { id: 'edge-src-dst', source: 'src', target: 'dst', mode: 'first_frame', order: 0 },
        { id: 'edge-src-dst', source: 'src', target: 'dst', mode: 'last_frame', order: 1 },
      ],
      groups: [],
    }
    const snapshot = normalizeStoreSnapshot(saved)
    expect(snapshot.edges).toHaveLength(2)
    expect(new Set(snapshot.edges.map((edge) => edge.id)).size).toBe(2)
    expect(snapshot.edges.map((edge) => edge.mode)).toEqual(['first_frame', 'last_frame'])
    const store = () => useGenerationCanvasStore.getState()
    store().restoreSnapshot(snapshot, 'legacy-edges')
    store().applyEventTail(throughDisk([
      { type: 'canvas.snapshot.restored', payload: { snapshot: saved } },
      { type: 'canvas.edge.disconnected', payload: { edgeId: snapshot.edges[0].id } },
    ]))
    expect(store().edges).toEqual([snapshot.edges[1]])
  })
})

describe('normalizeStoreSnapshot — plugin preservation', () => {
  it('keeps a plugin node envelope, its edges, and workflow templates across normalization', () => {
    const snapshot = normalizeStoreSnapshot({
      nodes: [{ id: 'checkpoint', kind: 'text', title: '检查', position: { x: 10, y: 20 }, typeId: 'nomi.workflow/checkpoint', pluginState: {
        pluginId: 'nomi.workflow', pluginVersion: '1.0.0', typeId: 'nomi.workflow/checkpoint', schemaVersion: 1, state: { checked: false },
      } }, { id: 'target', kind: 'image', title: '镜头', position: { x: 300, y: 20 } }],
      edges: [{ id: 'edge', source: 'checkpoint', target: 'target' }],
      groups: [],
      workflowTemplates: [{ id: 't1', name: '流程', createdAt: 1, updatedAt: 1, nodes: [], edges: [] }],
    })
    expect(snapshot.nodes[0].pluginState?.state).toEqual({ checked: false })
    expect(snapshot.edges).toHaveLength(1)
    expect(snapshot.workflowTemplates).toHaveLength(1)
  })
})

describe('normalizeStoreSnapshot — 旧版制作结果的签名预览链改写成素材库地址', () => {
  it('result / history 里的 production-preview 链（5 分钟过期）→ nomi-local://asset；别的地址一个字不动', () => {
    const stale = 'nomi-local://production-preview/project-1/op-1/asset-1/assets/generated/materialized/video-1.mp4?preview=expired-token'
    const snapshot = normalizeStoreSnapshot({
      nodes: [{
        id: 'n1', kind: 'video', title: '镜头 58', position: { x: 0, y: 0 }, status: 'success',
        result: { id: 'production-job-1', type: 'video', url: stale, thumbnailUrl: stale, createdAt: 1 },
        history: [
          { id: 'production-job-1', type: 'video', url: stale, createdAt: 1 },
          { id: 'manual', type: 'video', url: 'nomi-local://asset/project-1/assets/manual.mp4', createdAt: 2 },
        ],
      }],
      edges: [],
    })
    const node = snapshot.nodes[0]
    expect(node.result?.url).toBe('nomi-local://asset/project-1/assets/generated/materialized/video-1.mp4')
    expect(node.result?.thumbnailUrl).toBe('nomi-local://asset/project-1/assets/generated/materialized/video-1.mp4')
    expect(node.history?.map((entry) => entry.url)).toEqual([
      'nomi-local://asset/project-1/assets/generated/materialized/video-1.mp4',
      'nomi-local://asset/project-1/assets/manual.mp4',
    ])
  })
})

// 组色方案 B：老项目里存过的 NodeGroup.color（#3b82f6 这类）读盘后不上色；只认新字段 colorToken。
describe('normalizeStoreSnapshot — 组颜色读盘归一化', () => {
  const group = (extra: Record<string, unknown>) => ({
    id: 'g1', name: '组 1', categoryId: 'shots', nodeIds: [], createdAt: 1, updatedAt: 1, ...extra,
  })

  it('旧项目打开组仍是灰：旧 color 字段原样留在存档里，但不产生 colorToken', () => {
    const snap = normalizeStoreSnapshot({ nodes: [], groups: [group({ color: '#3b82f6' }), group({ id: 'g2', color: '#ec4899' })] })
    expect(snap.groups.map((g) => g.colorToken)).toEqual([undefined, undefined])
    expect(snap.groups.every((g) => !('colorToken' in g))).toBe(true)
    expect(snap.groups[0].color).toBe('#3b82f6')
  })

  it('用户亲手选过的颜色（colorToken）保留；非法值回到灰', () => {
    const snap = normalizeStoreSnapshot({ nodes: [], groups: [group({ colorToken: 'teal' }), group({ id: 'g2', colorToken: '#14b8a6' }), group({ id: 'g3', colorToken: 'neutral' })] })
    expect(snap.groups.map((g) => g.colorToken)).toEqual(['teal', undefined, undefined])
  })
})

// 本机处理（剪辑）没有远端任务可续：关窗 / 切走项目后进程已经没了。存盘里留下的 running 卡必须在重开时收口成
// 「被打断」的失败卡（本机处理失败类，只留重试），而不是永远转圈（V-clip1 阻断）——载入与事件尾巴重放之后各收口一次。
describe('重启收敛 — 被打断的本机处理（剪辑）', () => {
  const trimCard = (extra: Record<string, unknown> = {}) => ({
    id: 'trim', kind: 'video', title: '剪辑 0:03.0–0:09.0', position: { x: 0, y: 0 }, status: 'running',
    progress: { phase: 'video-trim-running', message: '剪辑中 · 25%', percent: 25, updatedAt: 1 },
    meta: { sourceVideoNodeId: 'src', trimStart: 3, trimEnd: 9 },
    ...extra,
  })

  it('载入：running 的剪辑卡 → 被打断的错误卡，只留重试，进度清空', () => {
    const [node] = normalizeStoreSnapshot({ nodes: [trimCard()] }).nodes
    expect(node.status).toBe('error')
    expect(node.progress).toBeUndefined()
    const report = classifyGenerationError(node.error ?? '')
    expect(report.kind).toBe('local-processing')
    expect([report.primary, report.secondary]).toEqual(['retry', null])
    expect(localStepRedoOf(node, () => undefined)).not.toBeNull()
  })

  it('已经出片的剪辑卡 / 没有区间的普通 running 卡不受影响（后者照旧收成 idle）', () => {
    const done = normalizeStoreSnapshot({ nodes: [trimCard({ status: 'success', result: { id: 'r', type: 'video', url: 'u', createdAt: 1 }, progress: undefined })] }).nodes[0]
    expect(done.status).toBe('success')
    const plain = normalizeStoreSnapshot({ nodes: [{ id: 'p', kind: 'video', title: 'p', position: { x: 0, y: 0 }, status: 'running' }] }).nodes[0]
    expect(plain.status).toBe('idle')
  })

  it('事件尾巴重放把存盘时的 running（没有进度）写回来之后，再收口一次：不会永久 running', () => {
    __resetGenerationCanvasHistoryForTests()
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    store.applyEventTail(throughDisk([{ type: 'canvas.node.added', payload: { node: { ...trimCard(), progress: undefined, categoryId: 'shots' } } }]))
    const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'trim')
    expect(node?.status).toBe('error')
  })
})

// 节点锁已撤掉：旧版存下的项目里还有 `locked: true` 的节点，读盘规整丢掉这个字段，节点就是普通节点。
// 形状取自旧版节点的真实字段（没有真实旧版项目文件，见设计卡 ★1c「未验证：没有真实旧数据」）。
describe('normalizeStoreSnapshot — 旧版节点锁字段', () => {
  it('旧项目里 locked:true / locked:false 的节点读盘后都没有 locked 字段，其余字段不动', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [
        { id: 'a', kind: 'image', title: '镜1', position: { x: 1, y: 2 }, prompt: 'p', locked: true },
        { id: 'b', kind: 'video', title: '镜2', position: { x: 3, y: 4 }, locked: false },
      ],
    })
    expect(snap.nodes).toHaveLength(2)
    for (const node of snap.nodes) expect(node).not.toHaveProperty('locked')
    expect(snap.nodes[0]).toMatchObject({ id: 'a', title: '镜1', prompt: 'p', position: { x: 1, y: 2 } })
  })
})
