import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  agentModels: vi.fn(),
  listModels: vi.fn(),
  listVendors: vi.fn(),
}))

vi.mock('../workbench/api/modelCatalogApi', () => ({
  annotateCatalogModelContextWindows: <T,>(rows: readonly T[]) => [...rows],
  getWorkbenchAgentModelSnapshot: mocks.agentModels,
  getWorkbenchModelCatalogHealth: vi.fn(),
  getWorkbenchModelCatalogSnapshot: vi.fn().mockResolvedValue(null),
  listWorkbenchModelCatalogModels: mocks.listModels,
  listWorkbenchModelCatalogVendors: mocks.listVendors,
  listWorkbenchModelCatalogMappings: vi.fn().mockResolvedValue([]),
}))

import {
  applyPushedCatalogSnapshot,
  getCatalogStoreState,
  hydrateModelCatalog,
  keepUsableModelRows,
  notifyModelOptionsRefresh,
  peekCatalogModelOptions,
  peekGenerationRecommendations,
  peekLastGoodModelOptions,
  preloadModelOptions,
  resetCatalogStoreForTests,
  selectModelOptionsState,
  subscribeCatalogStore,
} from './modelCatalogCache'
import { deriveModelCatalogStatus } from './modelCatalogStatus'
import { derivePublishedExecution } from '../../electron/shared/modelPublication'
import type { ModelAvailability } from '../../electron/shared/modelAvailability'
import { GENERATION_RECOMMENDATION_TASK_KINDS } from '../../electron/shared/contracts/generationRecommendationContract'

const row = (modelKey: string, publishedModes: string[] = ['text_to_image'], meta?: unknown) => ({
  modelKey,
  vendorKey: 'relay',
  labelZh: modelKey,
  kind: 'image' as const,
  enabled: true,
  published: publishedModes.length > 0,
  publishedModes,
  // 主进程算好的那一个答案随行下发（`electron/shared/modelAvailability.ts`）。
  // 这些夹具模拟的是「已接入、钥匙在」的家，所以可用性跟着发布资格走。
  availability: publishedModes.length > 0
    ? { usable: true as const }
    : { usable: false as const, reason: 'model_unpublished' as const },
  ...(meta ? { meta } : {}),
  createdAt: 't',
  updatedAt: 't',
})

