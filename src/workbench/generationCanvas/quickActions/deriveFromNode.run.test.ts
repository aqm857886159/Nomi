// 一键派生走真实路径（真实画布 store）：只准备、不花钱——派生后供应商收到的提交数是 0、Run 账本没有新条目；
// 花钱是用户随后在新节点上点 ↑（confirmAndRunNode，现有入口，一个字没改）。
// 设计卡：docs/plan/2026-10-04-node-quick-actions-batch1.md §2；用户 2026-10-05 拍板：派生不自动开跑。
// 目录、设置与报价走真实主进程主人及快照；供应商提交/结果用替身，全程不花真钱。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { applyPushedCatalogSnapshot, peekCatalogModelOptions, peekGenerationRecommendations, resetCatalogStoreForTests } from '../../../config/modelCatalogCache'
import { confirmAndRunNode } from '../runner/generationRunController'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { useSpendConfirmStore } from '../spend/spendConfirm'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import type { WorkbenchProjectRecordV1 } from '../../project/projectRecordSchema'
import type { TaskRequestDto, TaskResultDto } from '../../api/taskApi'
import { deriveFromNode, isDerivedPromptReady, QUICK_ACTION_META_KEY, readQuickActionMeta, type DeriveHost } from './deriveFromNode'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import type { CatalogState, Mapping, Model } from '../../../../electron/catalog/types'
import { getModelCatalogSnapshot, readCatalog, setGenerationRecommendationHealth } from '../../../../electron/catalog/catalogStore'
import { buildWorld, type World, type WorldSpec } from '../../../../tests/world'
import { priceRequest } from '../spend/useNodePricePreview'
import { quoteFinalRequest } from '../../../../electron/ai/onboarding/vendorPricePreview'
import { registerGenerationModelDefaultsIpc } from '../../../../electron/settings/generationModelDefaultsIpc'
import { registerVendorPreferenceIpc } from '../../../../electron/settings/vendorPreferenceIpc'
import { setMainWindow } from '../../../../electron/appWindowRegistry'
import { readModePreference } from '../nodes/controls/modePreference'
import { readWhiteboardState } from '../nodes/whiteboard/whiteboardState'
import { MODEL_ARCHETYPES } from '../../../../electron/shared/modelArchetypes/builtInCatalog'

type SubmitInput = { projectId: string; nodeId: string; runRecordId: string; vendor: string; request: TaskRequestDto }

const ipc = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>()
  const mainFrame = { routingId: 1, url: 'file:///app/index.html' }
  const sender = { id: 1, mainFrame, getURL: () => mainFrame.url, isDestroyed: () => false }
  const window = { id: 1, webContents: sender, isDestroyed: () => false }
  return { handlers, window, call: async (channel: string, payload: unknown) => handlers.get(channel)!({ sender, senderFrame: mainFrame }, payload) }
})
vi.mock('electron', async (original) => {
  const actual = await original<typeof import('electron')>()
  return {
    ...actual,
    ipcMain: { ...actual.ipcMain, handle: (channel: string, handler: (event: unknown, payload?: unknown) => unknown) => ipc.handlers.set(channel, handler) },
    BrowserWindow: { getAllWindows: () => [], fromWebContents: () => ipc.window },
  }
})

