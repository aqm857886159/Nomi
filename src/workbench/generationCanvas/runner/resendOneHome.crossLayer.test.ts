// 跨层：画布单节点 ↑「再发一次」从渲染入口一路走到假供应商——
// 真控制器（confirmAndRunNode）→ 真 taskApi / productionRunApi → 真预加载桥 → 真 IPC 处理器（任务、制作 Run）→ 真主进程单镜 Run → 进程内假供应商。
// 只有 Electron 的 ipcMain / ipcRenderer 换成同进程转发；钱数以供应商收到的 POST 计。
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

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
// 目录解析不是这里要钉的东西：拿不到目录 = 信任节点上钉的供应商（catalogTaskResolve 的既有退路）。
vi.mock('../../api/modelCatalogApi', async (original) => ({
  ...await original<typeof import('../../api/modelCatalogApi')>(),
  listWorkbenchModelCatalogVendors: async () => { throw new Error('no catalog bridge in tests') },
}))

import { CANVAS_TEST_PROJECT as PROJECT, canvasTestRequest, setupCanvasShots } from '../../../../electron/capabilityCore/canvasShotTestUtils'
import * as canvasCore from '../../../../electron/capabilityCore/canvasShotRunApi'
import { registerTaskIpcHandlers } from '../../../../electron/tasks/taskIpcHandlers'
import { registerProductionRunIpc } from '../../../../electron/productionRun/productionRunIpc'
import { setMainWindow } from '../../../../electron/appWindowRegistry'
import { runtimeBridge } from '../../../../electron/preload/runtimeBridge'
import { canvasRunIdFor, openCanvasRuns } from '../../../../electron/productionRun/canvasShotRunIndex'
import { markSingleShotAttention } from '../../../../electron/productionRun/singleShotRunLifecycle'
import { jobAwaitsRetrieval } from '../../../../electron/shared/productionShotPhase'
import type { RunCommand } from '../../../../electron/shared/contracts/productionRunTypes'
import { batchPlacement } from '../components/batchPlacement'
import { confirmAndRunPlan } from '../components/batchPlanPreview'
import { planCanvasGenerationScope } from './generationScopeFacts'
import { confirmAndRunNode } from './generationRunController'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from './generationQueueStore'
import { confirmGenerationResend, type SpendConfirmRequest, useSpendConfirmStore } from '../spend/spendConfirm'
import { canvasResendDecide } from '../../api/taskApi'
import { productionRunApi } from '../../production/productionRunApi'
import { releaseUnknownSubmission } from '../../production/releaseUnknownSubmission'
import { buildProductionRunView } from '../../production/productionRunView'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { useToastStore } from '../../../ui/toast'
import { retiredModelFor } from '../../../../electron/shared/modelRetirement'
import { findExecutableModel } from '../../../../electron/catalog/executableModel'
import { peekGenerationNodeModelOptions, hasUsableModelForGenerationNode } from '../adapters/modelOptionsAdapter'
import { parseVendorErrorFromMessage } from '../../../../electron/shared/generationFailureWire'
import type { PriceCandidate } from '../spend/useNodePricePreview'
import { registerOnboardingIpc } from '../../../../electron/ai/onboarding/onboardingIpc'
import { buildWorld } from '../../../../tests/world'
import { readCatalog } from '../../../../electron/catalog/catalogStore'
import { quoteFinalRequest, quoteSpendLine } from '../../../../electron/ai/onboarding/vendorPricePreview'
import { ledgerShotPriceOf } from '../../../../electron/productionRun/shotPricing'
import { spendAuthorizationGates } from '../../../../electron/shared/productionSpendAuthority'
import { priceTotalsForDisplay, priceTotalsText, printableQuote, sendCostPrinted } from '../spend/sendCostFormat'
import i18n from '../../../i18n'
import React from 'react'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { useAgentPanelSpendCard, type AgentPanelSpendCard } from '../../ai/v4/useAgentPanelSpendCard'
import type { PendingSpendHandOverInput } from '../../../desktop/productionRunBridgeTypes'
import { registerProductionActionIpc } from '../../../../electron/productionRun/productionActionIpc'
import * as pendingCore from '../../../../electron/capabilityCore/appIntegrationSpendConfirm'
import { createCanvasHandOver } from '../../../../electron/capabilityCore/canvasHandOver'
import { landingThatBinds } from '../../../../electron/productionRun/landFirstTestUtils'
import { handOverShotsOp } from '../../capability/productionHandOverShotsOp'
import { captureApprovedGenerationInputs } from './runProjectDelivery'
import { currentPresentation } from '../../../../electron/shared/productionGenerationPresentation'
import { HAND_OVER_SHOTS_OP } from '../../../../electron/shared/contracts/canvasHandOver'

const RESEND_LABEL = () => i18n.t('generationCommon.observability.action.releaseRegenerate.main')
const queued = (id: string) => ({ id, kind: 'text_to_image' as const, status: 'queued' as const, assets: [], raw: {} })

let session: ProjectSessionTestHarness
let h: ReturnType<typeof setupCanvasShots>
let confirm: ReturnType<typeof vi.fn>
let reconcileTaskHandler: ((job: { providerTaskId?: string }) => Promise<{ status?: string; assets?: Array<{ type?: string; url?: string }>; error?: string }>) | null = null

