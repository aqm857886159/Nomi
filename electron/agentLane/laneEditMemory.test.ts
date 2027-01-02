// 版本号和撤销编号都不归模型抄：它看到哪一版、自己动过什么，由这条对话记着。
import { undoShortcut } from '../shared/agentLane/laneToolNextAction'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../../src/workbench/project/workbenchProjectSession'
import { normalizePayload } from '../../src/workbench/project/projectNormalize'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { createHttpFixture } from '../../tests/agent-runtime/httpFixture.mjs'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { renderLaneToolFailure } from '../shared/agentLane/laneToolContract'
import { writeVerbs } from '../shared/agentCapabilities/verbs/writeVerbs'
import { checkSeenWrite } from '../shared/agentCapabilities/seenWrite'
import { createLaneEditMemory } from './laneEditMemory'
import { openLane } from './laneHost.mjs'
import { openLaneWorkspace } from './laneWorkspace.mjs'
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
    const http = await createHttpFixture([{ type: 'tool', calls: [{ id: 'look', name: 'read_timeline', arguments: {} }] },
      { type: 'tool', calls: [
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
    expect(http.requests[1].raw).toContain('归途')
    expect(lane.projection().parts.flatMap((part) => part.kind === 'tool' ? [part.toolCall.status] : []))
      .toEqual(['completed', 'completed', 'completed', 'completed'])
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
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true, text: expect.stringMatching(/nothing was changed[\s\S]*clip-c/) })
    expect(texts()[0]).toBe('归途 0-30')
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true })
    expect(texts()[0]).toBe('回家 0-30')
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

describe('切换对话后只撤自己留下的步骤', () => {
  it('A 真改，B 不得代撤，回 A 后仍可撤一次', async () => {
    const projectDir = makeTempDir('lane-undo-')
    cleanups.push(async () => cleanupTestTemp(projectDir))
    const undo = (id: string) => ({ type: 'tool' as const, calls: [{ id, name: 'undo', arguments: {} }] })
    const done = { type: 'text' as const, text: '好了。' }
    const http = await createHttpFixture([
      { type: 'tool', calls: [{ id: 'remove', name: 'remove_clips', arguments: remove('clip-c') }] }, done,
      undo('in-b'), done, undo('in-a'), done, undo('again'), done,
    ])
    cleanups.push(http.close)
    const { tools, toolLifecycle } = await openTimelineLane()
    const ws = await openLaneWorkspace({ fetch: globalThis.fetch, projectDir, systemPrompt: '剪辑', tools, toolLifecycle,
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' as const }) } })
    cleanups.push(() => ws.close())
    const say = (text: string) => ws.execute({ kind: 'prompt', text })
    await say('去掉最后一段')
    expect(clips()).toEqual(START.slice(0, 2))
    await ws.execute({ kind: 'lane-create', laneName: 'other' })
    await say('撤销')
    expect(http.requests[3].raw).toContain('no change of yours')
    expect(clips()).toEqual(START.slice(0, 2))
    await ws.execute({ kind: 'lane-select', laneName: 'main' })
    await say('撤销刚才的剪辑')
    expect(clips()).toEqual(START)
    await say('再撤一次')
    expect(http.requests[7].raw).toContain('no change of yours')
    expect(clips()).toEqual(START)
  })

  it('同名新会话、异名同编号均不继承，回来时仍尊重手改', async () => {
    const lane = await openTimelineLane()
    const enter = (name: string, id: string) => lane.toolLifecycle.modelInput(id, [], false, name)
    await enter('main', 'a')
    expect(await lane.call('remove_clips', remove('clip-c'))).toMatchObject({ ok: true })
    await enter('other', 'a')
    expect(saidNo(await lane.call('undo'))).toContain('no change of yours')
    await enter('main', 'b')
    expect(saidNo(await lane.call('undo'))).toContain('no change of yours')
    creator().resizeTimelineClip('clip-b', 'right', -30)
    await enter('main', 'a')
    expect(await lane.call('undo')).toMatchObject({ ok: false, failure: { code: 'undo_stale_revision' } })
    const original = { laneName: 'main', sessionId: 'a' }
    lane.toolLifecycle.conversationClosed(original, 'switch')
    lane.toolLifecycle.conversationClosed(original, 'delete')
    await enter('main', 'a')
    expect(saidNo(await lane.call('undo'))).toContain('no change of yours')
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-330'])
  })
})


describe('撤销不用带编号', () => {
  it('同一轮改了两次：一次撤回两处', async () => {
    const lane = await openTimelineLane()
    await lane.call('read_timeline')
    await lane.call('remove_clips', remove('clip-c'))
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true })
    expect(texts()[0]).toBe('回家 0-30')
    expect(await lane.call('undo')).toMatchObject({ ok: true })
    expect([clips(), texts()[0]]).toEqual([START, '归途 0-30'])
    // 两处并成了一步，撤完就没有了：不会再指着已经不在的那一个。
    expect(saidNo(await lane.call('undo'))).toContain('no change of yours left to undo')
  })

  it('两轮时间轴中间夹一次画布：从最近的往前退，退完了说没有了', async () => {
    const lane = await openTimelineLane([beside('make_artifact', { changeId: 'canvas:v1:card' })])
    await lane.call('read_timeline')
    await lane.call('remove_clips', remove('clip-c'), 'turn-1')
    await lane.call('make_artifact')
    expect(await lane.call('update_texts', retitle('回家'), 'turn-2')).toMatchObject({ ok: true })
    expect(texts()[0]).toBe('回家 0-30')
    expect(await lane.call('undo', {}, 'turn-3')).toMatchObject({ ok: true })
    expect([clips(), texts()[0]]).toEqual([START.slice(0, 2), '归途 0-30'])
    // 画布那边没有这一条记录：如实说撤不了，下一次不再卡在它上面。
    expect(saidNo(await lane.call('undo', {}, 'turn-3'))).toContain('tell the user')
    expect(await lane.call('undo', {}, 'turn-3')).toMatchObject({ ok: true })
    expect(clips()).toEqual(START)
    expect(saidNo(await lane.call('undo', {}, 'turn-3'))).toMatch(new RegExp(`no change of yours left to undo.*${undoShortcut(process.platform).replace('+', '\\+')}`, 's'))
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
    expect(saidNo(await lane.call('undo'))).toContain(undoShortcut(process.platform))
    expect(clips()).toEqual(['clip-a 0-240', 'clip-b 240-330'])
  })

  it('重开的对话里什么都没改过：没有可撤的', async () => {
    creator().removeTimelineClips(['clip-c'], false)
    expect(saidNo(await (await openTimelineLane()).call('undo'))).toContain('no change of yours left to undo')
    expect(clips()).toEqual(START.slice(0, 2))
  })
})