const calls = vi.hoisted(() => ({
  disk: new Map<string, unknown>(),
  directTask: vi.fn(),
  runTask: vi.fn(),
  fetchResult: vi.fn(),
  release: vi.fn(),
  confirm: vi.fn(),
}))
vi.mock('../../library/localProjectStore', () => ({
  readLocalProjectAsync: async (id: string) => structuredClone(calls.disk.get(id) ?? null),
  saveLocalProject: async (id: string, payload: WorkbenchProjectRecordV1['payload'], name: string) => {
    const record = { ...(calls.disk.get(id) as object | undefined), id, name, version: 1 as const, payload }
    calls.disk.set(id, structuredClone(record))
    return record
  },
}))
vi.mock('../../api/taskApi', async (original) => ({
  ...await original<typeof import('../../api/taskApi')>(),
  runWorkbenchTaskByVendor: calls.directTask,
  // 新节点从来没下过单：单发前查「这一镜有没有旧单」，答没有。
  canvasResendDecide: (input: Parameters<typeof import('../../api/canvasResendDecideTestUtils').canvasResendDecideLikeMain>[0]) => import('../../api/canvasResendDecideTestUtils').then(fake => fake.canvasResendDecideLikeMain(input)), canvasOpenRuns: vi.fn(async () => []),
  submitCanvasShotRun: (input: SubmitInput) =>
    calls.runTask(input.vendor, { ...input.request, extras: { ...input.request.extras, runRecordId: input.runRecordId } }, input.projectId),
  pollCanvasShotRun: async (input: { projectId: string; runRecordId: string }) => {
    const latest = calls.runTask.mock.results.at(-1)?.value as Promise<TaskResultDto> | undefined
    const submitted = latest ? await latest.catch(() => undefined) : undefined
    const response = await calls.fetchResult({ taskId: submitted?.id ?? '', taskKind: submitted?.kind ?? 'text_to_image', vendor: 'acme', projectId: input.projectId, runRecordId: input.runRecordId })
    return response.result
  },
  releaseCanvasShotRun: calls.release,
}))
vi.mock('../../api/modelCatalogApi', async (original) => ({
  ...await original<typeof import('../../api/modelCatalogApi')>(),
  listWorkbenchModelCatalogVendors: async () => { throw new Error('no catalog bridge in tests') },
}))

const LOCAL_URL = 'nomi-local://asset/project-a/out.png'
const TEMPLATE = '这是一张 3×3 机位联系表：同一时刻、同一场景，只换九个机位。'
const MODEL: ModelOption = { value: 'img-model', label: 'Img', vendor: 'acme', modelKey: 'img-model' }

function succeeded(request: Pick<TaskRequestDto, 'kind'>, id = 'task-sync'): TaskResultDto {
  return { id, kind: request.kind, status: 'succeeded', assets: [{ type: 'image', url: LOCAL_URL }], raw: {} }
}

let session: ProjectSessionTestHarness
let world: World | undefined
let restoreWorld: (() => void) | undefined

function closeWorld() {
  restoreWorld?.()
  world?.cleanup()
  restoreWorld = undefined
  world = undefined
}

/** Use the production catalog writer, publisher and renderer hydration boundary. All credentials and requests are offline fixtures. */
function publishCatalog(extra: NonNullable<WorldSpec['catalog']> = {}) {
  closeWorld()
  world = buildWorld({ builtinSeeds: false, projects: [], catalog: {
    vendors: [{ key: 'acme', name: 'Acme', authType: 'none' }, ...(extra.vendors ?? [])],
    models: [{ vendorKey: 'acme', modelKey: MODEL.modelKey, kind: 'image', labelZh: MODEL.label, enabled: true }, ...(extra.models ?? [])],
    mappings: [{ vendorKey: 'acme', modelKey: MODEL.modelKey, taskKind: 'image_edit', enabled: true, name: 'Edit', create: { method: 'POST', path: '/edit', body: { prompt: '{{request.prompt}}' } } }, ...(extra.mappings ?? [])],
  } })
  restoreWorld = world.activate()
  return refreshCatalog()
}

function refreshCatalog() {
  const snapshot = getModelCatalogSnapshot()
  expect(applyPushedCatalogSnapshot(snapshot)).toBe('applied')
  return snapshot
}

