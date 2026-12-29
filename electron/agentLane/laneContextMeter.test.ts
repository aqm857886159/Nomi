// 目标：圈上的数是真的，到线整理不早也不晚。供应商报过的数为准，之后长出来的按字数接着估；
// 没量过就说没量过，不画 0；什么算装满，跟着他选的来。
import { describe, expect, it, onTestFinished } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import type { LaneTidyAt } from '../shared/agentLane/laneContracts'
import type { NomiModelConfig } from '../shared/agentLane/laneModelConfig'
import { createLaneContextMeter, estimateTextTokens, laneContextLimits } from './laneContextMeter.mts'
import { openLaneSession } from './laneSession.mjs'

const PRICE = { inputPerMTokUsd: 1, outputPerMTokUsd: 10 }
const usage = (input: number, output = 5, cacheRead = 0) => ({
  input, output, cacheRead, cacheWrite: 0, totalTokens: input + output + cacheRead,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
})

async function measured({ window = 100_000 as number | 'unknown', tidyAt = 80 as LaneTidyAt, config = {} as Partial<NomiModelConfig> } = {}) {
  const projectDir = makeTempDir('nomi-meter-')
  const { session, release } = await openLaneSession({ projectDir })
  onTestFinished(async () => { await release(); cleanupTestTemp(projectDir) })
  let choice = tidyAt
  const meter = createLaneContextMeter({
    session, tidyAt: () => choice, model: () => ({ contextWindow: 128_000 }),
    config: () => ({ kind: 'openai-compatible', providerId: 'f', modelId: 'm', baseURL: 'http://f', authType: 'none',
      ...(window === 'unknown' ? {} : { contextWindow: window }), ...config }) as NomiModelConfig,
    isContextOverflow: ({ errorMessage }) => errorMessage === 'too long',
  })
  const user = (content: string) => session.appendMessage({ role: 'user', content, timestamp: 0 })
  const reply = (text: string, extra: Record<string, unknown> = {}) => session.appendMessage({
    role: 'assistant', content: [{ type: 'text', text }], api: 'openai-completions', provider: 'f', model: 'm',
    usage: usage(0, 0), stopReason: 'stop', timestamp: 0, ...extra,
  } as unknown as AgentMessage)
  const used = () => {
    const { tokens } = meter.usage()
    return tokens.state === 'known' ? tokens.value : tokens.state
  }
  return { session, meter, user, reply, used, choose: (at: LaneTidyAt) => { choice = at } }
}

const line = (text: string, times: number) => text.repeat(times)

describe('现在占了多少', () => {
  it('还没聊过没有数，聊过一轮才有；没答成的那次不算聊过', async () => {
    const { user, reply, used } = await measured()
    expect(used()).toBe('unknown')
    await user('你好')
    await reply('', { stopReason: 'error', errorMessage: 'boom' })
    expect(used()).toBe('unknown')
    await reply('你好', { usage: usage(9_000) })
    expect(used()).toBeGreaterThan(9_000)
  })

  it('以供应商报的为准（含缓存那份），之后长出来的接着估', async () => {
    const { user, reply, used } = await measured()
    await user('你好')
    await reply('你好', { usage: usage(2_000, 5, 7_000) })
    const answered = used() as number
    expect(answered).toBeGreaterThanOrEqual(9_000)
    expect(answered).toBeLessThan(9_020)
    await user(line('清晨的旧城街口。', 1_000))
    const grown = (used() as number) - answered
    // 8,000 个中文字：pi 的数法只算 2,000。
    expect(grown).toBeGreaterThan(8_000)
    expect(grown).toBeLessThan(11_500)
  })

  it('叫停、失败的那条没报数：上一次量到的还在，不归零', async () => {
    const { user, reply, used } = await measured()
    await user('你好')
    await reply('你好', { usage: usage(9_000) })
    const before = used() as number
    await user('再来')
    await reply('说到一半', { stopReason: 'aborted' })
    expect(used()).toBeGreaterThanOrEqual(before)
    await reply('', { stopReason: 'error', errorMessage: 'boom' })
    expect(used()).toBeGreaterThanOrEqual(before)
  })

  it('这个模型一个字算得比估的多，就按它的来', async () => {
    const { user, reply, meter } = await measured()
    await user('一')
    await reply('一', { usage: usage(1_000) })
    const script = line('清晨的旧城街口。', 1_000)
    await user(script)
    await reply('看完了', { usage: usage(1_000 + Math.round(estimateTextTokens(script) * 1.3)) })
    expect(meter.read().scale).toBeCloseTo(1.3, 1)
    // 比例不许被带偏太远：多出来的算进每次都带的那些。
    await user('换了一批工具')
    await reply('好', { usage: usage(60_000) })
    expect(meter.read().scale).toBe(1.4)
    expect(meter.read().head).toBeGreaterThan(40_000)
  })

  it('供应商从来不报数：系统提示和工具表也算进去，写成约数', async () => {
    const { session, user, reply, meter } = await measured()
    await session.appendMessage({ role: 'system', content: line('规则。', 5_000), timestamp: 0 } as unknown as AgentMessage)
    await user('你好')
    await reply('你好')
    expect(meter.usage()).toMatchObject({ estimated: true, tokens: { state: 'known' } })
    expect(meter.read().head).toBeGreaterThan(15_000)
  })

  it('刚整理完是约数，下一次回完话就是准的', async () => {
    const { session, user, reply, meter, used } = await measured()
    await user(line('旧话。', 5_000))
    await reply('好', { usage: usage(30_000) })
    const recent = await user('最近这句')
    const before = used() as number
    await session.appendCompaction('要点', recent, before)
    expect(meter.usage().estimated).toBe(true)
    expect(used()).toBeLessThan(before / 2)
    await reply('好', { usage: usage(12_000) })
    expect(meter.usage().estimated).toBeUndefined()
    expect(used()).toBeLessThan(12_020)
  })

  it('三类加起来就是总数；工具读回来的算片子资料', async () => {
    const { session, user, reply, meter } = await measured()
    await user('看看剧本')
    await session.appendMessage({ role: 'assistant', content: [{ type: 'toolCall', id: 'c', name: 'read_script', arguments: {} }], usage: usage(5_000), stopReason: 'toolUse', timestamp: 0 } as unknown as AgentMessage)
    await session.appendMessage({ role: 'toolResult', toolCallId: 'c', toolName: 'read_script', content: [{ type: 'text', text: line('剧本。', 2_000) }], isError: false, timestamp: 0 } as AgentMessage)
    await reply('看完了')
    const { tokens, parts } = meter.usage()
    expect(parts!.film).toBeGreaterThan(6_000)
    expect(parts!.other).toBeGreaterThan(4_900)
    expect(Math.abs(parts!.film + parts!.talk + parts!.other - (tokens as { value: number }).value)).toBeLessThanOrEqual(2)
  })
})

