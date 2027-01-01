import React from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LaneWorkspaceProjection } from '../../../../electron/shared/agentLane/laneContracts'
import type { LaneClient } from '../lane/laneClient'
import type { ModelCatalogModelDto, ModelCatalogVendorDto } from '../../api/modelCatalogApi'
import { getAssistantModelPref, setAssistantModelPref } from '../assistantModelPref'
import { getSendCostUnit, setSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { publicEstimateCny, publicEstimateUsd } from '../../generationCanvas/spend/sendCostFormat'
import { createReactTestRenderer } from './testReactRenderer'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => { map.clear() },
  }
}

const hoisted = vi.hoisted(() => {
  const workspace: LaneWorkspaceProjection = {
    workspaceId: 'ws-heal',
    lanes: [{ laneName: 'main', sessionId: 'session-heal', createdAt: 1, updatedAt: 1 }],
    active: {
      lane: 'main',
      running: false,
      parts: [],
      queues: [],
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        context: { tokens: { state: 'unknown', reason: 'no-settled-turn' }, tidyAt: 80, tidyCost: 'nothing' },
        reasoningTokens: { state: 'unknown', reason: 'no-settled-turn' },
        cost: { state: 'unknown', reason: 'no-settled-turn' },
      },
      thinking: { level: 'off', supportedLevels: ['off'], canTurnOff: true },
      history: { hasMore: false },
    },
  }
  const owner = {
    subscriptionId: 'ws-heal',
    binding: { projectId: 'proj-heal', immutableProjectUuid: 'uuid-heal', projectGeneration: 1 },
  }
  const storeState = {
    timelineHistory: { entries: { pastStates: [] as unknown[] } },
    projectAgentDraft: '',
    projectAgentDraftRevision: 0,
    projectAgentDraftDisplayText: null as string | null,
    projectAgentDraftIntent: null,
    projectAgentAdmissionId: null as string | null,
    projectAgentAttachments: [] as unknown[],
    projectAgentReferences: [] as unknown[],
    projectAgentRecoveredDrafts: [] as unknown[],
    creationActiveSkill: null,
    selectedLibraryPrompt: null,
    setSelectedLibraryPrompt: vi.fn(),
    projectAgentApprovalPolicy: { mode: 'request' as const },
    setProjectAgentApprovalPolicy: vi.fn(),
    timeline: { fps: 30, tracks: [], textClips: [] },
    selectedTimelineClipIds: [] as string[],
    activeDocumentId: 'doc-heal',
    storyboardDesignsByDocumentId: {},
    activeStoryboardId: null,
    workbenchDocuments: [{ id: 'doc-heal', title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }],
    creationAiModeId: 'default',
  }
  const say = vi.fn<LaneClient['say']>().mockResolvedValue({ ok: true })
  const setModel = vi.fn<LaneClient['setModel']>().mockResolvedValue({ ok: true })
  const listVendors = vi.fn<() => Promise<ModelCatalogVendorDto[]>>()
  const listModels = vi.fn<(query?: { kind?: string; enabled?: boolean }) => Promise<ModelCatalogModelDto[]>>()
  return { workspace, owner, storeState, say, setModel, listVendors, listModels }
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}))

vi.mock('../lane/laneClient', () => ({
  laneClient: {
    subscribe: () => () => undefined,
    subscribeConnection: () => () => undefined,
    connectionFailure: () => null,
    workspace: () => hoisted.workspace,
    projection: () => hoisted.workspace.active,
    lanes: () => hoisted.workspace.lanes,
    context: () => hoisted.owner,
    conversation: () => ({ workspaceId: 'ws-heal', laneName: 'main', sessionId: 'session-heal' }),
    prepareInput: async () => ({ workspaceId: 'ws-heal', laneName: 'main', sessionId: 'session-heal' }),
    say: hoisted.say,
    setModel: hoisted.setModel,
    abort: vi.fn(async () => ({ ok: true as const })),
    retryOpen: vi.fn(async () => true),
  },
}))

vi.mock('../../timeline/agent/timelineAgentEdits', () => ({
  useLiveTimelineAgentStep: () => undefined, liveTimelineAgentStep: () => undefined, timelineAgentEditOf: () => undefined,
}))

vi.mock('../../workbenchStore', () => ({
  useWorkbenchStore: Object.assign(
    (selector: (state: typeof hoisted.storeState) => unknown) => selector(hoisted.storeState),
    {
      subscribe: () => () => undefined,
      getState: () => hoisted.storeState,
      setState: (patch: Partial<typeof hoisted.storeState> | ((state: typeof hoisted.storeState) => Partial<typeof hoisted.storeState>)) =>
        Object.assign(hoisted.storeState, typeof patch === 'function' ? patch(hoisted.storeState) : patch),
    },
  ),
}))

