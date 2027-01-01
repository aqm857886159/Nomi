import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../src/i18n'
import { collapseV4Flow } from '../../src/workbench/ai/v4/agentPanelV4Collapse'
import { V4FlowRow } from '../../src/workbench/ai/v4/AgentPanelV4Panel'
import { zhAgentPanelV4 } from '../../src/i18n/locales/agentPanelV4'
import { laneViewModel } from '../../src/workbench/ai/lane/laneViewModel'
import { laneViewTestLabels } from '../../tests/fixtures/laneViewTestLabels'
import { describe, expect, it, vi } from 'vitest'
import { getDesktopLocale, setDesktopLocale } from '../desktopLocale'
import { UI_ACTION_LABELS } from '../shared/contracts/uiActionLabels'
import { leaksInternals } from '../../src/workbench/ai/resident/residentToolText'
import { cleanupTestTemp, makeTempDirAsync } from '../../scripts/_test-temp.mjs'
import { createHttpFixture, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import { laneToolTextOf } from '../shared/agentLane/laneContracts'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import { watchSpendCardClose } from './laneSpendCardClose'
import type { GenerationPresentation, ProductionGenerationPlan } from '../productionRun/productionRunTypes'
import { openLane } from './laneHost.mjs'
import { createLaneExtendedDesktopPorts, type LaneExtendedDesktopPortsInput } from './laneExtendedDesktopPorts'
import { createLaneToolInputBoundary } from './laneToolInputBoundary.mjs'
import { createLaneRepeatedFailureTracker } from './laneRepeatedFailure.mjs'
import type { PreparedTimelineWrite } from '../capabilityCore/timelineTransportAdapters'
import type { PreparedCanvasWrite } from '../capabilityCore/canvasWriteTransportAdapters'
import type { PreparedExportWrite } from '../capabilityCore/phase4SurfaceTransportAdapters'
import type { PreparedSkillWrite } from '../capabilityCore/skillWriteTransportAdapters'
import type { RuntimeToolCall } from '../shared/agentCapabilities/transportContracts'
import { timelineObservation, type TimelineReadResult } from '../shared/agentCapabilities/timelineRead'
import type { ProjectAgentProposalReceiptView } from '../shared/projectAgentProposalReceipt'
import { ProjectNotOpenInWindowError, RendererUnavailableError } from '../capabilityCore/rendererBridge'
import { createLaneEditMemory } from './laneEditMemory'
import { createLaneApprovalGate } from './laneApprovalGate'
import { holdsTurnGeneration } from './turnGenerationHold'

const binding = { projectId: 'project-1', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1 }
const signal = new AbortController().signal
const moved = { moves: [{ clipId: 'clip-1', startFrame: 0 }] }
const call = (toolName: string, args: unknown = moved): RuntimeToolCall => ({ toolName, args, toolCallId: 'call-1' })

/** 「这一次出价关了没有」的替身：测试手动把卡关掉（生产里是 Run 账本写下的那一笔，见 `laneDesktopSpend.watchSpendCardClose`）。 */
function fakeSpendCard() {
  let close: () => void = () => undefined
  const watched: string[] = []
  const dispose = vi.fn()
  return {
    watched, dispose, close: () => close(),
    port: { whenCardCloses: (operationId: string) => { watched.push(operationId); return { closed: new Promise<void>((resolve) => { close = resolve }), settled: Promise.resolve(), dispose } } },
  }
}

function setup() {
  const card = fakeSpendCard()
  const records: Array<Record<string, string | number>> = []
  const order: string[] = []
  let receipt: ProjectAgentProposalReceiptView | null = null
  const prepared = (value: RuntimeToolCall) => ({ call: value, invocation: { actionHash: 'action-hash' } })
  const input: LaneExtendedDesktopPortsInput = {
    binding, memory: createLaneEditMemory(binding),
    timelineRead: { tryExecute: vi.fn(async () => ({ ok: true as const, result: {
      operation: 'read_timeline', revision: 'revision-1', fps: 30, aspectRatio: '16:9', scale: 1, playheadFrame: 0, durationFrames: 0,
      valid: true, pictures: [], sounds: [], textClips: [], transitions: [],
    } satisfies TimelineReadResult })), dispose: vi.fn() },
    timelineWrite: { prepare: vi.fn(async value => prepared(value) as unknown as PreparedTimelineWrite),
      execute: vi.fn(async () => { order.push('execute'); return { ok: true as const, result: { applied: true } } }), dispose: vi.fn() },
    canvasWrite: { prepare: vi.fn(async value => prepared(value) as unknown as PreparedCanvasWrite),
      execute: vi.fn(async () => ({ ok: true as const, result: { applied: true } })), dispose: vi.fn() },
    phase4: { tryExecuteRead: vi.fn(async () => ({ ok: true as const, result: { operation: 'get_media' } })),
      prepareWrite: vi.fn(async value => prepared(value) as unknown as PreparedExportWrite),
      executeWrite: vi.fn(async () => ({ ok: true as const, result: { accepted: true } })), dispose: vi.fn() },
    librarySearch: { tryExecute: vi.fn(async () => ({ ok: true as const, result: { items: [], totalMatches: 0, truncated: false, byteLength: 64 } })), dispose: vi.fn() },
    transcriptRead: { tryExecute: vi.fn(async () => ({ ok: true as const, result: { operation: 'read_transcript' } })), dispose: vi.fn() },
    skillWrite: { prepare: vi.fn(async value => prepared(value) as unknown as PreparedSkillWrite), execute: vi.fn(async () => ({ ok: true as const, result: {} })), dispose: vi.fn() },
    generation: vi.fn(() => undefined), receipts: { read: vi.fn(() => receipt) },
    spendCard: card.port, areaEdit: { ask: vi.fn(), withdraw: vi.fn() },
  }
  const assembly = createLaneExtendedDesktopPorts(input)
  const record = vi.fn(async (_type: string, data: Record<string, string | number>) => { order.push('record'); records.push(data) })
  const execute = (value: RuntimeToolCall, abortSignal = signal) => assembly.tools.find(tool => tool.name === value.toolName)!.execute(value.args, { toolCallId: value.toolCallId, signal: abortSignal })
  const prepareAndApprove = async (value: RuntimeToolCall) => { await assembly.toolLifecycle.prepare(value, signal); await assembly.toolLifecycle.approved(value, record) }
  return { input, assembly, record, records, order, execute, prepareAndApprove, card,
    setReceipt(value: ProjectAgentProposalReceiptView) { receipt = value } }
}

describe('turn generation hold through the desktop tools', () => {
  const operationId = 'drafts6'
  const durations = () => new Map(Array.from({ length: 6 }, (_, i) => [`shot-${i + 1}`, 5]))
  const patches = [...durations().keys()].map(shotId => ({
    id: `patch-${shotId}`, name: 'update_shots', arguments: { operationId, items: [{ shotId, durationSec: 8 }] },
  }))
  const generate = (shotIds?: string[], id = 'generate-shots') => ({
    id, name: 'generate', arguments: { operationId, ...(shotIds ? { shotIds } : {}) },
  })

  async function run(prompt: string, mode: 'honor-receipt' | 'force-batch' | 'generate', shotIds?: string[],
    options: { policy?: 'request' | 'direct'; nextPrompt?: string } = {}) {
    const f = setup()
    const saved = durations()
    const context: LaneComposerContext = { approvalPolicy: { mode: options.policy ?? 'direct' } }
    let active = context
    f.input.context = () => active
    const submit = vi.fn()
    const transport = vi.fn(async (wire: RuntimeToolCall) => {
      const args = wire.args as { operation: string; items: Array<{ shotId: string; patch: { parameters: { duration: number } } }> }
      if (args.operation === 'patch') for (const { shotId, patch } of args.items) saved.set(shotId, patch.parameters.duration)
      if (args.operation === 'present') {
        submit(wire.args)
        return { ok: true as const, result: { spendDecision: { decidedBy: 'policy:full_auto' } } }
      }
      return { ok: true as const, result: { operation: { operationId, cardHidden: true } } }
    })
    vi.mocked(f.input.generation).mockReturnValue({ tryExecute: transport,
      withdrawPresentation: vi.fn(), readPresentationOutcome: vi.fn(), dispose: vi.fn() })
    const initialCalls = mode === 'force-batch' ? [...patches, generate(shotIds)]
      : mode === 'generate' ? [generate(shotIds)] : patches
    const done = { type: 'text', text: 'Done.' } as const
    const replies: FixtureReply[] = [{ type: 'tool', calls: initialCalls }]
    if (mode === 'honor-receipt') {
      replies.push({ type: 'deferred', beforeReply: async () => {
        const sent = JSON.stringify(http.requests.at(-1)?.body)
        return /Generation is on hold for this turn|edits to existing drafts/.test(sent)
          ? done : { type: 'tool', calls: [generate()] }
      } })
    }
    replies.push(done)
    if (options.nextPrompt) replies.push({ type: 'tool', calls: [generate(['shot-1'], 'later-generate')] }, done)
    const http = await createHttpFixture(replies)
    const root = await makeTempDirAsync('nomi-generation-hold-')
    try {
      const lane = await openLane({ projectDir: root, fetch: globalThis.fetch,
        model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture',
          baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
        tools: f.assembly.tools, toolLifecycle: f.assembly.toolLifecycle, systemPrompt: 'Follow the user request.',
        input: { capture: () => context, activate: value => { active = value },
          providerContent: async message => message.content, rewritePayload: payload => payload },
        approval: { hasUserInterface: true, spendPolicy: () => context.approvalPolicy },
      })
      try {
        await lane.execute({ kind: 'prompt', text: prompt })
        if (options.nextPrompt) await lane.execute({ kind: 'prompt', text: options.nextPrompt })
        return { saved: [...saved.values()], submit, parts: lane.projection().parts, requests: http.requests }
      } finally { await lane.close() }
    } finally {
      f.assembly.dispose()
      await http.close()
      cleanupTestTemp(root)
    }
  }

  it.each(['先别生成，把每个镜头改成 8 秒', "Don't generate yet, make every shot 8 seconds", 'Make every shot 8 seconds.'])(
    'saves six duration changes and emits zero generate calls for %s', async prompt => {
      const result = await run(prompt, 'honor-receipt')
      expect(result.saved).toEqual([8, 8, 8, 8, 8, 8])
      expect(result.parts.filter(part => part.kind === 'tool' && part.toolCall.name === 'generate')).toHaveLength(0)
      expect(result.submit).not.toHaveBeenCalled()
    },
  )

  it('keeps the system prompt byte-identical on held turns and carries the hold reminder in update_shots tool receipts', async () => {
    type RequestBody = { messages: Array<{ role: string; content: string }> }
    const systemOf = (requests: Array<{ body: unknown }>) =>
      requests.map(req => (req.body as RequestBody).messages.find(m => m.role === 'system')?.content)
    const held = await run('先别生成，把每个镜头改成 8 秒', 'honor-receipt')
    const unheld = await run('Make every shot 8 seconds.', 'honor-receipt')
    const heldSystems = systemOf(held.requests)
    const unheldSystems = systemOf(unheld.requests)
    expect(heldSystems.length).toBeGreaterThanOrEqual(2)
    expect(new Set([...heldSystems, ...unheldSystems]).size).toBe(1)
    expect(heldSystems[0]).not.toContain('Generation is on hold for this turn')
    expect(held.parts.some(part => part.kind === 'tool' && laneToolTextOf(part.toolCall).includes('Generation is on hold for this turn'))).toBe(true)
    expect(unheld.parts.some(part => part.kind === 'tool' && laneToolTextOf(part.toolCall).includes('Generation is on hold for this turn'))).toBe(false)
  })

  it.each(['request', 'direct'] as const)('blocks a forced batch in %s mode before presentation even when a model ignores the hold', async policy => {
    const result = await run('只改参数，把每个镜头改成 8 秒', 'force-batch', ['shot-1', 'shot-2'], { policy })
    expect(result.saved).toEqual([8, 8, 8, 8, 8, 8])
    expect(result.submit).not.toHaveBeenCalled()
    const blockedPart = result.parts.find(part => part.kind === 'tool' && part.toolCall.toolCallId === 'generate-shots')
    expect(blockedPart?.kind === 'tool' ? blockedPart.toolCall.status : '').toBe('failed')
    expect(blockedPart?.kind === 'tool' ? laneToolTextOf(blockedPart.toolCall) : '').toContain('Generation is on hold for this turn')
  })

  it('allows the same draft to generate after a new explicit request', async () => {
    const result = await run('先别生成，把每个镜头改成 8 秒', 'force-batch', ['shot-1', 'shot-2'], { nextPrompt: 'Generate shot 1 now' })
    expect(result.saved).toEqual([8, 8, 8, 8, 8, 8])
    expect(result.submit).toHaveBeenCalledExactlyOnceWith({ operation: 'present', operationId, shotIds: ['shot-1'] })
  })

  it.each([
    ['把每个镜头改成 8 秒并直接生成', 'force-batch', ['shot-1', 'shot-2']],
    ['Generate shot 1 now', 'generate', ['shot-1']],
    ['生成一张不要带文字水印的海报', 'generate', undefined],
    ['生成一张海报，不要生成文字水印。', 'generate', undefined],
    ['Generate a poster. Do not generate text watermarks.', 'generate', undefined],
  ] as const)('preserves explicit generation for %s', async (prompt, mode, shotIds) => {
    const result = await run(prompt, mode, shotIds ? [...shotIds] : undefined)
    if (mode === 'force-batch') expect(result.saved).toEqual([8, 8, 8, 8, 8, 8])
    expect(result.submit).toHaveBeenCalledExactlyOnceWith({ operation: 'present', operationId, ...(shotIds ? { shotIds } : {}) })
  })

  it.each([
    '先不要生成', '先别出图', '先别跑', '不要生成视频',
    'do not generate', 'Draft only', 'Edit the shots without generating.',
    'Please don’t generate the shots yet.',
  ])('recognizes explicit draft-only wording %s', prompt => {
    expect(holdsTurnGeneration(prompt)).toBe(true)
  })

  it.each([
    '生成一张印着「先别生成」的海报', 'Generate a poster that says "do not generate."',
    'Generate a poster without generating text watermarks.',
    'Generate images without generating videos.',
  ])('leaves visual prompt content alone in %s', prompt => {
    expect(holdsTurnGeneration(prompt)).toBe(false)
  })
})

describe('deferred desktop domain authority', () => {
  it.each(['generation', 'export'] as const)('C17: explicit %s reads and cancels only its owner even when raw IDs collide', async domain => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => ({ ok: true as const, result: { operationId: 'same-id' } })), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() }
    vi.mocked(f.input.generation).mockReturnValue(generation)
    await f.execute(call('check_job', { domain, jobId: 'same-id' }))
    const value = call('cancel_job', { domain, jobId: 'same-id' })
    await f.prepareAndApprove(value)
    await f.execute(value)
    expect(generation.tryExecute).toHaveBeenCalledTimes(domain === 'generation' ? 2 : 0)
    expect(f.input.phase4.tryExecuteRead).toHaveBeenCalledTimes(domain === 'export' ? 1 : 0)
    expect(f.input.phase4.prepareWrite).toHaveBeenCalledTimes(domain === 'export' ? 1 : 0)
    expect(f.input.phase4.executeWrite).toHaveBeenCalledTimes(domain === 'export' ? 1 : 0)
  })
  it('check_job 要等：等在准备那一段，执行只交出等到的那次读；没说要等的照旧读一次就回', async () => {
    const f = setup()
    const at = (...running: string[]) => ({ inFlightShots: running.map(shotId => ({ shotId })), completedShots: [], attentionShots: [] })
    const seen = [at('a'), at()]
    const read = vi.fn(async (_call: RuntimeToolCall) => ({ ok: true as const, result: { batchProgress: seen.shift() ?? at() } }))
    vi.mocked(f.input.generation).mockReturnValue({ tryExecute: read, withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() })
    const host = { signal, canAskUser: true, wordsId: () => 'said-1', userWrote: () => false, onProgress: () => undefined, waitForUser: vi.fn() }
    const waiting = call('check_job', { domain: 'generation', jobId: 'plan-1', untilDone: true })
    await f.assembly.toolLifecycle.prepare(waiting, signal)
    await f.assembly.toolLifecycle.approved(waiting, f.record, host as never)
    expect(read).toHaveBeenCalledTimes(2)
    expect(await f.execute(waiting)).toMatchObject({ ok: true, details: { batchProgress: { inFlightShots: [] } } })
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls.every(([sent]) => JSON.stringify(sent.args) === JSON.stringify({ operation: 'read', operationId: 'plan-1' }))).toBe(true)
    // 等的是任务，不是他：不借「等人点卡」那一处，他打的字才不会被当成对卡片的答复。
    expect(host.waitForUser).not.toHaveBeenCalled()
    f.assembly.toolLifecycle.settled(waiting)

    seen.push(at('a'))
    const glance = call('check_job', { domain: 'generation', jobId: 'plan-1' })
    await f.assembly.toolLifecycle.approved(glance, f.record, host as never)
    expect(await f.execute(glance)).toMatchObject({ ok: true, details: { batchProgress: { inFlightShots: [{ shotId: 'a' }] } } })
    expect(read).toHaveBeenCalledTimes(3)
  })
  it('C17: explicit export permission failure never prepares or cancels generation', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() }
    vi.mocked(f.input.generation).mockReturnValue(generation)
    vi.mocked(f.input.phase4.prepareWrite).mockRejectedValue(new Error('permission denied'))
    await expect(f.prepareAndApprove(call('cancel_job', { domain: 'export', jobId: 'same-id' }))).rejects.toThrow('permission denied')
    expect(generation.tryExecute).not.toHaveBeenCalled()
    expect(f.input.phase4.executeWrite).not.toHaveBeenCalled()
  })
  it('C17: a legacy raw ID never chooses one of two domains for cancellation', async () => {
    const f = setup(), value = call('cancel_job', { jobId: 'same-id' })
    const generation = { tryExecute: vi.fn(async () => ({ ok: true as const, result: { operationId: 'same-id' } })), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() }
    vi.mocked(f.input.generation).mockReturnValue(generation)
    // 裸 ZodError 的 `message` 就是 `JSON.stringify(issues, null, 2)`，模型收到的是一整段 JSON 数组
    // （真实轨迹里以 `[` 开头的那几条）。2026-11-07 起端口不再自己包一层：契约 parse 的 ZodError 原样抛出，
    // 由 lane 宿主 `before_tool` 里的入参边界（`laneToolInputBoundary.prepare`）换成和 pi 形状校验
    // 同一份正文、记进同一个熔断。断言的是**模型真正读到的那份**：码 + 字段路径 + 该填什么。
    const text = await createLaneToolInputBoundary({ specs: [],
      turn: { batch: createLaneRepeatedFailureTracker().forMessage(['cancel_job']), isOver: () => false, end: () => undefined } })
      .prepare('cancel_job', value.args, () => f.prepareAndApprove(value))
    expect(text).toMatch(/^Validation failed for tool "cancel_job" \(tool_arguments_invalid\)/)
    expect(text).toMatch(/^ {2}- domain: required, but missing/m)
    expect(text).not.toMatch(/^\s*\[/m)
    expect(f.input.phase4.prepareWrite).not.toHaveBeenCalled()
    expect(f.input.phase4.executeWrite).not.toHaveBeenCalled()
    expect(generation.tryExecute).not.toHaveBeenCalled()
  })
  it('never executes an unprepared or unapproved timeline write', async () => {
    const f = setup(), value = call('move_clips')
    expect(await f.execute(value)).toMatchObject({ ok: false, failure: { code: 'capability_authority_invalid' } })
    await f.assembly.toolLifecycle.prepare(value, signal)
    expect(await f.execute(value)).toMatchObject({ ok: false })
    expect(f.input.timelineWrite.execute).not.toHaveBeenCalled()
  })
  it('persists the prepared hash before execution and consumes authority once', async () => {
    const f = setup(), value = call('move_clips')
    await f.prepareAndApprove(value)
    expect(await f.execute(value)).toMatchObject({ ok: true })
    expect(f.order).toEqual(['record', 'execute'])
    expect(f.records[0]).toMatchObject({ actionHash: 'action-hash', toolCallId: value.toolCallId })
    expect(await f.execute(value)).toMatchObject({ ok: false })
    expect(f.input.timelineWrite.execute).toHaveBeenCalledTimes(1)
  })
  it('does not execute when authority persistence fails', async () => {
    const f = setup(), value = call('move_clips')
    await f.assembly.toolLifecycle.prepare(value, signal)
    await expect(f.assembly.toolLifecycle.approved(value, async () => { throw new Error('disk unavailable') })).rejects.toThrow('disk unavailable')
    expect(await f.execute(value)).toMatchObject({ ok: false })
    expect(f.input.timelineWrite.execute).not.toHaveBeenCalled()
  })
  it('rejects changed parameters under an approved tool call identity', async () => {
    const f = setup(), value = call('move_clips')
    await f.prepareAndApprove(value)
    expect(await f.execute({ ...value, args: { moves: [{ clipId: 'clip-1', startFrame: 9 }] } })).toMatchObject({ ok: false })
    expect(f.input.timelineWrite.execute).not.toHaveBeenCalled()
  })
  it.each(['export_video', 'delete_from_canvas'])('requires the correlated committed G5 receipt for %s', async name => {
    const f = setup(), value = call(name, name === 'export_video' ? { expectedRevision: 'revision-1' } : { nodeIds: ['node-1'] })
    await f.prepareAndApprove(value)
    expect(await f.execute(value)).toMatchObject({ ok: false, failure: { code: 'capability_receipt_unresolved' } })
  })
  it('accepts export only when its exact approved receipt is committed', async () => {
    const f = setup(), value = call('export_video', { expectedRevision: 'revision-1' })
    await f.prepareAndApprove(value)
    const authority = f.records[0]
    f.setReceipt({ binding, revision: 1, lifecycle: 'committed', proposalId: String(authority.receiptProposalId), operationId: 'export-commit',
      proposal: { proposalId: String(authority.receiptProposalId), hostApprovalId: String(authority.approvalId), hostActionHash: String(authority.actionHash), summary: 'Export', stepLabels: [], compensation: [], watchNodes: [], reconciliationOk: true } })
    expect(await f.execute(value)).toMatchObject({ ok: true })
  })
  it('add_shots 只把准备时的已发版本送到生成域，选中变动和 @ 都不换图', async () => {
    const f = setup(), value = call('add_shots', { media: 'image', shots: [{ prompt: 'test shot' }] })
    const canvasResult = { resultId: 'r2', versionNo: 2 }
    const node = { kind: 'canvasNode', revision: '41', display: { title: '同名' } } as const
    f.input.context = () => ({ admissionSurface: 'canvas', target: { kind: 'canvas', nodeIds: ['n2'] },
      approvalPolicy: { mode: 'request' }, contextSnapshot: { version: 1, handles: [
        { ...node, id: 'one', targetId: 'n1', intentRole: 'source' },
        { ...node, id: 'two', targetId: 'n2', intentRole: 'subject', canvasResult, locator: { type: 'canvasSelection', nodeIds: ['n2'] } },
      ] } })
    const tryExecute = vi.fn(async () => ({ ok: true as const, result: { operationId: 'run-1' } }))
    vi.mocked(f.input.generation).mockReturnValue({ tryExecute, dispose: vi.fn() } as never)
    await f.assembly.toolLifecycle.prepare(value, signal)
    canvasResult.resultId = 'r3'
    await f.assembly.toolLifecycle.approved(value, f.record)
    await f.execute(value)
    expect(tryExecute).toHaveBeenCalledWith(expect.anything(), signal, expect.objectContaining({
      canvasSubjects: [{ targetId: 'n2', revision: '41', canvasResult: { resultId: 'r2', versionNo: 2 } }],
    }))
  })

  it('does not lose a delayed generation owner, and never falls back to another runtime', async () => {
    // 动词名是 20 动词面的 `add_shots`（旧的 `nomi_generation_status` 已退役），它是写动词，
    // 所以先过 prepare/approve 才轮到生成域。
    const f = setup(), value = call('add_shots', { media: 'image', shots: [{ prompt: 'test shot' }] })
    await f.assembly.toolLifecycle.prepare(value, signal)
    await f.assembly.toolLifecycle.approved(value, f.record)
    // 2026-09-14（#785）：不再是一个光秃秃的 code。模型看到的是常驻生成面此刻的**相**（还在起 /
    // 按配置关掉 / 装配抛了），由 residentSurfaceLifecycle 这一个 owner 说出口；测试进程里没人
    // boot 过，所以是 starting。正文前半截由 laneExtendedTools 拼上动词名。
    expect(await f.execute(value)).toMatchObject({ ok: false,
      failure: { code: 'generation_surface_unavailable', message: expect.stringMatching(/still starting/) } })
    const adapter = { tryExecute: vi.fn(async () => ({ ok: true as const, result: { operationId: 'run-1' } })), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() }
    vi.mocked(f.input.generation).mockReturnValue(adapter)
    await f.assembly.toolLifecycle.prepare(value, signal)
    await f.assembly.toolLifecycle.approved(value, f.record)
    expect(await f.execute(value)).toMatchObject({ ok: true })
    expect(adapter.tryExecute).toHaveBeenCalledTimes(1)
  })
  it('settlement cancels an authority whose journal write is still in flight', async () => {
    const f = setup(), value = call('move_clips')
    await f.assembly.toolLifecycle.prepare(value, signal)
    let release!: () => void
    const persisted = new Promise<void>(resolve => { release = resolve })
    const approval = f.assembly.toolLifecycle.approved(value, () => persisted)
    f.assembly.toolLifecycle.settled(value)
    release()
    await expect(approval).rejects.toThrow('capability_cancelled')
    expect(await f.execute(value)).toMatchObject({ ok: false })
    expect(f.input.timelineWrite.execute).not.toHaveBeenCalled()
  })
})

