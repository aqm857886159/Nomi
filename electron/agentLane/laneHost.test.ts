import { expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { extendedLaneInputs } from '../../tests/setup/extendedLanePorts'
import { createAskUserLaneTools } from './laneAskUserTool'
import { createLaneExtendedDesktopPorts } from './laneExtendedDesktopPorts'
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
