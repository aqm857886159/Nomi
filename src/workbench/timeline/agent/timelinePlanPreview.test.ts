import { describe, expect, it } from 'vitest'
import { timelinePlanOperations, timelinePlanPreviewBands } from './timelinePlanPreview'
import { timelinePlanLines } from './timelinePlanSummary'
import { zhTimelineEditor } from '../../../i18n/locales/timelineEditor'
import type { ResolvedOperation } from './resolveTimelinePlan'
import type { TimelineState } from '../timelineTypes'

/** 这里的计划不写来源，不用先去查画布。 */
const plan = (value: unknown) => timelinePlanOperations(value) as ResolvedOperation[]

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

describe('timeline plan preview', () => {
  it('rejects operation shapes the kernel cannot execute instead of drawing something', () => {
    expect(timelinePlanOperations(undefined)).toEqual([])
    expect(timelinePlanOperations([{ kind: 'teleport' }])).toEqual([])
    expect(timelinePlanOperations([{ kind: 'remove', clipId: 'clip-a' }])).toHaveLength(1)
  })

  it('keeps recognized entries and highlights framing, layout, font and text removal', () => {
    const frame = { kind: 'clip-framing', clipId: 'clip-b', framing: { fit: 'cover' } }
    for (const patch of [{ position: { x: 0.3, y: 0.7 } }, { scale: 2 }, { fontFamily: 'songti' }]) {
      const layout = { kind: 'text', action: 'edit', clipId: 'caption-2', ...patch }
      const ops = plan([frame, { kind: 'future' }, { kind: 'text', action: 'edit' }, layout])
      expect(ops).toEqual([frame, layout])
      expect(timelinePlanPreviewBands(timeline(), ops)).toEqual([
        { kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 120 },
        { kind: 'changed', clipId: 'caption-2', startFrame: 60, endFrame: 90 },
      ])
    }
    expect(timelinePlanPreviewBands(timeline(), [{ kind: 'text', action: 'remove', clipId: 'caption-2' }]))
      .toEqual([{ kind: 'removed', clipId: 'caption-2', startFrame: 60, endFrame: 90 }])
  })

  it('marks only the frames a trim actually removes, not the whole clip', () => {
    const bands = timelinePlanPreviewBands(timeline(), plan([{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 }]))
    expect(bands).toEqual([{ kind: 'removed', clipId: 'clip-b', startFrame: 105, endFrame: 120 }])
  })

  it('places a new transition on the incoming clip head for its own duration', () => {
    const bands = timelinePlanPreviewBands(timeline(), plan([
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 },
    ]))
    expect(bands).toEqual([{ kind: 'added', clipId: 'clip-b', startFrame: 60, endFrame: 72 }])
  })

  it('reports settings-only edits as a change over the clip rather than as geometry', () => {
    const bands = timelinePlanPreviewBands(timeline(), plan([
      { kind: 'clip-audio', clipId: 'clip-b', audio: { gainDb: -6, fadeOutFrames: 15 } },
      { kind: 'text', action: 'edit', clipId: 'caption-2', text: 'X' },
    ]))
    expect(bands).toEqual([
      { kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 120 },
      { kind: 'changed', clipId: 'caption-2', startFrame: 60, endFrame: 90 },
    ])
  })

  it('previews nothing when the plan would be rejected by the kernel', () => {
    expect(timelinePlanPreviewBands(timeline(), plan([
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'missing', type: 'dissolve', durationFrames: 6 },
    ]))).toEqual([])
  })
})

describe('timeline plan summary', () => {
  // The card must never show raw operation JSON, so the assertion here is that
  // every line resolves a key and carries the user-facing unit, not frames.
  const t = (key: string, values?: Record<string, unknown>): string => `${key}(${JSON.stringify(values ?? {})})`

  it('describes placed time and actual text settings in review order', () => {
    const lines = timelinePlanLines([
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 85, endFrame: 100, scale: 1.2 },
      { kind: 'text', action: 'edit', clipId: 'intro', fontFamily: 'yuanti' },
      { kind: 'clip-framing', clipId: 'clip-b', framing: { fit: 'cover', offsetX: -0.2 } },
      { kind: 'text', action: 'remove', clipId: 'caption-2' },
    ], timeline(), t)
    expect(lines[0].text).toContain('0:03.00')
    expect(lines[0].text).toContain('120%')
    expect(lines[1].text).toContain('Intro')
    expect(lines[1].text).toContain('fonts.yuanti')
    expect(lines[2].text).toContain('-20%')
    expect(lines[3].text).toContain('textRemove')
  })

  it('names the clip the user sees and states durations in seconds', () => {
    const lines = timelinePlanLines(plan([
      { kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 },
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 },
      { kind: 'text', action: 'edit', clipId: 'caption-2', text: 'X' },
      { kind: 'clip-audio', clipId: 'clip-b', audio: { gainDb: -6, fadeOutFrames: 15 } },
    ]), timeline(), t)
    expect(lines[0]?.text).toContain('trimShortenEnd')
    expect(lines[0]?.text).toContain('"clip":"推门"')
    expect(lines[0]?.text).toContain('"seconds":"0.50"')
    expect(lines[1]?.text).toContain('transitionSet')
    expect(lines[2]?.text).toContain('textWords')
    expect(lines[3]?.text).toContain('audioGain')
    expect(lines[3]?.text).toContain('audioFadeOut')
    expect(lines.every((line) => line.technical.startsWith('{'))).toBe(true)
  })

  it.each<[string, unknown[], string[]]>([
    ['左边往后移是变短', [{ kind: 'trim', clipId: 'clip-b', edge: 'left', deltaFrame: 15 }], ['「推门」开头收紧 0.50 秒', '1 条字幕跟着挪']],
    ['想拉长、素材到头了：说要多少、给了多少、为什么', [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: 30 }], ['「推门」要拉长 1.00 秒，只拉了 0.00 秒：素材到头了']],
    ['想挪的地方有人占着：说停在哪、谁占着', [{ kind: 'move', clipId: 'clip-b', startFrame: 45 }], ['「推门」停在 0:02.00 到 0:04.00，要的是 0:01.50 到 0:03.50：「开场」在那里']],
    ['裁短并合拢：说清后面跟着动了几段', [{ kind: 'trim', clipId: 'clip-a', edge: 'right', deltaFrame: -30, ripple: true }], ['「开场」结尾收紧 1.00 秒，后面往前合拢', '顺带挪了 1 段 · 1 条字幕跟着挪']],
    ['一条字幕一次改几样，只成一句', [{ kind: 'text', action: 'edit', clipId: 'caption-2', text: '回来了', style: 'title', endFrame: 120 }], ['字幕「旧字幕」：改成「回来了」 · 标题体 · 0:02.00 到 0:04.00']],
    ['删镜头带走字幕：字幕写的什么也说出来', [{ kind: 'remove', clipId: 'clip-b', ripple: true }], ['删掉「推门」，后面往前合拢', '跟着删了 1 条字幕：「旧字幕」']],
  ])('%s', (_name, operations, said) => {
    const words = { ...zhTimelineEditor.agentPlan } as Record<string, string>
    const zh = (key: string, values: Record<string, unknown> = {}) => (words[key.split('.').at(-1)!] ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]))
    expect(timelinePlanLines(plan(operations), timeline(), zh).map((line) => line.text)).toEqual(said)
  })
})