describe('100% 指什么、到哪条线整理', () => {
  it.each([
    [1_048_576, 80, 400_000, 320_000, 20_000],
    [1_048_576, 90, 400_000, 360_000, 20_000],
    [1_048_576, 'off', 1_048_576, 943_718, 20_000],
    [128_000, 80, 128_000, 102_400, 20_000],
    [128_000, 90, 128_000, 115_200, 20_000],
    [32_000, 80, 32_000, 25_600, 3_200],
    // 90% 的线要是照算，剩下的地方答不完一句话，得往回让。
    [32_000, 90, 32_000, 25_600, 3_200],
  ] as const)('窗口 %i、选 %s：上限 %i，到 %i 整理，留 %i', (window, choice, capacity, line, keep) => {
    expect(laneContextLimits(window, choice)).toMatchObject({ capacity, line, keep })
  })

  it('模型没写能装多少：不报上限；存着的「不自动」不算数，照样到线整理', async () => {
    const { user, reply, meter } = await measured({ window: 'unknown', tidyAt: 'off' })
    await user('你好')
    await reply('你好', { usage: usage(9_000) })
    expect(meter.usage()).toMatchObject({ tidyAt: 80 })
    expect(meter.usage().capacity).toBeUndefined()
    expect(meter.limits().line).toBe(102_400)
  })
})

describe('装满了', () => {
  const chat = async (tidyAt: LaneTidyAt, prompt: number) => {
    const one = await measured({ tidyAt })
    await one.user(line('旧话。', 10_000))
    await one.user(line('新话。', 5_000))
    await one.reply('好', { usage: usage(prompt) })
    return one
  }

  it('选了不自动、剩下的答不完一句话，才算满；自动的从来不算', async () => {
    expect((await chat('off', 95_000)).meter.usage().full).toBe(true)
    expect((await chat('off', 80_000)).meter.usage().full).toBeUndefined()
    expect((await chat(90, 95_000)).meter.usage().full).toBeUndefined()
  })

  it('供应商说装不下也算满（我们估少了）；答成一句以后就不算了', async () => {
    const { reply, meter } = await chat('off', 80_000)
    await reply('', { stopReason: 'error', errorMessage: 'too long' })
    expect(meter.usage().full).toBe(true)
    await reply('好', { usage: usage(80_500) })
    expect(meter.usage().full).toBeUndefined()
  })

  it('没有能收起来的旧消息时不拦他：拦了他也没有办法', async () => {
    const { user, reply, meter } = await measured({ tidyAt: 'off' })
    await user('一句很长的话')
    await reply('好', { usage: usage(97_000) })
    expect(meter.usage()).toMatchObject({ tidyCost: 'nothing' })
    expect(meter.usage().full).toBeUndefined()
  })
})

describe('整理一次约多少钱', () => {
  const costOf = async (config: Partial<NomiModelConfig>) => {
    const { user, reply, meter } = await measured({ config })
    await user(line('旧话。', 20_000))
    await reply('好', { usage: usage(80_000) })
    await user(line('新话。', 10_000))
    return meter.usage().tidyCost
  }

  it('按这个模型的价目算；没价目说不知道，不要钱就说不适用', async () => {
    const known = await costOf({ tokenPricing: PRICE })
    // 旧话约 6 万字的输入，加 5,000 的要点。
    expect(known).toMatchObject({ state: 'known' })
    expect((known as { value: number }).value).toBeGreaterThan(0.1)
    expect((known as { value: number }).value).toBeLessThan(0.2)
    expect(await costOf({})).toEqual({ state: 'unknown', reason: 'model-has-no-pricing' })
    expect(await costOf({ free: true })).toEqual({ state: 'not-applicable', reason: 'model-is-free' })
  })
})