beforeEach(async () => {
  resetCatalogStoreForTests()
  seedModelCatalogForTests({
    ok: true,
    counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
    byKind: [],
    issues: [],
  } as Parameters<typeof seedModelCatalogForTests>[0], [
    {
      kind: 'image',
      requiredMode: 'text_to_image',
      options: [{ vendor: 'acme', modelKey: 'img-model', label: 'img-model', value: 'img-model', kind: 'image' }],
    },
  ])
  reconcileTaskHandler = null
  ipc.handlers.clear()
  h = setupCanvasShots({
    quote: entry => restorePrices ? ledgerShotPriceOf(quoteSpendLine(entry, readCatalog('shared')).price) : { known: false },
    reconcileProviderTask: async (job) => {
      if (reconcileTaskHandler) return reconcileTaskHandler(job)
      return { status: 'queued' }
    },
  })
  vi.stubEnv('NOMI_SETTINGS_DIR', h.root)
  canvasCore.installCanvasShotRuns(h.runs)
  const win = new ipc.FakeBrowserWindow(h.senderId)
  setMainWindow(win as never)
  ipc.state.event = { sender: win.webContents, senderFrame: { routingId: 1, url: 'file:///app/index.html', origin: 'file://' } }
  registerTaskIpcHandlers(async () => { throw new Error('no runtime in this test') }, async () => canvasCore as never)
  registerProductionRunIpc(h.service as never)
  vi.stubGlobal('window', { nomiDesktop: runtimeBridge })
  // 进程级网闸：这条链上任何真网络请求（本机回环以外）一律抛——钱只能落在进程内假供应商上。
  const realFetch = globalThis.fetch
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(`network guard: blocked ${url.hostname}`)
    return realFetch(input, init)
  })
  confirm = vi.fn(async () => true)
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(confirm as never)
  session = createProjectSessionTestHarness()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  await session.open(PROJECT)
})
afterEach(() => {
  resetCatalogStoreForTests()
  reconcileTaskHandler = null
  restorePrices?.()
  session?.dispose()
  canvasCore.installCanvasShotRuns(null)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

// 金丝雀：网闸真的装上了（先跑它，再跑别的）。
it('网闸金丝雀：本机回环以外的请求在这条链上发不出去', () => {
  expect(() => fetch('https://api.example.invalid/v1/images/generations')).toThrow(/network guard: blocked api\.example\.invalid/)
})

function addImageNode() {
  const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: 'a red cube' })
  useGenerationCanvasStore.getState().updateNode(node.id, { meta: { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme' } })
  return node.id
}
const resendCards = () => confirm.mock.calls.filter(([request]) => (request as { confirmLabel?: string }).confirmLabel === RESEND_LABEL())

// 目录和规格价交测试世界的主人写入。在同一设置目录变价，预览、封存和发出前都读它。
let rate = 7
let restorePrices: (() => void) | undefined
let priceSettings: string | undefined
const imagePrice = (cost: number) => ({
  vendorKey: 'acme',
  modelKey: 'img-model',
  labelZh: 'img-model',
  enabled: true,
  kind: 'image',
  pricing: { cost, enabled: true, specCosts: [{ enabled: true, cost: 12, specKey: 'aspectRatio:16:9' }] },
})
function priceWorld(start: number) {
  rate = start
  const world = buildWorld({ builtinSeeds: false, projects: [], catalog: {
    vendors: [{ key: 'acme', name: 'Acme', enabled: true, authType: 'none', providerKind: 'openai-compatible', baseUrlHint: 'https://acme.invalid' }],
    models: [imagePrice(start)],
    mappings: [{ vendorKey: 'acme', modelKey: 'img-model', taskKind: 'text_to_image', name: 'image', enabled: true, create: { method: 'POST', path: '/v1/images', body: { model: 'img-model', prompt: '{{prompt}}', n: 1 } } }],
  } })
  priceSettings = world.settingsDir
  const restore = world.activate()
  restorePrices = () => { restore(); world.cleanup(); restorePrices = undefined; priceSettings = undefined }
}
function setPrice(next: number | null) {
  if (next !== null) rate = next
  if (!priceSettings) throw new Error('price fixture missing')
  buildWorld({ settingsDir: priceSettings, builtinSeeds: false, projects: [], catalog: { models: [next === null ? { ...imagePrice(7), pricing: { enabled: false, cost: 0, specCosts: [] } } : imagePrice(next)] } }).cleanup()
}

it.each(['batch-increase', 'retry-increase', 'batch-same', 'retry-same', 'batch-cancel', 'batch-after'] as const)(
  '卡片到主账 %s',
  async (path) => {
    const id = addImageNode()
    const nodeIds = [id, addImageNode()]
    const retry = path.startsWith('retry')
    priceWorld(retry ? 3 : 7)
    let opened = 0
    registerOnboardingIpc()
    confirm.mockImplementation(async (req: SpendConfirmRequest & { price: readonly PriceCandidate[] }) => {
      // 新卡展示主进程给的逐行报价。旧版红例走原先的只读预览 IPC。
      const items =
        req.quoted ??
        (await Promise.all(
          req.price.map(async ({ request, rowId }) => ({
            vendorKey: request?.vendorKey ?? '',
            rowId,
            price: request
              ? ((await ipc.handlers.get('nomi:onboarding:vendor-price-preview')!(ipc.state.event, request)) as ReturnType<
                  typeof quoteFinalRequest
                >)
              : null,
          })),
        ))
      const amounts = items.map((x) => ledgerShotPriceOf(x.price))
      const totals = priceTotalsForDisplay(items)
      const printed = priceTotalsText(totals, i18n.language, 'credits', i18n.t.bind(i18n))
      expect(amounts).toEqual(req.price.map(() => ({ known: true, amount: rate })))
      expect(printed.bare).toBeTruthy()
      opened += 1
      if (path.endsWith('increase') && (!retry || opened === 2)) setPrice(19)
      if (path === 'batch-cancel') {
        setPrice(19)
        return false
      }
      return true
    })
    const placement = batchPlacement({ kind: 'selection', nodeIds })
    const plan = planCanvasGenerationScope('group', nodeIds, useGenerationCanvasStore.getState())
    const initial = await confirmAndRunPlan(plan, {
      placement,
      initiator: 'user',
      onConsented: () => {
        if (retry) setPrice(7)
        if (path === 'batch-after') setPrice(19)
      },
    })
    if (retry) expect(h.vendor.executes).toHaveLength(0)
    const final = retry ? await confirmAndRunNode(id, { initiator: 'user' }) : initial
    const receipts = nodeIds.map((key) => {
      const node = useGenerationCanvasStore.getState().nodes.find((n) => n.id === key)
      const runKey = node?.runs?.[0]?.id
      const run = runKey ? h.repository.read(PROJECT, canvasRunIdFor(runKey)) : null
      return {
        status: node?.status,
        knownMaximum: run ? spendAuthorizationGates(run).flatMap((g) => g.authorizationEnvelope.jobs.map((j) => j.price.maximum)) : [],
        approvals: run ? h.repository.readApprovals(PROJECT, run.runId).length : 0,
      }
    })
    expect(opened).toBe(retry ? 2 : 1)
    const count = path.endsWith('same') ? (retry ? 1 : 2) : 0
    expect(h.vendor.executes).toHaveLength(count)
    expect(receipts.flatMap((row) => row.knownMaximum)).toEqual(Array(count).fill(7))
    expect(receipts.map((row) => row.approvals)).toEqual([count >= 1 ? 1 : 0, count === 2 ? 1 : 0])
    expect(final).toBe(path === 'batch-cancel' ? 'declined' : 'started')
  },
)

it.each([0, 1])('同一张卡只核最终选中的模板 %s', async requested => {
  priceWorld(7)
  const id = addImageNode()
  const nodeId = id, runRecordId = 'two-templates', projectId = PROJECT
  const first = canvasTestRequest(id, 'first', { aspectRatio: '16:9' })
  const second = canvasTestRequest(id, 'second', { aspectRatio: '1:1' })
  const quote = await previewRow(id, second)
  expect(ledgerShotPriceOf(quote.price)).toEqual({ known: true, amount: 7 })
  const catalog = readCatalog('shared')
  const amounts = [first, second].map(request => ledgerShotPriceOf(quoteFinalRequest({
    vendorKey: 'acme', request: { ...request, kind: 'text_to_image' },
  }, catalog)))
  expect(amounts).toEqual([{ known: true, amount: 19 }, { known: true, amount: 7 }])
  const identity = { nodeId, runRecordId }
  await runtimeBridge.tasks.canvasConsent({ projectId, shots: [{
    ...identity, vendor: 'acme', quoteId: quote.quoteId, approved: { requests: [first, second], awaits: [] },
    shownPrice: { known: true, amount: 19 },
  }] })
  const send = () => runtimeBridge.tasks.canvasSubmit({ ...identity, projectId, fill: { request: requested, values: {} } })
  if (requested === 0) {
    const failure = await send().then(() => null, (error: Error) => parseVendorErrorFromMessage(error.message))
    expect(failure).toMatchObject({ code: 'generation_input_changed', reason: 'generation_requote_required' })
    await expect(send()).rejects.toThrow('canvas_generation_withdrawn')
  } else {
    await expect(send()).resolves.toMatchObject({ status: 'succeeded' })
    await expect(send()).resolves.toMatchObject({ status: 'succeeded' })
  }
  const runId = canvasRunIdFor(runRecordId)
  expect(h.repository.readApprovals(projectId, runId)).toHaveLength(requested)
  expect(h.vendor.executes).toHaveLength(requested)
  if (requested) expect(h.repository.read(projectId, runId)?.budget.authorized).toBe(7)
})

async function previewRow(nodeId: string, request = canvasTestRequest(nodeId)) {
  const rows = [{ nodeId, request: { vendorKey: 'acme', request: { ...request, prompt: '' } } }]
  const lines = await runtimeBridge.tasks.canvasQuote({ projectId: PROJECT, rows })
  expect(lines[0].quoteId).toEqual(expect.any(String))
  return lines[0]
}

it('卡片引用在单镜批准后遇到涨价也须释放预留，再点重试还会问', async () => {
  priceWorld(7)
  let sent = 0
  h = setupCanvasShots({
    quote: entry => ledgerShotPriceOf(quoteSpendLine(entry, readCatalog('shared')).price),
    transport: {
      networkTransport: 'app-fetch',
      execute: async (_payload, options) => {
        await Promise.resolve()
        setPrice(19)
        await options.beforeSend!()
        sent += 1
        throw new Error('unexpected transport')
      },
      fetchResult: async () => { throw new Error('unexpected poll') },
    },
  })
  canvasCore.installCanvasShotRuns(h.runs)
  const id = addImageNode()
  await expect(confirmAndRunNode(id, { initiator: 'agent' })).resolves.toBe('started')
  const node = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === id)
  expect(node?.status).toBe('error')
  const runId = canvasRunIdFor(node!.runs![0].id)
  expect(h.repository.read(PROJECT, runId)?.budget).toMatchObject({ authorized: 7, reserved: 0, actual: 0 })
  expect(Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations).map(row => row.status)).toEqual(['released'])
  expect(h.repository.readApprovals(PROJECT, runId)).toHaveLength(1)
  confirm.mockResolvedValueOnce(false)
  await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('declined')
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(sent).toBe(0)
})

it.each(['uncheck', 'switch'] as const)('卡片引用在取消一行或切换项目后不能补发 %s', async choice => {
  priceWorld(7)
  const nodeIds = [addImageNode(), addImageNode()]
  const rows = nodeIds.map(id => ({ id, label: id, checked: true }))
  let removed: string | undefined
  confirm.mockImplementationOnce(async (req: SpendConfirmRequest) => {
    removed = (req.quoted?.[1] as { quoteId?: string } | undefined)?.quoteId
    if (choice === 'switch') await session.open('another-project')
    else req.onPlanToggle!(rows[1], false)
    return true
  })
  const outcome = await confirmAndRunPlan(planCanvasGenerationScope('group', nodeIds, useGenerationCanvasStore.getState()), {
    placement: batchPlacement({ kind: 'selection', nodeIds }), initiator: 'user', itemized: { rows },
  })
  expect(outcome).toBe(choice === 'switch' ? 'unavailable' : 'started')
  expect(removed).toEqual(expect.any(String))
  await expect(runtimeBridge.tasks.canvasSubmit({
    projectId: PROJECT, nodeId: nodeIds[1], runRecordId: 'removed', vendor: 'acme', request: canvasTestRequest(nodeIds[1]), quoteId: removed,
  })).rejects.toThrow('generation_requote_required')
  expect(h.vendor.executes.map(item => item.request.extras?.nodeId)).toEqual(choice === 'switch' ? [] : [nodeIds[0]])
})

it.each([7, 19])('报价卡打开时同节点新交了一笔，再发确认时目录价 %i 仍要核原价', async next => {
  priceWorld(7)
  const id = addImageNode()
  useGenerationCanvasStore.getState().updateNode(id, { status: 'error', error: 'generation_requote_required' })
  const answer = h.vendor.answer
  h.vendor.answer = async call => call === 1 ? queued('late-b') : answer(call)
  confirm.mockImplementationOnce(async (req: SpendConfirmRequest) => {
    expect(req.quoted?.[0]).toMatchObject({ quoteId: expect.any(String) })
    expect(ledgerShotPriceOf(req.quoted![0].price)).toEqual({ known: true, amount: 7 })
    // 同一节点另一个批次的 B 在这张卡开着时排到了。第一张卡没有同意替换 B。
    h.consent([{ nodeId: id, runRecordId: 'late-b' }])
    await h.take(id, 'late-b')
    return true
  }).mockImplementationOnce(async () => {
    expect(h.vendor.executes).toHaveLength(1)
    setPrice(next)
    return true
  })

  await confirmAndRunNode(id, { initiator: 'user' })
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(resendCards()).toHaveLength(1)
  const node = useGenerationCanvasStore.getState().nodes.find(n => n.id === id)!
  const runId = canvasRunIdFor(node.runs![0].id)
  const run = h.repository.read(PROJECT, runId)
  const ok = next === 7
  expect(h.vendor.executes).toHaveLength(ok ? 2 : 1)
  expect(h.repository.readApprovals(PROJECT, runId)).toHaveLength(ok ? 1 : 0)
  expect(node.status).toBe(ok ? 'success' : 'error')
  if (ok) {
    expect(run?.budget.authorized).toBe(7)
    expect(Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations)).toHaveLength(1)
    expect(spendAuthorizationGates(run!).flatMap(g => g.authorizationEnvelope.jobs.map(j => j.price.maximum))).toEqual([7])
  } else {
    expect(run).toBeFalsy()
    expect(node.error).toContain('generation_requote_required')
    expect(h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: id }).map(row => row.runId)).toEqual([canvasRunIdFor('late-b')])
  }
})

