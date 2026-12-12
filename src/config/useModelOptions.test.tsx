// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listModels: vi.fn(),
  listVendors: vi.fn(),
  getHealth: vi.fn(),
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => process.cwd() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}))

vi.mock('../workbench/api/modelCatalogApi', () => ({
  getWorkbenchModelCatalogHealth: mocks.getHealth,
  listWorkbenchModelCatalogModels: mocks.listModels,
  listWorkbenchModelCatalogVendors: mocks.listVendors,
  listWorkbenchModelCatalogMappings: vi.fn().mockResolvedValue([]),
}))

import { deriveModelCatalogHealth } from '../../electron/catalog/catalogHealth'
import { CURRENT_CATALOG_VERSION, type CatalogState } from '../../electron/catalog/types'
import { notifyModelOptionsRefresh, preloadModelOptions } from './modelCatalogCache'
import { isConfirmedEmptyCatalogStatus } from './modelCatalogStatus'
import { useModelOptionsState, type ModelOptionsState } from './useModelOptions'

const row = (modelKey: string, publishedModes: string[] = ['text_to_image']) => ({
  modelKey,
  vendorKey: 'relay',
  labelZh: modelKey,
  kind: 'image' as const,
  enabled: true,
  published: publishedModes.length > 0,
  publishedModes,
  availability: publishedModes.length > 0
    ? { usable: true as const }
    : { usable: false as const, reason: 'model_unpublished' as const },
  createdAt: 't',
  updatedAt: 't',
})

const runnableHealth = () => ({
  ok: true,
  counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 1, enabledMappings: 1, enabledApiKeys: 1 },
  byKind: [{ kind: 'image' as const, enabledModels: 1, executableModels: 1 }],
  issues: [],
})

