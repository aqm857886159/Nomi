import { generateText, type GenerateTextOptions } from './textActions'
import { docToPlainText } from './textGenerationDocument'
import { generationNodeRunRecordSchema } from '../model/generationCanvasSchema'
import { textDocumentDigest } from './textGenerationDocument'
import { planCanvasGenerationScope } from './generationScopeFacts'
import { planOfWaves } from './generationScopeTestPlans.testkit'
import { LocalTaskCancelledError } from './localTaskControl'
import { projectConnectedTextInputs } from './connectedTextPrompt'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { confirmAndRunNode } from './generationRunController'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from './generationQueueStore'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { useSpendConfirmStore } from '../spend/spendConfirm'
import { batchPlacement } from '../components/batchPlacement'
import { confirmAndRunPlan } from '../components/batchPlanPreview'
import { withProjectAction } from '../../project/projectCanvasReadSurface'
import type { TiptapDocJson } from '../model/generationCanvasTypes'
import type { GenerationNodeExecutor } from './generationNodeExecutor'
import type { GenerationNodeResults } from './catalogTaskResultParse'
import { createDefaultWorkbenchProjectPayload, type WorkbenchProjectRecordV1 } from '../../project/projectRecordSchema'

const calls = vi.hoisted(() => ({ execute: vi.fn(), disk: new Map<string, WorkbenchProjectRecordV1>(), confirm: vi.fn(), submit: vi.fn(), consent: vi.fn() }))
const applyCanvasNodePatch = vi.hoisted(() => vi.fn())
vi.mock('./approvedCanvasRequest', async importOriginal => ({
  ...await importOriginal<typeof import('./approvedCanvasRequest')>(),
  ...(await import('./approvedCanvasRequestTestUtils')).approvalsForTest,
}))
vi.mock('../../../desktop/bridge', () => ({
  getDesktopBridge: () => ({ projects: { applyCanvasNodePatch } }),
}))
vi.mock('../../library/localProjectStore', () => ({
  readLocalProjectAsync: async (id: string) => structuredClone(calls.disk.get(id) ?? null),
  saveLocalProject: async (id: string, payload: WorkbenchProjectRecordV1['payload'], name: string) => {
    const record = { ...calls.disk.get(id), id, name, version: 1 as const, payload } as WorkbenchProjectRecordV1
    calls.disk.set(id, structuredClone(record))
    return record
  },
}))
vi.mock('../../api/taskApi', () => ({
  canvasOpenRuns: vi.fn(async () => []), submitCanvasShotRun: calls.submit, consentCanvasShots: calls.consent, withdrawCanvasShots: vi.fn(), releaseCanvasShotRun: vi.fn(async () => undefined) }))
vi.mock('./generationNodeExecutor', () => ({ generationNodeExecutor: calls.execute }))

let session: ProjectSessionTestHarness
const selectionPlacement = () => batchPlacement({ kind: 'selection', nodeIds: useGenerationCanvasStore.getState().nodes.map(node => node.id) })

beforeEach(() => {
  calls.disk.clear()
  applyCanvasNodePatch.mockReset().mockImplementation(async ({ projectId, nodeId, patch }: {
    projectId: string
    nodeId: string
    patch: Record<string, unknown>
  }) => {
    const record = calls.disk.get(projectId)
    if (!record) return { applied: false }
    const canvas = record.payload.generationCanvas
    const nodes = canvas.nodes.map((node) => node.id === nodeId ? { ...node, ...patch } : node)
    calls.disk.set(projectId, structuredClone({ ...record, payload: { ...record.payload, generationCanvas: { ...canvas, nodes } } }))
    return { applied: true }
  })
  calls.confirm.mockReset().mockResolvedValue(true)
  calls.execute.mockReset()
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(calls.confirm)
  calls.submit.mockReset()
  calls.consent.mockReset().mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) => input.shots.map((shot) => `canvas-${shot.runRecordId}`))
  session = createProjectSessionTestHarness()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
})
afterEach(() => { session.dispose(); vi.restoreAllMocks() })

