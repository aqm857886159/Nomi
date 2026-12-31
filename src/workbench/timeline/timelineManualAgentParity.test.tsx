// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { timelineEditOf, type TimelineToolName } from '../../../electron/shared/timeline/timelineTools'
import oldProject from '../../../tests/fixtures/old-user-data/projects/v0.25.1-timeline/project/.nomi/project.json'
import { adoptGenerationNode } from '../adoption/adoptGenerationNode'
import { resetAdoptionRegistry } from '../adoption/adoptionProposalRegistry'
import type { AssetRef } from '../assets/assetTypes'
import { arrangeStoryboardToTimeline } from '../generationCanvas/agent/sendStoryboardToTimeline'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { emptyClipNodeMeta, type ClipNodeMeta } from '../generationCanvas/nodes/clipNodeModel'
import { clipNodeTimelineFromMeta, moveClipNode, removeClipNode, resizeClipNode } from '../generationCanvas/nodes/clipNodeSequence'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createTimelineHistory } from '../history/historyMiddleware'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { executeTimelineWriteTarget } from './agent/timelineCapabilityTarget'
import { addAssetToTimelineEnd } from './addAssetToTimeline'
import { timelineContentOf, timelineRevision, validateTimeline } from './kernel/timelineKernel'
import { TimelineContextMenu } from './TimelineContextMenu'
import { viewedAspect } from './composition'
import { loadTimeline, saveTimeline, type KernelTimeline } from './kernel/timelineSavedForm'
import type { TimelineClip, TimelineState, TimelineTextClip, TimelineTransition } from './timelineTypes'

// 对拍：同一个动作，手动入口、画布剪辑节点、Agent 三边落到同一条时间轴，并且一步撤销回到原样。
// 每条都同时要「动作真的做成了」（什么都不做会红）和「三边一样」（各写一套会红）。
// 方向检查：docs/engineering/direction-checks/2026-12-22-timeline-edit-rules-one-home.md

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../project/projectCanvasReadSurface', async (importOriginal) => ({
  ...await importOriginal<typeof import('../project/projectCanvasReadSurface')>(),
  isProjectExecutionContextCurrent: () => true,
}))
vi.mock('../../media/videoDurationProbe', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../media/videoDurationProbe')>(),
  readImageAspectRatio: async () => null,
  readVideoMetadata: async () => ({ durationSeconds: 2, aspectRatio: undefined }),
}))

const store = () => useWorkbenchStore.getState()
const live = () => store().timeline

function clip(id: string, startFrame: number, endFrame: number, patch: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id, type: 'video', sourceNodeId: `node-${id}`, label: id, url: `nomi-local://${id}.mp4`,
    startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0, ...patch,
  }
}

function caption(id: string, startFrame: number, endFrame: number): TimelineTextClip {
  return { id, text: id, style: 'caption', startFrame, endFrame }
}

const dissolve = (fromClipId: string, toClipId: string): TimelineTransition => ({ fromClipId, toClipId, type: 'dissolve', durationFrames: 6 })

const timelineOf = (clips: TimelineClip[], extra: Partial<Pick<TimelineState, 'textClips' | 'transitions'>> = {}): KernelTimeline =>
  loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips }], ...extra }).timeline

function open(timeline: KernelTimeline): KernelTimeline {
  useWorkbenchStore.setState({
    timeline, timelinePlayheadFrame: timeline.playheadFrame, timelineHistory: createTimelineHistory(),
    selectedTimelineClipIds: [], detachedTimelineClips: {},
  })
  return timeline
}

const videoClips = (timeline: TimelineState) => timeline.tracks.find((track) => track.id === 'videoTrack')?.clips ?? []
/** 画布剪辑节点只有一条自己的轨，编号和预览页的不同。 */
const nodeClips = (meta: ClipNodeMeta) => clipNodeTimelineFromMeta(meta).tracks[0].clips
const find = (timeline: TimelineState, id: string) => timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === id)
const problems = (timeline: TimelineState) => validateTimeline(timeline).diagnostics.map((item) => item.code)

