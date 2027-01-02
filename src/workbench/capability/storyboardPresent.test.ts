vi.mock('../api/taskApi', async original => ({ ...await original<typeof import('../api/taskApi')>(), canvasOpenRuns: vi.fn(async () => []), consentCanvasShots: vi.fn() }))
vi.mock('../generationCanvas/runner/generationRunWaves', () => ({ runGenerationNodesByPlan: vi.fn() }))
import { autoReferencedMode, autoReferenceFromCanvas } from '../creation/storyboard/exec/storyboardAutoReference'
import { mentionUrlsInOrder } from '../assets/promptMentions'
import { presentationTarget } from '../creation/storyboard/exec/storyboardNodeBinding'
vi.mock('../generationCanvas/runner/runProjectDelivery', async original => ({ ...await original<typeof import('../generationCanvas/runner/runProjectDelivery')>(), isRunTargetLoaded: () => true }))
import { beforeEach, expect, it, vi } from 'vitest'
const catalog = vi.hoisted(() => ({ vendors: vi.fn(), models: vi.fn(), agentModels: vi.fn() }))
vi.mock('../api/modelCatalogApi', async original => ({ ...await original<typeof import('../api/modelCatalogApi')>(), listWorkbenchModelCatalogVendors: catalog.vendors, listWorkbenchModelCatalogModels: catalog.models }))
import { presentStoryboard } from './storyboardPresent'
import { patchAgentStoryboardDesign } from '../creation/storyboard/agentStoryboardDesign'
import { listNodeResultVersions } from '../generationCanvas/model/nodeResultLifecycle'
import { stamp } from '../../../electron/shared/agentCapabilities/seenWrite'
import { canvasOpenRuns, consentCanvasShots } from '../api/taskApi'
import { runGenerationNodesByPlan } from '../generationCanvas/runner/generationRunWaves'
import { approveCanvasRequests } from '../generationCanvas/runner/approvedCanvasRequest'
import i18n from '../../i18n'
import * as notificationPolicy from '../../ui/notificationPolicy'
import * as desktop from '../../desktop/bridge'
vi.mock('../../desktop/bridge', async original => ({ ...await original<typeof desktop>(), getDesktopBridge: vi.fn(() => null) }))
import { resolveGenerationPlan, type PlanShotInput } from '../../../electron/shared/videoCapabilities/planResolver'
import { SEEDANCE_2_APIMART_ARCHETYPE } from '../../../electron/shared/videoCapabilities/seedanceApimart'
import { presentStoryboardAuthoring } from '../../../electron/capabilityCore/generationDocumentPlan'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useSpendConfirmStore } from '../generationCanvas/spend/spendConfirm'
import { withCanvasGestureContext, type CanvasGestureContext } from '../generationCanvas/events/canvasGestureContext'
import type { StoryboardPlan } from '../generationCanvas/agent/storyboardPlan'

const calls = vi.hoisted(() => ({ preload: vi.fn(), defaults: vi.fn(), confirm: vi.fn(), spend: vi.fn(), single: vi.fn(), current: true }))
vi.mock('../../config/useModelOptions', () => ({ preloadModelOptions: calls.preload }))
vi.mock('../project/projectCanvasReadSurface', () => ({ isProjectExecutionContextCurrent: () => calls.current, withProjectAction: (action: (value: unknown) => unknown) => action({ binding: { projectId: 'p', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }, signal: new AbortController().signal, assertCurrent: () => { if (!calls.current) throw new Error('changed project') } }) }))
/** 多数用例没有模型目录、只测谁发和回什么话，按「都发得出」算；测模型停用那条打开真的那一眼。 */
const look = vi.hoisted(() => ({ real: false }))
vi.mock('../generationCanvas/runner/approvedCanvasRequest', async importOriginal => {
  const real = await importOriginal<typeof import('../generationCanvas/runner/approvedCanvasRequest')>()
  const { approvalsForTest } = await import('../generationCanvas/runner/approvedCanvasRequestTestUtils')
  return { ...real, approveCanvasRequests: vi.fn(approvalsForTest.approveCanvasRequests), unsendableNow: (input: Parameters<typeof real.unsendableNow>[0]) => (look.real ? real : approvalsForTest).unsendableNow(input) }
})
vi.mock('../generationCanvas/components/batchPlanPreview', () => ({ confirmAndRunPlan: calls.confirm, reportOpenRunSkips: vi.fn(), countUnretrieved: vi.fn(() => 0) }))
vi.mock('../generationCanvas/runner/generationRunController', () => ({ confirmAndRunNode: calls.single, regenerateNodeInPlace: vi.fn() }))
vi.mock('../generationCanvas/agent/availableModels', async importOriginal => ({
  ...await importOriginal<typeof import('../generationCanvas/agent/availableModels')>(),
  resolveStoryboardImageDefault: async () => calls.defaults() ?? {}, resolveStoryboardVideoDefault: async () => ({}), listAvailableModelsForAgent: async () => catalog.agentModels(),
}))
vi.mock('../generationCanvas/agent/applyCanvasToolCall', () => ({
  applyCanvasToolCall: async (_tool: string, args: { nodes: { clientId: string; kind?: string; metadata?: Record<string, unknown> }[] }, gesture?: CanvasGestureContext) => {
    const write = () => {
      const clientIdToNodeId: Record<string, string> = {}
      for (const node of args.nodes) clientIdToNodeId[node.clientId] = useGenerationCanvasStore.getState().addNode({ kind: 'image', meta: node.metadata }).id
      return { clientIdToNodeId }
    }
    return gesture ? withCanvasGestureContext(gesture, write) : write()
  },
}))
const plan: StoryboardPlan = { title: 'Original editor', anchors: [], shots: [1, 2].map(index => ({ index, shotId: `shot-${index}`, shotKind: 'image', durationSec: 2, anchorIds: [], prompt: `Prompt ${index}` })) }
/** 方案正本住在项目记录里：这里改的就是用户侧栏那一行背后的那份，没有第二份可以改。 */
function design() {
  return useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc'][0]
}
function editPlan(mutate: (plan: StoryboardPlan) => void) {
  const next = structuredClone(design().plan)
  mutate(next)
  useWorkbenchStore.getState().setStoryboardPlan(next, 'doc', 'run')
}
function input(shotIds = ['shot-1']) { return { projectId: 'p', designId: 'run', sourceDocumentId: 'doc', shotIds } }
/** 方案写入会顺带建它的分镜表视图（与手建方案同一条路）；这里数的是生成类节点。 */
const shotNodes = () => useGenerationCanvasStore.getState().nodes.filter(node => node.kind !== 'shot_table')
beforeEach(() => {
  vi.mocked(canvasOpenRuns).mockReset().mockResolvedValue([])
  vi.clearAllMocks(); calls.current = true; look.real = false; calls.defaults.mockReset()
  calls.preload.mockResolvedValue([])
  catalog.vendors.mockRejectedValue(new Error('no catalog')); catalog.models.mockResolvedValue([]); catalog.agentModels.mockReturnValue([])
  // The agent path shows the shared checklist before the paid batch runner.
  // Answer both gates explicitly and notify the handoff callback at consent time.
  calls.spend.mockResolvedValue(true)
  calls.confirm.mockImplementation(async (batch, options) => {
    options?.onConsented?.(batch.waves.flat())
    return 'started'
  })
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(calls.spend)
  calls.single.mockResolvedValue('started')
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
  store.addStoryboardDesign({ initiator: 'agent', documentId: 'doc', source: structuredClone(plan), identity: { id: 'run', title: plan.title } })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
})
it('executes the original materializer and batch action for exact scope, and reports that he approved', async () => {
  const result = await presentStoryboard(input())
  expect(result).toMatchObject({ status: 'presented', designId: 'run', shotIds: ['shot-1'], decision: 'started' })
  expect(result.status === 'presented' && result.operations).toHaveLength(1)
  expect(shotNodes().map(node => node.meta?.shotId)).toEqual(['shot-1'])
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.spend.mock.calls[0][0].planRows).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'shot:shot-1', checked: true }),
  ]))
  expect(calls.confirm).toHaveBeenCalledOnce()
  expect(calls.confirm.mock.calls[0][0].waves.flat()).toEqual(shotNodes().map(node => node.id))
})

