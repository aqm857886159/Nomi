import { liveTimelineAgentStep } from './timelineAgentEdits'
import { timelineEditBands } from './timelinePlanPreview'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { beforeEach, describe, expect, it } from 'vitest'

import { LANE_MODEL_OUTPUT_MAX_BYTES } from '../../../../electron/shared/agentLane/laneContracts'
import i18n from '../../../i18n'
import { timelineObservation, timelineReadResultSchema } from '../../../../electron/shared/agentCapabilities/timelineRead'
import { TIMELINE_RECEIPT_LIMIT, timelineWriteResultSchema } from '../../../../electron/shared/agentCapabilities/timelineWrite'
import { assetSourceId } from '../clipSource'
import { readingTime } from './timelineReading'
import { editTimeline, timelineRevision } from '../kernel/timelineKernel'
import { loadTimeline } from '../kernel/timelineSavedForm'
import { storyboardLabelSource, timelineClipName } from '../../generation/list/storyboardLabels'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import type { StoryboardDesign } from '../../workbenchTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import {
  executeTimelineReadTarget,
  executeTimelineWriteTarget,
  previewTimelineEditPlan,
} from './timelineCapabilityTarget'
import type { TimelineWriteResult } from '../../../../electron/shared/agentCapabilities/timelineWrite'

// The write result is a discriminated union keyed on `operation`; changeId is
// declared optional on the apply_edit_plan member (the schema shares one member
// for success and failure), but production always emits it for a landed apply.
// Narrow to that member and prove the token is present so tests can feed it back
// into undo requests after asserting a successful apply.
type ApplyEditPlanWrite = Extract<TimelineWriteResult, { operation: 'apply_edit_plan' }>
function applyEditWrite(result: TimelineWriteResult): ApplyEditPlanWrite & { changeId: string } {
  if (result.operation !== 'apply_edit_plan') {
    throw new Error(`Expected an apply_edit_plan write, received: ${JSON.stringify(result)}`)
  }
  if (typeof result.changeId !== 'string') {
    throw new Error(`Expected a landed apply to carry a changeId, received: ${JSON.stringify(result)}`)
  }
  return result as ApplyEditPlanWrite & { changeId: string }
}

const fixture = (textClips: unknown[] = [], clips: unknown[] = [
  {
    id: 'clip-a', type: 'video', sourceNodeId: 'node-a', label: 'A', startFrame: 0,
    endFrame: 24, frameCount: 24, offsetStartFrame: 0, offsetEndFrame: 0,
    url: 'nomi://project/project-a/assets/private.mp4',
  },
  {
    id: 'clip-b', type: 'video', sourceNodeId: 'node-b', label: 'B', startFrame: 30,
    endFrame: 54, frameCount: 24, offsetStartFrame: 0, offsetEndFrame: 0,
    url: '/private/fixtures/project-b.mp4',
  },
], fps = 30) => loadTimeline({ fps, tracks: [{ id: 'videoTrack', type: 'video', clips }], textClips }).timeline

/** 内容变了、但撤销栈顶还是 Agent 那一步：节点被删、换了新产物时就是这样。 */
const changeWithoutUndoEntry = (startFrame: number) => useWorkbenchStore.setState((state) => ({
  timeline: editTimeline(state.timeline, [{ kind: 'move', clipId: 'clip-b', startFrame }]).timeline,
}))

const approval = {
  // 写入的项目身份只认请求显式带来的项目（lease 或动作起点签发），不读 GUI 当前项目。
  projectId: 'project-a',
  receiptProposalId: 'receipt-plan-a',
  approvalId: 'approval-plan-a',
  actionHash: 'a'.repeat(64),
  signal: new AbortController().signal,
  assertCurrent: () => undefined,
}

const executionGuard = {
  projectId: 'project-a',
  signal: new AbortController().signal,
  assertCurrent: () => undefined,
}