/** 界面手势的包法：按下记一次，松手收一次，整段拖动只占一步撤销。 */
function gesture(run: () => void): void {
  const token = store().captureTimelineUndo()
  run()
  store().commitTimelineGesture(token)
  store().timelineHistory.finishGesture(token)
}

function manual(base: KernelTimeline, run: () => void): KernelTimeline {
  open(base)
  run()
  return live()
}

let plan = 0
/** Agent 发的一次工具调用：写法照工具表，转成什么操作由工具表说。 */
type AgentCall = readonly [tool: TimelineToolName, args: object]
function send([tool, args]: AgentCall) {
  plan += 1
  const baseRevision = timelineRevision(live())
  return executeTimelineWriteTarget({
    input: { operation: 'apply_edit_plan', planId: `plan-${plan}`, baseRevision, summary: '对拍', operations: timelineEditOf(tool, args)!.operations },
    target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision: baseRevision } },
    projectId: 'project-parity', receiptProposalId: `proposal-${plan}`, approvalId: `approval-${plan}`, actionHash: 'a'.repeat(64),
    signal: new AbortController().signal, assertCurrent: () => undefined,
  })
}
async function agent(base: KernelTimeline | null, ...call: AgentCall): Promise<KernelTimeline> {
  if (base) open(base)
  expect(await send(call), 'Agent 这一步应当做成').toMatchObject({ ok: true, applied: true })
  return live()
}

function clipNode(clips: TimelineClip[]): ClipNodeMeta {
  return {
    ...emptyClipNodeMeta(),
    sourceNodeIds: clips.map((item) => item.id),
    clips: clips.map((item) => ({
      id: item.id, type: 'video' as const, label: item.label, url: item.url ?? '',
      durationSeconds: item.frameCount / 30, trimStart: 0, trimEnd: item.frameCount / 30,
      timelineStartFrame: item.startFrame, timelineEndFrame: item.endFrame,
      offsetStartFrame: item.offsetStartFrame, offsetEndFrame: item.offsetEndFrame,
    })),
  }
}
const spans = (clips: TimelineClip[]) => clips.map((item) => ({
  id: item.id.replace(/^clip-/, ''), startFrame: item.startFrame, endFrame: item.endFrame,
  offsetStartFrame: item.offsetStartFrame, offsetEndFrame: item.offsetEndFrame,
}))

/** 挪一段的四条路。Agent 这条不要求真的动了：停在原处也是答案。 */
const MOVE_ROUTES: Array<[string, (base: KernelTimeline, id: string, startFrame: number) => TimelineClip[] | Promise<TimelineClip[]>]> = [
  ['拖动', (base, id, startFrame) => videoClips(manual(base, () => gesture(() => store().dragTimelineClipTo(id, startFrame))))],
  ['方向键', (base, id, startFrame) => videoClips(manual(base, () => store().nudgeTimelineClip(id, startFrame - find(base, id)!.startFrame)))],
  ['Agent', async (base, id, startFrame) => {
    open(base)
    await send(['move_clips', { moves: [{ clipId: id, startFrame }] }])
    return videoClips(live())
  }],
  ['画布剪辑节点', (base, id, startFrame) => nodeClips(moveClipNode(clipNode(videoClips(base)), `clip-${id}`, startFrame))],
]

beforeEach(() => resetAdoptionRegistry())