it.each([
  ['split', [20], 'duration_not_in_mode'],
  ['merge', [2, 2], 'duration_not_in_mode'],
  ['merge', [0, 0, 0], 'duration_not_in_mode'],
  ['underflow', [2], 'duration_not_in_mode'],
  ['underflow', [0], 'duration_not_in_mode'],
  ['model.unlisted', [5, 5], null],
  ['no.candidates', [5], 'no_default_model'],
  ['valid', [5], null],
  ['offline', [20], null],
] as const)('video plan through the real strategy gate and presentation receipt — %s', async (scenario, durations, code) => {
  editPlan(next => {
    next.shots = durations.map((durationSec, i) => ({ ...next.shots[0]!, shotId: `shot-${i + 1}`, index: i + 1, shotKind: 'video', durationSec,
      ...(scenario === 'model.unlisted' && i === 1 ? { modelKey: 'absent', modelVendor: 'fixture' } : {}) }))
  })
  const resolvePlan = vi.fn(async ({ shots }: { shots: PlanShotInput[] }) => {
    if (scenario === 'offline') throw new Error('offline')
    const result = resolveGenerationPlan({ shots, candidates: scenario === 'no.candidates' ? [] : [
      { provider: 'fixture', modelKey: 'film', label: 'Film', archetype: SEEDANCE_2_APIMART_ARCHETYPE },
    ] })
    return { ok: true as const, value: { ...result, resolvedShots: result.shots, planIssues: result.issues } }
  })
  const bridge = vi.mocked(desktop.getDesktopBridge).mockReturnValue({ generationStrategy: { resolvePlan } } as unknown as desktop.DesktopBridge)
  try {
    const scope = design().plan.shots.map(shot => shot.shotId!)
    const result = await presentStoryboard(input(scope))
    expect(resolvePlan).toHaveBeenCalledOnce()
    if (code) {
      expect(result).toMatchObject({ status: 'blocked', designId: 'run', shotIds: scope,
        blocker: { kind: scenario === 'merge' || scenario === 'split' ? scenario : 'issue' } })
      expect(calls.spend).not.toHaveBeenCalled()
      expect(shotNodes()).toHaveLength(0)
      await expect(presentStoryboardAuthoring('doc', 'p', 'run', scope, async () => structuredClone(result)))
        .rejects.toMatchObject({ code: 'generation_input_invalid', problem: { code, charged: false } })
    } else {
      expect(calls.spend).toHaveBeenCalledOnce()
      expect(result).toMatchObject({ status: 'presented', decision: 'started', shotIds: scope })
      // 整批里混一镜点了清单外的模型：闸不拦整批，其余照发；那一镜节点上记的仍是它点的那个，由发送那一步停下。
      if (scenario === 'model.unlisted') {
        expect(calls.confirm.mock.calls[0][0].waves.flat()).toEqual(shotNodes().map(node => node.id))
        expect(shotNodes().map(node => node.meta?.modelKey)).toContain('absent')
      }
    }
  } finally {
    bridge.mockReset()
  }
})

// 发不出去的镜头在卡上是灰的、不落画布、不扣钱，状态仍是 presented，但回包要点名它们——否则 Agent 会说「都写好了」。
it.each([
  ['两镜的模型停用了', false, ['shot-2', 'shot-5']],
  ['全部可用', true, []],
] as const)('生成分镜的回包点名发不出去的镜头：%s', async (_, everyVendorOn, stopped) => {
  look.real = true
  const row = (vendorKey: string) => ({ vendorKey, modelKey: 'painter', labelZh: '画手', kind: 'image', enabled: true, availability: { usable: true } })
  catalog.vendors.mockResolvedValue([{ key: 'on', name: '甲中转', enabled: true, authType: 'none' }, { key: 'off', name: '丙中转', enabled: everyVendorOn, authType: 'none' }])
  catalog.models.mockImplementation(async ({ vendorKey }: { vendorKey: string }) => [row(vendorKey)])
  catalog.agentModels.mockReturnValue([{ modelId: 'painter', vendor: 'on', kind: 'image', label: '画手', modes: [{ modeId: 'm', params: [], slots: [] }] }])
  editPlan(next => {
    next.shots = [1, 2, 3, 4, 5, 6].map(index => ({ ...next.shots[0]!, shotId: `shot-${index}`, index, modelKey: 'painter', modelVendor: stopped.length === 0 || index === 2 || index === 5 ? 'off' : 'on' }))
  })
  const scope = design().plan.shots.map(shot => shot.shotId!)
  const receipt = await presentStoryboard(input(scope))
  const reply = await presentStoryboardAuthoring('doc', 'p', 'run', scope, async () => structuredClone(receipt))
  expect(reply).toMatchObject({ status: 'presented', shots: scope })
  expect(shotNodes().map(node => node.meta?.shotId).sort()).toEqual(scope.filter(shotId => !(stopped as readonly string[]).includes(shotId)))
  if (!stopped.length) expect(reply).not.toHaveProperty('unavailableShots')
  else expect((reply as { unavailableShots?: unknown }).unavailableShots).toEqual(stopped.map(shotId => (
    { shotId, field: `shots.${shotId}.modelKey`, reason: i18n.t('generationCommon.observability.error.modelDisabled.reason', { subject: '丙中转' }), allowedValues: ['painter@on'] })))
})