// Append to electron/agentLane/laneEditMemory.test.ts.
// Use the established openTimelineLane fixture, including the desktop adapters and the real timeline kernel.

describe('Model-visible timeline text and manual edits', () => {
  const byHand = '归途，留着纱布'
  it('T01 hand-edited current title is shown before a retry, then permits an informed change', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('read_timeline')).toMatchObject({ ok: true })
    creator().updateTimelineTextClip('title', byHand)
    expect(texts()[0]).toBe(byHand + ' 0-30')
    const conflict = await lane.call('update_texts', retitle('夜里归途'), 'another-turn')
    expect(texts()[0]).toBe(byHand + ' 0-30')
    if (conflict.ok) throw new Error('a stale edit was accepted')
    const shown = renderLaneToolFailure(conflict.failure)
    expect(shown).toContain(byHand)
    const current = shown.slice(shown.indexOf(byHand), shown.indexOf(byHand) + byHand.length)
    expect(await lane.call('update_texts', retitle('夜里' + current), 'another-turn')).toMatchObject({ ok: true })
    expect(texts()[0]).toBe('夜里' + byHand + ' 0-30')
  })

  it('T02 title overwrite after reopening a project requires its actual title, without a second confirmation', async () => {
    const first = await openTimelineLane()
    expect(await first.call('read_timeline')).toMatchObject({ ok: true })
    creator().updateTimelineTextClip('title', byHand)
    const saved = JSON.stringify(readCurrentWorkbenchProjectPayload())
    seedTimeline()
    expect(texts()[0]).toBe('归途 0-30')
    restoreWorkbenchProjectPayload(normalizePayload(JSON.parse(saved)))
    expect(texts()[0]).toBe(byHand + ' 0-30')
    const reopened = await openTimelineLane()
    // 重开以后没有记忆：先把现状当普通结果给它，一个字不写。
    const shown = await reopened.call('update_texts', retitle('夜里归途'))
    expect(texts()[0]).toBe(byHand + ' 0-30')
    if (!shown.ok) throw new Error('没记忆被当成了有人改过')
    expect(shown.text).toContain('nothing was changed')
    expect(shown.text).toContain(byHand)
    expect(await reopened.call('update_texts', retitle('夜里' + byHand))).toMatchObject({ ok: true })
    expect(texts()[0]).toBe('夜里' + byHand + ' 0-30')
  })

  it('T03 title edit is independent of a hand-edited caption, preserving both in one call', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('read_timeline')).toMatchObject({ ok: true })
    creator().updateTimelineTextClip('caption', '手改字幕')
    expect(texts()[1]).toBe('手改字幕 250-290')
    const reply = await lane.call('update_texts', retitle('夜里归途'))
    expect(reply).toMatchObject({ ok: true })
    expect(texts()).toEqual(['夜里归途 0-30', '手改字幕 250-290'])
  })

  it('T04 current title, then three consecutive writes, no self-conflict or forced reread', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('read_timeline')).toMatchObject({ ok: true })
    for (const name of ['第一稿', '第二稿', '定稿']) {
      expect(await lane.call('update_texts', retitle(name))).toMatchObject({ ok: true })
      expect(texts()[0]).toBe(name + ' 0-30')
    }
  })
})

