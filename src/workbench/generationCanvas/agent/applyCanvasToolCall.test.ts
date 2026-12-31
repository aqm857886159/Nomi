import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CANVAS_READ_CAPABILITY } from '../../../../electron/shared/agentCapabilities/canvasRead'

// 仅替换需要桌面 IPC 的目录读取；方案投影继续使用真实档案纯函数。
vi.mock('./availableModels', async (importOriginal) => ({
  ...await importOriginal<typeof import('./availableModels')>(),
  listAvailableModelsForAgent: vi.fn(async () => []),
}))

import { applyCanvasToolCall, parseCameraMoveSpec, parseStagingSpec, resolveCanvasToolNodeId } from './applyCanvasToolCall'
import { resetClientIdRegistry } from './clientIdRegistry'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { createDefaultTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import type { StoryboardPlan } from './storyboardPlan'

function resetCanvas() {
  const state = useGenerationCanvasStore.getState()
  for (const node of [...state.nodes]) state.deleteNode(node.id)
}

// 回归锁(评测 sb-001 抓出):agent 用 clientId(n1/n2)连边,渲染层曾不翻译直接
// 入 store → 落盘 "n1→n2" 吊边(指向不存在节点,连线静默丢失)。
describe('applyCanvasToolCall clientId 翻译', () => {
  beforeEach(() => {
    resetCanvas()
    useWorkbenchStore.setState({ activeCategoryId: 'shots', canvasFitNonce: 0, canvasFitCategoryId: null })
  })

  // 2026-09-25 用户拍板「程序不再主动平移 / 缩放画布」：Agent 建卡（单个、批量、跨分类）一律不请求适应、
  // 不派发聚焦、不切分类——屏外 / 别的分类的新节点由画布边缘提示指路。
  it('reported case: creating nodes never moves the viewport, focuses a node, or switches category', async () => {
    // 聚焦事件这一侧由 canvasViewportMovers.structure.test.ts 的名单守（这里是 node 环境，没有 window）。
    await applyCanvasToolCall('create_canvas_nodes', { nodes: [{ clientId: 'solo', kind: 'image', title: '单节点', prompt: 'p' }] })
    await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [
        { clientId: 'batch-1', kind: 'image', title: '批量 1', prompt: 'p1' },
        { clientId: 'batch-2', kind: 'video', title: '批量 2', prompt: 'p2' },
      ],
    })
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(0)
  })

  it('class: nodes landing in another category leave the active category and viewport alone', async () => {
    useWorkbenchStore.getState().setActiveCategoryId('audio')
    await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [
        { clientId: 'cast-1', kind: 'character', title: '角色', prompt: 'p1' },
        { clientId: 'shot-1', kind: 'video', title: '镜头', prompt: 'p2' },
      ],
    })
    expect(useWorkbenchStore.getState().activeCategoryId).toBe('audio')
    expect(useWorkbenchStore.getState().canvasFitNonce).toBe(0)
  })

  it('resetClientIdRegistry 清表后旧 clientId 不再解析到旧项目节点(P1 治跨项目串台)', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'n1', kind: 'image', title: '镜头 1', prompt: 'p1' }],
    })) as { clientIdToNodeId: Record<string, string> }
    // 注册后:resolveCanvasToolNodeId('n1') 翻译成真实 id。
    expect(resolveCanvasToolNodeId('n1')).toBe(created.clientIdToNodeId.n1)
    expect(resolveCanvasToolNodeId('n1')).not.toBe('n1')
    // 切项目会调它:清表后 'n1' 不再解析到旧项目节点(返回自身=未注册),杜绝跨项目误连/误删。
    resetClientIdRegistry()
    expect(resolveCanvasToolNodeId('n1')).toBe('n1')
  })

  it.each([CANVAS_READ_CAPABILITY.id, CANVAS_READ_CAPABILITY.aliases.pi, CANVAS_READ_CAPABILITY.aliases.mcp])(
    'rejects read route %s because reads belong to the main capability executor',
    async (toolName) => {
      await expect(applyCanvasToolCall(toolName, {})).rejects.toThrow(`unknown tool ${toolName}`)
    },
  )

  it('connect_canvas_edges 用 clientId 连边 → store 里是真实节点 id', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [
        { clientId: 'n1', kind: 'image', title: '镜头 1', prompt: 'p1' },
        { clientId: 'n2', kind: 'image', title: '镜头 2', prompt: 'p2' },
      ],
    })) as { createdNodeIds: string[]; clientIdToNodeId: Record<string, string> }
    expect(created.clientIdToNodeId.n1).toBeTruthy()

    const connected = (await applyCanvasToolCall('connect_canvas_edges', {
      edges: [{ sourceClientId: 'n1', targetClientId: 'n2' }],
    })) as { connectedCount: number; skippedEdges?: unknown[] }
    expect(connected.connectedCount).toBe(1)
    expect(connected.skippedEdges).toBeUndefined()

    const edges = useGenerationCanvasStore.getState().edges
    expect(edges).toHaveLength(1)
    expect(edges[0].source).toBe(created.clientIdToNodeId.n1)
    expect(edges[0].target).toBe(created.clientIdToNodeId.n2)
    // 吊边绝不入 store
    expect(edges.some((e) => e.source === 'n1' || e.target === 'n2')).toBe(false)
  })

  it('create_canvas_nodes 随计划携带 edges → 节点+边一次落地（用户拍板：不分两步）', async () => {
    const result = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [
        { clientId: 'a1', kind: 'character', title: '男主', prompt: 'p0' },
        { clientId: 'a2', kind: 'image', title: '镜头 1 关键帧', prompt: 'p2' },
        { clientId: 'a3', kind: 'video', title: '镜头 1 视频', prompt: 'p3' },
      ],
      edges: [
        { sourceClientId: 'a1', targetClientId: 'a2', mode: 'character_ref' },
        { sourceClientId: 'a2', targetClientId: 'a3', mode: 'first_frame' },
      ],
    })) as { createdNodeIds: string[]; clientIdToNodeId: Record<string, string>; connectedCount?: number }
    expect(result.createdNodeIds).toHaveLength(3)
    expect(result.connectedCount).toBe(2)

    const state = useGenerationCanvasStore.getState()
    expect(state.edges).toHaveLength(2)
    expect(state.edges[0].source).toBe(result.clientIdToNodeId.a1)
    // T1：边语义随计划原样落 store（生成期参考槽分流依赖它）
    expect(state.edges.map((e) => e.mode)).toEqual(['character_ref', 'first_frame'])
    // 吊边绝不入 store（clientId 已全部翻译成真实 id）
    expect(state.edges.some((e) => /^a\d$/.test(e.source) || /^a\d$/.test(e.target))).toBe(false)
  })

  it('无 groupCategoryId：按 kind 归类（角色→cast）——agent 直接建卡不受影响', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'c1', kind: 'character', title: '男主', prompt: 'p' }],
    })) as { clientIdToNodeId: Record<string, string> }
    const node = useGenerationCanvasStore.getState().nodes.find((n) => n.id === created.clientIdToNodeId.c1)
    expect(node?.categoryId).toBe('cast')
  })

  it('带 groupCategoryId=shots：整批落分镜（角色/场景与镜头同处，用户拍板 A）', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      groupCategoryId: 'shots',
      nodes: [
        { clientId: 'g1', kind: 'character', title: '男主', prompt: 'p' },
        { clientId: 'g2', kind: 'scene', title: '天台', prompt: 'p' },
        { clientId: 'g3', kind: 'video', title: '镜头 1', prompt: 'p' },
      ],
    })) as { clientIdToNodeId: Record<string, string> }
    const state = useGenerationCanvasStore.getState()
    const cat = (id: string) => state.nodes.find((n) => n.id === id)?.categoryId
    expect(cat(created.clientIdToNodeId.g1)).toBe('shots')
    expect(cat(created.clientIdToNodeId.g2)).toBe('shots')
    expect(cat(created.clientIdToNodeId.g3)).toBe('shots')
  })

  it('带 groupCategoryId=cat-6（项目内已存在的自定义页）：去空白后整批落 cat-6', async () => {
    const previousCategories = useWorkbenchStore.getState().categories
    useWorkbenchStore.setState({
      categories: [
        ...previousCategories,
        {
          id: 'cat-6',
          name: '第二集',
          icon: '',
          iconName: 'IconTag',
          defaultNodeRenderKind: 'shot-frame',
          order: 6,
          isBuiltin: false,
        },
      ],
    })
    try {
      const created = (await applyCanvasToolCall('create_canvas_nodes', {
        groupCategoryId: '  cat-6  ',
        nodes: [
          { clientId: 'ep2-1', kind: 'character', title: '男主', prompt: 'p' },
          { clientId: 'ep2-2', kind: 'video', title: '镜头 1', prompt: 'p' },
        ],
      })) as { clientIdToNodeId: Record<string, string> }
      const state = useGenerationCanvasStore.getState()
      const cat = (id: string) => state.nodes.find((n) => n.id === id)?.categoryId
      expect(cat(created.clientIdToNodeId['ep2-1'])).toBe('cat-6')
      expect(cat(created.clientIdToNodeId['ep2-2'])).toBe('cat-6')
    } finally {
      useWorkbenchStore.setState({ categories: previousCategories })
    }
  })

  it('带不存在的 groupCategoryId（does-not-exist）：回退到各 kind 默认分类', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      groupCategoryId: 'does-not-exist',
      nodes: [
        { clientId: 'fb-1', kind: 'character', title: '男主', prompt: 'p' },
        { clientId: 'fb-2', kind: 'scene', title: '天台', prompt: 'p' },
        { clientId: 'fb-3', kind: 'video', title: '镜头 1', prompt: 'p' },
      ],
    })) as { clientIdToNodeId: Record<string, string> }
    const state = useGenerationCanvasStore.getState()
    const cat = (id: string) => state.nodes.find((n) => n.id === id)?.categoryId
    expect(cat(created.clientIdToNodeId['fb-1'])).toBe('cast')
    expect(cat(created.clientIdToNodeId['fb-2'])).toBe('scene')
    expect(cat(created.clientIdToNodeId['fb-3'])).toBe('shots')
  })

  it('非法 mode 按通用参考处理（不抛、不静默改语义）', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [
        { clientId: 'b1', kind: 'image', title: 'x', prompt: 'p' },
        { clientId: 'b2', kind: 'image', title: 'y', prompt: 'p' },
      ],
      edges: [{ sourceClientId: 'b1', targetClientId: 'b2', mode: 'made_up_mode' }],
    })) as { connectedCount?: number }
    expect(created.connectedCount).toBe(1)
    // store 对缺省 mode 落 'reference'（通用参考）——非法值不得伪装成任何具体语义
    expect(useGenerationCanvasStore.getState().edges[0].mode ?? 'reference').toBe('reference')
  })

  it('端点不存在的边被跳过并如实回报,不入 store', async () => {
    const result = (await applyCanvasToolCall('connect_canvas_edges', {
      edges: [{ sourceClientId: 'ghost-a', targetClientId: 'ghost-b' }],
    })) as { connectedCount: number; skippedEdges?: unknown[] }
    expect(result.connectedCount).toBe(0)
    expect(result.skippedEdges).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(0)
  })

  it('set_node_prompt / delete_canvas_nodes 同样接受 clientId', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'n9', kind: 'image', title: 'X', prompt: 'old' }],
    })) as { clientIdToNodeId: Record<string, string> }
    const realId = created.clientIdToNodeId.n9

    await applyCanvasToolCall('set_node_prompt', { nodeId: 'n9', prompt: 'new prompt' })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === realId)?.prompt).toBe('new prompt')

    const deleted = (await applyCanvasToolCall('delete_canvas_nodes', { nodeIds: ['n9'] })) as {
      deletedNodeIds: string[]
    }
    expect(deleted.deletedNodeIds).toEqual([realId])
  })
})

