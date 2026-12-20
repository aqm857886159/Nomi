import { describe, expect, it } from 'vitest'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { LaneEntry, LaneOperationSnapshot, LaneRunOutcome, LaneSnapshot } from './laneSnapshotTypes'
import { projectLaneActivity } from './laneActivity'

// 每个快照形状都对着 laneHostDrive.mts 的真实写入点：
// streamingMessage 在 message_start / message_update 写、message_end 清；runningTools 在审批放行后写、
// tool_execution_end 摘；retry 在退避睡眠前写、醒来清；lastRun 在 driveOperation 的 finally 写。
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
const STARTED = 1_000_000

function assistant(content: AssistantMessage['content'], stopReason: AssistantMessage['stopReason'] = 'stop'): AssistantMessage {
  return { role: 'assistant', content, api: 'openai-completions', provider: 'fixture', model: 'fixture', usage, stopReason, timestamp: 1 }
}
const userEntry: LaneEntry = { type: 'message', id: 'u1', parentId: null, seq: 1, timestamp: 1,
  message: { role: 'user', content: '改第三镜', timestamp: 1 } }
const callEntry: LaneEntry = { type: 'message', id: 'a1', parentId: 'u1', seq: 2, timestamp: 2,
  message: assistant([{ type: 'toolCall', id: 'c1', name: 'read_script', arguments: {} }], 'toolUse') }
const resultEntry: LaneEntry = { type: 'message', id: 'r1', parentId: 'a1', seq: 3, timestamp: 3,
  message: { role: 'toolResult', toolCallId: 'c1', toolName: 'read_script', content: [{ type: 'text', text: 'ok' }], isError: false, timestamp: 3 } }

function lane(transcript: readonly LaneEntry[], operation: LaneOperationSnapshot | null, lastRun?: LaneRunOutcome): LaneSnapshot {
  return {
    lane: 'main', tipId: transcript.at(-1)?.id ?? null, transcript, operation, queues: [], faulted: false,
    configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
    stats: { messageCount: transcript.length, usage },
    ...(lastRun ? { lastRun } : {}),
  }
}
const open = (extra: Partial<LaneOperationSnapshot> = {}): LaneOperationSnapshot => ({ id: 'run', kind: 'run', startedAt: STARTED, status: 'open', ...extra })

describe('projectLaneActivity', () => {
  it('walks one real turn: think → tool → synthesizing → think → reply, all on the run clock', () => {
    const steps = [
      lane([userEntry], open()),
      lane([userEntry], open({ streamingMessage: assistant([{ type: 'thinking', thinking: '先读文稿' }]) })),
      lane([userEntry], open({ streamingMessage: assistant([{ type: 'toolCall', id: 'c1', name: 'read_script', arguments: { shot: 3 } }]) })),
      lane([userEntry, callEntry], open({ runningTools: [{ toolCallId: 'c1', toolName: 'read_script', args: { shot: 3 } }] })),
      lane([userEntry, callEntry, resultEntry], open()),
      lane([userEntry, callEntry, resultEntry], open({ streamingMessage: assistant([]) })),
      lane([userEntry, callEntry, resultEntry], open({ streamingMessage: assistant([{ type: 'text', text: '改好了' }]) })),
    ].map((snapshot) => projectLaneActivity(snapshot, false))
    expect(steps.map((step) => step.kind)).toEqual(['thinking', 'thinking', 'tool', 'tool', 'synthesizing', 'thinking', 'streaming'])
    expect(steps[2]).toMatchObject({ toolName: 'read_script', args: { shot: 3 } })
    expect(steps.every((step) => 'startedAt' in step && step.startedAt === STARTED)).toBe(true)
  })

  it('a whitespace-only text chunk is still thinking, not an empty "replying"', () => {
    const activity = projectLaneActivity(lane([userEntry], open({ streamingMessage: assistant([{ type: 'text', text: '\n ' }]) })), false)
    expect(activity.kind).toBe('thinking')
  })

  it('retrying wins over everything live and carries the three numbers as-is', () => {
    const activity = projectLaneActivity(lane([userEntry], open({ retry: { attempt: 2, maxAttempts: 4, nextAttemptAt: STARTED + 2000 } })), false)
    expect(activity).toEqual({ kind: 'retrying', startedAt: STARTED, attempt: 2, maxAttempts: 4, nextAttemptAt: STARTED + 2000 })
  })

  it('an open Ask / Spend card is awaiting-user, never "still thinking" under the card', () => {
    const running = lane([userEntry, callEntry], open({ runningTools: [{ toolCallId: 'c1', toolName: 'generate', args: {} }] }))
    expect(projectLaneActivity(running, true)).toEqual({ kind: 'awaiting-user' })
    expect(projectLaneActivity(lane([userEntry], null), true)).toEqual({ kind: 'awaiting-user' })
  })

  it('a finished turn is idle; a stop seen live freezes its elapsed time and offers continue only after prose', () => {
    const done = { type: 'message', id: 'a2', parentId: 'r1', seq: 4, timestamp: 4, message: assistant([{ type: 'text', text: '改好了' }]) } as const
    expect(projectLaneActivity(lane([userEntry, done], null, { startedAt: STARTED, endedAt: STARTED + 9000, status: 'completed' }), false)).toEqual({ kind: 'idle' })

    const half = { type: 'message', id: 'a3', parentId: 'u1', seq: 2, timestamp: 2, message: assistant([{ type: 'text', text: '先把第三' }], 'aborted') } as const
    expect(projectLaneActivity(lane([userEntry, half], null, { startedAt: STARTED, endedAt: STARTED + 42_400, status: 'aborted' }), false))
      .toEqual({ kind: 'stopped', elapsedMs: 42_400, continuationEntryId: 'a3' })

    const mute = { type: 'message', id: 'a4', parentId: 'u1', seq: 2, timestamp: 2, message: assistant([], 'aborted') } as const
    expect(projectLaneActivity(lane([userEntry, mute], null, { startedAt: STARTED, endedAt: STARTED + 3000, status: 'aborted' }), false))
      .toEqual({ kind: 'stopped', elapsedMs: 3000 })
  })

  it('a stop during a tool (transcript ends on a cancelled result) is still stopped', () => {
    expect(projectLaneActivity(lane([userEntry, callEntry, resultEntry], null, { startedAt: STARTED, endedAt: STARTED + 5000, status: 'aborted' }), false))
      .toEqual({ kind: 'stopped', elapsedMs: 5000 })
  })

  it('a reopened project shows the stop without inventing a duration', () => {
    const half = { type: 'message', id: 'a3', parentId: 'u1', seq: 2, timestamp: 2, message: assistant([{ type: 'text', text: '先把第三' }], 'aborted') } as const
    expect(projectLaneActivity(lane([userEntry, half], null), false)).toEqual({ kind: 'stopped', continuationEntryId: 'a3' })
  })

  it('a failed turn is not a stop', () => {
    const failed = { type: 'message', id: 'a5', parentId: 'u1', seq: 2, timestamp: 2, message: { ...assistant([], 'error'), errorMessage: 'boom' } } as const
    expect(projectLaneActivity(lane([userEntry, failed], null, { startedAt: STARTED, endedAt: STARTED + 1000, status: 'failed' }), false)).toEqual({ kind: 'idle' })
  })
})