// 一份确认里有多次提交，现在只剩批量卡（波次）这一条（「×N 一次生成几个」2026-10-06 删除）：后面的波次照样逐个核已批准的输入。
function twoWavePlan(firstId: string, secondId: string) {
  return planOfWaves([[firstId], [secondId]])
}

it.each(['prompt', 'references', 'model', 'parameter'] as const)('rejects a later-wave node whose approved %s changed after the first submission', async field => {
  await session.open('project-a')
  const first = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'first approved shot' })
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'approved original shot' })
  useGenerationCanvasStore.getState().updateNode(node.id, { meta: { modelKey: 'gpt-image-2', modelVendor: 'kie', aspect_ratio: '1:1' } })
  calls.execute.mockImplementation(async (running: { id: string }): Promise<GenerationNodeResults> => {
    if (calls.execute.mock.calls.length === 1) useGenerationCanvasStore.getState().updateNode(node.id,
      field === 'prompt' ? { prompt: 'changed after approval' } : field === 'references' ? { references: ['nomi-local://asset/changed.png'] }
        : { meta: { modelKey: field === 'model' ? 'other-model' : 'gpt-image-2', modelVendor: 'kie', aspect_ratio: field === 'parameter' ? '16:9' : '1:1' } })
    return [{ id: `result-${running.id}`, type: 'image', url: 'nomi-local://asset/a/result.png', createdAt: 1 }]
  })
  await confirmAndRunPlan(twoWavePlan(first.id, node.id), { placement: selectionPlacement(), initiator: 'user' as const })
  expect(calls.execute).toHaveBeenCalledOnce()
  expect(useGenerationCanvasStore.getState().nodes.find((value) => value.id === node.id)?.result).toBeUndefined()
})


it.each(['first-frame-video', 'batch'] as const)('original plan confirmation continues later waves in project A: %s', async kind => {
  const target = await session.open('project-a')
  const interaction = withProjectAction(project => project)!
  const first = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'first' })
  const second = useGenerationCanvasStore.getState().addNode({ kind: kind === 'batch' ? 'image' : 'video', prompt: 'second' })
  if (kind === 'first-frame-video') useGenerationCanvasStore.getState().connectNodes(first.id, second.id, 'first_frame')
  calls.execute.mockImplementation(async (node, context) => {
    expect(context.projectTarget).toEqual(target)
    if (calls.execute.mock.calls.length === 1) {
      const state = useGenerationCanvasStore.getState()
      calls.disk.set(target.projectId, structuredClone({ id: target.projectId, name: 'A', version: 1, createdAt: 1, updatedAt: 1,
        immutableProjectUuid: target.immutableProjectUuid, projectGeneration: target.projectGeneration,
        payload: { ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes: state.nodes, edges: state.edges, groups: state.groups, selectedNodeIds: [] } } }) as WorkbenchProjectRecordV1)
      await session.open('project-b')
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    }
    return [{ id: `result-${node.id}`, type: node.kind, url: 'nomi-local://asset/a/result.png', createdAt: 1 }]
  })
  await confirmAndRunPlan(planOfWaves([[first.id], [second.id]]), {
    placement: selectionPlacement(), initiator: 'user' as const, assertCurrent: async () => interaction.assertCurrent(), assertAuthorCurrent: async () => {},
  })
  expect(calls.execute).toHaveBeenCalledTimes(2)
  expect(calls.confirm).toHaveBeenCalledOnce()
  // 一张批量卡 = 一份授权：点了确认，卡上两个要花钱的节点在主进程各开一份出价（一次），不铸令牌。
  expect(calls.consent).toHaveBeenCalledOnce()
  expect(calls.consent.mock.calls[0][0].shots.map((shot: { nodeId: string }) => shot.nodeId)).toEqual([first.id, second.id])
  expect(calls.submit).not.toHaveBeenCalled()
  expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  expect(calls.disk.get(target.projectId)?.payload.generationCanvas.nodes.map(node => node.status)).toEqual(['success', 'success'])
})