describe('Timeline read visibility', () => {
  it('T05 inspecting a distant range does not grant access to an out-of-range hand edit', async () => {
    const lane = await openTimelineLane()
    const original = await lane.call('read_timeline')
    if (!original.ok) throw new Error('fixture must see the original title')
    expect(original.text).toContain('归途')
    creator().updateTimelineTextClip('title', '标题手改留下')
    const distant = await lane.call('read_timeline', { startFrame: 250, endFrame: 290 })
    if (!distant.ok) throw new Error(renderLaneToolFailure(distant.failure))
    expect(distant.text).toContain('旧字幕')
    expect(distant.text).not.toContain('标题手改留下')
    const stale = await lane.call('update_texts', retitle('归途修改'))
    expect(texts()[0]).toBe('标题手改留下 0-30')
    if (stale.ok) throw new Error('inspection granted permission outside its range')
    expect(renderLaneToolFailure(stale.failure)).toContain('标题手改留下')
  })
  it('T06 after a hand edit, a fresh read of this exact range permits a single successful edit', async () => {
    const lane = await openTimelineLane()
    expect(await lane.call('read_timeline')).toMatchObject({ ok: true })
    creator().updateTimelineTextClip('title', '标题手改留下')
    const here = await lane.call('read_timeline', { startFrame: 0, endFrame: 30 })
    if (!here.ok) throw new Error(renderLaneToolFailure(here.failure))
    expect(here.text).toContain('标题手改留下')
    expect(await lane.call('update_texts', retitle('夜里标题手改留下'))).toMatchObject({ ok: true })
    expect(texts()[0]).toBe('夜里标题手改留下 0-30')
  })
})

