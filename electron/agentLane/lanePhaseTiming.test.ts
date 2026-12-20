import { describe, expect, it } from 'vitest'
import {
  computeIntervalUnionMs, computePeakConcurrency, createLanePhaseTiming, summarizeBatchTiming,
  validateLaneTimingCompleteness, type LaneCallTiming, type LaneTurnTiming,
} from './lanePhaseTiming.mjs'
import { parseLaneCommand } from './laneCommandCodec'
import { rendererRequestObservation } from '../capabilityCore/rendererRequestObservation'

const span = (startedAt: number, endedAt: number) => ({ startedAt, endedAt, durationMs: endedAt - startedAt })
function call(toolCallId: string, start: number): LaneCallTiming {
  return {
    runId: 'run', turnIndex: 0, batchIndex: 0, toolCallId, toolName: 'read_script', resourceVersion: null,
    blocked: false, prepare: span(start - 2, start - 1),
    approval: { ...span(start - 1, start), waitedForUser: false, decidedAt: null },
    execute: span(start, start + 5), finalize: span(start + 5, start + 6),
    port: { calls: 1, durationMs: 2, ipcRoundtrips: 1 },
    visible: { publishedAt: start + 7, ackedAt: start + 10, durationMs: 3 },
  }
}

it('sweeps unordered nested, adjacent and empty intervals with half-open boundaries', () => {
  const adjacent = [{ start: 5, end: 7 }, { start: 0, end: 5 }, { start: 4, end: 4 }]
  expect(computePeakConcurrency(adjacent)).toBe(1)
  expect(computeIntervalUnionMs(adjacent)).toBe(7)
  const nested = [...adjacent, { start: 1, end: 3 }, { start: 6, end: 9 }]
  expect(computeIntervalUnionMs(nested)).toBe(9)
  expect(computePeakConcurrency(nested)).toBe(2)
  expect(computePeakConcurrency([])).toBe(0)
  expect(computeIntervalUnionMs([])).toBe(0)
  expect(summarizeBatchTiming(0, [call('a', 10), call('b', 20)])).toEqual({
    batchIndex: 0, toolCallIds: ['a', 'b'], executeUnionMs: 10, totalSpanUnionMs: 16,
    criticalPathMs: 18, criticalToolCallId: 'b', peakExecuteConcurrency: 1,
  })
  expect(summarizeBatchTiming(0, [call('a', 10), call('b', 13)])).toMatchObject({
    executeUnionMs: 8, totalSpanUnionMs: 11, criticalPathMs: 11, peakExecuteConcurrency: 2,
  })
})

function fixture() {
  const calls = [call('a', 10)]
  const timing: LaneTurnTiming = {
    runId: 'run', turnId: 'turn', turnIndex: 0,
    queue: { submittedAt: 1, runStartedAt: 2, durationMs: 1 },
    model: [{ ...span(2, 7), firstTokenAt: 3, ttftMs: 1 }],
    calls, batches: [summarizeBatchTiming(0, calls)], visible: { publishedAt: 21, ackedAt: 23, durationMs: 2 },
  }
  return { timing, unattributedFailureCount: 0, tools: [{ toolCallId: 'a', failed: false }] }
}
const validate = (input: ReturnType<typeof fixture>) => validateLaneTimingCompleteness(input,
  { requireDesktopPhases: true, expectedRendererTools: new Set(['read_script']) })