it('project switching during confirmation prevents the first submission', async () => {
  await session.open('project-a')
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'approved original shot' })
  // 两镜才弹批量卡（用户自己点的单镜不弹卡，2026-09-25）：在卡上点确认的那一刻已经换了项目。
  const other = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'second shot' })
  calls.confirm.mockImplementation(async () => { await session.open('project-b'); return true })
  await confirmAndRunPlan(planOfWaves([[node.id, other.id]]), { placement: selectionPlacement(), initiator: 'user' as const }).catch(() => undefined)
  expect(calls.confirm).toHaveBeenCalledOnce()
  expect(calls.execute).not.toHaveBeenCalled()
  expect(calls.submit).not.toHaveBeenCalled()
})

// 批量卡点了确认之后、开始交之前还有一段异步：主进程为卡上每一镜开出价（一次 IPC）。这一段里换了项目 = 还没提交，
// 这一批不开始（刚开的出价收回），与以前「铸令牌时换项目」同一条规则。
it('project switching while the batch card opens its consents prevents the first submission', async () => {
  await session.open('project-a')
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'approved original shot' })
  const other = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'second shot' })
  calls.consent.mockImplementation(async (input: { shots: Array<{ runRecordId: string }> }) => {
    await session.open('project-b')
    return input.shots.map((shot) => `canvas-${shot.runRecordId}`)
  })
  await expect(confirmAndRunPlan(planOfWaves([[node.id, other.id]]), { placement: selectionPlacement(), initiator: 'user' as const })).resolves.toBe('unavailable')
  expect(calls.execute).not.toHaveBeenCalled()
  expect(calls.submit).not.toHaveBeenCalled()
})


it.each(['author', 'node', 'prompt'] as const)('the original plan confirmation refuses only the changed %s and continues unrelated shots', async changed => {
  await session.open('project-a')
  const first = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'first approved shot' })
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'approved shot' })
  const unrelated = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'independent approved shot' })
  let authorCurrent = true
  const assertAuthorCurrent = async (graph: { nodes: Array<{ id: string }> }, executingNodeId: string) => {
    expect(graph.nodes.some(value => value.id === executingNodeId)).toBe(true)
    if (executingNodeId === node.id && !authorCurrent) throw new Error('storyboard_content_conflict')
  }
  calls.execute.mockImplementation(async (): Promise<GenerationNodeResults> => {
    if (changed === 'author') authorCurrent = false
    else if (changed === 'prompt') useGenerationCanvasStore.getState().updateNode(node.id, { prompt: 'edited after approval' })
    else useGenerationCanvasStore.getState().deleteNode(node.id)
    return [{ id: 'first-result', type: 'image', url: 'nomi-local://asset/first.png', createdAt: 1 }]
  })
  await confirmAndRunPlan(planOfWaves([[first.id], [node.id, unrelated.id]]), { placement: selectionPlacement(), initiator: 'user' as const, assertCurrent: async () => {}, assertAuthorCurrent }).catch(() => undefined)
  expect(calls.execute).toHaveBeenCalledTimes(2)
  expect(calls.execute.mock.calls.map(([running]) => running.id)).toEqual([first.id, unrelated.id])
  if (changed === 'prompt') expect(useGenerationCanvasStore.getState().nodes.find(value => value.id === node.id)).toMatchObject({ status: 'idle', error: undefined })
})