it.each(['cancel', 'rise', 'same'] as const)('变价被拦后同节点仍有在途任务，重试 %s 一张卡展示并绑定新报价', async choice => {
  priceWorld(19)
  const id = addImageNode()
  const answer = h.vendor.answer
  h.vendor.answer = async call => call === 1 ? queued('in-flight') : answer(call)
  await h.submit(id, 'previous')
  useGenerationCanvasStore.getState().updateNode(id, { status: 'error', error: 'generation_requote_required' })
  confirm.mockImplementationOnce(async () => {
    if (choice === 'rise') setPrice(31)
    return choice !== 'cancel'
  })

  await confirmAndRunNode(id, { initiator: 'user' })

  expect(confirm).toHaveBeenCalledTimes(1)
  expect(resendCards()).toHaveLength(1)
  expect(h.vendor.executes).toHaveLength(choice === 'same' ? 2 : 1)
  if (choice !== 'same') {
    expect(h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: id }).map(row => row.runId)).toEqual([canvasRunIdFor('previous')])
  }
  const request = confirm.mock.calls[0][0] as SpendConfirmRequest
  expect(request.quoted?.[0]).toMatchObject({ quoteId: expect.any(String) })
  expect(ledgerShotPriceOf(request.quoted![0].price)).toEqual({ known: true, amount: 19 })
})

it('U2：卡开着时同节点冒出一笔 B，这一次确认只算卡上那一笔；B 被主进程拒、再问一次，供应商不多收', async () => {
  const id = addImageNode()
  // A：这个节点上一笔还在供应商那边跑（窗口重载过，渲染层的节点已经空闲）。
  h.vendor.answer = async call => queued(`accepted-${call}`)
  // B（第 2 笔）一直在跑；别的一查就出片——多发出去的那一笔会落成「成功」，数 POST 就能看出来。
  h.vendor.poll = (taskId) => taskId === 'accepted-2' ? queued(taskId) : ({ ...queued(taskId), status: 'succeeded', assets: [{ type: 'image', url: `nomi-local://asset/${PROJECT}/assets/out.png` }] })
  await h.submit(id, 'run-a')
  expect(h.vendor.executes).toHaveLength(1)
  confirm.mockImplementationOnce(async () => {
    // 卡开着：A 收尾了，排在后面的批次那一镜（人在批量卡上同意过的）轮到这个节点、交出去了——这就是 B。
    await canvasCore.pollCanvasShot({ projectId: PROJECT, runRecordId: 'run-a', senderId: h.senderId })
    h.consent([{ nodeId: id, runRecordId: 'run-b' }])
    await h.take(id, 'run-b')
    expect(h.vendor.executes).toHaveLength(2)
    return true
  }).mockImplementationOnce(async () => false)

  await confirmAndRunNode(id, { initiator: 'user' })

  // 第一次确认只认卡打开那一刻的 A：B 没被放行，供应商只收过 A、B 两笔。
  expect(h.vendor.executes).toHaveLength(2)
  expect(h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: id }).map(entry => entry.runId)).toEqual([canvasRunIdFor('run-b')])
  // B 被拒后照现有流程再问一次（第二张卡），人取消就一笔都不发。
  expect(resendCards()).toHaveLength(2)
})

it('确认卡上那一笔还在跑的 A：A 真的被放下、新的一笔真的发出去，供应商只多收这一次', async () => {
  const id = addImageNode()
  h.vendor.answer = async call => call === 1 ? queued('accepted-1') : ({ id: `sync-${call}`, kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: `nomi-local://asset/${PROJECT}/assets/out.png` }], raw: {} })
  await h.submit(id, 'run-a')

  await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('started')

  expect(resendCards()).toHaveLength(1)
  expect(h.vendor.executes).toHaveLength(2)
  expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.status).toBe('success')
})

it('D1：第一次生成、节点上没有没收尾的 → 不弹重发卡，照常发一笔', async () => {
  const id = addImageNode()

  await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('started')

  expect(resendCards()).toHaveLength(0)
  expect(h.vendor.executes).toHaveLength(1)
})

