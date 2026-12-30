import { expect, it, vi } from 'vitest'
import type { TakeApartVideoState } from '../shared/agentCapabilities/takeApartVideo'
import { desktopT } from '../desktopStrings'
import { createTakeApartLaneTools } from './laneTakeApart'

const table = { tableNodeId: 'table-1', shots: 0, unreadShots: 0 }

/** 渲染端按次序答这几句，答完停在最后一句。 */
function film(states: TakeApartVideoState[], readingSliceMs = 60_000) {
  let next = 0
  const request = vi.fn(async (_op: string, _data: { action: string; nodeId: string }, _timeout?: number) => states[Math.min(next++, states.length - 1)])
  const lane = createTakeApartLaneTools('project-1', { request: request as never, lookEveryMs: 1, readingSliceMs })
  const actions = () => request.mock.calls.map(([, data]) => data.action)
  const run = async (signal = new AbortController().signal, tells: { onProgress?: (note: string) => void; ifStopped?: (sentence: string) => void } = {}) => {
    await lane.prepare('call-1', { nodeId: 'film-1' }, signal)
    return lane.tools[0]!.execute({ nodeId: 'film-1' }, { toolCallId: 'call-1', signal, ...tells } as never)
  }
  return { lane, actions, run }
}

it('一次调用只起一次拆解，一直陪到读完，再叫它去读那张表', async () => {
  const world = film([
    { ...table, status: 'running' }, { ...table, status: 'running' },
    { ...table, status: 'running', phase: 1, detail: '读到第 1 镜，共 9 镜' },
    // 上一句在准备那一段就看到了；从这里起是陪着读的那一段。
    { ...table, status: 'running', phase: 1, detail: '读到第 2 镜，共 9 镜' }, { ...table, status: 'running', phase: 1, detail: '读到第 8 镜，共 9 镜' },
    { ...table, status: 'ready', shots: 9, unreadShots: 1 },
  ])
  const onProgress = vi.fn()
  const outcome = await world.run(undefined, { onProgress })
  expect(onProgress.mock.calls.map(([note]) => note), '读到第几镜，写在对话里那一行上').toEqual(['读到第 2 镜，共 9 镜', '读到第 8 镜，共 9 镜'])
  expect(outcome).toMatchObject({ ok: true, text: expect.stringMatching(/9 shots.*table-1.*1 of them could not be read.*look_at_canvas/s) })
  expect(world.actions().filter((action) => action === 'start')).toHaveLength(1)
})

it('长片一次陪不完：到点交回读到第几镜，不当成没做成', async () => {
  const world = film([{ ...table, status: 'running', phase: 1, detail: '读到第 12 镜，共 60 镜' }], 0)
  expect(await world.run()).toMatchObject({ ok: true, text: expect.stringMatching(/第 12 镜，共 60 镜.*again with the same nodeId/s) })
})

it.each([
  ['他没点头', { ...table, status: 'failed', detail: '你没有确认这次拆解' }, /你没有确认这次拆解/],
  ['中途停了', { ...table, status: 'cancelled' }, /stopped before it finished.*already read are kept/],
] as const)('%s：交回原因，不自己再来一次', async (_name, state, reason) => {
  const world = film([{ ...table, status: 'running' }, state])
  expect(await world.run()).toMatchObject({ ok: false, failure: { message: expect.stringMatching(reason) } })
  expect(world.actions().filter((action) => action === 'start')).toHaveLength(1)
})

it('他按了停：拆解跟着停下，并且说得出会从第几镜续上', async () => {
  const world = film([{ ...table, status: 'running' }, { ...table, status: 'running', phase: 1 }, { ...table, status: 'running', phase: 1 }, { ...table, status: 'running', phase: 1, nextShot: 4 }])
  const stop = new AbortController()
  const ifStopped = vi.fn()
  const run = world.run(stop.signal, { ifStopped })
  await vi.waitFor(() => expect(ifStopped).toHaveBeenLastCalledWith(desktopT('agent.takeApartStoppedAt', { shot: 4 })))
  expect(ifStopped).toHaveBeenCalledWith(desktopT('agent.takeApartStopped'))
  stop.abort(new Error('stopped by the user'))
  await expect(run).rejects.toThrow('stopped by the user')
  expect(world.actions().at(-1)).toBe('stop')
})