describe('normal picker verified-only projection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    notifyModelOptionsRefresh()
    mocks.listVendors.mockResolvedValue([{ key: 'relay', name: 'Relay', enabled: true, authType: 'none' }])
  })

  it('keeps the current options when an older catalog read completes after invalidation', async () => {
    let finishOld!: (rows: ReturnType<typeof row>[]) => void
    mocks.listModels.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve }))
    const previous = preloadModelOptions('image')
    notifyModelOptionsRefresh('all')
    mocks.listModels.mockResolvedValueOnce([row('new-model')])
    await expect(preloadModelOptions('image')).resolves.toMatchObject([{ value: 'new-model' }])
    finishOld([row('old-model')])
    await previous
    expect(peekCatalogModelOptions('image')).toMatchObject([{ value: 'new-model' }])
    expect(peekLastGoodModelOptions('image')).toMatchObject([{ value: 'new-model' }])
  })

  it('hides staged rows while preserving legacy and active-revision models', async () => {
    mocks.listModels.mockResolvedValue([
      row('legacy'),
      row('staged', [], { adapter: { state: 'unverified', modes: [], updatedAt: 't' } }),
      row('failed-new', [], { adapter: { state: 'failed', modes: [], updatedAt: 't' } }),
      row('active-repair', ['text_to_image'], { adapter: { state: 'failed', activeRevision: 'revision-good', modes: [], updatedAt: 't' } }),
      {
        ...row('scripted-repair', ['text_to_image'], { adapter: { state: 'failed', modes: [], updatedAt: 't' } }),
      },
    ])

    const options = await preloadModelOptions('image')

    expect(options.map((option) => option.value)).toEqual(expect.arrayContaining(['legacy', 'active-repair', 'scripted-repair']))
    expect(options.map((option) => option.value)).not.toEqual(expect.arrayContaining(['staged', 'failed-new']))
    expect(options).toHaveLength(3)
  })

  it('filters partial publication by the picker task mode, including image and video cross-modes', async () => {
    mocks.listModels.mockImplementation(async ({ kind }: { kind: string }) => kind === 'image'
      ? [
          row('t2i-only', ['text_to_image']),
          row('edit-only', ['image_edit']),
        ]
      : [
          { ...row('t2v-only', ['text_to_video']), kind: 'video' },
          { ...row('i2v-only', ['image_to_video']), kind: 'video' },
        ])

    await expect(preloadModelOptions('image')).resolves.toMatchObject([{ value: 't2i-only' }])
    await expect(preloadModelOptions('imageEdit')).resolves.toMatchObject([{ value: 'edit-only' }])
    await expect(preloadModelOptions('video', 'text_to_video')).resolves.toMatchObject([{ value: 't2v-only' }])
    await expect(preloadModelOptions('video', 'image_to_video')).resolves.toMatchObject([{ value: 'i2v-only' }])
  })

  it('keeps generic custom-call DTO publication from crossing image/edit or t2v/i2v picker modes', async () => {
    const dto = (kind: 'image' | 'video', modelKey: string) => {
      const source = { ...row(modelKey), kind, customCall: { script: "return 'asset'" } }
      const publication = derivePublishedExecution(source)
      const { customCall: _privateExecutionContract, ...publicFields } = source
      return { ...publicFields, ...publication }
    }
    mocks.listModels.mockImplementation(async ({ kind }: { kind: string }) => kind === 'image'
      ? [dto('image', 'generic-image')]
      : [dto('video', 'generic-video')])

    await expect(preloadModelOptions('image')).resolves.toMatchObject([{ value: 'generic-image' }])
    notifyModelOptionsRefresh()
    await expect(preloadModelOptions('imageEdit')).resolves.toEqual([])
    notifyModelOptionsRefresh()
    await expect(preloadModelOptions('video', 'text_to_video')).resolves.toMatchObject([{ value: 'generic-video' }])
    notifyModelOptionsRefresh()
    await expect(preloadModelOptions('video', 'image_to_video')).resolves.toEqual([])
  })

  it('storyboard queries retain reference-only models without admitting unavailable or unpublished rows', async () => {
    mocks.listModels.mockImplementation(async ({ kind }: { kind: string }) => kind === 'video'
      ? [
          { ...row('i2v-only', ['image_to_video'], { archetypeId: 'minimax-h3-apimart' }), kind: 'video' },
          { ...row('blocked', ['image_to_video']), kind: 'video', availability: { usable: false, reason: 'credential_missing' } },
          { ...row('unpublished', []), kind: 'video' },
        ]
      : [row('edit-only', ['image_edit'], { archetypeId: 'gpt-image-2' })])
    await expect(preloadModelOptions('video', 'any-published')).resolves.toMatchObject([{ value: 'i2v-only' }])
    await expect(preloadModelOptions('image', 'any-published')).resolves.toMatchObject([{ value: 'edit-only' }])
    await expect(preloadModelOptions('video')).resolves.toEqual([])
    await expect(preloadModelOptions('image')).resolves.toEqual([])
  })

  it('uses executable formats independently of verification masks through the real DTO-to-picker projection', async () => {
    const source = {
      ...row('shared-image'),
      vendorKey: 'source',
      meta: { adapter: {
        state: 'verified',
        activeRevision: 'revision-old',
        publicationModes: ['image_edit'],
        modes: [
          { taskKind: 'text_to_image', state: 'verified' },
          { taskKind: 'image_edit', state: 'verified' },
        ],
      } },
    }
    const sourceDto = { ...source, ...derivePublishedExecution(source, {
      mappings: [
        { vendorKey: 'source', modelKey: 'shared-image', taskKind: 'text_to_image', enabled: true },
        { vendorKey: 'source', modelKey: 'shared-image', taskKind: 'image_edit', enabled: true },
      ],
    }) }
    mocks.listModels.mockResolvedValue([
      sourceDto,
      { ...row('shared-image', ['text_to_image']), vendorKey: 'survivor' },
    ])
    mocks.listVendors.mockResolvedValue([
      { key: 'source', name: 'Source', enabled: true, authType: 'none' },
      { key: 'survivor', name: 'Survivor', enabled: true, authType: 'none' },
    ])

    await expect(preloadModelOptions('image')).resolves.toMatchObject([{ value: 'shared-image', vendor: 'source' }, { value: 'shared-image', vendor: 'survivor' }])
    notifyModelOptionsRefresh()
    await expect(preloadModelOptions('imageEdit')).resolves.toMatchObject([{ value: 'shared-image', vendor: 'source' }])
  })
})