it('D3：不是人发起的遇到还在跑的 → 主进程拒，渲染层自报 user 也换不来放行', async () => {
  const id = addImageNode()
  h.vendor.answer = async call => queued(`accepted-${call}`)
  await h.submit(id, 'run-a')

  await expect(confirmAndRunNode(id, { initiator: 'agent' })).rejects.toMatchObject({ code: 'node_generation_in_flight' })
  // 绕过控制器、直接拿 IPC 报「我是人」：没有决定号的提交照样被拒。
  await expect(runtimeBridge.tasks.canvasSubmit({
    projectId: PROJECT, nodeId: id, runRecordId: 'forged', vendor: 'acme',
    request: { kind: 'text_to_image', prompt: 'x', extras: { projectId: PROJECT, nodeId: id } },
  } as never)).rejects.toThrow(/node_generation_in_flight/)
  expect(resendCards()).toHaveLength(0)
  expect(h.vendor.executes).toHaveLength(1)
})

it('放行只认清单：确认 X 后渲染层夹带 Y、不带号、编造号都不放行 Y；X 真发出，Y 仍须再问', async () => {
  const x = addImageNode()
  const y = addImageNode()
  h.vendor.answer = async () => { throw new Error('acme create failed: socket hang up') }
  await h.submit(x, 'run-x').catch(() => undefined)
  await h.submit(y, 'run-y').catch(() => undefined)
  const jobOf = (runRecordId: string) => h.repository.read(PROJECT, canvasRunIdFor(runRecordId))!.jobs[0]
  expect([jobOf('run-x').status, jobOf('run-y').status]).toEqual(['submission_unknown', 'submission_unknown'])
  // 只改渲染层送出的负载：夹带命令和原命令都继续经过真桥、真 IPC、真服务。
  const command = runtimeBridge.productionRuns.command
  const outsideStatuses: string[] = []
  vi.spyOn(runtimeBridge.productionRuns, 'command').mockImplementationOnce(async (projectId, runId, raw) => {
    const release = raw as RunCommand
    for (const resendDecisionId of [release.payload.resendDecisionId, undefined, 'made-up']) {
      await command(PROJECT, canvasRunIdFor('run-y'), {
        ...release, commandId: globalThis.crypto.randomUUID(),
        expectedRevision: h.repository.read(PROJECT, canvasRunIdFor('run-y'))!.revision,
        payload: { ...release.payload, jobId: jobOf('run-y').jobId, resendDecisionId },
      }).catch(() => undefined)
      outsideStatuses.push(jobOf('run-y').status)
    }
    return command(projectId, runId, raw)
  })
  h.vendor.answer = async call => ({ id: `sync-${call}`, kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: `nomi-local://asset/${PROJECT}/assets/out.png` }], raw: {} })

  await expect(confirmAndRunNode(x, { initiator: 'user', resend: true })).resolves.toBe('started')

  expect(outsideStatuses).toEqual(['submission_unknown', 'submission_unknown', 'submission_unknown'])
  expect(jobOf('run-x').status).toBe('needs_attention')
  expect(jobOf('run-y').status).toBe('submission_unknown')
  expect(h.vendor.executes).toHaveLength(3)
  expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === x)?.status).toBe('success')
  expect(resendCards()).toHaveLength(1)

  confirm.mockImplementationOnce(async () => false)
  await expect(confirmAndRunNode(y, { initiator: 'user' })).resolves.toBe('declined')
  expect(resendCards()).toHaveLength(2)
  expect(jobOf('run-y').status).toBe('submission_unknown')
  expect(h.vendor.executes).toHaveLength(3)
})

it('#189：已提交但待取回（needs_attention + output_retrieval_failed + providerTaskId）：直调无决定号被拒，点 ↑ 提示仍可免费取回，取消保持 1 笔，确认才发第 2 笔', async () => {
  const id = addImageNode()
  h.vendor.answer = async call => call === 1
    ? queued('accepted-unretrieved-1')
    : ({ id: `sync-${call}`, kind: 'text_to_image', status: 'succeeded', assets: [{ type: 'image', url: `nomi-local://asset/${PROJECT}/assets/out.png` }], raw: {} })
  await h.submit(id, 'run-a')
  const runId = canvasRunIdFor('run-a')
  const seeded = h.repository.read(PROJECT, runId)!
  markSingleShotAttention(h.repository, PROJECT, runId, seeded.jobs[0]!.jobId, { cause: new Error('download interrupted') })
  const job = h.repository.read(PROJECT, runId)!.jobs[0]!
  expect(job).toMatchObject({ status: 'needs_attention', errorCode: 'output_retrieval_failed', providerTaskId: 'accepted-unretrieved-1' })
  expect(jobAwaitsRetrieval(job)).toBe(true)
  expect(openCanvasRuns(h.root, id)).toEqual([{ runId }])

  // 伪造直调 IPC（无 decisionId）必须被拒，vendor POST 保持 1。
  await expect(runtimeBridge.tasks.canvasSubmit({
    projectId: PROJECT, nodeId: id, runRecordId: 'forged-unretrieved', vendor: 'acme',
    request: { kind: 'text_to_image', prompt: 'a red cube', extras: { projectId: PROJECT, nodeId: id } },
  } as never)).rejects.toThrow(/node_generation_in_flight/)
  expect(h.vendor.executes).toHaveLength(1)

  // 点 ↑ 弹重发卡且文案明说旧单仍可免费取回；取消保持 creates=1。
  confirm.mockImplementationOnce(async () => false)
  await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('declined')
  expect(resendCards()).toHaveLength(1)
  expect(resendCards()[0]?.[0]).toMatchObject({ message: i18n.t('generationCommon.spend.resend.unretrieved') })
  expect(h.vendor.executes).toHaveLength(1)
  expect(openCanvasRuns(h.root, id)).toEqual([{ runId }])

  // 再次点 ↑ 并确认 → 发出新单，creates=2。
  confirm.mockImplementationOnce(async () => true)
  await expect(confirmAndRunNode(id, { initiator: 'user' })).resolves.toBe('started')
  expect(resendCards()).toHaveLength(2)
  expect(h.vendor.executes).toHaveLength(2)
  expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.status).toBe('success')
})

it.each([false, true])('核对中的画布镜确认后释放旧单且只发 1 笔新请求（卡片附原价 %s）', async quoted => {
  if (quoted) priceWorld(7)
  const id = addImageNode()
  h.vendor.answer = async () => { throw new Error('acme create failed: socket hang up') }
  await h.submit(id, 'run-reconciling').catch(() => undefined)
  const runId = canvasRunIdFor('run-reconciling')
  const seeded = h.repository.read(PROJECT, runId)!
  const jobId = seeded.jobs[0]!.jobId
  h.repository.execute(PROJECT, runId, {
    commandId: 'seed-reconciling-cross-layer',
    expectedRevision: seeded.revision,
    type: 'job.status',
    payload: { jobId, status: 'reconciling', patch: { providerTaskId: 'task-reconciling-cross' } },
    issuedAt: '2026-10-02T12:00:00.000Z',
  })
  expect(h.repository.read(PROJECT, runId)!.jobs[0]!.status).toBe('reconciling')
  expect(h.vendor.executes).toHaveLength(1)

  h.vendor.answer = async call => ({
    id: `sync-${call}`,
    kind: 'text_to_image',
    status: 'succeeded',
    assets: [{ type: 'image', url: `nomi-local://asset/${PROJECT}/assets/out.png` }],
    raw: {},
  })

  await expect(confirmAndRunNode(id, { initiator: 'user', resend: true })).resolves.toBe('started')

  expect(resendCards()).toHaveLength(1)
  expect(h.repository.read(PROJECT, runId)!.jobs[0]).toMatchObject({ status: 'needs_attention', errorCode: 'user_checked_abandoned' })
  expect(h.vendor.executes).toHaveLength(2)
  expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === id)?.status).toBe('success')
})

