import { undoShortcut } from '../shared/agentLane/laneToolNextAction'
import { expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { desktopT } from '../desktopStrings'
import { LaneDomainFailure } from '../shared/agentLane/laneToolContract'
import { openLane } from './laneHost.mts'
import type { LaneComposerContext } from '../shared/agentLane/laneDesktopContracts'
import { bindLaneTool, type LaneToolFailureEvent, type LaneTurnCompletedEvent } from './laneRuntimePort'
import { LANE_APPROVAL_NOTE_TYPE, laneToolMetaOf, laneToolTextOf } from '../shared/agentLane/laneContracts'
import { createLaneHostDrive } from './laneHostDrive.mts'
import { createLaneApprovalGate } from './laneApprovalGate'
import { openLaneHistoryPage } from './laneHistoryPage.mts'
import { laneApprovalPolicyForOperation } from './laneDesktopRuntime'
import { spendDecisionByPolicy } from '../shared/agentCapabilities/directGenerationBrakes'
import { createLaneNativeApprovalResolver } from './laneNativeApproval'
import { replayInterruptedToolCalls, settleLaneToolResult, trackRunningTool, type LiveLaneOperation } from './laneHostRecovery.mts'
import { openLaneWorkspace } from './laneWorkspace.mts'
import { openLaneSession } from './laneSession.mts'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { checkedExecutableTools, createLaneTools } from './laneTools.mts'
import { laneRequestToolDefinition } from './laneToolGroups.mts'

it.each(['lane-create', 'lane-select'] as const)('切聊交还 %s 真正未消费的原话，回到原对话也不擅自发送', async kind => {
  const projectDir = makeTempDir('lane-switch-draft-')
  let finish!: () => void
  const held = new Promise<void>(resolve => { finish = resolve })
  const http = await createHttpFixture([{ type: 'text', text: '还在回答', beforeFinish: () => held },
    { type: 'text', text: '另一段的回答' }])
  onTestFinished(async () => { finish(); await http.close(); cleanupTestTemp(projectDir) })
  const policy = { mode: 'request' as const }
  let draft: LaneComposerContext = { approvalPolicy: policy }
  const ws = await openLaneWorkspace({ projectDir, systemPrompt: '剪辑', tools: [], fetch: globalThis.fetch,
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none' },
    input: { capture: () => draft, activate: () => undefined, rewritePayload: payload => payload, providerContent: async message => message.content },
  })
  onTestFinished(() => ws.close())
  if (kind === 'lane-select') {
    await ws.execute({ kind: 'lane-create', laneName: 'other' })
    await ws.execute({ kind: 'lane-select', laneName: 'main' })
  }
  const running = ws.execute({ kind: 'prompt', text: '开始' })
  await vi.waitFor(() => expect(ws.projection().active.parts.some(part => part.kind === 'assistant-text' && part.streaming)).toBe(true))
  draft = { approvalPolicy: policy, displayText: '第一句', attachments: [{ assetId: 'a', version: 2 }] }
  const first = await ws.execute({ kind: 'follow-up', text: '相同原话' })
  draft = { approvalPolicy: policy, skillKey: 'test', skillSnapshot: { name: '写作', contentHash: 'hash' } }
  const second = await ws.execute({ kind: 'steer', text: '相同原话' })
  draft = { approvalPolicy: policy }
  const from = ws.projection()
  const original = from.lanes.find(item => item.laneName === 'main')!
  const result = await ws.execute({ kind, laneName: 'other', switchFrom: {
    laneName: 'main', sessionId: original.sessionId, operationId: from.active.operationId,
    targetSessionId: from.lanes.find(item => item.laneName === 'other')?.sessionId,
  } })
  await running
  expect(ws.projection().active.queues).toEqual([])
  await ws.execute({ kind: 'prompt', text: '另一件事' })
  expect(await ws.execute({ kind: 'lane-select', laneName: 'main' })).toEqual({})
  expect(ws.projection().active.queues).toEqual([])
  expect(http.requests).toHaveLength(2)
  for (const request of http.requests) expect(request.raw).not.toContain('相同原话')
  expect(result.restoredInput).toEqual([
    { entryId: first.queuedEntryId, kind: 'follow-up', text: '相同原话', displayText: '第一句', attachments: [{ assetId: 'a', version: 2 }] },
    { entryId: second.queuedEntryId, kind: 'steer', text: '相同原话', skillKey: 'test', skillSnapshot: { name: '写作', contentHash: 'hash' } },
  ])
})

it('正在跑的工具：报了进度换那一句，跑完拿掉，另一个不受影响', () => {
  const operation = { runningTools: [] } as unknown as LiveLaneOperation
  trackRunningTool(operation, { type: 'started', toolCallId: 'a', toolName: 'read_transcript', args: {} })
  trackRunningTool(operation, { type: 'started', toolCallId: 'b', toolName: 'read_script', args: {} })
  expect(trackRunningTool(operation, { type: 'tool_execution_update', toolCallId: 'a', partialResult: { content: [{ type: 'text', text: '在听' }] } })).toBe(true)
  expect(trackRunningTool(operation, { type: 'tool_execution_update', toolCallId: 'a', partialResult: {} })).toBe(false)
  expect(operation.runningTools.map((tool) => [tool.toolCallId, tool.note])).toEqual([['a', '在听'], ['b', undefined]])
  expect(trackRunningTool(operation, { type: 'tool_execution_end', toolCallId: 'a' })).toBe(true)
  expect(operation.runningTools.map((tool) => tool.toolCallId)).toEqual(['b'])
  expect(trackRunningTool(null, { type: 'tool_execution_end', toolCallId: 'b' })).toBe(false)
})

it('工具跑着报的一句进度：对话里那一行当场换上，跑完就没了，也不发给模型', async ({ onTestFinished }) => {
  const projectDir = makeTempDir('lane-tool-progress-')
  const http = await createHttpFixture([
    { type: 'tool', calls: [{ id: 'call-1', name: 'read_script', arguments: {} }] }, { type: 'text', text: '好的' },
  ])
  onTestFinished(async () => { await http.close(); cleanupTestTemp(projectDir) })
  let finish!: () => void
  const finished = new Promise<void>((resolve) => { finish = resolve })
  const lane = await openLane({
    projectDir, systemPrompt: 'You are Nomi.', fetch: globalThis.fetch,
    tools: [bindLaneTool(LANE_MODEL_TOOL_CATALOG.find(({ name }) => name === 'read_script')!, async (_args, { onProgress }) => {
      onProgress?.('在听 口播.mp4')
      await finished
      return { ok: true, text: '读完了' }
    })],
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none', contextWindow: 96_000 },
  })
  onTestFinished(() => lane.close())
  const progress = () => lane.projection().parts.flatMap((part) => (part.kind === 'tool' ? [laneToolMetaOf(part.toolCall)?.progressNote] : []))
  const turn = lane.execute({ kind: 'prompt', text: '看看稿子' })
  await vi.waitFor(() => expect(progress()).toEqual(['在听 口播.mp4']))
  finish()
  await turn
  expect(progress()).toEqual([undefined])
  expect(http.requests.at(-1)!.raw).toContain('读完了')
  expect(http.requests.at(-1)!.raw).not.toContain('在听 口播.mp4')
})

it('还在等的那一步也报进度；他这时按停，那一行写「中断了」，不写没做成', async ({ onTestFinished }) => {
  const projectDir = makeTempDir('lane-wait-progress-')
  const http = await createHttpFixture([{ type: 'tool', calls: [{ id: 'call-1', name: 'read_script', arguments: {} }] }])
  onTestFinished(async () => { await http.close(); cleanupTestTemp(projectDir) })
  const lane = await openLane({
    projectDir, systemPrompt: 'You are Nomi.', fetch: globalThis.fetch,
    tools: [bindLaneTool(LANE_MODEL_TOOL_CATALOG.find(({ name }) => name === 'read_script')!, async () => ({ ok: true, text: '不该跑到这里' }))],
    toolLifecycle: {
      prepare: async () => {},
      approved: async (_call, _record, host) => {
        host!.onProgress('在等 8 个出完，好了 3 个')
        await new Promise((_resolve, reject) => host!.signal.addEventListener('abort', () => reject(host!.signal.reason), { once: true }))
      },
      settled: () => {},
    },
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none', contextWindow: 96_000 },
  })
  onTestFinished(() => lane.close())
  const metas = () => lane.projection().parts.flatMap((part) => (part.kind === 'tool' ? [laneToolMetaOf(part.toolCall)] : []))
  const turn = lane.execute({ kind: 'prompt', text: '拍完接着剪' })
  await vi.waitFor(() => expect(metas()).toMatchObject([{ progressNote: '在等 8 个出完，好了 3 个' }]))
  await lane.execute({ kind: 'abort' })
  await turn
  expect(metas()).toMatchObject([{ failure: { code: 'capability_cancelled', creatorSentence: desktopT('agent.toolStopped') } }])
})

it('重启同批 read_script 执行失败和准备拒收只算一次，再试原参数后第二次请求停下', async ({ onTestFinished }) => {
  const projectDir = makeTempDir('lane-recovery-retries-')
  onTestFinished(() => cleanupTestTemp(projectDir))
  const name = 'read_script'
  const args = { scope: 'full' }
  const opened = await openLaneSession({ projectDir })
  try {
    await opened.session.appendMessage({ role: 'user', content: 'Read the script.', timestamp: Date.now() })
    await opened.session.appendMessage({
      role: 'assistant', provider: 'fixture', model: 'fixture', api: 'openai-completions',
      timestamp: Date.now(), stopReason: 'toolUse',
      content: [
        { type: 'toolCall', id: 'execution', name, arguments: args },
        { type: 'toolCall', id: 'preparation', name, arguments: { scope: 'selection' } },
      ],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    })
  } finally { await opened.release() }

  const http = await createHttpFixture([
    ...['retry', 'stop', 'extra'].map(id => ({ type: 'tool' as const, calls: [{ id, name, arguments: args }] })),
    { type: 'text', text: 'done' },
  ])
  onTestFinished(http.close)
  const events: LaneToolFailureEvent[] = []
  const read = LANE_MODEL_TOOL_CATALOG.find(tool => tool.name === name)!
  const execute = vi.fn(async () => ({ ok: false as const, failure: {
    code: 'tool_execution_failed' as const, message: 'Read failed.', nextAction: 'Check the document.',
  } }))
  let onTurnCompleted!: (event: LaneTurnCompletedEvent) => void
  const completed = new Promise<LaneTurnCompletedEvent>(resolve => { onTurnCompleted = resolve })
  const lane = await openLane({
    projectDir, sessionId: opened.sessionId, fetch: globalThis.fetch, systemPrompt: 'Test recovery.',
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
    tools: [{ ...read, execute }], onToolFailure: event => events.push(event), onTurnCompleted,
    toolLifecycle: {
      prepare: async ({ toolCallId }) => {
        if (toolCallId === 'preparation') throw new LaneDomainFailure({
          code: 'capability_authority_invalid', message: 'Selection changed.', nextAction: 'Read the document again.',
        })
      },
      approved: async () => {}, settled: () => {},
    },
  })
  onTestFinished(() => lane.close())
  expect(await completed).toMatchObject({ breakerTripped: true })
  expect(lane.projection().running).toBe(false)
  expect(http.requests).toHaveLength(2)
  expect(execute).toHaveBeenCalledTimes(2)
  expect(events.map(({ toolCallId, attempt, code }) => [toolCallId, attempt, code])).toEqual([
    ['execution', 1, 'tool_execution_failed'], ['preparation', 1, 'capability_authority_invalid'],
    ['retry', 2, 'tool_execution_failed'], ['stop', 2, 'tool_retry_stopped'],
  ])
  expect(http.requests[0]!.raw).toContain('Read failed.')
  expect(http.requests[0]!.raw).toContain('Selection changed.')
  expect(http.requests[0]!.raw).not.toContain('read_script has failed')
  expect(http.requests[1]!.raw).toContain('read_script has failed 2 times with identical arguments')
})

it('重启只预检并执行安全读，其余调用逐一补齐中断结果', async () => {
  const projectDir = makeTempDir('lane-recovery-')
  const opened = await openLaneSession({ projectDir })
  try {
    const { session } = opened
    const names = ['generate', 'write_script', 'ask_user', 'nomi_request_tools', 'missing', 'read_script']
    const execute = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'fresh' }], details: {} }))
    const specs = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].filter(s => names.includes(s.name))
    const tools = createLaneTools(specs.map(spec => ({ ...spec, execute: async () => ({ ok: true, text: '' }) })))
    const executable = [...tools, laneRequestToolDefinition([{ name: 'coding' }])].map(tool => ({ ...tool, execute }))
    const read = executable.find(t => t.name === 'read_script')!
    const hook = vi.fn(async (id: string) => id === 'denied' ? { block: true as const, reason: 'denied' } : undefined)
    const ids = [...names, 'denied', 'restricted']
    const gate = createLaneApprovalGate({ specs, restoredToolCallIds: ids, hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) })
    const restricted = { ...read, name: 'restricted', replay: 'never' as const,
      executionPolicy: { ...read.executionPolicy, replay: 'never' as const } }
    const drive = vi.fn(async () => {})
    const toolInput = { settle: vi.fn(() => ({ consecutive: 0 })), finishBatch: vi.fn() }
    await replayInterruptedToolCalls({
      laneName: 'main', session, history: await openLaneHistoryPage(session), toolInput,
      interrupted: { ids, unpairedCalls: ids.map(id => ({
        type: 'toolCall', id, name: id === 'denied' ? read.name : id, arguments: {},
      })) },
      executableTools: () => checkedExecutableTools([...executable, restricted]),
      runBeforeToolHook: hook, cancelRestored: gate.cancelRestored, signal: new AbortController().signal,
      publish: vi.fn(), driveOperation: drive,
      flushDeferredNotes: async () => {
        for (const note of gate.drainNotes()) await session.appendCustomEntry(LANE_APPROVAL_NOTE_TYPE, { ...note })
      },
    })
    expect(hook.mock.calls.map(([id]) => id)).toEqual(['read_script', 'denied'])
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith('read_script', {}, expect.any(AbortSignal))
    expect(toolInput.settle).toHaveBeenCalledExactlyOnceWith('read_script', false, undefined, {}, 'read_script')
    expect(toolInput.finishBatch).toHaveBeenCalledBefore(drive)
    const results = session.buildSessionContext().messages.filter(m => m.role === 'toolResult')
    expect(results.map(m => m.toolCallId)).toEqual(ids)
    expect(results.filter(m => !m.isError).map(m => m.toolCallId)).toEqual(['read_script'])
    expect(results.find(m => m.toolCallId === 'read_script')?.content).toEqual([{ type: 'text', text: 'fresh' }])
    expect(results.find(m => m.toolCallId === 'denied')?.content).toEqual([{ type: 'text', text: 'denied' }])
    const generation = results.find(m => m.toolCallId === 'generate')?.content[0]
    expect(generation).toMatchObject({ type: 'text', text: expect.stringMatching(/check its status/i) })
    expect(generation).toMatchObject({ text: expect.stringMatching(/do not automatically/i) })
    expect(drive).toHaveBeenCalledTimes(1)
    expect(gate.pending()).toBeUndefined()
  } finally { await opened.release() }
  const reopened = await openLaneSession({ projectDir, sessionId: opened.sessionId })
  try {
    const notes = reopened.session.findBranchEntries({ type: 'custom', customType: LANE_APPROVAL_NOTE_TYPE })
    expect(notes.filter(n => n.type === 'custom' && n.data && typeof n.data === 'object'
      && 'toolCallId' in n.data && n.data.toolCallId === 'write_script')).toMatchObject([
      { data: { decision: 'cancelled', cause: 'restart' } },
    ])
  } finally {
    await reopened.release()
    cleanupTestTemp(projectDir)
  }
})