// ── 2026-09-22 裁决 A：`generate` 的「等用户」住在预检期（审批闸 hold），execute 里没有任何等待 ──
describe('generate：等用户住在预检期，结局以成功形状交给 execute', () => {
  const presentedCard = { ok: true as const, result: { operation: { operationId: 'op-1' }, shots: ['shot-1'], nextAction: 'await_user' } }
  const generateCall: RuntimeToolCall = { toolName: 'generate', args: { operationId: 'op-1' }, toolCallId: 'call-generate' }
  /** 宿主算的逐镜结局（付费卡逐镜）：回合只读它，回执只渲染它。 */
  const resolvedOutcome = { closedBy: 'resolved' as const, generating: ['shot-1'], failedBeforeSending: [], removed: [], takenByCanvas: [], undecided: [] }
  const closedOutcome = { closedBy: 'user_closed', generating: [], failedBeforeSending: [], removed: [], takenByCanvas: [], undecided: [{ shotId: 'shot-1', reason: 'user_closed' }] }
  const wroteOutcome = { closedBy: 'user_wrote', generating: [], failedBeforeSending: [], removed: [], takenByCanvas: [], undecided: [{ shotId: 'shot-1', reason: 'user_wrote' }] }

  function withGate(f: ReturnType<typeof setup>, generation: { tryExecute: ReturnType<typeof vi.fn>; withdrawPresentation: ReturnType<typeof vi.fn>; readPresentationOutcome?: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }) {
    vi.mocked(f.input.generation).mockReturnValue(generation as never)
    const gate = createLaneApprovalGate({ specs: [], hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) })
    const controller = new AbortController()
    const host = { signal: controller.signal, canAskUser: true, wordsId: () => 'said-1', userWrote: () => false, onProgress: () => undefined,
      waitForUser: () => ({ outcome: gate.hold({ toolCallId: generateCall.toolCallId, toolName: 'generate' }, controller.signal),
        settle: (outcome: Parameters<typeof gate.settleHold>[1]) => gate.settleHold(generateCall.toolCallId, outcome) }) }
    return { gate, controller, host }
  }
  const untilHolding = async (gate: ReturnType<typeof createLaneApprovalGate>) => { await vi.waitFor(() => expect(gate.holding()).toBeDefined()) }

  it('projects the exact generate call until cancel closes the card even while handoff settlement is outstanding', async () => {
    const f = setup()
    const handOver = { by: 'gesture' as const, shotId: 'shot-1', at: 't1', canvasRunId: 'canvas-1' }
    let presentation: GenerationPresentation = { openedAt: 't0', fromGate: 0, shotIds: ['shot-1'], handOvers: [handOver] }
    const read = () => ({ presentations: [presentation] }) as ProductionGenerationPlan
    let notify = () => {}
    const watch = vi.spyOn(f.input.spendCard, 'whenCardCloses').mockImplementation(() => watchSpendCardClose({
      read, subscribe: listener => { notify = () => listener(read()); return () => { notify = () => {} } },
    }))
    vi.mocked(f.input.generation).mockReturnValue({
      tryExecute: vi.fn(async () => presentedCard), withdrawPresentation: vi.fn(),
      readPresentationOutcome: vi.fn(async () => resolvedOutcome), dispose: vi.fn(),
    })
    const http = await createHttpFixture([
      { type: 'tool', calls: [
        { id: 'held', name: 'generate', arguments: { operationId: 'op-1' } },
        { id: 'parallel', name: 'read_timeline', arguments: {} },
      ] },
      { type: 'text', text: 'Done.' },
    ])
    const root = await makeTempDirAsync('nomi-spend-preflight-')
    try {
      const lane = await openLane({ projectDir: root, fetch: globalThis.fetch, systemPrompt: 'Use the tools.',
        model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture',
          baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
        tools: f.assembly.tools, toolLifecycle: f.assembly.toolLifecycle,
        approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) },
      })
      try {
        const turn = lane.execute({ kind: 'prompt', text: 'Generate the shot.' })
        try {
          await vi.waitFor(() => expect(watch).toHaveBeenCalled())
          const snapshot = lane.projection()
          expect(snapshot.pending).toBeUndefined()
          expect(snapshot.parts).toEqual(expect.arrayContaining([
            expect.objectContaining({ kind: 'tool', toolCall: expect.objectContaining({ toolCallId: 'held', status: 'pending' }) }),
            expect.objectContaining({ kind: 'tool', toolCall: expect.objectContaining({ toolCallId: 'parallel' }) }),
          ]))
          const view = laneViewModel(snapshot, laneViewTestLabels)
          const visible = collapseV4Flow(view.items, key => key)
          const row = visible.find(item => item.kind === 'tool' && item.receipt.toolCallId === 'held')
          expect(row).toMatchObject({ receipt: { status: 'approval-requested' } })
          const markup = renderToStaticMarkup(React.createElement(V4FlowRow, { item: row!, darkMode: false }))
          expect(markup).toContain(zhAgentPanelV4.toolStatus.approvalRequested)
          expect(markup).not.toContain('animate-spin')
          expect(view.items.find(item => item.kind === 'tool' && item.receipt.toolCallId === 'parallel'))
            .not.toMatchObject({ receipt: { status: 'approval-requested' } })
          presentation = { ...presentation, closed: { by: 'user_closed', at: 't2' } }
          notify()
          await vi.waitFor(() => {
            const settling = lane.projection()
            expect(settling.running).toBe(true)
            expect(settling.parts.some(part => part.kind === 'tool' && part.toolCall.toolCallId === 'held'
              && (part.toolCall.status === 'completed' || part.toolCall.status === 'failed'))).toBe(false)
            const receipt = laneViewModel(settling, laneViewTestLabels).items.find(item => item.kind === 'tool' && item.receipt.toolCallId === 'held')
            expect(receipt?.kind).toBe('tool')
            expect(receipt?.kind === 'tool' && receipt.receipt.status, 'closed card still asks for approval').not.toBe('approval-requested')
          })
        } finally {
          presentation = { ...presentation, closed: { by: 'user_closed', at: 't2' }, handOvers: [{ ...handOver, settled: { at: 't3', outcome: 'accepted' } }] }
          notify()
          if (!watch.mock.calls.length) await lane.execute({ kind: 'abort' })
          await turn
        }
        expect(lane.projection()).not.toHaveProperty('awaitingDecisionToolCallIds')
      } finally { await lane.close() }
    } finally {
      f.assembly.dispose()
      await http.close()
      cleanupTestTemp(root)
    }
  })

  it('卡上每一镜都决定了 → 回合拿到宿主算的逐镜结局（card_closed）；execute 不再碰领域（不会把答完的卡重新摆出来）', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => presentedCard), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => resolvedOutcome), dispose: vi.fn() }
    const { gate, host } = withGate(f, generation)
    await f.assembly.toolLifecycle.prepare(generateCall, signal)
    const approving = f.assembly.toolLifecycle.approved(generateCall, f.record, host)
    await untilHolding(gate)
    expect(gate.pending(), '这次等待不投影成闸卡——那张报价卡已经有人画了').toBeUndefined()
    expect(f.card.watched, '回合看的就是这一笔出价').toEqual(['op-1'])
    f.card.close()
    await approving
    const outcome = await f.execute(generateCall) as { ok: boolean; details?: { userDecision?: unknown } }
    expect(outcome.ok).toBe(true)
    expect(outcome.details?.userDecision).toEqual({ outcome: 'card_closed', shots: resolvedOutcome })
    expect(generation.readPresentationOutcome).toHaveBeenCalledWith('op-1')
    expect(generation.tryExecute, '整条链上领域只被碰一次（present）').toHaveBeenCalledTimes(1)
    expect(generation.withdrawPresentation).not.toHaveBeenCalled()
    expect(f.card.dispose, '看完就退订').toHaveBeenCalled()
  })

  it('有镜头发不出去：回给模型的结果里带着它们，回执那句话先说没开始的', async () => {
    const f = setup()
    const unavailableShots = [{ shotId: 'shot-2', field: 'shots.shot-2.modelKey', reason: 'the reason sentence', allowedValues: ['painter@on'] }]
    const generation = { tryExecute: vi.fn(async () => ({ ...presentedCard, result: { ...presentedCard.result, unavailableShots } })), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => resolvedOutcome), dispose: vi.fn() }
    const { gate, host } = withGate(f, generation)
    await f.assembly.toolLifecycle.prepare(generateCall, signal)
    const approving = f.assembly.toolLifecycle.approved(generateCall, f.record, host)
    await untilHolding(gate)
    f.card.close()
    await approving
    const outcome = await f.execute(generateCall) as { details?: { unavailableShots?: unknown }; text?: string; nextAction?: { userSees: string } }
    expect(outcome.details?.unavailableShots).toEqual(unavailableShots)
    expect(outcome.nextAction?.userSees).toMatch(/^1 of these shots cannot be sent/)
  })

  it('卡在回合借到等待之前就关了（用户手快）：结论在账本里，回合照样拿到逐镜结局，不会挂住', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => presentedCard), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => resolvedOutcome), dispose: vi.fn() }
    const { host } = withGate(f, generation)
    const assembly = createLaneExtendedDesktopPorts({ ...f.input, spendCard: { whenCardCloses: () => ({ closed: Promise.resolve(), settled: Promise.resolve(), dispose: vi.fn() }) } })
    await assembly.toolLifecycle.prepare(generateCall, signal)
    await assembly.toolLifecycle.approved(generateCall, f.record, host)
    const outcome = await assembly.tools.find(tool => tool.name === 'generate')!.execute(generateCall.args, { toolCallId: generateCall.toolCallId, signal }) as { ok: boolean; details?: { userDecision?: unknown } }
    expect(outcome.ok).toBe(true)
    expect(outcome.details?.userDecision).toEqual({ outcome: 'card_closed', shots: resolvedOutcome })
  })

  it('× → card_closed（没决定的镜记「用户关了卡」）：成功形状；那条 IPC 已经把这一次出价关好了，这里不再动它', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => presentedCard), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => closedOutcome), dispose: vi.fn() }
    const { gate, host } = withGate(f, generation)
    await f.assembly.toolLifecycle.prepare(generateCall, signal)
    const approving = f.assembly.toolLifecycle.approved(generateCall, f.record, host)
    await untilHolding(gate)
    f.card.close()
    await approving
    const outcome = await f.execute(generateCall) as { ok: boolean; details?: { userDecision?: unknown } }
    expect(outcome.ok, '「用户没同意」不是错误——不重试、不进熔断').toBe(true)
    expect(outcome.details?.userDecision).toEqual({ outcome: 'card_closed', shots: closedOutcome })
    expect(generation.withdrawPresentation).not.toHaveBeenCalled()
  })

  it('卡待决时用户打了字（E）→ redirected：出价收回（没决定的镜记「用户打了字」）、计划留着；他的话在下一条消息里，结果里不抄', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => presentedCard), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => wroteOutcome), dispose: vi.fn() }
    const { gate, host } = withGate(f, generation)
    await f.assembly.toolLifecycle.prepare(generateCall, signal)
    const approving = f.assembly.toolLifecycle.approved(generateCall, f.record, host)
    await untilHolding(gate)
    expect(gate.settleHold(gate.holding()!.toolCallId, { kind: 'redirected', text: '第二镜改成竖版' })).toBe(true)
    await approving
    const outcome = await f.execute(generateCall) as { ok: boolean; details?: { userDecision?: unknown }; nextAction?: { userSees: string } }
    expect(outcome.ok).toBe(true)
    expect(outcome.details?.userDecision).toEqual({ outcome: 'redirected', shots: wroteOutcome })
    expect(JSON.stringify(outcome)).not.toContain('第二镜改成竖版')
    expect(outcome.nextAction?.userSees).toContain('it is the next message')
    expect(outcome.nextAction?.userSees).toContain('1 shot')
    expect(generation.withdrawPresentation).toHaveBeenCalledWith('op-1', 'user_wrote')
  })

  it('按停止 / 关窗 → 等待兑现成 cancelled，出价收回（卡不许留成孤儿），注册表清干净', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => presentedCard), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() }
    const { gate, host } = withGate(f, generation)
    await f.assembly.toolLifecycle.prepare(generateCall, signal)
    const approving = f.assembly.toolLifecycle.approved(generateCall, f.record, host)
    await untilHolding(gate)
    gate.cancelAll('window-closed')
    await approving
    expect(generation.withdrawPresentation).toHaveBeenCalledWith('op-1', 'stopped')
    expect(f.card.dispose, '回合不再看这张卡').toHaveBeenCalled()
    expect(await f.execute(generateCall)).toMatchObject({ ok: false })
  })

  it('全自动代答 / 文稿方案：present 返回时已有结局，不借等待', async () => {
    const f = setup()
    const started = { ok: true as const, result: { drafted: { operation: { operationId: 'op-1' } }, spendDecision: { decidedBy: 'policy:full_auto' }, started: {} } }
    const generation = { tryExecute: vi.fn(async () => started), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() }
    const { gate, host } = withGate(f, generation)
    await f.assembly.toolLifecycle.prepare(generateCall, signal)
    await f.assembly.toolLifecycle.approved(generateCall, f.record, host)
    expect(gate.holding()).toBeUndefined()
    const outcome = await f.execute(generateCall) as { ok: boolean; nextAction?: { kind: string } }
    expect(outcome.ok).toBe(true)
    expect(outcome.nextAction?.kind).toBe('job_running')
    expect(generation.tryExecute).toHaveBeenCalledTimes(1)
  })

  // 全自动档里助手自己排的镜头没有报价卡：同一句「重做一张」助手叫两遍，第二遍就是第二笔钱。
  describe('同一句话只替他再出一次', () => {
    const redo: RuntimeToolCall = { toolName: 'generate', args: { shotIds: ['node-1'], anotherTake: true }, toolCallId: 'redo-1' }
    type Offer = Awaited<ReturnType<NonNullable<ReturnType<LaneExtendedDesktopPortsInput['generation']>>['tryExecute']>>
    const started = { ok: true as const, result: { drafted: { operation: { operationId: 'op-1' } }, spendDecision: { decidedBy: 'policy:full_auto' }, started: {} } }
    async function world(answer: () => Offer | Promise<Offer> = () => started) {
      const f = setup()
      let words = 'said-1'
      const sent = vi.fn(answer)
      const tryExecute = vi.fn(async (_call: unknown, _signal: unknown, context?: { checkPresentation?: (id: string, shotIds: string[], called?: string[]) => Promise<Offer> }) =>
        await context?.checkPresentation?.('op-1', ['shot-1'], ['node-1']) ?? await sent())
      const { host } = withGate(f, { tryExecute, withdrawPresentation: vi.fn(async () => undefined), dispose: vi.fn() })
      const ask = async (toolCallId: string) => {
        const one = { ...redo, toolCallId }
        await f.assembly.toolLifecycle.prepare(one, signal)
        await f.assembly.toolLifecycle.approved(one, f.record, { ...host, wordsId: () => words })
        return await f.execute(one) as { ok: boolean; message?: string }
      }
      return { sent, ask, says: (id: string) => { words = id } }
    }

    it('叫两遍只出一次，说得出是哪一镜、要他再说一句；他又说了一句就放行', async () => {
      const f = await world()
      expect(await f.ask('a')).toMatchObject({ ok: true })
      const again = await f.ask('b')
      expect(again.ok).toBe(false)
      expect(JSON.stringify(again)).toContain('Another take of node-1 was already offered or started')
      expect(f.sent).toHaveBeenCalledTimes(1)
      f.says('said-2')
      expect(await f.ask('c')).toMatchObject({ ok: true })
      expect(f.sent).toHaveBeenCalledTimes(2)
    })

    it('同一批里两次一起叫：前一次还没回来，后一次就已经被挡下', async () => {
      const f = await world(() => new Promise(resolve => setTimeout(() => resolve(started), 5)))
      const both = await Promise.all([f.ask('a'), f.ask('b')])
      expect(both.map(one => one.ok).sort()).toEqual([false, true])
      expect(f.sent).toHaveBeenCalledTimes(1)
    })

    it('没问成的不算数：什么都不用出、发出去之前就失败的，改好了还能再叫；说不准发没发的不许再叫', async () => {
      const answers: Offer[] = [
        { ok: true, result: { status: 'nothing_to_generate', nextAction: 'inspect_canvas' } },
        { ok: false, code: 'generation_input_invalid', message: 'fix the model' },
        { ok: false, code: 'generation_execution_failed', message: 'generation_execution_failed' },
      ]
      const f = await world(() => answers.shift()!)
      for (const id of ['a', 'b', 'c', 'd']) await f.ask(id)
      expect(f.sent).toHaveBeenCalledTimes(3)
    })
  })

  it('没有窗口能问人：出价收回，照实报错（这是真错误，error 形状是对的）', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => presentedCard), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), dispose: vi.fn() }
    const { host } = withGate(f, generation)
    await f.assembly.toolLifecycle.prepare(generateCall, signal)
    await f.assembly.toolLifecycle.approved(generateCall, f.record, { ...host, canAskUser: false })
    expect(generation.withdrawPresentation).toHaveBeenCalledWith('op-1', 'stopped')
    expect(await f.execute(generateCall)).toMatchObject({ ok: false })
  })
})