describe('applyCanvasToolCall canonical nomi_canvas_plan patch_shots', () => {
  const plan: StoryboardPlan = {
    title: '雨夜追凶',
    anchors: [{ id: 'a1', kind: 'character', name: '林夏', description: '红色校服', carrier: 'visual' }],
    shots: [
      { index: 1, durationSec: 5, anchorIds: ['a1'], prompt: '推镜' },
      { index: 2, durationSec: 8, anchorIds: ['a1'], prompt: '跟拍', params: { aspect_ratio: '16:9', quality: 'high' } },
      { index: 3, durationSec: 5, anchorIds: [], prompt: '远景' },
    ],
  }

  beforeEach(() => {
    resetCanvas()
    useWorkbenchStore.getState().hydrateWorkbenchDocuments(
      [{ id: 'doc-1', version: 1, title: '', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
      'doc-1',
    )
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ 'doc-1': [{ id: 'test-doc-1', documentId: 'doc-1', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  })

  const shots = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']?.[0]?.plan.shots ?? []
  const patch = (input: Record<string, unknown>) => applyCanvasToolCall('nomi_canvas_plan', { operation: 'patch_shots', ...input }, undefined, undefined, 'doc-1')

  it('applies promptAppend to the selected rows and returns a canonical receipt payload', async () => {
    const result = await patch({ select: { kind: 'indexes', indexes: [3, 1] }, patch: { promptAppend: '雨天' } }) as Record<string, unknown>
    expect(shots().map((shot) => shot.prompt)).toEqual(['推镜，雨天', '跟拍', '远景，雨天'])
    expect(result).toMatchObject({ status: 'applied', changedShotIndexes: [1, 3], changedFields: ['prompt'] })
  })

  it('preserves every unselected shot and every unselected field', async () => {
    const before = structuredClone(shots())
    await patch({ select: { kind: 'indexes', indexes: [2] }, patch: { aspectRatio: '9:16' } })
    expect(shots()[0]).toEqual(before[0])
    expect(shots()[2]).toEqual(before[2])
    expect(shots()[1]).toMatchObject({ prompt: before[1]?.prompt, durationSec: before[1]?.durationSec, anchorIds: before[1]?.anchorIds, params: { aspect_ratio: '9:16', quality: 'high' } })
  })

  it('rejects the retired public tool name and stale shot indexes without mutating state', async () => {
    const before = structuredClone(shots())
    await expect(applyCanvasToolCall('patch_shots', { select: { kind: 'all' }, patch: { prompt: 'x' } }, undefined, undefined, 'doc-1')).rejects.toThrow(/unknown tool/)
    await expect(patch({ select: { kind: 'indexes', indexes: [9] }, patch: { prompt: 'x' } })).rejects.toMatchObject({ code: 'capability_target_stale' })
    expect(shots()).toEqual(before)
  })

  it('edits the plan it read when the one on screen belongs to another document', async () => {
    const [design] = useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']!
    useWorkbenchStore.setState({
      storyboardDesignsByDocumentId: { 'doc-1': [design!], 'doc-2': [{ ...design!, id: 'on-screen', documentId: 'doc-2' }] },
      activeStoryboardId: 'on-screen',
    })
    await patch({ select: { kind: 'indexes', indexes: [1] }, patch: { prompt: 'x' } })
    expect(shots()[0]!.prompt).toBe('x')
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-2']![0]!.plan.shots[0]!.prompt).toBe('推镜')
  })

  it('a named storyboard that is gone is refused, not swapped for another one', async () => {
    const before = structuredClone(shots())
    await expect(applyCanvasToolCall('nomi_canvas_plan', { operation: 'patch_shots', select: { kind: 'all' }, patch: { prompt: 'x' } }, undefined, undefined, 'doc-1', 'deleted'))
      .rejects.toMatchObject({ code: 'capability_target_stale' })
    expect(shots()).toEqual(before)
  })

  it('fails closed when there is no storyboard plan', async () => {
    useWorkbenchStore.getState().hydrateStoryboardDesigns({})
    await expect(patch({ select: { kind: 'all' }, patch: { prompt: 'x' } })).rejects.toMatchObject({
      code: 'capability_target_stale', message: expect.stringContaining('Generate a storyboard plan'),
    })
  })

  it('a patch that leaves the plan unsavable is refused as capability_input_invalid naming the field; the state does not change', async () => {
    const broken: StoryboardPlan = { ...plan, shots: plan.shots.map((shot, position) => (position === 1 ? { ...shot, durationSec: Number.NaN } : shot)) }
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ 'doc-1': [{ id: 'test-doc-1', documentId: 'doc-1', title: plan.title, plan: broken, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
    const before = useWorkbenchStore.getState().storyboardDesignsByDocumentId
    await expect(patch({ select: { kind: 'indexes', indexes: [1] }, patch: { prompt: 'x' } })).rejects.toMatchObject({
      code: 'capability_input_invalid', fields: expect.stringContaining('shots[1].durationSec'),
    })
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId).toBe(before)
  })
})

// 图片+视频分镜落画布的镜号语义：首帧图带 storyboardKeyframe 标记不自动领号，
// 落地后 UI/Agent 按 first_frame 边共用所属视频的镜号，不存第二份号码——
// 否则 N 镜领出 1..2N 交错编号，角标与「镜头 N 首帧」标题错位（A2 类编号 bug）。
describe('applyCanvasToolCall 图片+视频分镜镜号', () => {
  beforeEach(resetCanvas)

  it('首帧图不占号：视频连续编号 1..N，首帧图与所属视频共号', async () => {
    const result = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [
        { clientId: 'shot-1-keyframe', kind: 'image', title: '镜头 1 首帧', prompt: 'k1', storyboardKeyframe: true },
        { clientId: 'shot-1', kind: 'video', title: '镜头 1', prompt: 'v1' },
        { clientId: 'shot-2-keyframe', kind: 'image', title: '镜头 2 首帧', prompt: 'k2', storyboardKeyframe: true },
        { clientId: 'shot-2', kind: 'video', title: '镜头 2', prompt: 'v2' },
      ],
      edges: [
        { sourceClientId: 'shot-1-keyframe', targetClientId: 'shot-1', mode: 'first_frame' },
        { sourceClientId: 'shot-2-keyframe', targetClientId: 'shot-2', mode: 'first_frame' },
      ],
      anchorCount: 0,
    })) as { clientIdToNodeId: Record<string, string> }

    const byRealId = new Map(useGenerationCanvasStore.getState().nodes.map((n) => [n.id, n]))
    const kf1 = byRealId.get(result.clientIdToNodeId['shot-1-keyframe'])
    const video1 = byRealId.get(result.clientIdToNodeId['shot-1'])
    const kf2 = byRealId.get(result.clientIdToNodeId['shot-2-keyframe'])
    const video2 = byRealId.get(result.clientIdToNodeId['shot-2'])

    // 视频是镜位本体：连续 1..2，不被首帧图挤号
    expect([video1?.shotIndex, video2?.shotIndex]).toEqual([1, 2])
    // 首帧图与所属视频共用镜号；身份标记落进 meta（isShotNumberedNode 据此长期跳过）
    expect(kf1?.shotIndex).toBeUndefined()
    expect(kf2?.shotIndex).toBeUndefined()
    const { projectCanvasRead } = await import('../../../../electron/shared/agentCapabilities/canvasRead')
    const read = projectCanvasRead(useGenerationCanvasStore.getState())
    expect(read.nodes.find(n => n.id === kf1?.id)).toMatchObject({ shotRole: 'first_frame', shotOwnerNodeIds: [video1!.id] })
    expect(read.nodes.find(n => n.id === kf2?.id)).toMatchObject({ shotRole: 'first_frame', shotOwnerNodeIds: [video2!.id] })
    // 读面不输出全局镜号（内部排序键）
    expect(read.nodes.some((node) => 'shotIndex' in node)).toBe(false)
    expect((kf1?.meta as Record<string, unknown>)?.storyboardKeyframe).toBe(true)
  })
})

// S2:propose_storyboard_plan 不碰画布——把结构化方案落创作 store 并切回创作区(规划免费可改)。
describe('applyCanvasToolCall propose_storyboard_plan', () => {
  const PLAN: StoryboardPlan = {
    title: '雨夜追凶',
    anchors: [{ id: 'a1', kind: 'character', name: '林夏', description: '红色校服', carrier: 'visual' }],
    shots: [
      { index: 1, durationSec: 5, anchorIds: ['a1'], prompt: '推镜' },
      { index: 2, durationSec: 8, anchorIds: ['a1'], prompt: '跟拍' },
    ],
  }

  beforeEach(() => {
    resetCanvas()
    useWorkbenchStore.setState({ timeline: createDefaultTimeline() })
    useWorkbenchStore.getState().hydrateWorkbenchDocuments(
      [{ id: 'doc-1', version: 1, title: '', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
      'doc-1',
    )
    useWorkbenchStore.getState().hydrateStoryboardDesigns({})
    useWorkbenchStore.getState().setWorkspaceMode('creation')
  })

  it('合法方案 → 创作 owner,画布上不放任何节点（不建分镜表、不生成镜头）,回执含计数', async () => {
    const ack = await applyCanvasToolCall('propose_storyboard_plan', PLAN)
    const ws = useWorkbenchStore.getState()
    expect(ws.storyboardDesignsByDocumentId['doc-1']?.[0]?.plan).toEqual({ ...PLAN, profileKey: 'genre.free-form' })
    // 他在创作页、纸是空的：左边没有东西会被打断，写好就摆在他面前。
    expect(ws.workspaceMode).toBe('storyboard')
    expect(ws.activeStoryboardId).toBe(ws.storyboardDesignsByDocumentId['doc-1'][0].id)
    expect(useGenerationCanvasStore.getState().nodes).toEqual([]) // 写方案不碰画布（2026-10-08 不再自动建分镜表）
    expect(ack).toMatchObject({ status: 'applied', documentId: 'doc-1', storyboardDesignId: expect.any(String) })
    expect((ack as { message: string }).message).toContain('1 个锚')
    expect((ack as { message: string }).message).toContain('2 个镜头')
  })

  it('畸形方案 → throw,不落 store(调用方映射成 tool error 回喂 LLM)', async () => {
    await expect(
      applyCanvasToolCall('propose_storyboard_plan', { title: 't', anchors: [{ id: 'x', kind: 'bad' }], shots: [] }),
    ).rejects.toThrow()
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']).toBeUndefined()
  })

  it('用户正在分镜页看着方案时，Agent 写新方案不把他挪去创作页', async () => {
    useWorkbenchStore.getState().setWorkspaceMode('storyboard')
    await applyCanvasToolCall('propose_storyboard_plan', PLAN, undefined, undefined, 'doc-1')
    expect(useWorkbenchStore.getState().workspaceMode).toBe('storyboard')
  })

  it('规划期间用户切走后不抢回工作区，结果仍落原文稿', async () => {
    useWorkbenchStore.getState().setWorkspaceMode('generation')
    await applyCanvasToolCall('propose_storyboard_plan', PLAN, undefined, undefined, 'doc-1')
    const ws = useWorkbenchStore.getState()
    expect(ws.workspaceMode).toBe('generation')
    expect(ws.storyboardDesignsByDocumentId['doc-1'][0].plan).toEqual({ ...PLAN, profileKey: 'genre.free-form' })
  })

  it('全新拆镜不会覆盖当前已确认的分镜设计', async () => {
    const first = await applyCanvasToolCall('propose_storyboard_plan', PLAN, undefined, undefined, 'doc-1')
    const firstId = (first as { storyboardDesignId: string }).storyboardDesignId
    useWorkbenchStore.getState().commitStoryboardPlan('doc-1', firstId)

    const nextPlan = { ...PLAN, title: '另一版' }
    const result = await applyCanvasToolCall('propose_storyboard_plan', nextPlan, undefined, undefined, 'doc-1')
    const ws = useWorkbenchStore.getState()

    expect(result).toMatchObject({ status: 'applied', storyboardDesignId: expect.any(String) })
    expect((result as { storyboardDesignId: string }).storyboardDesignId).not.toBe(firstId)
    expect(ws.storyboardDesignsByDocumentId['doc-1']).toHaveLength(2)
    expect(ws.storyboardDesignsByDocumentId['doc-1'].find((design) => design.id === firstId)?.committed).toBe(true)
  })

  it('生成期间原稿被删除时不留下孤儿分镜', async () => {
    useWorkbenchStore.getState().addWorkbenchDocument()
    const deletedDocumentId = useWorkbenchStore.getState().activeDocumentId
    useWorkbenchStore.getState().deleteWorkbenchDocument(deletedDocumentId)

    const result = await applyCanvasToolCall('propose_storyboard_plan', PLAN, undefined, undefined, deletedDocumentId)

    expect(result).toMatchObject({ status: 'obsolete', documentId: deletedDocumentId })
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId[deletedDocumentId]).toBeUndefined()
  })

  it('新建方案跟随当前项目非默认画幅（9:16）', async () => {
    useWorkbenchStore.getState().setCompositionAspect('9:16')
    await applyCanvasToolCall('propose_storyboard_plan', PLAN, undefined, undefined, 'doc-1')
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']?.[0]?.plan.aspectRatio).toBe('9:16')
  })

  it('显式指定 aspectRatio 或带片种模板时不被项目画幅覆盖', async () => {
    await applyCanvasToolCall('propose_storyboard_plan', { ...PLAN, aspectRatio: '9:16' }, undefined, undefined, 'doc-1')
    await applyCanvasToolCall('propose_storyboard_plan', { ...PLAN, title: '短剧', profileKey: 'genre.short-drama' }, undefined, undefined, 'doc-1')
    const list = useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']
    expect(list[0].plan.aspectRatio).toBe('9:16')
    expect(list[1].plan.aspectRatio).toBeUndefined()
    expect(list[1].plan.profileKey).toBe('genre.short-drama')
  })

  it('更新已有方案（传 storyboardId）不回填项目画幅', async () => {
    const existing = useWorkbenchStore.getState().setStoryboardPlan(PLAN, 'doc-1')!
    useWorkbenchStore.getState().setCompositionAspect('9:16')
    await applyCanvasToolCall('propose_storyboard_plan', { ...PLAN, title: '改后' }, undefined, undefined, 'doc-1', existing.id)
    const updated = useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1'].find(item => item.id === existing.id)
    expect(updated?.plan.title).toBe('改后')
    expect(updated?.plan.aspectRatio).toBeUndefined()
  })
})

// S4 运镜参考解析器：容错提取，非法/缺省由 builder 兜默认（与 parseStagingSpec 同例）。
describe('parseCameraMoveSpec — 容错解析运镜参数', () => {
  it('完整参数原样落 spec', () => {
    expect(parseCameraMoveSpec({ move: 'orbit_left', speed: 'slow', shot: 'wide', subjectPose: 'walk' })).toEqual({
      move: 'orbit_left',
      speed: 'slow',
      shot: 'wide',
      subjectPose: 'walk',
      customMove: undefined,
    })
  })

  it('缺 move/customMove → 全 undefined（执行器据此判 词表内/外/缺一）', () => {
    expect(parseCameraMoveSpec({})).toEqual({
      move: undefined,
      speed: undefined,
      shot: undefined,
      subjectPose: undefined,
      customMove: undefined,
    })
  })

  it('词表外逃生口：customMove 原样落，move 仍可空（不硬塞 enum）', () => {
    expect(parseCameraMoveSpec({ customMove: '希区柯克式眩晕变焦' })).toEqual({
      move: undefined,
      speed: undefined,
      shot: undefined,
      subjectPose: undefined,
      customMove: '希区柯克式眩晕变焦',
    })
  })

  it('customMove 会清掉模型从上一轮残留的 move enum', () => {
    expect(parseCameraMoveSpec({ move: 'push_in', customMove: '快速甩镜到窗外街景' })).toMatchObject({
      move: undefined,
      customMove: '快速甩镜到窗外街景',
    })
  })

  it('空串/非串值按缺省处理，不抛', () => {
    expect(parseCameraMoveSpec({ move: '   ', speed: 42 as unknown as string })).toEqual({
      move: undefined,
      speed: undefined,
      shot: undefined,
      subjectPose: undefined,
      customMove: undefined,
    })
  })

  it('灰模布景字段：sceneTemplate + props 与站位同解析（共享 parseSceneBackdrop）', () => {
    const spec = parseCameraMoveSpec({
      move: 'push_in',
      sceneTemplate: 'street',
      props: [{ kind: 'car', position: [2, 1], rotationY: 30 }, { kind: 'tree' }],
    })
    expect(spec.sceneTemplate).toBe('street')
    expect(spec.props).toEqual([
      { kind: 'car', position: [2, 1], rotationY: 30, scale: undefined },
      { kind: 'tree', position: undefined, rotationY: undefined, scale: undefined },
    ])
  })

  it('无布景字段 → sceneTemplate/props 均 undefined（老行为）', () => {
    const spec = parseCameraMoveSpec({ move: 'orbit_left' })
    expect(spec.sceneTemplate).toBeUndefined()
    expect(spec.props).toBeUndefined()
  })
})

// T2 站位解析器：新增布景字段（sceneTemplate/props）容错提取。
describe('parseStagingSpec — 灰模布景字段', () => {
  it('sceneTemplate + props（含位置/朝向/缩放）原样落 spec', () => {
    const spec = parseStagingSpec({
      characters: [{ pose: 'standing' }],
      sceneTemplate: 'street',
      props: [{ kind: 'car', position: [3, -1], rotationY: 90, scale: 1.2 }, { kind: 'tree' }],
    })
    expect(spec.sceneTemplate).toBe('street')
    expect(spec.props).toEqual([
      { kind: 'car', position: [3, -1], rotationY: 90, scale: 1.2 },
      { kind: 'tree', position: undefined, rotationY: undefined, scale: undefined },
    ])
  })

  it('无布景字段 → sceneTemplate/props 均 undefined（老行为不变）', () => {
    const spec = parseStagingSpec({ characters: [{ pose: 'standing' }] })
    expect(spec.sceneTemplate).toBeUndefined()
    expect(spec.props).toBeUndefined()
  })

  it('props 缺 kind / 位置非法 → 丢该件 / 位置置空，不抛', () => {
    const spec = parseStagingSpec({
      characters: [{}],
      props: [{ rotationY: 10 }, { kind: 'wall', position: [1] }],
    })
    expect(spec.props).toEqual([{ kind: 'wall', position: undefined, rotationY: undefined, scale: undefined }])
  })
})

// S4 执行分支：建 director 节点 + 打 cameraMoveAutoCapture 标志（targetNodeId/fps/frameCount/move），不渲染。
describe('applyCanvasToolCall create_camera_move 执行', () => {
  beforeEach(() => {
    resetCanvas()
    resetClientIdRegistry()
  })

  it('建 director 节点，标志含解析出的真实 targetNodeId + frameCount=duration*12', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'v1', kind: 'video', title: '镜头 1', prompt: 'p' }],
    })) as { clientIdToNodeId: Record<string, string> }
    const targetId = created.clientIdToNodeId.v1

    const res = (await applyCanvasToolCall('create_camera_move', {
      shotClientId: 'v1',
      move: 'push_in',
      speed: 'fast', // 3s × 24fps = 72 帧（Seedance 要求 ≥23.8fps）
    })) as { cameraMoveNodeId: string; targetNodeId: string | null }

    expect(res.targetNodeId).toBe(targetId)
    const director = useGenerationCanvasStore.getState().nodes.find((n) => n.id === res.cameraMoveNodeId)
    expect(director?.kind).toBe('director')
    const flag = director?.meta?.cameraMoveAutoCapture as Record<string, unknown> | undefined
    expect(flag).toMatchObject({ targetNodeId: targetId, fps: 24, frameCount: 72, move: 'push_in' })
    expect(director?.meta?.directorProject).toBeTruthy()
  })

  // 词表外逃生口：只给 customMove → 不建 director 节点、不渲，运镜指令追加进目标视频节点 prompt（诚实降级）。
  it('customMove（词表外）→ 不建 director，运镜指令追加进视频节点 prompt + 打幂等标志', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'v9', kind: 'video', title: '镜头 1', prompt: '女孩站在窗边的特写' }],
    })) as { clientIdToNodeId: Record<string, string> }
    const targetId = created.clientIdToNodeId.v9

    const res = (await applyCanvasToolCall('create_camera_move', {
      shotClientId: 'v9',
      customMove: '快速甩镜到窗外街景（whip pan）',
    })) as { cameraMoveNodeId: string | null; targetNodeId: string | null; degraded?: boolean }

    expect(res.cameraMoveNodeId).toBeNull() // 不渲、不建 director 节点
    expect(res.degraded).toBe(true)
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.filter((n) => n.kind === 'director')).toHaveLength(0)
    const target = state.nodes.find((n) => n.id === targetId)
    expect(target?.prompt).toContain('快速甩镜')
    expect(target?.prompt).toContain('女孩站在窗边的特写') // 不覆盖原 prompt，追加
    expect((target?.meta as Record<string, unknown>)?.cameraMovePromptApplied).toBe('快速甩镜到窗外街景（whip pan）')

    // 幂等：同指令再来一次不重复追加
    await applyCanvasToolCall('create_camera_move', {
      shotClientId: 'v9',
      customMove: '快速甩镜到窗外街景（whip pan）',
    })
    const after = useGenerationCanvasStore.getState().nodes.find((n) => n.id === targetId)
    expect(((after?.prompt ?? '').match(/快速甩镜/g) || []).length).toBe(1)
  })

  it('move 与 customMove 都缺 → 抛错（不静默兜 push_in 硬塞运镜）', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'v8', kind: 'video', title: '镜头', prompt: 'p' }],
    })) as { clientIdToNodeId: Record<string, string> }
    void created
    await expect(applyCanvasToolCall('create_camera_move', { shotClientId: 'v8' })).rejects.toThrow(/create_camera_move requires .*move or .*customMove/)
  })

  it('move 与 customMove 同时存在 → customMove 优先，不执行残留 enum', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'v10', kind: 'video', title: '镜头', prompt: 'p' }],
    })) as { clientIdToNodeId: Record<string, string> }
    const result = (await applyCanvasToolCall('create_camera_move', {
      shotClientId: 'v10',
      move: 'push_in',
      customMove: '快速甩镜',
    })) as { cameraMoveNodeId: string | null; degraded?: boolean }

    expect(result).toMatchObject({ cameraMoveNodeId: null, degraded: true })
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.filter((node) => node.kind === 'director')).toHaveLength(0)
    expect(state.nodes.find((node) => node.id === created.clientIdToNodeId.v10)?.prompt).toContain('快速甩镜')
  })
})