it.each(['手动', 'Agent'])('%s 给 0.25.1 三镜旧片加竖版：原片不动，一步撤销、重做并读回竖版', async (actor) => {
  const original = oldProject.payload.timeline
  const before = JSON.stringify(original)
  const { timeline, unread } = loadTimeline(original)
  expect(unread).toBeNull()
  expect(JSON.stringify(saveTimeline(timeline, unread))).toBe(before)
  const edited = actor === '手动'
    ? manual(timeline, () => store().setCompositionAspect('9:16'))
    : await agent(timeline, 'set_aspect_ratio', { aspectRatio: '9:16' })
  expect(viewedAspect(edited)).toBe('9:16')
  const after = saveTimeline(edited, unread)
  expect(after).toEqual({ ...original, aspectAuthority: 'explicit', otherAspects: ['9:16'], viewAspect: '9:16' })
  const saved = JSON.stringify(after)
  expect(store().timelineHistory.entries.pastStates).toHaveLength(1)
  store().undoTimeline()
  expect(viewedAspect(live())).toBe('16:9')
  expect(JSON.stringify(saveTimeline(live(), unread))).toBe(before)
  store().redoTimeline()
  expect(viewedAspect(live())).toBe('9:16')
  const redone = JSON.stringify(saveTimeline(live(), unread))
  expect(redone).toBe(saved)
  expect(viewedAspect(loadTimeline(JSON.parse(redone)).timeline)).toBe('9:16')
})

describe('移动', () => {
  const base = timelineOf([clip('a', 0, 60), clip('b', 60, 120), clip('c', 150, 210)])

  it('拖到空位：片段停在目标帧，手动和 Agent 一样', async () => {
    const dragged = manual(base, () => gesture(() => store().dragTimelineClipTo('c', 300)))
    expect(find(dragged, 'c')?.startFrame).toBe(300)
    expect(timelineContentOf(await agent(base, 'move_clips', { moves: [{ clipId: 'c', startFrame: 300 }] }))).toEqual(timelineContentOf(dragged))
  })

  it('压到别的片段：片段真的动了，手动和 Agent 一样', async () => {
    const dragged = manual(base, () => gesture(() => store().dragTimelineClipTo('c', 20)))
    expect(find(dragged, 'c')?.startFrame).not.toBe(150)
    expect(problems(dragged)).toEqual([])
    expect(timelineContentOf(await agent(base, 'move_clips', { moves: [{ clipId: 'c', startFrame: 20 }] }))).toEqual(timelineContentOf(dragged))
  })

  it('压到别的片段：画布剪辑节点里拖和预览页里拖一样', () => {
    const dragged = manual(base, () => gesture(() => store().dragTimelineClipTo('c', 20)))
    const inNode = nodeClips(moveClipNode(clipNode(videoClips(base)), 'clip-c', 20))
    expect(spans(inNode)).toEqual(spans(videoClips(dragged)))
    expect(spans(inNode)).not.toEqual(spans(videoClips(base)))
  })

  // a 0–90、b 90–180、c 200–290：b 往前拖 1 帧，前面没有空位，应当停在 90。以前会往反方向跳到 110。
  describe('前面紧挨着别人、后面有空档的一段往前拖一点', () => {
    const tight = timelineOf([clip('a', 0, 90), clip('b', 90, 180), clip('c', 200, 290)])
    const loose = timelineOf([clip('a', 0, 90), clip('b', 100, 190), clip('c', 210, 300)])
    it.each(MOVE_ROUTES)('%s：没有空位停在原处，有空位就挪过去，别人都不动', async (_name, move) => {
      const starts = (clips: TimelineClip[]) => clips.map((item) => item.startFrame)
      expect(starts(await move(tight, 'b', 89))).toEqual([0, 90, 200])
      expect(starts(await move(loose, 'b', 95))).toEqual([0, 95, 210])
      expect(starts(await move(loose, 'b', 80))).toEqual([0, 90, 210])
    })
  })

  // 以前拿两段的中点比中点：一样长的正好对上，算没越过；长的永远过不了短的。都弹回原处。
  describe.each([
    ['两段等长，前一段挪到后一段开头：两段对调', [clip('a', 0, 120), clip('b', 120, 240)], 'a', 120, ['b 0', 'a 120']],
    ['两段等长，后一段挪到最前：排第一', [clip('a', 0, 120), clip('b', 120, 240)], 'b', 0, ['b 0', 'a 120']],
    ['三段等长，第一段挪到第三段开头：排最后', [clip('a', 0, 120), clip('b', 120, 240), clip('c', 240, 360)], 'a', 240, ['b 0', 'c 120', 'a 240']],
    ['前短后长，长的挪到最前：排第一', [clip('a', 0, 150), clip('b', 150, 450)], 'b', 0, ['b 0', 'a 300']],
    ['前长后短，短的挪到最前：排第一', [clip('a', 0, 300), clip('b', 300, 450)], 'b', 0, ['b 0', 'a 150']],
    ['后面有空位，换过去停在落点上，再后面的不动', [clip('a', 0, 120), clip('b', 120, 240), clip('c', 300, 420)], 'a', 120, ['b 0', 'a 120', 'c 300']],
  ])('%s', (_name, clips, id, startFrame, expected) => {
    it.each(MOVE_ROUTES)('%s', async (_route, move) => {
      expect(spans(await move(timelineOf(clips), id, startFrame)).map((item) => `${item.id} ${item.startFrame}`)).toEqual(expected)
    })
  })

  it('带转场的片段拖远：接不上的转场不留下，手动和 Agent 一样', async () => {
    const joined = timelineOf([clip('a', 0, 60), clip('b', 60, 120)], { transitions: [dissolve('a', 'b')] })
    const dragged = manual(joined, () => gesture(() => store().dragTimelineClipTo('b', 200)))
    expect(find(dragged, 'b')?.startFrame).toBe(200)
    expect(dragged.transitions ?? []).toEqual([])
    expect(timelineContentOf(await agent(joined, 'move_clips', { moves: [{ clipId: 'b', startFrame: 200 }] }))).toEqual(timelineContentOf(dragged))
  })
})

