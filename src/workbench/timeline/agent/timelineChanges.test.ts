import { describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import { itemsOf } from '../kernel/timelineFollow'
import { editTimeline } from '../kernel/timelineKernel'
import { loadTimeline } from '../kernel/timelineSavedForm'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import type { ResolvedOperation } from './resolveTimelinePlan'
import { isClip, timelineChanges, type TimelineChange } from './timelineChanges'
import { landingFrame, timelineEditBands } from './timelinePlanPreview'
import { timelinePlanLines } from './timelinePlanSummary'
import { missesOf } from './timelineReceipt'

const zh = (key: string, values?: Record<string, unknown>) => String(i18n.getFixedT('zh-CN')(key as never, values as never))
const clip = (type: TimelineClip['type'], id: string, startFrame: number, endFrame: number, label = `片段${id}`): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label, startFrame, endFrame,
  ...(type === 'image' ? { frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0 } : { frameCount: 400, offsetStartFrame: 60, offsetEndFrame: 340 - endFrame + startFrame }),
})
const film = (): TimelineState => loadTimeline({
  version: 1, fps: 30, scale: 1,
  tracks: [
    { id: 'imageTrack', type: 'image', clips: [clip('image', 'pic', 300, 390)] },
    { id: 'videoTrack', type: 'video', clips: [clip('video', 'a', 0, 90), clip('video', 'b', 90, 210), clip('video', 'c', 210, 300)] },
    { id: 'audioTrack', type: 'audio', clips: [clip('audio', 'music', 0, 330)] },
  ],
  textClips: [['ta', 10, 60], ['tb', 100, 150], ['tb2', 160, 205], ['tc', 220, 290]].map(([id, startFrame, endFrame]) => ({ id, text: `字幕${id}`, style: 'caption', startFrame, endFrame })),
  transitions: [{ id: 'ab', fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 15 }, { id: 'bc', fromClipId: 'b', toClipId: 'c', type: 'fade' }],
}).timeline
const placeOf = ({ startFrame, endFrame }: { startFrame: number; endFrame: number }) => `${startFrame}-${endFrame}`
/** 这一条说的是现在时间轴上的哪几段；was 是原来的哪一段（切开只留后半的，编号换了）。 */
const nowIn = (change: TimelineChange) => change.kind === 'cut' ? [...change.pieces] : change.kind === 'seam' || change.kind === 'removed' || change.kind === 'aspect' ? [] : [change.now]
const wasIn = (change: TimelineChange) => change.kind === 'seam' || change.kind === 'added' || change.kind === 'aspect' ? [] : [change.was]

