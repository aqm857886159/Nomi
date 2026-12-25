import { describe, expect, it } from 'vitest'
import { editTimeline } from '../kernel/timelineKernel'
import { timelineChanges } from './timelineChanges'
import { timelineEditBands } from './timelinePlanPreview'
import { timelinePlanLines, type PlanTranslate } from './timelinePlanSummary'
import { missesOf } from './timelineReceipt'
import { zhTimelineEditor } from '../../../i18n/locales/timelineEditor'
import type { ResolvedOperation } from './resolveTimelinePlan'
import type { TimelineState } from '../timelineTypes'

const clip = (id: string, label: string, startFrame: number, endFrame: number): TimelineState['tracks'][number]['clips'][number] => ({
  id,
  type: 'video',
  sourceNodeId: `node-${id}`,
  label,
  startFrame,
  endFrame,
  frameCount: endFrame - startFrame,
  offsetStartFrame: 0,
  offsetEndFrame: 0,
})

const timeline = (): TimelineState => ({
  version: 1,
  fps: 30,
  scale: 1,
  playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'visual', label: '图片轨', clips: [] },
    { id: 'videoTrack', type: 'visual', label: '视频轨', clips: [clip('clip-a', '开场', 0, 60), clip('clip-b', '推门', 60, 120)] },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
  ],
  textClips: [{ id: 'caption-2', text: '旧字幕', style: 'caption', startFrame: 60, endFrame: 90 }],
  transitions: [],
})

// 色带是「改完之后」画的：拿改动前和内核真应用出来的结果对比。
const bandsAfter = (operations: readonly ResolvedOperation[], before = timeline()) => {
  const { ok, timeline: after } = editTimeline(before, operations)
  return ok ? timelineEditBands(timelineChanges(before, after, operations)) : []
}
const linesAfter = (operations: readonly ResolvedOperation[], before: TimelineState, t: PlanTranslate) => {
  const { timeline: after, steps } = editTimeline(before, operations)
  return timelinePlanLines(timelineChanges(before, after, operations), missesOf(operations, [before, ...steps]), before.fps, t)
}

describe('timeline edit highlight', () => {
  it('highlights framing, layout, font and text removal', () => {
    for (const patch of [{ position: { x: 0.3, y: 0.7 } }, { scale: 2 }, { fontFamily: 'songti' as const }]) {
      expect(bandsAfter([{ kind: 'clip-framing', clipId: 'clip-b', framing: { fit: 'cover' } }, { kind: 'text', action: 'edit', clipId: 'caption-2', ...patch }])).toEqual([
        { kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 120 },
        { kind: 'changed', clipId: 'caption-2', startFrame: 60, endFrame: 90 },
      ])
    }
    expect(bandsAfter([{ kind: 'text', action: 'remove', clipId: 'caption-2' }]))
      .toEqual([{ kind: 'removed', clipId: 'caption-2', startFrame: 60, endFrame: 61 }])
  })

  it('marks a trimmed clip at its new length and a removed clip as a one-frame mark at the cut', () => {
    expect(bandsAfter([{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 }]))
      .toEqual([{ kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 105 }])
    expect(bandsAfter([{ kind: 'remove', clipIds: ['clip-a'] }])[0])
      .toEqual({ kind: 'removed', clipId: 'clip-a', startFrame: 0, endFrame: 1 })
  })

  it('marks clips that only moved when nothing else changed', () => {
    expect(bandsAfter([{ kind: 'move', clipId: 'clip-b', startFrame: 300 }]).map((band) => band.clipId))
      .toContain('clip-b')
    expect(timelineChanges(timeline(), timeline(), [])).toEqual([])
  })

  // 三段挨着：开场 0–60、推门 60–120、回望 120–180。
  const threeClips = (): TimelineState => {
    const state = timeline()
    state.tracks[1]!.clips.push(clip('clip-c', '回望', 120, 180))
    return state
  }
  const marksAfter = (operations: readonly ResolvedOperation[]) => bandsAfter(operations, threeClips()).map(band => [band.kind, band.clipId, band.startFrame])

  it('marks the clip the Agent moved even when the same turn removed and added, not the ones pushed along', () => {
    expect(marksAfter([
      { kind: 'remove', clipIds: ['clip-a'], ripple: true },
      { kind: 'move', clipId: 'clip-c', startFrame: 300 },
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 400, endFrame: 430 },
    ])).toEqual([['removed', 'clip-a', 0], ['changed', 'clip-c', 300], ['added', 'intro', 400]])
    // 只删开头：后面两段前移、字幕跟着走，一处都不算它挪的。
    expect(marksAfter([{ kind: 'remove', clipIds: ['clip-a'], ripple: true }])).toEqual([['removed', 'clip-a', 0]])
  })

  it('puts the earliest mark, where the playhead lands, on a clip moved to the opening', () => {
    expect(marksAfter([
      { kind: 'move', clipId: 'clip-c', startFrame: 0 },
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 400, endFrame: 430 },
    ])[0]).toEqual(['changed', 'clip-c', 0])
  })

  it('marks a caption the Agent retimed', () => {
    expect(marksAfter([{ kind: 'text', action: 'edit', clipId: 'caption-2', startFrame: 120, endFrame: 150 }])).toEqual([['changed', 'caption-2', 120]])
  })

  it('marks a placed shot as new and a replaced shot as changed, not the ones that made room', () => {
    const placed = clip('clip-new', '备选', 0, 60)
    expect(marksAfter([{ kind: 'place', sequence: [{ clip: placed }], beforeClipId: 'clip-b' }])).toEqual([['added', 'clip-new', 60]])
    expect(marksAfter([{ kind: 'replace', clipId: 'clip-b', clip: { ...placed, url: 'nomi-local://asset/other.mp4' } }])).toEqual([['changed', 'clip-b', 60]])
  })

  it('places a new transition on the incoming clip head for its own duration', () => {
    const bands = bandsAfter([
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 },
    ])
    expect(bands).toEqual([{ kind: 'added', clipId: 'clip-b', startFrame: 60, endFrame: 72 }])
  })

  it('reports settings-only edits as a change over the clip rather than as geometry', () => {
    const bands = bandsAfter([
      { kind: 'clip-audio', clipId: 'clip-b', audio: { gainDb: -6, fadeOutFrames: 15 } },
      { kind: 'text', action: 'edit', clipId: 'caption-2', text: 'X' },
    ])
    expect(bands).toEqual([
      { kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 120 },
      { kind: 'changed', clipId: 'caption-2', startFrame: 60, endFrame: 90 },
    ])
  })

  it('marks nothing when the plan would be rejected by the kernel', () => {
    expect(bandsAfter([
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'missing', type: 'dissolve', durationFrames: 6 },
    ])).toEqual([])
  })
})