describe('删除', () => {
  const base = timelineOf([clip('a', 0, 60), clip('b', 60, 120), clip('c', 150, 210)])
  const byKey = (ripple: boolean) => () => {
    useWorkbenchStore.setState({ selectedTimelineClipIds: ['b'] })
    if (ripple) store().removeTimelineClips(['b'], true)
    else store().removeTimelineClips(store().selectedTimelineClipIds, false)
  }

  it.each([['留空隙', false, 150], ['合拢空隙', true, 90]] as const)('%s：手动和 Agent 一样，一步撤销回到原样', async (_name, ripple, cStart) => {
    const removed = manual(base, byKey(ripple))
    expect(find(removed, 'b')).toBeUndefined()
    expect(find(removed, 'c')?.startFrame).toBe(cStart)
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
    expect(timelineContentOf(await agent(base, 'remove_clips', { clipIds: ['b'], ...(ripple ? { ripple: true } : {}) }))).toEqual(timelineContentOf(removed))
  })
})

describe('切开', () => {
  const faded = timelineOf([clip('a', 0, 90, { audio: { fadeInFrames: 30, fadeOutFrames: 30 } }), clip('b', 90, 150)])

  it('切开带淡入淡出的片段：切完还能继续剪', () => {
    const split = manual(faded, () => store().splitTimelineClip('a', 20))
    expect(videoClips(split).map((item) => [item.startFrame, item.endFrame])).toEqual([[0, 20], [20, 90], [90, 150]])
    expect(problems(split)).toEqual([])
    store().removeTimelineClips(['b'], false)
    expect(find(live(), 'b')).toBeUndefined()
  })

  it('切开带淡入淡出的片段：Agent 也切得开', async () => {
    const split = await agent(faded, 'split_clips', { splits: [{ clipId: 'a', atFrame: 20 }] })
    expect(videoClips(split).map((item) => [item.startFrame, item.endFrame])).toEqual([[0, 20], [20, 90], [90, 150]])
  })

  it.each([
    ['手动', () => store().splitTimelineClip('a', 30)],
    ['Agent', async () => { await agent(null, 'split_clips', { splits: [{ clipId: 'a', atFrame: 30 }] }) }],
  ])('切开转场前面的片段：转场跟着挨着它的那一半（%s）', async (_name, run) => {
    open(timelineOf([clip('a', 0, 60), clip('b', 60, 120)], { transitions: [dissolve('a', 'b')] }))
    await run()
    const split = live()
    const beforeB = videoClips(split).find((item) => item.endFrame === 60)
    expect(videoClips(split)).toHaveLength(3)
    expect(split.transitions).toEqual([dissolve(beforeB!.id, 'b')])
  })
})

