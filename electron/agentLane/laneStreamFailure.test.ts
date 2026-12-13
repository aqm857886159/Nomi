import { createModels, normalizeContext, type Models } from '@earendil-works/pi-ai'
import { expect, it, vi } from 'vitest'
import { createNomiProvider, createNomiModelDescriptor } from './laneModelProvider.mts'
import { createLaneStreamFn } from './laneProviderGuard.mts'
import type { OpenLaneOptions } from './laneRuntimePort'

function brokenStream(stage: string = 'iterator') {
  if (stage === 'start') throw new Error('broken start')
  return {
    [Symbol.asyncIterator]: () => ({
      async next() {
        if (stage === 'iterator') throw new Error('broken iterator')
        return { done: true, value: undefined }
      },
    }),
    result: async () => { throw new Error('broken result') },
  }
}
const native = vi.hoisted(() => vi.fn())
vi.mock('@earendil-works/pi-ai/api/openai-completions.lazy', () => ({
  openAICompletionsApi: () => ({ streamSimple: native, stream: native }),
}))
const config = { kind: 'openai-compatible', providerId: 'fixture', modelId: 'chat', baseURL: 'https://fixture.invalid/v1', authType: 'none' } as const

it.each([true, false])('emits the guard terminal event and matching result on iterator failure, aborted=%s', async aborted => {
  const controller = new AbortController()
  if (aborted) controller.abort()
  const streamFn = createLaneStreamFn({ streamSimple: () => brokenStream() } as unknown as Models, {} as OpenLaneOptions)
  const stream = await streamFn(createNomiModelDescriptor(config), normalizeContext({ messages: [] }), { signal: controller.signal })
  const events = []
  for await (const event of stream) events.push(event)
  const result = await stream.result()
  const reason = aborted ? 'aborted' : 'error'
  expect(result).toMatchObject({ stopReason: reason, errorMessage: 'broken iterator' })
  expect(events).toEqual([{ type: 'error', reason, error: result }])
})

it.each(['start', 'iterator', 'result'])('settles a throwing native %s as one error before the lane guard', async stage => {
  native.mockImplementationOnce(() => brokenStream(stage))
  const { model, provider, credentials } = await createNomiProvider(config, globalThis.fetch)
  const models = createModels({ credentials })
  models.setProvider(provider)
  const stream = models.streamSimple(model, { messages: [] })
  const events = []
  for await (const event of stream) events.push(event)
  const result = await stream.result()
  expect(result).toMatchObject({ stopReason: 'error', errorMessage: 'broken ' + stage, model: 'chat', provider: 'fixture', usage: { totalTokens: 0 } })
  expect(events).toEqual([{ type: 'error', reason: 'error', error: result }])
})