function Probe({
  kind = 'image',
  requiredMode,
  onState,
}: {
  kind?: 'image' | 'imageEdit' | 'model3d' | 'video' | 'text'
  requiredMode?: 'text_to_image' | 'image_edit' | 'any-published'
  onState: (state: ModelOptionsState) => void
}) {
  const state = useModelOptionsState(kind, requiredMode)
  onState(state)
  return null
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('useModelOptionsState catalog lifecycle', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.clearAllMocks()
    notifyModelOptionsRefresh()
    mocks.listVendors.mockResolvedValue([{ key: 'relay', name: 'Relay', enabled: true, authType: 'none' }])
    container = document.createElement('div')
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps status loading (not kind_empty) on initial empty read while unconfirmed, including across sibling mounts, then resolves to ready', async () => {
    mocks.listModels
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row('arrived-model')])
    mocks.getHealth.mockResolvedValue(runnableHealth())

    let latestFirst!: ModelOptionsState
    let latestSecond!: ModelOptionsState
    await act(async () => {
      root.render(<Probe kind="image" onState={(state) => { latestFirst = state }} />)
    })
    await flushMicrotasks()

    expect(latestFirst.loading).toBe(true)
    expect(latestFirst.status).toBe('loading')
    expect(latestFirst.options).toEqual([])

    // Mount a second composer while the first read saw [] and is still polling:
    // it must also remain in loading rather than flashing kind_empty.
    await act(async () => {
      root.render(
        <>
          <Probe kind="image" onState={(state) => { latestFirst = state }} />
          <Probe kind="image" onState={(state) => { latestSecond = state }} />
        </>,
      )
    })
    await flushMicrotasks()

    expect(latestSecond.loading).toBe(true)
    expect(latestSecond.status).toBe('loading')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    await flushMicrotasks()

    expect(latestFirst.loading).toBe(false)
    expect(latestFirst.status).toBe('ready')
    expect(latestFirst.options.map((option) => option.value)).toEqual(['arrived-model'])
    expect(latestSecond.loading).toBe(false)
    expect(latestSecond.status).toBe('ready')
  })

  it('stops polling immediately when real deriveModelCatalogHealth reports executableModels === 0 (including model3d)', async () => {
    const state: CatalogState = {
      version: CURRENT_CATALOG_VERSION,
      vendors: [{
        key: 'relay',
        name: 'Relay',
        enabled: true,
        baseUrlHint: 'https://relay.example.test/v1',
        authType: 'bearer',
        createdAt: 't',
        updatedAt: 't',
      }],
      models: [
        { vendorKey: 'relay', modelKey: 'img-1', labelZh: 'Img 1', kind: 'image', enabled: true, createdAt: 't', updatedAt: 't' },
        { vendorKey: 'relay', modelKey: 'mesh-1', labelZh: 'Mesh 1', kind: 'model3d', enabled: true, createdAt: 't', updatedAt: 't' },
      ],
      mappings: [],
      apiKeysByVendor: {},
    }
    const realHealth = deriveModelCatalogHealth(state)
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue(realHealth)

    let imageState!: ModelOptionsState
    let model3dState!: ModelOptionsState
    await act(async () => {
      root.render(
        <>
          <Probe kind="image" onState={(s) => { imageState = s }} />
          <Probe kind="model3d" onState={(s) => { model3dState = s }} />
        </>,
      )
    })
    await flushMicrotasks()

    expect(imageState.loading).toBe(false)
    expect(imageState.status).toBe('incomplete')
    expect(model3dState.loading).toBe(false)
    expect(model3dState.status).toBe('incomplete')

    const callsAfterFirstSettle = mocks.listModels.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(mocks.listModels.mock.calls.length).toBe(callsAfterFirstSettle)
  })

  it('does not poll when non-empty bucket rows exist in cache but none match requiredMode', async () => {
    mocks.listModels.mockResolvedValue([row('t2i-only', ['text_to_image'])])
    mocks.getHealth.mockResolvedValue(runnableHealth())

    let editState!: ModelOptionsState
    await act(async () => {
      root.render(<Probe kind="imageEdit" requiredMode="image_edit" onState={(s) => { editState = s }} />)
    })
    await flushMicrotasks()

    expect(editState.loading).toBe(false)
    expect(editState.status).toBe('kind_empty')
    expect(editState.options).toEqual([])
    expect(mocks.listModels).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(mocks.listModels).toHaveBeenCalledTimes(1)
  })

  it('stops polling and resolves to kind_empty once 30 retry attempts exhaust without models arriving', async () => {
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth.mockResolvedValue(runnableHealth())

    let latest!: ModelOptionsState
    await act(async () => {
      root.render(<Probe kind="image" onState={(s) => { latest = s }} />)
    })
    await flushMicrotasks()
    expect(latest.status).toBe('loading')

    for (let step = 0; step < 30; step += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500)
      })
      await flushMicrotasks()
    }

    expect(latest.loading).toBe(false)
    expect(latest.status).toBe('kind_empty')
    expect(mocks.listModels).toHaveBeenCalledTimes(31)
  })

  it('surfaces api_unreachable immediately without retrying when catalog read fails on a fresh kind, and stale_kept when lastGoodOptions exist', async () => {
    // Fresh kind ('video') with no prior successful read -> api_unreachable
    mocks.listModels.mockRejectedValueOnce(new Error('ipc exploded'))
    mocks.getHealth.mockResolvedValue(runnableHealth())

    let videoState!: ModelOptionsState
    await act(async () => {
      root.render(<Probe kind="video" onState={(s) => { videoState = s }} />)
    })
    await flushMicrotasks()

    expect(videoState.loading).toBe(false)
    expect(videoState.status).toBe('api_unreachable')
    expect(videoState.statusMessage).toContain('ipc exploded')
    expect(mocks.listModels).toHaveBeenCalledTimes(1)

    // Prior successful read on 'image' followed by refresh failure -> stale_kept
    mocks.listModels.mockResolvedValueOnce([row('keeper')])
    let imageState!: ModelOptionsState
    await act(async () => {
      root.render(<Probe kind="image" onState={(s) => { imageState = s }} />)
    })
    await flushMicrotasks()
    expect(imageState.status).toBe('ready')

    mocks.listModels.mockRejectedValueOnce(new Error('refresh failed'))
    await act(async () => {
      notifyModelOptionsRefresh()
    })
    await flushMicrotasks()

    expect(imageState.loading).toBe(false)
    expect(imageState.status).toBe('stale_kept')
    expect(imageState.options.map((option) => option.value)).toEqual(['keeper'])
    expect(imageState.statusMessage).toContain('refresh failed')
  })

  it('bypasses stale catalogHealthCache on retry attempts (attempt > 0) so health changes settle retry', async () => {
    mocks.listModels.mockResolvedValue([])
    mocks.getHealth
      .mockResolvedValueOnce(runnableHealth())
      .mockResolvedValueOnce({
        ok: false,
        counts: { vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0 },
        byKind: [],
        issues: [{ code: 'catalog_empty', severity: 'error', message: 'empty' }],
      })

    let latest!: ModelOptionsState
    await act(async () => {
      root.render(<Probe kind="image" onState={(s) => { latest = s }} />)
    })
    await flushMicrotasks()
    expect(latest.status).toBe('loading')
    expect(mocks.getHealth).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    await flushMicrotasks()

    expect(mocks.getHealth).toHaveBeenCalledTimes(2)
    expect(latest.loading).toBe(false)
    expect(latest.status).toBe('catalog_empty')
  })

  it('does not lock an empty vendor names Map in cache when vendors:list transiently returns []', async () => {
    mocks.listModels.mockResolvedValue([row('flux-pro')])
    mocks.listVendors
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ key: 'relay', name: 'Relay Studio', enabled: true, authType: 'none' }])

    const first = await preloadModelOptions('image')
    expect(first[0]?.vendorName).toBeUndefined()

    const second = await preloadModelOptions('image')
    expect(second[0]?.vendorName).toBe('Relay Studio')
    expect(mocks.listVendors).toHaveBeenCalledTimes(2)
  })

  it('treats only confirmed empty/unreachable/incomplete statuses as confirmed empty', () => {
    expect(isConfirmedEmptyCatalogStatus('catalog_empty')).toBe(true)
    expect(isConfirmedEmptyCatalogStatus('kind_empty')).toBe(true)
    expect(isConfirmedEmptyCatalogStatus('api_unreachable')).toBe(true)
    expect(isConfirmedEmptyCatalogStatus('incomplete')).toBe(true)
    expect(isConfirmedEmptyCatalogStatus('loading')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus('stale_kept')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus('ready')).toBe(false)
    expect(isConfirmedEmptyCatalogStatus(undefined)).toBe(false)
  })
})