it('permits result history and measured preview changes without changing approved generation inputs', async () => {
  await session.open('project-a')
  const first = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'first approved shot' })
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'approved shot' })
  calls.execute.mockImplementation(async (running: { id: string }): Promise<GenerationNodeResults> => {
    if (running.id === first.id) useGenerationCanvasStore.getState().updateNode(node.id, { size: { width: 250, height: 180 }, meta: { previewHeight: 180, intrinsicWidth: 640, intrinsicHeight: 480 } })
    return [{ id: `result-${running.id}`, type: 'image', url: 'nomi-local://asset/first.png', createdAt: 1 }]
  })
  await confirmAndRunPlan(twoWavePlan(first.id, node.id), { placement: selectionPlacement(), initiator: 'user' as const })
  expect(calls.execute).toHaveBeenCalledTimes(2)
})


it('rejects a later-wave node whose existing upstream asset changed after approval', async () => {
  await session.open('project-a')
  const reference = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'reference' })
  useGenerationCanvasStore.getState().addNodeResult(reference.id, { id: 'reference-1', type: 'image', url: 'nomi-local://asset/ref1.png', createdAt: 1 })
  const first = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'first approved shot' })
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'approved shot' })
  useGenerationCanvasStore.getState().connectNodes(reference.id, node.id, 'reference')
  calls.execute.mockImplementation(async (): Promise<GenerationNodeResults> => {
    useGenerationCanvasStore.getState().addNodeResult(reference.id, { id: 'reference-2', type: 'image', url: 'nomi-local://asset/ref2.png', createdAt: 2 })
    return [{ id: 'first-result', type: 'image', url: 'nomi-local://asset/first.png', createdAt: 1 }]
  })
  await confirmAndRunPlan(twoWavePlan(first.id, node.id), { placement: selectionPlacement(), initiator: 'user' as const })
  expect(calls.execute).toHaveBeenCalledOnce()
  expect(useGenerationCanvasStore.getState().nodes.find(value => value.id === node.id)?.result).toBeUndefined()
})

it('rejects a manual history selection on a first frame produced by the same approved plan', async () => {
  await session.open('project-a')
  const first = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'first frame' })
  useGenerationCanvasStore.getState().addNodeResult(first.id, { id: 'old-frame', type: 'image', url: 'nomi-local://asset/old.png', createdAt: 1 })
  const second = useGenerationCanvasStore.getState().addNode({ kind: 'video', prompt: 'video' })
  useGenerationCanvasStore.getState().connectNodes(first.id, second.id, 'first_frame')
  calls.execute.mockImplementation(async node => [{ id: `new-${node.id}`, type: node.kind, url: 'nomi-local://asset/new.png', createdAt: 2 }])
  const assertAuthorCurrent = async () => {
    if (calls.execute.mock.calls.length === 1) useGenerationCanvasStore.getState().setNodeMainResult(first.id, 'old-frame')
  }
  await confirmAndRunPlan(planOfWaves([[first.id], [second.id]]), {
    placement: selectionPlacement(), initiator: 'user' as const, assertCurrent: async () => {}, assertAuthorCurrent,
  })
  expect(calls.execute).toHaveBeenCalledOnce()
  expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === second.id)).toMatchObject({ status: 'idle', error: undefined })
})

