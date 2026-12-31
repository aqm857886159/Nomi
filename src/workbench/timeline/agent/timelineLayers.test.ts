import { describe, expect, it } from 'vitest'
import { timelineEditOf } from '../../../../electron/shared/timeline/timelineTools'
import { inAppTimelineOperationSchema, timelineOperationSchema } from '../../../../electron/shared/timeline/timelineOperations'
import i18n from '../../../i18n'
import { editTimeline, type TimelineOperation } from '../kernel/timelineKernel'
import { loadTimeline } from '../kernel/timelineSavedForm'
import { timelineChanges } from './timelineChanges'
import { timelinePlanLines } from './timelinePlanSummary'
import { missesOf, timelineReceipt } from './timelineReceipt'

// 助手把一段放到别的行：真放过去，回执说清第几层，说给人看的那句说叠在上面还是垫在下面。
const clip = (type: 'video' | 'image' | 'audio', id: string, startFrame: number, endFrame: number) => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0, url: `nomi-local://x/${id}`,
})
const film = () => loadTimeline({
  tracks: [
    { id: 'imageTrack', type: 'image', clips: [clip('image', 'c', 180, 240)] }, // 前后没有视频压着：读进来就在主行最后
    { id: 'videoTrack', type: 'video', clips: [clip('video', 'a', 0, 90), clip('video', 'b', 90, 180)] },
    { id: 'audioTrack', type: 'audio', clips: [clip('audio', 'music', 0, 180)] },
  ],
  textClips: [],
}).timeline
function edit(operations: TimelineOperation[]) {
  const before = film(), result = editTimeline(before, operations)
  const changes = timelineChanges(before, result.timeline, operations)
  return {
    result,
    receipt: timelineReceipt(before, result.timeline, operations, result, []),
    lines: timelinePlanLines(changes, missesOf(operations, [before, ...result.steps]), result.timeline, (key, values) => i18n.t(key, { lng: 'zh', ...values })),
    spans: Object.fromEntries(result.timeline.tracks.map((track) => [track.id, track.clips.map(({ id, startFrame, endFrame }) => `${id} ${startFrame}-${endFrame}`)])),
  }
}

describe('助手把一段放到别的行', () => {
  it('同一帧只换行也算改过：叠上去、垫下去都说得出来，别的镜头合拢', () => {
    const over = edit([{ kind: 'move', clipId: 'c', startFrame: 30, layer: 1 }])
    expect(over.spans).toMatchObject({ videoTrack: ['a 0-90', 'b 90-180'], 'videoTrack-2': ['c 30-90'] })
    expect(over.receipt.changed).toEqual([{ op: 'move', clipId: 'c', sourceId: 'node-c', startFrame: 30, endFrame: 90, layer: 1, time: '1.00–3.00 s' }])
    expect(over.receipt.notes).toBeUndefined()
    const under = edit([{ kind: 'move', clipId: 'c', startFrame: 180, layer: -1 }])
    expect(under.spans).toMatchObject({ videoTrack: ['a 0-90', 'b 90-180'], underTrack: ['c 180-240'] })
    expect(under.receipt.changed?.[0]).toMatchObject({ clipId: 'c', startFrame: 180, layer: -1 })
    expect([over.lines.length, under.lines.length]).toEqual([1, 1])
    expect(new Set([...over.lines, ...under.lines]).size).toBe(2)
  })

  it('说的那一层没有、或被占着：放到能放的那一层，并说清是第几层、为什么', () => {
    expect(edit([{ kind: 'move', clipId: 'c', startFrame: 0, layer: 5 }]).receipt.notes).toEqual(['On another layer (1): c is on layer 1, not 5: no empty layer is kept in between'])
    expect(edit([{ kind: 'move', clipId: 'c', startFrame: 0, layer: 1 }, { kind: 'move', clipId: 'b', startFrame: 30, layer: 1 }]).receipt.notes)
      .toContain('On another layer (1): b is on layer 2, not 1: c (0.00–2.00 s) is there')
  })

  it('声音写了第几层就和原来那条一起响；没写又没空位，拒绝里说得出这条路', () => {
    const sequence = [{ clip: { ...film().tracks.flatMap((track) => track.clips)[3], id: 'bell', endFrame: 30, frameCount: 30 } }]
    const both = edit([{ kind: 'place', sequence, startFrame: 60, layer: 1 }])
    expect(both.spans).toMatchObject({ audioTrack: ['music 0-180'], 'audioTrack-2': ['bell 60-90'] })
    const refused = edit([{ kind: 'place', sequence, startFrame: 60 }]).result
    expect(refused.ok).toBe(false)
    expect(refused.diagnostics[0].message).toContain('layer 1')
  })

  it('工具里写的 layer 原样到操作里；不带起始帧的也不和别的并成一串', () => {
    const edited = timelineEditOf('add_clips', { clips: [{ sourceId: 'n1' }, { sourceId: 'n2', layer: 1 }, { sourceId: 'n3', startFrame: 12, layer: -1 }] })
    expect(edited?.operations).toEqual([
      { kind: 'place', items: [{ sourceId: 'n1' }] },
      { kind: 'place', items: [{ sourceId: 'n2' }], startFrame: undefined, layer: 1 },
      { kind: 'place', items: [{ sourceId: 'n3' }], startFrame: 12, layer: -1 },
    ])
    for (const operation of edited?.operations ?? []) expect(timelineOperationSchema.safeParse(operation).success).toBe(true)
    expect(timelineEditOf('move_clips', { moves: [{ clipId: 'c', startFrame: 5, layer: -1 }] })?.operations).toEqual([{ kind: 'move', clipId: 'c', startFrame: 5, layer: -1 }])
  })

  it('add_voiceovers 与 replace_clip_audio 只进入应用内计划 schema，不暴露给外部 MCP schema', () => {
    const voice = timelineEditOf('add_voiceovers', { items: [{ sourceId: 'n1', startFrame: 30 }] })
    const replace = timelineEditOf('replace_clip_audio', { clipId: 'a', sourceId: 'n1' })
    expect(voice?.operations).toEqual([{ kind: 'place-voiceovers', items: [{ sourceId: 'n1', startFrame: 30 }] }])
    expect(replace?.operations).toEqual([{ kind: 'replace-clip-audio', clipId: 'a', sourceId: 'n1' }])
    for (const op of [...(voice?.operations ?? []), ...(replace?.operations ?? [])]) {
      expect(inAppTimelineOperationSchema.safeParse(op).success).toBe(true)
      expect(timelineOperationSchema.safeParse(op).success).toBe(false)
    }
    expect(() => timelineEditOf('add_voiceovers', { items: [{ sourceId: 'n1', startFrame: 30, sourceEndFrame: 90 }] })).toThrow(/Unrecognized key/)
    expect(() => timelineEditOf('replace_clip_audio', { clipId: 'a', sourceId: 'n1', sourceStartFrame: 15 })).toThrow(/Unrecognized key/)
  })
})