// ── 结局必须往回送（2026-09-22）─────────────────────────────────────────────────────
//
// 这里原来写的是「cancellation is only presented」——确认和取消**一律**回 `{status:'presented'}`。
// 那正是 run5 发现 ③ 的成因：用户在全屏 `SpendConfirmDialog` 上答了，主进程却读不到任何结论，
// `generate` 只好以 `generation_approval_unavailable`（「this host did not wait for his answer」）
// 的错误形状回给模型并进熔断（A1 一次、A3 两次，与答框次数一一对应）。
// 文稿方案没有出价账（设计卡 2026-10-27 §三 渲染层那一格）：不点名 = 显式「没有当前出价」→ 这一轮的锚卡与镜头全集，
// 再照旧只跑可跑的行；点名只认方案里有的镜，点错了在落任何节点之前拒绝。
it('点名 shot-2：批量与确认框只含 shot-2', async () => {
  const result = await presentStoryboard(input(['shot-2']))
  expect(result).toMatchObject({ status: 'presented', shotIds: ['shot-2'], decision: 'started' })
  expect(shotNodes().map(node => node.meta?.shotId)).toEqual(['shot-2'])
  expect(calls.confirm.mock.calls[0][0].waves.flat()).toEqual(shotNodes().map(node => node.id))
})
it('不点名：没有当前出价 → 这一轮可跑的全部', async () => {
  const result = await presentStoryboard({ projectId: 'p', designId: 'run', sourceDocumentId: 'doc' })
  expect(result).toMatchObject({ status: 'presented', shotIds: ['shot-1', 'shot-2'], decision: 'started' })
  expect(shotNodes().map(node => node.meta?.shotId).sort()).toEqual(['shot-1', 'shot-2'])
})
it('点名不在方案里的镜 → 拒绝，一个节点都不落、确认框不出', async () => {
  await expect(presentStoryboard(input(['shot-9']))).rejects.toThrow('shot-9 is not one of the shots you can name here. Shots you can name: shot-1, shot-2.')
  expect(shotNodes()).toHaveLength(0)
  expect(calls.confirm).not.toHaveBeenCalled()
})

it('他点了取消 → 回包带 declined，画布和方案都不动', async () => {
  calls.spend.mockResolvedValue(false)
  const result = await presentStoryboard(input())
  expect(result).toMatchObject({ status: 'presented', designId: 'run', shotIds: ['shot-1'], decision: 'declined' })
  // 取消不撤占位：占位属于草稿，不属于这一次出价（2026-09-22 用户拍板的同一条）。
  expect(shotNodes()).toHaveLength(0)
  expect(design().plan.shots.map(shot => shot.prompt)).toEqual(['Prompt 1', 'Prompt 2'])
})

it('范围里一张卡都没弹过 → nothing-to-run，不编一个他没做过的决定', async () => {
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', meta: { storyboardDesignId: 'run', shotId: 'shot-1' } })
  useGenerationCanvasStore.getState().updateNode(node.id, { result: { id: 'r', createdAt: 1, type: 'image', url: 'https://fixture.invalid/r.png' } })
  const result = await presentStoryboard(input())
  expect(result).toEqual({ status: 'presented', designId: 'run', shotIds: [], decision: 'nothing-to-run', leftOut: [{ shotId: 'shot-1', reason: 'done' }] })
  expect(calls.confirm).not.toHaveBeenCalled()
})

it('点名两镜、其中一镜已有图 → 只给没图的那镜报价，另一镜说得出为什么没摆', async () => {
  const graph = useGenerationCanvasStore.getState()
  const { id } = graph.addNode({ kind: 'image', prompt: 'Prompt 1', meta: { storyboardDesignId: 'run', shotId: 'shot-1' } })
  graph.addNodeResult(id, { id: 'v1', createdAt: 1, type: 'image', url: 'https://fixture.invalid/v1.png' })
  expect(await presentStoryboard(input(['shot-1', 'shot-2']))).toMatchObject({
    decision: 'started', shotIds: ['shot-2'], leftOut: [{ shotId: 'shot-1', reason: 'done' }],
  })
  expect(calls.spend.mock.calls[0][0].planRows.map((row: { id: string }) => row.id)).toEqual(['shot:shot-2'])
  expect(calls.confirm.mock.calls[0][0].waves.flat()).not.toContain(id)
})
const desktopOrigin = { kind: 'desktop', scope: {
  immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1, sessionId: 'lane',
} } as const