it('重启遇到安全读仍按当前权限裁决，需要确认时直接取消', async () => {
  const gate = createLaneApprovalGate({
    specs: LANE_MODEL_TOOL_CATALOG, restoredToolCallIds: ['read', 'pending'], hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }),
    resolveSubject: request => request.args === 'pending' ? {
      subject: { toolName: request.toolName, capabilityId: 'document.read', effect: 'read',
        effectClass: 'reversible_local', requiresPlanReview: false, destructiveHint: false },
      forceConfirmation: true,
    } : undefined,
  })
  const call = (toolCallId: string) => gate.preflight({ toolCallId, toolName: 'read_script', args: toolCallId }, undefined)
  expect(await call('read')).toMatchObject({ allow: true })
  const pending = call('pending')
  expect(gate.pending()).toBeUndefined()
  expect(await pending).toMatchObject({
    allow: false, decision: 'cancelled', cause: 'restart',
    reason: expect.stringMatching(/do not automatically.*which step was interrupted.*ask/i),
  })
})

it('驱动交给运行时之前就拒绝最终列表中漏标的工具', () => {
  const deps = {
    options: {}, getThinkingLevel: () => 'off', executableTools: () => [{ name: 'unmarked' }],
  } as unknown as Parameters<typeof createLaneHostDrive>[0]
  expect(() => createLaneHostDrive(deps)).toThrow(/executionPolicy.*unmarked/)
})