beforeEach(async () => {
  calls.disk.clear()
  calls.directTask.mockReset()
  calls.runTask.mockReset().mockImplementation(async (_vendor: string, request: TaskRequestDto) => succeeded(request))
  calls.fetchResult.mockReset()
  calls.release.mockReset().mockResolvedValue(undefined)
  calls.confirm.mockReset().mockResolvedValue(true)
  vi.spyOn(useSpendConfirmStore.getState(), 'requestConfirm').mockImplementation(calls.confirm)
  session = createProjectSessionTestHarness()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  await session.open('project-a')
  resetCatalogStoreForTests()
  publishCatalog()
})
afterEach(() => { session.dispose(); closeWorld(); setGenerationRecommendationHealth([]); setMainWindow(null); resetCatalogStoreForTests(); vi.restoreAllMocks() })

const store = () => useGenerationCanvasStore.getState()
const nodeOf = (id: string) => store().nodes.find((node) => node.id === id)!

function addSource(over: { kind?: 'image' | 'text'; withResult?: boolean } = {}): string {
  const node = store().addNode({ kind: over.kind ?? 'image', title: '雨夜街口', prompt: 'a rainy street', position: { x: 100, y: 40 } })
  store().updateNode(node.id, {
    status: 'success',
    meta: { modelKey: 'img-model', modelVendor: 'acme', vendor: 'acme' },
    ...(over.withResult === false ? {} : { result: { id: 'r', type: 'image', url: LOCAL_URL, createdAt: 1 } }),
  })
  store().selectNode(node.id)
  return node.id
}

function hostWith(over: Partial<DeriveHost> = {}): DeriveHost {
  return {
    editModelOptions: peekCatalogModelOptions('imageEdit', 'image_edit') ?? [],
    resolveEffectPrompt: async (effectId) => (effectId === 'effect-multi-angle-grid' ? TEMPLATE : null),
    ...over,
  }
}

const derive = (sourceNodeId: string, host: DeriveHost, actionId: 'multi-angle-grid' | 'next-moment' | 'upscale' | 'layer-split' = 'multi-angle-grid') =>
  deriveFromNode({ sourceNodeId, actionId }, host)
const derivedIdOf = (outcome: Awaited<ReturnType<typeof derive>>): string => {
  if (outcome.status !== 'prepared') throw new Error('expected prepared')
  return outcome.derivedNodeId
}