it('a node edited while the batch card opens its consents must not execute the unapproved prompt', async () => {
  await session.open('project-a')
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'approved original shot' })
  const other = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'second shot' })
  calls.consent.mockImplementation(async (input: { shots: Array<{ nodeId: string; runRecordId: string }> }) => {
    useGenerationCanvasStore.getState().updateNode(input.shots[0].nodeId, { prompt: 'changed DURING consent' })
    return input.shots.map((shot) => `canvas-${shot.runRecordId}`)
  })
  calls.execute.mockImplementation(async (executed) => [{ id: 'generated-' + executed.id, type: 'image', url: 'nomi-local://asset/a.png', createdAt: 1 }])
  await confirmAndRunPlan(planOfWaves([[node.id, other.id]]), { placement: selectionPlacement(), initiator: 'user' as const })
  expect(calls.execute.mock.calls.map(([executed]) => executed.prompt)).not.toContain('changed DURING consent')
})
it('planned text manual draft edit must not replace approved connected prompt', async () => {
  await session.open('project-a')
  const text = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'text instruction' })
  const image = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'image instruction' })
  const doc = (text: string): TiptapDocJson => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  useGenerationCanvasStore.getState().writeNodeBody(text.id, doc('original'))
  useGenerationCanvasStore.getState().connectNodes(text.id, image.id, 'reference')
  calls.execute.mockImplementation(async node => [{ id: 'new-' + node.id, type: node.kind, text: 'approved generated output', url: 'nomi-local://asset/a.png', createdAt: 1 }])
  const assertAuthorCurrent = async () => {
    if (calls.execute.mock.calls.length === 1) useGenerationCanvasStore.getState().writeNodeBody(text.id, doc('MANUAL UNAPPROVED DRAFT'))
  }
  const graph = useGenerationCanvasStore.getState()
  const plan = planCanvasGenerationScope('group', [text.id, image.id], graph)
  await confirmAndRunPlan(plan, { placement: selectionPlacement(), initiator: 'user' as const, concurrency: 1, assertCurrent: async () => {}, assertAuthorCurrent })
  const last = calls.execute.mock.calls.at(-1)
  expect(last && projectConnectedTextInputs(last[0], last[1]).map((input) => input.text)).not.toContain('MANUAL UNAPPROVED DRAFT')
  expect(calls.execute).toHaveBeenCalledTimes(1)
})

it.each(['contentJson', 'textGenMode', 'textGenSelection'] as const)('text %s changed during approval must not execute', async field => {
  // 这组测的是「确认卡弹着的那段窗口里内容被改」：用户自己点的单个生成不弹卡（2026-09-25），窗口只在要确认的路径上存在，用 Agent 发起来开这扇窗。
  await session.open('project-a')
  const text = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'approved instruction' })
  const doc = (text: string): TiptapDocJson => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  const store = useGenerationCanvasStore.getState()
  const approved = { from: 1, to: 9, text: 'approved' }
  store.writeNodeBody(text.id, doc('approved content'))
  store.updateNode(text.id, { meta: { textGenMode: 'rewrite', textGenSelection: approved } })
  calls.confirm.mockImplementation(async () => {
    if (field === 'contentJson') store.writeNodeBody(text.id, doc('UNAPPROVED CONTENT'))
    else store.updateNode(text.id, { meta: { textGenMode: field === 'textGenMode' ? 'replace' : 'rewrite', textGenSelection: field === 'textGenSelection' ? { from: 10, to: 17, text: 'content' } : approved } })
    return true
  })
  calls.execute.mockImplementation(async () => [{ id: 'generated', type: 'text', text: 'output', createdAt: 1 }])
  await confirmAndRunNode(text.id, { initiator: 'agent' })
  expect(calls.execute).not.toHaveBeenCalled()
})