// ── 3D-BOX 花钱闸：出卡之前问预演；挡着就不出卡、不花钱，原因交给模型 ──
describe('generate × 3D-BOX 预演闸', () => {
  const generateCall: RuntimeToolCall = { toolName: 'generate', args: { operationId: 'op-1', shotIds: ['shot-1'] }, toolCallId: 'call-generate' }
  const host = { signal, canAskUser: true, wordsId: () => 'said-1', userWrote: () => false, onProgress: () => undefined, waitForUser: () => { throw new Error('must not wait: no card is shown') } }

  it('uses the active desktop reader and host turn for a named generate call', async () => {
    const f = setup()
    f.input.memory.modelInput('trusted-session', [])
    const tryExecute = vi.fn(async () => ({ ok: true as const, result: { nextAction: 'inspect_canvas' } }))
    vi.mocked(f.input.generation).mockReturnValue({ tryExecute, dispose: vi.fn() } as never)
    const assembly = createLaneExtendedDesktopPorts(f.input)
    await assembly.toolLifecycle.prepare(generateCall, signal)
    await assembly.toolLifecycle.approved(generateCall, f.record, { ...host, turnId: 'trusted-turn' } as never)
    expect(tryExecute).toHaveBeenCalledWith(expect.anything(), signal, expect.objectContaining({
      turnId: 'trusted-turn', editReader: expect.objectContaining({ origin: expect.objectContaining({
        kind: 'desktop', scope: expect.objectContaining({ sessionId: 'trusted-session' }),
      }) }),
    }))
  })

  async function run(directorPreviewBlocks: LaneExtendedDesktopPortsInput['directorPreviewBlocks'], presented: Record<string, unknown> = { nextAction: 'await_user' }, candidateReferences: Record<string, string[]> = { 'shot-1': [] }, durationSeconds: Record<string, number> = {}) {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => ({ ok: true as const, result: presented })), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), readShotCandidateFacts: vi.fn(async () => ({ references: candidateReferences, durationSeconds })), dispose: vi.fn() }
    vi.mocked(f.input.generation).mockReturnValue(generation as never)
    const assembly = createLaneExtendedDesktopPorts({ ...f.input, directorPreviewBlocks })
    await assembly.toolLifecycle.prepare(generateCall, signal)
    await assembly.toolLifecycle.approved(generateCall, f.record, host as never)
    const outcome = await assembly.tools.find((tool) => tool.name === 'generate')!.execute(generateCall.args, { toolCallId: generateCall.toolCallId, signal }) as { ok: boolean; failure?: { message: string; code: string } }
    return { outcome, generation }
  }

  it('checks the resolved card and shot before an id-less request can reach a spend card', async () => {
    const f = setup()
    const call: RuntimeToolCall = { ...generateCall, args: { shotIds: ['card-3'] } }
    const offer = vi.fn()
    const readShotCandidateFacts = vi.fn(async () => ({ references: { 'shot-3': [] }, durationSeconds: {} }))
    const generation = { readShotCandidateFacts, dispose: vi.fn(),
      tryExecute: async (_call: unknown, _signal: unknown, context: { checkPresentation?: (id: string, ids: string[]) => Promise<unknown> }) => {
        const blocked = await context?.checkPresentation?.('op-current', ['shot-3'])
        if (blocked) return blocked
        offer()
        return { ok: true, result: { nextAction: 'inspect_canvas' } }
      } }
    vi.mocked(f.input.generation).mockReturnValue(generation as never)
    const directorPreviewBlocks = vi.fn(async () => [{ nodeId: 'box', shotId: 'shot-3', reason: 'rendering' as const }])
    const assembly = createLaneExtendedDesktopPorts({ ...f.input, directorPreviewBlocks })
    await assembly.toolLifecycle.prepare(call, signal)
    await assembly.toolLifecycle.approved(call, f.record, host as never)
    const outcome = await assembly.tools.find(tool => tool.name === 'generate')!.execute(call.args, { toolCallId: call.toolCallId, signal })
    expect(readShotCandidateFacts).toHaveBeenCalledWith('op-current')
    expect(directorPreviewBlocks).toHaveBeenCalledWith('op-current', ['shot-3'], expect.anything())
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'director_preview_rendering' } })
    expect(offer).not.toHaveBeenCalled()
  })

  it('preview still rendering → no spend card, nothing spent, the model is told why and when to retry', async () => {
    const blocks = vi.fn(async () => [{ nodeId: 'node-v1', shotId: 'shot-1', reason: 'rendering' as const }])
    const { outcome, generation } = await run(blocks)
    expect(blocks).toHaveBeenCalledWith('op-1', ['shot-1'], { references: { 'shot-1': [] }, durationSeconds: {} })
    expect(generation.tryExecute).not.toHaveBeenCalled()
    expect(outcome.ok).toBe(false)
    expect(outcome.failure?.code).toBe('director_preview_rendering')
    expect(outcome.failure?.message).toContain('shot-1 is still rendering')
    expect(outcome.failure?.message).toContain('nothing was spent')
  })

  it('preview failed (too long) → still blocked and the model is told to shorten or retry', async () => {
    const { outcome, generation } = await run(async () => [{ nodeId: 'node-v1', shotId: 'shot-1', reason: 'failed' as const, failure: 'too_long' }])
    expect(generation.tryExecute).not.toHaveBeenCalled()
    expect(outcome.failure?.code).toBe('director_preview_too_long')
    expect(outcome.failure?.message).toContain('longer than the 10-second preview limit')
  })

  it.each([
    [['stale'], 'director_preview_stale'],
    [['failed'], 'director_preview_failed'],
    [['unrecognized'], 'director_preview_failed'],
    [['rendering', 'failed'], 'director_preview_failed'],
  ] as const)('%s → the creator is told which of them it is', async (reasons, code) => {
    const { outcome } = await run(async () => reasons.map((reason, i) => ({ nodeId: `node-v${i}`, shotId: 'shot-1', reason })))
    expect(outcome.failure?.code).toBe(code)
  })

  it.each([
    ['the window did not answer this moment', new RendererUnavailableError(), 'director_preview_pending', true],
    ['the window answered that it cannot', new ProjectNotOpenInWindowError('the project is not open'), 'generation_not_started', false],
  ])('%s → no card, nothing spent; "in a moment" only when a moment helps', async (_why, error, code, retry) => {
    const { outcome, generation } = await run(async () => { throw error })
    expect(generation.tryExecute).not.toHaveBeenCalled()
    expect(outcome.failure?.code).toBe(code)
    expect(outcome.failure?.message).toContain('nothing was spent')
    expect(outcome.failure?.message.includes('in a moment')).toBe(retry)
  })

  it('preview ready but the draft does not carry it → no card, the model is told exactly which asset to add with update_shots', async () => {
    const { outcome, generation } = await run(async () => [{ nodeId: 'node-v1', shotId: 'shot-1', reason: 'not_referenced' as const, previewAssetId: 'asset-preview-1' }])
    expect(generation.tryExecute).not.toHaveBeenCalled()
    expect(outcome.ok).toBe(false)
    expect(outcome.failure?.code).toBe('director_preview_not_attached')
    const [explanation, toolArgs = ''] = (outcome.failure?.message ?? '').split(' Tool arguments (internal, not shown in UI): ')
    expect(explanation).toContain('shot shot-1 needs preview video in references')
    expect(explanation).not.toContain('asset-preview-1')
    expect(explanation).toContain('update_shots')
    expect(explanation).toContain('nothing was spent')
    expect(toolArgs).toContain('shotId=shot-1, previewAssetId=asset-preview-1')
  })

  it('the draft cannot be read → fail closed, no card, and never "again in a moment"', async () => {
    const f = setup()
    const generation = { tryExecute: vi.fn(async () => ({ ok: true as const, result: {} })), withdrawPresentation: vi.fn(async () => undefined), readPresentationOutcome: vi.fn(async () => undefined), readShotCandidateFacts: vi.fn(async () => { throw new Error('gone') }), dispose: vi.fn() }
    vi.mocked(f.input.generation).mockReturnValue(generation as never)
    const assembly = createLaneExtendedDesktopPorts({ ...f.input, directorPreviewBlocks: async () => [] })
    await assembly.toolLifecycle.prepare(generateCall, signal)
    await assembly.toolLifecycle.approved(generateCall, f.record, host as never)
    const outcome = await assembly.tools.find((tool) => tool.name === 'generate')!.execute(generateCall.args, { toolCallId: generateCall.toolCallId, signal }) as { ok: boolean; failure?: { message: string } }
    expect(generation.tryExecute).not.toHaveBeenCalled()
    expect(outcome.failure?.message).toContain('generation did not start')
    expect(outcome.failure?.message).not.toContain('in a moment')
  })

  it('预演挂好后镜头时长被改了 → 主进程读出候选时长交给判据；对不上就不出卡，两条路都说清', async () => {
    const blocks = vi.fn(async () => [{ nodeId: 'node-v1', shotId: 'shot-1', reason: 'duration_mismatch' as const, previewSeconds: 6, shotSeconds: 8 }])
    const { outcome, generation } = await run(blocks, undefined, { 'shot-1': ['asset-pre'] }, { 'shot-1': 8 })
    expect(blocks).toHaveBeenCalledWith('op-1', ['shot-1'], { references: { 'shot-1': ['asset-pre'] }, durationSeconds: { 'shot-1': 8 } })
    expect(generation.tryExecute).not.toHaveBeenCalled()
    expect(outcome.failure?.code).toBe('director_preview_duration_mismatch')
    expect(outcome.failure?.message).toContain('shot shot-1 is 6s but that shot would be generated as 8s')
    expect(outcome.failure?.message).toContain('update_shots')
    expect(outcome.failure?.message).toContain('stage_camera')
    expect(outcome.failure?.message).toContain('nothing was spent')
  })

  it('no blocks → presents the card exactly as before', async () => {
    const { generation } = await run(async () => [], { spendDecision: { decidedBy: 'policy:full_auto' }, started: {} })
    expect(generation.tryExecute).toHaveBeenCalledTimes(1)
  })

  it.each(['zh-CN', 'en'] as const)('3D-BOX 预演阻断（%s）使用同源按钮文案且不向人话漏内部编号 (#502)', async (locale) => {
    const prev = getDesktopLocale()
    setDesktopLocale(locale)
    try {
      const stale = await run(async () => [{ nodeId: 'node-4f2a9c1e-1', shotId: 'shot-4f2a9c1e', reason: 'stale' as const }])
      const staleMsg = stale.outcome.failure?.message ?? ''
      expect(staleMsg).toContain(`"${UI_ACTION_LABELS.directorPreviewRerender[locale]}"`)
      expect(staleMsg).toContain(`"${UI_ACTION_LABELS.directorProduce[locale]}"`)
      expect(leaksInternals(staleMsg)).toBe(false)

      const failed = await run(async () => [{ nodeId: 'node-4f2a9c1e-1', shotId: 'shot-4f2a9c1e', reason: 'failed' as const }])
      const failedMsg = failed.outcome.failure?.message ?? ''
      expect(failedMsg).toContain(`"${UI_ACTION_LABELS.directorPreviewRetry[locale]}"`)
      expect(leaksInternals(failedMsg)).toBe(false)

      const tooLong = await run(async () => [{ nodeId: 'node-4f2a9c1e-1', shotId: 'shot-4f2a9c1e', reason: 'failed' as const, failure: 'too_long' as const }])
      const tooLongMsg = tooLong.outcome.failure?.message ?? ''
      expect(tooLongMsg).toContain('longer than the 10-second preview limit')
      expect(tooLongMsg).not.toContain(UI_ACTION_LABELS.directorPreviewRetry['zh-CN'])
      expect(tooLongMsg).not.toContain(UI_ACTION_LABELS.directorPreviewRetry.en)
      expect(leaksInternals(tooLongMsg)).toBe(false)

      // P1a: readable shotId + UUID previewAssetId — explanation must never leak asset UUID; tool arguments carry both.
      const previewUuid = '3fa85f64-5717-4562-b3fc-2c963f66afa6'
      const unref = await run(async () => [{ nodeId: 'node-v1', shotId: 'shot-1', reason: 'not_referenced' as const, previewAssetId: previewUuid }])
      expect(unref.generation.tryExecute).not.toHaveBeenCalled()
      const [unrefProse, unrefArgs = ''] = (unref.outcome.failure?.message ?? '').split(' Tool arguments (internal, not shown in UI): ')
      expect(unrefProse).toContain('nothing was spent')
      expect(unrefProse).not.toContain(previewUuid)
      expect(leaksInternals(unrefProse)).toBe(false)
      expect(unrefArgs).toContain(`shotId=shot-1, previewAssetId=${previewUuid}`)

      // P1b (1): internal shotId on a single mismatched shot (e.g. 8th shot) must NOT fabricate "#1".
      const mismatch = await run(async () => [{ nodeId: 'node-4f2a9c1e-8', shotId: 'shot-4f2a9c1e', reason: 'duration_mismatch' as const, previewSeconds: 6, shotSeconds: 8 }])
      expect(mismatch.generation.tryExecute).not.toHaveBeenCalled()
      const [mismatchProse, mismatchArgs = ''] = (mismatch.outcome.failure?.message ?? '').split(' Tool arguments (internal, not shown in UI): ')
      expect(mismatchProse).toContain('nothing was spent')
      expect(mismatchProse).toContain('6s')
      expect(mismatchProse).toContain('8s')
      expect(mismatchProse).not.toContain('#1')
      expect(mismatchProse).not.toContain('shot-4f2a9c1e')
      expect(leaksInternals(mismatchProse)).toBe(false)
      expect(mismatchArgs).toContain('shotId=shot-4f2a9c1e')

      // P1b (2): single-shot draft omitting shotId must preserve nodeId identity (never emit shotId=node-...).
      const singleMismatch = await run(async () => [{ nodeId: 'node-4f2a9c1e-1', reason: 'duration_mismatch' as const, previewSeconds: 6, shotSeconds: 8 }])
      expect(singleMismatch.generation.tryExecute).not.toHaveBeenCalled()
      const [singleProse, singleArgs = ''] = (singleMismatch.outcome.failure?.message ?? '').split(' Tool arguments (internal, not shown in UI): ')
      expect(singleProse).toContain('nothing was spent')
      expect(singleProse).not.toContain('#1')
      expect(leaksInternals(singleProse)).toBe(false)
      expect(singleArgs).toContain('nodeId=node-4f2a9c1e-1')
      expect(singleArgs).not.toContain('shotId=node-4f2a9c1e-1')

      const singleUnref = await run(async () => [{ nodeId: 'node-4f2a9c1e-1', reason: 'not_referenced' as const, previewAssetId: previewUuid }])
      expect(singleUnref.generation.tryExecute).not.toHaveBeenCalled()
      const [singleUnrefProse, singleUnrefArgs = ''] = (singleUnref.outcome.failure?.message ?? '').split(' Tool arguments (internal, not shown in UI): ')
      expect(singleUnrefProse).toContain('nothing was spent')
      expect(singleUnrefProse).not.toContain(previewUuid)
      expect(leaksInternals(singleUnrefProse)).toBe(false)
      expect(singleUnrefArgs).toContain(`nodeId=node-4f2a9c1e-1, previewAssetId=${previewUuid}`)
      expect(singleUnrefArgs).not.toContain('shotId=node-4f2a9c1e-1')

      // Mixed failed: separate too_long (shorten only, no retry button) from ordinary failed (retry button).
      const mixed = await run(async () => [
        { nodeId: 'node-a', shotId: 'shot-1', reason: 'failed' as const, failure: 'too_long' as const },
        { nodeId: 'node-b', shotId: 'shot-2', reason: 'failed' as const },
      ])
      expect(mixed.generation.tryExecute).not.toHaveBeenCalled()
      const mixedMsg = mixed.outcome.failure?.message ?? ''
      expect(mixedMsg).toContain('nothing was spent')
      expect(mixedMsg).toContain('Shorten shot-1 to <=10s with stage_camera/stage_cast (no retry button)')
      expect(mixedMsg).toContain(`for shot-2, ask the user to click "${UI_ACTION_LABELS.directorPreviewRetry[locale]}"`)
      expect(leaksInternals(mixedMsg)).toBe(false)
    } finally {
      setDesktopLocale(prev)
    }
  })
})