// 词表外逃生口（站位）：只给 customBlocking → 不建 director、不渲，构图指令追加进目标关键帧节点 prompt。
describe('applyCanvasToolCall create_staging_reference customBlocking 降级', () => {
  beforeEach(() => {
    resetCanvas()
    resetClientIdRegistry()
  })

  it('customBlocking（词表外）→ 不建 director，构图指令追加进关键帧节点 prompt', async () => {
    const created = (await applyCanvasToolCall('create_canvas_nodes', {
      nodes: [{ clientId: 'k1', kind: 'image', title: '镜头关键帧', prompt: '雨夜天台' }],
    })) as { clientIdToNodeId: Record<string, string> }
    const targetId = created.clientIdToNodeId.k1

    const res = (await applyCanvasToolCall('create_staging_reference', {
      shotClientId: 'k1',
      customBlocking: '三层人墙的复杂队形，主角越肩构图',
    })) as { stagingNodeId: string | null; targetNodeId: string | null; degraded?: boolean }

    expect(res.stagingNodeId).toBeNull()
    expect(res.degraded).toBe(true)
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.filter((n) => n.kind === 'director')).toHaveLength(0)
    const target = state.nodes.find((n) => n.id === targetId)
    expect(target?.prompt).toContain('三层人墙的复杂队形')
    expect(target?.prompt).toContain('雨夜天台')
    expect((target?.meta as Record<string, unknown>)?.stagingPromptApplied).toBeTruthy()
  })
})