// 2026-09-06 用户拍板：没接入的供应商，它的模型**不显示**（不是灰显沉底）。
// 闸只有这一道，开在 catalog 派生层——所以这里既测纯函数，也测它真的接在了取目录的链上。
describe('未接入的供应商在 catalog 那层就没了', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    notifyModelOptionsRefresh()
  })

  it('keepUsableModelRows 只放行主进程判为可用的行（不可用的一律挡）', () => {
    const rows: Array<{ modelKey: string; availability: ModelAvailability }> = [
      { modelKey: 'a', availability: { usable: true } },
      { modelKey: 'b', availability: { usable: false, reason: 'credential_missing' } },
    ]
    const kept = keepUsableModelRows(rows)
    expect(kept.map((option) => option.modelKey)).toEqual(['a'])
  })

  it('没有 availability 的行 fail-closed（夹具/旧缓存没过主进程投影，不当作可用）', () => {
    const stale: Array<{ modelKey: string; availability?: { usable: boolean } }> = [{ modelKey: 'a' }]
    expect(keepUsableModelRows(stale)).toEqual([])
  })

  it('拔了 key 但 vendor 仍 enabled 的家，模型一行都不出现（选择器也拿不到）', async () => {
    // 主进程的可用性判据已经把它判成 credential_missing —— 渲染层不再自己看 hasApiKey，
    // 那正是 2026-09-12 P0-10 里三份判据之一（见 modelAvailabilityAgreement.test.ts）。
    mocks.listModels.mockResolvedValue([
      { ...row('with-key'), vendorKey: 'has-key' },
      { ...row('no-key'), vendorKey: 'lost-key', availability: { usable: false, reason: 'credential_missing' } },
    ])
    mocks.listVendors.mockResolvedValue([
      { key: 'has-key', name: 'Has key', enabled: true, authType: 'bearer', hasApiKey: true },
      { key: 'lost-key', name: 'Lost key', enabled: true, authType: 'bearer', hasApiKey: false },
    ])

    await expect(preloadModelOptions('image')).resolves.toMatchObject([{ value: 'with-key', vendor: 'has-key' }])
  })
})

it('agent catalog capture includes reference-only models through the real publication and archetype projection', async () => {
  vi.clearAllMocks()
  notifyModelOptionsRefresh()
  mocks.listVendors.mockResolvedValue([{ key: 'relay', name: 'Relay', enabled: true, authType: 'none' }])
  mocks.listModels.mockImplementation(async ({ kind }: { kind: string }) => kind === 'video'
    ? [{ ...row('reference-video', ['image_to_video'], { archetypeId: 'vidu-q3' }), kind: 'video' }]
    : kind === 'image'
      ? [row('edit-only', ['image_edit'], { archetypeId: 'gpt-image-2' }), row('unpublished', [], { archetypeId: 'gpt-image-2' })]
      : [])
  const { listAvailableModelsForAgent, buildAgentModelEntries } = await import('../workbench/generationCanvas/agent/availableModels')
  const options = await Promise.all([preloadModelOptions('video', 'image_to_video'), preloadModelOptions('imageEdit')])
  mocks.agentModels.mockResolvedValueOnce({ revision: 1, entries: buildAgentModelEntries(options.flat()) })
  const entries = await listAvailableModelsForAgent()
  expect(entries.map((entry) => entry.modelId).sort()).toEqual(['edit-only', 'reference-video'])
})

