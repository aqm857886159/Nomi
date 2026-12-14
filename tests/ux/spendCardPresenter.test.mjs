import { afterEach, expect, it, vi } from 'vitest'
import { createPresenter } from './_spendCardWalk.mjs'
import * as support from './agent-runtime-walk-support.mjs'

afterEach(() => vi.restoreAllMocks())

it('a receipt alone cannot release the next spend round', async () => {
  const expectations = []
  const fixture = {
    expectText(spec) {
      const entry = { ...spec, ...Promise.withResolvers() }
      expectations.push(entry)
      return { received: entry.promise, release: () => {} }
    },
  }
  vi.spyOn(support, 'sendCanvas').mockImplementation(async (_win, ask) => {
    expect(expectations[0].match({ messages: [{ role: 'user', content: ask }] })).toBe(true)
    expect(expectations[0].match({ messages: [{ role: 'assistant', content: ask }] })).toBe(false)
    expectations[0].resolve()
    expectations[1].resolve()
  })
  const idle = Promise.withResolvers()
  const waitForIdle = vi.spyOn(support, 'waitForV4TurnIdle').mockReturnValue(idle.promise)
  const panel = { getByText: vi.fn().mockReturnValue('this turn reply') }
  const win = { locator: () => panel }
  const present = createPresenter('TEST_STOP')
  const round = await present({ fixture, report: {} }, win, { shots: () => [{}], waitForCard: false })
  let nextRoundAllowed = false
  const receipt = { body: {} }
  expectations[2].resolve(receipt)
  expect(await round.turnDone.received).toBe(receipt)
  const completed = round.waitForTurnEnd().then(() => { nextRoundAllowed = true })
  await new Promise(resolve => setImmediate(resolve))
  expect(panel.getByText).toHaveBeenCalledWith(expectations[2].reply.text, { exact: true })
  expect(waitForIdle).toHaveBeenCalledWith(win, expect.objectContaining({ panel: support.CANVAS_PANEL, settledBy: 'this turn reply' }))
  expect(nextRoundAllowed).toBe(false)
  idle.resolve()
  await completed
  expect(nextRoundAllowed).toBe(true)
})