describe('Precomputed calls versus an actual follow-up response', () => {
  it('撤销分镜后重新读时间轴，下一轮连续两批字幕全部写入并一步撤销', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nomi-lane-memory-'))
    cleanups.push(() => fs.rm(projectDir, { recursive: true, force: true }))
    // 长读数才会走上下文去重。撤销分镜后，时间轴与第一次读到的内容逐字相同。
    creator().updateTimelineTextClip('title', '最后一班列车开往春天。'.repeat(110))
    const first = texts()
    const batch = (from: number) => ({ texts: Array.from({ length: 6 }, (_, i) => ({
      style: 'caption', text: '新增字幕' + (from + i), startFrame: (from + i) * 20, endFrame: (from + i + 1) * 20,
    })) })
    const http = await createHttpFixture([
      { type: 'tool', calls: [{ id: 'before-split', name: 'read_timeline', arguments: {} }] },
      { type: 'tool', calls: [{ id: 'split', name: 'split_clips', arguments: { splits: [{ clipId: 'clip-a', atFrame: 120 }] } }] },
      { type: 'text', text: '剪好了。' },
      { type: 'tool', calls: [{ id: 'after-undo', name: 'read_timeline', arguments: {} }] },
      { type: 'tool', calls: [{ id: 'batch-one', name: 'add_texts', arguments: batch(0) }] },
      { type: 'tool', calls: [{ id: 'batch-two', name: 'add_texts', arguments: batch(6) }] },
      { type: 'text', text: '结束' },
    ])
    cleanups.push(http.close)
    const { tools, toolLifecycle } = await openTimelineLane()
    const lane = await openLane({ fetch: globalThis.fetch, projectDir, systemPrompt: '剪辑', tools, toolLifecycle,
      model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
      approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' as const }) } })
    cleanups.push(() => lane.close())
    await lane.execute({ kind: 'prompt', text: '剪开第一段。' })
    expect(clips()).toHaveLength(4)
    creator().undoTimeline()
    expect(clips()).toEqual(START)
    await lane.execute({ kind: 'prompt', text: '分两批给它加十二条字幕。' })
    expect(http.requests).toHaveLength(7)
    expect(texts().filter(text => text.startsWith('新增字幕'))).toHaveLength(12)
    creator().undoTimeline()
    expect(texts()).toEqual(first)
  })

  for (const stale of [true, false]) {
    it(stale ? 'T07 the second stale call in one assistant message has not seen the first refusal'
      : 'T08 two consecutive writes from the same assistant succeed when no creator intervenes', async () => {
      const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nomi-batch-edit-'))
      cleanups.push(async () => {
        if (path.dirname(path.resolve(projectDir)) !== path.resolve(os.tmpdir()) || !path.basename(projectDir).startsWith('nomi-batch-edit-')) throw new Error('test root')
        await fs.rm(projectDir, { recursive: true, force: true })
      })
      const hand = '手写的标题不要抹掉'
      const http = await createHttpFixture([
        { type: 'tool', calls: [{ id: 'first', name: 'read_timeline', arguments: {} }] },
        { type: 'tool', calls: [
          { id: 'second', name: 'update_texts', arguments: retitle('第一个写法') },
          { id: 'third', name: 'update_texts', arguments: retitle('第二个写法') },
        ], beforeFinish: async () => { if (stale) creator().updateTimelineTextClip('title', hand) } },
        { type: 'text', text: '结束' },
      ])
      cleanups.push(http.close)
      const { tools, toolLifecycle } = await openTimelineLane()
      const lane = await openLane({ fetch: globalThis.fetch, projectDir, systemPrompt: '剪辑', tools, toolLifecycle,
        model: { kind: 'openai-compatible', providerId: 'fixture', modelId: 'fixture', baseURL: http.baseURL, authType: 'api-key', apiKey: 'fixture' },
        approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' as const }) } })
      cleanups.push(() => lane.close())
      await lane.execute({ kind: 'prompt', text: '请读时间轴再依次修改标题两次。' })
      expect(http.requests[1].raw).toContain('归途')
      expect(http.requests[1].raw).not.toContain(hand)
      expect(http.requests).toHaveLength(3)
      if (stale) expect(http.requests[2].raw).toContain(hand)
      expect(texts()[0]).toBe((stale ? hand : '第二个写法') + ' 0-30')
      if (!stale) expect(lane.projection().parts.flatMap((part) => part.kind === 'tool' ? [part.toolCall.status] : []))
        .toEqual(['completed', 'completed', 'completed'])
    })
  }
})
it('T09 removing a video never shows the model an unrelated title', async () => {
  const lane = await openTimelineLane()
  expect(await lane.call('remove_clips', remove('clip-c'))).toMatchObject({ ok: true })
  expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true, text: expect.stringMatching(/nothing was changed[\s\S]*归途/) })
  expect(texts()[0]).toBe('归途 0-30')
  expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true })
})