it('shares concurrent agent catalog reads, reuses unchanged rows and discards a late pre-refresh result', async () => {
  resetCatalogStoreForTests()
  mocks.agentModels.mockReset()
  const { listAvailableModelsForAgent } = await import('../workbench/generationCanvas/agent/availableModels')
  const audio = { kind: 'audio', vendor: 'voice', label: 'Voice', modelId: 'voice-v1', modelAlias: null, defaultModeId: '', modes: [] }
  mocks.agentModels.mockResolvedValueOnce({ revision: 1, entries: [audio] }).mockResolvedValueOnce({ revision: 1 })
  const [first, same] = await Promise.all([listAvailableModelsForAgent(), listAvailableModelsForAgent()])
  expect(first).toMatchObject([audio])
  expect(same).toEqual(first)
  expect(mocks.agentModels).toHaveBeenCalledTimes(1)
  await expect(listAvailableModelsForAgent()).resolves.toEqual(first)
  expect(mocks.agentModels).toHaveBeenLastCalledWith(1)

  let finishOld!: (snapshot: unknown) => void
  mocks.agentModels.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve }))
  const stale = listAvailableModelsForAgent()
  notifyModelOptionsRefresh()
  mocks.agentModels.mockResolvedValueOnce({ revision: 2, entries: [] })
  const refreshed = listAvailableModelsForAgent()
  finishOld({ revision: 1, entries: [audio] })
  await expect(refreshed).resolves.toEqual([])
  await expect(stale).resolves.toEqual([])
  expect(mocks.agentModels).toHaveBeenCalledTimes(4)
})