it.each(['append', 'replace'] as const)('original generateText %s output is sealed and feeds the admitted batch', async mode => {
  await session.open('project-a')
  const text = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'text instruction' })
  const image = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'image instruction' })
  const doc = (text: string): TiptapDocJson => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  useGenerationCanvasStore.getState().writeNodeBody(text.id, doc('original'))
  useGenerationCanvasStore.getState().updateNode(text.id, { meta: { modelVendor: 'v', modelKey: 'm', textGenMode: mode } })
  useGenerationCanvasStore.getState().connectNodes(text.id, image.id, 'reference')
  calls.execute.mockImplementation(async (node, context) => {
    if (node.kind === 'text') return generateText(node, { projectTarget: context.projectTarget, runTask: async () => ({ id: 'text-task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: 'generated output' } }] } }) })
    return [{ id: 'new-' + node.id, type: 'image', url: 'nomi-local://asset/a.png', createdAt: 1 }]
  })
  await confirmAndRunPlan(planCanvasGenerationScope('group', [text.id, image.id], useGenerationCanvasStore.getState()), { placement: selectionPlacement(), initiator: 'user' as const, concurrency: 1 })
  expect(calls.execute).toHaveBeenCalledTimes(2)
  const completed = useGenerationCanvasStore.getState().nodes.find(node => node.id === text.id)!
  expect(generationNodeRunRecordSchema.parse(completed.runs?.[0]).textDocumentDigest).toBe(textDocumentDigest(completed.contentJson))
  expect(completed.runs?.[0].resultId).toBe(completed.result?.id)
  const last = calls.execute.mock.calls.at(-1)!
  expect(projectConnectedTextInputs(last[0], last[1]).map((input) => input.text)).toEqual([mode === 'append' ? 'original\ngenerated output' : 'generated output'])
})

it.each(['append', 'replace'] as const)('manual edits after original generateText %s output cannot replace a sealed batch dependency', async mode => {
  await session.open('project-a')
  const text = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'text instruction' })
  const image = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'image instruction' })
  const doc = (text: string): TiptapDocJson => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  useGenerationCanvasStore.getState().writeNodeBody(text.id, doc('original'))
  useGenerationCanvasStore.getState().updateNode(text.id, { meta: { modelVendor: 'v', modelKey: 'm', textGenMode: mode } })
  useGenerationCanvasStore.getState().connectNodes(text.id, image.id, 'reference')
  calls.execute.mockImplementation(async (node, context) => generateText(node, {
    projectTarget: context.projectTarget,
    runTask: async () => ({ id: 'text-task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: 'generated output' } }] } }),
  }))
  const assertAuthorCurrent = async () => {
    if (calls.execute.mock.calls.length === 1) useGenerationCanvasStore.getState().writeNodeBody(text.id, doc('UNAPPROVED DRAFT'))
  }
  await confirmAndRunPlan(planCanvasGenerationScope('group', [text.id, image.id], useGenerationCanvasStore.getState()), {
    placement: selectionPlacement(), initiator: 'user' as const, concurrency: 1, assertCurrent: async () => {}, assertAuthorCurrent,
  })
  expect(calls.execute).toHaveBeenCalledOnce()
  const completed = useGenerationCanvasStore.getState().nodes.find(node => node.id === text.id)!
  expect(completed.runs?.[0].textDocumentDigest).not.toBe(textDocumentDigest(completed.contentJson))
  expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === image.id)).toMatchObject({ status: 'idle', error: undefined })
})

/** 一张文字卡（正文「original」）接着几个要用它的字的节点，框在一起生成；返回每个下游拿到的字和发出的先后。 */
async function runTogether(card: { prompt?: string; meta?: Record<string, unknown> }, kinds: ReadonlyArray<'image' | 'video'>, write: (options: GenerateTextOptions) => Promise<void> = async () => {}) {
  await session.open('project-a')
  const store = useGenerationCanvasStore.getState()
  const text = store.addNode({ kind: 'text', prompt: card.prompt ?? '', meta: { modelVendor: 'v', modelKey: 'm', ...card.meta } })
  store.writeNodeBody(text.id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'original' }] }] })
  const after = kinds.map((kind) => store.addNode({ kind, prompt: `${kind} instruction` }))
  for (const node of after) store.connectNodes(text.id, node.id, 'reference')
  const sent: string[] = []
  const received: string[][] = []
  calls.execute.mockImplementation(async (node, context) => {
    sent.push(node.kind)
    if (node.kind === 'text') return generateText(node, {
      projectTarget: context.projectTarget, onTextDelta: context.onTextDelta,
      runTextStream: async (_vendor, _request, _projectId, options) => {
        options.onDelta?.('written ')
        await write({ projectTarget: context.projectTarget })
        options.onDelta?.('by the model')
        return { id: 'text-task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: 'written by the model' } }] } }
      },
    })
    received.push(projectConnectedTextInputs(node, context).map((input) => input.text))
    return [{ id: `result-${node.id}`, type: node.kind, url: 'nomi-local://asset/a.png', createdAt: 1 }]
  })
  const ids = [text.id, ...after.map((node) => node.id)]
  const plan = planCanvasGenerationScope('group', ids, useGenerationCanvasStore.getState())
  await confirmAndRunPlan(plan, { placement: selectionPlacement(), initiator: 'user' as const, concurrency: 3 })
  return { sent, received, statuses: ids.map((id) => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)?.status ?? 'idle') }
}

