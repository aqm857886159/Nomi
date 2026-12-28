import { resetCatalogStoreForTests } from '../../src/config/modelCatalogCache'
import { listAvailableModelsForAgent } from '../../src/workbench/generationCanvas/agent/availableModels'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { laneToolMetaOf, laneToolTextOf } from '../shared/agentLane/laneContracts'

const ipcState = vi.hoisted(() => ({
  dir: '',
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}))

vi.mock('electron', async () => {
  const nodeFs = await import('node:fs')
  const nodeOs = await import('node:os')
  const nodePath = await import('node:path')
  const { electronStub } = await import('../parity/parityElectronMock')
  ipcState.dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'nomi-lane-avail-models-'))
  vi.stubEnv('NOMI_SETTINGS_DIR', ipcState.dir)
  const stub = electronStub(ipcState.dir)
  return {
    ...stub,
    ipcMain: {
      handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
        ipcState.handlers.set(channel, handler)
      },
      removeHandler: (channel: string) => {
        ipcState.handlers.delete(channel)
      },
    },
  }
})

vi.mock('../ipcSenderGuard', () => ({ assertTrustedSender: () => undefined }))

import { cleanupTestTemp, makeTempDirAsync } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { buildWorld, worldRows } from '../../tests/world'
import { readCatalog, listModelCatalogModels, listModelCatalogVendors } from '../catalog/catalogStore'
import { projectRendererCatalogModel } from '../catalog/catalogModelAvailability'
import { plannedNodeIdentity } from '../shared/agentCapabilities/canvasWrite'
import { agentModelEntriesFromCatalog } from '../catalog/agentModelEntriesFromCatalog'
import { makeApiKeyRecordFromPlain } from '../catalog/secrets'
import type { CatalogState } from '../catalog/types'
import { registerVendorPreferenceIpc } from '../settings/vendorPreferenceIpc'
import { laneInputMessage } from '../shared/agentLane/laneInputMessage'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import type { RuntimeToolCall } from '../shared/agentCapabilities/transportContracts'
import { readLaneAgentModelSnapshot, readLaneAvailableModels } from './laneDesktopAvailableModels'
import { parseLaneComposerContext, createDesktopLaneInput } from './laneDesktopInput'
import { formatLaneModelDelta, formatLaneModelIndex } from './laneModelContext'
import { replayLaneInput } from './laneOriginalInput.mjs'
import { openLane } from './laneHost.mjs'
import { createLaneEditMemory } from './laneEditMemory'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from './laneExtendedDesktopPorts'

const cleanups: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
afterAll(() => {
  vi.unstubAllEnvs()
  if (ipcState.dir) fsSync.rmSync(ipcState.dir, { recursive: true, force: true })
})

let vendorPrefIpcRegistered = false
async function setVendorPreferenceViaIpc(orderedVendorKeys: readonly string[]): Promise<void> {
  if (!vendorPrefIpcRegistered) {
    registerVendorPreferenceIpc()
    vendorPrefIpcRegistered = true
  }
  const handler = ipcState.handlers.get('nomi:settings:vendor-preference-set')
  if (!handler) throw new Error('vendor preference IPC handler not registered')
  const trustedEvent = { sender: { isDestroyed: () => false }, senderFrame: { url: 'http://localhost/' } }
  await handler(trustedEvent, { orderedVendorKeys })
}

/**
 * 通过唯一合法世界门 `buildWorld(spec)` 启用全部内置云端供应商并填入加密凭据，
 * 复现 NF-1213-0001 / NF-1213-0002（多供应商、150+ 启用模型、availableModels JSON > 263KB）。
 */
