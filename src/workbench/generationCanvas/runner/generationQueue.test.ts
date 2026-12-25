import { createTimelineHistory } from '../../history/historyMiddleware'
// 队列外化后的三条不变量（方案 docs/plan/2026-08-02-task-center-queue.md）：
//   ① 取消排队中的条目 = **零 vendor 调用**（这是「取消不产生费用」的唯一凭据，不能靠嘴说）
//   ② 连续失败 3 个 → 队列暂停，剩下的不再提交；「上游连带失败」不该触发误停
//   ③ batchId 不传时行为与接队列前完全一致（退化路径，回滚保险）
//
// 各处 assetUploadConsent:'not-needed'（F16b 起必填）：本文件测的是队列机制，节点都不带本地素材，
// 压根不碰公共临时托管——'not-needed' 就是这批节点的诚实答案，不是为了过类型随手填的占位。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGenerationNodesBatch } from './generationRunController'
import { runGenerationNodesByPlan } from './generationRunWaves'
import { LocalTaskCancelledError } from './localTaskControl'
import { canvasOpenRuns } from '../../api/taskApi'
import { QUEUE_BRAKE_THRESHOLD, useGenerationQueueStore } from './generationQueueStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { setCanvasEventSinkForTests } from '../events/canvasEventEmitter'
import { clearHistory } from '../events/canvasPatchHistory'
import { resetModelHealthMemory } from './modelHealthMemory'
import { planCanvasGenerationScope } from './generationScopeFacts'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { ProjectBinding } from '../../../../electron/shared/projectBinding'

vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
}))

function fakeResult(id: string): GenerationNodeResult {
  return { id, type: 'image', url: `https://example.com/${id}.png`, createdAt: Date.now() } as unknown as GenerationNodeResult
}

function addImageNodes(count: number): string[] {
  const store = useGenerationCanvasStore.getState()
  return Array.from({ length: count }, (_, index) => store.addNode({ kind: 'image', prompt: `镜头 ${index + 1}` }).id)
}

const dependsOn = (source: string, target: string): GenerationCanvasEdge =>
  ({ id: `${source}->${target}`, source, target, mode: 'first_frame' }) as unknown as GenerationCanvasEdge

/** 执行计划只能由共用主人造：给一张图（画布上的节点 + 额外的节点 / 边），按组生成意图规划。 */
function planFor(selection: string[], extra: { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] } = {}) {
  const nodes = [...useGenerationCanvasStore.getState().nodes, ...(extra.nodes ?? [])]
  return planCanvasGenerationScope('group', selection, { nodes, edges: extra.edges ?? [] })
}

/** 想要的波次：后一波的每个节点都依赖前一波的第一个节点。 */
function planOf(waves: string[][]) {
  const edges = waves.slice(1).flatMap((wave, index) => wave.map((target) => dependsOn(waves[index][0], target)))
  const plan = planFor(waves.flat(), { edges })
  expect(plan.waves).toEqual(waves)
  return plan
}

let projectSession: ProjectSessionTestHarness
let projectTarget: ProjectBinding
beforeEach(async () => {
  projectSession = createProjectSessionTestHarness()
  projectTarget = await projectSession.open('project-test')
})
afterEach(() => projectSession.dispose())