function reviseCompletedShot(option?: 'unchanged' | 'override' | 'missing') {
  const video = option === 'missing'
  if (video) {
    calls.preload.mockResolvedValue([{ label: 'Seedance', value: 'seedance-2-5', vendor: 'kie', kind: 'video' }])
    editPlan(next => {
      next.shots[0] = { ...next.shots[0]!, shotKind: 'video', durationSec: 5, modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 'first' }
    })
  }
  const graph = useGenerationCanvasStore.getState()
  const kind = video ? 'video' as const : 'image' as const
  const { id } = graph.addNode({ kind, prompt: 'Prompt 1', meta: { storyboardDesignId: 'run', shotId: 'shot-1', ...(!video ? { modelKey: 'gpt-image-2', modelVendor: 'apimart' } : {}) } })
  graph.addNodeResult(id, { id: 'v1', createdAt: 1, type: kind, url: 'https://fixture.invalid/v1.' + (video ? 'mp4' : 'png'),
    ...(!video ? { model: 'gpt-image-2', provenance: { provider: 'apimart', modelKey: 'gpt-image-2', timestamp: 1 } } : {}) })
  if (option === 'override') graph.updateNode(id, { prompt: 'Keep my hand edit' })
  const prompt = option === 'unchanged' ? 'Prompt 1' : '留两三枝绿叶，光线再柔一点'
  const saved = patchAgentStoryboardDesign({
    projectId: 'p', documentId: 'doc', designId: 'run', shotId: 'shot-1', patch: { prompt },
    seen: {
      origin: desktopOrigin,
      fields: [{ target: ['shot', 'doc', 'run', 'shot-1'], field: 'prompt', coverage: 'full', stamp: stamp('Prompt 1') }],
    },
  })
  expect(saved).toMatchObject({ status: 'saved', shotId: 'shot-1' })
  expect(design().plan.shots[0]?.prompt).toBe(prompt)
  expect(shotNodes()).toMatchObject([{ id, result: { id: 'v1' } }])
  return { id, scope: { ...input(), anotherTake: true } }
}

it('文稿重做 · 改过再点名同一镜，先开一张确认卡，只在原节点追加版本', async () => {
  const { id, scope } = reviseCompletedShot()
  calls.spend.mockImplementation(async () => {
    expect(calls.confirm).not.toHaveBeenCalled()
    expect(shotNodes()).toMatchObject([{ id, result: { id: 'v1' } }])
    return true
  })
  const result = await presentStoryboard(scope)
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.spend.mock.calls[0][0]).toMatchObject({
    planRows: [{ id: 'shot:shot-1', checked: true }], price: [{ rowId: 'shot:shot-1' }],
  })
  expect(result).toMatchObject({ status: 'presented', decision: 'started', shotIds: ['shot-1'] })
  expect(calls.confirm).toHaveBeenCalledOnce()
  expect(calls.confirm.mock.calls[0][0].waves.flat()).toEqual([id])
  expect(shotNodes()).toMatchObject([{ id, prompt: expect.stringContaining('两三枝绿叶'), result: { id: 'v1' } }])
  // 只模拟回图，仍用真画布写版本。
  const graph = useGenerationCanvasStore.getState()
  graph.addNodeResult(id, { id: 'v2', createdAt: 2, type: 'image', url: 'https://fixture.invalid/v2.png' })
  expect(listNodeResultVersions(shotNodes()[0]!).map(v => [v.id, v.versionNo])).toEqual([['v2', 2], ['v1', 1]])
  graph.setNodeMainResult(id, 'v1')
  expect(shotNodes()[0]?.result?.id).toBe('v1')
})

it.each(['declined', 'started'] as const)('文稿重做 · 三图视频只改清晰度，确认前原卡、台词与旧版本不动 · %s', async decision => {
  const prompt = '林夏推门，低声说你终于来了。【招牌：沿江路七号】'
  const urls = ['person', 'shop', 'bag'].map(name => `https://fixture.invalid/${name}.png`)
  const modelKey = 'doubao-seedance-2.0'
  const archetype = { id: SEEDANCE_2_APIMART_ARCHETYPE.id, modeId: 'omni', variantId: 'mini' }
  calls.preload.mockResolvedValue([{ value: modelKey, label: 'Seedance', vendor: 'apimart', kind: 'video' }])
  const graph = useGenerationCanvasStore.getState()
  const { id } = graph.addNode({ kind: 'video', prompt, meta: {
    storyboardDesignId: 'run', shotId: 'shot-1', modelKey, modelVendor: 'apimart', archetype,
    resolution: '480p', aspect_ratio: '9:16', duration: 5, referenceImageUrls: [...urls],
  } })
  editPlan(next => {
    next.shots[0] = { ...next.shots[0]!, shotKind: 'video', prompt, durationSec: 5, modelKey, modelVendor: 'apimart',
      modeId: 'omni', variantId: 'mini', params: { resolution: '480p', aspect_ratio: '9:16' },
      referenceBindings: { image_ref: urls.map(url => ({ url })) } }
  })
  graph.addNodeResult(id, { id: 'v1', createdAt: 1, type: 'video', url: 'https://fixture.invalid/v1.mp4' })
  const saved = patchAgentStoryboardDesign({
    projectId: 'p', documentId: 'doc', designId: 'run', shotId: 'shot-1',
    patch: { parameters: { resolution: '720p' } },
    seen: { origin: desktopOrigin, fields: [{
      target: ['shot', 'doc', 'run', 'shot-1'], field: 'params.resolution', coverage: 'full', stamp: stamp('480p'),
    }] },
  })
  expect(saved).toMatchObject({ status: 'saved', shotId: 'shot-1' })
  expect(design().plan.shots[0]).toMatchObject({ prompt, params: { resolution: '720p', aspect_ratio: '9:16' } })
  expect(shotNodes()).toMatchObject([{ id, prompt, result: { id: 'v1' },
    meta: { archetype, resolution: '720p', referenceImageUrls: urls } }])

  // 编辑已保存。此后询价只读，取消生成也不能把已改好的草稿退回去。
  const read = () => {
    const { nodes, edges } = useGenerationCanvasStore.getState()
    return { plan: design().plan, nodes, edges }
  }
  const before = structuredClone(read())
  if (decision === 'started') {
    // 走真正的批量比价和请求组装，只在开单 IPC 和执行器处停下。
    const batch = await vi.importActual<typeof import('../generationCanvas/components/batchPlanPreview')>('../generationCanvas/components/batchPlanPreview')
    const approval = await vi.importActual<typeof import('../generationCanvas/runner/approvedCanvasRequest')>('../generationCanvas/runner/approvedCanvasRequest')
    calls.confirm.mockImplementationOnce(batch.confirmAndRunPlan)
    vi.mocked(approveCanvasRequests).mockImplementationOnce(approval.approveCanvasRequests)
    vi.mocked(consentCanvasShots).mockImplementationOnce(async ({ shots }) => shots.map(shot => `canvas-${shot.runRecordId}`))
    vi.mocked(runGenerationNodesByPlan).mockResolvedValueOnce({ totalCount: 1, skipped: [], successes: [], failures: [] })
  }
  calls.spend.mockImplementationOnce(async () => {
    expect(read()).toStrictEqual(before)
    expect(calls.confirm).not.toHaveBeenCalled()
    expect(consentCanvasShots).not.toHaveBeenCalled()
    expect(runGenerationNodesByPlan).not.toHaveBeenCalled()
    return decision === 'started'
  })
  const result = await presentStoryboard({ ...input(), anotherTake: true })
  expect(result).toMatchObject({ status: 'presented', decision, shotIds: ['shot-1'] })
  expect(calls.spend).toHaveBeenCalledOnce()
  const extras = { modelKey, archetype, resolution: '720p', aspect_ratio: '9:16', archetypeInput: { image_urls: urls } }
  expect(calls.spend.mock.calls[0][0]).toMatchObject({
    planRows: [{ id: 'shot:shot-1', checked: true }],
    price: [{ rowId: 'shot:shot-1', request: { vendorKey: 'apimart', request: {
      kind: 'image_to_video', extras,
    } } }],
  })
  expect(calls.single).not.toHaveBeenCalled()
  if (decision === 'declined') {
    expect(calls.confirm).not.toHaveBeenCalled()
    expect(consentCanvasShots).not.toHaveBeenCalled()
    expect(runGenerationNodesByPlan).not.toHaveBeenCalled()
    expect(read()).toStrictEqual(before)
    return
  }
  expect(calls.confirm).toHaveBeenCalledOnce()
  expect(consentCanvasShots).toHaveBeenCalledOnce()
  const { shots } = vi.mocked(consentCanvasShots).mock.calls[0]![0]
  expect(shots).toHaveLength(1)
  const { runRecordId, approved } = shots[0]!
  expect(shots[0]).toMatchObject({ nodeId: id, vendor: 'apimart', approved: {
    requests: [{ kind: 'image_to_video', prompt, extras: { ...extras, idempotencyKey: runRecordId, forceRerun: true } }],
    awaits: [],
  } })
  expect(result).toMatchObject({ operations: [`canvas-${runRecordId}`] })
  expect(runGenerationNodesByPlan).toHaveBeenCalledOnce()
  const [enqueued, options] = vi.mocked(runGenerationNodesByPlan).mock.calls[0]!
  expect(enqueued.waves.flat()).toEqual([id])
  expect(options.canvasConsents).toEqual(new Map([[id, { runRecordId, approved }]]))
  expect(shotNodes()).toMatchObject([{ id, prompt, result: { id: 'v1' } }])
})