it('T11 an earlier read dispatched after a sibling write cannot undo that receipt in memory', () => {
  const memory = createLaneEditMemory()
  memory.modelInput('first', [])
  const reader = memory.reader('read')
  const target = ['timeline', 'text', 'title'] as const
  const cell = { target, field: 'text', stamp: 'original', coverage: 'full' as const }
  reader.show({ now: 'earlier', fields: [cell] })
  const saved = { ...cell, stamp: 'my change' }
  memory.written({ origin: reader.origin, writes: [saved] })
  memory.modelInput('first', [{ role: 'toolResult', toolCallId: 'read', content: [{ type: 'text', text: 'earlier' }] }])
  expect(reader.capture([target]).fields).toEqual([saved])
})

it('一条消息里先读、再回到留过的一版：手里拿着的是回去以后这一版', async () => {
  const memory = createLaneEditMemory()
  memory.modelInput('first', [])
  const did = (name: string, toolCallId: string, outcome: object) => memory.watch({ name, execute: async () => ({ ok: true, ...outcome }) } as unknown as LaneToolDescriptor)
    .execute({}, { toolCallId, signal: new AbortController().signal } as never)
  await did('read_timeline', 'read', { text: 'earlier', details: {}, observed: { fields: [], revision: 'before' } })
  await did('undo', 'back', { text: 'went back', details: { operation: 'undo_timeline_edit', revision: 'after', changeId: 'version:v1:kept', previousCut: 'version:v1:replaced' } })
  memory.modelInput('first', [{ role: 'toolResult', toolCallId: 'read', content: [{ type: 'text', text: 'earlier' }] }])
  expect(memory.seen()).toBe('after')
  expect(memory.lastChange()).toBe('version:v1:replaced')
})

it('T12 pi clones the visible tool result on each request, but a clipped replacement must lose access', () => {
  const memory = createLaneEditMemory()
  memory.modelInput('same', [])
  const reader = memory.reader('look')
  const target = ['timeline', 'text', 'title'] as const
  const cell = { target, field: 'text', stamp: 'one', coverage: 'full' as const }
  const text = '她抬手，手里有一朵花'
  reader.show({ now: text, fields: [cell] })
  const reply = { role: 'toolResult', toolCallId: 'look', content: [{ type: 'text', text }] }
  const allowed = () => checkSeenWrite(reader.origin, reader.capture([target]), [
    { ...cell, effect: 'replace', next: 'two', result: 'exact' },
  ]).action === 'apply'
  memory.modelInput('same', [reply])
  expect(allowed()).toBe(true)
  memory.modelInput('same', [structuredClone(reply)])
  expect(allowed()).toBe(true)
  memory.modelInput('same', [{ ...reply, content: [{ type: 'text', text: text.slice(0, -1) }] }])
  expect(allowed()).toBe(false)
  memory.modelInput('same', [structuredClone(reply)])
  expect(allowed()).toBe(false)
})

it('T10 only a complete correction sent to the same conversation grants a retry', () => {
  const memory = createLaneEditMemory({ immutableProjectUuid: 'one', projectGeneration: 1 })
  const target = ['timeline', 'text', 'title'] as const
  const now = '归途中我给自己取了个新名字'
  const fields = [{ target, field: 'text', stamp: 'same', coverage: 'full' as const }]
  const push = (text: string, id = 'one') => memory.modelInput(id, [{ role: 'toolResult', toolCallId: 'look', content: [{ type: 'text', text }] }])
  memory.modelInput('one', [])
  const reader = memory.reader('look')
  reader.show({ now, fields })
  push(now.slice(0, 8))
  expect(reader.capture([target]).fields).toEqual([])
  reader.show({ now, fields })
  push(now)
  expect(reader.capture([target]).fields).toEqual(fields)
  push(now, 'two')
  reader.show({ now, fields })
  memory.written({ origin: reader.origin, writes: fields })
  memory.delivered({ fields }, 'one')
  push(now, 'two')
  expect(memory.reader('look').capture([target]).fields).toEqual([])
})