describe('生成队列外化', () => {
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    useGenerationQueueStore.setState({ entries: [], batches: {} })
    clearHistory()
    setCanvasEventSinkForTests(() => {})
    resetModelHealthMemory()
  })

  afterEach(() => {
    setCanvasEventSinkForTests(null)
  })

  it('整批一次登记：后续波次的节点立刻可见为「排队中」，不再是 idle', async () => {
    const ids = addImageNodes(4)
    const plan = planOf([[ids[0], ids[1]], [ids[2], ids[3]]])
    let seenQueuedInSecondWave = 0
    await runGenerationNodesByPlan(plan, { target: projectTarget,
      concurrency: 2,
      executor: async () => {
        // 第一波跑的时候，第二波必须已经在队列里挂着「queued」——这正是用户以前看不见的那部分。
        const queued = useGenerationQueueStore.getState().entries.filter((entry) => entry.state === 'queued')
        seenQueuedInSecondWave = Math.max(seenQueuedInSecondWave, queued.length)
        return [fakeResult('ok')] as const
      },
    })
    expect(seenQueuedInSecondWave).toBeGreaterThanOrEqual(2)
  })

  it('不变量①：取消排队中的条目 → 那些节点零 vendor 调用、零扣费', async () => {
    const ids = addImageNodes(6)
    const executed: string[] = []
    const plan = planOf([ids])
    const runPromise = runGenerationNodesByPlan(plan, { target: projectTarget,
      concurrency: 1,
      executor: async (node) => {
        executed.push(node.id)
        // 第一个跑起来后就把剩下的全取消 —— 模拟用户「点错了，赶紧停」。
        if (executed.length === 1) {
          const batchId = useGenerationQueueStore.getState().entries[0]?.batchId
          if (batchId) useGenerationQueueStore.getState().cancelBatchRemaining(batchId)
        }
        return [fakeResult(node.id)] as const
      },
    })
    await runPromise
    // 已提交的那一个跑完；其余 5 个一次都没进 executor（= 零 vendor 调用）。
    expect(executed).toEqual([ids[0]])
    const cancelled = useGenerationQueueStore.getState().entries.filter((entry) => entry.state === 'cancelled')
    expect(cancelled).toHaveLength(5)
  })

  describe('没出结果、也不是失败的：各说各的，接在后面的一路等着', () => {
    /** a → b → c 一条线，另有一张 d 谁也不等。 */
    const chain = () => {
      const [a, b, c, d] = addImageNodes(4)
      return { a, b, c, d, plan: planFor([a, b, c, d], { edges: [dependsOn(a, b), dependsOn(b, c)] }) }
    }
    const statusOf = (id: string) => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)?.status ?? 'idle'

    it('停掉 a：a 算停了，b、c 一次都没发、留在空闲，d 照出；没有一个记成失败', async () => {
      const { a, b, c, d, plan } = chain()
      const sent: string[] = []
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, executor: async (node) => {
        sent.push(node.id)
        if (node.id === a) throw new LocalTaskCancelledError()
        return [fakeResult(node.id)] as const
      } })
      expect(sent.sort()).toEqual([a, d].sort())
      expect(result.failures).toEqual([])
      expect(result.successes.map((entry) => entry.nodeId)).toEqual([d])
      expect(result.skipped).toEqual([{ nodeId: a, because: 'stopped' }, { nodeId: b, because: 'upstream' }, { nodeId: c, because: 'upstream' }])
      expect([a, b, c].map(statusOf)).toEqual(['idle', 'idle', 'idle'])
    })

    it('a 上一次还在跑：这次跳过，b、c 都等着（不是只管到 b）', async () => {
      const { a, b, c, d, plan } = chain()
      vi.mocked(canvasOpenRuns).mockImplementation(async (input) => input.nodeId === a
        ? [{ nodeId: a, runId: 'canvas-a', runRecordId: 'open', startedAt: 1, reason: 'in_flight', hasTaskId: true }] : [])
      const sent: string[] = []
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, executor: async (node) => { sent.push(node.id); return [fakeResult(node.id)] as const } })
      vi.mocked(canvasOpenRuns).mockImplementation(async () => [])
      expect(sent).toEqual([d])
      expect(result.skipped).toEqual([{ nodeId: a, because: 'already-running' }, { nodeId: b, because: 'upstream' }, { nodeId: c, because: 'upstream' }])
    })

    it('排队时去掉 a：接在 a 后面的不许没有 a 就发出去', async () => {
      const [first, a] = addImageNodes(2)
      const [b] = addImageNodes(1)
      const plan = planFor([first, a, b], { edges: [dependsOn(a, b)] })
      const sent: string[] = []
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, concurrency: 1, executor: async (node) => {
        sent.push(node.id)
        const queue = useGenerationQueueStore.getState()
        queue.cancelEntry(queue.entries[0]!.batchId, a)
        return [fakeResult(node.id)] as const
      } })
      expect(sent).toEqual([first])
      expect(result.skipped).toEqual([{ nodeId: a, because: 'stopped' }, { nodeId: b, because: 'upstream' }])
    })

    it('文字写完了、原文这段时间改过没替换：不算失败，也不说成停了', async () => {
      const store = useGenerationCanvasStore.getState()
      const text = store.addNode({ kind: 'text', prompt: '' }).id
      const body = (words: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
      store.writeNodeBody(text, body('原文'))
      store.updateNode(text, { meta: { textGenMode: 'replace' } })
      const result = await runGenerationNodesByPlan(planFor([text]), { target: projectTarget, executor: async (_node, context) => {
        context.onTextDelta?.('新的')
        store.writeNodeBody(text, body('原文改过'))
        return [{ id: 'r', type: 'text', text: '新的', createdAt: 1 }] as const
      } })
      expect({ failures: result.failures, successes: result.successes, skipped: result.skipped }).toEqual({ failures: [], successes: [], skipped: [{ nodeId: text, because: 'text-kept' }] })
    })

    it('文字写失败：只有它算失败，等着用这段字的图一次都没发、再往后的也算没生成', async () => {
      const store = useGenerationCanvasStore.getState()
      const text = store.addNode({ kind: 'text', prompt: '写长一点' }).id
      const [fed, after] = addImageNodes(2)
      const words = { ...dependsOn(text, fed), mode: 'reference' } as GenerationCanvasEdge
      const sent: string[] = []
      const run = (edges: GenerationCanvasEdge[]) => runGenerationNodesByPlan(planFor([text, fed, after], { edges }), { target: projectTarget, executor: async (node) => {
        sent.push(node.id)
        if (node.id === text) throw new Error('offline')
        return [fakeResult(node.id)] as const
      } })
      const result = await run([words, dependsOn(fed, after)])
      expect(sent).toEqual([text])
      expect(result.failures.map((entry) => entry.nodeId)).toEqual([text])
      expect(result.skipped).toEqual([{ nodeId: fed, because: 'upstream' }, { nodeId: after, because: 'upstream' }])
      expect([fed, after].map((id) => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)?.status ?? 'idle')).toEqual(['idle', 'idle'])
    })

    it('点「全部取消」：剩下的一张不漏都算停了，每张只算一次', async () => {
      const ids = addImageNodes(6)
      const result = await runGenerationNodesByPlan(planOf([ids]), { target: projectTarget, concurrency: 3, executor: async (node) => {
        const queue = useGenerationQueueStore.getState()
        queue.cancelBatchRemaining(queue.entries[0]!.batchId)
        return [fakeResult(node.id)] as const
      } })
      expect([...result.successes, ...result.skipped].map((entry) => entry.nodeId).sort()).toEqual([...ids].sort())
      expect(result.skipped.every((entry) => entry.because === 'stopped')).toBe(true)
      expect(result.skipped.length).toBeGreaterThan(0)
    })
  })

  it('不变量②：连续失败达阈值 → 队列暂停挂起，用户选「全部取消」才收工，剩下的一次都没提交', async () => {
    const ids = addImageNodes(8)
    let attempts = 0
    const plan = planOf([ids])
    const runPromise = runGenerationNodesByPlan(plan, { target: projectTarget,
      concurrency: 1,
      executor: async () => {
        attempts += 1
        // 模拟上游整体挂掉（apimart Imagen 404 那种必死场景）。
        throw new Error('上游模型不可用')
      },
    })
    // 刹车后 worker 会一直挂着等人拿主意（这正是「暂停并问我」的语义）——这里替用户点「全部取消」。
    await vi.waitFor(() => {
      const batch = Object.values(useGenerationQueueStore.getState().batches)[0]
      expect(batch?.paused).toBe(true)
    })
    const batchId = Object.values(useGenerationQueueStore.getState().batches)[0]?.id as string
    useGenerationQueueStore.getState().cancelBatchRemaining(batchId)
    await runPromise
    // 刹车前最多跑 QUEUE_BRAKE_THRESHOLD 个，绝不会把 8 个全烧完。
    expect(attempts).toBe(QUEUE_BRAKE_THRESHOLD)
    expect(useGenerationQueueStore.getState().entries.filter((entry) => entry.state === 'cancelled')).toHaveLength(
      ids.length - QUEUE_BRAKE_THRESHOLD,
    )
  })

  it('不变量②补充：上游连带失败不算进刹车（否则一个上游挂掉会误停整条队列）', () => {
    const store = useGenerationQueueStore.getState()
    const batchId = store.enqueueBatch([['a', 'b', 'c', 'd']], 'project-test')
    for (const nodeId of ['a', 'b', 'c']) {
      useGenerationQueueStore.getState().markSettled(batchId, nodeId, 'error', { countsTowardBrake: false })
    }
    expect(useGenerationQueueStore.getState().batches[batchId]?.paused).toBe(false)
  })

  it('批量成功后回填时间轴：引用该节点的 clip 换成新产物 URL（对齐单发路径）', async () => {
    const [id] = addImageNodes(1)
    const staleClip = {
      id: 'c-batch-1', type: 'image', sourceNodeId: id, label: id, url: 'https://example.com/old.png',
      startFrame: 0, endFrame: 90, frameCount: 90,
    }
    // 生成模块树内不许直写 addTimelineClipAtFrame（adoption-bridge 铁律）——测试种子用 setState 直置。
    useWorkbenchStore.setState({
      timeline: loadTimeline({ tracks: [{ id: 'imageTrack', type: 'image', clips: [staleClip] }] }).timeline,
      timelineHistory: createTimelineHistory(),
    })

    const result = await runGenerationNodesBatch([id], { target: projectTarget,
      concurrency: 1,
      executor: async () => [fakeResult(id)] as const,
    })

    expect(result.successes).toHaveLength(1)
    const clip = useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === 'c-batch-1')
    // 修复前：批量路径不回填，时间轴 clip 仍指旧 URL。
    expect(clip?.url).toBe(`https://example.com/${id}.png`)
  })

  it('不变量③：不传 batchId 时行为不变（退化路径 = 回滚保险）', async () => {
    const ids = addImageNodes(3)
    const executed: string[] = []
    const result = await runGenerationNodesBatch(ids, { target: projectTarget,
      concurrency: 3,
      executor: async (node) => {
        executed.push(node.id)
        return [fakeResult(node.id)] as const
      },
    })
    expect(executed).toHaveLength(3)
    expect(result.successes).toHaveLength(3)
  })

  it('一个成功即清零连续失败计数（偶发失败不该攒成刹车）', () => {
    const store = useGenerationQueueStore.getState()
    const batchId = store.enqueueBatch([['a', 'b', 'c', 'd', 'e']], 'project-test')
    useGenerationQueueStore.getState().markSettled(batchId, 'a', 'error')
    useGenerationQueueStore.getState().markSettled(batchId, 'b', 'error')
    useGenerationQueueStore.getState().markSettled(batchId, 'c', 'success')
    useGenerationQueueStore.getState().markSettled(batchId, 'd', 'error')
    expect(useGenerationQueueStore.getState().batches[batchId]?.paused).toBe(false)
    expect(useGenerationQueueStore.getState().batches[batchId]?.consecutiveFailures).toBe(1)
  })

  // F15：等待态不许穿红衣——unfrozen-anchor / missing-upstream 是「在等前置」，不是失败。
  describe('blocked 分「等待」与「失败」两桶', () => {
    it('unfrozen-anchor 被拦的镜头 → 留 idle（不画红错误卡）、不进 failures', async () => {
      const [shotId] = addImageNodes(1)
      const anchor = { id: 'anchor-store', kind: 'character', title: '便利店', position: { x: 0, y: 0 }, meta: { referenceSheet: true }, result: fakeResult('anchor') } as unknown as GenerationCanvasNode
      const plan = planFor([shotId], { nodes: [anchor], edges: [dependsOn(anchor.id, shotId)] })
      expect(plan.blocked).toMatchObject([{ nodeId: shotId, reason: 'unfrozen-anchor' }])
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, executor: async () => [fakeResult('x')] as const })
      const node = useGenerationCanvasStore.getState().nodes.find((n) => n.id === shotId)
      expect(node?.status ?? 'idle').toBe('idle') // 不是 'error'——等待态去红
      expect(node?.error).toBeFalsy()
      expect(result.failures.map((f) => f.nodeId)).not.toContain(shotId) // 不进「重试失败」
    })

    it('missing-upstream 同样走等待桶（留 idle，不进 failures）', async () => {
      const [shotId] = addImageNodes(1)
      const upstream = { id: 'upstream', kind: 'image', title: '前置镜', position: { x: 0, y: 0 } } as unknown as GenerationCanvasNode
      const plan = planFor([shotId], { nodes: [upstream], edges: [dependsOn(upstream.id, shotId)] })
      expect(plan.blocked).toMatchObject([{ nodeId: shotId, reason: 'missing-upstream' }])
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, executor: async () => [fakeResult('x')] as const })
      const node = useGenerationCanvasStore.getState().nodes.find((n) => n.id === shotId)
      expect(node?.status ?? 'idle').toBe('idle')
      expect(result.failures.map((f) => f.nodeId)).not.toContain(shotId)
    })

    it('cycle（结构错误）仍走失败桶（红 error + 进 failures，可单独处理）', async () => {
      const [shotId] = addImageNodes(1)
      const plan = planFor([shotId], { edges: [dependsOn(shotId, shotId)] })
      expect(plan.blocked).toMatchObject([{ nodeId: shotId, reason: 'cycle' }])
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, executor: async () => [fakeResult('x')] as const })
      const node = useGenerationCanvasStore.getState().nodes.find((n) => n.id === shotId)
      expect(node?.status).toBe('error')
      expect(result.failures.map((f) => f.nodeId)).toContain(shotId)
    })
  })
})