describe('一键派生 —— 新节点 + 连参考 + 填模板 + 沿用模型，到此为止（不提交、不扣费）', () => {
  it('点一次：供应商收到的提交数 0、Run 账本没有新条目、不弹卡；新节点空闲', async () => {
    const source = addSource()

    const derivedId = derivedIdOf(await derive(source, hostWith()))

    expect(calls.runTask).not.toHaveBeenCalled()
    expect(calls.directTask).not.toHaveBeenCalled()
    expect(calls.confirm).not.toHaveBeenCalled()
    expect(nodeOf(derivedId)).toMatchObject({ status: 'idle' })
    expect(nodeOf(derivedId).runs ?? []).toHaveLength(0)
    expect(nodeOf(source).runs ?? []).toHaveLength(0)
    expect(useGenerationQueueStore.getState().entries).toHaveLength(0)
  })

  it('新节点长什么样：右侧、连着一条来自源的参考边、模板在 prompt 里、沿用源的模型、记着自己是谁派生的；选中留在源上', async () => {
    const source = addSource()

    const derived = nodeOf(derivedIdOf(await derive(source, hostWith())))

    expect(derived.kind).toBe('image')
    expect(derived.position.x).toBeGreaterThan(nodeOf(source).position.x)
    expect(derived.prompt).toBe(TEMPLATE)
    expect(derived.title).toContain('雨夜街口')
    expect(store().edges.filter((edge) => edge.target === derived.id).map((edge) => edge.source)).toEqual([source])
    expect(derived.meta).toMatchObject({ modelKey: 'img-model', modelVendor: 'acme' })
    expect(readQuickActionMeta(derived)).toEqual({ id: 'multi-angle-grid', sourceNodeId: source, grid: { rows: 3, cols: 3 }, promptReady: true })
    expect((derived.meta as Record<string, unknown>)[QUICK_ACTION_META_KEY]).toBeDefined()
    expect(store().selectedNodeIds).toEqual([source])
    expect(store().groups).toHaveLength(0)
  })

  it('连点两次：建两个空闲节点，仍然 0 提交、0 条 Run', async () => {
    const source = addSource()
    const host = hostWith()

    const [first, second] = await Promise.all([derive(source, host), derive(source, host)])

    expect(derivedIdOf(first)).not.toBe(derivedIdOf(second))
    expect(store().nodes.filter((node) => readQuickActionMeta(node))).toHaveLength(2)
    expect(calls.runTask).not.toHaveBeenCalled()
    for (const outcome of [first, second]) expect(nodeOf(derivedIdOf(outcome)).runs ?? []).toHaveLength(0)
  })

  it('用户随后在新节点上点 ↑：走现有入口，恰好 1 笔提交、1 条 Run，源节点不受影响', async () => {
    const source = addSource()
    const derivedId = derivedIdOf(await derive(source, hostWith()))
    expect(calls.runTask).not.toHaveBeenCalled()

    await expect(confirmAndRunNode(derivedId, { initiator: 'user' })).resolves.toBe('started')

    expect(calls.runTask).toHaveBeenCalledTimes(1)
    expect(calls.runTask.mock.calls[0]?.[1]).toMatchObject({ extras: { nodeId: derivedId } })
    expect(nodeOf(derivedId).runs).toHaveLength(1)
    expect(nodeOf(derivedId)).toMatchObject({ status: 'success', result: { url: LOCAL_URL } })
    expect(nodeOf(source).runs ?? []).toHaveLength(0)
  })

  it('「已备好」只在派生后、点 ↑ 之前成立：派生后是 true，点 ↑ 之后变 false；「+」新建的空节点从来不是', async () => {
    const source = addSource()
    const derivedId = derivedIdOf(await derive(source, hostWith()))
    expect(isDerivedPromptReady(nodeOf(derivedId))).toBe(true)
    const blank = store().addNode({ kind: 'image', prompt: '', select: false })
    expect(isDerivedPromptReady(nodeOf(blank.id))).toBe(false)

    await confirmAndRunNode(derivedId, { initiator: 'user' })

    expect(isDerivedPromptReady(nodeOf(derivedId))).toBe(false)
  })

  it('一个撤销点：⌘Z 一下，新节点和它的入边一起没了；源节点还在', async () => {
    const source = addSource()

    const derivedId = derivedIdOf(await derive(source, hostWith()))
    expect(store().nodes.some((node) => node.id === derivedId)).toBe(true)

    store().undo()

    expect(store().nodes.some((node) => node.id === derivedId)).toBe(false)
    expect(store().edges.some((edge) => edge.target === derivedId)).toBe(false)
    expect(store().nodes.some((node) => node.id === source)).toBe(true)
  })
})

describe('一键派生 —— 点不了的时候一个节点都不建', () => {
  it('主进程尚无可用建议时，即便持有上次可用模型的清单也不建节点，仍可重试', async () => {
    const source = addSource()
    const lastHost = hostWith()
    resetCatalogStoreForTests()
    expect(await derive(source, lastHost)).toEqual({ status: 'blocked', reason: 'no-image-model' })
    expect(store().nodes).toHaveLength(1)
    expect(store().edges).toHaveLength(0)
    expect(calls.runTask).not.toHaveBeenCalled()
    refreshCatalog()
    const prepared = await derive(source, hostWith())
    expect(prepared.status).toBe('prepared')
    expect(calls.runTask).not.toHaveBeenCalled()
  })

  it.each([
    ['效果库里缺这一条', { resolveEffectPrompt: async () => null }, 'missing-effect'],
    ['没有能改图的模型', { editModelOptions: [] }, 'no-image-model'],
    ['放大要「放大」档的模型，目录里没有', { editModelOptions: [MODEL] }, 'no-upscale-model'],
  ] as const)('%s', async (_label, over, reason) => {
    const source = addSource()
    const host = hostWith(over)

    const outcome = await derive(source, host, reason === 'no-upscale-model' ? 'upscale' : 'multi-angle-grid')

    expect(outcome).toEqual({ status: 'blocked', reason })
    expect(calls.runTask).not.toHaveBeenCalled()
    expect(store().nodes).toHaveLength(1)
    expect(store().edges).toHaveLength(0)
  })

  it('源节点不见了 / 不是一张出过图的图片：不建、不发', async () => {
    const host = hostWith()
    expect(await derive('ghost', host)).toEqual({ status: 'blocked', reason: 'source-missing' })
    for (const source of [addSource({ kind: 'text', withResult: false }), addSource({ withResult: false })]) {
      expect(await derive(source, host)).toEqual({ status: 'blocked', reason: 'source-not-referenceable' })
    }
    expect(calls.runTask).not.toHaveBeenCalled()
    expect(store().nodes).toHaveLength(2)
  })
})

