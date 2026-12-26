// 版本号和撤销编号都不归模型抄：它看到哪一版、自己动过什么，由这条对话记着。
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { renderLaneToolFailure } from '../shared/agentLane/laneToolContract'
import { writeVerbs } from '../shared/agentCapabilities/verbs/writeVerbs'
import { openLane } from './laneHost.mjs'
import type { LaneToolDescriptor, LaneToolOutcome } from './laneRuntimePort'
import { clips, openTimelineLane, seedTimeline, texts } from '../../tests/setup/timelineLane'

vi.mock('../../src/media/videoDurationProbe', () => ({ readVideoMetadata: async () => ({ durationSeconds: 15, aspectRatio: 16 / 9 }), readImageAspectRatio: async () => 16 / 9 }))
vi.mock('../../src/workbench/timeline/agent/mediaToolCall', async (original) => ({ ...await original<object>(), projectMediaAssets: async () => [] }))

const START = ['clip-a 0-240', 'clip-b 240-360', 'clip-c 360-480']
const remove = (...clipIds: string[]) => ({ clipIds })
const retitle = (text: string) => ({ items: [{ clipId: 'title', text }] })
const creator = () => useWorkbenchStore.getState()
const cleanups: Array<() => Promise<unknown>> = []
beforeEach(seedTimeline)
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

/** 被拒的那句话；没拒就算错。 */
function saidNo(outcome: LaneToolOutcome): string {
  if (outcome.ok) throw new Error(`没有拒绝：${outcome.text}`)
  return `${outcome.failure.message} Next: ${outcome.failure.nextAction}`
}
/** 画布和文稿那边的工具：这里只看它们交回来的那份结果。 */
const beside = (name: string, details: unknown = {}) => ({ name, execute: async () => ({ ok: true, text: '', details }) }) as unknown as LaneToolDescriptor

describe('看到哪一版由通道记着', () => {
  it('没读过就直接改：按现在这一版算', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('remove_clips', remove('clip-c'))).toMatchObject({ ok: true })
    expect(clips()).toEqual(START.slice(0, 2))
  })

  it('连着改三次，中间不用重读', async () => {
    const lane = await openTimelineLane()
    await lane.call('read_timeline')
    for (const text of ['一', '二', '三']) expect(await lane.call('update_texts', retitle(text))).toMatchObject({ ok: true })
    expect(texts()[0]).toBe('三 0-30')
  })

  it('一条消息里连着三个调用：后一个接着前一个的结果改，不用等下一条消息', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nomi-lane-memory-'))
    cleanups.push(() => fs.rm(projectDir, { recursive: true, force: true }))
    const http = await createHttpFixture([{ type: 'tool', calls: [
      { id: 'one', name: 'remove_clips', arguments: remove('clip-c') },
      { id: 'two', name: 'update_texts', arguments: retitle('回家') },
      { id: 'three', name: 'move_clips', arguments: { moves: [{ clipId: 'clip-b', beforeClipId: 'clip-a' }] } },
    ] }, { type: 'text', text: '好了。' }])
    cleanups.push(http.close)
    const { tools, toolLifecycle } = await openTimelineLane()
    const lane = await openLane({ fetch: globalThis.fetch, projectDir, systemPrompt: '剪辑', tools, toolLifecycle,
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' as const }) } })
    cleanups.push(() => lane.close())
    await lane.execute({ kind: 'prompt', text: '去掉最后一段，标题改成回家，近景放开头' })
    expect(lane.projection().parts.flatMap((part) => part.kind === 'tool' ? [part.toolCall.status] : [])).toEqual(['completed', 'completed', 'completed'])
    expect(clips()).toEqual(['clip-b 0-120', 'clip-a 120-360'])
    expect(texts()).toContainEqual(expect.stringMatching(/^回家 /))
  })
})