describe('裁剪', () => {
  // 素材共 90 帧，左边裁掉 10、右边裁掉 20，露出 60 帧。
  const base = timelineOf([clip('a', 90, 150, { frameCount: 90, offsetStartFrame: 10, offsetEndFrame: 20 })])

  it('左边往外拉过素材开头：停在素材开头，不会拉出没有画面的帧', async () => {
    const trimmed = manual(base, () => gesture(() => store().resizeTimelineClip('a', 'left', -30)))
    expect(timelineContentOf(await agent(base, 'set_clip_properties', { items: [{ clipId: 'a', trimStartFrames: -30 }] }))).toEqual(timelineContentOf(trimmed))
    expect(find(trimmed, 'a')).toMatchObject({ startFrame: 80, endFrame: 150, offsetStartFrame: 0 })
  })

  it('左边往外拉过素材开头：画布剪辑节点也停在素材开头', () => {
    const inNode = nodeClips(resizeClipNode(clipNode(videoClips(base)), 'clip-a', 'left', -30))
    expect(inNode[0]).toMatchObject({ startFrame: 80, endFrame: 150, offsetStartFrame: 0 })
  })

  it('右边裁掉的能再拉回来，手动和 Agent 一样', async () => {
    const trimmed = manual(base, () => gesture(() => store().resizeTimelineClip('a', 'right', 10)))
    expect(find(trimmed, 'a')).toMatchObject({ endFrame: 160, offsetEndFrame: 10 })
    expect(timelineContentOf(await agent(base, 'set_clip_properties', { items: [{ clipId: 'a', durationFrames: 70 }] }))).toEqual(timelineContentOf(trimmed))
  })
})

describe('字幕', () => {
  const base = timelineOf([clip('a', 0, 120)], { textClips: [caption('t1', 0, 30), caption('t2', 40, 70)] })

  it('把字幕右边拉长到压住下一条：拉长了但不重叠，Agent 之后还能改时间轴', async () => {
    const resized = manual(base, () => gesture(() => store().retimeTimelineTextClip('t1', 0, 60)))
    const [first, second] = [resized.textClips.find((item) => item.id === 't1')!, resized.textClips.find((item) => item.id === 't2')!]
    expect(first.startFrame).toBe(0)
    expect(first.endFrame).toBeGreaterThan(30)
    expect(first.endFrame).toBeLessThanOrEqual(second.startFrame)
    expect(find(await agent(null, 'move_clips', { moves: [{ clipId: 'a', startFrame: 10 }] }), 'a')?.startFrame).toBe(10)
  })
})