vi.mock('../../generationCanvas/store/generationCanvasStore', () => {
  const canvasState = { persistRevision: 1, nodes: [], edges: [], selectedNodeIds: [], activeProjectId: 'proj-heal' }
  return {
    useGenerationCanvasStore: Object.assign(
      (selector: (state: typeof canvasState) => unknown) => selector(canvasState),
      { getState: () => canvasState },
    ),
  }
})

vi.mock('../../project/documentSessionPort', () => ({
  documentStateOnPage: () => ({ revision: 1, contentHash: 'fnv1a-heal', anchor: { kind: 'whole-document' as const } }),
}))

vi.mock('../../api/modelCatalogApi', () => ({
  annotateCatalogModelContextWindows: <T,>(rows: readonly T[]) => [...rows],
  getWorkbenchModelCatalogHealth: async () => ({
    ok: true,
    readOnly: null,
    counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 },
    byKind: [],
    issues: [],
  }),
  getWorkbenchModelCatalogSnapshot: async () => null,
  listWorkbenchModelCatalogMappings: async () => [],
  listWorkbenchModelCatalogVendors: () => hoisted.listVendors(),
  listWorkbenchModelCatalogModels: (query?: { kind?: string; enabled?: boolean }) => hoisted.listModels(query),
}))

vi.mock('../../api/skillApi', () => ({
  listWorkbenchSkills: async () => [],
}))

vi.mock('../../common/useVendorPreference', () => ({
  useVendorPreferenceOrder: () => [],
}))

vi.mock('../../generationCanvas/model/generationModelDefaults', () => {
  const emptyDefaults = Object.freeze({})
  return {
    getGenerationModelDefaults: () => emptyDefaults,
    getStarterVideoResolution: () => null,
    getUnpickedVideoResolution: () => null,
    loadGenerationModelDefaults: async () => emptyDefaults,
    mediaKindForTaskKind: () => 'image',
    saveGenerationModelDefaults: async () => undefined,
    subscribeGenerationModelDefaults: () => () => undefined,
  }
})

vi.mock('../../generationCanvas/agent/proposalUndo', () => ({
  getCommittedProposal: () => null,
  subscribeCommittedProposal: () => () => undefined,
  runProposalUndo: vi.fn(),
}))

import { hydrateModelCatalog, notifyModelOptionsRefresh, resetCatalogStoreForTests } from '../../../config/modelCatalogCache'
import { useAgentPanelV4Data, type AgentPanelV4Data } from './useAgentPanelV4Data'
import { useAgentPanelV4Actions, type AgentPanelV4Actions } from './useAgentPanelV4Actions'

function textModel(vendorKey: string, modelKey: string, usable = true): ModelCatalogModelDto {
  return {
    id: `${vendorKey}:${modelKey}`,
    vendorKey,
    modelKey,
    kind: 'text',
    labelZh: modelKey,
    enabled: usable,
    availability: usable ? { usable: true } : { usable: false, reason: 'model_disabled' },
    updatedAt: '2026-12-13T00:00:00Z',
  } as unknown as ModelCatalogModelDto
}

const VENDORS: ModelCatalogVendorDto[] = [
  { key: 'apimart', name: 'APIMart', enabled: true, hasApiKey: true } as unknown as ModelCatalogVendorDto,
]