function setupLargeBuiltinCatalogWorld(overrides?: { modelOverride?: { vendorKey: string; modelKey: string; enabled: boolean }; settingsDir?: string; projectsDir?: string }) {
  const seeded = worldRows({ builtinSeeds: true, projects: [] })
  const vendors = (seeded.vendors as Array<Record<string, unknown> & { key: string; enabled?: boolean }>)
    .filter((vendor) => vendor.key !== 'antigravity-cli')
  const models = (seeded.models as Array<Record<string, unknown> & { vendorKey: string; modelKey: string }>)
  const encryptedApiKeys: Record<string, Record<string, unknown>> = {}
  for (const vendor of vendors) {
    encryptedApiKeys[vendor.key] = makeApiKeyRecordFromPlain(`sk-test-${vendor.key}`, vendor.key, true, '2026-12-13T00:00:00.000Z', '2026-12-13T00:00:00.000Z') as unknown as Record<string, unknown>
  }
  const matchedModel = overrides?.modelOverride
    ? models.find((m) => m.vendorKey === overrides.modelOverride!.vendorKey && m.modelKey === overrides.modelOverride!.modelKey)
    : undefined
  const world = buildWorld({
    builtinSeeds: true,
    projects: [],
    ...(overrides?.settingsDir ? { settingsDir: overrides.settingsDir } : {}),
    ...(overrides?.projectsDir ? { projectsDir: overrides.projectsDir } : {}),
    catalog: {
      vendors: vendors.map((vendor) => ({ ...vendor, enabled: true })),
      ...(matchedModel ? { models: [{ ...matchedModel, enabled: overrides!.modelOverride!.enabled }] } : {}),
    },
    encryptedApiKeys,
  })
  const restoreEnv = world.activate()
  cleanups.push(() => {
    restoreEnv()
    if (!overrides?.settingsDir) world.cleanup()
  })
  return world
}