describe('创作者中途动过', () => {
  it('这一次不落，把现在的时间轴一起交回去；不用重读，原样再发一次就成', async () => {
    const lane = await openTimelineLane()
    await lane.call('read_timeline')
    creator().removeTimelineClips(['clip-c'], false)
    creator().resizeTimelineClip('clip-b', 'right', -30)
    const refused = await lane.call('update_texts', retitle('回家'))
    if (refused.ok) throw new Error('没有拒绝')
    const [said, now] = renderLaneToolFailure(refused.failure).split('\n')
    expect(said).toBe('The user edited the timeline after you last saw it. Nothing was changed. This is how it is now:')
    expect(texts()[0]).toBe('归途 0-30')
    // 交回去的和它自己读一次拿到的是同一份，一个字不差。
    const read = await (await openTimelineLane()).call('read_timeline')
    expect(now).toBe(read.ok && read.text)
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true })
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-330'])
  })

  it('他把 Agent 那一步撤了：交回去的是撤完的样子', async () => {
    const lane = await openTimelineLane()
    await lane.call('remove_clips', remove('clip-c'))
    creator().undoTimeline()
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: false, failure: { now: expect.stringContaining('clip-c') } })
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true })
  })

  it('没能把现在的样子交给它，就不算看过：再发还是不落，直到它读到', async () => {
    const lane = await openTimelineLane()
    await lane.call('read_timeline')
    creator().removeTimelineClips(['clip-c'], false)
    lane.setReadable(false)
    for (const _ of [1, 2]) expect(saidNo(await lane.call('update_texts', retitle('回家')))).toContain('read_timeline')
    expect(texts()[0]).toBe('归途 0-30')
    lane.setReadable(true)
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: false, failure: { code: 'timeline_edited_since_seen' } })
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true })
  })
})

describe('撤销不用带编号', () => {
  it('同一轮改了两次：一次撤回两处', async () => {
    const lane = await openTimelineLane()
    await lane.call('remove_clips', remove('clip-c'))
    await lane.call('update_texts', retitle('回家'))
    expect(await lane.call('undo')).toMatchObject({ ok: true })
    expect([clips(), texts()[0]]).toEqual([START, '归途 0-30'])
    // 两处并成了一步，撤完就没有了：不会再指着已经不在的那一个。
    expect(saidNo(await lane.call('undo'))).toContain('no change of yours left to undo')
  })

  it('两轮时间轴中间夹一次画布：从最近的往前退，退完了说没有了', async () => {
    const lane = await openTimelineLane([beside('make_artifact', { changeId: 'canvas:v1:card' })])
    await lane.call('remove_clips', remove('clip-c'), 'turn-1')
    await lane.call('make_artifact')
    await lane.call('update_texts', retitle('回家'), 'turn-2')
    expect(await lane.call('undo', {}, 'turn-3')).toMatchObject({ ok: true })
    expect([clips(), texts()[0]]).toEqual([START.slice(0, 2), '归途 0-30'])
    // 画布那边没有这一条记录：如实说撤不了，下一次不再卡在它上面。
    expect(saidNo(await lane.call('undo', {}, 'turn-3'))).toContain('tell the user')
    expect(await lane.call('undo', {}, 'turn-3')).toMatchObject({ ok: true })
    expect(clips()).toEqual(START)
    expect(saidNo(await lane.call('undo', {}, 'turn-3'))).toMatch(/no change of yours left to undo.*Cmd\+Z \/ Ctrl\+Z/s)
  })

  it('点名撤画布的那一次，时间轴的那一次还在', async () => {
    const lane = await openTimelineLane([beside('make_artifact', { changeId: 'canvas:v1:card' })])
    await lane.call('make_artifact')
    await lane.call('remove_clips', remove('clip-c'))
    expect(await lane.call('undo', { changeId: 'canvas:v1:card' })).toMatchObject({ ok: false })
    expect(clips()).toEqual(START.slice(0, 2))
    expect(await lane.call('undo')).toMatchObject({ ok: true })
    expect(clips()).toEqual(START)
  })

  it.each(['write_script', 'add_shots', 'add_anchors', 'update_shots'])('刚用 %s 写完就撤销，不越过它撤更早的剪辑', async tool => {
    const lane = await openTimelineLane([beside(tool)])
    await lane.call('remove_clips', remove('clip-c'))
    const args = writeVerbs().find(verb => verb.name === tool)!.examples![0]!.arguments
    expect(await lane.call(tool, args)).toMatchObject({ ok: true })
    const said = saidNo(await lane.call('undo'))
    expect(said).toContain(tool)
    expect(said).toMatch(/timeline:v1:/)
    expect(clips()).toEqual(START.slice(0, 2))
  })

  it('他在这之后手改过：一处不动，说清怎么退', async () => {
    const lane = await openTimelineLane()
    await lane.call('remove_clips', remove('clip-c'))
    creator().resizeTimelineClip('clip-b', 'right', -30)
    expect(saidNo(await lane.call('undo'))).toMatch(/Cmd\+Z \/ Ctrl\+Z/)
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-330'])
  })

  it('重开的对话里什么都没改过：没有可撤的', async () => {
    creator().removeTimelineClips(['clip-c'], false)
    expect(saidNo(await (await openTimelineLane()).call('undo'))).toContain('no change of yours left to undo')
    expect(clips()).toEqual(START.slice(0, 2))
  })
})
