// 目标：创作者点一下「现在整理」，前面的对话收成要点，之后每次请求变短；他说过的话一句不少，
// 整理的时候看得见、停得下来，话照样能说；没得整理或没整理成，说得清楚，对话照常能接着聊。
//
// 真的：开对话、pi 的整理、我们写摘要的那段、HTTP。假的只有远端那个模型。
import { expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture, type FixtureReply } from '../../tests/agent-runtime/httpFixture.mjs'
import { laneErrorCodeOf } from '../shared/agentLane/laneErrorCodes'
import { NOTHING_PAUSED } from '../shared/contracts/pausedFeatures'
import { adoptPausedList } from '../update/pausedFeatures'
import { openLane } from './laneHost.mts'

/** 大约 12500 token 一句：两句就超过 pi 整理时原样留着的那一段。 */
const LONG = 'long '.repeat(10_000)
const isSummary = (raw: string) => raw.includes('context summarization assistant')

async function longTalk(summary: () => FixtureReply, answer?: () => FixtureReply | undefined) {
  const projectDir = makeTempDir('nomi-tidy-')
  const requests: string[] = []
  const http = await createHttpFixture(({ raw }) => {
    requests.push(raw)
    if (isSummary(raw)) return summary()
    return answer?.() ?? { type: 'text', text: requests.length <= 3 ? LONG : '好的' }
  })
  onTestFinished(async () => { await http.close(); cleanupTestTemp(projectDir) })
  const options = {
    projectDir, systemPrompt: 'You are Nomi.', tools: [], fetch: globalThis.fetch,
    model: { kind: 'openai-compatible' as const, providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none' as const, contextWindow: 96_000 },
  }
  const lane = await openLane(options)
  onTestFinished(() => lane.close())
  for (const text of ['主角穿红外套', '雨夜，霓虹灯', '镜头别晃']) await lane.execute({ kind: 'prompt', text })
  return { lane, options, requests }
}
type Lane = Awaited<ReturnType<typeof openLane>>
/** 长回答只留个头：断言不过时，几万字的对比要算上半分钟。 */
const shown = (lane: Lane) => lane.projection().parts.map((part) => ({ kind: part.kind, text: 'text' in part ? part.text.slice(0, 400) : '' }))
const partsOf = (lane: Lane, kind: string) => shown(lane).flatMap((part) => (part.kind === kind ? [part.text] : []))
const WORDS = ['主角穿红外套', '雨夜，霓虹灯', '镜头别晃']

it('点了整理：看得见正在整理；整理完请求变短，原话一句不少，他要记住的那句交给了模型；重开还在', async () => {
  let write!: (reply: FixtureReply) => void
  // 最近留着的那一段从一轮中间切开时，pi 会写两份要点；两份都等同一声「写完了」。
  const written = new Promise<FixtureReply>((resolve) => { write = resolve })
  const { lane, options, requests } = await longTalk(() => ({ type: 'deferred', beforeReply: () => written }))
  const before = requests.at(-1)!.length
  const tidying = lane.execute({ kind: 'compact', remember: '主角不能换脸' })
  await vi.waitFor(() => expect(isSummary(requests.at(-1)!)).toBe(true))
  expect(requests.at(-1)!.includes('主角不能换脸')).toBe(true)
  expect(lane.projection()).toMatchObject({ compacting: true, running: true })
  expect(partsOf(lane, 'tidied')).toEqual([])

  // 整理的时候说的话排着，整理完接着答，不丢。
  const said = lane.execute({ kind: 'prompt', text: '再加一个特写' })
  await vi.waitFor(() => expect(lane.projection().queues).toHaveLength(1))
  write({ type: 'text', text: '前面定了主角和天气。' })
  await tidying
  await said
  await vi.waitFor(() => expect(partsOf(lane, 'assistant-text').at(-1)).toBe('好的'))
  await vi.waitFor(() => expect(lane.projection().running).toBe(false))

  expect(lane.projection().compacting).toBeUndefined()
  expect(partsOf(lane, 'user')).toEqual([...WORDS, '再加一个特写'])
  const [notes] = partsOf(lane, 'tidied')
  expect(notes).toContain('前面定了主角和天气。')
  expect(notes).toContain('主角穿红外套')
  const after = requests.at(-1)!
  expect(isSummary(after)).toBe(false)
  expect(after.includes('前面定了主角和天气。')).toBe(true)
  expect(after.length).toBeLessThan(before)
  // 除了写要点，只多了他自己说的这一次。
  expect(requests.filter((raw) => !isSummary(raw)).length).toBe(4)

  const seen = shown(lane)
  await lane.close()
  const reopened = await openLane({ ...options, sessionId: lane.sessionId })
  onTestFinished(() => reopened.close())
  expect(shown(reopened)).toEqual(seen)
})

it('刚整理完又点一次：说没什么可整理的，一次请求也不发', async () => {
  const { lane, requests } = await longTalk(() => ({ type: 'text', text: '要点' }))
  await lane.execute({ kind: 'compact' })
  const sent = requests.length
  const again = await lane.execute({ kind: 'compact' }).catch((error: unknown) => error)
  expect(laneErrorCodeOf(again)).toBe('agent_lane_tidy_nothing')
  expect(requests.length).toBe(sent)
  expect(lane.projection().running).toBe(false)
})

it('没整理成：说得出真正的原因，对话原样，下一句照样有回答', async () => {
  const { lane, requests } = await longTalk(() => ({ type: 'error', status: 400, message: 'summary model is gone' }))
  const failure = await lane.execute({ kind: 'compact' }).catch((error: unknown) => error)
  expect(laneErrorCodeOf(failure)).toBe('agent_lane_tidy_failed')
  expect(String(failure)).toContain('summary model is gone')
  expect(lane.projection()).toMatchObject({ running: false })
  expect(lane.projection().compacting).toBeUndefined()
  expect(partsOf(lane, 'tidied')).toEqual([])
  await lane.execute({ kind: 'prompt', text: '继续' })
  expect(partsOf(lane, 'user')).toEqual([...WORDS, '继续'])
  expect(isSummary(requests.at(-1)!)).toBe(false)
})

it('停用整理：不发写要点的请求，原话一句不少，话照样往下聊；放回来又能整理', async () => {
  const { lane, requests } = await longTalk(() => ({ type: 'text', text: '前面定了主角和天气。' }))
  onTestFinished(() => adoptPausedList(NOTHING_PAUSED, Date.now()))
  adoptPausedList({ ...NOTHING_PAUSED, pausedFeatures: ['tidy'] }, Date.now())
  const refused = await lane.execute({ kind: 'compact' }).catch((error: unknown) => error)
  expect(laneErrorCodeOf(refused)).toBe('agent_lane_tidy_failed')
  expect(requests.some(isSummary)).toBe(false)
  await lane.execute({ kind: 'prompt', text: '继续' })
  expect(partsOf(lane, 'assistant-text').at(-1)).toBe('好的')
  expect(partsOf(lane, 'user')).toEqual([...WORDS, '继续'])
  expect(partsOf(lane, 'tidied')).toEqual([])

  adoptPausedList(NOTHING_PAUSED, Date.now())
  await lane.execute({ kind: 'compact' })
  expect(partsOf(lane, 'tidied')).toHaveLength(1)
})

it('停用整理时又聊到特别长：说得出是太长，不发写要点的请求，原话一句不少；放回来，同一段对话能接着聊', async () => {
  let full = false
  const { lane, requests } = await longTalk(
    () => { full = false; return { type: 'text', text: '前面定了主角和天气。' } },
    () => (full ? { type: 'error', status: 400, message: "This model's maximum context length is 96000 tokens. However, your messages resulted in 120000 tokens." } : undefined),
  )
  onTestFinished(() => adoptPausedList(NOTHING_PAUSED, Date.now()))
  adoptPausedList({ ...NOTHING_PAUSED, pausedFeatures: ['tidy'] }, Date.now())
  full = true
  await lane.execute({ kind: 'prompt', text: '继续' })
  expect(requests.some(isSummary)).toBe(false)
  expect(lane.projection().parts.at(-1)).toMatchObject({ kind: 'error', fault: { kind: 'context-overflow' } })
  expect(partsOf(lane, 'user')).toEqual([...WORDS, '继续'])

  adoptPausedList(NOTHING_PAUSED, Date.now())
  await lane.execute({ kind: 'prompt', text: '再来一次' })
  expect(partsOf(lane, 'tidied')).toHaveLength(1)
  expect(partsOf(lane, 'assistant-text').at(-1)).toBe('好的')
})

it('整理到一半按停：停得住，之后不再发请求，对话原样', async () => {
  const { lane, requests } = await longTalk(() => ({ type: 'deferred', beforeReply: () => new Promise(() => undefined) }))
  const tidying = lane.execute({ kind: 'compact' })
  await vi.waitFor(() => expect(isSummary(requests.at(-1)!)).toBe(true))
  const sent = requests.length
  await lane.execute({ kind: 'abort' })
  await tidying
  expect(lane.projection().running).toBe(false)
  expect(partsOf(lane, 'tidied')).toEqual([])
  expect(partsOf(lane, 'user')).toEqual(WORDS)
  await lane.execute({ kind: 'prompt', text: '继续' })
  // 停下以后只多了他自己说的这一次。
  expect(requests.length).toBe(sent + 1)
  expect(isSummary(requests.at(-1)!)).toBe(false)
})

it('助手正在回话时点整理：不打断它，说先按停', async () => {
  let answer!: (reply: FixtureReply) => void
  const projectDir = makeTempDir('nomi-tidy-')
  const http = await createHttpFixture([{ type: 'deferred', beforeReply: () => new Promise((resolve) => { answer = resolve }) }])
  onTestFinished(async () => { await http.close(); cleanupTestTemp(projectDir) })
  const lane = await openLane({
    projectDir, systemPrompt: 'You are Nomi.', tools: [], fetch: globalThis.fetch,
    model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none', contextWindow: 96_000 },
  })
  onTestFinished(() => lane.close())
  const turn = lane.execute({ kind: 'prompt', text: '写一段' })
  await vi.waitFor(() => expect(http.requests.length).toBe(1))
  const refused = await lane.execute({ kind: 'compact' }).catch((error: unknown) => error)
  expect(laneErrorCodeOf(refused)).toBe('agent_lane_busy_running')
  answer({ type: 'text', text: '好的' })
  await turn
  expect(partsOf(lane, 'assistant-text')).toEqual(['好的'])
  expect(http.requests.length).toBe(1)
})