it('文稿重做 · 他点了取消，旧版和方案都不动', async () => {
  const { id, scope } = reviseCompletedShot()
  calls.spend.mockResolvedValue(false)
  expect(await presentStoryboard(scope)).toMatchObject({ decision: 'declined' })
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.confirm).not.toHaveBeenCalled()
  expect(shotNodes()).toMatchObject([{ id, result: { id: 'v1' } }])
  expect(design().plan.shots[0]?.prompt).toContain('两三枝绿叶')
})

it.each(['declined', 'started'] as const)('文稿重做 · 补余遇到两张失败卡，只给手里还没有结果的那张报价 %s', async decision => {
  const graph = useGenerationCanvasStore.getState()
  const [kept, empty] = plan.shots.map(shot => graph.addNode({
    kind: 'image', prompt: shot.prompt, meta: { storyboardDesignId: 'run', shotId: shot.shotId },
  }))
  graph.addNodeResult(kept.id, { id: 'v1', createdAt: 1, type: 'image', url: 'https://fixture.invalid/v1.png' })
  for (const { id } of [kept, empty]) graph.setNodeStatus(id, 'error', 'offline')
  expect(shotNodes()).toMatchObject([
    { id: kept.id, status: 'error', result: { id: 'v1' } },
    { id: empty.id, status: 'error' },
  ])

  calls.spend.mockResolvedValueOnce(decision === 'started')
  const receipt = await presentStoryboard({ ...input(), shotIds: undefined })
  expect(receipt).toMatchObject({ status: 'presented', decision })
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.spend.mock.calls[0][0]).toMatchObject({ planRows: [{ id: 'shot:shot-2', checked: true }] })
  const reply = await presentStoryboardAuthoring('doc', 'p', 'run', undefined, async () => structuredClone(receipt))
  // shots 是本次请求范围。operations 记录交接。此处替身用节点号回传，仅断言个数，实际节点另核。
  expect(reply.shots).toEqual(['shot-1', 'shot-2'])
  expect(reply).not.toHaveProperty('unavailableShots')
  if (decision === 'started') {
    expect(calls.confirm).toHaveBeenCalledOnce()
    expect(calls.confirm.mock.calls[0][0].waves.flat()).toEqual([empty.id])
    expect(reply).toHaveProperty('operations', [expect.any(String)])
  } else {
    expect(calls.confirm).not.toHaveBeenCalled()
    expect(reply).not.toHaveProperty('operations')
  }
  expect(shotNodes().find(node => node.id === kept.id)?.result?.id).toBe('v1')
})

it('文稿重做 · 同样改过，补余不点名仍只出第二镜', async () => {
  const { id, scope } = reviseCompletedShot()
  await presentStoryboard({ ...scope, shotIds: undefined, anotherTake: undefined })
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.spend.mock.calls[0][0]).toMatchObject({ planRows: [{ id: 'shot:shot-2', checked: true }] })
  const second = shotNodes().find(n => n.meta?.shotId === 'shot-2')
  expect(second).toBeDefined()
  expect(calls.confirm.mock.calls[0][0].waves.flat()).toEqual([second!.id])
  expect(shotNodes().find(n => n.id === id)?.result?.id).toBe('v1')
})

it.each([['unchanged', 'Prompt 1'], ['override', 'Keep my hand edit']] as const)('文稿重做 · 一个字没改、他在卡上手改过，都照卡上现在的字再出一版 %s', async (option, prompt) => {
  const { id, scope } = reviseCompletedShot(option)
  expect(await presentStoryboard(scope)).toMatchObject({ decision: 'started', shotIds: ['shot-1'] })
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.confirm.mock.calls[0][0].waves.flat()).toEqual([id])
  expect(shotNodes()).toMatchObject([{ id, prompt, result: { id: 'v1' } }])
})

