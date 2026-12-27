import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import { en, zhCN } from '../../../i18n/resources'
import { createTimelineHistory } from '../../history/historyMiddleware'
// 队列外化后的三条不变量（方案 docs/plan/2026-08-02-task-center-queue.md）：
//   ① 取消排队中的条目 = **零 vendor 调用**（这是「取消不产生费用」的唯一凭据，不能靠嘴说）
//   ② 连续失败 3 个 → 队列暂停，剩下的不再提交；「上游连带失败」不该触发误停
//   ③ batchId 不传时行为与接队列前完全一致（退化路径，回滚保险）
//
// 各处 assetUploadConsent:'not-needed'（F16b 起必填）：本文件测的是队列机制，节点都不带本地素材，
// 压根不碰公共临时托管——'not-needed' 就是这批节点的诚实答案，不是为了过类型随手填的占位。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGenerationNode, runGenerationNodesBatch, type RunGenerationNodeOptions } from './generationRunController'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import { buildAgentModelEntries } from '../agent/availableModels'
import { buildModelEntryIndex, buildPlannedNodeMeta } from '../../../../electron/shared/canvas/plannedNodeMeta'
import { readNodeAspectRatio } from '../nodes/aspectRatio'
import { captureApprovedGenerationInputs } from './runProjectDelivery'
import { generationEditEffects } from './generationEditEffects'
import { createStoryboardActionGuard } from '../../creation/storyboard/exec/storyboardActionGuard'
import type { StoryboardPlan } from '../agent/storyboardPlan'
import { applyPlanEdit } from '../agent/storyboardPlanEdits'
import { storyboardRows } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import { SAVED_STORYBOARD_ROWS, summarizeDraftedShotsForModel } from '../../../../electron/shared/agentLane/draftCanvasLanding'
import { runGenerationNodesByPlan } from './generationRunWaves'
import { projectConnectedTextInputs } from './connectedTextPrompt'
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
import { consentsForTest } from './approvedCanvasRequestTestUtils'

vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []),
  withdrawCanvasShots: vi.fn(async () => {}),
  releaseCanvasShotRun: vi.fn(async () => {}),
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

  // 真队列、真派发前核对。只把执行器和主进程出价换成不会联网的替身。
  const state = useGenerationCanvasStore.getState
  function edit(id: string, patch: Partial<GenerationCanvasNode>) {
    const before = state()
    before.updateNode(id, patch)
    const nodes = [{ nodeId: id, shotId: 's3' }]
    const editEffects = generationEditEffects(projectTarget.projectId, nodes, before)
    const receipt = summarizeDraftedShotsForModel({
      operationId: 'story', canvasLanding: { state: 'placed', shotCount: 1, nodes, editEffects },
    })
    return { effects: editEffects.map(item => item.effect), receipt }
  }

  for (const entry of ['batch', 'card'] as const) {
    it.each(['change', 'title', 'restore'] as const)('改稿 %s：排队中的第 3 镜和实际提交一致（' + entry + '）', async kind => {
      const [first, next, third] = addImageNodes(3)
      const ids = [first, next, third]
      const edits: ReturnType<typeof edit>[] = []
      const calls: string[] = []
      const firstNode = () => JSON.stringify(state().nodes.find(node => node.id === first))
      let untouched = ''
      const result = await runGenerationNodesByPlan(planOf([[first], [next], [third]]), {
        target: projectTarget, concurrency: 1, assertApprovedInputs: captureApprovedGenerationInputs(ids),
        ...(entry === 'card' ? { canvasConsents: consentsForTest(Object.fromEntries(ids.map(id => [id, 'paid-' + id]))) } : {}),
        executor: async node => {
          if (node.id === next) {
            untouched = firstNode()
            edits.push(edit(third, kind === 'title' ? { title: 'Close' } : { prompt: 'Close-up' }))
            if (kind === 'restore') edits.push(edit(third, { prompt: '镜头 3' }))
          }
          if (node.id === third) calls.push(node.prompt ?? '')
          return [fakeResult(node.id)]
        },
      })
      expect(result.failures.map(f => f.nodeId)).toEqual(kind === 'change' ? [third] : [])
      expect(calls).toEqual(kind === 'change' ? [] : ['镜头 3'])
      expect(untouched).toContain(first + '.png')
      expect(firstNode()).toBe(untouched)
      expect(edits[0]?.effects).toEqual(kind === 'title' ? [] : ['withheld'])
      if (kind === 'title') expect(edits[0].receipt).not.toContain('not charged')
      else expect(edits[0].receipt).toContain('will not be sent. It was not charged')
      if (kind === 'restore') {
        expect(edits[1].effects).toEqual(['restored'])
        expect(edits[1].receipt).toContain('will be charged when sent')
      }
    })
  }

  for (const entry of ['batch', 'card', 'single'] as const) {
    it.each(['before', 'during'] as const)('核对之后改稿 %s：仍只发旧内容，结果回来（' + entry + '）', async when => {
      const [id] = addImageNodes(1)
      const calls: string[] = []
      const receipts: ReturnType<typeof edit>[] = []
      const change = () => receipts.push(edit(id, { prompt: 'Close-up' }))
      const options: RunGenerationNodeOptions = {
        target: projectTarget, assertApprovedInputs: captureApprovedGenerationInputs([id]),
        executor: async (node, context) => {
          if (when === 'before') change()
          await Promise.resolve()
          calls.push(node.prompt ?? '')
          if (when === 'during') {
            context.onProgress?.({ taskId: 'fixture-task' })
            change()
          }
          return [fakeResult(id)]
        },
      }
      if (entry === 'single') await runGenerationNode(id, { ...options, ledger: 'run' })
      else await runGenerationNodesByPlan(planOf([[id]]), {
        ...options, ...(entry === 'card' ? { canvasConsents: consentsForTest({ [id]: 'paid-' + id }) } : {}),
      })
      expect(calls).toEqual(['镜头 1'])
      expect(receipts[0]?.effects).toEqual(['running'])
      expect(receipts[0].receipt).toContain('already in progress')
      expect(receipts[0].receipt).not.toContain('not charged')
      expect(state().nodes.find(n => n.id === id)).toMatchObject({ prompt: 'Close-up', result: { id } })
    })
  }

  describe('首帧重出时改视频', () => {
    afterEach(resetCatalogStoreForTests)
    it.each(['title', 'prompt', 'after-square'] as const)('%s：上游在跑与已批准画幅变化，不能代替内容判断', async when => {
      const modelKey = 'viduq3'
      const options = toCatalogModelOptions([{
        modelKey, vendorKey: 'apimart', labelZh: 'Vidu Q3', kind: 'video', enabled: true, published: true,
        publishedModes: ['image_to_video'], availability: { usable: true },
      }] as Parameters<typeof toCatalogModelOptions>[0])
      seedModelCatalogForTests({
        ok: true, counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
        byKind: [], issues: [],
      } as Parameters<typeof seedModelCatalogForTests>[0], [{ kind: 'video', requiredMode: 'image_to_video', options }])
      const meta = buildPlannedNodeMeta({ modelKey, vendor: 'apimart', params: {} }, buildModelEntryIndex(buildAgentModelEntries(options), ['apimart']))
      const [frame, probe] = addImageNodes(2)
      state().addNodeResult(frame, fakeResult('original'), { width: 1280, height: 720 })
      const shot = state().addNode({ kind: 'video', prompt: 'Medium', meta }).id
      state().restoreSnapshot({ nodes: state().nodes, edges: [dependsOn(frame, shot)], groups: [] })
      const ids = [frame, probe, shot]
      const find = () => state().nodes.find(n => n.id === shot)!
      const initial = readNodeAspectRatio(find())
      const reports: ReturnType<typeof edit>[] = []
      const calls: string[] = []
      // 手工重新勾选出过图的首帧。整组默认不勾选已经出过的镜头。
      const plan = planCanvasGenerationScope('hand-over', ids, {
        nodes: state().nodes, edges: [...state().edges, dependsOn(frame, probe), dependsOn(probe, shot)],
      })
      expect(plan.waves).toEqual([[frame], [probe], [shot]])
      const result = await runGenerationNodesByPlan(plan, {
        target: projectTarget, concurrency: 1, assertApprovedInputs: captureApprovedGenerationInputs(ids),
        executor: async (node, context) => {
          if (node.id === frame) {
            context.onMediaDimensions?.({ width: 720, height: 720 })
            if (when !== 'after-square') reports.push(edit(shot, when === 'prompt' ? { prompt: 'Close-up' } : { title: 'Title' }))
          }
          if (node.id === probe && when === 'after-square') reports.push(edit(shot, { title: 'Title' }))
          if (node.id === shot) calls.push(node.prompt ?? '')
          return [fakeResult(node.id)]
        },
      })
      expect(result.failures.map(f => [f.nodeId, f.error.message])).toEqual(when === 'prompt' ? [[shot, 'generation_input_changed']] : [])
      expect(calls).toEqual(when === 'prompt' ? [] : ['Medium'])
      expect(initial).toBeCloseTo(16 / 9)
      expect(readNodeAspectRatio(find())).toBeCloseTo(1)
      expect(reports[0]?.effects).toEqual(when === 'prompt' ? ['withheld'] : [])
      expect(reports[0]?.receipt?.includes('not charged')).toBe(when === 'prompt')
    })
  })

  it('文稿里整批改时长：第二镜在出，第三镜在排，逐镜回执与派发结果相同', async () => {
    const ids = Array.from({ length: 3 }, () => state().addNode({ kind: 'video', prompt: 'Medium' }).id)
    const bindings = ids.map((nodeId, n) => ({ shotId: 's' + (n + 1), nodeId }))
    const original: StoryboardPlan = {
      title: 'Draft', anchors: [],
      shots: bindings.map(({ shotId, nodeId }, i) => {
        state().updateNode(nodeId, { meta: { shotId, storyboardDesignId: 'design' } })
        return { index: i + 1, shotId, shotKind: 'video', anchorIds: [], prompt: 'Medium', durationSec: 2 }
      }),
    }
    let current = original
    const shotIds = bindings.map(b => b.shotId)
    const guard = createStoryboardActionGuard({ plan: original, designId: 'design', shotIds, readPlan: async () => current, editPlan: edit => (current = applyPlanEdit(current, edit)) })
    const sent: string[] = []
    let receipt = ''
    const result = await runGenerationNodesByPlan(planOf(ids.map(id => [id])), {
      target: projectTarget, concurrency: 1, assertAuthorCurrent: guard.assertAuthorCurrent,
      executor: async node => {
        sent.push(node.id)
        if (node.id === ids[1]) {
          current = { ...original, shots: original.shots.map(shot => ({ ...shot, durationSec: 5 })) }
          const editEffects = generationEditEffects(projectTarget.projectId, bindings, state(), { before: original, after: current })
          const saved = storyboardRows(current, shotIds).map(row => row.saved)
          receipt = summarizeDraftedShotsForModel({ storyboardSaved: { [SAVED_STORYBOARD_ROWS]: saved, editEffects } }) ?? ''
        }
        return [{ id: node.id, type: 'video', url: 'https://example.com/video.mp4', createdAt: Date.now() }]
      },
    })
    expect(sent).toEqual(ids.slice(0, 2))
    expect(result.failures.map(f => [f.nodeId, f.error.message])).toEqual([[ids[2], 'storyboard_content_conflict']])
    expect(receipt.match(/durationSec: 5/g)).toHaveLength(3)
    expect(receipt).toContain('s2 (' + ids[1] + '): Generation is already in progress')
    expect(receipt).toContain('s3 (' + ids[2] + '): The queued request no longer matches and will not be sent. It was not charged.')
    expect(receipt).not.toContain('s1 (' + ids[0] + '):')
    expect(state().nodes.find(n => n.id === ids[1])?.result?.id).toBe(ids[1])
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

  it.each(['error', 'stopped'] as const)('取消剩余后旧上游迟到 %s，不结掉下一次单发', async ending => {
    const [a, b] = addImageNodes(2)
    const sent: string[] = []
    const reported: string[] = []
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const old = runGenerationNodesByPlan(planOf([[a], [b]]), {
      target: projectTarget,
      onNodeResult: event => { reported.push(event.nodeId) },
      executor: async node => {
        sent.push(node.id)
        await gate
        if (ending === 'stopped') throw new LocalTaskCancelledError()
        throw new Error('old upstream failed')
      },
    })
    const current = () => state().nodes.find(node => node.id === b)!
    try {
      await vi.waitFor(() => expect(sent).toEqual([a]))
      const queue = useGenerationQueueStore.getState()
      const batchId = queue.entries.find(entry => entry.nodeId === b)!.batchId
      expect(queue.cancelBatchRemaining(batchId)).toBe(1)
      await runGenerationNode(b, {
        target: projectTarget, ledger: 'run',
        executor: async (_node, context) => {
          context.onProgress?.({ taskId: 'fresh-task' })
          const runId = current().runs?.[0]?.id
          expect(runId).toBeTruthy()
          expect(current().runs?.[0]).toMatchObject({ status: 'running', taskId: 'fresh-task' })
          release()
          await old
          expect(current().runs?.[0]).toMatchObject({ id: runId, status: 'running', taskId: 'fresh-task' })
          expect(current().status).toBe('running')
          return [fakeResult('fresh-image')]
        },
      })
      const result = await old
      expect(current()).toMatchObject({ status: 'success', result: { id: 'fresh-image' } })
      expect(sent).toEqual([a])
      expect(reported).toEqual([a])
      expect(result.failures.map(item => item.nodeId)).toEqual(ending === 'error' ? [a] : [])
      expect(result.skipped.filter(item => item.nodeId === b)).toEqual([{ nodeId: b, because: 'stopped' }])
    } finally {
      release()
      await old
    }
  })

  it('未取消的依赖仍报告上游失败', async () => {
    const [a, b] = addImageNodes(2)
    const sent: string[] = []
    const result = await runGenerationNodesByPlan(planOf([[a], [b]]), {
      target: projectTarget,
      executor: async node => { sent.push(node.id); throw new Error('upstream failed') },
    })
    expect(sent).toEqual([a])
    expect(result.failures.map(item => item.nodeId)).toEqual([a, b])
    expect(state().nodes.find(node => node.id === b)?.status).toBe('error')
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

    it.each(['in_flight', 'unretrieved'] as const)('a %s：这次跳过，b、c 都等着（不是只管到 b）', async reason => {
      const { a, b, c, d, plan } = chain()
      vi.mocked(canvasOpenRuns).mockImplementation(async (input) => input.nodeId === a
        ? [{ nodeId: a, runId: 'canvas-a', runRecordId: 'open', startedAt: 1, jobId: 'paid', reason, hasTaskId: true }] : [])
      const sent: string[] = []
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, executor: async (node) => { sent.push(node.id); return [fakeResult(node.id)] as const } })
      vi.mocked(canvasOpenRuns).mockImplementation(async () => [])
      expect(sent).toEqual([d])
      expect(result.skipped).toEqual([{ nodeId: a, because: reason === 'unretrieved' ? 'confirmation-required' : 'already-running' }, { nodeId: b, because: 'upstream' }, { nodeId: c, because: 'upstream' }])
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

    it.each(['text-first', 'image-first'] as const)('先文字后图片（选择顺序 %s）：文字未完成前图片不发，替换正文后图片只发一次并收到新字', async (order) => {
      const store = useGenerationCanvasStore.getState()
      const text = store.addNode({ kind: 'text', prompt: '' }).id
      const body = (words: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
      store.writeNodeBody(text, body('OLD'))
      store.updateNode(text, { meta: { textGenMode: 'replace' } })
      const [image] = addImageNodes(1)
      store.connectNodes(text, image, 'reference')
      const selection = order === 'text-first' ? [text, image] : [image, text]
      const plan = planFor(selection, { edges: state().edges })
      expect(plan.waves).toEqual([[text], [image]])

      let markTextStarted!: () => void
      const textStarted = new Promise<void>((resolve) => { markTextStarted = resolve })
      let releaseText!: () => void
      const textGate = new Promise<void>((resolve) => { releaseText = resolve })
      const sent: string[] = []
      let imageCalls = 0
      const received: string[][] = []

      const runPromise = runGenerationNodesByPlan(plan, {
        target: projectTarget,
        concurrency: 2,
        executor: async (node, context) => {
          sent.push(node.id)
          if (node.id === text) {
            markTextStarted()
            await textGate
            context.onTextDelta?.('NEW')
            return [{ id: 'r-text', type: 'text', text: 'NEW', createdAt: 1 }] as const
          }
          imageCalls += 1
          received.push(projectConnectedTextInputs(node, context).map((input) => input.text))
          return [fakeResult(node.id)] as const
        },
      })

      await textStarted
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(imageCalls).toBe(0)
      expect(sent).toEqual([text])

      releaseText()
      const result = await runPromise
      expect(imageCalls).toBe(1)
      expect(sent).toEqual([text, image])
      expect(received).toEqual([['NEW']])
      expect(result.failures).toEqual([])
      expect(result.skipped).toEqual([])
    })

    it('文字写完了、原文改过没替换（text-kept）：下游图片一次都不发并标 upstream 跳过', async () => {
      const store = useGenerationCanvasStore.getState()
      const text = store.addNode({ kind: 'text', prompt: '' }).id
      const body = (words: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
      store.writeNodeBody(text, body('原文'))
      store.updateNode(text, { meta: { textGenMode: 'replace' } })
      const [image] = addImageNodes(1)
      store.connectNodes(text, image, 'reference')
      const sent: string[] = []
      const result = await runGenerationNodesByPlan(planFor([text, image], { edges: state().edges }), {
        target: projectTarget,
        executor: async (node, context) => {
          sent.push(node.id)
          if (node.id === text) {
            context.onTextDelta?.('新的')
            store.writeNodeBody(text, body('原文改过'))
            return [{ id: 'r', type: 'text', text: '新的', createdAt: 1 }] as const
          }
          return [fakeResult(node.id)] as const
        },
      })
      expect(sent).toEqual([text])
      expect({ failures: result.failures, successes: result.successes, skipped: result.skipped }).toEqual({
        failures: [],
        successes: [],
        skipped: [{ nodeId: text, because: 'text-kept' }, { nodeId: image, because: 'upstream' }],
      })
      expect(statusOf(image)).toBe('idle')
    })

    it('文字被主动停止（!textKept）：下游 gives=words 图片一次都不发并标 upstream 跳过', async () => {
      const store = useGenerationCanvasStore.getState()
      const text = store.addNode({ kind: 'text', prompt: '' }).id
      const body = (words: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
      store.writeNodeBody(text, body('原文'))
      store.updateNode(text, { meta: { textGenMode: 'replace' } })
      const [image] = addImageNodes(1)
      store.connectNodes(text, image, 'reference')
      const sent: string[] = []
      const result = await runGenerationNodesByPlan(planFor([text, image], { edges: state().edges }), {
        target: projectTarget,
        executor: async (node) => {
          sent.push(node.id)
          if (node.id === text) throw new LocalTaskCancelledError(false)
          return [fakeResult(node.id)] as const
        },
      })
      expect(sent).toEqual([text])
      expect({ failures: result.failures, successes: result.successes, skipped: result.skipped }).toEqual({
        failures: [],
        successes: [],
        skipped: [{ nodeId: text, because: 'stopped' }, { nodeId: image, because: 'upstream' }],
      })
      expect(statusOf(image)).toBe('idle')
    })

    it('单选图片且上游文字未入选：不拉起文字节点，图片立即用现有正文生成', async () => {
      const store = useGenerationCanvasStore.getState()
      const text = store.addNode({ kind: 'text', prompt: '' }).id
      const body = (words: string) => ({ type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
      store.writeNodeBody(text, body('EXISTING'))
      store.updateNode(text, { meta: { textGenMode: 'replace' } })
      const [image] = addImageNodes(1)
      store.connectNodes(text, image, 'reference')
      const plan = planCanvasGenerationScope('single', [image], { nodes: state().nodes, edges: state().edges })
      expect(plan.waves).toEqual([[image]])
      const sent: string[] = []
      const received: string[][] = []
      const result = await runGenerationNodesByPlan(plan, {
        target: projectTarget,
        executor: async (node, context) => {
          sent.push(node.id)
          received.push(projectConnectedTextInputs(node, context).map((input) => input.text))
          return [fakeResult(node.id)] as const
        },
      })
      expect(sent).toEqual([image])
      expect(received).toEqual([['EXISTING']])
      expect(result.failures).toEqual([])
      expect(result.skipped).toEqual([])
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

  it.each(['TypeError: fetch failed', tagNomiError('network-not-ready', 'Network settings unavailable')])(
    '首镜网络失败暂停，继续只提交剩余镜头各一次：%s', async message => {
      const ids = addImageNodes(3)
      const sent: string[] = []
      const queue = useGenerationQueueStore.getState
      const run = runGenerationNodesByPlan(planOf([ids]), {
        target: projectTarget, concurrency: 1,
        executor: async node => {
          sent.push(node.id)
          if (node.id === ids[0]) throw new Error(message)
          return [fakeResult(node.id)] as const
        },
      })
      await vi.waitFor(() => expect(Object.values(queue().batches)[0]).toMatchObject({ paused: true, pauseReason: 'network' }))
      const batchId = queue().entries[0]!.batchId
      expect(queue().entries.map(entry => entry.state)).toEqual(['error', 'queued', 'queued'])
      expect(sent).toEqual([ids[0]])
      queue().resumeBatch(batchId)
      expect(queue().batches[batchId].pauseReason).toBeUndefined()
      const result = await run
      expect(sent).toEqual(ids)
      expect(result.successes.map(entry => entry.nodeId)).toEqual(ids.slice(1))
      expect(result.failures.map(entry => entry.nodeId)).toEqual([ids[0]])
    },
  )

  it('断网暂停期间上一次变成「钱已花、结果没取回」：继续后不许重发，等创作者确认', async () => {
    const [a, b] = addImageNodes(2)
    const sent: string[] = []
    const queue = useGenerationQueueStore.getState
    let bLookups = 0
    let markBAsked!: () => void
    const bAsked = new Promise<void>(resolve => { markBAsked = resolve })
    let answerB!: () => void
    const bAnswer = new Promise<void>(resolve => { answerB = resolve })
    vi.mocked(canvasOpenRuns).mockImplementation(async input => {
      if (input.nodeId !== b) return []
      if (bLookups++ > 0) return [{ nodeId: b, runId: 'canvas-b', runRecordId: 'open', startedAt: 1, jobId: 'paid', reason: 'unretrieved', hasTaskId: true }]
      markBAsked()
      await bAnswer
      return []
    })
    try {
      const run = runGenerationNodesByPlan(planOf([[a, b]]), {
        target: projectTarget, concurrency: 2,
        executor: async node => {
          sent.push(node.id)
          if (node.id !== a) return [fakeResult(node.id)] as const
          await bAsked
          throw new Error('TypeError: fetch failed')
        },
      })
      await vi.waitFor(() => expect(Object.values(queue().batches)[0]).toMatchObject({ paused: true, pauseReason: 'network' }))
      answerB()
      await new Promise(resolve => setTimeout(resolve, 20))
      queue().resumeBatch(queue().entries[0]!.batchId)
      const result = await run
      expect(sent).toEqual([a])
      expect(result.skipped).toEqual([{ nodeId: b, because: 'confirmation-required' }])
    } finally {
      vi.mocked(canvasOpenRuns).mockImplementation(async () => [])
    }
  })

  it.each(['resume', 'cancel'] as const)(
    '异步派发前查询期间断网暂停，查完不提前进执行器（后续 %s）', async action => {
      const [a, b, c] = addImageNodes(3)
      const sent: string[] = []
      const queue = useGenerationQueueStore.getState
      let markBLookupStarted!: () => void
      const bLookupStarted = new Promise<void>(resolve => { markBLookupStarted = resolve })
      let releaseBLookup!: () => void
      const bLookupGate = new Promise<void>(resolve => { releaseBLookup = resolve })
      let bLookups = 0
      vi.mocked(canvasOpenRuns).mockImplementation(async input => {
        if (input.nodeId === b && bLookups++ === 0) {
          markBLookupStarted()
          await bLookupGate
        }
        return []
      })
      try {
        const run = runGenerationNodesByPlan(planOf([[a, b, c]]), {
          target: projectTarget, concurrency: 2,
          executor: async node => {
            sent.push(node.id)
            if (node.id === a) {
              await bLookupStarted
              throw new Error('TypeError: fetch failed')
            }
            return [fakeResult(node.id)] as const
          },
        })
        await vi.waitFor(() => expect(Object.values(queue().batches)[0]).toMatchObject({ paused: true, pauseReason: 'network' }))
        const batchId = queue().entries[0]!.batchId
        releaseBLookup()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(sent).toEqual([a])
        expect(queue().entries.map(entry => [entry.nodeId, entry.state])).toEqual([[a, 'error'], [b, 'queued'], [c, 'queued']])
        if (action === 'resume') queue().resumeBatch(batchId)
        else queue().cancelBatchRemaining(batchId)
        const result = await run
        expect(result.failures.map(entry => entry.nodeId)).toEqual([a])
        if (action === 'resume') {
          expect(sent[0]).toBe(a)
          expect([...sent].sort()).toEqual([a, b, c].sort())
          expect(result.successes.map(entry => entry.nodeId).sort()).toEqual([b, c].sort())
          expect(result.skipped).toEqual([])
        } else {
          expect(sent).toEqual([a])
          expect(result.successes).toEqual([])
          expect(result.skipped.map(entry => entry.nodeId).sort()).toEqual([b, c].sort())
          expect(result.skipped.every(entry => entry.because === 'stopped')).toBe(true)
        }
      } finally {
        vi.mocked(canvasOpenRuns).mockImplementation(async () => [])
      }
    },
  )

  it('默认并发（6）跑 7 镜：断网暂停后继续，无 nodeId=undefined 假失败且逐镜只算一次', async () => {
    const ids = addImageNodes(7)
    const sent: string[] = []
    const queue = useGenerationQueueStore.getState
    let markSixStarted!: () => void
    const sixStarted = new Promise<void>(resolve => { markSixStarted = resolve })
    const run = runGenerationNodesByPlan(planOf([ids]), {
      target: projectTarget,
      executor: async node => {
        sent.push(node.id)
        if (sent.length === 6) markSixStarted()
        if (node.id === ids[0]) {
          await sixStarted
          throw new Error('TypeError: fetch failed')
        }
        await sixStarted
        return [fakeResult(node.id)] as const
      },
    })
    await vi.waitFor(() => {
      const batch = Object.values(queue().batches)[0]
      expect(batch).toMatchObject({ paused: true, pauseReason: 'network' })
      expect(queue().entries.filter(entry => entry.state === 'running')).toHaveLength(0)
    })
    expect(sent).toHaveLength(6)
    expect(sent).not.toContain(ids[6])
    const batchId = queue().entries[0]!.batchId
    queue().resumeBatch(batchId)
    const result = await run
    expect(result.failures.map(entry => entry.nodeId)).toEqual([ids[0]])
    expect(result.successes.map(entry => entry.nodeId).sort()).toEqual(ids.slice(1).sort())
    expect(result.skipped).toEqual([])
    expect(sent).toHaveLength(7)
    expect([...sent].sort()).toEqual([...ids].sort())
  })

  it.each([zhCN.taskCenter.networkBrake, en.taskCenter.networkBrake])('网络暂停提示说明网络问题：$title', copy => {
    for (const text of [copy.title, copy.hint, copy.toast]) {
      expect(text).toMatch(/网络|network/i)
      expect(text).not.toMatch(/连续 3 个失败|3 failures in a row/i)
    }
  })

  it('不变量②：连续失败达阈值 → 队列暂停挂起，用户选「全部取消」才收工，剩下的一次都没提交', async () => {
    const ids = addImageNodes(8)
    const pauses: boolean[] = []
    const plan = planOf([ids])
    const runPromise = runGenerationNodesByPlan(plan, { target: projectTarget,
      concurrency: 1,
      onNodeResult: () => {
        pauses.push(Object.values(useGenerationQueueStore.getState().batches)[0]!.paused)
      },
      executor: async () => {
        // 模拟上游整体挂掉（apimart Imagen 404 那种必死场景）。
        throw new Error('上游模型不可用')
      },
    })
    // 刹车后 worker 会一直挂着等人拿主意（这正是「暂停并问我」的语义）——这里替用户点「全部取消」。
    await vi.waitFor(() => {
      const batch = Object.values(useGenerationQueueStore.getState().batches)[0]
      expect(batch).toMatchObject({ paused: true, pauseReason: 'consecutive-failures' })
    })
    const batchId = Object.values(useGenerationQueueStore.getState().batches)[0]?.id as string
    useGenerationQueueStore.getState().cancelBatchRemaining(batchId)
    expect(useGenerationQueueStore.getState().batches[batchId].pauseReason).toBeUndefined()
    await runPromise
    // 刹车前最多跑 QUEUE_BRAKE_THRESHOLD 个，绝不会把 8 个全烧完。
    expect(pauses).toEqual([false, false, true])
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

  // F15 / #277：等待态不许穿红衣——missing-upstream 是「在等前置」，不是失败；有图未定妆的锚不再拦下游。
  describe('blocked 分「等待」与「失败」两桶', () => {
    it('有图未定妆的参考卡不再拦下游 → 镜头直接入波并执行', async () => {
      const [shotId] = addImageNodes(1)
      const anchor = { id: 'anchor-store', kind: 'character', title: '便利店', position: { x: 0, y: 0 }, meta: { referenceSheet: true }, result: fakeResult('anchor') } as unknown as GenerationCanvasNode
      const plan = planFor([shotId], { nodes: [anchor], edges: [dependsOn(anchor.id, shotId)] })
      expect(plan.blocked).toEqual([])
      expect(plan.waves).toEqual([[shotId]])
      const result = await runGenerationNodesByPlan(plan, { target: projectTarget, executor: async () => [fakeResult('x')] as const })
      expect(result.successes.map((s) => s.nodeId)).toEqual([shotId])
      expect(result.failures).toEqual([])
    })

    it('missing-upstream 同样走等待桶（留 idle，不进 failures）', async () => {
      const [shotId] = addImageNodes(1)
      const upstream = { id: 'upstream', kind: 'image', title: '前置镜', position: { x: 0, y: 0 }, status: 'running' } as unknown as GenerationCanvasNode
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