describe('a failed catalog read never throws away the last good list', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    notifyModelOptionsRefresh()
    mocks.listVendors.mockResolvedValue([{ key: 'relay', name: 'Relay', enabled: true, authType: 'none' }])
  })

  it('after a refresh and a failing models:list the live cache is empty but the last good list is still offered', async () => {
    mocks.listModels.mockResolvedValue([row('keeper')])
    const first = await preloadModelOptions('image')
    expect(first.map((option) => option.value)).toEqual(['keeper'])

    notifyModelOptionsRefresh()
    mocks.listModels.mockRejectedValue(new Error('models:list exploded'))
    await expect(preloadModelOptions('image')).rejects.toThrow('models:list exploded')

    expect(peekCatalogModelOptions('image')).toBeNull()
    expect(peekLastGoodModelOptions('image')?.map((option) => option.value)).toEqual(['keeper'])
  })

  it('a failing vendors:list also leaves the last good list in place', async () => {
    mocks.listModels.mockResolvedValue([row('keeper-2')])
    await preloadModelOptions('image')
    notifyModelOptionsRefresh()
    mocks.listVendors.mockRejectedValue(new Error('vendors:list exploded'))
    await expect(preloadModelOptions('image')).rejects.toThrow('vendors:list exploded')
    expect(peekLastGoodModelOptions('image')?.map((option) => option.value)).toEqual(['keeper-2'])
  })

  it('an empty first read is not sticky once models arrive', async () => {
    mocks.listModels.mockResolvedValueOnce([])
    await expect(preloadModelOptions('image')).resolves.toEqual([])
    expect(peekCatalogModelOptions('image')).toBeNull()
    mocks.listModels.mockResolvedValueOnce([row('arrived')])
    await expect(preloadModelOptions('image')).resolves.toMatchObject([{ value: 'arrived' }])
    expect(peekCatalogModelOptions('image')).toMatchObject([{ value: 'arrived' }])
  })

  it('keeps peek null when empty read is unconfirmed by health, and returns [] once health confirms empty', async () => {
    const { getWorkbenchModelCatalogHealth } = await import('../workbench/api/modelCatalogApi')
    const healthMock = vi.mocked(getWorkbenchModelCatalogHealth)
    mocks.listModels.mockResolvedValue([])
    healthMock.mockResolvedValueOnce({
      ok: true,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 },
      byKind: [{ kind: 'image', enabledModels: 1, executableModels: 1 }],
      issues: [],
    })
    await expect(preloadModelOptions('image')).resolves.toEqual([])
    const { getCatalogHealth } = await import('./modelCatalogCache')
    await getCatalogHealth()
    expect(peekCatalogModelOptions('image')).toBeNull()

    notifyModelOptionsRefresh()
    healthMock.mockResolvedValueOnce({
      ok: false,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
      byKind: [{ kind: 'image', enabledModels: 1, executableModels: 0 }],
      issues: [{ code: 'vendor_api_key_missing', severity: 'error', message: 'API key missing: relay', kind: 'image' }],
    })
    await expect(preloadModelOptions('image')).resolves.toEqual([])
    await getCatalogHealth()
    expect(peekCatalogModelOptions('image')).toEqual([])

    mocks.listModels.mockResolvedValueOnce([row('late-arrival')])
    await expect(preloadModelOptions('image')).resolves.toMatchObject([{ value: 'late-arrival' }])
    expect(peekCatalogModelOptions('image')).toMatchObject([{ value: 'late-arrival' }])
  })

  it('treats non-empty bucket rows with zero matches for requiredMode as settled empty []', async () => {
    mocks.listModels.mockResolvedValueOnce([row('t2i-only', ['text_to_image'])])
    await expect(preloadModelOptions('image', 'text_to_image')).resolves.toMatchObject([{ value: 't2i-only' }])
    expect(peekCatalogModelOptions('imageEdit', 'image_edit')).toEqual([])
  })

  it('a later good read replaces the kept list (the kept list is never newer than the last success)', async () => {
    mocks.listModels.mockResolvedValue([row('old')])
    await preloadModelOptions('image')
    notifyModelOptionsRefresh()
    mocks.listModels.mockResolvedValue([row('new')])
    await preloadModelOptions('image')
    expect(peekLastGoodModelOptions('image')?.map((option) => option.value)).toEqual(['new'])
  })

  it('a mode first served by the synchronous in-memory peek (no IPC) is also remembered: later read failure keeps it and says stale_kept', async () => {
    // 桶里的行 + 供应商名是读成功得来的；另一个模式第一次被同步 peek 在内存里筛出来，没走 getCatalogModelOptions。
    mocks.listModels.mockResolvedValue([row('both', ['text_to_image', 'image_edit'])])
    await preloadModelOptions('image') // 只问 text_to_image：把 image 桶的行和供应商名读进内存
    const editQueriesBefore = mocks.listModels.mock.calls.length
    const peeked = peekCatalogModelOptions('image', 'image_edit')
    expect(peeked?.map((option) => option.value)).toEqual(['both'])
    expect(mocks.listModels.mock.calls.length).toBe(editQueriesBefore) // 同步取，零 IO

    notifyModelOptionsRefresh()
    mocks.listModels.mockRejectedValue(new Error('models:list exploded'))
    const failure = await preloadModelOptions('image', 'image_edit').catch((error: Error) => error)
    expect(failure).toBeInstanceOf(Error)

    expect(peekCatalogModelOptions('image', 'image_edit')).toBeNull()
    const kept = peekLastGoodModelOptions('image', 'image_edit') ?? []
    expect(kept.map((option) => option.value)).toEqual(['both'])
    const derived = deriveModelCatalogStatus({ kind: 'image', options: kept, health: null, error: failure as Error, loading: false })
    expect(derived.status).toBe('stale_kept')
    expect(derived.message).toContain('models:list exploded')
  })

  it('never read successfully + failing: nothing is invented, the empty state stays empty (the error carries the reason)', async () => {
    mocks.listModels.mockRejectedValue(new Error('models:list exploded'))
    await expect(preloadModelOptions('audio')).rejects.toThrow('models:list exploded')
    expect(peekLastGoodModelOptions('audio')).toBeNull()
  })
})