it.each(['price', 'prompt'] as const)('stale-resend-%s：重发卡打开后报价或原输入失效，保留核对中的旧单和预占', async change => {
  priceWorld(7)
  const id = addImageNode()
  const answer = h.vendor.answer
  h.vendor.answer = async call => {
    if (call === 1) throw new Error('acme create failed: socket hang up')
    return answer(call)
  }
  await h.submit(id, 'previous').catch(() => undefined)
  const runId = canvasRunIdFor('previous')
  const seeded = h.repository.read(PROJECT, runId)!
  const jobId = seeded.jobs[0]!.jobId
  h.repository.execute(PROJECT, runId, {
    commandId: 'seed-reconciling-stale-resend',
    expectedRevision: seeded.revision,
    type: 'job.status',
    payload: { jobId, status: 'reconciling', patch: { providerTaskId: 'task-reconciling' } },
    issuedAt: '2026-10-02T12:00:00.000Z',
  })
  const hold = () => Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations).find(row => row.jobId === jobId)
  const priorHold = hold()
  expect(priorHold).toMatchObject({ amount: 7, status: 'unsettled' })
  expect(h.vendor.executes).toHaveLength(1)

  const createDraft = vi.spyOn(h.service, 'createGenerationDraft')
  const feedback = vi.spyOn(useToastStore.getState(), 'push')
  confirm.mockImplementationOnce(async (req: SpendConfirmRequest) => {
    expect(req.quoted?.[0]).toMatchObject({ quoteId: expect.any(String) })
    expect(ledgerShotPriceOf(req.quoted![0].price)).toEqual({ known: true, amount: 7 })
    if (change === 'price') setPrice(19)
    else useGenerationCanvasStore.getState().updateNode(id, { prompt: 'a blue cube' })
    return true
  })
  const outcome = await confirmAndRunNode(id, { initiator: 'user', resend: true })

  expect(resendCards()).toHaveLength(1)
  const after = h.repository.read(PROJECT, runId)!
  expect.soft(after.jobs[0]).toMatchObject({ jobId, status: 'reconciling', providerTaskId: 'task-reconciling' })
  expect.soft(hold()).toEqual(priorHold)
  expect.soft(after.budget.unsettled).toBe(7)
  expect.soft(h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: id }).map(row => row.runId)).toEqual([runId])
  expect.soft(createDraft).not.toHaveBeenCalled()
  expect.soft(h.vendor.executes).toHaveLength(1)
  expect.soft(outcome).toBe('unavailable')
  const reason = change === 'price'
    ? i18n.t('generationCommon.observability.error.generationPriceChanged')
    : i18n.t('generationCommon.observability.error.storyboardContentChanged')
  expect(feedback).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: expect.stringContaining(reason) }))
})

it('原画布卡片已删除时，取消保持 submission_unknown，确认仅放弃旧记录并释放预占且 0 新请求', async () => {
  const id = addImageNode()
  h.vendor.answer = async () => { throw new Error('acme create failed: socket hang up') }
  await h.submit(id, 'run-deleted-node').catch(() => undefined)
  const runId = canvasRunIdFor('run-deleted-node')
  const seeded = h.repository.read(PROJECT, runId)!
  const jobId = seeded.jobs[0]!.jobId
  expect(seeded.jobs[0]!.status).toBe('submission_unknown')
  expect(h.vendor.executes).toHaveLength(1)

  // 删除原画布卡片后，任务中心视图切为「放弃记录」并提示已删卡无法重发。
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  expect(buildProductionRunView(seeded, undefined, { targetNodeMissing: true })).toMatchObject({
    primaryAction: 'abandon-unknown',
    descriptionKey: 'generationCommon.production.description.submissionUnknownNodeDeleted',
  })

  // 第一次取消：保持 submission_unknown，供应商 POST 仍为 1。
  confirm.mockImplementationOnce(async () => false)
  const firstDecision = await canvasResendDecide({
    projectId: PROJECT,
    resend: true,
    initiator: 'user',
    resultUnknown: true,
    production: { runId, jobId },
  })
  expect(firstDecision.action).toBe('ask')
  if (firstDecision.action !== 'ask') throw new Error('expected ask decision')
  await expect(confirmGenerationResend({ resultUnknown: firstDecision.resultUnknown, kind: 'other', nodeDeleted: true })).resolves.toBe(false)
  expect(confirm.mock.calls.at(-1)?.[0]).toMatchObject({
    title: i18n.t('generationCommon.spend.resend.deletedNode.title'),
    message: i18n.t('generationCommon.spend.resend.deletedNode.message'),
    confirmLabel: i18n.t('generationCommon.spend.resend.deletedNode.confirm'),
  })
  expect(h.repository.read(PROJECT, runId)!.jobs[0]!.status).toBe('submission_unknown')
  expect(h.vendor.executes).toHaveLength(1)

  // 再次点「放弃记录」并确认：经真 IPC 放弃旧记录并释放预占，但绝不向供应商发第 2 笔请求。
  confirm.mockImplementationOnce(async () => true)
  const secondDecision = await canvasResendDecide({
    projectId: PROJECT,
    resend: true,
    initiator: 'user',
    resultUnknown: true,
    production: { runId, jobId },
  })
  expect(secondDecision.action).toBe('ask')
  if (secondDecision.action !== 'ask') throw new Error('expected ask decision')
  await expect(confirmGenerationResend({ resultUnknown: secondDecision.resultUnknown, kind: 'other', nodeDeleted: true })).resolves.toBe(true)
  for (const entry of secondDecision.release) {
    await releaseUnknownSubmission(PROJECT, entry.runId, entry.jobId, productionRunApi, secondDecision.decisionId)
  }

  const after = h.repository.read(PROJECT, runId)!
  expect(after.jobs[0]).toMatchObject({ status: 'needs_attention', errorCode: 'user_checked_abandoned' })
  const ledger = h.repository.readBudgetLedger(PROJECT, runId)
  const activeHolds = Object.values(ledger.reservations).filter(entry => entry.jobId === jobId && (entry.status === 'unsettled' || entry.status === 'reserved'))
  expect(activeHolds).toHaveLength(0)
  expect(after.budget.unsettled).toBe(0)
  expect(after.budget.reserved).toBe(0)
  expect(h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: id })).toEqual([])
  expect(h.vendor.executes).toHaveLength(1)
})

