// 「助手对着文稿里的一份分镜做事」共用的搭台：真工具入口（预检 → 等他点头 → 执行）→ 真规划 → 真窗口处理 → 真确认卡的行 →
// 真 IPC → 真主进程出价与提交 → 进程内假供应商。换掉的只有 Electron 的 ipcMain / ipcRenderer、模型目录接口和他点的那一下。
// 出卡、查、停、补几份测试都用这一份，三种来路的分镜也只在这里造。
import { afterEach, beforeEach, expect, vi } from 'vitest'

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

export const VENDOR = 'fixture-vendor'
const catalogModels = vi.hoisted(() => ([
  { modelKey: 'fixture-image', labelZh: '假出图', kind: 'image', vendorKey: 'fixture-vendor', meta: { archetypeId: 'agnes-image-2.1' },
    enabled: true, published: true, publishedModes: ['text_to_image'], availability: { usable: true }, createdAt: 't', updatedAt: 't' },
  { modelKey: 'fixture-video', labelZh: '假出片', kind: 'video', vendorKey: 'fixture-vendor', meta: { archetypeId: 'seedance-2' },
    enabled: true, published: true, publishedModes: ['image_to_video'], availability: { usable: true }, createdAt: 't', updatedAt: 't' },
]))
vi.mock('../../../api/modelCatalogApi', () => ({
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
vi.mock('../../../api/vendorPreferenceApi', () => ({ getVendorPreference: async () => ({ orderedVendorKeys: [] }) }))

import { extendedLaneInputs } from '../../../../../tests/setup/extendedLanePorts'
import { buildWorld } from '../../../../../tests/world'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from '../../../../../electron/agentLane/laneExtendedDesktopPorts'
import { setMainWindow } from '../../../../../electron/appWindowRegistry'
import { createCanvasLedger } from '../../../../../electron/capabilityCore/canvasLedger'
import * as canvasCore from '../../../../../electron/capabilityCore/canvasShotRunApi'
import { CANVAS_TEST_PROJECT, setupCanvasShots, vendorRefusal } from '../../../../../electron/capabilityCore/canvasShotTestUtils'
import type { CanvasTaskResult } from '../../../../../electron/capabilityCore/canvasTransportProvider'
import { withFixedCatalog } from '../../../../../electron/capabilityCore/generationFixedCatalog.testkit'
import { createPiGenerationTransportAdapterForTest } from '../../../../../electron/capabilityCore/generationPlanning.testkit'
import { createGenerationPlanningHandler } from '../../../../../electron/capabilityCore/mcpGenerationTools'
import { createModuleRegistry } from '../../../../../electron/capabilityCore/moduleRegistry'
import type { ProjectLeaseV2 } from '../../../../../electron/capabilityCore/projectLease'
import { resetEventLogStateForTests, setEventLogProjectDirResolverForTests } from '../../../../../electron/events/eventLogRepository'
import { registerEventsIpc } from '../../../../../electron/events/eventsIpc'
import { runtimeBridge } from '../../../../../electron/preload/runtimeBridge'
import { createProductionGenerationOperationStore } from '../../../../../electron/productionRun/productionGenerationOperationStore'
import { registerProductionRunIpc } from '../../../../../electron/productionRun/productionRunIpc'
import { LaneDomainFailure, renderLaneToolFailure } from '../../../../../electron/shared/agentLane/laneToolContract'
import { unknownSubmissionShotLabels } from '../../../../../electron/shared/productionShotPhase'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { CANVAS_SHOTS_WITHDRAWN_OP } from '../../../../../electron/shared/contracts/canvasHandOver'
import { registerTaskIpcHandlers } from '../../../../../electron/tasks/taskIpcHandlers'
import { getCatalogStoreGeneration, notifyModelOptionsRefresh, preloadModelOptions } from '../../../../config/modelCatalogCache'
import { handleCapabilityApply } from '../../../capability/capabilityApplyHandler'
import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { updateShotAt, addShot } from '../../../generationCanvas/agent/storyboardPlanEdits'
import { isGenerationNodeBusy } from '../../../generationCanvas/components/canvasProductionScope'
import { setCanvasEventProjectIdProvider, settleCanvasEventAppends } from '../../../generationCanvas/events/canvasEventEmitter'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { initStopRemovedCards } from '../../../generationCanvas/runner/stopRemovedCards'
import { useSpendConfirmStore, type SpendConfirmRequest } from '../../../generationCanvas/spend/spendConfirm'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { createProjectSessionTestHarness, testProjectBinding, type ProjectSessionTestHarness } from '../../../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../../../workbenchStore'
import { runStoryboardBatch } from '../exec/storyboardRowActions'
import { deriveStoryboardRowRuntimes } from '../exec/storyboardRowStatus'

export const PROJECT = CANVAS_TEST_PROJECT
export const PICTURE = `nomi-local://asset/${PROJECT}/assets/out.png`
const binding = testProjectBinding(PROJECT)
const lease = { ...binding, version: 2 } as ProjectLeaseV2
const fixtureModel = (modelId: string, mode: string) => ({ modelId, modes: [mode], parameterSchema: {},
  capabilities: { submitIdempotency: false, query: true, reconcile: true, cancel: true } })
const registry = createModuleRegistry([{
  moduleId: 'generation.single-shot', version: '1.0.0', inputKinds: ['text', 'image'], outputKinds: ['image', 'video'],
  modes: ['text-to-image', 'text-to-video'], parameterSchema: {}, assetInputSchema: { references: { kind: 'image', max: 4 } },
  providers: [{ providerId: VENDOR, models: [fixtureModel('fixture-image', 'text-to-image'), fixtureModel('fixture-video', 'text-to-video')] }],
}])

/** 这一条测试里的 Nomi：主进程那一侧、窗口、他手里那张确认卡、助手。`reopen` 会换掉前两样。 */
export const nomi = {} as {
  main: ReturnType<typeof setupCanvasShots>
  confirm: ReturnType<typeof vi.fn<(request: SpendConfirmRequest) => Promise<boolean>>>
  assistant: ReturnType<typeof createAssistant>
}
let leaveWorld: () => void
let leaveCanvas: () => void
let session: ProjectSessionTestHarness

export const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
export const designOf = (id: string) => designs().find(design => design.id === id)!
export const nodes = () => useGenerationCanvasStore.getState().nodes

/** 他此刻站在哪一页说话：创作页带着这份文稿的方案清单，画布页不带。 */
type Page = 'creation' | 'canvas'
function createAssistant() {
  let page: Page = 'creation'
  let seq = 0
  const { repository, service } = nomi.main
  // 停、读画布那几笔的口子与 generationDomain.ts 同一种接法。
  const stop = (projectId: string, canvasRunIds: readonly string[]) => canvasCore.stopCanvasRuns({ projectId, canvasRunIds })
  const operations = createProductionGenerationOperationStore(service, { listRuns: projectId => repository.listRuns(projectId), stopCanvasRuns: stop })
  const readRun = (runId: string) => { try { return repository.read(PROJECT, runId) } catch { return undefined } }
  const planning = createGenerationPlanningHandler(withFixedCatalog({ registry, operations,
    requestRenderer: (op, payload) => handleCapabilityApply(op, payload), requestRendererDecision: (op, payload) => handleCapabilityApply(op, payload),
    unknownShotsOf: operation => unknownSubmissionShotLabels(readRun(operation.operationId)),
    canvasRunStatusOf: (_operation, _lease, runId) => readRun(runId)?.status,
    readCanvasRun: (_operation, _lease, runId) => readRun(runId),
    nodesOnTimeline: () => new Set<string>(),
    canvasLedger: createCanvasLedger({ rootOf: () => nomi.main.root, readRun: (projectId, runId) => repository.read(projectId, runId), stop }) }))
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
      // 「停止任务 · 不能撤销」那张确认卡弹不弹（闸只读这一句）。
      let asksFirst = false
      try {
        await ports.toolLifecycle.prepare(wire, signal)
        asksFirst = !ports.toolLifecycle.nothingToRevoke(wire.toolCallId)
        await ports.toolLifecycle.approved(wire, async () => undefined, { signal, canAskUser: true, turnId: `turn-${seq}`, userWrote: () => false,
          onProgress: () => undefined, waitForUser: () => { throw new Error('文稿分镜的卡在窗口里自己等人') } } as unknown as Parameters<typeof ports.toolLifecycle.approved>[2])
        const result = await ports.tools.find(tool => tool.name === toolName)!.execute(args, { signal, toolCallId: wire.toolCallId })
        return result.ok ? { ok: true, asksFirst, said: [result.text, result.nextAction?.userSees].filter(Boolean).join('\n') }
          : { ok: false, asksFirst, said: renderLaneToolFailure(result.failure) }
      } catch (error) {
        if (!(error instanceof LaneDomainFailure)) throw error
        return { ok: false, asksFirst, said: renderLaneToolFailure(error.failure) }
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
  const drafted = await nomi.assistant.call('creation', 'add_shots', { media: 'image', model: `fixture-image@${VENDOR}`, shots: [{ prompt: '桌上一只杯子' }, { prompt: '杯子转过来' }] })
  expect(drafted, drafted.said).toMatchObject({ ok: true })
  const { id } = designs()[0]
  setSecondShot(id)
  return id
}
export const STORYBOARDS = [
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

export const shotIdOf = (designId: string, index: number) => stableShotId(designOf(designId).plan.shots[index])
export const cardOf = (designId: string, index: number) => nodes().find(node => node.meta?.storyboardDesignId === designId
  && node.meta.shotId === shotIdOf(designId, index) && node.meta.storyboardKeyframe !== true)!
/** 编辑器里那颗「放到画布上」。 */
export async function placeOnCanvas(designId: string) {
  const { plan } = designOf(designId)
  const rows = deriveStoryboardRowRuntimes({ plan, designId, nodes: nodes(),
    imageModelOptions: await preloadModelOptions('image', 'any-published'), videoModelOptions: await preloadModelOptions('video', 'any-published') })
  await runStoryboardBatch({ initiator: 'user', documentId: 'doc', designId, plan }, rows, { groupTitle: plan.title, placementOnly: true })
}

/** 主进程起来：账本、收据和画布那台都从项目夹里来；同一个项目夹再起一次就是关掉重开。 */
function startMain(root?: string) {
  ipc.handlers.clear()
  const main = setupCanvasShots({ vendorKey: VENDOR, ...(root ? { root } : {}), notifyWithdrawn: async notice => handleCapabilityApply(CANVAS_SHOTS_WITHDRAWN_OP, notice) })
  canvasCore.installCanvasShotRuns(main.runs)
  setEventLogProjectDirResolverForTests(() => main.root)
  registerTaskIpcHandlers(async () => { throw new Error('no runtime in this test') }, async () => canvasCore as never)
  registerProductionRunIpc(main.service as never)
  registerEventsIpc()
  nomi.main = main
  nomi.assistant = createAssistant()
}

/** 他把 Nomi 关掉再打开：窗口里的一切从存过的画布和分镜重新来，主进程只剩盘上的账。供应商那头照旧。 */
export async function reopen() {
  const canvas = useGenerationCanvasStore.getState()
  const saved = structuredClone({ nodes: canvas.nodes, edges: canvas.edges, groups: canvas.groups })
  const storyboards = structuredClone(useWorkbenchStore.getState().storyboardDesignsByDocumentId)
  const { root, vendor } = nomi.main
  await settleCanvasEventAppends(PROJECT)
  nomi.assistant.dispose()
  startMain(root)
  nomi.main.vendor.answer = vendor.answer
  nomi.main.vendor.poll = vendor.poll
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  useGenerationCanvasStore.getState().restoreSnapshot({ ...saved, selectedNodeIds: [] }, PROJECT)
  useWorkbenchStore.getState().hydrateStoryboardDesigns(storyboards)
  nomi.main.runs.recoverOrphans(PROJECT)
}

/** 他回到项目列表：窗口还在，手上没有打开的项目，问它这个项目的事一律答不上来。 */
export const projectClosed = { close: () => session.close(), open: () => session.open(PROJECT) }

type Held = { kind: string; done: (result: CanvasTaskResult) => void }
const held: Held[] = []
const outcome = (id: string, kind: string, status: 'succeeded' | 'queued' | 'running') => ({ id, kind, status, raw: {},
  assets: status === 'succeeded' ? [{ type: kind.endsWith('video') ? 'video' as const : 'image' as const, url: PICTURE }] : [] })
const kindOf = (call: number) => nomi.main.vendor.executes[call - 1].request.kind

/** 供应商收下以后一直在做，做完才回话。`finish` 把手上的一次都交出来，之后来的照旧先收着。 */
export function vendorKeepsWorking() {
  nomi.main.vendor.answer = call => new Promise(done => { held.push({ kind: kindOf(call), done }) })
  return { finish: () => { for (const [index, { kind, done }] of held.splice(0).entries()) done(outcome(`done-${index}`, kind, 'succeeded')) } }
}
/** 供应商当场给取件号，之后问一次答一次「还在做」。`busyFrom` = 从第几笔起说「现在满了，过会儿再来」。 */
export function vendorHandsOutTickets(busyFrom = Infinity) {
  nomi.main.vendor.answer = async call => {
    if (call >= busyFrom) throw vendorRefusal(429, 'concurrent task limit reached, please retry later')
    return outcome(`ticket-${call}`, kindOf(call), 'queued')
  }
  nomi.main.vendor.poll = id => outcome(id, 'text_to_image', 'running')
}
/** 没收尾的都让它出完：供应商那条排队道和窗口里的整批是整个进程共用的，留着会卡住下一条。 */
async function vendorFinishesEverything() {
  nomi.main.vendor.answer = async call => outcome(`late-${call}`, kindOf(call), 'succeeded')
  nomi.main.vendor.poll = id => outcome(id, 'text_to_image', 'succeeded')
  for (const { kind, done } of held.splice(0)) done(outcome('late', kind, 'succeeded'))
  await vi.waitFor(() => expect([...useGenerationQueueStore.getState().entries.filter(entry => entry.state === 'queued' || entry.state === 'running').map(entry => entry.nodeId),
    ...nodes().filter(node => isGenerationNodeBusy(node)).map(node => node.id)]).toEqual([]), { timeout: 10_000, interval: 50 })
}

beforeEach(async () => {
  notifyModelOptionsRefresh()
  const world = buildWorld({ builtinSeeds: false, projects: [], catalog: { vendors: [{ key: VENDOR, name: 'Fixture', enabled: true, authType: 'none' }] } })
  const restore = world.activate()
  leaveWorld = () => { restore(); world.cleanup() }
  startMain()
  const win = new ipc.FakeBrowserWindow(nomi.main.senderId)
  setMainWindow(win as never)
  ipc.state.event = { sender: win.webContents, senderFrame: { routingId: 1, url: 'file:///app/index.html', origin: 'file://' } }
  vi.stubGlobal('window', { nomiDesktop: runtimeBridge })
  vi.stubGlobal('fetch', (input: string | URL | Request) => { throw new Error(`network guard: blocked ${String(input instanceof Request ? input.url : input)}`) })
  nomi.confirm = vi.fn(async () => true)
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(nomi.confirm)
  session = createProjectSessionTestHarness()
  await session.open(PROJECT)
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }, PROJECT)
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  setCanvasEventProjectIdProvider(() => PROJECT)
  leaveCanvas = initStopRemovedCards()
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({})
})
afterEach(async () => {
  await vendorFinishesEverything()
  leaveCanvas()
  nomi.assistant.dispose()
  session.dispose()
  await settleCanvasEventAppends(PROJECT)
  setCanvasEventProjectIdProvider(() => null)
  canvasCore.installCanvasShotRuns(null)
  resetEventLogStateForTests()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  leaveWorld()
})