describe('P0-1: main-process single-owner availableModels eliminates 263KB IPC overflow', () => {
  it('shares custom model names, modes and vendor order with the canvas without sending scripts', async () => {
    const modelKey = 'studio/shot-42', modelAlias = 'vendor-shot-a', labelZh = '雨夜运镜'
    const script = 'return { assets: [] }'
    const customCapabilityContract = {
      version: 1, kind: 'video', defaultModeId: 'references', transportTaskKind: 'image_to_video',
      modes: [{
        id: 'references', vendorTerm: '雨夜多参考', intent: 'character', hint: '按参考图运镜',
        promptRequired: true, transportTaskKind: 'image_to_video', params: [],
        slots: [{ kind: 'image_ref', label: '参考图', min: 0, max: 3 }],
      }],
    }
    const world = buildWorld({ builtinSeeds: false, projects: [], catalog: {
      vendors: ['relay', 'voice'].map((key) => ({ key, name: key, enabled: true, authType: 'none' })),
      models: [
        { vendorKey: 'relay', kind: 'video', modelKey, modelAlias, labelZh, enabled: true,
          customCall: { script }, meta: { customCapabilityContract } },
        { vendorKey: 'voice', kind: 'audio', modelKey: 'voice-v1', labelZh: '声音', enabled: true, customCall: { script } },
        { vendorKey: 'voice', kind: 'audio', modelKey: 'unpublished', labelZh: '未发布', enabled: true },
      ],
    } })
    const restore = world.activate()
    cleanups.push(() => { restore(); world.cleanup() })
    const listAgentModels = vi.fn(async (revision?: number) => readLaneAgentModelSnapshot(revision))
    vi.stubGlobal('window', { nomiDesktop: { modelCatalog: {
      listAgentModels, listVendors: listModelCatalogVendors,
      listModels: (params: unknown) => listModelCatalogModels(params).map(projectRendererCatalogModel),
    } } })
    cleanups.push(() => { resetCatalogStoreForTests(); vi.unstubAllGlobals() })
    await setVendorPreferenceViaIpc(['voice', 'relay'])
    const rows = await listAvailableModelsForAgent()
    const main = readLaneAvailableModels()
    expect(rows.map((row) => row.modelId)).toEqual(['voice-v1', modelKey])
    expect(rows).toEqual(main.map((entry, i) => ({ ...entry, displayName: rows[i]!.displayName })))
    expect(rows[1]).toMatchObject({ modelId: modelKey, modelAlias, label: labelZh, vendor: 'relay',
      modes: [{ vendorTerm: '雨夜多参考', slots: [{ kind: 'image_ref', max: 3 }] }] })
    expect(JSON.stringify(rows)).not.toContain(script)
    for (const entries of [main, rows]) {
      for (const written of [modelKey, modelAlias, labelZh]) {
        expect(plannedNodeIdentity(entries, written)).toEqual({ modelKey, vendor: 'relay' })
      }
      expect(plannedNodeIdentity(entries, '雨夜多参考')).toEqual({ modelKey, vendor: 'relay', modeId: 'references' })
    }
    expect(listAgentModels).toHaveBeenCalledWith(undefined)
    const { revision } = readLaneAgentModelSnapshot()
    expect(readLaneAgentModelSnapshot(revision)).toEqual({ revision })
    await setVendorPreferenceViaIpc(['relay', 'voice'])
    expect((await listAvailableModelsForAgent()).map((row) => row.modelId)).toEqual([modelKey, 'voice-v1'])
    expect(listAgentModels).toHaveBeenLastCalledWith(revision)
  })

  it('resolves full multi-vendor catalog (>263KB) directly in main, memoizes by catalog/vendor preference, and succeeds end-to-end without writing availableModels to pi JSONL', async () => {
    const world = setupLargeBuiltinCatalogWorld()
    const catalog = readCatalog()

    // 前提校验：把全量可用模型塞回 IPC 必然超过 256KB 并撞 agent_lane_invalid_command。
    const directEntries = agentModelEntriesFromCatalog(catalog)
      .filter((row) => row.availability.usable)
      .map((row) => row.entry)
    expect(directEntries.length).toBeGreaterThanOrEqual(140)
    const serializedBytes = Buffer.byteLength(JSON.stringify({
      approvalPolicy: { mode: 'request' },
      availableModels: directEntries,
    }), 'utf8')
    expect(serializedBytes).toBeGreaterThan(256 * 1024)
    expect(() => parseLaneComposerContext({
      approvalPolicy: { mode: 'request' },
      availableModels: directEntries,
    })).toThrow('agent_lane_invalid_command')

    // 停用 1 条模型作过滤反例，验证主进程过滤 row.availability.usable。
    const disabledTarget = directEntries.find((entry) => entry.vendor && entry.kind === 'image')!
    setupLargeBuiltinCatalogWorld({
      modelOverride: { vendorKey: disabledTarget.vendor!, modelKey: disabledTarget.modelId, enabled: false },
      settingsDir: world.settingsDir,
      projectsDir: world.projectsDir,
    })
    const remainingVendors = [...new Set(directEntries.map((entry) => entry.vendor).filter((v): v is string => Boolean(v)))]
    expect(remainingVendors.length).toBeGreaterThanOrEqual(6)
    const [vendorA, vendorB] = remainingVendors
    await setVendorPreferenceViaIpc([vendorB!, vendorA!])

    // 主进程唯一读口：滤掉 disabled、按偏好排序、同版本令牌命中单槽缓存。
    const first = readLaneAvailableModels()
    expect(first.length).toBe(directEntries.length - 1)
    expect(first.some((entry) => entry.vendor === disabledTarget.vendor && entry.modelId === disabledTarget.modelId)).toBe(false)
    expect(first[0]?.vendor).toBe(vendorB)
    expect(first[0]?.displayName).toBeTruthy()
    expect(readLaneAvailableModels()).toBe(first)

    // 偏好顺序变化立即失效并重排。
    await setVendorPreferenceViaIpc([vendorA!, vendorB!])
    const reordered = readLaneAvailableModels()
    expect(reordered).not.toBe(first)
    expect(reordered[0]?.vendor).toBe(vendorA)

    // 重新启用该模型：目录文件字节变化立即失效并恢复数量。
    setupLargeBuiltinCatalogWorld({
      modelOverride: { vendorKey: disabledTarget.vendor!, modelKey: disabledTarget.modelId, enabled: true },
      settingsDir: world.settingsDir,
      projectsDir: world.projectsDir,
    })
    const refreshed = readLaneAvailableModels()
    expect(refreshed).not.toBe(reordered)
    expect(refreshed.length).toBe(directEntries.length)

    // 正常发送不再经 IPC 传 availableModels：parseLaneComposerContext 体积极小、一次通过。
    const context = parseLaneComposerContext({ approvalPolicy: { mode: 'request' } })
    expect(context.availableModels).toBeUndefined()

    // 端到端走真 openLane（含 native list_models 工具）：
    // 1) 系统提示词拿得到完整可用模型索引；
    // 2) list_models 调主进程 options.availableModels 拿得到完整 140+ 可用模型；
    // 3) pi JSONL 零 availableModels 落盘。
    const root = await makeTempDirAsync('nomi-large-catalog-lane-')
    cleanups.push(() => cleanupTestTemp(root))
    const http = await createHttpFixture([
      { type: 'tool', calls: [{ id: 'call-list-models', name: 'list_models', arguments: { kind: 'video' } }] },
      { type: 'text', text: '收到。' },
    ])
    cleanups.push(() => http.close())

    const input = createDesktopLaneInput({
      projectId: 'proj-large',
      capture: () => context,
      prepare: async (captured) => captured,
      activate: () => undefined,
      model: () => ({ model: { modelKey: 'text-1' } as CatalogState['models'][number], kind: 'openai-compatible' }),
    })
    const lane = await openLane({
      projectDir: root,
      fetch: globalThis.fetch,
      native: { settingsRoot: world.settingsDir, skills: [] },
      model: {
        kind: 'openai-compatible',
        providerId: 'fixture',
        modelId: 'fixture-text',
        baseURL: http.baseURL,
        authType: 'api-key',
        apiKey: 'fixture-key',
      },
      systemPrompt: 'Base prompt',
      tools: [],
      input,
      availableModels: readLaneAvailableModels,
    })
    try {
      await lane.execute({ kind: 'prompt', text: '帮我规划镜头' })
      const listResult = lane.projection().parts.find((part) => part.kind === 'tool' && part.toolCall.name === 'list_models')
      expect(listResult && listResult.kind === 'tool' ? listResult.toolCall.status : 'failed').toBe('completed')
      const parsedList = listResult && listResult.kind === 'tool' ? JSON.parse(laneToolTextOf(listResult.toolCall)) as { models: Array<{ model: string }> } : { models: [] }
      const expectedVideos = refreshed.filter((entry) => entry.kind === 'video')
      expect(parsedList.models.length).toBe(expectedVideos.length)
    } finally {
      await lane.close()
    }
    const systemMessages = (http.requests[0]?.body as { messages: Array<{ role: string; content: unknown }> })
      .messages.filter((msg) => msg.role === 'system')
    const systemText = JSON.stringify(systemMessages)
    expect(systemText).toContain('可用模型索引')
    const sampleMedia = refreshed.find((entry) => entry.kind === 'image' || entry.kind === 'video')!
    expect(systemText).toContain(`${sampleMedia.modelId}@${sampleMedia.vendor}`)

    // 核对 pi 落盘 JSONL 不含 263KB availableModels 块。
    const sessionsDir = path.join(root, '.nomi', 'agent-sessions')
    const laneDirs = await fs.readdir(sessionsDir)
    const jsonlFiles: string[] = []
    for (const laneDir of laneDirs) {
      const files = await fs.readdir(path.join(sessionsDir, laneDir))
      for (const file of files) {
        if (file.endsWith('.jsonl')) jsonlFiles.push(path.join(sessionsDir, laneDir, file))
      }
    }
    expect(jsonlFiles.length).toBeGreaterThan(0)
    for (const file of jsonlFiles) {
      const raw = await fs.readFile(file, 'utf8')
      expect(raw).not.toContain('"availableModels"')
    }
  })

  it('resolves omitted context.availableModels inside laneExtendedDesktopPorts and preserves explicit context.availableModels in tests', async () => {
    setupLargeBuiltinCatalogWorld()
    await setVendorPreferenceViaIpc(['apimart'])

    const usableVideo = readLaneAvailableModels().find((entry) => entry.kind === 'video' && entry.vendor === 'apimart')!
    const generationTryExecute = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, result: { operation: { operationId: 'op-1' } } }))
    const portsInput: LaneExtendedDesktopPortsInput = {
      binding: { projectId: 'proj-1', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1 },
      memory: createLaneEditMemory(),
      timelineRead: { tryExecute: vi.fn(async () => ({ ok: true as const, result: {} })), dispose: vi.fn() },
      timelineWrite: { prepare: vi.fn(), execute: vi.fn(), dispose: vi.fn() },
      canvasWrite: { prepare: vi.fn(), execute: vi.fn(), dispose: vi.fn() },
      phase4: { tryExecuteRead: vi.fn(), prepareWrite: vi.fn(), executeWrite: vi.fn(), dispose: vi.fn() },
      transcriptRead: { tryExecute: vi.fn(async () => ({ ok: true as const, result: {} })), dispose: vi.fn() },
      librarySearch: { tryExecute: vi.fn(), dispose: vi.fn() },
      skillWrite: { prepare: vi.fn(), execute: vi.fn(), dispose: vi.fn() },
      generation: () => ({ tryExecute: generationTryExecute, withdrawPresentation: vi.fn(), readPresentationOutcome: vi.fn(), dispose: vi.fn() }),
      receipts: { read: () => null },
      spendCard: { whenCardCloses: vi.fn() }, areaEdit: { ask: vi.fn(), withdraw: vi.fn() },
      context: () => ({ approvalPolicy: { mode: 'direct' } }),
      availableModels: readLaneAvailableModels,
    }
    const ports = createLaneExtendedDesktopPorts(portsInput)
    const draftTool = ports.tools.find((tool) => tool.name === 'add_shots')!
    const wireCall: RuntimeToolCall = {
      toolCallId: 'call-draft-1',
      toolName: 'add_shots',
      args: {
        media: 'video',
        model: `${usableVideo.modelId}@${usableVideo.vendor}`,
        shots: [{ prompt: '雨夜街角' }],
      },
    }
    const signal = new AbortController().signal
    await ports.toolLifecycle.prepare(wireCall, signal)
    await ports.toolLifecycle.approved(wireCall, vi.fn(async () => undefined))
    const outcome = await draftTool.execute(wireCall.args, { toolCallId: wireCall.toolCallId, signal })
    expect(outcome.ok).toBe(true)
    expect(generationTryExecute).toHaveBeenCalledOnce()
    const invocationContext = generationTryExecute.mock.calls[0]?.[2] as { modelNames?: Record<string, string> } | undefined
    expect(invocationContext?.modelNames?.[`${usableVideo.vendor}/${usableVideo.modelId}`]).toBe(usableVideo.displayName)
  })

  it('prevents false model-removal deltas and strips legacy availableModels on replay for upgraded sessions', () => {
    const legacyModel = {
      vendor: 'apimart',
      modelId: 'MiniMax-H3',
      modelAlias: null,
      label: 'MiniMax H3',
      displayName: 'MiniMax H3',
      kind: 'video' as const,
      defaultModeId: 't2v',
      modes: [{ modeId: 't2v', vendorTerm: 't2v', intent: 'video', hint: '', params: [], slots: [] }],
    }
    const legacyContext: LaneComposerContext = {
      approvalPolicy: { mode: 'request' },
      availableModels: [legacyModel],
    }
    const newTurnContext: LaneComposerContext = {
      approvalPolicy: { mode: 'request' },
    }
    // 升级后旧会话下一轮不带 availableModels：绝不误报「失效」。
    expect(formatLaneModelDelta(newTurnContext, legacyContext)).toBe('')
    // 显式双边带 availableModels 的既有契约照常输出变化。
    expect(formatLaneModelDelta({ ...newTurnContext, availableModels: [] }, legacyContext)).toContain('失效')
    // 显式空数组优先级高于省略。
    expect(formatLaneModelIndex({ ...newTurnContext, availableModels: [] })).toBe('')

    // 重试旧消息时剥离历史 availableModels，不把 263KB 副本重新写进 JSONL。
    const replayed = replayLaneInput(
      {
        id: 'entry-1',
        parentId: null,
        seq: 1,
        timestamp: 1,
        type: 'message',
        message: laneInputMessage('原话', legacyContext),
      },
      newTurnContext,
      '原话',
    )
    expect(replayed.details.availableModels).toBeUndefined()
    expect('availableModels' in replayed.details).toBe(false)
  })

  it('preserves unknown_model_identity error payload and isError through openLane and settleLaneToolResult', async () => {
    const world = setupLargeBuiltinCatalogWorld()
    const root = await makeTempDirAsync('nomi-list-models-miss-')
    cleanups.push(() => cleanupTestTemp(root))
    const failureEvents: Array<{ toolName: string; code: string; attempt: number }> = []
    const context = parseLaneComposerContext({ approvalPolicy: { mode: 'request' } })
    const http = await createHttpFixture([
      { type: 'tool', calls: [{ id: 'call-miss-1', name: 'list_models', arguments: { model: 'does-not-exist@no-vendor' } }] },
      { type: 'text', text: '未找到该模型。' },
    ])
    cleanups.push(() => http.close())

    const input = createDesktopLaneInput({
      projectId: 'proj-miss',
      capture: () => context,
      prepare: async (captured) => captured,
      activate: () => undefined,
      model: () => ({ model: { modelKey: 'text-1' } as CatalogState['models'][number], kind: 'openai-compatible' }),
    })
    const lane = await openLane({
      projectDir: root,
      fetch: globalThis.fetch,
      native: { settingsRoot: world.settingsDir, skills: [] },
      model: {
        kind: 'openai-compatible',
        providerId: 'fixture',
        modelId: 'fixture-text',
        baseURL: http.baseURL,
        authType: 'api-key',
        apiKey: 'fixture-key',
      },
      systemPrompt: 'Base prompt',
      tools: [],
      input,
      availableModels: readLaneAvailableModels,
      onToolFailure: (event) => { failureEvents.push({ toolName: event.toolName, code: event.code, attempt: event.attempt }) },
    })
    try {
      await lane.execute({ kind: 'prompt', text: '查询不存在的模型' })
      const missPart = lane.projection().parts.find((part) => part.kind === 'tool' && part.toolCall.name === 'list_models')
      expect(missPart?.kind).toBe('tool')
      if (!missPart || missPart.kind !== 'tool') throw new Error('expected list_models tool part')
      expect(missPart.toolCall.status).toBe('failed')
      const payload = JSON.parse(laneToolTextOf(missPart.toolCall)) as { model: null; errorCode: string; candidates: string[]; recoveryActions: string[] }
      expect(payload.model).toBeNull()
      expect(payload.errorCode).toBe('unknown_model_identity')
      expect(Array.isArray(payload.candidates)).toBe(true)
      expect(payload.recoveryActions.length).toBeGreaterThan(0)
      expect(laneToolMetaOf(missPart.toolCall)?.failure?.code).toBe('unknown_model_identity')
      expect(failureEvents).toEqual([{ toolName: 'list_models', code: 'unknown_model_identity', attempt: 1 }])
    } finally {
      await lane.close()
    }
  })
})