it('已有任务号、核对中（reconciling）且模型不可用时：取消 0 变化，确认重发不放旧账、呈报模型不可用且不返 started，晚到查单仍可接回', async () => {
  const id = addImageNode()
  h.vendor.answer = async () => { throw new Error('acme create failed: socket hang up') }
  await h.submit(id, 'run-reconciling-offline').catch(() => undefined)
  const runId = canvasRunIdFor('run-reconciling-offline')
  const seeded = h.repository.read(PROJECT, runId)!
  const jobId = seeded.jobs[0]!.jobId

  // 给这笔结果不明的任务补上供应商任务号，再经真 IPC 点「已找到，继续跟踪」进入 reconciling 并挂起延迟查单。
  h.repository.execute(PROJECT, runId, {
    commandId: 'seed-provider-task-id-for-reconcile',
    expectedRevision: seeded.revision,
    type: 'job.patch',
    payload: { jobId, patch: { providerTaskId: 'task-reconciling-offline' } },
    issuedAt: '2026-10-02T12:00:00.000Z',
  })
  let resolvePoll!: (value: { status: string; assets: Array<{ type: string; url: string }> }) => void
  const pollStarted = new Promise<void>((resolve) => {
    reconcileTaskHandler = () => {
      resolve()
      return new Promise((done) => { resolvePoll = done })
    }
  })
  const beforeReconcile = h.repository.read(PROJECT, runId)!
  await runtimeBridge.productionRuns.command(PROJECT, runId, {
    commandId: globalThis.crypto.randomUUID(),
    expectedRevision: beforeReconcile.revision,
    type: 'job.reconcile',
    payload: { jobId, outcome: 'found' },
    issuedAt: new Date().toISOString(),
  })
  await pollStarted

  const reconciling = h.repository.read(PROJECT, runId)!
  expect(reconciling.jobs[0]).toMatchObject({ status: 'reconciling', providerTaskId: 'task-reconciling-offline' })
  const initialLedger = h.repository.readBudgetLedger(PROJECT, runId)
  const initialHold = Object.values(initialLedger.reservations).find((entry) => entry.jobId === jobId)
  expect(initialHold?.status).toBe('unsettled')
  expect(reconciling.budget.unknownInFlight).toBe(1)

  // 模拟当前画布模型已断连 / 空模型目录。
  seedModelCatalogForTests({
    ok: true,
    counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
    byKind: [],
    issues: [],
  } as Parameters<typeof seedModelCatalogForTests>[0], [
    { kind: 'image', requiredMode: 'text_to_image', options: [] },
  ])
  const toastSpy = vi.spyOn(useToastStore.getState(), 'push')

  // 1) 取消时 0 变化。
  confirm.mockImplementationOnce(async () => false)
  await expect(confirmAndRunNode(id, { initiator: 'user', resend: true })).resolves.toBe('declined')
  expect(h.repository.read(PROJECT, runId)!.jobs[0]!.status).toBe('reconciling')
  expect(h.repository.read(PROJECT, runId)!.budget.unknownInFlight).toBe(1)
  expect(toastSpy).not.toHaveBeenCalled()
  expect(Object.keys(useGenerationQueueStore.getState().batches)).toHaveLength(0)

  // 2) 确认重发：活卡写放弃前先跑生成准备检查 → 保留 reconciling 与 unsettled 预占，直接呈现 modelUnavailable，返回 unavailable 而非 started。
  confirm.mockImplementationOnce(async () => true)
  await expect(confirmAndRunNode(id, { initiator: 'user', resend: true })).resolves.toBe('unavailable')
  const stillOpen = h.repository.read(PROJECT, runId)!
  expect(stillOpen.jobs[0]).toMatchObject({ status: 'reconciling', providerTaskId: 'task-reconciling-offline' })
  expect(stillOpen.budget.unknownInFlight).toBe(1)
  const stillHold = Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations).find((entry) => entry.jobId === jobId)
  expect(stillHold?.status).toBe('unsettled')
  expect(h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: id }).map((entry) => entry.runId)).toEqual([runId])
  expect(Object.keys(useGenerationQueueStore.getState().batches)).toHaveLength(0)
  expect(h.vendor.executes).toHaveLength(1)
  expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
    type: 'error',
    reason: 'generation-precheck-failed',
    message: i18n.t('generationCommon.observability.releaseConfirm.blockedKeepOpen', {
      reason: i18n.t('generationCommon.composer.modelUnavailable'),
    }),
  }))

  // 3) 延迟查单随后报成功：旧单仍未被放弃，照常接回并落地产物。
  resolvePoll({ status: 'succeeded', assets: [{ type: 'image', url: `nomi-local://asset/${PROJECT}/assets/out.png` }] })
  await vi.waitFor(() => {
    expect(h.repository.read(PROJECT, runId)!.jobs[0]!.status).toBe('adopted')
  })
  expect(h.repository.read(PROJECT, runId)!.artifacts.some((artifact) => artifact.jobId === jobId && artifact.status === 'adopted' && artifact.projectRelativePath === 'assets/out.png')).toBe(true)
  expect(h.vendor.executes).toHaveLength(1)
})

it('无任务号 submission_unknown 且模型不可用时：确认重发同样保留旧单与预占，呈现模型不可用且不返 started', async () => {
  const id = addImageNode()
  h.vendor.answer = async () => { throw new Error('acme create failed: socket hang up') }
  await h.submit(id, 'run-unknown-offline').catch(() => undefined)
  const runId = canvasRunIdFor('run-unknown-offline')
  const jobId = h.repository.read(PROJECT, runId)!.jobs[0]!.jobId

  seedModelCatalogForTests({
    ok: true,
    counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
    byKind: [],
    issues: [],
  } as Parameters<typeof seedModelCatalogForTests>[0], [
    { kind: 'image', requiredMode: 'text_to_image', options: [] },
  ])
  const toastSpy = vi.spyOn(useToastStore.getState(), 'push')
  confirm.mockImplementationOnce(async () => true)

  await expect(confirmAndRunNode(id, { initiator: 'user', resend: true })).resolves.toBe('unavailable')

  const after = h.repository.read(PROJECT, runId)!
  expect(after.jobs[0]!.status).toBe('submission_unknown')
  expect(after.budget.unknownInFlight).toBe(1)
  const hold = Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations).find((entry) => entry.jobId === jobId)
  expect(hold?.status).toBe('unsettled')
  expect(Object.keys(useGenerationQueueStore.getState().batches)).toHaveLength(0)
  expect(h.vendor.executes).toHaveLength(1)
  expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
    type: 'error',
    reason: 'generation-precheck-failed',
    message: i18n.t('generationCommon.observability.releaseConfirm.blockedKeepOpen', {
      reason: i18n.t('generationCommon.composer.modelUnavailable'),
    }),
  }))
})

it('旧图卡仅后继可用：任务中心确认重发前保留原单与预占，不代换模型或误报 started', async () => {
  const fixture = new URL('../../../../tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes/canvas.json', import.meta.url)
  useGenerationCanvasStore.getState().restoreSnapshot(JSON.parse(readFileSync(fixture, 'utf8')), PROJECT)
  const graph = useGenerationCanvasStore.getState()
  expect(graph).toMatchObject({ isReady: true, projectId: PROJECT })
  const node = graph.nodes.find((candidate) => candidate.kind === 'image')!
  const vendor = 'apimart'
  const original = 'gemini-2.5-flash-image-preview'
  expect(node.meta).toMatchObject({ modelVendor: vendor, modelKey: original })
  const successor = retiredModelFor(vendor, original)!.successor!
  expect(successor).toMatchObject({ vendorKey: vendor, modelKey: 'gemini-nano-banana-2.1-ext' })
  const option = { vendor, modelKey: successor.modelKey, label: successor.modelKey, value: successor.modelKey, kind: 'image' as const }
  const catalog = {
    vendors: [{ key: vendor, enabled: true }],
    models: [{ vendorKey: vendor, modelKey: successor.modelKey, kind: 'image', enabled: true }],
    apiKeysByVendor: {}, mappings: [],
  } as unknown as NonNullable<Parameters<typeof findExecutableModel>[3]>

  // 首次交给假供应商后中断。升级后，沿用生产执行前检查，不能把本机拒绝计成新的 POST。
  const sent: string[] = []
  let upgraded = false
  h = setupCanvasShots({
    root: h.root, vendorKey: vendor,
    transport: {
      async execute(payload, options) {
        const key = String(payload.request.extras?.modelKey)
        if (upgraded && key === original) findExecutableModel(payload.vendor, key, 'image', catalog)
        await options.beforeSend?.()
        sent.push(key)
        throw new Error('apimart create failed: socket hang up')
      },
      async fetchResult() { throw new Error('no task id to poll') },
    },
  })
  canvasCore.installCanvasShotRuns(h.runs)
  registerProductionRunIpc(h.service as never)
  await h.submit(node.id, 'old-image-unknown', node.prompt, { modelKey: original }).catch(() => undefined)
  const runId = canvasRunIdFor('old-image-unknown')
  const before = h.repository.read(PROJECT, runId)!
  const jobId = before.jobs[0]!.jobId
  const hold = () => Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations).find((entry) => entry.jobId === jobId)
  expect(sent).toEqual([original])
  expect(before.jobs[0]!.status).toBe('submission_unknown')
  expect(hold()?.status).toBe('unsettled')
  expect(before.budget.unknownInFlight).toBe(1)
  expect(buildProductionRunView(before)).toMatchObject({ primaryAction: 'release-unknown', targetId: jobId })

  upgraded = true
  seedModelCatalogForTests({
    ok: true,
    counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
    byKind: [], issues: [],
  } as Parameters<typeof seedModelCatalogForTests>[0], [{ kind: 'image', requiredMode: 'text_to_image', options: [option] }])
  expect(peekGenerationNodeModelOptions(node, graph)).toEqual([option])
  expect(hasUsableModelForGenerationNode(node, graph)).toBe(false)
  expect(hasUsableModelForGenerationNode({ ...node, meta: { ...node.meta, modelKey: successor.modelKey } }, graph)).toBe(true)
  expect(() => findExecutableModel(vendor, original, 'image', catalog)).toThrow(`Model is retired: ${original}`)

  const toastSpy = vi.spyOn(useToastStore.getState(), 'push')
  // useProductionStatus 的活卡重发入口。确认一次，不允许把同意重发当成已核对旧单未受理。
  confirm.mockImplementationOnce(async () => true)
  const outcome = await confirmAndRunNode(node.id, { initiator: 'user', resend: true })
  expect(resendCards()).toHaveLength(1)
  const after = h.repository.read(PROJECT, runId)!
  expect({
    status: after.jobs[0]!.status, hold: hold()?.status, unknown: after.budget.unknownInFlight,
    open: h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: node.id }).map((entry) => entry.runId),
    sent, outcome,
  }).toEqual({
    status: 'submission_unknown', hold: 'unsettled', unknown: 1,
    open: [runId], sent: [original], outcome: 'unavailable',
  })
  expect(Object.keys(useGenerationQueueStore.getState().batches)).toHaveLength(0)
  expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
    type: 'error',
    reason: 'generation-precheck-failed',
    message: i18n.t('generationCommon.observability.releaseConfirm.blockedKeepOpen', {
      reason: i18n.t('generationCommon.observability.error.modelRetired.reason'),
    }),
  }))
})