// ── 图层分离（设计卡 docs/plan/2026-11-26-layer-split.md ★9 第 1、8 条）──────────────────────────────────────────
// 模型与渠道线缆都是内置目录种下的真东西（applyBuiltinSeeds），不手写目录。
const SEEDED = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} } as unknown as CatalogState, '2026-11-26T00:00:00.000Z').state
const SEEDREAM_55 = 'seedream-5-5'
const SEEDREAM_PRO = 'doubao-seedream-5-0-pro'
const NB3 = 'gemini-nano-banana-3'
const TOPAZ = 'topaz/image-upscale'

function seededModel(vendorKey: string, modelKey: string): Model {
  const row = SEEDED.models.find((model) => model.vendorKey === vendorKey && model.modelKey === modelKey)
  if (!row) throw new Error(`Missing seeded model: ${vendorKey}/${modelKey}`)
  return row
}

function seededMappings(vendorKey: string, modelKey: string): Mapping[] {
  return SEEDED.mappings.filter((mapping) => mapping.vendorKey === vendorKey && mapping.modelKey === modelKey)
}

function seededCatalog(models: Model[], options: { mappings?: Mapping[]; disconnected?: string[] } = {}) {
  const vendorKeys = [...new Set(models.map((model) => model.vendorKey))]
  const vendors = vendorKeys.map((key) => ({
    ...SEEDED.vendors.find((vendor) => vendor.key === key),
    key, name: key, enabled: true, authType: options.disconnected?.includes(key) ? 'bearer' : 'none',
  }))
  return publishCatalog({ vendors, models, mappings: options.mappings ?? models.flatMap((model) => seededMappings(model.vendorKey, model.modelKey)) })
}

const selectSourceModel = (source: string, vendorKey: string, modelKey: string) =>
  store().updateNode(source, { meta: { modelKey, modelVendor: vendorKey, vendor: vendorKey } })

function withoutLayerSwitch(mapping: Mapping): Mapping {
  const body = mapping.create.body as Record<string, unknown> | undefined
  if (!body || !('layer_decomposition' in body)) return mapping
  const { layer_decomposition: _drop, layer_decomposition_options: _options, ...rest } = body
  return { ...mapping, create: { ...mapping.create, body: rest, paramMap: undefined } }
}

async function setPreferences(defaultModel?: { vendorKey: string; modelKey: string }, orderedVendorKeys: string[] = []) {
  setMainWindow(ipc.window as unknown as Electron.BrowserWindow)
  registerGenerationModelDefaultsIpc()
  registerVendorPreferenceIpc()
  await ipc.call('nomi:settings:generation-model-defaults-set', { schemaVersion: 2, byKind: defaultModel ? { image: defaultModel } : {} })
  await ipc.call('nomi:settings:vendor-preference-set', { schemaVersion: 1, orderedVendorKeys })
  return refreshCatalog()
}