describe('字幕和配音跟着镜头走', () => {
  const base = loadTimeline({
    tracks: [
      { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 100), clip('b', 100, 200), clip('c', 200, 300)] },
      { id: 'audioTrack', type: 'audio', clips: [clip('voice', 110, 170, { type: 'audio' })] },
    ],
    textClips: [caption('ta', 10, 60), caption('tb', 160, 190), caption('tc', 210, 260)],
  }).timeline
  const rightClick = (clipId: string, item: string) => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    act(() => root.render(<TimelineContextMenu target={{ kind: 'clip', clipId, trackId: 'videoTrack' }} x={0} y={0} onClose={() => undefined} onFeedback={() => undefined} />))
    act(() => document.querySelector<HTMLElement>(`[data-menu-item="${item}"]`)!.click())
    act(() => root.unmount())
    host.remove()
  }

  it.each<[string, () => void, AgentCall, (node: ClipNodeMeta) => ClipNodeMeta, Record<string, number>]>([
    ['拖动换次序', () => gesture(() => store().dragTimelineClipTo('a', 250)), ['move_clips', { moves: [{ clipId: 'a', startFrame: 250 }] }],
      (node) => moveClipNode(node, 'clip-a', 250), { tb: 60, tc: 110, ta: 210, voice: 10 }],
    ['正好拖到片尾那一帧', () => gesture(() => store().dragTimelineClipTo('a', 300)), ['move_clips', { moves: [{ clipId: 'a', startFrame: 300 }] }],
      (node) => moveClipNode(node, 'clip-a', 300), { tb: 60, tc: 110, ta: 210, voice: 10 }],
    ['拖到某一镜前面', () => gesture(() => store().dragTimelineClipTo('c', 100)), ['move_clips', { moves: [{ clipId: 'c', beforeClipId: 'b' }] }],
      (node) => moveClipNode(node, 'clip-c', 100), { ta: 10, tc: 110, tb: 260, voice: 210 }],
    ['右键靠拢删', () => rightClick('a', 'delete'), ['remove_clips', { clipIds: ['a'], ripple: true }],
      (node) => removeClipNode(node, 'clip-a'), { tb: 60, tc: 110, voice: 10 }],
    ['拖右边裁短', () => gesture(() => store().resizeTimelineClip('b', 'right', -50)), ['set_clip_properties', { items: [{ clipId: 'b', durationFrames: 50, ripple: true }] }],
      (node) => resizeClipNode(node, 'clip-b', 'right', -50, true), { ta: 10, tb: 120, tc: 160, voice: 110 }],
    ['拖右边裁短并留空', () => gesture(() => store().resizeTimelineClip('b', 'right', -50, { keepGap: true })), ['set_clip_properties', { items: [{ clipId: 'b', durationFrames: 50 }] }],
      (node) => resizeClipNode(node, 'clip-b', 'right', -50), { ta: 10, tb: 120, tc: 210, voice: 110 }],
  ])('%s：手动、Agent 逐字段相同，剪辑节点的画面也一样，各一步撤销', async (_name, byHand, call, inNode, expected) => {
    const edited = manual(base, byHand)
    const starts = Object.fromEntries([...edited.textClips, ...edited.tracks.find((track) => track.id === 'audioTrack')!.clips].map((item) => [item.id, item.startFrame]))
    expect(starts).toEqual(expected)
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
    expect(timelineContentOf(await agent(base, ...call))).toEqual(timelineContentOf(edited))
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
    expect(spans(nodeClips(inNode(clipNode(videoClips(base)))))).toEqual(spans(videoClips(edited)))
  })
})

describe('一步撤销', () => {
  const base = timelineOf([clip('a', 0, 120)], { textClips: [caption('t1', 10, 40), caption('t2', 60, 90)] })

  it.each([
    ['拖动画面取景', () => store().setTimelineClipFraming(['a'], { offsetX: 0.2 })],
    ['改字幕大小', () => store().updateTimelineTextClipTransform('t1', { scale: 1.5 })],
  ])('%s', (_name, run) => {
    const edited = manual(base, run)
    expect(timelineContentOf(edited)).not.toEqual(timelineContentOf(base))
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
  })

  it('右键「复制」字幕：字、样式、位置、大小和新版写的内容都带过去，选中新的那条', () => {
    const styled = loadTimeline({ textClips: [caption('t1', 10, 40), { ...caption('t2', 60, 90), text: '第二句', style: 'title', position: { x: 0.2, y: 0.3 }, scale: 1.5, fontFamily: 'songti', outline: { width: 2 } }] }).timeline
    open(styled)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    act(() => root.render(<TimelineContextMenu target={{ kind: 'text', textClipId: 't2' }} x={0} y={0} onClose={() => undefined} onFeedback={() => undefined} />))
    act(() => document.querySelector<HTMLElement>('[data-menu-item="duplicate"]')!.click())
    act(() => root.unmount())
    host.remove()
    const [, original, copy] = live().textClips
    expect(copy).toEqual({ ...original, id: 't2-copy', startFrame: 90, endFrame: 120 })
    expect(copy).toMatchObject({ text: '第二句', scale: 1.5, unseen: { outline: { width: 2 } } })
    expect(store().selectedTimelineClipIds).toEqual(['t2-copy'])
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(styled))
  })

  it('右键「对齐到所在镜头」', async () => {
    open(base)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    act(() => root.render(<TimelineContextMenu target={{ kind: 'text', textClipId: 't1' }} x={0} y={0} onClose={() => undefined} onFeedback={() => undefined} />))
    act(() => document.querySelector<HTMLElement>('[data-menu-item="align-to-shot"]')!.click())
    act(() => root.unmount())
    host.remove()
    // 留在这一镜里，碰到下一条就停；Agent 给同样的起止，结果一样。
    expect(live().textClips[0]).toMatchObject({ startFrame: 0, endFrame: 60 })
    const aligned = timelineContentOf(live())
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
    expect(timelineContentOf(await agent(base, 'update_texts', { items: [{ clipId: 't1', startFrame: 0, endFrame: 120 }] }))).toEqual(aligned)
    open(base)
    act(() => store().retimeTimelineTextClip('t1', 0, 120))
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
  })
})