it.each([
  {
    name: '已退役原型号（仅后继可用）',
    original: 'gemini-2.5-flash-image-preview',
    retired: true,
    catalogModels: [{ vendorKey: 'apimart', modelKey: 'gemini-nano-banana-2.1-ext', kind: 'image', enabled: true }],
    hydratedOptions: [{ vendor: 'apimart', modelKey: 'gemini-nano-banana-2.1-ext', label: 'gemini-nano-banana-2.1-ext', value: 'gemini-nano-banana-2.1-ext', kind: 'image' as const }],
    expectedCatalogError: 'Model is retired: gemini-2.5-flash-image-preview',
    coldReasonKey: 'generationCommon.observability.error.modelRetired.reason' as const,
    hydratedOutcome: 'unavailable' as const,
    hydratedReasonKey: 'generationCommon.observability.error.modelRetired.reason' as const,
  },
  {
    name: '非退役但主进程已停用',
    original: 'gemini-nano-banana-2.1-ext',
    retired: false,
    catalogModels: [{ vendorKey: 'apimart', modelKey: 'gemini-nano-banana-2.1-ext', kind: 'image', enabled: false }],
    hydratedOptions: [],
    expectedCatalogError: 'Model is not enabled: gemini-nano-banana-2.1-ext',
    coldReasonKey: 'generationCommon.observability.releaseConfirm.catalogUnloaded' as const,
    hydratedOutcome: 'unavailable' as const,
    hydratedReasonKey: 'generationCommon.composer.modelUnavailable' as const,
  },
  {
    name: '非退役且原型号可用',
    original: 'gemini-nano-banana-2.1-ext',
    retired: false,
    catalogModels: [{ vendorKey: 'apimart', modelKey: 'gemini-nano-banana-2.1-ext', kind: 'image', enabled: true }],
    hydratedOptions: [{ vendor: 'apimart', modelKey: 'gemini-nano-banana-2.1-ext', label: 'gemini-nano-banana-2.1-ext', value: 'gemini-nano-banana-2.1-ext', kind: 'image' as const }],
    expectedCatalogError: null,
    coldReasonKey: 'generationCommon.observability.releaseConfirm.catalogUnloaded' as const,
    hydratedOutcome: 'started' as const,
    hydratedReasonKey: null,
  },
])('冷开未拿到目录与目录就绪后的统一放行条件：$name', async ({
  original,
  retired,
  catalogModels,
  hydratedOptions,
  expectedCatalogError,
  coldReasonKey,
  hydratedOutcome,
  hydratedReasonKey,
}) => {
  const fixture = new URL('../../../../tests/fixtures/old-user-data/canvas/v0.24.1-retired-model-nodes/canvas.json', import.meta.url)
  useGenerationCanvasStore.getState().restoreSnapshot(JSON.parse(readFileSync(fixture, 'utf8')), PROJECT)
  const rawNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.kind === 'image')!
  const vendor = 'apimart'
  useGenerationCanvasStore.getState().updateNode(rawNode.id, { meta: { ...rawNode.meta, modelVendor: vendor, modelKey: original } })
  const graph = useGenerationCanvasStore.getState()
  const node = graph.nodes.find((candidate) => candidate.id === rawNode.id)!
  expect(node.meta).toMatchObject({ modelVendor: vendor, modelKey: original })
  expect(Boolean(retiredModelFor(vendor, original))).toBe(retired)
  const catalog = {
    vendors: [{ key: vendor, enabled: true }],
    models: catalogModels,
    apiKeysByVendor: {}, mappings: [],
  } as unknown as NonNullable<Parameters<typeof findExecutableModel>[3]>

  const sent: string[] = []
  let upgraded = false
  h = setupCanvasShots({
    root: h.root, vendorKey: vendor,
    transport: {
      async execute(payload, options) {
        const key = String(payload.request.extras?.modelKey)
        if (upgraded && expectedCatalogError) findExecutableModel(payload.vendor, key, 'image', catalog)
        await options.beforeSend?.()
        sent.push(key)
        if (!upgraded) throw new Error('apimart create failed: socket hang up')
        return {
          id: `sync-${sent.length}`,
          kind: 'text_to_image',
          status: 'succeeded',
          assets: [{ type: 'image', url: `nomi-local://asset/${PROJECT}/assets/out.png` }],
          raw: {},
        }
      },
      async fetchResult() { throw new Error('no task id to poll') },
    },
  })
  canvasCore.installCanvasShotRuns(h.runs)
  registerProductionRunIpc(h.service as never)
  await h.submit(node.id, `cold-catalog-${original}-${retired ? 'r' : hydratedOutcome}`, node.prompt, { modelKey: original }).catch(() => undefined)
  const runId = canvasRunIdFor(`cold-catalog-${original}-${retired ? 'r' : hydratedOutcome}`)
  const before = h.repository.read(PROJECT, runId)!
  const jobId = before.jobs[0]!.jobId
  const hold = () => Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations).find((entry) => entry.jobId === jobId)
  expect(sent).toEqual([original])
  expect(before.jobs[0]!.status).toBe('submission_unknown')
  expect(hold()?.status).toBe('unsettled')
  expect(before.budget.unknownInFlight).toBe(1)

  upgraded = true
  // 1) 冷开目录未载入（peek === null）：普通按钮的 hasUsableModelForGenerationNode 仍为 true，但释放未决旧单前一律保底拦下并保留旧单、预占与可查单入口。
  resetCatalogStoreForTests()
  expect(peekGenerationNodeModelOptions(node, graph)).toBeNull()
  expect(hasUsableModelForGenerationNode(node, graph)).toBe(true)
  if (expectedCatalogError) {
    expect(() => findExecutableModel(vendor, original, 'image', catalog)).toThrow(expectedCatalogError)
  }

  const toastSpy = vi.spyOn(useToastStore.getState(), 'push')
  confirm.mockImplementationOnce(async () => true)
  const coldOutcome = await confirmAndRunNode(node.id, { initiator: 'user', resend: true })
  const afterCold = h.repository.read(PROJECT, runId)!
  expect({
    status: afterCold.jobs[0]!.status, hold: hold()?.status, unknown: afterCold.budget.unknownInFlight,
    open: h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: node.id }).map((entry) => entry.runId),
    sent, outcome: coldOutcome,
  }).toEqual({
    status: 'submission_unknown', hold: 'unsettled', unknown: 1,
    open: [runId], sent: [original], outcome: 'unavailable',
  })
  expect(Object.keys(useGenerationQueueStore.getState().batches)).toHaveLength(0)
  expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
    type: 'error',
    reason: 'generation-precheck-failed',
    message: i18n.t('generationCommon.observability.releaseConfirm.blockedKeepOpen', {
      reason: i18n.t(coldReasonKey),
    }),
  }))

  // 2) 目录就绪后重按一次：只有原型号确认可用才释放旧单并发出且仅发出 1 笔新请求；退役或停用仍保住旧单。
  toastSpy.mockClear()
  seedModelCatalogForTests({
    ok: true,
    counts: {
      vendors: 1, enabledVendors: 1,
      models: hydratedOptions.length, enabledModels: hydratedOptions.length,
      mappings: hydratedOptions.length, enabledMappings: hydratedOptions.length,
      enabledApiKeys: 1,
    },
    byKind: [], issues: [],
  } as Parameters<typeof seedModelCatalogForTests>[0], [{ kind: 'image', requiredMode: 'text_to_image', options: hydratedOptions }])

  confirm.mockImplementationOnce(async () => true)
  const afterHydrateOutcome = await confirmAndRunNode(node.id, { initiator: 'user', resend: true })
  const afterHydrate = h.repository.read(PROJECT, runId)!
  if (hydratedOutcome === 'started') {
    expect({
      status: afterHydrate.jobs[0]!.status,
      errorCode: afterHydrate.jobs[0]!.errorCode,
      sent,
      outcome: afterHydrateOutcome,
    }).toEqual({
      status: 'needs_attention',
      errorCode: 'user_checked_abandoned',
      sent: [original, original],
      outcome: 'started',
    })
  } else {
    expect({
      status: afterHydrate.jobs[0]!.status, hold: hold()?.status, unknown: afterHydrate.budget.unknownInFlight,
      open: h.runs.canvasOpenRuns({ projectId: PROJECT, nodeId: node.id }).map((entry) => entry.runId),
      sent, outcome: afterHydrateOutcome,
    }).toEqual({
      status: 'submission_unknown', hold: 'unsettled', unknown: 1,
      open: [runId], sent: [original], outcome: 'unavailable',
    })
    expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      reason: 'generation-precheck-failed',
      message: i18n.t('generationCommon.observability.releaseConfirm.blockedKeepOpen', {
        reason: i18n.t(hydratedReasonKey!),
      }),
    }))
  }
})

