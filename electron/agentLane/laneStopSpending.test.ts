// 目标：创作者按了停，就不再花钱。停在哪一刻都一样：之后一次请求也不多，停下前说的话都在，再说一句照样有回答。
//
// 正在等重发、第二次等回答时按停，在 `tests/agent-runtime/lane-resilience.test.mts`；自己点的整理停在
// `laneTidyCommand.test.ts`。这里是另外三刻：工具正跑着、回答正说着、助手自己在整理。
import { expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture, type CapturedRequest, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import { openLane } from './laneHost.mts'
import { bindLaneTool } from './laneRuntimePort'
import { LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'

const isSummary = ({ raw }: CapturedRequest) => raw.includes('context summarization assistant')

async function open(reply: (request: CapturedRequest) => FixtureReply, runTool?: (signal: AbortSignal | undefined) => Promise<void>) {
  const projectDir = makeTempDir('nomi-stop-')
  const http = await createHttpFixture(reply)
  onTestFinished(async () => { await http.close(); cleanupTestTemp(projectDir) })
  const spec = LANE_MODEL_TOOL_CATALOG.find(({ name }) => name === 'read_script')!
  const lane = await openLane({
    projectDir, systemPrompt: 'You are Nomi.', fetch: globalThis.fetch,
    tools: runTool ? [bindLaneTool(spec, async (_args, { signal }) => { await runTool(signal); return { ok: true, text: '读完了' } })] : [],
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none', contextWindow: 96_000 },
  })
  onTestFinished(() => lane.close())
  return { lane, http }
}

async function stopsSpending({ lane, http }: Awaited<ReturnType<typeof open>>, turn: Promise<unknown>, words: string[]) {
  const sent = http.requests.length
  await lane.execute({ kind: 'abort' })
  await turn
  expect(http.requests.length).toBe(sent)
  expect(lane.projection().running).toBe(false)
  // 没有「一句空回答」：停下不是助手又开了一次口。
  expect(lane.projection().parts.filter((part) => part.kind === 'assistant-text' && !part.text.trim())).toEqual([])
  await lane.execute({ kind: 'prompt', text: '继续' })
  // 停下以后只多了他自己说的这一次。
  expect(http.requests.length).toBe(sent + 1)
  expect(lane.projection().parts.flatMap((part) => (part.kind === 'user' ? [part.text] : []))).toEqual([...words, '继续'])
}

it('工具正跑着按停：跑完收尾，不再去问模型', async () => {
  let began!: () => void
  const running = new Promise<void>((resolve) => { began = resolve })
  let first = true
  const rig = await open(() => {
    if (!first) return { type: 'text', text: '好的' }
    first = false
    return { type: 'tool', calls: [{ id: 'call-1', name: 'read_script', arguments: {} }] }
  }, (signal) => new Promise((resolve) => { began(); signal!.addEventListener('abort', () => resolve(), { once: true }) }))
  const turn = rig.lane.execute({ kind: 'prompt', text: '看看稿子' })
  await running
  await stopsSpending(rig, turn, ['看看稿子'])
})

it('回答还没说完按停：说了的留着，不再重发', async () => {
  let first = true
  const rig = await open(() => {
    if (!first) return { type: 'text', text: '好的' }
    first = false
    return { type: 'text', text: '第一段。', beforeFinish: () => new Promise(() => undefined) }
  })
  const turn = rig.lane.execute({ kind: 'prompt', text: '写一段' })
  await vi.waitFor(() => expect(rig.lane.projection().parts.at(-1)).toMatchObject({ kind: 'assistant-text', text: '第一段。' }))
  await stopsSpending(rig, turn, ['写一段'])
})

it('助手自己在整理前面的对话时按停：答完以后整理、开口以后整理，两种都停得住；写了一半的要点接着用，不另花一次；说过的话都在', async () => {
  const words = ['主角穿红外套', '雨夜，霓虹灯', '镜头别晃', '加一个特写']
  // 供应商报的用量：第二句答完快到线，后台先写起要点；第三句答完过了线。
  const sizes = [42_000, 11_000, 10_000]
  let input = 16_000
  let write!: (reply: FixtureReply) => void
  const written = new Promise<FixtureReply>((resolve) => { write = resolve })
  const rig = await open((request) => {
    if (isSummary(request)) return { type: 'deferred', beforeReply: () => written }
    const output = sizes.shift()
    if (!output) return { type: 'text', text: '好的' }
    input += output
    return { type: 'text', text: '说'.repeat(output / 1.2), usage: { input: input - output, output } }
  })
  const { lane, http } = rig
  for (const text of words.slice(0, 2)) await lane.execute({ kind: 'prompt', text })
  // 从一回合中间切开时，pi 分两份写：前面的一份，这一回合开头一份。
  await vi.waitFor(() => expect(http.requests.map(isSummary)).toEqual([false, false, true, true]))
  // 第三句答完它自己开始整理；停。接着说第四句，它又先整理；再停。
  for (const text of words.slice(2)) {
    const turn = lane.execute({ kind: 'prompt', text })
    await vi.waitFor(() => expect(lane.projection().compacting).toBe(true))
    await lane.execute({ kind: 'abort' })
    await turn
    expect(http.requests.map(isSummary)).toEqual([false, false, true, true, false])
    expect(lane.projection()).toMatchObject({ running: false, compacting: false })
    expect(lane.projection().parts.some((part) => part.kind === 'tidied')).toBe(false)
  }
  write({ type: 'text', text: '要点' })
  await lane.execute({ kind: 'prompt', text: '继续' })
  // 他再开口：换上写好的那份，只为他这一句多发一次。
  expect(http.requests.map(isSummary)).toEqual([false, false, true, true, false, false])
  expect(lane.projection().parts.filter((part) => part.kind === 'tidied')).toHaveLength(1)
  expect(lane.projection().parts.flatMap((part) => (part.kind === 'user' ? [part.text] : []))).toEqual([...words, '继续'])
})