describe('Addendum C: saved assistantModelPref self-heals cleanly before send()', () => {
  let latestData: AgentPanelV4Data | null = null
  let latestActions: AgentPanelV4Actions | null = null
  let renderer: ReturnType<typeof createReactTestRenderer> | null = null
  let storage = createMemoryStorage()
  let bus = new EventTarget()

  function Harness() {
    const data = useAgentPanelV4Data()
    const actions = useAgentPanelV4Actions('generation', data, () => undefined)
    latestData = data
    latestActions = actions
    return null
  }

  function installWindow() {
    storage = createMemoryStorage()
    bus = new EventTarget()
    const fakeWindow = {
      localStorage: storage,
      addEventListener: bus.addEventListener.bind(bus),
      removeEventListener: bus.removeEventListener.bind(bus),
      dispatchEvent: bus.dispatchEvent.bind(bus),
    }
    Reflect.set(globalThis, 'window', fakeWindow)
    Reflect.set(globalThis, 'localStorage', storage)
  }

  beforeAll(() => {
    installWindow()
  })

  beforeEach(() => {
    installWindow()
    resetCatalogStoreForTests()
    latestData = null
    latestActions = null
    hoisted.say.mockClear()
    hoisted.setModel.mockClear()
    hoisted.storeState.projectAgentAdmissionId = null
    hoisted.listVendors.mockResolvedValue(VENDORS)
  })

  afterEach(() => {
    if (renderer) {
      renderer.close()
      renderer = null
    }
    storage.clear()
  })

  async function flush() {
    renderer!.flushPassiveEffects()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    renderer!.flushPassiveEffects()
  }

  it('keeps a positive chat estimate visible in the selected currency without sending again', async () => {
    const original = hoisted.workspace
    const previousUnit = getSendCostUnit()
    const quote = { unit: 'usd' as const, usd: 0.001 }
    try {
      hoisted.workspace = {
        ...original,
        active: { ...original.active, usage: {
          ...original.active.usage, cost: { state: 'known', value: quote.usd },
          turnId: 'last', turnCost: { state: 'known', value: 0.000046 }, projectCost: { state: 'known', value: 0.001162 },
        } },
      }
      hoisted.listModels.mockResolvedValue([])
      setSendCostUnit('credits')
      renderer = createReactTestRenderer()
      renderer.render(React.createElement(Harness))
      await flush()
      const amounts = (format: typeof publicEstimateCny) => ({
        turnCost: { amount: format({ ...quote, usd: 0.000046 }, 'zh-CN') },
        cost: { amount: format(quote, 'zh-CN') },
        projectCost: { amount: format({ ...quote, usd: 0.001162 }, 'zh-CN') },
      })
      expect(latestData!.context).toMatchObject(amounts(publicEstimateCny))
      setSendCostUnit('usd')
      await flush()
      expect(latestData!.context).toMatchObject(amounts(publicEstimateUsd))
      setSendCostUnit('cny')
      await flush()
      expect(latestData!.context).toMatchObject(amounts(publicEstimateCny))
      // 只有空白对话、正在读取时不冒出一个圈；有历史、记录不全时明确说未知。
      hoisted.workspace = { ...original, active: { ...original.active, usage: {
        ...original.active.usage, projectCost: { state: 'unknown', reason: 'incomplete-cost-history' },
      } } }
      renderer.render(React.createElement(Harness))
      await flush()
      expect(latestData!.context.projectCost).toBeUndefined()
      hoisted.workspace = { ...hoisted.workspace, lanes: [
        ...original.lanes, { laneName: 'other', sessionId: 'older', createdAt: 0, updatedAt: 1 },
      ] }
      renderer.render(React.createElement(Harness))
      await flush()
      expect(latestData!.context.projectCost).toBe('unknown')
      hoisted.workspace = original
      renderer.render(React.createElement(Harness))
      await flush()
      expect(latestData!.context.cost).toBe('unknown')
      expect(latestData!.context.turnCost).toBeUndefined()
      expect(latestData!.context.projectCost).toBeUndefined()
      expect(hoisted.say).not.toHaveBeenCalled()
    } finally {
      hoisted.workspace = original
      setSendCostUnit(previousUnit)
    }
  })

  it('rewrites a retired saved preference to its usable successor and submits the successor on send()', async () => {
    setAssistantModelPref({ vendorKey: 'apimart', modelKey: 'deepseek-v4-flash' })
    const successor = textModel('apimart', 'deepseek-v4.1-flash', true)
    hoisted.listModels.mockImplementation(async (query) => (!query?.kind || query.kind === 'text' ? [successor] : []))

    renderer = createReactTestRenderer()
    renderer.render(React.createElement(Harness))
    await flush()

    expect(getAssistantModelPref()).toEqual({ vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash' })
    expect(latestData?.selectedModel?.modelKey).toBe('deepseek-v4.1-flash')
    expect(hoisted.setModel).toHaveBeenLastCalledWith({ vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash' })

    expect(await latestActions!.send('hello')).toBe(true)
    expect(hoisted.say).toHaveBeenCalledTimes(1)
    expect(hoisted.say.mock.calls[0]?.[2]?.model).toEqual({ vendorKey: 'apimart', modelKey: 'deepseek-v4.1-flash' })
  })

  it('clears a deleted saved preference and omits stale model on send()', async () => {
    setAssistantModelPref({ vendorKey: 'apimart', modelKey: 'deleted-legacy-model' })
    const active = textModel('apimart', 'deepseek-v4-pro', true)
    hoisted.listModels.mockImplementation(async (query) => (!query?.kind || query.kind === 'text' ? [active] : []))

    renderer = createReactTestRenderer()
    renderer.render(React.createElement(Harness))
    await flush()

    expect(getAssistantModelPref()).toBeNull()
    expect(latestData?.selectedModel).toBeUndefined()
    expect(hoisted.setModel).toHaveBeenLastCalledWith(undefined)

    expect(await latestActions!.send('hello')).toBe(true)
    expect(hoisted.say.mock.calls[0]?.[2]).not.toHaveProperty('model')
  })

  it('keeps the chosen model while the pause list stops it: name stays on the button, send still asks for it', async () => {
    const chosen = { vendorKey: 'apimart', modelKey: 'deepseek-v4-pro' }
    setAssistantModelPref(chosen)
    const stopped = { ...textModel('apimart', 'deepseek-v4-pro', true), availability: { usable: false, reason: 'model_paused' } } as ModelCatalogModelDto
    const other = textModel('apimart', 'gemini-3.8-flash', true)
    hoisted.listModels.mockImplementation(async (query) => (!query?.kind || query.kind === 'text' ? [stopped, other] : []))

    renderer = createReactTestRenderer()
    renderer.render(React.createElement(Harness))
    await flush()

    expect(getAssistantModelPref()).toEqual(chosen)
    expect(latestData?.selectedModel?.modelKey).toBe('deepseek-v4-pro')
    expect(latestData?.models.map((row) => row.modelKey)).toEqual(['gemini-3.8-flash'])
    expect(await latestActions!.send('hello')).toBe(true)
    expect(hoisted.say.mock.calls[0]?.[2]?.model).toEqual(chosen)
  })

  it('keeps the exact local identity while disconnected, excludes it from options and restores it when reconnected', async () => {
    const chosen = { vendorKey: 'local-text', modelKey: 'example' }
    setAssistantModelPref(chosen)
    const local = textModel(chosen.vendorKey, chosen.modelKey, true)
    const offline: ModelCatalogModelDto = { ...local, availability: { usable: false, reason: 'connection_required' } }
    const remote = textModel('other', chosen.modelKey, true)
    let online = false
    hoisted.listModels.mockImplementation(async (query) => !query?.kind || query.kind === 'text' ? [online ? local : offline, remote] : [])
    renderer = createReactTestRenderer()
    renderer.render(React.createElement(Harness))
    await flush()
    expect(getAssistantModelPref()).toEqual(chosen)
    expect(latestData?.models.map(row => row.vendorKey)).toEqual(['other'])
    expect(latestData?.selectedModel?.vendorKey).toBe(chosen.vendorKey)
    expect(hoisted.setModel).toHaveBeenLastCalledWith(chosen)
    await latestActions!.send('offline')
    expect(hoisted.say.mock.calls[0]?.[2]?.model).toEqual(chosen)
    online = true
    notifyModelOptionsRefresh('all')
    await hydrateModelCatalog({ force: true })
    await flush()
    expect(latestData?.models.some(row => row.vendorKey === chosen.vendorKey)).toBe(true)
    expect(latestData?.selectedModel?.availability.usable).toBe(true)
    expect(getAssistantModelPref()).toEqual(chosen)
  })

  it('clears a newly disabled preference on catalog change even when an older reload resolves out of order', async () => {
    setAssistantModelPref({ vendorKey: 'apimart', modelKey: 'deepseek-v4-pro' })
    const primary = textModel('apimart', 'deepseek-v4-pro', true)
    const fallback = textModel('apimart', 'gemini-3.8-flash', true)
    const disabledPrimary = textModel('apimart', 'deepseek-v4-pro', false)

    let textCall = 0
    const staleReload = deferred<ModelCatalogModelDto[]>()
    hoisted.listModels.mockImplementation(async (query) => {
      if (query?.kind && query.kind !== 'text') return []
      textCall += 1
      if (textCall === 1) return [primary, fallback]
      if (textCall === 2) return staleReload.promise
      return [disabledPrimary, fallback]
    })

    renderer = createReactTestRenderer()
    renderer.render(React.createElement(Harness))
    await flush()
    expect(latestData?.selectedModel?.modelKey).toBe('deepseek-v4-pro')

    // Trigger two rapid catalog-changed reloads; the newer one disables deepseek-v4-pro, then the stale one resolves late.
    for (let reload = 0; reload < 2; reload += 1) {
      notifyModelOptionsRefresh('all')
      void hydrateModelCatalog({ force: true })
    }
    await flush()

    staleReload.resolve([primary, fallback])
    await flush()

    expect(getAssistantModelPref()).toBeNull()
    expect(latestData?.selectedModel).toBeUndefined()
    expect(await latestActions!.send('after disable')).toBe(true)
    expect(hoisted.say.mock.calls[0]?.[2]).not.toHaveProperty('model')
  })

  it('never submits an unvalidated retired/deleted saved pref if send() fires before initial catalog load settles', async () => {
    setAssistantModelPref({ vendorKey: 'apimart', modelKey: 'deleted-before-boot' })
    const pendingText = deferred<ModelCatalogModelDto[]>()
    hoisted.listModels.mockImplementation(async (query) => (!query?.kind || query.kind === 'text' ? pendingText.promise : []))

    renderer = createReactTestRenderer()
    renderer.render(React.createElement(Harness))
    renderer.flushPassiveEffects()

    expect(await latestActions!.send('immediate send')).toBe(false)
    expect(hoisted.say).not.toHaveBeenCalled()

    pendingText.resolve([textModel('apimart', 'gemini-3.8-flash', true)])
    await flush()
    expect(getAssistantModelPref()).toBeNull()
    expect(await latestActions!.send('after confirmation')).toBe(true)
    expect(hoisted.say.mock.calls[0]?.[2]).not.toHaveProperty('model')
  })

  it('keeps the explicit preference and blocks dispatch when the initial catalog read fails', async () => {
    const chosen = { vendorKey: 'local-text', modelKey: 'same-model' }
    setAssistantModelPref(chosen)
    hoisted.listModels.mockRejectedValue(new Error('Catalog unavailable'))
    renderer = createReactTestRenderer()
    renderer.render(React.createElement(Harness))
    await flush()

    expect(await latestActions!.send('catalog unavailable')).toBe(false)
    expect(hoisted.say).not.toHaveBeenCalled()
    expect(getAssistantModelPref()).toEqual(chosen)

    hoisted.listModels.mockResolvedValue([
      textModel(chosen.vendorKey, chosen.modelKey, true),
      textModel('other', chosen.modelKey, true),
    ])
    notifyModelOptionsRefresh('all')
    await hydrateModelCatalog()
    await flush()
    expect(await latestActions!.send('catalog ready')).toBe(true)
    expect(hoisted.say.mock.calls[0]?.[2]?.model).toEqual(chosen)
  })

  it('#387: suppresses duplicate waiting/running indicators while a spend confirmation card awaits user action', async () => {
    const originalWorkspace = hoisted.workspace
    hoisted.listModels.mockImplementation(async (query) => (!query?.kind || query.kind === 'text' ? [textModel('apimart', 'gemini-3.8-flash', true)] : []))
    const pendingSpend = {
      surface: 'ready' as const,
      rows: [{
        projectId: 'proj-heal',
        runId: 'run-spend',
        operationId: 'op-spend',
        planVersion: 1,
        quoteId: 'quote-spend',
        handOverRevision: 0,
        currency: 'CNY',
        shots: [{
          shotId: 's1',
          nodeId: 'n1',
          index: 1,
          kind: 'video' as const,
          draftedModel: { providerId: 'apimart', modelId: 'seedance-2.0' },
          offer: 'undecided' as const,
        }],
      }],
    }
    try {
      hoisted.workspace = {
        ...originalWorkspace,
        active: {
          ...originalWorkspace.active,
          running: true,
          parts: [{ kind: 'user', sequence: 0, entrySeq: 1, contentIndex: 0, text: 'run-spend-a' }],
        },
        spend: pendingSpend,
      }
      renderer = createReactTestRenderer()
      renderer.render(React.createElement(Harness))
      await flush()

      expect(latestData?.spend.pending?.operationId).toBe('op-spend')
      expect(latestData?.flow.some((item) => item.kind === 'thinking' && item.identity === 'lane-waiting')).toBe(false)

      hoisted.workspace = {
        ...originalWorkspace,
        active: {
          ...originalWorkspace.active,
          running: true,
          parts: [
            { kind: 'user', sequence: 0, entrySeq: 1, contentIndex: 0, text: 'run-spend-b' },
            {
              kind: 'tool',
              sequence: 1,
              entrySeq: 2,
              contentIndex: 0,
              toolCall: {
                toolCallId: 'tc-spend',
                title: 'propose_generation_plan',
                name: 'propose_generation_plan',
                kind: 'other',
                status: 'completed',
                rawInput: {},
              },
            },
          ],
        },
        spend: pendingSpend,
      }
      renderer.render(React.createElement(Harness))
      await flush()

      expect(latestData?.flow.some((item) => item.kind === 'thinking' && item.identity === 'lane-waiting')).toBe(false)
      expect(latestData?.flow.find((item) => item.kind === 'process')).toMatchObject({ kind: 'process', running: false })
    } finally {
      hoisted.workspace = originalWorkspace
    }
  })
})