describe('把镜头接到片尾', () => {
  const shot = (id: string, shotIndex: number, meta: Record<string, unknown>) => ({
    id, kind: 'video', shotIndex, title: id, status: 'success', position: { x: 0, y: 0 }, meta,
    result: { id: `r-${id}`, type: 'video', url: `nomi-local://${id}.mp4`, durationSeconds: 2, createdAt: 1 },
  }) as GenerationCanvasNode

  it('配乐比画面长：按钮和 Agent 逐字段相同，字幕和转场也跟着上轨', async () => {
    useGenerationCanvasStore.setState({ edges: [], nodes: [shot('n1', 1, { subtitle: '灯亮了', transition: { type: 'dissolve', durationFrames: 6 } }), shot('n2', 2, {})] })
    const base = loadTimeline({
      tracks: [{ id: 'videoTrack', type: 'video', clips: [clip('a', 0, 90)] }, { id: 'audioTrack', type: 'audio', clips: [clip('music', 0, 390, { type: 'audio' })] }],
    }).timeline
    open(base)
    await arrangeStoryboardToTimeline()
    const byButton = live()
    expect(videoClips(byButton).map((item) => [item.sourceNodeId, item.startFrame, item.endFrame])).toEqual([['node-a', 0, 90], ['n1', 90, 150], ['n2', 150, 210]])
    expect(byButton.textClips).toMatchObject([{ text: '灯亮了', startFrame: 90, endFrame: 150 }])
    expect(byButton.transitions).toHaveLength(1)
    // 片段编号是随机的：都换成来源的名字，其余逐字段比。
    const named = (timeline: KernelTimeline) => JSON.parse(videoClips(timeline).reduce((text, item) => text.replaceAll(`"${item.id}"`, `"${item.sourceNodeId}"`), JSON.stringify(timelineContentOf(timeline))))
    expect(named(await agent(base, 'add_clips', { clips: [{ sourceId: 'n1' }, { sourceId: 'n2' }] }))).toEqual(named(byButton))
  })
})

describe('换掉一镜的画面', () => {
  it('镜头重新生成后自己换上，和 Agent 换成那一版：逐字段相同，位置、长短、转场都不动', async () => {
    const result = { id: 'r2', type: 'video' as const, url: 'nomi-local://b2.mp4', durationSeconds: 2, createdAt: 2 }
    const node = { id: 'node-b', kind: 'video', title: 'b', status: 'success', position: { x: 0, y: 0 }, result } as GenerationCanvasNode
    useGenerationCanvasStore.setState({ edges: [], nodes: [node] })
    const base = timelineOf([clip('a', 0, 60), clip('b', 60, 100), clip('c', 100, 160)], { textClips: [caption('tb', 70, 90)], transitions: [dissolve('a', 'b')] })
    const regenerated = manual(base, () => store().reconcileTimelineForUpdatedNodes('node-b', result))
    expect(find(regenerated, 'b')).toMatchObject({ url: 'nomi-local://b2.mp4', startFrame: 60, endFrame: 100, frameCount: 60 })
    expect(timelineContentOf(await agent(base, 'swap_clip_media', { clipId: 'b', sourceId: 'node-b:r2' }))).toEqual(timelineContentOf(regenerated))
    expect(live().transitions).toEqual([dissolve('a', 'b')])
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
  })
})