it('the picture and the video wait for the text written in the same batch, then use the finished words', async () => {
  const run = await runTogether({ meta: { textGenMode: 'replace' } }, ['image', 'video'], () => new Promise((resolve) => { setTimeout(resolve, 20) }))
  expect(run.sent).toEqual(['text', 'image', 'video'])
  expect(run.received).toEqual([['written by the model'], ['written by the model']])
})

it.each([
  ['a written request', { prompt: 'make it longer' }, 'written by the model'],
  ['continue chosen without a request', { meta: { textGenMode: 'append' } }, 'original\nwritten by the model'],
  ['continue chosen together with a request', { prompt: 'make it longer', meta: { textGenMode: 'append' } }, 'original\nwritten by the model'],
  ['the expand preset', { meta: { textGenPreset: 'expand' } }, 'written by the model'],
] as const)('a text card asked to write goes first: %s', async (_label, card, words) => {
  const run = await runTogether(card, ['image'])
  expect(run.sent).toEqual(['text', 'image'])
  expect(run.received).toEqual([[words]])
})

it('generating the group again leaves the words already written alone, and a picture added later uses them', async () => {
  const run = await runTogether({ prompt: 'make it longer' }, ['image'])
  const store = useGenerationCanvasStore.getState()
  const text = store.nodes.find((node) => node.kind === 'text')!
  const added = store.addNode({ kind: 'image', prompt: 'another picture' })
  store.connectNodes(text.id, added.id, 'reference')
  const again = planCanvasGenerationScope('group', useGenerationCanvasStore.getState().nodes.map((node) => node.id), useGenerationCanvasStore.getState())
  expect(again.rows.map((row) => [row.id, row.state])).toContainEqual([text.id, 'unchecked'])
  expect(again.members).toEqual([added.id])
  await confirmAndRunPlan(again, { placement: selectionPlacement(), initiator: 'user' as const, concurrency: 3 })
  expect(run.sent).toEqual(['text', 'image', 'image'])
  expect(run.received).toEqual([['written by the model'], ['written by the model']])
  expect(docToPlainText(useGenerationCanvasStore.getState().nodes.find((node) => node.id === text.id)!.contentJson)).toBe('written by the model')
})

it('a text card nobody asked to write is left alone: the picture gets what the creator typed and no text model is called', async () => {
  const run = await runTogether({}, ['image'])
  expect(run.sent).toEqual(['image'])
  expect(run.received).toEqual([['original']])
  expect(run.statuses).toEqual(['idle', 'success'])
})

it.each(['fails', 'is stopped', 'is not put in because the text was edited'] as const)('nothing is sent with the old words when the writing %s', async (how) => {
  const run = await runTogether({ meta: { textGenMode: 'replace' } }, ['image', 'video'], async () => {
    if (how === 'fails') throw new Error('the model refused')
    if (how === 'is stopped') throw new LocalTaskCancelledError()
    const text = useGenerationCanvasStore.getState().nodes.find((node) => node.kind === 'text')!
    useGenerationCanvasStore.getState().writeNodeBody(text.id, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'typed meanwhile' }] }] })
  })
  expect(run.sent).toEqual(['text'])
  expect(run.statuses).toEqual([how === 'fails' ? 'error' : 'idle', 'idle', 'idle'])
})