it('文稿重做 · 旧图还在、今天却缺必填参考，不出卡，说得出缺', async () => {
  const { scope } = reviseCompletedShot('missing')
  expect(await presentStoryboard(scope)).toMatchObject({ decision: 'nothing-to-run', leftOut: [{ shotId: 'shot-1', reason: 'missing-required' }] })
  expect(calls.spend).not.toHaveBeenCalled()
})

it.each(['frozen', 'occupied', 'recoverable'] as const)('文稿重做 · 改后仍受原来的可选范围限制 %s', async state => {
  const { id, scope } = reviseCompletedShot()
  const graph = useGenerationCanvasStore.getState()
  if (state === 'frozen') graph.updateNode(id, { meta: { ...shotNodes()[0]?.meta, frozen: { at: 1, by: 'user' } } })
  if (state === 'recoverable') graph.updateNode(id, { status: 'recoverable' })
  if (state === 'occupied') vi.mocked(canvasOpenRuns).mockResolvedValue([{ nodeId: id, runId: 'running', runRecordId: 'paid', startedAt: 1, reason: 'in_flight', hasTaskId: true }])
  expect(await presentStoryboard(scope)).toMatchObject({ decision: 'nothing-to-run' })
  expect(calls.spend).not.toHaveBeenCalled()
  expect(calls.confirm).not.toHaveBeenCalled()
})

it('文稿重做 · 改过字也好、带别的口令也好，没写「再出一版」就一张不出', async () => {
  const { scope } = reviseCompletedShot()
  for (const anotherTake of [undefined, false, 'true', 1]) {
    expect(await presentStoryboard({ ...scope, anotherTake, force: true, written: ['shot-1'] }))
      .toMatchObject({ decision: 'nothing-to-run', leftOut: [{ shotId: 'shot-1', reason: 'done' }] })
  }
  expect(calls.spend).not.toHaveBeenCalled()
})

it.each(['version', 'deleted', 'prompt'] as const)('文稿重做 · 开卡后目标变化，不能发到别的卡或版本 %s', async change => {
  const { id, scope } = reviseCompletedShot()
  calls.spend.mockImplementation(async () => {
    const graph = useGenerationCanvasStore.getState()
    if (change === 'version') graph.addNodeResult(id, { id: 'other', createdAt: 2, type: 'image', url: 'https://fixture.invalid/other.png' })
    if (change === 'deleted') graph.deleteNode(id)
    if (change === 'prompt') graph.updateNode(id, { prompt: 'My edit during confirmation' })
    return true
  })
  await expect(presentStoryboard(scope)).rejects.toThrow('storyboard_content_conflict')
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.confirm).not.toHaveBeenCalled()
  if (change === 'deleted') expect(shotNodes()).toHaveLength(0)
})

it('文稿重做 · 宿主按卡查址后发生换版，弹框之前拒绝', async () => {
  const { id, scope } = reviseCompletedShot()
  await expect(presentStoryboard({ ...scope, presentationTargets: [
    { shotId: 'shot-1', nodeId: id, resultId: 'other', versionNo: 2 },
  ] })).rejects.toThrow('storyboard_content_conflict')
  expect(calls.spend).not.toHaveBeenCalled()
  expect(calls.confirm).not.toHaveBeenCalled()
})

it.each(['before', 'during'] as const)('文稿重做 · 补余不替两张同绑定主卡任选一张 %s', async when => {
  const graph = useGenerationCanvasStore.getState()
  const { id } = graph.addNode({ kind: 'image', prompt: 'Prompt 1', meta: { storyboardDesignId: 'run', shotId: 'shot-1' } })
  const duplicate = () => {
    graph.selectNode(id)
    graph.duplicateSelectedNodes()
    expect(shotNodes().filter(n => n.meta?.shotId === 'shot-1')).toHaveLength(2)
  }
  const scope = { ...input(), shotIds: undefined }
  if (when === 'before') {
    duplicate()
    calls.spend.mockResolvedValueOnce(false)
    expect(await presentStoryboard(scope)).toMatchObject({ decision: 'declined' })
    expect(calls.spend.mock.calls[0][0]).toMatchObject({ planRows: [{ id: 'shot:shot-2', checked: true }] })
  } else {
    calls.spend.mockImplementationOnce(async () => {
      duplicate()
      return true
    })
    await expect(presentStoryboard(scope)).rejects.toThrow('storyboard_content_conflict')
  }
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(calls.confirm).not.toHaveBeenCalled()
})

it('文稿重做 · 旧绑定已迁走，补余保留本稿其余镜且不重建迁走的卡', async () => {
  const result = await presentStoryboard({ ...input(), shotIds: undefined, excludedShotIds: ['shot-1'] })
  expect(result).toMatchObject({ decision: 'started', shotIds: ['shot-2'] })
  expect(calls.spend.mock.calls[0][0]).toMatchObject({ planRows: [{ id: 'shot:shot-2' }] })
  expect(shotNodes().map(node => node.meta?.shotId)).toEqual(['shot-2'])
})

it('文稿重做 · 补余排除后只剩改过的旧图，也不能当作点名', async () => {
  const { scope } = reviseCompletedShot()
  expect(await presentStoryboard({ ...scope, shotIds: undefined, anotherTake: undefined, excludedShotIds: ['shot-2'] }))
    .toMatchObject({ decision: 'nothing-to-run', shotIds: ['shot-1'] })
  expect(calls.spend).not.toHaveBeenCalled()
  expect(calls.confirm).not.toHaveBeenCalled()
})

it('文稿重做 · 点名混入已迁走的镜，全组拒绝，一张也不出', async () => {
  await expect(presentStoryboard({ ...input(['shot-1', 'shot-2']), excludedShotIds: ['shot-1'] }))
    .rejects.toThrow('storyboard_content_conflict')
  expect(shotNodes()).toHaveLength(0)
  expect(calls.spend).not.toHaveBeenCalled()
})

