import { expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { extendedLaneInputs } from '../../tests/setup/extendedLanePorts'
import { desktopT } from '../desktopStrings'
import { createAskUserLaneTools } from './laneAskUserTool'
import { createLaneExtendedDesktopPorts } from './laneExtendedDesktopPorts'
import { modelFacingToolSpecs } from '../shared/agentCapabilities/modelFacingToolRegistry'
import { laneToolMetaOf } from '../shared/agentLane/laneContracts'
import { bindLaneTool, type OpenLaneOptions } from './laneRuntimePort'
import { openLane } from './laneHost.mjs'

it.for([
  { name: 'ask_user', args: { questions: [{ question: '要横屏还是竖屏？' }] }, text: '横屏' },
  { name: 'generate', args: { operationId: 'op-1' }, text: '第二镜改成竖版' },
])('delivers typed input during $name as the pending call’s successful model result', async ({ name, args, text }, { onTestFinished }) => {
  const projectDir = makeTempDir('lane-typed-input-')
  onTestFinished(() => cleanupTestTemp(projectDir))
  const id = 'call-waiting'
  const http = await createHttpFixture([
    { type: 'tool', calls: [{ id, name, arguments: args }] },
    { type: 'text', text: 'Done.' },
  ])
  onTestFinished(http.close)
  const withdrawPresentation = vi.fn(async () => undefined)
  const ports = createLaneExtendedDesktopPorts({
    ...extendedLaneInputs({ projectId: 'project-1', immutableProjectUuid: '00000000-0000-4000-8000-000000000001', projectGeneration: 1 }),
    generation: () => ({
      tryExecute: async () => ({ ok: true, result: { operationId: 'op-1', nextAction: 'await_user' } }),
      withdrawPresentation, readPresentationOutcome: async () => undefined, dispose: vi.fn(),
    }),
    spendCard: { whenCardCloses: () => ({ closed: new Promise<void>(() => {}), settled: Promise.resolve(), dispose: vi.fn() }) },
  })
  onTestFinished(() => ports.dispose())
  const lane = await openLane({
    projectDir, fetch: globalThis.fetch, systemPrompt: 'Use the tool.',
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
    tools: name === 'ask_user' ? createAskUserLaneTools() : ports.tools.filter(tool => tool.name === name),
    toolLifecycle: ports.toolLifecycle,
    approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) },
  })
  onTestFinished(() => lane.close())
  const waiting = new Promise<void>(resolve => {
    const unsubscribe = lane.subscribe(projection => {
      const ready = name === 'ask_user' ? projection.pending?.toolCallId === id : projection.awaitingDecisionToolCallIds?.includes(id)
      if (!ready) return
      unsubscribe()
      resolve()
    })
  })
  const turn = lane.execute({ kind: 'prompt', text: '帮我做一条片子。' })
  await waiting
  await lane.execute({ kind: 'prompt', text })
  await turn

  expect(http.requests).toHaveLength(2)
  const messages = http.requests[1]!.body.messages as { role: string; content: string }[]
  expect(messages.filter(message => message.role === 'tool')).toMatchObject([{
    tool_call_id: id, content: name === 'ask_user' ? text : expect.stringContaining(text),
  }])
  expect(lane.projection().parts.filter(part => part.kind === 'tool')).toMatchObject([
    { toolCall: { toolCallId: id, status: 'completed' } },
  ])
  if (name === 'generate') expect(withdrawPresentation).toHaveBeenCalledExactlyOnceWith('op-1', 'user_wrote')
})