describe('I135-range · 时间轴写端口的授权范围', () => {
  const row = { id: 'title', style: 'title' as const, text: '归途', startFrame: 0, endFrame: 30 }
  const range = { operation: 'inspect_timeline_range' as const, revision: 'seen', startFrame: 0, endFrame: 30,
    pictures: [], sounds: [], textClips: [row] }
  const page = { operation: 'read_timeline' as const, revision: 'seen', fps: 30, aspectRatio: '16:9' as const, scale: 1, playheadFrame: 0,
    durationFrames: 30, valid: true, pictures: [], sounds: [], textClips: [row], transitions: [] }
  const request = call('remove_clips', { clipIds: [row.id] })

  it('未读只展示，不能拿到写授权；读到后才允许持久化一次、消费一次', async () => {
    const f = setup()
    vi.mocked(f.input.timelineRead.tryExecute).mockResolvedValue({ ok: true, result: page })
    f.input.memory.modelInput('s', [])
    await f.prepareAndApprove(request)
    const shown = await f.execute(request)
    expect(shown).toMatchObject({ ok: true, text: expect.stringContaining('nothing was changed') })
    expect(f.input.timelineWrite.prepare).not.toHaveBeenCalled()
    expect(f.order).toEqual([])
    if (!shown.ok) throw new Error('应返回普通结果')
    f.input.memory.modelInput('s', [{ role: 'toolResult', toolCallId: request.toolCallId, content: [{ type: 'text', text: shown.text }] }])
    const next = { ...request, toolCallId: 'confirmed' }
    await f.prepareAndApprove(next)
    expect(f.records).toEqual([expect.objectContaining({ actionHash: 'action-hash', toolCallId: 'confirmed' })])
    expect(await f.execute({ ...next, args: { clipIds: ['different'] } })).toMatchObject({ ok: false })
    expect(await f.execute(next)).toMatchObject({ ok: true })
    expect(await f.execute(next)).toMatchObject({ ok: false })
    expect(f.order).toEqual(['record', 'execute'])
  })

  it('结构操作用区间所见版本，未批准不能消费', async () => {
    const f = setup()
    f.input.memory.delivered(timelineObservation(range))
    const value = call('move_clips')
    await f.assembly.toolLifecycle.prepare(value, signal)
    expect(f.input.timelineWrite.prepare).toHaveBeenCalledWith(expect.objectContaining({ args: expect.objectContaining({ baseRevision: 'seen' }) }), signal)
    expect(await f.execute(value)).toMatchObject({ ok: false })
    expect(f.order).toEqual([])
  })

  it('翻到目标页时换版，整批不进写口', async () => {
    const f = setup()
    f.input.memory.delivered(timelineObservation(range))
    vi.mocked(f.input.timelineRead.tryExecute)
      .mockResolvedValueOnce({ ok: true, result: { ...page, textClips: [], nextOffset: 1 } })
      .mockResolvedValueOnce({ ok: true, result: { ...page, revision: 'changed' } })
    await expect(f.prepareAndApprove(request)).rejects.toThrow()
    expect(f.input.timelineWrite.prepare).not.toHaveBeenCalled()
    expect(f.order).toEqual([])
  })

  it('tidy_canvas routes through laneExtendedDesktopPorts canvasWrite with shared canvas receipt', async () => {
    const f = setup()
    const tidy = call('tidy_canvas', { categoryId: 'shots' })
    vi.mocked(f.input.canvasWrite.execute).mockResolvedValueOnce({
      ok: true,
      result: { applied: true, proposalId: 'p1', changeId: 'canvas:v1:tidy-1', operation: 'tidy_canvas', affectedNodeIds: ['n1'], categoryId: 'shots', nodeCount: 1, reconciliation: { ok: true, deviationCount: 0 } },
    })
    await f.prepareAndApprove(tidy)
    const approval = f.records[0]!
    f.setReceipt({
      binding, revision: 1, lifecycle: 'committed', proposalId: String(approval.receiptProposalId), operationId: 'tidy-commit',
      proposal: { proposalId: String(approval.receiptProposalId), hostApprovalId: String(approval.approvalId), hostActionHash: String(approval.actionHash), summary: 'Tidy', stepLabels: [], compensation: [], watchNodes: [], reconciliationOk: true },
    })
    const outcome = await f.execute(tidy)
    expect(f.input.canvasWrite.prepare).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: 'nomi_canvas_edit', args: { operation: 'tidy_canvas', categoryId: 'shots' } }),
      signal,
    )
    expect(outcome).toMatchObject({
      ok: true,
      text: 'Applied directly (undoable).',
      nextAction: {
        kind: 'none',
        changeId: 'canvas:v1:tidy-1',
        userSees: expect.stringContaining('the tidied layout'),
      },
    })
  })
})