describe('canonical Timeline capability target', () => {
  // 一轮里改几次都只算一步：撤一次回到 Agent 动手之前；手改过以后不盖掉手改。
  const turnEdit = async (receipt: string, clipId: string, startFrame: number, turnId?: string) => {
    const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
    return applyEditWrite(await executeTimelineWriteTarget({
      ...approval, receiptProposalId: receipt, approvalId: `approval-${receipt}`, ...(turnId ? { turnId } : {}),
      input: { operation: 'apply_edit_plan', planId: receipt, summary: 'Move', baseRevision, operations: [{ kind: 'move', clipId, startFrame }] },
      target: { kind: 'timeline', clipIds: [clipId] }, preconditions: { timeline: { revision: baseRevision } },
    }))
  }
  const undoById = (changeId: string) => {
    const revision = timelineRevision(useWorkbenchStore.getState().timeline)
    return executeTimelineWriteTarget({
      ...approval, receiptProposalId: 'receipt-undo', approvalId: 'approval-undo', actionHash: 'b'.repeat(64),
      input: { operation: 'undo_timeline_edit', changeId, expectedRevision: revision },
      target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision } },
    })
  }
  const depth = () => useWorkbenchStore.getState().timelineHistory.entries.pastStates.length
  const content = () => timelineRevision(useWorkbenchStore.getState().timeline)

  it('folds every write of one turn into one undo step that returns to before the turn', async () => {
    const before = content()
    const first = await turnEdit('receipt-1', 'clip-b', 60, 'turn-1')
    const second = await turnEdit('receipt-2', 'clip-a', 120, 'turn-1')
    expect(depth()).toBe(1)
    // 高亮和播放头按「这一轮动手之前」算：两次改动都标得出来，不只最后一次。
    const step = liveTimelineAgentStep()!
    const bands = timelineEditBands(step.changes)
    expect(new Set(bands.map((band) => band.clipId))).toEqual(new Set(['clip-a', 'clip-b']))
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(bands[0]!.startFrame)
    expect(await undoById(first.changeId)).toMatchObject({ ok: true, undone: true, revision: before })
    expect(second.changeId).not.toBe(first.changeId)
    expect(content()).toBe(before)
    expect(depth()).toBe(0)
  })

  // 开场 0–240（8 秒）、近景 240–360、回望 360–480。
  const shot = (id: string, startFrame: number, endFrame: number) => ({
    id, type: 'video', sourceNodeId: `node-${id}`, label: id, startFrame, endFrame,
    frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
  })
  it.each([
    ['删最后一段：停在剩下片子的最后一帧', [{ kind: 'remove', clipIds: ['c'], ripple: true }], 359],
    ['连删后面两段', [{ kind: 'remove', clipIds: ['b', 'c'], ripple: true }], 239],
    ['全部删光：停在 0', [{ kind: 'remove', clipIds: ['a', 'b', 'c'], ripple: true }], 0],
    ['只剩一段', [{ kind: 'remove', clipIds: ['a', 'b'], ripple: true }], 0],
    ['删中间一段：停在改动处', [{ kind: 'remove', clipIds: ['b'], ripple: true }], 240],
    ['把最后一段往前挪', [{ kind: 'move', clipId: 'c', startFrame: 240 }], 240],
    ['按要求留空：那一帧什么都看不见，退到前面最近看得见的一帧', [{ kind: 'remove', clipIds: ['b'] }], 239],
  ])('改完播放头落在看得到改动的地方，%s', async (_name, operations, frame) => {
    useWorkbenchStore.setState({ timeline: fixture([], [shot('a', 0, 240), shot('b', 240, 360), shot('c', 360, 480)]) })
    const baseRevision = content()
    applyEditWrite(await executeTimelineWriteTarget({
      ...approval, turnId: 'turn-land',
      input: { operation: 'apply_edit_plan', planId: 'land', summary: 'Edit', baseRevision, operations: operations as never },
      target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision: baseRevision } },
    }))
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(frame)
  })

  it('keeps writes of different turns (and turn-less callers) as separate steps', async () => {
    await turnEdit('receipt-1', 'clip-b', 60, 'turn-1')
    await turnEdit('receipt-2', 'clip-b', 90, 'turn-2')
    await turnEdit('receipt-3', 'clip-b', 120)
    await turnEdit('receipt-4', 'clip-b', 150)
    expect(depth()).toBe(4)
  })

  it('refuses to undo over a later manual edit and undoes the turn after ⌘Z takes that edit back', async () => {
    const before = content()
    const applied = await turnEdit('receipt-1', 'clip-b', 60, 'turn-1')
    useWorkbenchStore.getState().captureTimelineUndo()
    changeWithoutUndoEntry(200)
    const manual = content()
    expect(await undoById(applied.changeId)).toMatchObject({ ok: false, undone: false, code: 'undo_stale_revision' })
    expect(content()).toBe(manual)
    expect(await undoById('timeline:v1:receipt-never')).toMatchObject({ ok: false, code: 'undo_token_invalid' })
    useWorkbenchStore.getState().undoTimeline()
    expect(await undoById(applied.changeId)).toMatchObject({ ok: true, undone: true, revision: before })
  })

  beforeEach(() => {
    useWorkbenchStore.setState({
      timeline: fixture(),
      timelinePlayheadFrame: 0,
      timelineHistory: createTimelineHistory(),
      persistRevision: 0,
    })
  })

  const node = (id: string, shotIndex: number, meta: Record<string, unknown>): GenerationCanvasNode =>
    ({ id, kind: 'video', title: 'Shot 99', categoryId: 'shots', position: { x: 0, y: 0 }, shotIndex, meta })
  const plan = (id: string): StoryboardDesign => ({
    id, documentId: 'doc', title: id, committed: true, status: 'draft', createdAt: 1, updatedAt: 1, sourceDocumentUpdatedAt: 1,
    plan: { title: id, anchors: [], shots: [{ shotId: 's', index: 3, shotKind: 'image', durationSec: 3, anchorIds: [], prompt: 'Shot 99' }] },
  })

  it('跨分类副本沿用界面的分镜号，未绑定的人物、参考图和锚点不报号', () => {
    const canvas = useGenerationCanvasStore.getState()
    const previous = canvas.readDocumentSnapshot()
    const designs = useWorkbenchStore.getState().storyboardDesignsByDocumentId
    const tables = { doc: [plan('Rain'), plan('Sun')] }
    const binding = { storyboardDesignId: 'Rain', shotId: 's' }
    try {
      canvas.restoreSnapshot({ nodes: [node('original', 17, binding)], edges: [], groups: [] })
      const copy = canvas.copyNodeToCategory('original', 'cast')!
      expect(copy).not.toHaveProperty('shotIndex')
      const clip = { ...shot('copy', 0, 30), sourceNodeId: copy.id }
      useWorkbenchStore.setState({ timeline: fixture([], [clip]), storyboardDesignsByDocumentId: tables })
      const name = timelineClipName(clip, copy, storyboardLabelSource(tables), i18n.t.bind(i18n))
      expect(name).toMatchObject({ storyboard: 'Rain', shot: '镜 03' })
      const read = () => timelineReadResultSchema.parse(executeTimelineReadTarget({ operation: 'read_timeline' }))
      expect(read()).toMatchObject({ pictures: [{ shot: `${name.storyboard} · ${name.shot}`, time: '0.00–1.00 s' }] })
      for (const meta of [{}, { ...binding, referenceSheet: true }, { ...binding, productionShotRole: 'anchor' }]) {
        useGenerationCanvasStore.setState({ nodes: [{ ...copy, shotIndex: 17, meta }] })
        const result = read()
        if (result.operation !== 'read_timeline') throw new Error('missing timeline')
        expect(result.pictures[0]).not.toHaveProperty('shot')
      }
    } finally {
      canvas.restoreSnapshot(previous)
      useWorkbenchStore.setState({ storyboardDesignsByDocumentId: designs })
    }
  })

  it('同一版时间轴读写共用镜号和实际秒段，断链和跨镜不猜', async () => {
    const { nodes: previous, edges: previousEdges } = useGenerationCanvasStore.getState()
    const designs = useWorkbenchStore.getState().storyboardDesignsByDocumentId
    const caption = (id: string, startFrame: number, endFrame: number) => ({ id, style: 'caption', text: 'Shot 99', startFrame, endFrame })
    const timeline = fixture([caption('inside', 6, 12), caption('crosses', 18, 36)], undefined, 24)
    const a = node('node-a', 8, { productionShotId: 'direct' })
    const b = node('node-b', 17, { storyboardDesignId: 'Rain', shotId: 's' })
    try {
      useGenerationCanvasStore.setState({ nodes: [b, a] })
      useWorkbenchStore.setState({ timeline, storyboardDesignsByDocumentId: { doc: [plan('Rain'), plan('Sun')] } })
      const read = () => timelineReadResultSchema.parse(executeTimelineReadTarget({ operation: 'read_timeline' }))
      const zh = read()
      expect(zh).toMatchObject({
        durationFrames: 54, durationSeconds: 2.25, playheadSeconds: 0,
        pictures: [{ shot: '镜 08', time: '0.00–1.00 s' }, { shot: 'Rain · 镜 03', time: '1.25–2.25 s' }],
      })
      const language = i18n.language
      try {
        await i18n.changeLanguage('en')
        const en = read()
        expect(en).toMatchObject({ pictures: [{ shot: 'Shot 08' }, { shot: 'Rain · Shot 03' }] })
        expect(timelineObservation(en)).toEqual(timelineObservation(zh))
      } finally {
        await i18n.changeLanguage(language)
      }
      const part = timelineReadResultSchema.parse(executeTimelineReadTarget({ operation: 'inspect_timeline_range', startFrame: 6, endFrame: 19 }))
      if (part.operation !== 'inspect_timeline_range') throw new Error('missing range')
      expect(part).toMatchObject({ fps: 24, time: '0.25–0.79 s' })
      expect(part.textClips[0]).toMatchObject({ shot: '镜 08', startFrame: 6, endFrame: 12, time: '0.25–0.50 s' })
      expect(part.textClips[1]).not.toHaveProperty('shot')
      useGenerationCanvasStore.setState({ nodes: [
        node('node-a', 8, { referenceSheet: true }),
        node('node-b', 17, { storyboardDesignId: 'Rain', shotId: 'deleted' }),
      ] })
      const unnumbered = read()
      if (unnumbered.operation !== 'read_timeline') throw new Error('missing timeline')
      for (const item of unnumbered.pictures) expect(item).not.toHaveProperty('shot')
      expect(timelineObservation(unnumbered)).toEqual(timelineObservation(zh))
      expect(timelineObservation(zh).fields.map(field => field.field)).not.toContain('time')
      useGenerationCanvasStore.setState({ nodes: [node('node-b', 17, { storyboardDesignId: 'Missing', shotId: 's' })] })
      const broken = read()
      if (broken.operation !== 'read_timeline') throw new Error('missing timeline')
      for (const item of [...broken.pictures, ...broken.textClips]) expect(item).not.toHaveProperty('shot')
      const imported = assetSourceId('node-a')
      useGenerationCanvasStore.setState({ nodes: [node(imported, 8, {})] })
      useWorkbenchStore.setState({ timeline: fixture([], [{ ...shot('a', 0, 24), sourceNodeId: imported }]) })
      const asset = read()
      if (asset.operation !== 'read_timeline') throw new Error('missing timeline')
      expect(asset.pictures[0]).toMatchObject({ sourceNodeId: imported, time: '0.00–0.80 s' })
      expect(asset.pictures[0]).not.toHaveProperty('shot')
      // 单独把无表首帧图放上时间轴。只改连线，图上残留的 99 不能成为它的镜号。
      const frame: GenerationCanvasNode = { ...a, kind: 'image', shotIndex: 99, meta: { storyboardKeyframe: true } }
      const direct = node('direct', 4, {})
      const link = { id: 'frame-b', source: frame.id, target: b.id, mode: 'first_frame' as const }
      const other = { ...link, id: 'frame-direct', target: direct.id }
      const still = { ...shot('a', 0, 24), type: 'image', url: 'nomi://project/project-a/assets/frame.png' }
      const saved = loadTimeline({ tracks: [{ id: 'imageTrack', type: 'image', clips: [still] }] })
      expect(saved.timeline.tracks.flatMap(track => track.clips)).toMatchObject([{ type: 'image', sourceNodeId: frame.id }])
      useWorkbenchStore.setState({ timeline: saved.timeline })
      useGenerationCanvasStore.setState({ nodes: [frame, b, direct], edges: [link] })
      expect(read()).toMatchObject({ pictures: [{ shot: 'Rain · 镜 03 · 首帧图' }] })
      useGenerationCanvasStore.setState({ edges: [other] })
      expect(read()).toMatchObject({ pictures: [{ shot: '镜 04 · 首帧图' }] })
      for (const edges of [[link, other], []]) {
        useGenerationCanvasStore.setState({ edges })
        const ambiguous = read()
        if (ambiguous.operation !== 'read_timeline') throw new Error('missing timeline')
        expect(ambiguous.pictures[0]).not.toHaveProperty('shot')
      }
      useGenerationCanvasStore.setState({ nodes: [a, b], edges: [] })
      const base = fixture([], undefined, 24)
      useWorkbenchStore.setState({ timeline: base })
      const input = { planId: 'move-b', summary: 'Move', baseRevision: timelineRevision(base), operations: [{ kind: 'move' as const, clipId: 'clip-b', startFrame: 24 }] }
      const preview = timelineReadResultSchema.parse(await previewTimelineEditPlan(input, executionGuard))
      expect(preview).toMatchObject({ preview: { pictures: [{ shot: '镜 08' }, { shot: 'Rain · 镜 03', time: '1.00–2.00 s' }] } })
      const receipt = timelineWriteResultSchema.parse(await turnEdit('move-b', 'clip-b', 24))
      expect(receipt).toMatchObject({ totalFrames: 48, durationSeconds: 2, changed: [{ clipId: 'clip-b', startFrame: 24, endFrame: 48, shot: 'Rain · 镜 03', time: '1.00–2.00 s' }] })
    } finally {
      useGenerationCanvasStore.setState({ nodes: previous, edges: previousEdges })
      useWorkbenchStore.setState({ storyboardDesignsByDocumentId: designs })
    }
  })

  it('reports the actual subtitle seconds and total length without rounding the exclusive frame boundary', () => {
    const text = { id: 'subtitle', text: 'Line', style: 'caption', startFrame: 1109, endFrame: 1142 }
    const shot = { id: 'video', type: 'video', sourceNodeId: 'gone', label: 'Shot 99', startFrame: 1007, endFrame: 1711, frameCount: 704, offsetStartFrame: 0, offsetEndFrame: 0 }
    useWorkbenchStore.setState({ timeline: fixture([text], [shot]) })
    const result = timelineReadResultSchema.parse(executeTimelineReadTarget({ operation: 'read_timeline' }))
    expect(result).toMatchObject({ durationSeconds: 57.03, durationFrames: 1711, textClips: [{ startFrame: 1109, endFrame: 1142, time: '36.97–38.07 s' }] })
    if (result.operation !== 'read_timeline') throw new Error('missing timeline')
    expect(result.pictures[0]?.label).toBe('')
    expect(result.textClips[0]).not.toHaveProperty('shot')
  })

  it('reads fractional fps without changing the exact boundaries', () => {
    useWorkbenchStore.setState({ timeline: fixture([], undefined, 29.97) })
    const result = timelineReadResultSchema.parse(executeTimelineReadTarget({ operation: 'inspect_timeline_range', startFrame: 1109, endFrame: 1142 }))
    expect(result).toMatchObject({ fps: 29.97, time: '37.00–38.10 s', startFrame: 1109, endFrame: 1142 })
  })

  it('does not invent seconds when the source clock is invalid', () => {
    for (const fps of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const clock = readingTime(fps)
      expect(clock.range({ startFrame: 0, endFrame: 24 })).toBeUndefined()
      expect(clock.duration(24)).toEqual({})
    }
  })

  it.each(['add', 'time'] as const)('lands overlapping text %s exactly as previewed', async (action) => {
    const existing = { id: 'fixed', text: 'Stay', style: 'caption' as const, startFrame: 0, endFrame: 20 }
    const moving = { ...existing, id: 'new', startFrame: 40, endFrame: 50 }
    const base = fixture(action === 'add' ? [existing] : [existing, moving])
    useWorkbenchStore.setState({ timeline: base })
    const baseRevision = timelineRevision(base)
    const range = { startFrame: 10, endFrame: 20 }
    const plan = {
      planId: 'overlap', summary: 'Place text', baseRevision,
      operations: [action === 'add'
        ? { kind: 'text' as const, action, ...moving, ...range }
        : { kind: 'text' as const, action, clipId: moving.id, ...range }],
    }
    const preview = await previewTimelineEditPlan(plan, executionGuard)
    expect(useWorkbenchStore.getState().timeline).toEqual(base)
    const landed = await executeTimelineWriteTarget({
      ...approval, input: { ...plan, operation: 'apply_edit_plan' },
      target: { kind: 'timeline', clipIds: [moving.id] }, preconditions: { timeline: { revision: baseRevision } },
    })
    expect(landed).toMatchObject({ ok: true, applied: true, revision: preview.revision })
    const expected = action === 'add'
      ? [existing, { ...moving, startFrame: 20, endFrame: 30 }]
      : [{ ...moving, startFrame: 0, endFrame: 10 }, { ...existing, startFrame: 10, endFrame: 30 }]
    expect(preview.preview).toMatchObject({ textClips: expected })
    expect(executeTimelineReadTarget({ operation: 'read_timeline' })).toMatchObject(preview.preview as object)
  })

  it('swaps two captions and rotates three captions through Agent write target in one undoable step', async () => {
    const initial = [
      { id: 'c1', text: 'One', style: 'caption' as const, startFrame: 0, endFrame: 30 },
      { id: 'c2', text: 'Two', style: 'caption' as const, startFrame: 30, endFrame: 60 },
      { id: 'c3', text: 'Three', style: 'caption' as const, startFrame: 60, endFrame: 90 },
    ]
    const base = fixture(initial)
    useWorkbenchStore.setState({ timeline: base, timelineHistory: createTimelineHistory() })
    const baseRevision = timelineRevision(base)
    const rotated = applyEditWrite(await executeTimelineWriteTarget({
      ...approval,
      receiptProposalId: 'receipt-rotate-captions',
      approvalId: 'approval-rotate-captions',
      input: {
        operation: 'apply_edit_plan',
        planId: 'plan-rotate-captions',
        summary: 'Rotate three captions',
        baseRevision,
        operations: [
          { kind: 'move', clipId: 'c1', startFrame: 30 },
          { kind: 'move', clipId: 'c2', startFrame: 60 },
          { kind: 'move', clipId: 'c3', startFrame: 0 },
        ],
      },
      target: { kind: 'timeline', clipIds: ['c1', 'c2', 'c3'] },
      preconditions: { timeline: { revision: baseRevision } },
    }))
    expect(rotated.ok).toBe(true)
    expect(rotated.notes).toBeUndefined()
    expect(useWorkbenchStore.getState().timeline.textClips.map((c) => [c.id, c.startFrame, c.endFrame])).toEqual([
      ['c3', 0, 30],
      ['c1', 30, 60],
      ['c2', 60, 90],
    ])
    expect(await undoById(rotated.changeId)).toMatchObject({ ok: true, undone: true, revision: baseRevision })
    expect(useWorkbenchStore.getState().timeline.textClips.map((c) => [c.id, c.startFrame, c.endFrame])).toEqual([
      ['c1', 0, 30],
      ['c2', 30, 60],
      ['c3', 60, 90],
    ])
  })

  it.each([
    ['transition', (_revision: string) => ({ kind: 'transition' as const, action: 'set' as const, fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve' as const, durationFrames: 6 }), 'clip-a'],
    ['text', (_revision: string) => ({ kind: 'text' as const, action: 'add' as const, id: 'caption-1', text: 'X', style: 'caption' as const, startFrame: 0, endFrame: 12 }), 'caption-1'],
    ['clip-audio', (_revision: string) => ({ kind: 'clip-audio' as const, clipId: 'clip-a', audio: { gainDb: -6, muted: false, fadeOutFrames: 6 } }), 'clip-a'],
  ])('supports %s through replay, plan conflict, and stale undo guards', async (_kind, operationFactory, targetId) => {
    const base = useWorkbenchStore.getState().timeline
    const prepared = _kind === 'transition'
      ? editTimeline(base, [{ kind: 'move', clipId: 'clip-b', startFrame: 24 }]).timeline
      : base
    useWorkbenchStore.setState({ timeline: prepared, timelineHistory: createTimelineHistory() })
    const baseRevision = timelineRevision(prepared)
    const operation = operationFactory(baseRevision)
    const plan = { operation: 'apply_edit_plan' as const, planId: `plan-${_kind}`, baseRevision, summary: `Apply ${_kind}`, operations: [operation] }
    const first = applyEditWrite(await executeTimelineWriteTarget({ input: plan, target: { kind: 'timeline', clipIds: [targetId] }, preconditions: { timeline: { revision: baseRevision } }, ...approval }))
    expect(first).toMatchObject({ ok: true, applied: true })
    expect(first.changeId).toBe(`timeline:v1:${approval.receiptProposalId}`)
    expect(await executeTimelineWriteTarget({ input: plan, target: { kind: 'timeline', clipIds: [targetId] }, preconditions: { timeline: { revision: baseRevision } }, ...approval })).toMatchObject({ ok: true, replayed: true })
    expect(await executeTimelineWriteTarget({ input: { ...plan, operations: [{ kind: 'remove' as const, clipId: 'clip-a' }] }, target: { kind: 'timeline', clipIds: ['clip-a'] }, preconditions: { timeline: { revision: baseRevision } }, ...approval })).toMatchObject({ ok: false, code: 'plan_id_conflict' })
    changeWithoutUndoEntry(72)
    expect(await executeTimelineWriteTarget({ input: { operation: 'undo_timeline_edit', changeId: first.changeId, expectedRevision: first.revision }, target: { kind: 'timeline', clipIds: [targetId] }, preconditions: { timeline: { revision: first.revision } }, ...approval })).toMatchObject({ ok: false, code: 'undo_stale_revision' })
  })

  it('reports the same portrait fit in full and range reads without authoring it', () => {
    const timeline = fixture()
    timeline.aspects = ['9:16']
    const [first, second] = timeline.tracks.flatMap(track => track.clips)
    first.sourceAspectRatio = 480 / 832
    second.sourceAspectRatio = 480 / 832
    second.framings = { '9:16': { fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 } }
    useWorkbenchStore.setState({ timeline })
    for (const read of [
      executeTimelineReadTarget({ operation: 'read_timeline' }),
      executeTimelineReadTarget({ operation: 'inspect_timeline_range', startFrame: 0, endFrame: 54 }),
    ]) {
      const result = timelineReadResultSchema.parse(read)
      expect(result).toMatchObject({ pictures: [{ id: first.id, framing: { fit: 'cover' } }, { id: second.id }] })
      expect(result).not.toHaveProperty('pictures.1.framing')
    }
    expect(first.framings).toBeUndefined()
  })

  it('omits default layout, framing and audio while preserving non-default values in full, range and proposed reads', async () => {
    const base = fixture(
      [{ id: 'c', style: 'caption', text: 'Caption', startFrame: 0, endFrame: 20, fontFamily: 'old CSS stack' }],
      [
        {
          id: 'clip-a', type: 'video', sourceNodeId: 'node-a', label: 'A', startFrame: 0,
          endFrame: 24, frameCount: 24, offsetStartFrame: 0, offsetEndFrame: 0,
          audio: { gainDb: 0, muted: false, fadeInFrames: 0, fadeOutFrames: 0 },
          url: 'nomi://project/project-a/assets/private.mp4',
        },
        {
          id: 'clip-b', type: 'video', sourceNodeId: 'node-b', label: 'B', startFrame: 30,
          endFrame: 54, frameCount: 24, offsetStartFrame: 0, offsetEndFrame: 0,
          audio: { gainDb: -6, muted: false, fadeInFrames: 0, fadeOutFrames: 0 },
          url: '/private/fixtures/project-b.mp4',
        },
      ],
    )
    useWorkbenchStore.setState({ timeline: base })
    const full = executeTimelineReadTarget({ operation: 'read_timeline' })
    const range = executeTimelineReadTarget({ operation: 'inspect_timeline_range', startFrame: 0, endFrame: 54 })
    for (const read of [full, range]) {
      const parsed = timelineReadResultSchema.parse(read) as Extract<ReturnType<typeof timelineReadResultSchema.parse>, { operation: 'read_timeline' | 'inspect_timeline_range' }>
      const clipA = parsed.pictures.find((clip) => clip.id === 'clip-a')!
      const clipB = parsed.pictures.find((clip) => clip.id === 'clip-b')!
      expect(clipA).not.toHaveProperty('framing')
      expect(clipA).not.toHaveProperty('audio')
      expect(clipB.audio).toEqual({ gainDb: -6, muted: false, fadeInFrames: 0, fadeOutFrames: 0 })
      expect(parsed.textClips[0]).not.toHaveProperty('position')
      expect(parsed.textClips[0]).not.toHaveProperty('scale')
      expect(parsed.textClips[0]).not.toHaveProperty('fontFamily')
    }
    const proposal = await previewTimelineEditPlan({
      planId: 'style', summary: 'Center title', baseRevision: timelineRevision(base),
      operations: [
        { kind: 'text', action: 'edit', clipId: 'c', style: 'title', scale: 2, fontFamily: 'yuanti' },
        { kind: 'clip-framing', clipId: 'clip-a', framing: { fit: 'cover', offsetY: -0.3 } },
      ],
    }, executionGuard)
    const parsedProposal = timelineReadResultSchema.parse(proposal)
    expect(parsedProposal).toMatchObject({
      ok: true, preview: {
        textClips: [{ style: 'title', scale: 2, fontFamily: 'yuanti' }],
        pictures: expect.arrayContaining([expect.objectContaining({
          id: 'clip-a', framing: { fit: 'cover', scale: 1, offsetX: 0, offsetY: -0.3 },
        })]),
      },
    })
    if (parsedProposal.operation === 'propose_edit_plan') {
      expect(parsedProposal.preview?.textClips[0]).not.toHaveProperty('position')
    }
    expect(useWorkbenchStore.getState().timeline.textClips[0]).not.toHaveProperty('position')
  })

  it('paginates a 400-clip timeline with spanning BGM and caption within the byte budget without duplicates or broken JSON', () => {
    const encoder = new TextEncoder()
    const totalShots = 400
    const shots = Array.from({ length: totalShots }, (_, index) => {
      const id = `clip-${String(index).padStart(3, '0')}`
      return {
        id,
        type: 'video' as const,
        sourceNodeId: `node-${String(index).padStart(3, '0')}`,
        label: `镜头 ${String(index).padStart(3, '0')} · 雨夜追逐开场长标题场景描述`,
        startFrame: index * 30,
        endFrame: (index + 1) * 30,
        frameCount: 30,
        offsetStartFrame: 0,
        offsetEndFrame: 0,
        url: `nomi://project/project-a/assets/${id}.mp4`,
      }
    })
    const bgm = {
      id: 'bgm-span',
      type: 'audio' as const,
      sourceNodeId: 'node-bgm',
      label: '贯穿背景音乐',
      startFrame: 0,
      endFrame: 36000,
      frameCount: 36000,
      offsetStartFrame: 0,
      offsetEndFrame: 0,
      audio: { gainDb: -12, muted: false, fadeInFrames: 30, fadeOutFrames: 60 },
      url: 'nomi://project/project-a/assets/bgm.mp3',
    }
    const caption = {
      id: 'caption-span',
      style: 'caption' as const,
      text: '全片贯穿字幕 · Spanning caption',
      startFrame: 0,
      endFrame: 36000,
    }
    const large = loadTimeline({
      tracks: [
        { id: 'videoTrack', type: 'video', clips: shots },
        { id: 'audioTrack', type: 'audio', clips: [bgm] },
      ],
      textClips: [caption],
      transitions: [{ fromClipId: 'clip-000', toClipId: 'clip-001', type: 'dissolve', durationFrames: 6 }],
    }).timeline
    useWorkbenchStore.setState({ timeline: large })

    // 最近留过的几版跟着第一页走，也算在这一页的大小里。
    const versions = { how: 'kept cuts', recent: Array.from({ length: 5 }, (_, index) => `${index} ${'改了很多处'.repeat(80)}`) }
    const seenIds: string[] = []
    const pages: Array<Extract<ReturnType<typeof timelineReadResultSchema.parse>, { operation: 'read_timeline' }>> = []
    let offset = 0
    for (let guard = 0; guard < 50; guard++) {
      const raw = JSON.stringify(executeTimelineReadTarget({ operation: 'read_timeline', ...(offset > 0 ? { offset } : {}) }, offset ? undefined : { versions }))
      expect(encoder.encode(raw).length).toBeLessThanOrEqual(LANE_MODEL_OUTPUT_MAX_BYTES)
      const parsed = timelineReadResultSchema.parse(JSON.parse(raw))
      if (parsed.operation !== 'read_timeline') throw new Error('expected read_timeline result')
      pages.push(parsed)
      for (const item of [...parsed.pictures, ...parsed.sounds, ...parsed.textClips]) seenIds.push(item.id)
      if (parsed.nextOffset === undefined) {
        expect(parsed.remainingCount).toBeUndefined()
        break
      }
      expect(parsed.remainingCount).toBeGreaterThan(0)
      expect(parsed.nextOffset).toBeGreaterThan(offset)
      offset = parsed.nextOffset
    }

    const expectedIds = new Set([...shots.map((clip) => clip.id), 'bgm-span', 'caption-span'])
    expect(pages.length).toBeGreaterThanOrEqual(2)
    expect(pages[0]!.transitions).toHaveLength(1)
    expect(pages.map((page) => page.versions)).toEqual([versions, ...pages.slice(1).map(() => undefined)])
    for (const page of pages.slice(1)) expect(page.transitions).toEqual([])
    expect(seenIds).toHaveLength(expectedIds.size)
    expect(new Set(seenIds)).toEqual(expectedIds)
  })

  it('bounds 700 transitions on page 0 within the byte budget and still advances clip pagination', () => {
    const encoder = new TextEncoder()
    const totalShots = 701
    const shots = Array.from({ length: totalShots }, (_, index) => {
      const id = `clip-${String(index).padStart(3, '0')}`
      return {
        id,
        type: 'video' as const,
        sourceNodeId: `node-${String(index).padStart(3, '0')}`,
        label: `Shot ${index}`,
        startFrame: index * 30,
        endFrame: (index + 1) * 30,
        frameCount: 30,
        offsetStartFrame: 0,
        offsetEndFrame: 0,
        url: `nomi://project/project-a/assets/${id}.mp4`,
      }
    })
    const transitions = Array.from({ length: totalShots - 1 }, (_, index) => ({
      fromClipId: `clip-${String(index).padStart(3, '0')}`,
      toClipId: `clip-${String(index + 1).padStart(3, '0')}`,
      type: 'dissolve' as const,
      durationFrames: 6,
    }))
    useWorkbenchStore.setState({
      timeline: loadTimeline({
        tracks: [{ id: 'videoTrack', type: 'video', clips: shots }],
        textClips: [],
        transitions,
      }).timeline,
    })

    const raw = JSON.stringify(executeTimelineReadTarget({ operation: 'read_timeline' }))
    expect(encoder.encode(raw).length).toBeLessThanOrEqual(LANE_MODEL_OUTPUT_MAX_BYTES)
    const parsed = timelineReadResultSchema.parse(JSON.parse(raw))
    if (parsed.operation !== 'read_timeline') throw new Error('expected read_timeline result')
    expect(parsed.transitions.length).toBeGreaterThan(0)
    expect(parsed.transitions.length).toBeLessThan(transitions.length)
    expect(parsed.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'read_page_truncated', severity: 'warning', path: 'transitions' }),
    ]))
    expect(parsed.pictures.length).toBeGreaterThan(0)
    expect(parsed.nextOffset).toBeGreaterThan(0)
  })

  it('bounds a single oversized text clip and orders equal startFrame deterministically by code unit', () => {
    const encoder = new TextEncoder()
    const oversized = {
      id: 'B-giant',
      style: 'caption' as const,
      text: '字'.repeat(30_000),
      startFrame: 0,
      endFrame: 60,
    }
    const normal = {
      id: 'a-small',
      type: 'audio' as const,
      sourceNodeId: 'node-a',
      label: 'After B',
      startFrame: 0,
      endFrame: 60,
      frameCount: 60,
      offsetStartFrame: 0,
      offsetEndFrame: 0,
      url: 'nomi://project/project-a/assets/a.mp3',
    }
    useWorkbenchStore.setState({
      timeline: loadTimeline({
        tracks: [{ id: 'audioTrack', type: 'audio', clips: [normal] }],
        textClips: [oversized],
      }).timeline,
    })

    const firstRaw = JSON.stringify(executeTimelineReadTarget({ operation: 'read_timeline' }))
    expect(encoder.encode(firstRaw).length).toBeLessThanOrEqual(LANE_MODEL_OUTPUT_MAX_BYTES)
    const first = timelineReadResultSchema.parse(JSON.parse(firstRaw))
    if (first.operation !== 'read_timeline') throw new Error('expected read_timeline result')
    expect(first.textClips[0]?.id).toBe('B-giant')
    expect(first.textClips[0]?.text.endsWith('…[truncated]')).toBe(true)
    expect(first.sounds).toEqual([])
    expect(first.nextOffset).toBe(1)

    const secondRaw = JSON.stringify(executeTimelineReadTarget({ operation: 'read_timeline', offset: 1 }))
    expect(encoder.encode(secondRaw).length).toBeLessThanOrEqual(LANE_MODEL_OUTPUT_MAX_BYTES)
    const second = timelineReadResultSchema.parse(JSON.parse(secondRaw))
    if (second.operation !== 'read_timeline') throw new Error('expected read_timeline result')
    expect(second.sounds.map((clip) => clip.id)).toEqual(['a-small'])
    expect(second.nextOffset).toBeUndefined()
  })

  it('lists pictures and sounds in play order and never names a track', async () => {
    const piece = (id: string, type: 'image' | 'video' | 'audio', startFrame: number) => ({ id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame: startFrame + 20, frameCount: 20, offsetStartFrame: 0, offsetEndFrame: 0, url: `nomi-local://asset/${id}` })
    const base = loadTimeline({ version: 1, fps: 30, tracks: [
      { id: 'imageTrack', type: 'image', label: 'Images', clips: [piece('still', 'image', 20)] },
      { id: 'videoTrack', type: 'video', label: 'Videos', clips: [piece('first', 'video', 0), piece('last', 'video', 40)] },
      { id: 'audioTrack', type: 'audio', label: 'Audio', clips: [piece('music', 'audio', 0)] },
    ], textClips: [] }).timeline
    useWorkbenchStore.setState({ timeline: base })
    const reads = [
      executeTimelineReadTarget({ operation: 'read_timeline' }),
      executeTimelineReadTarget({ operation: 'inspect_timeline_range', startFrame: 0, endFrame: 60 }),
      (await previewTimelineEditPlan({
        planId: 'columns', summary: 'Quieter', baseRevision: timelineRevision(base),
        operations: [{ kind: 'clip-audio', clipId: 'music', audio: { gainDb: -6 } }],
      }, executionGuard)).preview,
    ] as Array<{ pictures: Array<{ id: string }>; sounds: Array<{ id: string }> }>
    for (const read of reads) {
      expect(read.pictures.map(({ id }) => id)).toEqual(['first', 'still', 'last'])
      expect(read.sounds.map(({ id }) => id)).toEqual(['music'])
      expect(JSON.stringify(read)).not.toMatch(/track/i)
    }
    for (const read of reads.slice(0, 2)) expect(timelineReadResultSchema.safeParse(read).success).toBe(true)
  })

  it('projects reads without paths or state mutation', () => {
    const before = useWorkbenchStore.getState()
    const beforeHistory = before.timelineHistory.entries
    const result = executeTimelineReadTarget({ operation: 'read_timeline' })
    const range = executeTimelineReadTarget({ operation: 'inspect_timeline_range', startFrame: 0, endFrame: 36 })
    expect(JSON.stringify(result)).not.toContain('/private/fixtures')
    expect(JSON.stringify(result)).not.toContain('nomi://')
    expect(JSON.stringify(range)).not.toContain('/private/fixtures')
    expect(JSON.stringify(range)).not.toContain('nomi://')
    expect(result).toMatchObject({ operation: 'read_timeline', revision: timelineRevision(before.timeline) })
    const after = useWorkbenchStore.getState()
    expect(after.timeline).toBe(before.timeline)
    expect(after.timelineHistory.entries.pastStates).toBe(beforeHistory.pastStates)
    expect(after.timelineHistory.entries.futureStates).toBe(beforeHistory.futureStates)
    expect(after.persistRevision).toBe(before.persistRevision)
  })

  it('previews without mutation, applies once, and derives replay from the domain Undo entry', async () => {
    const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
    const plan = {
      operation: 'apply_edit_plan' as const,
      planId: 'plan-a',
      baseRevision,
      summary: 'Move clip B',
      operations: [{ kind: 'move' as const, clipId: 'clip-b', startFrame: 72 }],
    }
    const beforePreview = useWorkbenchStore.getState()
    const beforePreviewHistory = beforePreview.timelineHistory.entries
    const preview = await previewTimelineEditPlan(plan, executionGuard)
    expect(preview).toMatchObject({ operation: 'propose_edit_plan', ok: true })
    expect(useWorkbenchStore.getState().timeline).toBe(beforePreview.timeline)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toBe(beforePreviewHistory.pastStates)
    expect(useWorkbenchStore.getState().timelineHistory.entries.futureStates).toBe(beforePreviewHistory.futureStates)
    expect(useWorkbenchStore.getState().persistRevision).toBe(beforePreview.persistRevision)

    const first = applyEditWrite(await executeTimelineWriteTarget({ input: plan, target: { kind: 'timeline', clipIds: ['clip-b'] }, preconditions: { timeline: { revision: baseRevision } }, ...approval }))
    expect(first).toMatchObject({ operation: 'apply_edit_plan', ok: true, applied: true, replayed: false })
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates.at(-1)?.metadata).toMatchObject({
      projectId: 'project-a',
      planId: 'plan-a',
      beforeRevision: baseRevision,
      afterRevision: first.revision,
      changeId: first.changeId,
    })

    const replay = await executeTimelineWriteTarget({ input: plan, target: { kind: 'timeline', clipIds: ['clip-b'] }, preconditions: { timeline: { revision: baseRevision } }, ...approval })
    expect(replay).toMatchObject({ operation: 'apply_edit_plan', ok: true, applied: false, replayed: true })
    expect(replay).not.toHaveProperty('preview')
    expect(timelineWriteResultSchema.safeParse(replay).success).toBe(true)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
  })

  it('never projects media locations through remove previews or write receipts', async () => {
    const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
    const plan = {
      operation: 'apply_edit_plan' as const,
      planId: 'plan-remove',
      baseRevision,
      summary: 'Remove clip A',
      operations: [{ kind: 'remove' as const, clipId: 'clip-a' }],
    }
    const preview = await previewTimelineEditPlan(plan, executionGuard)
    expect(preview).toMatchObject({ ok: true, diff: { changed: true } })
    expect(JSON.stringify(preview)).not.toContain('/private/fixtures')
    expect(JSON.stringify(preview)).not.toContain('nomi://')
    expect(JSON.stringify(preview)).not.toContain('before')
    expect(JSON.stringify(preview)).not.toContain('after')

    const applied = applyEditWrite(await executeTimelineWriteTarget({
      input: plan,
      target: { kind: 'timeline', clipIds: ['clip-a'] },
      preconditions: { timeline: { revision: baseRevision } },
      ...approval,
    }))
    expect(applied).toMatchObject({ ok: true, applied: true, changed: [{ op: 'remove', clipId: 'clip-a' }] })
    expect(applied).not.toHaveProperty('diff')
    expect(JSON.stringify(applied)).not.toContain('/private/fixtures')
    expect(JSON.stringify(applied)).not.toContain('nomi://')
    expect(applied).not.toHaveProperty('timeline')
  })

  it('rejects stale apply preconditions without mutating Timeline or Undo state', async () => {
    const before = useWorkbenchStore.getState()
    const beforeHistory = before.timelineHistory.entries
    const baseRevision = timelineRevision(before.timeline)
    const result = await executeTimelineWriteTarget({
      input: {
        operation: 'apply_edit_plan',
        planId: 'plan-stale',
        baseRevision,
        summary: 'Move clip B',
        operations: [{ kind: 'move', clipId: 'clip-b', startFrame: 72 }],
      },
      target: { kind: 'timeline', clipIds: ['clip-b'] },
      preconditions: { timeline: { revision: 'stale-revision' } },
      ...approval,
    })
    expect(result).toMatchObject({ ok: false, code: 'capability_target_stale', revision: baseRevision })
    expect(useWorkbenchStore.getState().timeline).toBe(before.timeline)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toBe(beforeHistory.pastStates)
    expect(useWorkbenchStore.getState().timelineHistory.entries.futureStates).toBe(beforeHistory.futureStates)
    expect(useWorkbenchStore.getState().persistRevision).toBe(before.persistRevision)
  })

  it('bounds a large committed receipt before main receipt validation, and says how many clips it left out', async () => {
    const clipCount = TIMELINE_RECEIPT_LIMIT + 8
    const largeTimeline = fixture([], Array.from({ length: clipCount }, (_, index) => ({
      id: `clip-${index}`,
      type: 'video',
      sourceNodeId: `node-${index}`,
      label: `Clip ${index}`,
      startFrame: index * 2,
      endFrame: index * 2 + 1,
      frameCount: 1,
      offsetStartFrame: 0,
      offsetEndFrame: 0,
      url: `/private/clip-${index}.mp4`,
    })))
    useWorkbenchStore.setState({ timeline: largeTimeline, timelineHistory: createTimelineHistory() })
    const baseRevision = timelineRevision(largeTimeline)
    const applied = applyEditWrite(await executeTimelineWriteTarget({
      input: {
        operation: 'apply_edit_plan',
        planId: 'plan-large-ripple',
        baseRevision,
        summary: 'Shift the large video track',
        operations: [{ kind: 'ripple', fromFrame: 0, deltaFrame: 1 }],
      },
      target: { kind: 'timeline', clipIds: [] },
      preconditions: { timeline: { revision: baseRevision } },
      ...approval,
    }))
    expect(applied).toMatchObject({
      operation: 'apply_edit_plan',
      ok: true,
      applied: true,
      totalFrames: clipCount * 2,
      notes: [expect.stringContaining('8 more clips are not listed')],
    })
    expect(applied.pushed).toHaveLength(TIMELINE_RECEIPT_LIMIT)
    expect(timelineWriteResultSchema.safeParse(applied).success).toBe(true)
    expect(JSON.stringify(applied)).not.toContain('/private/')
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
    expect(applied.changeId).toBe('timeline:v1:receipt-plan-a')
  })

  it('rejects a conflicting plan id and never pops a non-Agent edit', async () => {
    const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
    const plan = {
      operation: 'apply_edit_plan' as const,
      planId: 'plan-a',
      baseRevision,
      summary: 'Move clip B',
      operations: [{ kind: 'move' as const, clipId: 'clip-b', startFrame: 72 }],
    }
    const applied = applyEditWrite(await executeTimelineWriteTarget({ input: plan, target: { kind: 'timeline', clipIds: ['clip-b'] }, preconditions: { timeline: { revision: baseRevision } }, ...approval }))
    const conflict = await executeTimelineWriteTarget({
      input: { ...plan, summary: 'Different content' },
      target: { kind: 'timeline', clipIds: ['clip-b'] },
      preconditions: { timeline: { revision: baseRevision } },
      ...approval,
    })
    expect(conflict).toMatchObject({ ok: false, code: 'plan_id_conflict' })

    useWorkbenchStore.getState().retimeTimelineTextClip('missing', 12, 24)
    useWorkbenchStore.getState().captureTimelineUndo()
    const stack = useWorkbenchStore.getState().timelineHistory.entries.pastStates
    const undo = await executeTimelineWriteTarget({
      input: { operation: 'undo_timeline_edit', changeId: applied.changeId, expectedRevision: applied.revision },
      target: { kind: 'timeline', clipIds: [] },
      preconditions: { timeline: { revision: applied.revision } },
      receiptProposalId: 'receipt-undo-a',
      approvalId: 'approval-undo-a',
      actionHash: 'b'.repeat(64),
      ...executionGuard,
    })
    expect(undo).toMatchObject({ ok: false, undone: false, code: 'undo_stale_revision' })
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toEqual(stack)
  })

  it('undoes only the exact Agent entry and rejects the consumed token', async () => {
    const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
    const plan = {
      operation: 'apply_edit_plan' as const,
      planId: 'plan-a',
      baseRevision,
      summary: 'Move clip B',
      operations: [{ kind: 'move' as const, clipId: 'clip-b', startFrame: 72 }],
    }
    const applied = applyEditWrite(await executeTimelineWriteTarget({ input: plan, target: { kind: 'timeline', clipIds: ['clip-b'] }, preconditions: { timeline: { revision: baseRevision } }, ...approval }))
    const request = {
      input: { operation: 'undo_timeline_edit' as const, changeId: applied.changeId, expectedRevision: applied.revision },
      target: { kind: 'timeline' as const, clipIds: [] },
      preconditions: { timeline: { revision: applied.revision } },
      receiptProposalId: 'receipt-undo-a', approvalId: 'approval-undo-a', actionHash: 'b'.repeat(64),
      ...executionGuard,
    }
    expect(await executeTimelineWriteTarget(request)).toMatchObject({ operation: 'undo_timeline_edit', ok: true, undone: true, revision: baseRevision })
    const afterFirstUndo = useWorkbenchStore.getState()
    const afterFirstUndoHistory = afterFirstUndo.timelineHistory.entries
    expect(await executeTimelineWriteTarget(request)).toMatchObject({ ok: false, undone: false })
    expect(useWorkbenchStore.getState().timeline).toBe(afterFirstUndo.timeline)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toBe(afterFirstUndoHistory.pastStates)
    expect(useWorkbenchStore.getState().timelineHistory.entries.futureStates).toBe(afterFirstUndoHistory.futureStates)
  })

  it('rejects Agent undo after a project switch or beneath a legacy Undo entry', async () => {
    const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
    const plan = {
      operation: 'apply_edit_plan' as const,
      planId: 'plan-a',
      baseRevision,
      summary: 'Move clip B',
      operations: [{ kind: 'move' as const, clipId: 'clip-b', startFrame: 72 }],
    }
    const applied = applyEditWrite(await executeTimelineWriteTarget({
      input: plan,
      target: { kind: 'timeline', clipIds: ['clip-b'] },
      preconditions: { timeline: { revision: baseRevision } },
      ...approval,
    }))
    const request = {
      input: {
        operation: 'undo_timeline_edit' as const,
        changeId: applied.changeId,
        expectedRevision: applied.revision,
      },
      target: { kind: 'timeline' as const, clipIds: [] },
      preconditions: { timeline: { revision: applied.revision } },
      receiptProposalId: 'receipt-undo-a',
      approvalId: 'approval-undo-a',
      actionHash: 'b'.repeat(64),
      ...executionGuard,
    }

    const appliedStack = useWorkbenchStore.getState().timelineHistory.entries.pastStates
    const appliedTimeline = useWorkbenchStore.getState().timeline
    const appliedRedo = useWorkbenchStore.getState().timelineHistory.entries.futureStates
    expect(await executeTimelineWriteTarget({ ...request, projectId: 'project-b' })).toMatchObject({ ok: false, undone: false, code: 'undo_token_invalid' })
    expect(useWorkbenchStore.getState().timeline).toBe(appliedTimeline)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toBe(appliedStack)
    expect(useWorkbenchStore.getState().timelineHistory.entries.futureStates).toEqual(appliedRedo)

    useWorkbenchStore.getState().captureTimelineUndo()
    const legacyStack = useWorkbenchStore.getState().timelineHistory.entries.pastStates
    expect(await executeTimelineWriteTarget(request)).toMatchObject({ ok: false, undone: false, code: 'undo_stale_revision' })
    expect(useWorkbenchStore.getState().timeline).toBe(appliedTimeline)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toBe(legacyStack)
    expect(useWorkbenchStore.getState().timelineHistory.entries.futureStates).toEqual(appliedRedo)
  })

  it.each([
    ['the content moved on underneath it', () => changeWithoutUndoEntry(84), 'undo_stale_revision'],
    ['the creator made a later edit', () => useWorkbenchStore.getState().dragTimelineClipTo('clip-b', 84), 'undo_stale_revision'],
  ])('refuses Agent undo once %s, without changing either Undo stack', async (_name, change, code) => {
    const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
    const plan = {
      operation: 'apply_edit_plan' as const,
      planId: 'plan-a',
      baseRevision,
      summary: 'Move clip B',
      operations: [{ kind: 'move' as const, clipId: 'clip-b', startFrame: 72 }],
    }
    const applied = applyEditWrite(await executeTimelineWriteTarget({
      input: plan,
      target: { kind: 'timeline', clipIds: ['clip-b'] },
      preconditions: { timeline: { revision: baseRevision } },
      ...approval,
    }))
    change()
    const afterUserEdit = useWorkbenchStore.getState()
    const afterUserEditHistory = afterUserEdit.timelineHistory.entries
    expect(timelineRevision(afterUserEdit.timeline)).not.toBe(applied.revision)

    const result = await executeTimelineWriteTarget({
      input: {
        operation: 'undo_timeline_edit',
        changeId: applied.changeId,
        expectedRevision: applied.revision,
      },
      target: { kind: 'timeline', clipIds: [] },
      preconditions: { timeline: { revision: applied.revision } },
      receiptProposalId: 'receipt-undo-a',
      approvalId: 'approval-undo-a',
      actionHash: 'b'.repeat(64),
      ...executionGuard,
    })
    expect(result).toMatchObject({ ok: false, undone: false, code })
    expect(useWorkbenchStore.getState().timeline).toBe(afterUserEdit.timeline)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toBe(afterUserEditHistory.pastStates)
    expect(useWorkbenchStore.getState().timelineHistory.entries.futureStates).toBe(afterUserEditHistory.futureStates)
  })
})