it.for(['stop', 'window', 'pending', 'write', 'film', 'cancelled-elsewhere', 'failed', 'completed', 'late-stop'] as const)(
  'persists the outcome of the actual call across restart and another turn · %s',
  async (scenario, { onTestFinished }) => {
    const projectDir = makeTempDir('lane-stop-receipt-')
    onTestFinished(() => cleanupTestTemp(projectDir))
    const name = scenario === 'film' ? 'take_apart_video'
      : scenario === 'pending' ? 'ask_user' : scenario === 'write' ? 'move_clips' : 'preview_timeline'
    const args = name === 'ask_user' ? { questions: [{ question: '要横屏还是竖屏？' }] }
      : name === 'take_apart_video' ? { nodeId: 'video-1' }
      : name === 'move_clips' ? { moves: [{ clipId: 'clip-1', startFrame: 0 }] } : {}
    const http = await createHttpFixture([
      { type: 'tool', calls: [{ id: 'first', name, arguments: args }] },
      ...(scenario === 'stop' ? [{ type: 'tool' as const, calls: [{ id: 'again', name, arguments: {} }] }] : []),
      { type: 'text', text: 'Done.' },
    ])
    onTestFinished(http.close)
    let running: AbortSignal | undefined
    let stopAtSettlement: (() => void) | undefined
    const tools = name === 'ask_user' ? createAskUserLaneTools() : [
      bindLaneTool(modelFacingToolSpecs('internal').find(tool => tool.name === name)!, async (_, { signal, toolCallId, ifStopped }) => {
        if (scenario === 'film') ifStopped?.(desktopT('agent.takeApartStoppedAt', { shot: 4 }))
        if (toolCallId === 'again' || scenario === 'completed' || scenario === 'late-stop') return { ok: true, text: 'Ten frames.' }
        if (scenario === 'failed') throw new Error('decoder failed')
        if (scenario === 'cancelled-elsewhere') throw new Error('capability_cancelled')
        running = signal
        return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      }),
    ]
    const options: OpenLaneOptions = {
      projectDir, tools, fetch: globalThis.fetch, systemPrompt: 'Use the tool.',
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      ...(name === 'ask_user' ? { approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' as const }) } } : {}),
      toolLifecycle: { prepare: async () => {}, approved: async () => {}, settled: () => stopAtSettlement?.() },
    }
    const lane = await openLane(options)
    onTestFinished(() => lane.close())
    let late: Promise<unknown> | undefined
    if (scenario === 'late-stop') stopAtSettlement = () => { late = lane.execute({ kind: 'abort' }) }
    const turn = lane.execute({ kind: 'prompt', text: 'Check the cut.' })
    if (scenario === 'pending') {
      await vi.waitFor(() => expect(lane.projection().pending?.toolCallId).toBe('first'))
      await lane.execute({ kind: 'abort' })
    } else if (scenario === 'stop' || scenario === 'window' || scenario === 'write' || scenario === 'film') {
      await vi.waitFor(() => expect(running?.aborted).toBe(false))
      if (scenario === 'window') await lane.close()
      else await lane.execute({ kind: 'abort' })
      expect(running?.aborted).toBe(true)
    }
    await turn
    await late
    if (scenario === 'late-stop') expect(late).toBeDefined()
    await lane.close()

    const reopened = await openLane({ ...options, sessionId: lane.sessionId })
    onTestFinished(() => reopened.close())
    const calls = () => reopened.projection().parts.flatMap(part => part.kind === 'tool' ? [part.toolCall] : [])
    const [first] = calls()
    const success = scenario === 'completed' || scenario === 'late-stop'
    expect(first).toMatchObject({ toolCallId: 'first', status: success ? 'completed' : 'failed' })
    const meta = laneToolMetaOf(first!)
    if (scenario === 'stop' || scenario === 'pending') expect(meta).toMatchObject({ stopOutcome: 'stopped' })
    else if (scenario === 'write') expect(meta).toMatchObject({ stopOutcome: 'check', failure: { code: 'capability_receipt_unresolved' } })
    else if (scenario === 'film') expect(meta).toMatchObject({
      stopOutcome: 'check',
      failure: { code: 'capability_receipt_unresolved', creatorSentence: desktopT('agent.takeApartStoppedAt', { shot: 4 }) },
    })
    else expect(meta).not.toHaveProperty('stopOutcome')
    if (scenario === 'cancelled-elsewhere') expect(meta?.failure?.code).toBe('capability_cancelled')
    if (scenario === 'failed') expect(meta?.failure?.code).toBe('tool_execution_failed')
    if (scenario === 'stop') {
      await reopened.execute({ kind: 'prompt', text: 'Check it again.' })
      expect(calls()).toMatchObject([{ toolCallId: 'first' }, { toolCallId: 'again', status: 'completed' }])
      expect(laneToolMetaOf(calls()[0]!)).toMatchObject({ stopOutcome: 'stopped' })
      expect(laneToolMetaOf(calls()[1]!)).not.toHaveProperty('stopOutcome')
    }
  },
)