describe('图层分离入口 —— 派生一个方式已定好的节点，不花钱', () => {
  it('★9-1：1 个节点 + 1 条边、0 次请求；方式 = 图层分离（人手选的），提示词空，「已备好 · 未生成」；不带画板数据', async () => {
    seededCatalog([seededModel('apimart', SEEDREAM_55)])
    const source = addSource()
    const derivedId = derivedIdOf(await derive(source, hostWith(), 'layer-split'))

    expect(calls.runTask).not.toHaveBeenCalled()
    expect(calls.directTask).not.toHaveBeenCalled()
    expect(store().nodes).toHaveLength(2)
    expect(store().edges.filter((edge) => edge.target === derivedId).map((edge) => edge.source)).toEqual([source])
    const derived = nodeOf(derivedId)
    expect(derived.prompt ?? '').toBe('')
    expect(derived.meta).toMatchObject({ modelKey: SEEDREAM_55, modelVendor: 'apimart' })
    const archetype = MODEL_ARCHETYPES.find((candidate) => candidate.id === SEEDREAM_55)!
    expect(readModePreference(archetype, derived.meta)).toEqual({ modeId: 'layers', chosenBy: 'human' })
    expect(readQuickActionMeta(derived)).toMatchObject({ id: 'layer-split', sourceNodeId: source, promptReady: true })
    expect(isDerivedPromptReady(derived)).toBe(true)
    expect(readWhiteboardState(derived)).toBeUndefined()
    expect(derived.result).toBeUndefined()
  })

  it('★9-8 反例：目录里没有能拆图层的模型 → 不建、不发，原因是「没有图层分离模型」', async () => {
    const source = addSource()
    const outcome = await derive(source, hostWith(), 'layer-split')
    expect(outcome).toEqual({ status: 'blocked', reason: 'no-layer-split-model' })
    expect(store().nodes).toHaveLength(1)
    expect(calls.runTask).not.toHaveBeenCalled()
  })

  it('主进程的真实渠道线缆缺少图层开关：派生拒绝，且没有专用供应商引导', async () => {
    const model = seededModel('apimart', SEEDREAM_55)
    const mappings = seededMappings('apimart', SEEDREAM_55).map(withoutLayerSwitch)
    seededCatalog([model], { mappings })
    const source = addSource()
    expect(await derive(source, hostWith(), 'layer-split')).toEqual({ status: 'blocked', reason: 'no-layer-split-model' })
    expect(store().nodes).toHaveLength(1)
    expect(peekGenerationRecommendations()!.layer_split.eligibleVendorKeys).toEqual([])
  })

  it('D-1126-se-missing-model-guide：内置目录中断开的 APIMart 仍有拆层线缆，诊断给出该供应商', async () => {
    seededCatalog([seededModel('apimart', SEEDREAM_55)], { disconnected: ['apimart'] })
    expect(peekGenerationRecommendations()!.layer_split.eligibleVendorKeys).toEqual(['apimart'])
    const source = addSource()
    expect(await derive(source, hostWith(), 'layer-split')).toEqual({ status: 'blocked', reason: 'no-layer-split-model' })
  })

  it('按精确供应商与模型身份判定：别家同名但不读图层开关，不抢 APIMart 推荐', async () => {
    const model = seededModel('apimart', SEEDREAM_55)
    const mappings = seededMappings('apimart', SEEDREAM_55)
    seededCatalog([model, { ...model, vendorKey: 'kie' }], {
      mappings: [...mappings, ...mappings.map((mapping) => ({ ...withoutLayerSwitch(mapping), id: `${mapping.id}-kie`, vendorKey: 'kie' }))],
    })
    const source = addSource()
    const host = hostWith({ editModelOptions: [...hostWith().editModelOptions].sort((a, b) => a.vendor === 'kie' ? -1 : b.vendor === 'kie' ? 1 : 0) })
    expect(peekGenerationRecommendations()!.layer_split.eligibleVendorKeys).toEqual(['apimart'])
    expect(nodeOf(derivedIdOf(await derive(source, host, 'layer-split'))).meta).toMatchObject({ modelKey: SEEDREAM_55, modelVendor: 'apimart' })
  })

  it('图层分离用主进程层数顺序，而不是源图或清单位置；明确保存合法拆层模型时沿用', async () => {
    const model55 = seededModel('apimart', SEEDREAM_55)
    const model50 = seededModel('apimart', SEEDREAM_PRO)
    seededCatalog([model55, model50])
    const source = addSource()
    selectSourceModel(source, 'apimart', SEEDREAM_PRO)
    const host = hostWith({ editModelOptions: [...hostWith().editModelOptions].sort((a, b) => a.modelKey === SEEDREAM_PRO ? -1 : b.modelKey === SEEDREAM_PRO ? 1 : 0) })
    expect(nodeOf(derivedIdOf(await derive(source, host, 'layer-split'))).meta).toMatchObject({ modelKey: SEEDREAM_55 })
    await setPreferences({ vendorKey: 'apimart', modelKey: SEEDREAM_PRO })
    expect(nodeOf(derivedIdOf(await derive(source, hostWith(), 'layer-split'))).meta).toMatchObject({ modelKey: SEEDREAM_PRO })
    seededCatalog([model50])
    expect(nodeOf(derivedIdOf(await derive(source, hostWith(), 'layer-split'))).meta).toMatchObject({ modelKey: SEEDREAM_PRO })
  })

  it('主进程判定拆层自定义调用脚本阻断时说清原因；有未挂脚本的模型时沿用真正可拆的档', async () => {
    const scripted: Model = { ...seededModel('apimart', SEEDREAM_55), customCall: { modes: { layers: { script: "return ['image']", updatedAt: 't' } }, updatedAt: 't' } }
    seededCatalog([scripted])
    const source = addSource()
    expect(await derive(source, hostWith(), 'layer-split')).toEqual({ status: 'blocked', reason: 'layer-split-custom-script' })
    expect(store().nodes).toHaveLength(1)
    expect(calls.runTask).not.toHaveBeenCalled()
    seededCatalog([scripted, seededModel('apimart', SEEDREAM_PRO)])
    expect(nodeOf(derivedIdOf(await derive(source, hostWith(), 'layer-split'))).meta).toMatchObject({ modelKey: SEEDREAM_PRO })
  })
})