describe('I135-range · 标题的删除依据', () => {
  const here = { startFrame: 0, endFrame: 30 }
  const away = { startFrame: 250, endFrame: 290 }
  const hand = '归途，留着纱布'
  const showsHandEdit = (result: LaneToolOutcome) => {
    if (result.ok) throw new Error('旧判断越过了手改')
    expect(result.failure.code).toBe('timeline_edited_since_seen')
    expect(renderLaneToolFailure(result.failure)).toContain(hand)
  }
  const history = () => creator().timelineHistory.entries.pastStates.length
  const readTitle = async (lane: Awaited<ReturnType<typeof openTimelineLane>>, title = '归途') => {
    const result = await lane.call('read_timeline', here)
    if (!result.ok) throw new Error(renderLaneToolFailure(result.failure))
    expect(JSON.parse(result.text)).toMatchObject({ operation: 'inspect_timeline_range',
      revision: expect.any(String), textClips: [{ id: 'title', text: title }] })
    return result.text
  }

  it('只看开头后创作者改标题，沿用旧判断不能删；读到新标题后能删并撤回', async () => {
    const lane = await openTimelineLane()
    await readTitle(lane)
    creator().updateTimelineTextClip('title', hand)
    const before = history()
    const stale = await lane.call('remove_clips', remove('title'))
    expect([texts(), history()]).toEqual([[hand + ' 0-30', '旧字幕 250-290'], before])
    showsHandEdit(stale)
    await readTitle(lane, hand)
    expect(await lane.call('remove_clips', remove('title'))).toMatchObject({ ok: true })
    expect(texts()).toEqual(['旧字幕 250-290'])
    expect(await lane.call('undo')).toMatchObject({ ok: true })
    expect([texts(), clips()]).toEqual([[hand + ' 0-30', '旧字幕 250-290'], START])
  })

  it.each([false, true])('当前区间读到的标题可以一次删，先前有整轴读 = %s', async earlier => {
    const lane = await openTimelineLane()
    if (earlier) {
      await lane.call('read_timeline')
      creator().updateTimelineTextClip('title', hand)
    }
    await readTitle(lane, earlier ? hand : '归途')
    expect(await lane.call('remove_clips', remove('title'))).toMatchObject({ ok: true })
    expect([clips(), texts()]).toEqual([START, ['旧字幕 250-290']])
  })

  it('旁写标题成功不能替手改字幕背书', async () => {
    const lane = await openTimelineLane()
    await lane.call('read_timeline')
    creator().updateTimelineTextClip('caption', hand)
    expect(await lane.call('update_texts', retitle('回家'))).toMatchObject({ ok: true })
    const stale = await lane.call('remove_clips', remove('caption'))
    expect(texts()).toEqual(['回家 0-30', hand + ' 250-290'])
    showsHandEdit(stale)
  })

  it('没见过标题的混删先返回现状；只看远处不会刷新旧标题', async () => {
    const lane = await openTimelineLane()
    await lane.call('read_timeline', away)
    const batch = remove('clip-c', 'title')
    const first = await lane.call('remove_clips', batch)
    expect([clips(), texts(), history()]).toEqual([START, ['归途 0-30', '旧字幕 250-290'], 0])
    expect(first).toMatchObject({ ok: true, text: expect.stringMatching(/nothing was changed[\s\S]*归途/) })
    creator().updateTimelineTextClip('title', hand)
    await lane.call('read_timeline', away)
    showsHandEdit(await lane.call('remove_clips', batch))
    expect([clips(), texts()[0]]).toEqual([START, hand + ' 0-30'])
    expect(await lane.call('remove_clips', batch)).toMatchObject({ ok: true })
    expect([clips(), texts()]).toEqual([START.slice(0, 2), ['旧字幕 250-290']])
  })

  it('重开首次可删纯视频，静默读取和撤销都不能让未读标题变成已读', async () => {
    await readTitle(await openTimelineLane())
    creator().updateTimelineTextClip('title', hand)
    const saved = JSON.stringify(readCurrentWorkbenchProjectPayload())
    seedTimeline()
    restoreWorkbenchProjectPayload(normalizePayload(JSON.parse(saved)))
    const lane = await openTimelineLane()
    await lane.call('remove_clips', remove('clip-c'))
    expect(clips()).toEqual(START.slice(0, 2))
    await lane.call('undo')
    expect(clips()).toEqual(START)
    expect(await lane.call('remove_clips', remove('title'))).toMatchObject({ ok: true, text: expect.stringContaining('nothing was changed') })
    expect(texts()[0]).toBe(hand + ' 0-30')
    await lane.call('remove_clips', remove('title'))
    expect(texts()).toEqual(['旧字幕 250-290'])
  })

  it('区间读结果被截断、同一消息连删两次，都须等正确调用的现状送达', async () => {
    const lane = await openTimelineLane()
    const calls = vi.spyOn(lane.toolLifecycle, 'prepare')
    await lane.toolLifecycle.modelInput('s', [])
    const send = (text: string) => lane.toolLifecycle.modelInput('s', [{ role: 'toolResult',
      toolCallId: calls.mock.calls.at(-1)![0].toolCallId, content: [{ type: 'text', text }] }])
    await send((await readTitle(lane)).slice(0, -1))
    for (const attempt of [1, 2]) {
      const result = await lane.call('remove_clips', remove('title'))
      expect(result).toMatchObject({ ok: true, text: expect.stringContaining('nothing was changed') })
      expect(texts()[0]).toBe('归途 0-30')
      if (attempt === 2 && result.ok) await send(result.text)
    }
    await lane.call('remove_clips', remove('title'))
    expect(texts()).toEqual(['旧字幕 250-290'])
  })

  it('区间读后改镜头，旧裁剪不能从内部读自动续版', async () => {
    const lane = await openTimelineLane()
    await readTitle(lane)
    creator().resizeTimelineClip('clip-a', 'right', -30)
    const before = clips()
    expect(before[0]).toBe('clip-a 0-210')
    expect(await lane.call('set_clip_properties', { items: [{ clipId: 'clip-a', durationFrames: 60 }] }))
      .toMatchObject({ ok: false, failure: { code: 'timeline_edited_since_seen' } })
    expect(clips()).toEqual(before)
  })

  it('删标题已经获准，实际执行前手改仍由内核拦下', async () => {
    const lane = await openTimelineLane()
    await readTitle(lane)
    const call = { toolName: 'remove_clips', toolCallId: 'delayed', args: remove('title') }
    const { signal } = new AbortController()
    await lane.toolLifecycle.prepare(call, signal)
    await lane.toolLifecycle.approved(call, async () => undefined)
    creator().updateTimelineTextClip('title', hand)
    const before = history()
    try {
      const tool = lane.tools.find(item => item.name === call.toolName)!
      const result = await tool.execute(call.args, { toolCallId: call.toolCallId, signal })
      showsHandEdit(result)
      expect([texts()[0], history()]).toEqual([hand + ' 0-30', before])
    } finally { lane.toolLifecycle.settled(call) }
  })

  it('区间读后的独立改字保留远处手改，不能借新版本删掉它', async () => {
    const lane = await openTimelineLane()
    await readTitle(lane)
    creator().updateTimelineTextClip('caption', hand)
    await lane.call('update_texts', retitle('回家'))
    expect(texts()).toEqual(['回家 0-30', hand + ' 250-290'])
    expect(await lane.call('remove_clips', remove('caption'))).toMatchObject({ ok: true, text: expect.stringContaining('nothing was changed') })
    expect(texts()).toEqual(['回家 0-30', hand + ' 250-290'])
  })

  it.each(['user', 'assistant'])('缩放、字体和位置由 %s 恢复默认后可以续改，保留未写的轴', async who => {
    creator().updateTimelineTextClipTransform('title', { position: { x: 0.3, y: 0.6 }, scale: 1.2 })
    creator().updateTimelineTextClipFont('title', 'songti')
    const lane = await openTimelineLane()
    await readTitle(lane)
    const layout = (patch: object) => lane.call('update_texts', { items: [{ clipId: 'title', ...patch }] })
    const next = { scale: 1.3, x: 0.4, fontFamily: 'kaiti' }
    if (who === 'user') {
      creator().updateTimelineTextClipTransform('title', { position: { x: 0.5, y: 0.5 }, scale: 1 })
      creator().updateTimelineTextClipFont('title', 'default')
      expect(await layout(next)).toMatchObject({ ok: false, failure: { code: 'timeline_edited_since_seen' } })
    } else {
      expect(await layout({ scale: 1, x: 0.5, y: 0.5, fontFamily: 'default' })).toMatchObject({ ok: true })
    }
    expect(await layout(next)).toMatchObject({ ok: true })
    expect(creator().timeline.textClips[0]).toMatchObject({ scale: 1.3, position: { x: 0.4, y: 0.5 }, fontFamily: 'kaiti' })
  })
})
