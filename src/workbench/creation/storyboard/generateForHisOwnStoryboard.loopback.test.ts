// 助手替他生成分镜里的一镜，从 `generate` 一路走到供应商那头：真工具入口（预检 → 等他点头 → 执行）→ 真规划 → 真窗口处理 →
// 真确认卡的行 → 真 IPC → 真主进程出价与提交 → 进程内假供应商。换掉的只有 Electron 的 ipcMain / ipcRenderer、模型目录接口和他点的那一下。
//
// 分镜有三种来路：助手起草的、他自己新建的、复制出来的。后两种只在文稿里，主进程没有草稿。
// 修之前只有第一种出得来卡，另两种回「3D-BOX 预演查不了，过会儿再试」，再试多少次都一样（0.25.1 起；真用户 12-28 报来过）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, payload: unknown) => unknown>()
  const byContents = new Map<object, object>()
  class FakeBrowserWindow {
    readonly webContents: { id: number; mainFrame: { routingId: number }; isDestroyed(): boolean; getURL(): string; once(): void }
    constructor(id: number) {
      this.webContents = { id, mainFrame: { routingId: 1 }, isDestroyed: () => false, getURL: () => 'file:///app/index.html', once: () => undefined }
      byContents.set(this.webContents, this)
    }
    isDestroyed() { return false }
    static fromWebContents(contents: object) { return byContents.get(contents) ?? null }
  }
  const state: { event: unknown } = { event: undefined }
  return { handlers, FakeBrowserWindow, state }
})
vi.mock('electron', () => ({
  BrowserWindow: ipc.FakeBrowserWindow,
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload: unknown) => unknown) => ipc.handlers.set(channel, handler), on: () => undefined },
  ipcRenderer: {
    invoke: async (channel: string, ...args: unknown[]) => {
      const handler = ipc.handlers.get(channel)
      if (!handler) throw new Error(`no IPC handler for ${channel}`)
      return handler(ipc.state.event, args[0])
    },
    on: () => undefined, removeListener: () => undefined, send: () => undefined, sendSync: () => undefined,
  },
}))

const VENDOR = 'fixture-vendor'
const catalogModels = vi.hoisted(() => ([
  { modelKey: 'fixture-image', labelZh: '假出图', kind: 'image', vendorKey: 'fixture-vendor', meta: { archetypeId: 'agnes-image-2.1' },
    enabled: true, published: true, publishedModes: ['text_to_image'], availability: { usable: true }, createdAt: 't', updatedAt: 't' },
  { modelKey: 'fixture-video', labelZh: '假出片', kind: 'video', vendorKey: 'fixture-vendor', meta: { archetypeId: 'seedance-2' },
    enabled: true, published: true, publishedModes: ['image_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't' },
]))
vi.mock('../../api/modelCatalogApi', () => ({
  listWorkbenchModelCatalogModels: async ({ kind, vendorKey }: { kind?: string; vendorKey?: string } = {}) =>
    catalogModels.filter(model => (!kind || model.kind === kind) && (!vendorKey || model.vendorKey === vendorKey)),
  getWorkbenchAgentModelSnapshot: async (knownRevision?: number) => {
    const revision = getCatalogStoreGeneration()
    if (knownRevision === revision) return { revision }
    const options = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')])
    return { revision, entries: buildAgentModelEntries(options.flat()) }
  },
  listWorkbenchModelCatalogVendors: async () => [{ key: 'fixture-vendor', name: 'Fixture', enabled: true, authType: 'none', createdAt: 't', updatedAt: 't' }],
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: { vendors: 1, enabledVendors: 1, models: 2, enabledModels: 2, mappings: 2, enabledMappings: 2, enabledApiKeys: 0 },
    byKind: ['image', 'video'].map(kind => ({ kind, enabledModels: 1, executableModels: 1 })), issues: [] }),
}))
vi.mock('../../api/vendorPreferenceApi', () => ({ getVendorPreference: async () => ({ orderedVendorKeys: [] }) }))