describe('专用放大和普通改图读不同任务的主进程推荐', () => {
  it('专用放大优先、普通改图继承合法的 Nano Banana 3，方式显式为 upscale', async () => {
    const nano = seededModel('apimart', NB3)
    const topaz = seededModel('kie', TOPAZ)
    seededCatalog([nano, topaz])
    const source = addSource()
    selectSourceModel(source, 'apimart', NB3)
    const upscale = nodeOf(derivedIdOf(await derive(source, hostWith(), 'upscale')))
    expect(upscale.meta).toMatchObject({ modelKey: TOPAZ, modelVendor: 'kie' })
    const edit = nodeOf(derivedIdOf(await derive(source, hostWith())))
    expect(edit.meta).toMatchObject({ modelKey: NB3, modelVendor: 'apimart' })
    seededCatalog([nano])
    const nanoUpscale = nodeOf(derivedIdOf(await derive(source, hostWith(), 'upscale')))
    const archetype = MODEL_ARCHETYPES.find((candidate) => candidate.id === NB3)!
    expect(readModePreference(archetype, nanoUpscale.meta)).toEqual({ modeId: 'upscale', chosenBy: 'human' })
  })

  it('普通改图不继承专用放大源地址或已保存的专用默认，也没有按清单首项兜底', async () => {
    const topaz = seededModel('kie', TOPAZ)
    seededCatalog([topaz])
    const source = addSource()
    selectSourceModel(source, 'kie', TOPAZ)
    await setPreferences({ vendorKey: 'kie', modelKey: TOPAZ })
    const host = hostWith({ editModelOptions: hostWith().editModelOptions.filter((option) => option.vendor === 'kie') })
    expect(host.editModelOptions).toHaveLength(1)
    expect(await derive(source, host)).toEqual({ status: 'blocked', reason: 'no-image-model' })
  })
})