it('权限选择不提示撤销，文稿写入的撤销提示不声称用户开启了直接模式', async () => {
  const gate = createLaneApprovalGate({
    specs: [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG], hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }),
    resolveSubject: createLaneNativeApprovalResolver({
      projectDir: process.cwd(), sandboxActive: true, effects: { nomi_request_tools: 'reversible_local' },
    }),
  })
  const settle = async (name: string, args: unknown, details?: unknown) => {
    const approval = await gate.preflight({ toolCallId: name, toolName: name, args }, undefined)
    expect(approval.decision).toBe('auto-granted')
    const result = { content: [{ type: 'text', text: 'Done.' }], details }
    const settled = settleLaneToolResult({
      toolCall: { id: name, name }, args, result, isError: false, options: {}, gate,
      directlyApplied: new Set(approval.undoable ? [name] : []),
      toolInput: { settle: () => ({ consecutive: 0 }) },
    })
    return (settled?.content ?? result.content)[0]!.text
  }
  expect(await settle('nomi_request_tools', { group: 'coding' })).not.toMatch(/Cmd\+Z|Ctrl\+Z|Direct mode/i)
  const text = await settle('write_script', { where: 'end', content: 'More.' })
  expect(text).toContain(undoShortcut(process.platform))
  expect(text).not.toContain('Direct mode')
  const aspect = { aspectRatio: '9:16' }
  expect(await settle('set_aspect_ratio', aspect, { ...aspect, applied: true })).toBe('Done.')
  expect(await settle('set_aspect_ratio', aspect, { applied: false })).toBe('Done.')
  expect(await settle('set_aspect_ratio', aspect, { ...aspect, applied: true, changeId: 'timeline:v1:one' })).toContain(undoShortcut(process.platform))
})

