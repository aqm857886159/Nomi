import { beforeEach, describe, expect, it } from 'vitest'
import { buildAdoptedTimeline } from '../adoption/adoptionApply'
import { resolveClipNodeDragTarget, resolveClipNodeResizeTarget } from '../generationCanvas/nodes/clipNodeDragModel'
import { createTimelineHistory } from '../history/historyMiddleware'
import { readCurrentWorkbenchProjectContent } from '../project/workbenchProjectContent'
import { useWorkbenchStore } from '../workbenchStore'
import { executeTimelineReadTarget, executeTimelineWriteTarget } from './agent/timelineCapabilityTarget'
import { buildClipFromAssetRef } from './buildClipFromAssetRef'
import { timelineRevision } from './kernel/timelineKernel'
import { newerTimeline } from './kernel/timelineNewerFile.testkit'
import type { SavedTimeline } from './kernel/timelineSavedForm'
import type { TimelineClip, TimelineState } from './timelineTypes'

const store = () => useWorkbenchStore.getState()
const savedNow = () => readCurrentWorkbenchProjectContent().timeline as SavedTimeline & { transitions: unknown[] }
const clipIn = (timeline: TimelineState, id: string) => timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)
const idsIn = (value: unknown): string[] => (JSON.stringify(value).match(/"id":"[^"]+"/g) ?? [])

/** 名单（新编号要避开的）和片段、字幕、转场的原样都还挂着。 */
function expectCarried(timeline: TimelineState, names = opened) {
  expect(timeline.unseen).toEqual(names)
  for (const id of ['shot-2', 'shot-3']) expect(clipIn(timeline, id)?.unseen).toEqual(clipIn(file(), id))
  expect(timeline.textClips.find((clip) => clip.id === 'line-2')?.unseen).toEqual(file().textClips[2])
  for (const at of [0, 1]) expect(timeline.transitions?.map((item) => item.unseen)).toContainEqual(file().transitions?.[at])
}
/** 存出去的那份里，看不到的那条轨、读不懂的那几行、顶层新字段都还在原位、一字不差。 */
function expectSavedWhole() {
  const [saved, original] = [savedNow(), newerTimeline()]
  expect(JSON.stringify(saved.tracks[2])).toBe(JSON.stringify(original.tracks[2]))
  expect(saved.tracks[0].clips).toContainEqual(original.tracks[0].clips[2])
  expect(saved.textClips[1]).toEqual(original.textClips[1])
  // 第 2 镜被切开时，它后面的转场跟到切出来的那一段上。
  expect(saved.transitions).toContainEqual({ ...original.transitions[1], fromClipId: expect.any(String) })
  expect(saved).toMatchObject({ version: 2, resolution: '2160p', markers: original.markers })
  expect(JSON.stringify(saved)).not.toContain('unseen')
}
const file = () => newerTimeline() as unknown as TimelineState
let opened: readonly string[] = []

const approval = {
  projectId: 'project-a', receiptProposalId: 'receipt-a', approvalId: 'approval-a', actionHash: 'a'.repeat(64),
  signal: new AbortController().signal, assertCurrent: () => undefined,
}

beforeEach(() => {
  useWorkbenchStore.setState({ timelineHistory: createTimelineHistory(), detachedTimelineClips: {} })
  store().setTimeline(newerTimeline())
  opened = store().timeline.unseen ?? []
  expect(opened).toEqual(expect.arrayContaining(['shot-1-split', 'shot-1-copy', 'line-1~2', 'still-on-main', 'mark-1']))
})

describe('看不到的内容占着的编号和片段原样，走完每一条路都还在', () => {
  it.each<[string, () => void]>([
    ['挪', () => store().nudgeTimelineClip('shot-4', 60)],
    ['拖动再松手', () => {
      const token = store().captureTimelineUndo()
      store().dragTimelineClipTo('shot-4', 400)
      store().dragTimelineClipTo('shot-4', 420)
      store().commitTimelineGesture(token)
    }],
    ['裁', () => store().resizeTimelineClip('shot-4', 'right', -10)],
    ['改取景', () => store().setTimelineClipFraming('shot-2', { fit: 'cover' })],
    ['改音量', () => store().setTimelineClipAudio(['shot-2'], { gainDb: -3 })],
    ['换画幅', () => store().setCompositionAspect('9:16')],
    ['缩放时间轴', () => store().setTimelineZoom(2)],
    ['加字幕', () => { store().addTimelineTextClip('caption', 400) }],
    ['删一段', () => store().removeTimelineClips(['shot-4'])],
    ['节点被删又撤销回来', () => {
      store().reconcileTimelineForDeletedNodes(['node-shot-2'])
      expect(clipIn(store().timeline, 'shot-2')).toBeUndefined()
      store().reconcileTimelineForRestoredNodes(['node-shot-2'])
    }],
  ])('%s：提交、撤销、重做之后都在', (_name, edit) => {
    const before = store().timeline
    edit()
    expect(store().timeline).not.toBe(before)
    expectCarried(store().timeline)
    expectSavedWhole()
    store().undoTimeline()
    expectCarried(store().timeline)
    expectSavedWhole()
    store().redoTimeline()
    expectCarried(store().timeline)
    expectSavedWhole()
  })

  it('Agent 读、预览、提交、撤销：都在，而且 Agent 看不到这些内容', () => {
    const baseRevision = timelineRevision(store().timeline)
    const plan = { planId: 'keep', summary: 'Move and split', baseRevision, operations: [
      { kind: 'move' as const, clipId: 'shot-4', startFrame: 300 },
      { kind: 'split' as const, clipId: 'shot-2', atFrame: 90 },
    ] }
    const preview = executeTimelineReadTarget({ ...plan, operation: 'propose_edit_plan' })
    expectCarried(store().timeline)
    const target = { kind: 'timeline' as const, clipIds: ['shot-4', 'shot-2'] }
    const landed = executeTimelineWriteTarget({ ...approval, input: { ...plan, operation: 'apply_edit_plan' }, target, preconditions: { timeline: { revision: baseRevision } } })
    expect(landed).toMatchObject({ ok: true, applied: true, revision: preview.revision })
    const read = executeTimelineReadTarget({ operation: 'read_timeline' })
    for (const told of [preview, landed, read]) expect(JSON.stringify(told)).not.toMatch(/unseen|shot-1-split"|ducking|maskUrl|glitch|seed|easing|karaoke/)
    expectCarried(store().timeline)
    expect(savedNow().tracks[0].clips?.filter((clip) => (clip as { blend?: unknown }).blend)).toHaveLength(2)
    expectSavedWhole()

    const undo = { operation: 'undo_timeline_edit' as const, changeId: (landed as { changeId: string }).changeId, expectedRevision: landed.revision }
    expect(executeTimelineWriteTarget({ ...approval, input: undo, target, preconditions: { timeline: { revision: landed.revision } } })).toMatchObject({ ok: true })
    expectCarried(store().timeline)
    expect(JSON.stringify(savedNow())).toBe(JSON.stringify(newerTimeline()))
  })

  it('剪辑节点的拖和裁、画布采纳、深拷贝：都在', () => {
    const { timeline } = store()
    const gesture = { timeline, clipId: 'shot-4', pxPerFrame: 1, snapping: false }
    expectCarried(resolveClipNodeDragTarget({ ...gesture, desiredStartFrame: 300 })!.timeline)
    expectCarried(resolveClipNodeResizeTarget({ ...gesture, edge: 'right', desiredDeltaFrame: -10 })!.timeline)
    const adopted: TimelineClip = { ...clipIn(timeline, 'shot-4')!, id: 'adopted', sourceNodeId: 'node-adopted' }
    expectCarried(buildAdoptedTimeline(timeline, [{ clip: adopted, startFrame: 400 }]))
    expectCarried(structuredClone(timeline))
    expectCarried(JSON.parse(JSON.stringify(timeline)) as TimelineState)
  })
})

describe('新编号不撞看不到的内容', () => {
  it('从工作台连着新加、复制、切开各 50 次：存出去的编号没有两个一样', () => {
    const asset = { id: 'a', kind: 'video' as const, name: 'a', renderUrl: 'nomi-local://asset/p/a.mp4', source: 'project' as const, origin: { kind: 'project' as const } }
    const count = idsIn(savedNow()).length
    for (let turn = 1; turn <= 50; turn += 1) {
      store().addTimelineClipAtFrame(buildClipFromAssetRef(asset as never, { fps: 30, startFrame: 0, durationSeconds: 1 })!, 1000)
      store().duplicateTimelineClip('shot-1')
      store().splitTimelineClip('shot-1', 60 - turn)
    }
    const ids = idsIn(savedNow())
    expect(ids).toHaveLength(count + 150)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
    expectCarried(store().timeline)
  })

  it('Agent 加字幕取了看不到的轨上占着的编号：退回去让它换一个，不会存出两个一样的', () => {
    const revision = timelineRevision(store().timeline)
    const operations = [{ kind: 'text' as const, action: 'add' as const, id: 'shot-1-copy', text: '新的', style: 'caption' as const, startFrame: 300, endFrame: 330 }]
    const input = { operation: 'apply_edit_plan' as const, planId: 'plan', summary: 'add', baseRevision: revision, operations }
    const target = { kind: 'timeline' as const, clipIds: store().timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id)) }
    expect(JSON.stringify(executeTimelineWriteTarget({ ...approval, input, target, preconditions: { timeline: { revision } } }))).toContain('text_id_conflict')
    expect(timelineRevision(store().timeline)).toBe(revision)
  })

  it('新版在别处写着一镜的编号，是在说这一镜，不算占用：删掉节点再撤销，这一镜照样回来', () => {
    store().setTimeline({ ...newerTimeline(), groups: [{ id: 'group-1', members: [{ id: 'shot-2' }] }] })
    expect(store().timeline.unseen).toContain('shot-2')
    store().reconcileTimelineForDeletedNodes(['node-shot-2'])
    store().reconcileTimelineForRestoredNodes(['node-shot-2'])
    expect(clipIn(store().timeline, 'shot-2')).toBeDefined()
  })
})