describe('同一份素材放两次', () => {
  const picture: AssetRef = { id: 'assets/a.png', kind: 'image', name: 'a.png', renderUrl: 'nomi-local://asset/p/assets/a.png', source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'assets/a.png' } }

  it('素材库点两次「加到末尾」：两段编号不同，删一段只少一段', async () => {
    open(timelineOf([]))
    const project: ProjectExecutionContext = {
      binding: { projectId: 'p', immutableProjectUuid: '7b8948bf-f758-4e57-a2ad-31bfb40ad319', projectGeneration: 1 },
      signal: new AbortController().signal,
      assertCurrent: () => undefined,
    }
    expect(await addAssetToTimelineEnd(picture, project)).toBe(true)
    expect(await addAssetToTimelineEnd(picture, project)).toBe(true)
    const placed = live().tracks.flatMap((track) => track.clips)
    expect(placed.map((item) => item.startFrame)).toEqual([0, 90])
    expect(new Set(placed.map((item) => item.id)).size).toBe(2)
    store().removeTimelineClips([placed[0].id], false)
    expect(live().tracks.flatMap((track) => track.clips)).toHaveLength(1)
  })

  it('同一个节点放下、拖走、原位再放：两段都在', async () => {
    open(timelineOf([]))
    const node = { id: 'node-1', kind: 'image', title: 'n', status: 'success', position: { x: 0, y: 0 }, result: { id: 'r1', type: 'image', url: 'data:image/svg+xml,ok', createdAt: 1 } } as GenerationCanvasNode
    expect((await adoptGenerationNode(node, { placement: { kind: 'frame', startFrame: 0 } })).status).toBe('applied')
    store().dragTimelineClipTo(live().tracks.flatMap((track) => track.clips)[0].id, 300)
    expect((await adoptGenerationNode(node, { placement: { kind: 'frame', startFrame: 0 } })).status).toBe('applied')
    const placed = live().tracks.flatMap((track) => track.clips)
    expect(placed.map((item) => item.startFrame)).toEqual([0, 300])
    expect(new Set(placed.map((item) => item.id)).size).toBe(2)
  })
})

describe('删节点再撤销', () => {
  it('一起恢复两个相邻节点：中间的转场还是一条', () => {
    const base = open(timelineOf([clip('a', 0, 60), clip('b', 60, 120)], { transitions: [dissolve('a', 'b')] }))
    store().reconcileTimelineForDeletedNodes(['node-a', 'node-b'])
    expect(videoClips(live())).toEqual([])
    store().reconcileTimelineForRestoredNodes(['node-a', 'node-b'])
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))
  })
})

describe('手动拉长越过空当', () => {
  it('先填五帧空当，再推开七帧，一步撤销', async () => {
    const base = timelineOf([
      clip('a', 0, 20, { frameCount: 32, offsetEndFrame: 12 }),
      clip('b', 25, 45),
    ], { textClips: [caption('tb', 30, 40)] })

    const dragged = manual(base, () => gesture(() => store().resizeTimelineClip('a', 'right', 30)))
    expect(find(dragged, 'a')).toMatchObject({ endFrame: 32, offsetEndFrame: 0 })
    expect(find(dragged, 'b')).toMatchObject({ startFrame: 32, endFrame: 52 })
    expect(dragged.textClips[0]).toMatchObject({ startFrame: 37, endFrame: 47 })
    store().undoTimeline()
    expect(timelineContentOf(live())).toEqual(timelineContentOf(base))

    const filled = await agent(base, 'set_clip_properties', {
      items: [{ clipId: 'a', durationFrames: 25 }],
    })
    const extended = await agent(filled, 'set_clip_properties', {
      items: [{ clipId: 'a', durationFrames: 32, ripple: true }],
    })
    expect(timelineContentOf(extended)).toEqual(timelineContentOf(dragged))
  })
})