const words = { ...zhTimelineEditor.agentPlan } as Record<string, string>
const zh = (key: string, values: Record<string, unknown> = {}) => (words[key.split('.').at(-1)!] ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]))

describe('timeline plan summary', () => {
  // The card must never show raw operation JSON, so the assertion here is that
  // every line resolves a key and carries the user-facing unit, not frames.
  const t = (key: string, values?: Record<string, unknown>): string => `${key}(${JSON.stringify(values ?? {})})`

  it('describes what is on the timeline now: a caption added and restyled in one go is one line', () => {
    const lines = linesAfter([
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 95, endFrame: 110, scale: 1.2 },
      { kind: 'text', action: 'edit', clipId: 'intro', fontFamily: 'yuanti' },
      { kind: 'clip-framing', clipId: 'clip-b', framing: { fit: 'cover', offsetX: -0.2 } },
      { kind: 'text', action: 'remove', clipId: 'caption-2' },
    ], timeline(), t)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('-20%')
    expect(lines[1]).toContain('textRemove')
    for (const said of ['Intro', '0:03.17', '120%', 'fonts.yuanti']) expect(lines[2]).toContain(said)
  })

  it('names the clip the user sees and states durations in seconds', () => {
    const said = linesAfter([
      { kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 },
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 },
      { kind: 'text', action: 'edit', clipId: 'caption-2', text: 'X' },
      { kind: 'clip-audio', clipId: 'clip-b', audio: { gainDb: -6, fadeOutFrames: 15 } },
    ], timeline(), t)
    const line = (key: string) => said.find((text) => text.includes(key))
    expect(line('trimShortenEnd')).toContain('"clip":"推门"')
    expect(line('trimShortenEnd')).toContain('"seconds":"0.50"')
    expect(line('transitionSet')).toContain('"to":"推门"')
    expect(line('textWords')).toContain('旧字幕')
    expect(line('audioGain')).toContain('audioFadeOut')
  })

  it.each<[string, ResolvedOperation[], string[]]>([
    ['左边往后移是变短', [{ kind: 'trim', clipId: 'clip-b', edge: 'left', deltaFrame: 15 }], ['「推门」开头收紧 0.50 秒', '1 条字幕跟着挪']],
    ['想拉长、素材到头了：说要多少、给了多少、为什么', [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: 30 }], [words.unchanged, '「推门」要拉长 1.00 秒，只拉了 0.00 秒：素材到头了']],
    ['想挪的地方有人占着：说停在哪、谁占着', [{ kind: 'move', clipId: 'clip-b', startFrame: 45 }], [words.unchanged, '「推门」停在 0:02.00 到 0:04.00，要的是 0:01.50 到 0:03.50：「开场」在那里']],
    ['裁短并合拢：说清后面跟着动了几段', [{ kind: 'trim', clipId: 'clip-a', edge: 'right', deltaFrame: -30, ripple: true }], ['「开场」结尾收紧 1.00 秒，后面往前合拢', '顺带挪了 1 段 · 1 条字幕跟着挪']],
    ['一条字幕一次改几样，只成一句', [{ kind: 'text', action: 'edit', clipId: 'caption-2', text: '回来了', style: 'title', endFrame: 120 }], ['字幕「旧字幕」：改成「回来了」 · 标题体 · 0:02.00 到 0:04.00']],
    ['删镜头带走字幕：字幕写的什么也说出来', [{ kind: 'remove', clipId: 'clip-b', ripple: true }], ['删掉「推门」', '跟着删掉「旧字幕」']],
  ])('%s', (_name, operations, said) => {
    expect(linesAfter(operations, timeline(), zh)).toEqual(said)
  })

  it('跟着镜头删掉的图、配音、字幕：高亮标了哪几处，那一行就写哪几样；先改过字幕再删也写', () => {
    const before = timeline()
    before.tracks[0].clips = [{ ...clip('pic', '门牌图', 70, 110), type: 'image' }]
    before.tracks[2].clips = [{ ...clip('voice', '推门配音', 60, 110), type: 'audio' }]
    const operations: ResolvedOperation[] = [{ kind: 'text', action: 'edit', clipId: 'caption-2', text: '新字幕' }, { kind: 'remove', clipId: 'clip-b', ripple: true }]
    const marked = bandsAfter(operations, before).filter((band) => band.kind === 'removed').map((band) => band.clipId)
    expect(marked.sort()).toEqual(['caption-2', 'clip-b', 'pic', 'voice'])
    const along = linesAfter(operations, before, zh).at(-1)!
    for (const name of [zh('removedAlong', { clips: '' }), '「门牌图」', '「推门配音」', '「旧字幕」']) expect(along).toContain(name)
    expect(along).not.toContain('「推门」')
  })
})