it('文稿重做 · 补余整份已迁走时没有卡，也不退回全部镜头', async () => {
  expect(await presentStoryboard({ ...input(), shotIds: undefined, excludedShotIds: ['shot-1', 'shot-2'] }))
    .toMatchObject({ decision: 'nothing-to-run', shotIds: [] })
  expect(shotNodes()).toHaveLength(0)
  expect(calls.spend).not.toHaveBeenCalled()
})

it('文稿重做 · 参考卡迁走后跳过真缺该卡的镜，不把它自动补回来', async () => {
  calls.defaults.mockReturnValue({ modelKey: 'gpt-image-2', modelVendor: 'apimart' })
  editPlan(next => {
    next.anchors = [{ id: 'actor', kind: 'character', carrier: 'visual', name: 'Actor', description: 'Actor' }]
    next.shots[0]!.prompt = 'Actor walks'
    next.shots[0]!.anchorIds = ['actor']
    next.shots[1]!.anchorIds = ['actor'] // 分镜标注不决定送哪张参考，第二镜实际不使用它。
  })
  const result = await presentStoryboard({ ...input(), shotIds: undefined, excludedShotIds: ['actor'] })
  expect(result).toMatchObject({ decision: 'started', shotIds: ['shot-2'] })
  expect(calls.single).not.toHaveBeenCalled()
  expect(calls.spend.mock.calls[0][0]).toMatchObject({ planRows: [{ id: 'shot:shot-2' }] })
  expect(shotNodes().map(node => node.meta?.shotId)).toEqual(['shot-2'])
})

it('rejects a changed target after model preload before any original action writes', async () => {
  calls.preload.mockImplementationOnce(async () => { editPlan(next => { next.title = 'Edited' }); return [] })
  await expect(presentStoryboard(input())).rejects.toThrow('storyboard_content_conflict')
  expect(shotNodes()).toHaveLength(0)
  expect(calls.confirm).not.toHaveBeenCalled()
})
it('preserves project isolation while the original materializer awaits model defaults', async () => {
  calls.defaults.mockImplementationOnce(() => { calls.current = false })
  await expect(presentStoryboard(input())).rejects.toThrow('changed project')
  expect(shotNodes()).toHaveLength(0)
  expect(calls.confirm).not.toHaveBeenCalled()
})
it('must not include a locked completed shot in the Agent batch', async () => {
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', meta: { storyboardDesignId: 'run', shotId: 'shot-1', frozen: { at: 1, by: 'user' } } })
  useGenerationCanvasStore.getState().updateNode(node.id, { result: { id: 'result', createdAt: 1, type: 'image', url: 'https://fixture.invalid/result.png' } })
  await presentStoryboard(input())
  expect(calls.confirm.mock.calls.flatMap(call => call[0].waves.flat())).not.toContain(node.id)
})
it('must stop when the plan changes during original materializer awaits', async () => {
  // 他点了确认以后，每读一次默认模型方案就又变一次：落画布前最后那次等待里的改动也要拦下。
  let consented = false
  calls.spend.mockImplementation(async () => { consented = true; return true })
  calls.defaults.mockImplementation(() => { if (consented) editPlan(next => { next.title += ' again' }) })
  await expect(presentStoryboard(input())).rejects.toThrow()
  expect(calls.confirm).not.toHaveBeenCalled()
})

it('passes a persistent source check separately from the foreground materialization guard', async () => {
  await presentStoryboard(input())
  const guards = calls.confirm.mock.calls[0][1]
  calls.current = false
  await expect(guards.assertCurrent()).rejects.toThrow('changed project')
  await expect(guards.assertAuthorCurrent({ nodes: shotNodes(), edges: [] }, shotNodes()[0].id)).resolves.toBeUndefined()
  editPlan(next => { next.shots[0].prompt = 'changed source after approval' })
  await expect(guards.assertAuthorCurrent({ nodes: shotNodes(), edges: [] }, shotNodes()[0].id)).rejects.toThrow('storyboard_content_conflict')
})


it('A10: another shot changing during preload does not invalidate this shot approval', async () => {
  calls.preload.mockImplementationOnce(async () => { editPlan(next => { next.shots[1].prompt = 'Another shot changed' }); return [] })
  await expect(presentStoryboard(input(['shot-1']))).resolves.toMatchObject({ decision: 'started' })
})
it('A9: runtime author validation targets only the executing node', async () => {
  await presentStoryboard(input(['shot-1', 'shot-2']))
  const guards = calls.confirm.mock.calls[0][1]
  const nodes = shotNodes()
  editPlan(next => { next.shots[1].prompt = 'Changed while queued' })
  await expect(guards.assertAuthorCurrent({ nodes, edges: [] }, nodes.find(n => n.meta?.shotId === 'shot-1')!.id)).resolves.toBeUndefined()
  await expect(guards.assertAuthorCurrent({ nodes, edges: [] }, nodes.find(n => n.meta?.shotId === 'shot-2')!.id)).rejects.toThrow('storyboard_content_conflict')
})
it('复制的成品图不进入助手的参考卡生成和询价', async () => {
  editPlan(next => {
    next.anchors = [{ id: 'actor', kind: 'character', carrier: 'visual', name: 'Actor', description: 'Actor',
      referenceKind: 'image', referenceUrl: 'nomi-local://asset/p/assets/generated/main.png' }]
  })
  const result = await presentStoryboard(input(['actor']))
  expect(result).toMatchObject({ status: 'presented', decision: 'nothing-to-run', leftOut: [{ shotId: 'actor', reason: 'frozen' }] })
  expect(calls.single).not.toHaveBeenCalled()
  expect(calls.spend).not.toHaveBeenCalled()
  expect(calls.confirm).not.toHaveBeenCalled()
  expect(shotNodes()).toEqual([])
})

/** 点了头就真出：参考卡那一波给卡上落图，镜头那一波只记下来。 */
const drawAnchorsWhenSent = (after: () => void = () => undefined) => calls.confirm.mockImplementation(async (batch, options) => {
  const graph = useGenerationCanvasStore.getState()
  for (const id of batch.waves.flat()) {
    if (graph.nodes.find(node => node.id === id)?.meta?.anchorId) graph.addNodeResult(id, { id: `image-${id}`, type: 'image', url: `https://fixture.invalid/${id}.png`, createdAt: 1 })
  }
  after()
  options?.onConsented?.(batch.waves.flat())
  return 'started'
})