it.each(['interactive', 'headless', 'no-gate'])('直接模式重启续跑不能自动生成 (%s)', async mode => {
  const projectDir = makeTempDir('lane-restart-spend-')
  const model = {
    kind: 'google-generative-ai' as const, providerId: 'fixture', modelId: 'test-model',
    baseURL: 'https://fixture.invalid/v1beta', authType: 'api-key' as const, apiKey: 'fixture-key',
  }
  const opened = await openLaneSession({ projectDir })
  try {
    await opened.session.appendMessage({ role: 'user', content: 'Generate.', timestamp: Date.now() })
    await opened.session.appendMessage({
      role: 'assistant', provider: model.providerId, model: model.modelId, api: model.kind,
      timestamp: Date.now(), stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'interrupted', name: 'generate', arguments: { operationId: 'op-1' } }],
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    })
  } finally { await opened.release() }

  const composer = { approvalPolicy: { mode: 'direct' as const } }
  const generate = LANE_DEFERRED_TOOL_CATALOG.find(tool => tool.name === 'generate')!
  const execute = vi.fn(async () => ({ ok: true as const, text: 'Confirmed.' }))
  let requests = 0
  const workspace = await openLaneWorkspace({
    projectDir, model, systemPrompt: 'Test recovery.', tools: [{ ...generate, execute }],
    approval: mode === 'no-gate' ? undefined : {
      hasUserInterface: mode === 'interactive', spendPolicy: () => composer.approvalPolicy,
    },
    fetch: async () => {
      const part = ++requests === 1
        ? { functionCall: { name: 'generate', args: { operationId: 'op-1' } } }
        : { text: 'Done.' }
      const reply = { candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP' }] }
      return new Response(`data: ${JSON.stringify(reply)}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  const policy = () => laneApprovalPolicyForOperation(workspace, composer)
  try {
    const until = (ready: () => boolean) => new Promise<void>(resolve => {
      const check = () => { if (ready()) { stop(); resolve() } }
      const stop = workspace.subscribe(check)
      check()
    })
    const active = () => workspace.projection().active
    const finished = () => !active().running && active().parts.some(p => p.kind === 'assistant-text' && p.text === 'Done.')
    await until(() => Boolean(active().pending) || finished())
    expect(execute).not.toHaveBeenCalled()
    if (mode === 'interactive') {
      expect(workspace.isRestartRecovery?.()).toBe(true)
      expect(policy().mode).toBe('request')
      expect(spendDecisionByPolicy(policy(), undefined)).toEqual({ decided: false })
      const card = active().pending
      expect(card).toMatchObject({ toolName: 'generate', grantable: false })
      await workspace.execute({ kind: 'approval', toolCallId: card!.toolCallId, action: 'allow-once' })
      await until(finished)
      expect(execute).toHaveBeenCalledTimes(1)
    } else {
      expect(active().pending).toBeUndefined()
      const results = active().parts.filter(part => part.kind === 'tool')
      expect(results).toHaveLength(2)
      expect(results[1]?.kind === 'tool' ? results[1].toolCall.status : '').toBe('failed')
      expect(results[1]?.kind === 'tool' ? laneToolTextOf(results[1].toolCall) : '').toMatch(
        mode === 'no-gate' ? /fresh user confirmation after restart/i : /no window/i,
      )
      if (mode === 'headless') expect(active().parts).toContainEqual(expect.objectContaining({
        kind: 'host-note', data: expect.objectContaining({ decision: 'denied-by-policy' }),
      }))
    }
    expect(workspace.isRestartRecovery?.()).toBe(false)
    expect(spendDecisionByPolicy(policy(), undefined)).toEqual({ decided: true })
  } finally {
    await workspace.close()
    cleanupTestTemp(projectDir)
  }
})

it.each(['interactive', 'headless', 'no-gate'] as const)('直接模式非恢复轮不强制弹卡，generate 只执行一次 (%s)', async mode => {
  const projectDir = makeTempDir('lane-direct-normal-')
  const model = {
    kind: 'google-generative-ai' as const, providerId: 'fixture', modelId: 'test-model',
    baseURL: 'https://fixture.invalid/v1beta', authType: 'api-key' as const, apiKey: 'fixture-key',
  }
  const composer = { approvalPolicy: { mode: 'direct' as const } }
  const generate = LANE_DEFERRED_TOOL_CATALOG.find(tool => tool.name === 'generate')!
  const execute = vi.fn(async () => ({ ok: true as const, text: 'Confirmed.' }))
  let requests = 0
  const workspace = await openLaneWorkspace({
    projectDir, model, systemPrompt: 'Test direct non-restart.', tools: [{ ...generate, execute }],
    approval: mode === 'no-gate' ? undefined : {
      hasUserInterface: mode === 'interactive', spendPolicy: () => composer.approvalPolicy,
    },
    fetch: async () => {
      const part = ++requests === 1
        ? { functionCall: { name: 'generate', args: { operationId: 'op-1' } } }
        : { text: 'Done.' }
      const reply = { candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP' }] }
      return new Response(`data: ${JSON.stringify(reply)}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  let sawPending = false
  const stopObserve = workspace.subscribe(() => {
    if (workspace.projection().active.pending !== undefined) sawPending = true
  })
  const turn = workspace.execute({ kind: 'prompt', text: 'Generate.' })
  try {
    const until = (ready: () => boolean) => new Promise<void>(resolve => {
      const check = () => { if (ready()) { stop(); resolve() } }
      const stop = workspace.subscribe(check)
      check()
    })
    const active = () => workspace.projection().active
    const finished = () => !active().running && active().parts.some(p => p.kind === 'assistant-text' && p.text === 'Done.')
    await until(() => Boolean(active().pending) || finished())
    expect(workspace.isRestartRecovery?.()).toBe(false)
    expect(laneApprovalPolicyForOperation(workspace, composer).mode).toBe('direct')
    expect(spendDecisionByPolicy(laneApprovalPolicyForOperation(workspace, composer), undefined)).toEqual({ decided: true })
    expect(sawPending).toBe(false)
    expect(active().pending).toBeUndefined()
    expect(execute).toHaveBeenCalledTimes(1)
    const toolResults = active().parts.filter(p => p.kind === 'tool')
    expect(toolResults).toHaveLength(1)
    expect(toolResults[0]?.kind === 'tool' ? toolResults[0].toolCall.status : '').toBe('completed')
    expect(toolResults[0]?.kind === 'tool' ? laneToolTextOf(toolResults[0].toolCall) : '').toContain('Confirmed.')
    await turn
  } finally {
    stopObserve()
    await workspace.close()
    await turn.catch(() => undefined)
    cleanupTestTemp(projectDir)
  }
})

it('恢复轮不复用或续发已有的会话授权', async () => {
  const gate = createLaneApprovalGate({
    specs: [], hasUserInterface: true, spendPolicy: () => ({ mode: 'direct' }),
    resolveSubject: ({ toolName }) => ({
      forceConfirmation: true,
      subject: { toolName, capabilityId: 'native:bash', effect: 'reversible_write',
        effectClass: 'reversible_local', requiresPlanReview: false, destructiveHint: false },
    }),
  })
  const request = { toolCallId: 'first', toolName: 'bash', args: {} }
  const first = gate.preflight(request, undefined)
  expect(gate.answer('first', 'allow-session')).toBe(true)
  await first
  const forced = gate.preflight({ ...request, toolCallId: 'second', forceConfirmation: true }, undefined)
  expect(gate.pending()).toMatchObject({ toolCallId: 'second', grantable: false })
  expect(gate.answer('second', 'deny')).toBe(true)
  expect(await forced).toMatchObject({ allow: false, decision: 'denied' })
  expect(await gate.preflight({ ...request, toolCallId: 'third' }, undefined)).toMatchObject({ decision: 'auto-granted' })
})