import { extendedLaneInputs } from '../../../../tests/setup/extendedLanePorts'
import { buildWorld } from '../../../../tests/world'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from '../../../../electron/agentLane/laneExtendedDesktopPorts'
import { setMainWindow } from '../../../../electron/appWindowRegistry'
import * as canvasCore from '../../../../electron/capabilityCore/canvasShotRunApi'
import { CANVAS_TEST_PROJECT as PROJECT, setupCanvasShots } from '../../../../electron/capabilityCore/canvasShotTestUtils'
import { withFixedCatalog } from '../../../../electron/capabilityCore/generationFixedCatalog.testkit'
import { createPiGenerationTransportAdapterForTest } from '../../../../electron/capabilityCore/generationPlanning.testkit'
import { createGenerationPlanningHandler } from '../../../../electron/capabilityCore/mcpGenerationTools'
import { createModuleRegistry } from '../../../../electron/capabilityCore/moduleRegistry'
import type { ProjectLeaseV2 } from '../../../../electron/capabilityCore/projectLease'
import { runtimeBridge } from '../../../../electron/preload/runtimeBridge'
import { createProductionGenerationOperationStore } from '../../../../electron/productionRun/productionGenerationOperationStore'
import { registerProductionRunIpc } from '../../../../electron/productionRun/productionRunIpc'
import { LaneDomainFailure, renderLaneToolFailure } from '../../../../electron/shared/agentLane/laneToolContract'
import { stableShotId } from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { registerTaskIpcHandlers } from '../../../../electron/tasks/taskIpcHandlers'
import { getCatalogStoreGeneration, notifyModelOptionsRefresh, preloadModelOptions } from '../../../config/modelCatalogCache'
import { handleCapabilityApply } from '../../capability/capabilityApplyHandler'
import { buildAgentModelEntries } from '../../generationCanvas/agent/availableModels'
import { updateShotAt, addShot } from '../../generationCanvas/agent/storyboardPlanEdits'
import { DIRECTOR_PREVIEW_META_KEY } from '../../generationCanvas/nodes/director/model/directorNodeMeta'
import { useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { useSpendConfirmStore, type SpendConfirmRequest } from '../../generationCanvas/spend/spendConfirm'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { createProjectSessionTestHarness, testProjectBinding, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../../workbenchStore'
import { runStoryboardBatch } from './exec/storyboardRowActions'
import { deriveStoryboardRowRuntimes } from './exec/storyboardRowStatus'

const PICTURE = `nomi-local://asset/${PROJECT}/assets/out.png`
const binding = testProjectBinding(PROJECT)
const lease = { ...binding, version: 2 } as ProjectLeaseV2
const fixtureModel = (modelId: string, mode: string) => ({ modelId, modes: [mode], parameterSchema: {},
  capabilities: { submitIdempotency: false, query: true, reconcile: true, cancel: true } })
const registry = createModuleRegistry([{
  moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text', 'image'], outputKinds: ['image', 'video'],
  modes: ['text-to-image', 'text-to-video'], parameterSchema: {}, assetInputSchema: { references: { kind: 'image', max: 4 } },
  providers: [{ providerId: VENDOR, models: [fixtureModel('fixture-image', 'text-to-image'), fixtureModel('fixture-video', 'text-to-video')] }],
}])

let leaveWorld: () => void
let h: ReturnType<typeof setupCanvasShots>
let session: ProjectSessionTestHarness
let confirm: ReturnType<typeof vi.fn<(request: SpendConfirmRequest) => Promise<boolean>>>
let assistant: ReturnType<typeof createAssistant>

const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const designOf = (id: string) => designs().find(design => design.id === id)!
const nodes = () => useGenerationCanvasStore.getState().nodes

/** 他此刻站在哪一页说话：创作页带着这份文稿的方案清单，画布页不带。 */
type Page = 'creation' | 'canvas'
function createAssistant() {
  let page: Page = 'creation'
  let seq = 0
  const operations = createProductionGenerationOperationStore(h.service, { listRuns: projectId => h.repository.listRuns(projectId) })
  const planning = createGenerationPlanningHandler(withFixedCatalog({ registry, operations,
    requestRenderer: (op, payload) => handleCapabilityApply(op, payload), requestRendererDecision: (op, payload) => handleCapabilityApply(op, payload) }))
  const generation = createPiGenerationTransportAdapterForTest(binding, { planning, leaseFor: () => lease })
  const ports = createLaneExtendedDesktopPorts({ ...extendedLaneInputs(binding), generation: () => generation,
    directorPreviewBlocks: async (...[operationId, shotIds, candidate]: Parameters<NonNullable<LaneExtendedDesktopPortsInput['directorPreviewBlocks']>>) => {
      const reply = await handleCapabilityApply('director.preview-blocks', { projectId: PROJECT, operationId, ...(shotIds ? { shotIds } : {}),
        candidateReferences: candidate.references, candidateDurations: candidate.durationSeconds }) as { blocks: never }
      return reply.blocks
    },
    context: () => ({ approvalPolicy: { mode: 'direct' }, admissionSurface: page === 'creation' ? 'document' : 'canvas',
      availableModels: catalogModels.map(({ modelKey, kind }) => ({ vendor: VENDOR, modelId: modelKey, kind })),
      ...(page === 'creation' ? { storyboardTarget: { projectId: PROJECT, sourceDocumentId: 'doc', sourceDocumentRevision: 1, sourceDocumentContentHash: 'hash',
        targetKind: 'storyboard', requestId: `turn-${seq}`, plans: designs().map(({ id, title }) => ({ id, title })) } } : {}) }),
  } as unknown as LaneExtendedDesktopPortsInput)
  return {
    async call(from: Page, toolName: string, args: Record<string, unknown>) {
      page = from
      const wire = { toolName, args, toolCallId: `call-${++seq}` }
      const signal = new AbortController().signal
      try {
        await ports.toolLifecycle.prepare(wire, signal)
        await ports.toolLifecycle.approved(wire, async () => undefined, { signal, canAskUser: true, turnId: `turn-${seq}`, userWrote: () => false,
          onProgress: () => undefined, waitForUser: () => { throw new Error('文稿分镜的卡在窗口里自己等人') } } as unknown as Parameters<typeof ports.toolLifecycle.approved>[2])
        const result = await ports.tools.find(tool => tool.name === toolName)!.execute(args, { signal, toolCallId: wire.toolCallId })
        return { ok: result.ok, said: result.ok ? result.text : renderLaneToolFailure(result.failure) }
      } catch (error) {
        if (!(error instanceof LaneDomainFailure)) throw error
        return { ok: false, said: renderLaneToolFailure(error.failure) }
      } finally { ports.toolLifecycle.settled(wire) }
    },
    dispose() { ports.dispose(); generation.dispose() },
  }
}

/** 第 2 镜由他自己定：视频模型、8 秒、首帧放一张图。三种来路都做同样的事。 */
function setSecondShot(designId: string) {
  useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId }, latest => updateShotAt(latest, 1, {
    shotKind: 'video', prompt: '杯子慢慢转过来', durationSec: 8, modelKey: 'fixture-video', modelVendor: VENDOR, variantId: undefined, modeId: 'first',
    referenceBindings: { first_frame: [{ url: PICTURE }] },
  }))
}
async function draftedByAssistant() {
  const drafted = await assistant.call('creation', 'add_shots', { media: 'image', model: `fixture-image@${VENDOR}`, shots: [{ prompt: '桌上一只杯子' }, { prompt: '杯子转过来' }] })
  expect(drafted, drafted.said).toMatchObject({ ok: true })
  const { id } = designs()[0]
  setSecondShot(id)
  return id
}
const STORYBOARDS = [
  ['助手起草的', draftedByAssistant],
  ['他自己新建的', async () => {
    const { id } = useWorkbenchStore.getState().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })!
    useWorkbenchStore.getState().editStoryboardPlan({ documentId: 'doc', designId: id }, latest => {
      const two = latest.shots.length < 2 ? addShot(latest) : latest
      return updateShotAt(two, 0, { shotKind: 'image', prompt: '桌上一只杯子', modelKey: 'fixture-image', modelVendor: VENDOR, variantId: undefined, modeId: 't2i' })
    })
    setSecondShot(id)
    return id
  }],
  ['复制出来的', async () => useWorkbenchStore.getState().duplicateStoryboardDesign(await draftedByAssistant(), 'doc')!.id],
] as const