it('A5: 参考和镜头一张报价、点一次头；参考先出，镜头带着它、换到能吃参考的模式再发', async () => {
  editPlan(next => {
    next.anchors = [{ id: 'actor', kind: 'character', carrier: 'visual', name: 'Actor', description: 'Actor' }]
    next.shots = next.shots.map(s => ({ ...s, anchorIds: ['actor'], prompt: 'Actor walks', modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 't2v' }))
  })
  // 参考卡早就落在画布上、报过一次价：那份报价记着它。出好以后它换了版，镜头不许因此发不出去。
  const card = useGenerationCanvasStore.getState().addNode({ kind: 'image', meta: { storyboardDesignId: 'run', anchorId: 'actor' } })
  drawAnchorsWhenSent()
  const result = await presentStoryboard({ projectId: 'p', designId: 'run', sourceDocumentId: 'doc', presentationTargets: [presentationTarget('actor', card)] })
  expect(result).toMatchObject({ decision: 'started' })
  expect(calls.single, '参考卡不另弹一张').not.toHaveBeenCalled()
  expect(calls.spend, '他只点一次头').toHaveBeenCalledOnce()
  expect(calls.spend.mock.calls[0][0].planRows.map((row: { id: string }) => row.id)).toEqual(['anchor:actor', 'shot:shot-1', 'shot:shot-2'])
  await vi.waitFor(() => expect(calls.confirm).toHaveBeenCalledTimes(2))
  expect(calls.confirm.mock.calls[0][0].waves.flat(), '参考先出').toEqual([card.id])
  expect(design().plan.shots.every(s => mentionUrlsInOrder(s.prompt).includes(`https://fixture.invalid/${card.id}.png`))).toBe(true)
  expect(design().plan.shots.every(s => s.modeId === undefined && autoReferencedMode(s)?.id === 'omni')).toBe(true)
})

it('A5: 两张参考出来的时候编辑器正开着、自己也接了一遍参考，镜头照样只各带一份', async () => {
  editPlan(next => {
    next.anchors = [
      { id: 'actor', kind: 'character', carrier: 'visual', name: 'Actor', description: 'Actor' },
      { id: 'shop', kind: 'scene', carrier: 'visual', name: 'Shop', description: 'Shop' },
    ]
    next.shots = next.shots.map(s => ({ ...s, anchorIds: ['actor', 'shop'], prompt: 'Actor walks in Shop', modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 't2v' }))
  })
  drawAnchorsWhenSent(() => editPlan(next => Object.assign(next, autoReferenceFromCanvas(next, 'run', useGenerationCanvasStore.getState().nodes, []))))
  await expect(presentStoryboard({ projectId: 'p', designId: 'run', sourceDocumentId: 'doc' })).resolves.toMatchObject({ decision: 'started' })
  expect(calls.spend).toHaveBeenCalledOnce()
  expect(design().plan.shots.every(s => mentionUrlsInOrder(s.prompt).length === 2)).toBe(true)
})

it.each([
  ['没有哪一镜提到它', { modelKey: 'seedance-2-5', modelVendor: 'kie' }, {}, 'Spare', ['actor']],
  ['镜头提到了、默认模型只收文字', {}, { modelKey: 'z-image-turbo', modelVendor: 'apimart' }, 'Actor', []],
])('没有镜头带得上的参考卡：%s，跟镜头一起要的时候不列、不出、也不说摆出来了；点了名才单独问', async (_name, picked, fallback, extra, wanted) => {
  calls.defaults.mockReturnValue(fallback)
  editPlan(next => {
    next.anchors = ['actor', ...(extra === 'Spare' ? ['spare'] : [])].map(id => ({ id, kind: 'character', carrier: 'visual', name: id[0].toUpperCase() + id.slice(1), description: id }))
    next.shots = next.shots.map(s => ({ ...s, prompt: 'Actor walks', ...picked }))
  })
  drawAnchorsWhenSent()
  const result = await presentStoryboard({ projectId: 'p', designId: 'run', sourceDocumentId: 'doc' })
  expect(calls.single).not.toHaveBeenCalled()
  expect(calls.spend.mock.calls[0][0].planRows.map((row: { id: string }) => row.id)).toEqual([...wanted.map(id => `anchor:${id}`), 'shot:shot-1', 'shot:shot-2'])
  expect(result).toMatchObject({ shotIds: [...wanted, 'shot-1', 'shot-2'] })
  await presentStoryboard(input([extra.toLowerCase()]))
  expect(calls.single).toHaveBeenCalledOnce()
})

it('D-0102 助手起的那批里第 2 镜改过：第 2 镜退出本批、第 1 镜照发，回包记 leftOut 且通知说第 2 镜改过没发', async () => {
  const feedback = vi.spyOn(notificationPolicy, 'notify')
  editPlan(next => {
    next.anchors = [{ id: 'actor', kind: 'character', carrier: 'visual', name: 'Actor', description: 'Actor' }]
    next.shots = next.shots.map(s => ({ ...s, anchorIds: ['actor'], prompt: `Actor walks ${s.index}`, modelKey: 'gpt-image-2', modelVendor: 'apimart', params: { resolution: '1K' } }))
  })
  drawAnchorsWhenSent(() => {
    if (calls.confirm.mock.calls.length === 1) {
      editPlan(next => { next.shots[1] = { ...next.shots[1], prompt: 'Actor edited mid-batch' } })
    }
  })
  const result = await presentStoryboard({ projectId: 'p', designId: 'run', sourceDocumentId: 'doc' })
  expect(result).toMatchObject({
    status: 'presented',
    decision: 'started',
    shotIds: ['actor', 'shot-1'],
    leftOut: [{ shotId: 'shot-2', reason: 'changed' }],
  })
  expect(calls.confirm).toHaveBeenCalledTimes(2)
  const sentIds = calls.confirm.mock.calls[1][0].waves.flat()
  expect(sentIds.map((id: string) => shotNodes().find(n => n.id === id)?.meta?.shotId)).toEqual(['shot-1'])
  expect(feedback.mock.calls.map(([n]) => n.message)).toContain(i18n.t('storyboardEditor.batch.editedLeftBatch', { shots: '2', count: 1 }))
})