describe('desktop completeness', () => {
  const input = fixture().timing
  const fields = (prefix: string, record: object) => Object.keys(record).map(key => prefix + '.' + key)
  const first = input.calls[0]!
  const required = [
    'timing', 'unattributedFailureCount', ...fields('timing', input), ...fields('timing.queue', input.queue),
    ...fields('timing.visible', input.visible!), ...fields('timing.model.0', input.model[0]!),
    ...fields('timing.calls.0', first), ...fields('timing.batches.0', input.batches[0]!),
    ...(['prepare', 'approval', 'execute', 'finalize', 'port', 'visible'] as const)
      .flatMap(key => fields('timing.calls.0.' + key, first[key]!)),
  ]
  it('accepts a complete desktop turn', () => expect(validate(fixture())).toEqual({ ok: true, errors: [] }))
  it('allows null approval only for a call blocked before approval', () => {
    const data = fixture()
    const c = data.timing.calls[0]!
    c.approval = null
    expect(validate(data).errors).toContain('a.approval')
    c.blocked = true
    c.execute = null
    c.port = null
    data.tools[0]!.failed = true
    data.timing.batches = [summarizeBatchTiming(0, [c])]
    expect(validateLaneTimingCompleteness(data)).toEqual({ ok: true, errors: [] })
    c.approval = { ...span(9, 10), waitedForUser: true, decidedAt: 0 }
    expect(validateLaneTimingCompleteness(data).errors).toContain('a.decision')
    c.approval = { ...span(8, 10), waitedForUser: false, decidedAt: null }
    expect(validateLaneTimingCompleteness(data).errors).toContain('a.order')
    c.approval = null
    c.finalize = span(8, 16)
    expect(validateLaneTimingCompleteness(data).errors).toContain('a.order')
  })
  it.each(['model', 'visible', 'queue'] as const)('rejects epoch zero in %s, but accepts a positive same-tick interval', field => {
    const data = fixture()
    const sameTick = (at: number) => {
      if (field === 'model') data.timing.model = [{ ...span(at, at), firstTokenAt: at, ttftMs: 0 }]
      if (field === 'visible') data.timing.visible = { publishedAt: at, ackedAt: at, durationMs: 0 }
      if (field === 'queue') data.timing.queue = { submittedAt: at, runStartedAt: at, durationMs: 0 }
      return validate(data)
    }
    expect(sameTick(0)).toEqual({ ok: false, errors: field === 'model' ? ['model', 'model.ttftMs'] : [field] })
    expect(sameTick(2)).toEqual({ ok: true, errors: [] })
  })
  it('requires a positive run start even without a submission', () => {
    const data = fixture()
    data.timing.queue = { submittedAt: null, runStartedAt: 0, durationMs: null }
    expect(validateLaneTimingCompleteness(data).errors).toContain('queue')
  })
  it.each(required)('rejects deletion of %s', path => {
    const data = fixture()
    const keys = path.split('.')
    const key = keys.pop()!
    const target = keys.reduce<Record<string, unknown>>((record, part) => record[part] as Record<string, unknown>, data)
    expect(Reflect.deleteProperty(target, key)).toBe(true)
    expect(validate(data).ok).toBe(false)
  })
  it('rejects missing observations, negative intervals, placeholders and unattributed failures', () => {
    for (const corrupt of [
      { execute: null }, { port: null }, { visible: null }, { approval: null }, { prepare: null }, { finalize: null },
      { execute: { startedAt: null, endedAt: null, durationMs: 0 } },
      { port: { ...first.port, durationMs: 0 } }, { prepare: span(2, 1) }, { blocked: true, execute: null },
    ]) {
      const data = fixture()
      Object.assign(data.timing.calls[0]!, corrupt)
      expect(validate(data).ok).toBe(false)
    }
    const data = fixture()
    data.timing.queue = { submittedAt: null, runStartedAt: 2, durationMs: 0 }
    expect(validateLaneTimingCompleteness(data).ok).toBe(false)
    expect(validate({ ...fixture(), unattributedFailureCount: 1 }).ok).toBe(false)
  })
})

it('routes simultaneous port responses and out-of-order frame receipts by identity', async () => {
  const phase = createLanePhaseTiming('r', true)
  phase.startTurn('t', 12, 10)
  phase.request()
  phase.delta()
  phase.assistant(true)
  for (const id of ['a', 'b']) phase.prepare(id, 'read_script')
  await Promise.all(['a', 'b'].map((id, i) => phase.execute(id, async () => {
    await Promise.resolve()
    rendererRequestObservation.getStore()!(i + 1, { revision: i })
    return { details: {} }
  })))
  const a = phase.publish('a')!
  const b = phase.publish('b')!
  phase.ack(b.seq)
  phase.ack(a.seq)
  const [turn] = (await phase.finish()).turns
  expect(turn!.calls.map(c => [c.resourceVersion, c.port?.durationMs, c.visible?.publishedAt]))
    .toEqual([['0', 1, a.publishedAtEpochMs], ['1', 2, b.publishedAtEpochMs]])
})

it.each(['prompt', 'steer', 'follow-up'])('checks submission clocks for %s', kind => {
  const message = { kind, text: 'test' }
  for (const submittedAt of [-1, NaN, Infinity, '1']) expect(() => parseLaneCommand({ ...message, submittedAt })).toThrow()
  for (const submittedAt of [0, Date.now() + 60_000]) expect(parseLaneCommand({ ...message, submittedAt })).toEqual(message)
  const fresh = { ...message, submittedAt: Date.now() }
  expect(parseLaneCommand(fresh)).toEqual(fresh)
})
