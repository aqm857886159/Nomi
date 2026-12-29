import { afterEach, expect, it, vi } from 'vitest'
import { createPresenter } from './_spendCardWalk.mjs'
import * as support from './agent-runtime-walk-support.mjs'

afterEach(() => vi.restoreAllMocks())

it.each([false, true])('a receipt alone cannot release the next spend round (mixed settings %s)', async mixed => {
  const expectations = []
  const writes = []
  const accept = (index, id, summary) => {
    const body = { messages: [{ role: 'tool', tool_call_id: id, content: summary }] }
    expect(expectations[index].match(body)).toBe(true)
    expectations[index].resolve({ body })
  }
  const fixture = {
    expectText(spec) {
      const entry = { ...spec, ...Promise.withResolvers() }
      expectations.push(entry)
      return { received: entry.promise, release: tool => {
        writes.push(tool)
        if (tool.name === 'update_shots') accept(2, tool.id, 'Landed draft summary operationId=op-test')
      } }
    },
  }
  vi.spyOn(support, 'sendCanvas').mockImplementation(async (_win, ask) => {
    expect(expectations[0].match({ messages: [{ role: 'user', content: ask }] })).toBe(true)
    expect(expectations[0].match({ messages: [{ role: 'assistant', content: ask }] })).toBe(false)
    expectations[0].resolve()
    expect(expectations[0].reply.name).toBe('add_shots')
    accept(1, expectations[0].reply.id, [
      'Landed draft summary operationId=op-test',
      '- Shot 1 "A" (shotId=host-A, nodeId=node-A): model=image',
      '- Shot 2 "B" (shotId=host-B, nodeId=node-B): model=image',
    ].join('\n'))
  })
  const idle = Promise.withResolvers()
  const waitForIdle = vi.spyOn(support, 'waitForV4TurnIdle').mockReturnValue(idle.promise)
  const panel = { getByText: vi.fn().mockReturnValue('this turn reply') }
  const win = { locator: () => panel }
  const present = createPresenter('TEST_STOP')
  const round = await present({ fixture, report: {} }, win, {
    shots: () => [{ prompt: 'A' }, { prompt: 'B' }], waitForCard: false, aspectRatio: '9:16',
    revise: mixed ? ids => [{ shotId: ids[1], aspectRatio: '16:9' }] : undefined,
  })
  expect(expectations[0].reply.args).toMatchObject({ media: 'image', aspectRatio: '9:16', shots: [{ prompt: 'A' }, { prompt: 'B' }] })
  expect(writes.map(write => write.name)).toEqual(mixed ? ['update_shots', 'generate'] : ['generate'])
  if (mixed) expect(writes[0].args).toEqual({ operationId: 'op-test', items: [{ shotId: 'host-B', aspectRatio: '16:9' }] })
  expect(writes.at(-1).args).toEqual({ operationId: 'op-test' })
  let nextRoundAllowed = false
  const receipt = { body: {} }
  expectations.at(-1).resolve(receipt)
  expect(await round.turnDone.received).toBe(receipt)
  const completed = round.waitForTurnEnd().then(() => { nextRoundAllowed = true })
  await new Promise(resolve => setImmediate(resolve))
  expect(panel.getByText).toHaveBeenCalledWith(expectations.at(-1).reply.text, { exact: true })
  expect(waitForIdle).toHaveBeenCalledWith(win, expect.objectContaining({ panel: support.CANVAS_PANEL, settledBy: 'this turn reply' }))
  expect(nextRoundAllowed).toBe(false)
  idle.resolve()
  await completed
  expect(nextRoundAllowed).toBe(true)
})