describe('普通改图继承精确地址，缺失时按主进程建议并沿用节点报价', () => {
  const MODEL_KEY = 'gpt-image-2.6-sunburst'
  const model = (vendorKey: string, cost: number) => ({ vendorKey, modelKey: MODEL_KEY, labelZh: 'Sunburst', kind: 'image', enabled: true, pricing: { cost, enabled: true, specCosts: [] } })
  const mapping = (vendorKey: string) => ({ vendorKey, modelKey: MODEL_KEY, taskKind: 'image_edit', name: 'Edit', enabled: true, create: { method: 'POST', path: '/edit', body: { prompt: '{{request.prompt}}', images: '{{request.params.referenceImageUrls}}' } } })

  it('同名的两家按设置与健康推荐；源和保存选择独立，旧渠道无资格时沿用实际新建议的报价', async () => {
    publishCatalog({
      vendors: ['relay-a', 'relay-b'].map((key) => ({ key, name: key, authType: 'none', baseUrlHint: 'https://relay.example.test' })),
      models: [{ ...model('relay-b', 99), modelKey: 'alias-row', modelAlias: MODEL_KEY }, model('relay-a', 2), model('relay-b', 7)],
      mappings: [{ ...mapping('relay-b'), modelKey: 'alias-row' }, mapping('relay-a'), mapping('relay-b')],
    })
    const source = addSource()
    const sourceAddress = { vendorKey: 'relay-a', modelKey: MODEL_KEY }
    const savedAddress = { vendorKey: 'relay-b', modelKey: MODEL_KEY }
    await setPreferences(savedAddress, ['relay-a', 'relay-b'])
    selectSourceModel(source, sourceAddress.vendorKey, sourceAddress.modelKey)
    expect(nodeOf(derivedIdOf(await derive(source, hostWith()))).meta).toMatchObject({ modelKey: MODEL_KEY, modelVendor: 'relay-a' })
    selectSourceModel(source, 'missing-vendor', MODEL_KEY)
    expect(nodeOf(derivedIdOf(await derive(source, hostWith()))).meta).toMatchObject({ modelKey: MODEL_KEY, modelVendor: 'relay-b' })
    await setPreferences(undefined, ['relay-b', 'relay-a'])
    expect(nodeOf(derivedIdOf(await derive(source, hostWith()))).meta).toMatchObject({ modelKey: MODEL_KEY, modelVendor: 'relay-b' })
    const until = Date.now() + 60_000
    setGenerationRecommendationHealth([{ ...savedAddress, until }])
    refreshCatalog()
    expect(nodeOf(derivedIdOf(await derive(source, hostWith()))).meta).toMatchObject({ modelKey: 'alias-row', modelVendor: 'relay-b' })
    setGenerationRecommendationHealth([{ ...savedAddress, until }, { ...savedAddress, modelKey: 'alias-row', until }])
    refreshCatalog()
    const derived = nodeOf(derivedIdOf(await derive(source, hostWith())))
    expect(derived.meta).toMatchObject({ modelKey: MODEL_KEY, modelVendor: 'relay-a', modelAuto: false })
    const request = priceRequest(derived, { nodes: store().nodes, edges: store().edges })
    expect(request).toMatchObject({ vendorKey: 'relay-a', request: { extras: { modelKey: MODEL_KEY } } })
    expect(quoteFinalRequest(request!, readCatalog())).toMatchObject({ kind: 'estimate', origin: 'catalog', credits: 2 })
    expect(calls.runTask).not.toHaveBeenCalled()
    expect(calls.confirm).not.toHaveBeenCalled()
  })
})