describe('改动名单', () => {
  it('随机改一两步：名单空 = 内核说没变；动了的都在上面，没动的一个不提；那一行有话、没有编号', () => {
    let seed = 20_261_223
    const pick = (count: number) => { seed = (seed * 16807) % 2147483647; return Math.floor((seed / 2147483647) * count) }
    const one = <T>(items: readonly T[]): T => items[pick(items.length)]
    const operation = (timeline: TimelineState): ResolvedOperation => {
      const clips = itemsOf(timeline).filter(isClip)
      const clipId = one(clips).id
      const target = clips.find(({ id }) => id === clipId)!
      const near = one([-60, -30, 0, 0, 30, 60])
      return one<() => ResolvedOperation>([
        () => ({ kind: 'trim', clipId, edge: one(['left', 'right'] as const), deltaFrame: near, ...(target.type !== 'audio' && pick(2) ? { ripple: true } : {}) }),
        () => ({ kind: 'move', clipId, startFrame: Math.max(0, target.startFrame + near) }),
        () => ({ kind: 'remove', clipIds: [clipId], ripple: pick(2) === 0 }),
        () => ({ kind: 'split', clipId, atFrame: target.startFrame + 20 + pick(20) }),
        () => ({ kind: 'transition', action: 'set', fromClipId: 'a', toClipId: 'b', type: one(['dissolve', 'fade', 'cut'] as const), ...(pick(2) ? { durationFrames: 15 } : {}) }),
        () => ({ kind: 'transition', action: 'remove', fromClipId: one(['a', 'b']), toClipId: one(['b', 'c']) }),
        () => ({ kind: 'clip-audio', clipId: one(['a', 'b', 'music']), audio: one([{ gainDb: 0 }, { gainDb: -6 }, { muted: false }, { fadeOutFrames: 20 }]) }),
        () => ({ kind: 'clip-framing', clipId: one(['a', 'c']), framing: one([{ scale: 1 }, { scale: 1.5 }, { fit: 'contain' as const }]) }),
        () => ({ kind: 'text', action: 'edit', clipId: one(['ta', 'tb']), ...one([{ text: '字幕ta' }, { startFrame: 100 + near }, { style: 'title' as const }]) }),
        () => ({ kind: 'place', sequence: [{ clip: { ...clip('video', `new${pick(1000)}`, 0, 60, '新镜头'), frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 } }], beforeClipId: one(['a', 'b', 'c']) }),
      ])()
    }
    const seen = { same: 0, changed: 0 }
    for (let round = 0; round < 4000; round += 1) {
      const before = film()
      const operations: ResolvedOperation[] = [operation(before)]
      if (pick(2)) operations.push(operation(editTimeline(before, operations).timeline))
      const { ok, timeline: after, steps } = editTimeline(before, operations)
      if (!ok) continue
      const changes = timelineChanges(before, after, operations)
      const told = JSON.stringify(operations)
      expect(changes.length === 0, told).toBe(after === before)
      seen[after === before ? 'same' : 'changed'] += 1
      const [was, now] = [before, after].map((timeline) => new Map(itemsOf(timeline).map((item) => [item.id, placeOf(item)])))
      const listed = new Set(changes.flatMap((change) => [...nowIn(change), ...wasIn(change)]).map(({ id }) => id))
      for (const id of new Set([...was.keys(), ...now.keys()])) if (was.get(id) !== now.get(id)) expect(listed.has(id), `${id} ${told}`).toBe(true)
      // 名单上写的位置就是时间轴上现在的位置；标亮的地方也在时间轴上。
      for (const item of changes.flatMap(nowIn)) expect(now.get(item.id), told).toBe(placeOf(item))
      for (const mark of timelineEditBands(changes)) if (mark.kind !== 'removed') expect(now.has(mark.clipId), told).toBe(true)
      expect(landingFrame(changes, after) === undefined, told).toBe(changes.length === 0)
      const lines = timelinePlanLines(changes, missesOf(operations, [before, ...steps]), before, zh)
      expect(lines.length, told).toBeGreaterThan(0)
      expect(lines.includes(zh('timelineEditor.agentPlan.unchanged')), told).toBe(changes.length === 0)
      expect(lines.join(), told).not.toMatch(/-split|agentPlan|\{\{|undefined|NaN|new\d/)
    }
    expect(Math.min(seen.same, seen.changed)).toBeGreaterThan(200)
  })

  it('明确选适应也要有取景回执，不能被归成片段挪动', () => {
    const before = film()
    before.aspects = ['9:16']
    before.tracks.flatMap(track => track.clips).find(item => item.id === 'a')!.sourceAspectRatio = 480 / 832
    const operations: ResolvedOperation[] = [{ kind: 'clip-framing', clipId: 'a', framing: { fit: 'contain' } }]
    const after = editTimeline(before, operations).timeline
    const lines = timelinePlanLines(timelineChanges(before, after, operations), [], before, zh)
    expect(lines).toEqual([zh('timelineEditor.agentPlan.framing', { clip: '片段a', changes: zh('timelinePreview.contain') })])
  })

  it('前后对调，方向就反过来：收紧变延长，合拢变让开，放上变删掉', () => {
    const before = film()
    const operations: ResolvedOperation[] = [{ kind: 'trim', clipId: 'b', edge: 'right', deltaFrame: -30, ripple: true }]
    const after = editTimeline(before, operations).timeline
    const say = (from: TimelineState, to: TimelineState) => timelinePlanLines(timelineChanges(from, to, operations), [], to, zh)[0]
    const words = (key: string, change: string) => zh(`timelineEditor.agentPlan.${key}`, { change })
    const sentence = (key: string) => zh(`timelineEditor.agentPlan.${key}`, { clip: '片段b', seconds: '1.00' })
    expect(say(before, after)).toBe(words('thenClose', sentence('trimShortenEnd')))
    expect(say(after, before)).toBe(words('thenOpen', sentence('trimExtendEnd')))
    const kinds = (from: TimelineState, to: TimelineState) => timelineChanges(from, to, []).filter((change) => change.kind === 'added' || change.kind === 'removed').map(({ kind }) => kind)
    const without = editTimeline(before, [{ kind: 'remove', clipIds: ['c'], ripple: true }]).timeline
    expect(kinds(before, without)).toEqual(['removed', 'removed'])
    expect(kinds(without, before)).toEqual(['added', 'added'])
  })

  it('没名字的片段不拿编号顶', () => {
    const before = film()
    before.tracks[1].clips[0].label = ''
    const operations: ResolvedOperation[] = [{ kind: 'trim', clipId: 'a', edge: 'right', deltaFrame: -30 }]
    const { timeline: after } = editTimeline(before, operations)
    expect(timelinePlanLines(timelineChanges(before, after, operations), [], after, zh)[0]).toContain(zh('timelineEditor.agentPlan.untitled'))
  })
})

// 放和换遇上配乐、旁白、更靠后的字幕：接在最后一个画面后面，播放头停在新镜头第一帧，声音一帧不动；插在中间，那一处往后的旁白跟着让开，从头铺的配乐不动。
describe('放上去、换上去停在哪', () => {
  const piece = (type: TimelineClip['type'], id: string, startFrame: number, endFrame: number): TimelineClip => ({ id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0 })
  const SHOTS = [piece('video', 'a', 0, 100), piece('video', 'b', 100, 200), piece('video', 'c', 200, 300)]
  const of = (audio: TimelineClip[], { image = [], video = SHOTS, tail = false }: { image?: TimelineClip[]; video?: TimelineClip[]; tail?: boolean } = {}) => loadTimeline({
    tracks: [{ id: 'imageTrack', type: 'image', clips: image }, { id: 'videoTrack', type: 'video', clips: video }, { id: 'audioTrack', type: 'audio', clips: audio }],
    textClips: tail ? [{ id: 'tail', text: '片尾', style: 'caption', startFrame: 400, endFrame: 500 }] : [],
  }).timeline
  const music = piece('audio', 'm', 0, 900)
  /** 片尾（最后一个画面结束在第几帧）；把 90 帧插到近景前面以后，声音在哪。 */
  const FILMS: [string, TimelineState, number, string[]][] = [
    ['只有画面', of([]), 300, []],
    ['整条配乐', of([music]), 300, ['0-900']],
    ['旁白比画面长', of([piece('audio', 'n1', 0, 200), piece('audio', 'n2', 200, 450)]), 300, ['0-200', '290-540']],
    ['字幕更靠后', of([], { tail: true }), 300, []],
    ['最后是图片', of([music], { image: [piece('image', 'p', 300, 360)] }), 360, ['0-900']],
    ['只有配乐', of([music], { video: [] }), 0, ['0-900']],
  ]
  const x = piece('video', 'x', 0, 90)
  const place = (clips: TimelineClip[], beforeClipId?: string): ResolvedOperation => ({ kind: 'place', sequence: clips.map((item) => ({ clip: item })), ...(beforeClipId ? { beforeClipId } : {}) })
  const swap: ResolvedOperation = { kind: 'replace', clipId: 'c', clip: { ...x, id: 'c', endFrame: 100, frameCount: 100 } }

  it.each(FILMS)('%s', (_name, before, end, afterInsert) => {
    const soundsOf = (timeline: TimelineState) => itemsOf(timeline).filter((item) => isClip(item) && item.type === 'audio').map(placeOf)
    const lands = (operations: ResolvedOperation[], id: string, at: number, sounds = soundsOf(before)) => {
      const { ok, timeline: after } = editTimeline(before, operations)
      expect(ok).toBe(true)
      expect(itemsOf(after).find((item) => item.id === id)?.startFrame).toBe(at)
      expect(landingFrame(timelineChanges(before, after, operations), after)).toBe(at)
      expect(soundsOf(after)).toEqual(sounds)
    }
    lands([place([x])], 'x', end)
    lands([place([x, piece('video', 'y', 0, 60)])], 'x', end)
    if (end === 0) return
    lands([place([x], 'b')], 'x', 100, afterInsert)
    lands([swap], 'c', 200)
    if (end === 300) lands([{ kind: 'remove', clipIds: ['c'], ripple: true }, place([x])], 'x', 200)
  })
})

describe('改画幅的改动名单和创作者摘要', () => {
  it('点出露黑边的镜头名，并高亮会受影响的几段', () => {
    const clip = (id: string, label: string, startFrame: number, sourceAspectRatio: number): TimelineClip => ({
      id, type: 'video', sourceNodeId: `node-${id}`, label, startFrame, endFrame: startFrame + 60,
      frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio,
    })
    const before = loadTimeline({
      aspect: '16:9',
      tracks: [{
        id: 'videoTrack',
        type: 'video',
        clips: [clip('a', '开场', 0, 16 / 9), clip('b', '竖镜', 60, 9 / 16), clip('c', '回望', 120, 16 / 9)],
      }],
    }).timeline
    const operations: ResolvedOperation[] = [{ kind: 'aspect', aspectRatio: '9:16' }]
    const { timeline: after } = editTimeline(before, operations)
    const changes = timelineChanges(before, after, operations)
    expect(changes).toMatchObject([{ kind: 'aspect', fromAspect: '16:9', toAspect: '9:16' }])
    expect(changes[0]?.marks.map((mark) => mark.clipId)).toEqual(['a', 'c'])
    expect(timelinePlanLines(changes, [], after, zh)).toEqual(['画幅改成 9:16。2 段上下露黑边：开场、回望'])

    const unknown = timelineChanges(before, after, operations, new Map([['b', Number.NaN]]))
    expect(unknown[0]?.marks.map((mark) => mark.clipId)).toEqual(['a', 'c'])
    expect(timelinePlanLines(unknown, [], after, zh)).toEqual(['画幅改成 9:16。2 段上下露黑边：开场、回望；没量到尺寸：竖镜'])
    const en = (key: string, values?: Record<string, unknown>) => String(i18n.getFixedT('en')(key as never, values as never))
    expect(timelinePlanLines(unknown, [], after, en)[0]).toContain('Dimensions unavailable: 竖镜')
  })
})