// Agent 卡 → 出价投影 → 落画布 → 真实审批与提交，只替换供应商和 Electron 传输。
it.each(['same', 'before-click', 'after-click', 'expired'] as const)('Agent 付费卡逐镜价 %s', async change => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn(), length: 0 })
  const nodeId = addImageNode()
  useGenerationCanvasStore.setState({ projectId: PROJECT, isReady: true })
  priceWorld(7)
  const runId = 'agent-price-card'
  const shotId = 's1'
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find(n => n.id === nodeId)!
  store.updateNode(nodeId, { meta: { ...node.meta, productionRunId: runId, productionShotId: shotId,
    productionCandidateId: shotId, productionCandidateRevision: 1 } })
  const repo = h.repository
  const candidate = { candidateId: shotId, revision: 1, moduleId: 'generation.single-shot', providerId: 'acme',
    modelId: 'img-model', mode: 'text-to-image', modeId: 't2i', prompt: 'a red cube', parameters: {}, references: [] }
  repo.createGenerationDraft({ operationId: runId, projectId: PROJECT, origin: { host: 'nomi', actorId: 'project-agent-host' },
    candidate, shots: [{ shotId, candidate }] })
  const read = () => repo.read(PROJECT, runId)!
  repo.execute(PROJECT, runId, { commandId: 'fixture-land:' + runId, expectedRevision: read().revision,
    type: 'plan.bind-shot-nodes', payload: { bindings: [{ shotId, nodeId }] }, issuedAt: new Date().toISOString() })
  const hand = createCanvasHandOver({
    runs: repo, landShots: landingThatBinds(repo), subscribe: () => () => {},
    requestRenderer: async (op, payload) => {
      if (op !== HAND_OVER_SHOTS_OP) throw new Error('unexpected handover operation')
      return handOverShotsOp(payload as Record<string, unknown>)
    },
  })
  pendingCore.installPendingSpendActions(pendingCore.pendingSpendDependencies({
    isProjectOpen: key => key === PROJECT, repository: repo, handOver: hand.handOver, operations: {} as never,
  }))
  registerProductionActionIpc({ getActiveProjectId: () => PROJECT, loadCore: async () => pendingCore as never })
  registerOnboardingIpc()
  const channel = 'nomi:production-runs:hand-over-spend'
  const handOver = vi.fn(ipc.handlers.get(channel)!)
  ipc.handlers.set(channel, handOver)
  const consent = ipc.handlers.get('nomi:tasks:canvas-consent')!
  const approve = vi.fn(async (event: unknown, payload: unknown) => {
    if (change === 'after-click') setPrice(19)
    const clock = change === 'expired' ? vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 30 * 60 * 1000 + 1) : undefined
    try { return await consent(event, payload) } finally { clock?.mockRestore() }
  })
  ipc.handlers.set('nomi:tasks:canvas-consent', approve)
  const preview = vi.fn(async (request: unknown) => ipc.handlers.get('nomi:onboarding:vendor-price-preview')!(ipc.state.event, request))
  vi.stubGlobal('window', { nomiDesktop: { ...runtimeBridge, onboarding: { vendorPricePreview: preview } } })
  const pending = () => pendingCore.readInstalledPendingSpend(PROJECT)
  const initial = pending()
  const stamp = () => captureApprovedGenerationInputs([nodeId]).inputStamp(nodeId)
  const before = stamp()
  const renderer = createReactTestRenderer()
  let card!: AgentPanelSpendCard
  function Probe() {
    card = useAgentPanelSpendCard(initial)
    return null
  }
  const seePrice = (credits: number) => vi.waitFor(async () => {
    renderer.flushPassiveEffects()
    const value = printableQuote(await preview.mock.results.at(-1)?.value)
    expect(ledgerShotPriceOf(value)).toEqual({ known: true, amount: credits })
    expect(card.slot?.confirmLabel).toContain(sendCostPrinted(value!, 'zh-CN', 'credits', i18n.t).text)
    expect(card.slot?.actionsDisabled).not.toBe(true)
  })
  try {
    renderer.render(React.createElement(Probe))
    await seePrice(7)
    const label = card.slot?.confirmLabel
    const quoteId = initial.rows[0]!.quoteId
    if (change === 'before-click') setPrice(19)
    expect(stamp()).toEqual(before)
    expect(pending().rows[0]!.quoteId).toEqual(quoteId)
    expect(card.slot?.confirmLabel).toEqual(label)
    card.primary()
    if (change === 'before-click') {
      await seePrice(19)
      expect(handOver).not.toHaveBeenCalled()
      expect(approve).not.toHaveBeenCalled()
      expect(currentPresentation(read().generationPlan)?.handOvers ?? []).toEqual([])
      expect(h.vendor.executes).toHaveLength(0)
      card.primary()
    }
    await vi.waitFor(() => {
      expect(approve).toHaveBeenCalledTimes(1)
      expect(hand.outcome(PROJECT, runId, [shotId]).pending).toEqual([])
    })
    expect(handOver).toHaveBeenCalledTimes(1)
    const submitted = handOver.mock.calls[0]![1] as PendingSpendHandOverInput
    expect(submitted).toMatchObject({ inputStamps: { s1: before }, quoteId, priceQuoteIds: { s1: expect.any(String) } })
    expect(approve.mock.calls[0]![1]).toMatchObject({ shots: [{ nodeId, quoteId: submitted.priceQuoteIds!.s1 }] })
    const entry = currentPresentation(read().generationPlan)?.handOvers?.[0]
    const canvas = entry?.canvasRunId ? repo.read(PROJECT, entry.canvasRunId) : null
    const maxima = canvas ? spendAuthorizationGates(canvas).flatMap(g => g.authorizationEnvelope.jobs.map(j => j.price.maximum)) : []
    const accepted = change === 'same' || change === 'before-click'
    expect(maxima).toEqual(accepted ? [change === 'same' ? 7 : 19] : [])
    expect(canvas ? repo.readApprovals(PROJECT, canvas.runId) : []).toHaveLength(Number(accepted))
    expect(h.vendor.executes).toHaveLength(Number(accepted))
    if (change === 'expired') expect(entry?.settled).toMatchObject({ outcome: 'not_sent', failure: { code: 'generation_requote_required' } })
  } finally {
    renderer.close()
    pendingCore.installPendingSpendActions(null)
  }
})
