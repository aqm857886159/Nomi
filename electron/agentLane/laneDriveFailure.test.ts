import { expect, it, onTestFinished, vi } from 'vitest'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import { openLane } from './laneHost.mts'
import { openLaneSession } from './laneSession.mjs'
import { LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { bindLaneTool, type OpenLaneOptions } from './laneRuntimePort'

async function options(reply: Parameters<typeof createHttpFixture>[0]): Promise<OpenLaneOptions> {
  const projectDir = makeTempDir('nomi-drive-failure-')
  const http = await createHttpFixture(reply)
  onTestFinished(async () => { await http.close(); cleanupTestTemp(projectDir) })
  return {
    projectDir, systemPrompt: 'ready', tools: [], fetch: globalThis.fetch,
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none', contextWindow: 96_000 },
  }
}
const READY: FixtureReply = { type: 'text', text: 'ready' }
const saw = (lane: Awaited<ReturnType<typeof openLane>>, kind: string, text: string) =>
  lane.projection().parts.filter((part) => part.kind === kind && 'text' in part && part.text === text).length

it('整理旧对话没做成，这一句和下一句照样有回答，创作者的话一句不少', async () => {
  const words = ['first', 'second', 'next', 'last']
  let tidyAttempts = 0
  // 前两句答得很长，把对话撑过整理线：从第三句起，每次开口前都会先去整理。
  const talk: FixtureReply[] = [
    { type: 'text', text: 'long '.repeat(40_000), usage: { input: 8_000, output: 55_000 } },
    { type: 'text', text: 'more '.repeat(11_000), usage: { input: 63_000, output: 16_000 } },
  ]
  const config = await options(({ body }) => {
    const { messages } = body as { messages: { content: unknown }[] }
    if (JSON.stringify(messages[0]).includes('context summarization assistant')) {
      tidyAttempts += 1
      return { type: 'error', status: 400, message: 'summary unavailable' }
    }
    return talk.shift() ?? READY
  })
  const lane = await openLane(config)
  try {
    for (const text of words) await lane.execute({ kind: 'prompt', text })
    expect(tidyAttempts).toBeGreaterThanOrEqual(1)
    expect(saw(lane, 'assistant-text', 'ready')).toBe(2)
    expect(words.map((text) => saw(lane, 'user', text))).toEqual([1, 1, 1, 1])
    expect(lane.projection().running).toBe(false)
  } finally { await lane.close() }
})

it('这一轮没拼出来就把真原因写进对话，下一句照样能说，重开还看得到', async () => {
  const config = await options(() => READY)
  let broken = false
  const lane = await openLane({ ...config, systemPrompt: () => {
    if (broken) throw new Error('request context failed')
    return 'ready'
  } })
  try {
    broken = true
    await lane.execute({ kind: 'prompt', text: 'first' })
    expect(saw(lane, 'error', 'request context failed')).toBe(1)
    broken = false
    await lane.execute({ kind: 'prompt', text: 'second' })
    expect(saw(lane, 'assistant-text', 'ready')).toBe(1)
    // 已经跑起来以后才坏（pi 那份对话已经开着）是另一条路，说的得是同一句话。
    broken = true
    await lane.execute({ kind: 'prompt', text: 'third' })
    expect(saw(lane, 'error', 'request context failed')).toBe(2)
  } finally { await lane.close() }
  const reopened = await openLane(config)
  try {
    expect(saw(reopened, 'error', 'request context failed')).toBe(2)
    expect(saw(reopened, 'user', 'third')).toBe(1)
  } finally { await reopened.close() }
})

it('重开以后还在补读上次没读完的，创作者这时说话：不丢、不抢跑，补完接着答', async () => {
  const config = await options(() => READY)
  const { session, release } = await openLaneSession({ projectDir: config.projectDir })
  await session.appendMessage({ role: 'user', content: 'before the crash', timestamp: 1 })
  await session.appendMessage(fauxAssistantMessage([fauxToolCall('read_script', {}, { id: 'cut-off' })], { stopReason: 'toolUse' }))
  await release()
  let finishRead!: () => void
  const reading = new Promise<void>((resolve) => { finishRead = resolve })
  const readScript = vi.fn(async () => { await reading; return { ok: true as const, text: 'the script' } })
  const spec = LANE_MODEL_TOOL_CATALOG.find(({ name }) => name === 'read_script')!
  const lane = await openLane({ ...config, tools: [bindLaneTool(spec, readScript)] })
  try {
    await vi.waitFor(() => expect(readScript).toHaveBeenCalledTimes(1))
    const said = lane.execute({ kind: 'prompt', text: 'and make it shorter' })
    await vi.waitFor(() => expect(lane.projection().queues).toHaveLength(1))
    finishRead()
    await said
    // 排进去就算收下了（输入框先清），所以等的是它真的答完。
    await vi.waitFor(() => {
      expect(saw(lane, 'user', 'and make it shorter')).toBe(1)
      expect(lane.projection().parts.at(-1)).toMatchObject({ kind: 'assistant-text', text: 'ready', streaming: false })
      expect(lane.projection().running).toBe(false)
    })
    expect(readScript).toHaveBeenCalledTimes(1)
    expect(lane.projection().queues).toHaveLength(0)
  } finally { await lane.close() }
})
