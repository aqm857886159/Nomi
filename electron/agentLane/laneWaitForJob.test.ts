import { expect, it, vi } from 'vitest'
import type { RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import { waitForJob } from './laneWaitForJob'

const shots = (...ids: string[]) => ids.map((shotId) => ({ shotId }))
const batch = (running: string[], ready: string[], failed: string[] = []): RuntimeToolDecision =>
  ({ ok: true, result: { batchProgress: { inFlightShots: shots(...running), completedShots: shots(...ready), attentionShots: shots(...failed) } } })

/** 供应商那头按次序走到这几步，走完停在最后一步。 */
function job(steps: RuntimeToolDecision[], options: { wroteAtLook?: number; signal?: AbortSignal } = {}) {
  let looked = 0
  const look = vi.fn(async () => steps[Math.min(looked++, steps.length - 1)]!)
  const outcome = waitForJob({ look, lookEveryMs: 1, signal: options.signal ?? new AbortController().signal,
    userWrote: () => options.wroteAtLook !== undefined && looked >= options.wroteAtLook })
  return { look, outcome }
}

it('还有在跑的就一直等，等到没有在跑的才回来', async () => {
  const world = job([batch(['a', 'b', 'c'], []), batch(['b', 'c'], ['a']), batch([], ['a', 'b', 'c'])])
  expect(await world.outcome).toEqual(batch([], ['a', 'b', 'c']))
  expect(world.look).toHaveBeenCalledTimes(3)
})

it('有一条没出来不卡住：别的出完就回来，哪条没好还在结果里', async () => {
  const world = job([batch(['a', 'b', 'c'], []), batch(['c'], ['a'], ['b']), batch([], ['a', 'c'], ['b'])])
  expect(await world.outcome).toEqual(batch([], ['a', 'c'], ['b']))
})

it('他打了字马上放手，照实说还没出完', async () => {
  const world = job([batch(['a', 'b'], []), batch(['b'], ['a'])], { wroteAtLook: 2 })
  expect(await world.outcome).toMatchObject({ ok: true, result: { waitEnded: 'user_wrote', batchProgress: { inFlightShots: [{ shotId: 'b' }] } } })
  expect(world.look).toHaveBeenCalledTimes(2)
})

it('他按停：不等了，除了看之外什么都没做', async () => {
  const stop = new AbortController()
  const world = job([batch(['a'], [])], { signal: stop.signal })
  stop.abort()
  await expect(world.outcome).rejects.toMatchObject({ name: 'AbortError' })
})

it.each([
  ['还没点过头的草稿', { ok: true, result: { executionState: 'not_started' } }],
  ['导出已经导完', { ok: true, result: { status: 'succeeded' } }],
  ['读不出来', { ok: false, code: 'operation_not_found' }],
] as const)('%s：没有在跑的，不等', async (_name, seen) => {
  const world = job([seen as RuntimeToolDecision])
  expect(await world.outcome).toEqual(seen)
  expect(world.look).toHaveBeenCalledTimes(1)
})

it('导出也一样等到导完', async () => {
  const world = job([{ ok: true, result: { status: 'queued' } }, { ok: true, result: { status: 'encoding' } }, { ok: true, result: { status: 'failed' } }])
  expect(await world.outcome).toEqual({ ok: true, result: { status: 'failed' } })
})