// 2026-10-19 拆解转写腿根因：「哪些模型能跑某个模式」原来有两个答案——这里（chip 的选项）按模式问，
// 主进程的转写腿按 kind 问（于是 Suno / TTS 也被拿去转写）。现在两边过同一条 `rowServesMode`；
// 这条钉住：同一份投影进来，下拉列出的就是主进程会挑的那一组，一行不多一行不少。
describe('模式级候选：下拉与主进程同一条判据', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    notifyModelOptionsRefresh()
    mocks.listVendors.mockResolvedValue([{ key: 'relay', name: 'Relay', enabled: true, authType: 'none' }])
  })

  it('audio 桶里只有发布了 transcribe 且可用的行进转写下拉', async () => {
    const { rowServesMode } = await import('../../electron/shared/modelPublication')
    const audio = (modelKey: string, publishedModes: string[], usable = true) => ({
      ...row(modelKey, publishedModes), kind: 'audio' as const,
      availability: usable ? { usable: true as const } : { usable: false as const, reason: 'credential_missing' as const },
    })
    const rows = [
      audio('tts-and-stt', ['text_to_audio', 'transcribe']),
      audio('music-only', ['text_to_audio']),
      audio('stt-no-key', ['transcribe'], false),
      audio('stt-local', ['transcribe']),
    ]
    mocks.listModels.mockResolvedValue(rows)
    const listed = (await preloadModelOptions('audio', 'transcribe')).map((option) => option.value)
    expect(listed).toEqual(['tts-and-stt', 'stt-local'])
    expect(listed).toEqual(rows.filter((item) => rowServesMode(item, 'transcribe')).map((item) => item.modelKey))
  })
})


describe('old adapter diagnostics never hide a usable row', () => {
 it('uses the real canvas projection: a row whose last format run is unverified or failed stays selectable when availability says usable', async () => {
  notifyModelOptionsRefresh();
  mocks.listVendors.mockResolvedValue([{key: 'relay', name: 'Relay', enabled: true}]);
  mocks.listModels.mockResolvedValue([
   row('pending', ['text_to_image'], {adapter: {state: 'unverified'}}),
   row('failed', ['text_to_image'], {adapter: {state: 'failed'}})
  ]);
  expect((await preloadModelOptions('image', 'text_to_image')).map(item => item.value)).toEqual(['pending', 'failed']);
 });
});

it('真实 APIMart Lite/Ext 不按名字消失，文生图与改图仍只给支持的模式，失败回读不丢候选', async () => {
  const { APIMART_IMAGE_MODELS } = await import('../../electron/catalog/apimartImages')
  const rows = APIMART_IMAGE_MODELS.map(seed => ({
    ...row(seed.modelKey), vendorKey: 'apimart', labelZh: seed.labelZh,
    meta: { archetypeId: seed.archetypeId },
    ...derivePublishedExecution({ vendorKey: 'apimart', modelKey: seed.modelKey, kind: 'image', enabled: true }, {
      mappings: seed.mappings.map(mapping => ({ ...mapping, vendorKey: 'apimart', modelKey: seed.modelKey, enabled: true })),
    }),
  }))
  notifyModelOptionsRefresh()
  mocks.listVendors.mockResolvedValue([{ key: 'apimart', name: 'APIMart' }])
  mocks.listModels.mockResolvedValue(rows)
  for (const mode of ['text_to_image', 'image_edit'] as const) {
    const options = await preloadModelOptions('image', mode)
    expect(options.map(option => option.value)).toEqual(rows.filter(item => item.publishedModes.includes(mode)).map(item => item.modelKey))
    expect(options.map(option => option.value)).toEqual(expect.arrayContaining(['gemini-3.1-flash-lite-image', 'gemini-3.1-flash-lite-image-ext']))
    expect(peekCatalogModelOptions('image', mode)).toBe(options)
    expect(peekLastGoodModelOptions('image', mode)).toBe(options)
  }
  const textOnly = rows.find(item => !item.publishedModes.includes('image_edit'))!
  expect(textOnly).toBeDefined()
  expect((await preloadModelOptions('imageEdit')).map(option => option.value)).not.toContain(textOnly.modelKey)
})

it('同模型原始 ID 和别名由现有身份归并收成一行，保留两条调用身份', async () => {
  const { dedupeModelOptions } = await import('./modelIdentity')
  notifyModelOptionsRefresh()
  mocks.listVendors.mockResolvedValue([{ key: 'relay', name: 'Relay' }])
  mocks.listModels.mockResolvedValue([
    { ...row('gemini-2.5-flash-image'), labelZh: 'Nano Banana', modelAlias: null },
    { ...row('nano-banana'), labelZh: 'Nano Banana', modelAlias: 'gemini-2.5-flash-image' },
  ])
  const options = await preloadModelOptions('image')
  const deduped = dedupeModelOptions(options)
  expect(options).toHaveLength(2)
  expect(deduped).toHaveLength(1)
  expect(deduped[0]!.providers.map(provider => provider.option.value)).toEqual(['gemini-2.5-flash-image', 'nano-banana'])
})

