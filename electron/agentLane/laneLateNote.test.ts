// 目标：一轮刚说完，创作者马上撤回或改口，这一轮的便签这时才写进对话文件——关掉重开，对话还停在他撤回到的那一句。
// 便签本来就会晚：它要等界面说「看见了」，最多等 1.5 秒（`lanePhaseTiming.finish`）。这里用真的对话文件和真的便签那一套，
// 「看见了」由测试来说，所以谁先谁后是定死的。
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { expect, it, onTestFinished, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { laneInputMessage } from '../shared/agentLane/laneInputMessage'
import type { LaneEntry } from '../shared/agentLane/laneSnapshotTypes'
import { openLane } from './laneHost.mts'
import { openLaneSession, type LaneSession } from './laneSession.mjs'
import { LANE_TRACE_NOTE } from './laneTrace.mjs'
import { attachLaneTrace } from './laneTraceRecorder.mjs'

const said = (text: string) => laneInputMessage(text, {} as never)
const wordsOf = (entries: readonly LaneEntry[]): string[] => entries.flatMap((entry) => {
  if (entry.type !== 'message' || !('content' in entry.message)) return []
  const { content } = entry.message
  return [typeof content === 'string' ? content : content.map((part) => ('text' in part ? part.text : '')).join('')]
})
const lateNotes = (session: LaneSession) => session.entries().filter((entry) => entry.type === 'custom' && entry.customType === LANE_TRACE_NOTE).length

it.for<{ name: string; then: (session: LaneSession, ids: string[]) => Promise<void>; left: string[] }>([
  { name: '撤回到第一句的回答', left: ['第一句', '第一答'], then: async (session, ids) => session.branchTo(ids[1]!) },
  { name: '撤回以后马上改口重说', left: ['第一句', '第一答', '第二句改成这样'], then: async (session, ids) => {
    await session.branchTo(ids[1]!)
    await session.appendMessage(said('第二句改成这样'))
  } },
  { name: '全部撤回', left: [], then: async (session) => session.branchTo(null) },
])('$name，便签这时才写进来，重开还停在那里', async ({ then, left }) => {
  const projectDir = makeTempDir('nomi-late-note-')
  onTestFinished(() => cleanupTestTemp(projectDir))
  const opened = await openLaneSession({ projectDir })
  const { session } = opened
  const trace = attachLaneTrace({ session, observeVisibility: true })
  const ids: string[] = []
  for (const message of [said('第一句'), fauxAssistantMessage('第一答'), said('第二句')]) ids.push(await session.appendMessage(message))
  trace.onRunStart({ runId: 'run-2', startedAt: 1, turnId: ids[2]! })
  const reply = fauxAssistantMessage('第二答')
  ids.push(await session.appendMessage(reply))
  trace.onAssistantMessageEnd('run-2', reply)
  const shown = trace.onRunEnd({ runId: 'run-2', fromTipId: ids[1]!, tipId: ids[3]!, endedAt: 2, status: 'completed' })!

  await then(session, ids)
  expect(lateNotes(session)).toBe(0)
  trace.onVisibleAck('run-2', shown.seq)
  await trace.flush()
  expect(lateNotes(session)).toBe(1)
  expect(wordsOf(session.branchEntries())).toEqual(left)
  await trace.close()
  await opened.release()

  const again = await openLaneSession({ projectDir, sessionId: opened.sessionId })
  onTestFinished(() => again.release())
  expect(wordsOf(again.session.branchEntries())).toEqual(left)
  expect(lateNotes(again.session)).toBe(1)
})

it('上一轮的便签还没写，创作者马上又说了一句：两轮都在，先后不乱，重开一样', async () => {
  const projectDir = makeTempDir('nomi-late-note-')
  const http = await createHttpFixture([{ type: 'text', text: '第一答' }, { type: 'text', text: '第二答' }])
  onTestFinished(async () => { await http.close(); cleanupTestTemp(projectDir) })
  const options = {
    projectDir, systemPrompt: 'ready', tools: [], fetch: globalThis.fetch, observeVisibility: true,
    model: { kind: 'openai-compatible' as const, providerId: 'fixture', modelId: 'model', baseURL: http.baseURL, authType: 'none' as const, contextWindow: 96_000 },
  }
  const talk = (lane: Awaited<ReturnType<typeof openLane>>) => lane.projection().parts.flatMap((part) => ('text' in part ? [part.text] : []))
  const lane = await openLane(options)
  const first = lane.execute({ kind: 'prompt', text: '第一句' })
  await vi.waitFor(() => { expect(talk(lane)).toContain('第一答'); expect(lane.projection().running).toBe(false) })
  await lane.execute({ kind: 'prompt', text: '第二句' })
  await first
  const before = talk(lane)
  await lane.close()
  expect(before).toEqual(['第一句', '第一答', '第二句', '第二答'])
  const reopened = await openLane({ ...options, sessionId: lane.sessionId })
  onTestFinished(() => reopened.close())
  expect(talk(reopened)).toEqual(before)
})
