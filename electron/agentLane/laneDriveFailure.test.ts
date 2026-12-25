import { afterEach, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { openLane } from './laneHost.mts'
import { maybeCompactLaneSession } from './laneContextBudget.mts'
import { replayInterruptedToolCalls } from './laneHostRecovery.mts'
import { createLaneHostDrive } from './laneHostDrive.mts'
import { createLaneRepeatedFailureTracker } from './laneRepeatedFailure.mjs'
import { createLaneTurnBudget } from './laneTurnBudget.mjs'
import type { OpenLaneOptions } from './laneRuntimePort'

vi.mock('./laneContextBudget.mjs', async load => ({
  ...await load<typeof import('./laneContextBudget.mjs')>(), maybeCompactLaneSession: vi.fn(),
}))
vi.mock('./laneHostRecovery.mjs', async load => ({
  ...await load<typeof import('./laneHostRecovery.mjs')>(), replayInterruptedToolCalls: vi.fn(),
}))
const compact = vi.mocked(maybeCompactLaneSession)
afterEach(() => { vi.clearAllMocks() })

function options(): OpenLaneOptions {
  return {
    projectDir: makeTempDir('nomi-drive-failure-'), systemPrompt: 'ready', tools: [],
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: 'https://fixture.invalid/v1', authType: 'none' },
    fetch: async () => new Response('data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"ready"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } }),
  }
}

it('continues the live request and next turn after pre/post compaction failures', async () => {
  compact.mockRejectedValue(new Error('summary unavailable'))
  const projections: string[][] = []
  const lane = await openLane({ ...options(), input: {
    capture: () => ({ approvalPolicy: { mode: 'request' } }),
    activate: vi.fn(),
    resetPdfStash: () => { projections.push([]) },
    providerContent: async message => {
      projections[projections.length - 1].push(message.content)
      return message.content
    },
    rewritePayload: payload => payload,
  } })
  try {
    for (const text of ['first', 'next']) await lane.execute({ kind: 'prompt', text })
    expect(projections).toEqual([['first'], ['first', 'next']])
    expect(compact.mock.calls.length).toBeGreaterThanOrEqual(4)
    expect(compact.mock.calls.every(([call]) => !call.force)).toBe(true)
    expect(lane.projection().parts.filter(p => p.kind === 'assistant-text' && p.text === 'ready')).toHaveLength(2)
    expect(lane.projection().running).toBe(false)
  } finally { await lane.close() }
})

it('persists a drive exception as a concrete failed turn and accepts the next prompt', async () => {
  const config = options()
  compact.mockResolvedValue(false)
  let broken = false
  const lane = await openLane({ ...config, systemPrompt: () => {
    if (broken) throw new Error('request context failed')
    return 'ready'
  } })
  try {
    broken = true
    await lane.execute({ kind: 'prompt', text: 'first' })
    expect(lane.projection().parts).toContainEqual(expect.objectContaining({ kind: 'error', text: 'request context failed' }))
    broken = false
    await lane.execute({ kind: 'prompt', text: 'second' })
    expect(lane.projection().parts).toContainEqual(expect.objectContaining({ kind: 'assistant-text', text: 'ready' }))
  } finally { await lane.close() }
  const reopened = await openLane(config)
  try {
    expect(reopened.projection().parts).toContainEqual(expect.objectContaining({ kind: 'error', text: 'request context failed' }))
  } finally { await reopened.close() }
})

it('does not let late recovery settlement clear a newer active drive', async () => {
  let finish!: () => void, release!: () => void
  const recovery = new Promise<void>(resolve => { finish = resolve })
  const waiting = new Promise<boolean>(resolve => { release = () => resolve(false) })
  vi.mocked(replayInterruptedToolCalls).mockReturnValueOnce(recovery)
  compact.mockReturnValueOnce(waiting)
  const drive = createLaneHostDrive({
    options: options(), executableTools: () => [], getThinkingLevel: () => 'off',
    session: { buildSessionContext: () => ({ messages: [] }), getTipId: () => null },
    turn: createLaneTurnBudget(createLaneRepeatedFailureTracker(), undefined), registeredToolNames: new Set(['read_script']),
    trace: { onRunStart: vi.fn(), onRunEnd: vi.fn() }, isClosed: () => false, publish: vi.fn(),
    flushDeferredNotes: vi.fn(), interrupted: { unpairedCalls: [{ name: 'read_script' }], assistantMessage: {} },
  } as unknown as Parameters<typeof createLaneHostDrive>[0])
  const current = drive.startDrive([], null)
  finish()
  await recovery
  try { expect(drive.hasActiveDrive()).toBe(true) }
  finally {
    drive.abortLiveOperation()
    release()
    await current
    drive.stopSubscription()
  }
  expect(drive.hasActiveDrive()).toBe(false)
})