describe('applyPushedCatalogSnapshot monotonic revision & single-store tri-state', () => {
  it('keeps the last connected model through a read failure only until a newer snapshot confirms disconnection', async () => {
    resetCatalogStoreForTests()
    const connectedRow = { ...row('dreamina-image', ['text_to_image', 'image_edit']), vendorKey: 'dreamina' }
    const connected = {
      revision: 1,
      vendors: [{ key: 'dreamina', name: 'Dreamina', enabled: true, authType: 'none' }],
      models: [connectedRow],
      mappings: [],
    }
    expect(applyPushedCatalogSnapshot(connected)).toBe('applied')
    expect(selectModelOptionsState('image').options).toMatchObject([{ vendor: 'dreamina', value: 'dreamina-image' }])
    expect(selectModelOptionsState('imageEdit').options).toMatchObject([{ vendor: 'dreamina', value: 'dreamina-image' }])

    const failRefresh = async () => {
      mocks.listModels.mockRejectedValueOnce(new Error('models:list exploded'))
      await expect(hydrateModelCatalog({ force: true })).resolves.toBeNull()
    }
    await failRefresh()
    expect(selectModelOptionsState('image').status).toBe('stale_kept')
    expect(selectModelOptionsState('imageEdit').status).toBe('stale_kept')

    const disconnectedRow = { ...connectedRow, availability: { usable: false, reason: 'connection_required' } }
    expect(applyPushedCatalogSnapshot({ ...connected, revision: 2, models: [disconnectedRow] })).toBe('applied')
    expect(selectModelOptionsState('image').options).toEqual([])
    expect(applyPushedCatalogSnapshot(connected)).toBe('stale_ignored')

    await failRefresh()
    expect(selectModelOptionsState('image').options).toEqual([])
    expect(selectModelOptionsState('imageEdit').options).toEqual([])
    resetCatalogStoreForTests()
  })

  it('applies newer revision snapshots directly into ready state and ignores stale out-of-order revisions', () => {
    resetCatalogStoreForTests()
    expect(getCatalogStoreState().status).toBe('uninitialized')
    expect(selectModelOptionsState('image').status).toBe('loading')
    expect(peekGenerationRecommendations()).toBeNull()
    const recommendations = (modelKey: string) => Object.fromEntries(GENERATION_RECOMMENDATION_TASK_KINDS.map((task) => {
      const choices = task === 'text_to_image' ? [{ vendorKey: 'relay', modelKey }] : []
      return [task, { saved: null, short: choices, long: choices }]
    }))

    const preview = (key: string) => ({ vendorKey: 'apimart', changes: { text_to_image: recommendations(key).text_to_image } })
    const previewFromStore = () => {
      const state = getCatalogStoreState()
      return state.status === 'ready' ? state.data.connectionPreview : null
    }
    const v2 = {
      revision: 2,
      vendors: [{ key: 'relay', name: 'Relay v2', enabled: true, authType: 'none' }],
      models: [row('model-v2')],
      generationRecommendations: recommendations('model-v2'),
      connectionPreview: preview('preview-v2'),
      mappings: [],
      health: {
        ok: true,
        readOnly: null,
        counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
        byKind: [{ kind: 'image' as const, enabledModels: 1, executableModels: 1 }],
        issues: [],
      },
    }
    expect(applyPushedCatalogSnapshot(v2)).toBe('applied')
    expect(selectModelOptionsState('image').status).toBe('ready')
    expect(selectModelOptionsState('image').options.map((o) => o.value)).toEqual(['model-v2'])
    expect(peekGenerationRecommendations()?.text_to_image.short[0]?.modelKey).toBe('model-v2')
    expect(Object.isFrozen(peekGenerationRecommendations()?.text_to_image.short[0])).toBe(true)
    expect(previewFromStore()?.recommendations.text_to_image.short[0]?.modelKey).toBe('preview-v2')
    expect(Object.isFrozen(previewFromStore()?.recommendations.text_to_image.short[0])).toBe(true)

    // Out-of-order older packet (revision 1) must be discarded without overwriting v2.
    const staleV1 = { ...v2, revision: 1, models: [row('model-v1-stale')], generationRecommendations: recommendations('model-v1-stale'), connectionPreview: preview('preview-v1-stale') }
    expect(applyPushedCatalogSnapshot(staleV1)).toBe('stale_ignored')
    expect(selectModelOptionsState('image').options.map((o) => o.value)).toEqual(['model-v2'])
    expect(peekGenerationRecommendations()?.text_to_image.short[0]?.modelKey).toBe('model-v2')

    expect(previewFromStore()?.recommendations.text_to_image.short[0]?.modelKey).toBe('preview-v2')

    // Invalid payload returns invalid_payload so callers can fall back to explicit refresh.
    expect(applyPushedCatalogSnapshot(undefined)).toBe('invalid_payload')
    expect(applyPushedCatalogSnapshot({ revision: 'bad' })).toBe('invalid_payload')

    // Newer revision 3 cleanly advances store.
    const v3 = { ...v2, revision: 3, models: [row('model-v3')], generationRecommendations: recommendations('model-v3'), connectionPreview: null }
    expect(applyPushedCatalogSnapshot(v3)).toBe('applied')
    expect(selectModelOptionsState('image').options.map((o) => o.value)).toEqual(['model-v3'])
    expect(peekGenerationRecommendations()?.text_to_image.short[0]?.modelKey).toBe('model-v3')
    expect(previewFromStore()).toBeNull()
    notifyModelOptionsRefresh()
    expect(peekGenerationRecommendations()).toBeNull()
    resetCatalogStoreForTests()
  })

  it('preserves selector & options reference identity across unrelated empty-bucket and health merges (prevents React effect loops)', async () => {
    resetCatalogStoreForTests()
    const { getWorkbenchModelCatalogHealth } = await import('../workbench/api/modelCatalogApi')
    const { getCatalogHealth } = await import('./modelCatalogCache')
    const healthMock = vi.mocked(getWorkbenchModelCatalogHealth)
    mocks.listVendors.mockResolvedValue([{ key: 'relay', name: 'Relay', enabled: true, authType: 'none' }])
    mocks.listModels.mockImplementation(async (params?: { kind?: string }) => (
      params?.kind === 'image' ? [row('stable-img', ['text_to_image', 'image_edit'])] : []
    ))
    healthMock.mockResolvedValue({
      ok: true,
      counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
      byKind: [{ kind: 'image', enabledModels: 1, executableModels: 1 }],
      issues: [],
    })

    await preloadModelOptions('image', 'any-published')
    await getCatalogHealth()
    const before = selectModelOptionsState('image', 'any-published')
    expect(before.options.map((o) => o.value)).toEqual(['stable-img'])

    // First text empty-bucket merge registers 'text' in loadedKinds but must NOT invalidate 'image:*' options or projection.
    await preloadModelOptions('text')
    const afterFirstText = selectModelOptionsState('image', 'any-published')
    expect(afterFirstText).toBe(before)
    expect(afterFirstText.options).toBe(before.options)

    // Subsequent repeated empty-bucket reads for 'text' must be a complete no-op with zero store emissions.
    let emissions = 0
    const unsub = subscribeCatalogStore(() => { emissions += 1 })
    try {
      await preloadModelOptions('text')
      await preloadModelOptions('text')
    } finally {
      unsub()
    }
    expect(emissions).toBe(0)
    expect(selectModelOptionsState('image', 'any-published')).toBe(before)
    expect(selectModelOptionsState('image', 'any-published').options).toBe(before.options)
    resetCatalogStoreForTests()
  })

  it('keeps modelCatalogCache.ts free of runtime react imports so Node/ESM agent-runtime tests can import it safely', () => {
    const source = readFileSync(fileURLToPath(new URL('./modelCatalogCache.ts', import.meta.url)), 'utf8')
    expect(source).not.toMatch(/^\s*import\s+(?!type\b)[^\n]*from\s+['"]react['"]/m)
    expect(source).not.toMatch(/\brequire\(\s*['"]react['"]\s*\)/)
  })
})