// 2026-10-24 导演台走查 ⑤：回执曾无条件说「并连到镜头作 composition_ref」——目标是只吃文字的模型（工具栏默认图片模型）时，
// 写边总闸拒了这条边，Agent 却照样告诉用户已经接上。现在回执和出图后的写边门问同一个判据（director/agent/stagingAttach.test.ts）。
describe('applyCanvasToolCall create_staging_reference 回执照「接不接得上」说', () => {
  beforeEach(() => {
    resetCanvas()
    resetClientIdRegistry()
  })

  const stage = (shotClientId: string) =>
    applyCanvasToolCall('create_staging_reference', { shotClientId, characters: [{ name: 'A' }, { name: 'B' }], layout: 'facing' }) as Promise<{
      stagingNodeId: string | null
      degraded?: boolean
      message: string
    }>

  it('目标镜头的模型只吃文字 → 照样出站位图，但回执标降级、不说「连到镜头」、给下一步', async () => {
    const target = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: '关键帧', prompt: '雨夜', meta: { archetype: { id: 'z-image-turbo', modeId: 't2i' } } })
    const res = await stage(target.id)
    expect(res.stagingNodeId).toBeTruthy()
    expect(res.degraded).toBe(true)
    expect(res.message).not.toContain('连到镜头作 composition_ref')
    expect(res.message).toContain('不接参考图')
  })

  it('目标镜头的模型能接参考图 → 回执说连到镜头，不标降级', async () => {
    const target = useGenerationCanvasStore.getState().addNode({ kind: 'image', title: '关键帧', prompt: '雨夜', meta: { archetype: { id: 'seedream', modeId: 't2i' } } })
    const res = await stage(target.id)
    expect(res.stagingNodeId).toBeTruthy()
    expect(res.degraded).toBe(false)
    expect(res.message).toContain('并连到镜头作 composition_ref')
  })
})