it.each(['append', 'replace'] as const)('failed streamed %s stops until the user submits the current document', async mode => {
  await session.open('project-a')
  const original: TiptapDocJson = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'approved initial document' }] }] }
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'approved instruction', meta: { modelVendor: 'v', modelKey: 'm', textGenMode: mode } })
  useGenerationCanvasStore.getState().writeNodeBody(node.id, original)
  const stream = vi.fn<NonNullable<GenerateTextOptions['runTextStream']>>(async (_vendor, _request, _projectId, options) => {
    if (stream.mock.calls.length === 1) {
      options.onDelta?.('failed partial chunk')
      throw new TypeError('fetch failed')
    }
    options.onDelta?.('complete generated output')
    return { id: 'text-task', kind: 'chat', status: 'succeeded', assets: [], raw: { choices: [{ message: { content: 'complete generated output' } }] } }
  })
  // Keep the existing text executor boundary: runner keys are checked independently
  // because the production text executor currently does not forward them to generateText.
  const executor: GenerationNodeExecutor = async (current, context) => generateText(current, {
    projectTarget: context.projectTarget, runTextStream: stream,
  })
  calls.execute.mockImplementation(executor)
  await confirmAndRunNode(node.id, { initiator: 'agent' })
  expect(calls.confirm).toHaveBeenCalledOnce()
  expect(stream).toHaveBeenCalledOnce()
  expect(calls.execute).toHaveBeenCalledOnce()
  const failed = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === node.id)!
  expect(failed.status).toBe('error')
  const revised: TiptapDocJson = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'revised document' }] }] }
  useGenerationCanvasStore.getState().writeNodeBody(node.id, revised)
  await confirmAndRunNode(node.id, { initiator: 'user' })
  expect(stream).toHaveBeenCalledTimes(2)
  expect(calls.execute).toHaveBeenCalledTimes(2)
  const keys = calls.execute.mock.calls.map(([, context]) => context.idempotencyKey)
  expect(keys[0]).toEqual(expect.any(String))
  expect(keys[1]).toEqual(expect.any(String))
  expect(keys[1]).not.toBe(keys[0])
  expect(stream.mock.calls[0][1].prompt).toContain('approved initial document')
  expect(stream.mock.calls[1][1].prompt).toContain('revised document')
  for (const [, request] of stream.mock.calls) {
    expect(request.prompt).not.toContain('failed partial chunk')
  }
  const completed = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === node.id)!
  expect(completed.status).toBe('success')
  expect(docToPlainText(completed.contentJson)).toBe(mode === 'append' ? 'revised document\ncomplete generated output' : 'complete generated output')
})

it.each(['append', 'replace'] as const)('failed streamed %s preserves a manual edit and stops', async mode => {
  // 这组测的是「确认卡弹着的那段窗口里内容被改」：用户自己点的单个生成不弹卡（2026-09-25），窗口只在要确认的路径上存在，用 Agent 发起来开这扇窗。
  await session.open('project-a')
  const doc = (text: string): TiptapDocJson => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'text', prompt: 'approved instruction', meta: { modelVendor: 'v', modelKey: 'm', textGenMode: mode } })
  useGenerationCanvasStore.getState().writeNodeBody(node.id, doc('approved initial document'))
  const stream = vi.fn<NonNullable<GenerateTextOptions['runTextStream']>>(async (_vendor, _request, _projectId, options) => {
    options.onDelta?.('failed partial chunk')
    useGenerationCanvasStore.getState().writeNodeBody(node.id, doc('manual user document'))
    throw new TypeError('fetch failed')
  })
  const executor: GenerationNodeExecutor = async (current, context) => generateText(current, {
    projectTarget: context.projectTarget, runTextStream: stream,
  })
  calls.execute.mockImplementation(executor)
  await confirmAndRunNode(node.id, { initiator: 'agent' })
  expect(calls.confirm).toHaveBeenCalledOnce()
  expect(stream).toHaveBeenCalledOnce()
  expect(calls.execute).toHaveBeenCalledOnce()
  const rejected = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === node.id)!
  expect(rejected.status).toBe('error')
  expect(docToPlainText(rejected.contentJson)).toBe('manual user document')
})