const shotIdOf = (designId: string, index: number) => stableShotId(designOf(designId).plan.shots[index])
const cardOf = (designId: string, index: number) => nodes().find(node => node.meta?.storyboardDesignId === designId
  && node.meta.shotId === shotIdOf(designId, index) && node.meta.storyboardKeyframe !== true)!
/** 编辑器里那颗「放到画布上」。 */
async function placeOnCanvas(designId: string) {
  const { plan } = designOf(designId)
  const rows = deriveStoryboardRowRuntimes({ plan, designId, nodes: nodes(),
    imageModelOptions: await preloadModelOptions('image', 'any-published'), videoModelOptions: await preloadModelOptions('video', 'any-published') })
  await runStoryboardBatch({ initiator: 'user', documentId: 'doc', designId, plan }, rows, { groupTitle: plan.title, placementOnly: true })
}

beforeEach(async () => {
  notifyModelOptionsRefresh()
  ipc.handlers.clear()
  const world = buildWorld({ builtinSeeds: false, projects: [], catalog: { vendors: [{ key: VENDOR, name: 'Fixture', enabled: true, authType: 'none' }] } })
  const restore = world.activate()
  leaveWorld = () => { restore(); world.cleanup() }
  h = setupCanvasShots({ vendorKey: VENDOR })
  canvasCore.installCanvasShotRuns(h.runs)
  const win = new ipc.FakeBrowserWindow(h.senderId)
  setMainWindow(win as never)
  ipc.state.event = { sender: win.webContents, senderFrame: { routingId: 1, url: 'file:///app/index.html', origin: 'file://' } }
  registerTaskIpcHandlers(async () => { throw new Error('no runtime in this test') }, async () => canvasCore as never)
  registerProductionRunIpc(h.service as never)
  vi.stubGlobal('window', { nomiDesktop: runtimeBridge })
  vi.stubGlobal('fetch', (input: string | URL | Request) => { throw new Error(`network guard: blocked ${String(input instanceof Request ? input.url : input)}`) })
  confirm = vi.fn(async () => true)
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(confirm)
  session = createProjectSessionTestHarness()
  await session.open(PROJECT)
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({})
  assistant = createAssistant()
})
afterEach(() => {
  assistant.dispose()
  session.dispose()
  canvasCore.installCanvasShotRuns(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  leaveWorld()
})

/** 3D-BOX 正在给这张卡渲预演。 */
const previewStillRendering = (nodeId: string) => useGenerationCanvasStore.setState(state => ({ nodes: [...state.nodes, {
  id: 'director', kind: 'director', title: '', prompt: '', position: { x: 0, y: 0 },
  meta: { [DIRECTOR_PREVIEW_META_KEY]: { status: 'rendering', revision: 'r1', updatedAt: 1, targetNodeId: nodeId } },
} as (typeof state.nodes)[number]] }))
const rowsOnCard = () => confirm.mock.calls.at(-1)?.[0].planRows ?? []

describe.each(STORYBOARDS)('助手替他生成一镜：%s分镜', (_from, build) => {
  it('画布上点名第 2 镜：卡出来，卡上写的模型、参数和放的图就是供应商收到的', async () => {
    const designId = await build()
    await placeOnCanvas(designId)

    const reply = await assistant.call('canvas', 'generate', { shotIds: [cardOf(designId, 1).id] })

    expect(reply, reply.said).toMatchObject({ ok: true })
    expect(confirm).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(h.vendor.executes).toHaveLength(1))
    const [{ vendor, request: sent }] = h.vendor.executes
    const extras = sent.extras as Record<string, unknown>
    expect({ vendor, kind: sent.kind, prompt: sent.prompt, model: extras.modelKey, seconds: extras.duration, first: extras.firstFrameUrl, input: extras.archetypeInput })
      .toEqual({ vendor: VENDOR, kind: 'image_to_video', prompt: '杯子慢慢转过来', model: 'fixture-video', seconds: 8, first: PICTURE, input: { first_frame_url: PICTURE } })
    // 卡上那一行的字，和卡拿去算价钱的那一份，都对着真发出去的这一份。
    expect(rowsOnCard()).toMatchObject([{ id: 'shot:shot-2', label: '镜 2 · 杯子慢慢转过来', checked: true,
      detail: [extras.modelLabel, extras.aspect_ratio, extras.resolution, `${extras.duration}s`].join(' · ') }])
    const priced = (confirm.mock.calls[0][0].price as unknown as Array<{ request: { vendorKey: string; request: { extras: Record<string, unknown> } } }>)[0].request
    const { idempotencyKey: _key, projectId: _project, ...sameAsPriced } = extras
    expect({ vendor: priced.vendorKey, extras: priced.request.extras }).toEqual({ vendor, extras: sameAsPriced })
  })

  it.each([
    ['创作页点名第 2 镜', 'creation', (designId: string) => ({ operationId: designId, shotIds: [shotIdOf(designId, 1)] }), ['shot:shot-2']],
    ['画布页说整份都生成', 'canvas', (designId: string) => ({ operationId: designId }), ['shot:shot-1', 'shot:shot-2']],
  ] as const)('%s：卡出来，他取消就一笔都不发', async (_how, page, args, rows) => {
    const designId = await build()
    confirm.mockResolvedValue(false)

    const reply = await assistant.call(page, 'generate', args(designId))

    expect(reply, reply.said).toMatchObject({ ok: true })
    expect(rowsOnCard().map(row => row.id)).toEqual(rows)
    expect(reply.said).toContain('"outcome":"declined"')
    expect(h.vendor.executes).toEqual([])
  })

  it('3D-BOX 预演还没好的那一镜照旧拦：卡不出、不花钱；别的镜不受牵连', async () => {
    const designId = await build()
    await placeOnCanvas(designId)
    previewStillRendering(cardOf(designId, 1).id)

    const blocked = await assistant.call('canvas', 'generate', { shotIds: [cardOf(designId, 1).id] })

    expect(blocked.ok).toBe(false)
    expect(blocked.said).toContain('still rendering')
    expect(confirm).not.toHaveBeenCalled()
    expect(await assistant.call('canvas', 'generate', { shotIds: [cardOf(designId, 0).id] })).toMatchObject({ ok: true })
    expect(rowsOnCard().map(row => row.id)).toEqual(['shot:shot-1'])
  })
})
