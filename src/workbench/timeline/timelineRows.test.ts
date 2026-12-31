import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { timelineEditOf } from '../../../electron/shared/timeline/timelineTools'
import { timelineOperationSchema } from '../../../electron/shared/timeline/timelineOperations'
import { timelineReceipt } from './agent/timelineReceipt'
import { captionRows } from './kernel/timelineCaptions'
import { readTimeline } from './kernel/timelineReading'
import { editTimeline, type TimelineOperation } from './kernel/timelineKernel'
import { loadTimeline, saveTimeline, type KernelTimeline } from './kernel/timelineSavedForm'
import { clipsOfNodes } from './timelineDetachedClips'
import { aimAtRows, landingOf, nextLanding, rowsOnScreen, rowTargetAt, type TimelineLanding, type TimelineRowsMeasured } from './timelineLanding'
import { newRowHeight, TIMELINE_ROW_HEIGHT, timelineHeightForRows } from './timelinePanelBounds'
import { drawnRows, type TimelineClip, type TimelineState } from './timelineTypes'
import { clipUnderFrame } from './kernel/timelineGeometry'
import { pictureShownAt } from './timelineMath'
import { createTimelineLayerReader } from './timelineTransition'

const clip = (id: string, startFrame: number, endFrame: number, type: TimelineClip['type'] = 'video'): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})
const start = (): KernelTimeline => loadTimeline({ tracks: [
  { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120), clip('c', 120, 180)] },
  { id: 'audioTrack', type: 'audio', clips: [clip('song', 0, 180, 'audio')] },
] }).timeline
const edit = (timeline: KernelTimeline, ...operations: TimelineOperation[]): KernelTimeline => {
  const result = editTimeline(timeline, operations)
  expect(result.diagnostics).toEqual([])
  return result.timeline
}
/** 屏上从上到下：第几行、里面有谁、各在哪一帧。 */
const drawn = (timeline: TimelineState) => drawnRows(timeline).map(({ track, layer }) => [layer, ...track.clips.map((item) => `${item.id}@${item.startFrame}`)])
/** 这一帧从下到上看得见谁。 */
const seen = (timeline: TimelineState, frame: number) => createTimelineLayerReader(timeline)(frame).map((layer) => layer.clip.id)

/** 每行 30 高，挨着排：照现在画着的行量一遍。 */
const measured = (timeline: TimelineState): TimelineRowsMeasured => drawnRows(timeline).map(({ role, layer }, index) => ({ kind: role === 'sound' ? 'sound' : 'picture', layer, top: index * 30, bottom: index * 30 + 28, waiting: false }))
/** 拎着一段，停在这个高度、这一帧：屏上亮的那个结果，和松手做出来的结果。 */
function carry(timeline: KernelTimeline, clipId: string, startFrame: number, clientY: number) {
  const operation: TimelineOperation = { kind: 'move', clipId, startFrame, ...rowTargetAt(measured(timeline), 'picture', clientY) }
  return { shown: landingOf(timeline, operation, clipId)!.landed, after: edit(timeline, operation) }
}

describe('往空处拖，多出一行', () => {
  it('拖过最上面：多一行，那一段就在新的一行里，落在亮着的那一帧，盖住下面', () => {
    const { shown, after } = carry(start(), 'c', 30, -10)
    expect(shown).toMatchObject({ opens: true, outermost: true, edge: 'over', layer: 1, clip: { startFrame: 30 } })
    expect(drawn(after)).toEqual([[1, 'c@30'], [0, 'a@0', 'b@60'], [0, 'song@0']])
    expect(seen(after, 40)).toEqual(['a', 'c'])
  })

  it('拖过画面最下面：多一行，垫在下面，上面有画面的地方看不见它', () => {
    const { shown, after } = carry(start(), 'c', 90, 29)
    expect(shown).toMatchObject({ opens: true, outermost: true, edge: 'under', layer: -1, clip: { startFrame: 90 } })
    expect(drawn(after)).toEqual([[0, 'a@0', 'b@60'], [-1, 'c@90'], [0, 'song@0']])
    expect(seen(after, 100)).toEqual(['c', 'b'])
    expect(seen(after, 130)).toEqual(['c'])
  })

  it('两行中间的缝：上面的往上让，下面的往下让', () => {
    const three = edit(start(), { kind: 'move', clipId: 'c', startFrame: 0, layer: 1, insert: true }, { kind: 'move', clipId: 'b', startFrame: 0, layer: -1, insert: true }, { kind: 'place', sequence: [{ clip: clip('d', 0, 60) }], startFrame: 60 })
    expect(drawn(three)).toEqual([[1, 'c@0'], [0, 'a@0', 'd@60'], [-1, 'b@0'], [0, 'song@0']])
    const above = carry(three, 'd', 10, 29), below = carry(three, 'd', 10, 59)
    expect([above.shown.layer, above.shown.outermost, below.shown.layer, below.shown.outermost]).toEqual([1, false, -1, false])
    expect(drawn(above.after)).toEqual([[2, 'c@0'], [1, 'd@10'], [0, 'a@0'], [-1, 'b@0'], [0, 'song@0']])
    expect(drawn(below.after)).toEqual([[1, 'c@0'], [0, 'a@0'], [-1, 'd@10'], [-2, 'b@0'], [0, 'song@0']])
    expect(seen(below.after, 20)).toEqual(['b', 'd', 'a', 'c'])
  })

  it('从外面拖进主行、过了片尾：接在最后，亮着的和放下的是同一帧，主行不留尾部空档', () => {
    const operation: TimelineOperation = { kind: 'place', sequence: [{ clip: clip('incoming', 0, 30) }], startFrame: 400, layer: 0 }
    expect(landingOf(start(), operation, 'incoming')!.landed.clip.startFrame).toBe(180)
    expect(drawn(edit(start(), operation))).toEqual([[0, 'a@0', 'b@60', 'c@120', 'incoming@180'], [0, 'song@0']])
  })

  it('拖空的那一行跟着没，主行留着', () => {
    const over = carry(start(), 'c', 30, -10).after, under = carry(start(), 'c', 30, 29).after
    for (const timeline of [over, under]) {
      expect(drawn(edit(timeline, { kind: 'move', clipId: 'c', startFrame: 120, layer: 0 }))).toEqual(drawn(start()))
      expect(drawn(edit(timeline, { kind: 'remove', clipIds: ['c'] }))).toEqual([[0, 'a@0', 'b@60'], [0, 'song@0']])
    }
    expect(drawn(edit(over, { kind: 'remove', clipIds: ['a', 'b'] }))).toEqual([[1, 'c@30'], [0], [0, 'song@0']])
  })

  it('画布上删掉它的卡片，那一行收了；撤销把卡片放回来，它回到原来那一行、那一帧', () => {
    for (const y of [-10, 29]) {
      const before = carry(start(), 'c', 30, y).after, detached = clipsOfNodes(before, ['node-c', 'node-song'])!
      const gone = edit(before, { kind: 'remove', clipIds: ['c', 'song'] })
      expect(drawn(gone)[0]).toEqual([0, 'a@0', 'b@60'])
      const back = edit(gone, { kind: 'place', clips: detached.clips.map((item) => ({ ...item, startFrame: item.clip.startFrame })) })
      expect([drawn(back), back.tracks.map((track) => track.id)]).toEqual([drawn(before), before.tracks.map((track) => track.id)])
    }
  })

  it('松手那一下谁都不挪：手里拎着时画着的行，和松手以后一样多、一样高；镜头带着配音换行，配音那一行也先画着', () => {
    const voiced = loadTimeline({ tracks: [
      { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120), clip('c', 120, 180)] },
      { id: 'audioTrack', type: 'audio', clips: [clip('va', 5, 55, 'audio'), clip('vb', 62, 118, 'audio'), clip('vc', 122, 178, 'audio')] },
    ] }).timeline
    const silent = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120)] }] }).timeline
    const pictures = [start(), voiced].flatMap((before) => ['a', 'b', 'c'].flatMap((clipId) => [1, -1].map((layer) => ({ before, clipId, operation: { kind: 'move', clipId, startFrame: 20, layer, insert: true } as TimelineOperation }))))
    const song = { before: silent, clipId: 'song', operation: { kind: 'place', sequence: [{ clip: clip('song', 0, 90, 'audio') }], startFrame: 0, layer: 0 } as TimelineOperation }
    for (const { before, clipId, operation } of [...pictures, song]) {
      const after = edit(before, operation), landing = nextLanding(null, { clipId, before, after }, true)
      expect(rowsOnScreen(before, landing)).toHaveLength(drawnRows(after).length)
      expect(timelineHeightForRows(before, landing)).toBe(timelineHeightForRows(after))
    }
    const up = edit(voiced, { kind: 'move', clipId: 'b', startFrame: 20, layer: 1, insert: true }), lifted = nextLanding(null, { clipId: 'b', before: voiced, after: up })
    const rows = (timeline: KernelTimeline, landing: typeof lifted) => rowsOnScreen(timeline, landing).map((row) => row.role === 'room' ? row.edge : row.track.clips.map((item) => item.id).join())
    expect(rows(up, lifted)).toEqual(['over', 'a,b,c', 'va,vc', 'vb'])
    expect(rows(voiced, nextLanding(lifted, { clipId: 'b', before: voiced, after: voiced }))).toEqual(['over', 'a,b,c', 'va,vb,vc', 'sound'])
  })

  it('行自己挪了、手没动，不算换行：配音另开一行把主行顶上来，手里那一镜还在新的一行；手往回走才回主行', () => {
    const before = loadTimeline({ tracks: [
      { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120), clip('c', 120, 180)] },
      { id: 'audioTrack', type: 'audio', clips: [clip('va', 5, 55, 'audio'), clip('vb', 62, 118, 'audio'), clip('vc', 122, 178, 'audio')] },
    ] }).timeline
    let timeline: KernelTimeline = before, landing: TimelineLanding | null = null
    // 面板贴着窗口的底（0），越往上越小。
    const measure = (): TimelineRowsMeasured => {
      let bottom = 0
      return rowsOnScreen(timeline, landing).reverse().flatMap((row) => {
        const box = { top: bottom - (row.role === 'room' ? newRowHeight(row.edge) : TIMELINE_ROW_HEIGHT[row.role]), bottom }
        bottom = box.top - 2
        return row.role === 'room' ? [] : [{ kind: row.role === 'sound' ? 'sound' as const : 'picture' as const, layer: row.layer, waiting: false, ...box }]
      })
    }
    const aim = aimAtRows(measure), mainTop = () => measure().find((row) => row.kind === 'picture' && row.layer === 0)!.top
    const carryTo = (clientY: number) => {
      const target = aim('picture', clientY)
      timeline = edit(before, { kind: 'move', clipId: 'b', startFrame: 20, ...target })
      landing = nextLanding(landing, { clipId: 'b', before, after: timeline })
      return target.layer
    }
    const pressed = mainTop()
    expect([carryTo(pressed + 40), carryTo(pressed - 14)]).toEqual([0, 1])
    expect(mainTop()).toBeLessThan(pressed - 14)
    expect([carryTo(pressed - 14), carryTo(pressed - 15), carryTo(pressed - 90), carryTo(pressed - 15)]).toEqual([1, 1, 1, 0])
    expect([carryTo(pressed - 90), carryTo(pressed - 60)]).toEqual([1, 1])
  })

  it('声音不进画面行，画面不进声音行', () => {
    const rows = measured(start())
    expect(rowTargetAt(rows, 'sound', 5)).toEqual({ layer: 0 })
    expect(rowTargetAt(rows, 'sound', 100)).toEqual({ layer: 1, insert: true })
    expect(rowTargetAt(rows, 'picture', 100)).toEqual({ layer: -1, insert: true })
  })

  it('does not leak opened rooms across a changed base timeline or a different clip', () => {
    const first = start()
    const over = landingOf(first, { kind: 'place', sequence: [{ clip: clip('incoming', 0, 30) }], startFrame: 0, layer: 1, insert: true }, 'incoming')!
    const lit = nextLanding(null, { clipId: 'incoming', before: first, after: over.after }, true)
    expect(lit?.rooms).toEqual(['over'])

    const second = edit(first, { kind: 'place', sequence: [{ clip: clip('d', 0, 30) }], startFrame: 180 })
    const main = landingOf(second, { kind: 'place', sequence: [{ clip: clip('incoming', 0, 30) }], startFrame: 0, layer: 0 }, 'incoming')!
    expect(nextLanding(lit, { clipId: 'incoming', before: second, after: main.after }, true)?.rooms).toEqual([])
    expect(nextLanding(lit, { clipId: 'b', before: first, after: first })).toBeNull()
  })
})

describe('提上去的那一镜带着自己的字幕和配音，谁都不动别人的', () => {
  const words = (id: string, startFrame: number, endFrame: number, extra = {}) => ({ id, text: id, style: 'caption', startFrame, endFrame, ...extra })
  const told = (): KernelTimeline => loadTimeline({
    ...saveTimeline(start(), null),
    textClips: [words('ta', 5, 55), words('手写的', 62, 118), words('tc', 122, 178, { sourceNodeId: 'node-c' })],
  }).timeline
  const spoken = (timeline: TimelineState) => timeline.textClips.map(({ text, startFrame, endFrame }) => [text, startFrame, endFrame])
  const over = (timeline: KernelTimeline) => edit(timeline, { kind: 'move', clipId: 'b', startFrame: 20, layer: 1, insert: true })
  /** 从分镜把这一镜重新排一遍：镜头带着分镜里写的那句台词来。 */
  const fromBoard = (id: string): TimelineOperation => ({ kind: 'place', sequence: [{ clip: { ...clip(`${id}-again`, 0, 60), sourceNodeId: `node-${id}` }, caption: { id: `storyboard-caption-node-${id}`, sourceNodeId: `node-${id}`, text: '分镜里的台词', style: 'caption' } }] })

  it('提上去再拖回来：旁边两镜的字幕一帧没变，同一刻的两条都在；存盘重开也一样', () => {
    const before = told(), up = over(before)
    expect(spoken(up)).toEqual([['ta', 5, 55], ['手写的', 22, 78], ['tc', 62, 118]])
    const reopened = loadTimeline(JSON.parse(JSON.stringify(saveTimeline(up, null)))).timeline
    expect(spoken(reopened)).toEqual(spoken(up))
    const back = edit(reopened, { kind: 'move', clipId: 'b', startFrame: 60, layer: 0 })
    expect([spoken(back), drawn(back)]).toEqual([spoken(before), drawn(before)])
  })

  it('字幕行按需要变成两层：下面那一镜的在下层不动，提上去的在上层，互不遮挡；不叠就还是一层', () => {
    expect(captionRows(told()).count).toBe(1)
    const up = over(told()), { count, rowOf } = captionRows(up)
    expect([count, ...up.textClips.map((item) => rowOf(item.id))]).toEqual([2, 0, 1, 0])
    // 两层的各走各的：拖下面那条，上面那条不让。
    const dragged = edit(up, { kind: 'text', action: 'time', clipId: 'ta', startFrame: 0, endFrame: 50 })
    expect(spoken(dragged)).toEqual([['ta', 0, 50], ['手写的', 22, 78], ['tc', 62, 118]])
  })

  it('手写的那条认得自己那一镜以后，从分镜重排、重出、删这一镜，都不改它一个字，不多也不少一条', () => {
    const up = over(told()), kept = (...operations: TimelineOperation[]) => edit(up, ...operations).textClips.filter((item) => item.text === '手写的' || item.text === '分镜里的台词').map((item) => item.text)
    expect(up.textClips.find((item) => item.text === '手写的')).toMatchObject({ id: '手写的', sourceNodeId: 'node-b' })
    expect(kept(fromBoard('b'))).toEqual(['手写的'])
    expect(kept({ kind: 'remove', clipIds: ['b'] })).toEqual(['手写的'])
    expect(kept({ kind: 'remove', clipIds: ['a'] })).toEqual(['手写的'])
    expect(kept({ kind: 'remove', clipIds: ['b'] }, fromBoard('b'))).toEqual(['手写的'])
    const again = edit(up, { kind: 'replace', clipId: 'b', clip: { ...clip('b', 0, 60), sourceNodeId: 'node-new' } })
    expect(spoken(again)).toEqual(spoken(up))
    expect(spoken(edit(again, { kind: 'move', clipId: 'b', startFrame: 60, layer: 0 }))).toEqual(spoken(told()))
  })

  it('配音也一样：跟着自己那一镜走，别人的配音一帧不错位；放回主行，配音行也收回原样', () => {
    const voices = [clip('va', 5, 55, 'audio'), clip('vb', 62, 118, 'audio'), clip('vc', 122, 178, 'audio')]
    for (const music of [[], [clip('song', 0, 180, 'audio')]]) {
      const sounds = [music, voices].filter((clips) => clips.length > 0).map((clips, index) => ({ id: index ? 'audioTrack-2' : 'audioTrack', type: 'audio' as const, clips }))
      const before = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120), clip('c', 120, 180)] }, ...sounds] }).timeline
      const at = (timeline: KernelTimeline) => Object.fromEntries(timeline.tracks.flatMap((track) => track.clips).map((item) => [item.id, item.startFrame]))
      const up = over(before)
      expect(at(up)).toMatchObject({ a: 0, va: 5, b: 20, vb: 22, c: 60, vc: 62 })
      const along = edit(up, { kind: 'move', clipId: 'b', startFrame: 90, layer: 1 })
      expect(at(along)).toMatchObject({ va: 5, b: 90, vb: 92, vc: 62 })
      expect(drawn(edit(along, { kind: 'move', clipId: 'b', startFrame: 60, layer: 0 }))).toEqual(drawn(before))
    }
  })
})

describe('选中的几段一起挪', () => {
  const four = () => edit(start(), { kind: 'place', sequence: [{ clip: clip('d', 0, 60) }] })
  const together = (timeline: KernelTimeline, clipId: string, startFrame: number, clipIds: string[], row = {}) => edit(timeline, { kind: 'move', clipId, startFrame, withClipIds: clipIds, ...row })
  const main = (timeline: KernelTimeline) => drawn(timeline).find(([layer]) => layer === 0)?.slice(1)

  it('一镜挨一镜的主行上：手里那一串过了谁的中点就排到谁前面，次序和长短都不变，片子也不变长', () => {
    const at = (startFrame: number) => main(together(four(), 'd', startFrame, ['c', 'd']))
    expect([at(170), at(140), at(30)]).toEqual([['a@0', 'b@60', 'c@120', 'd@180'], ['a@0', 'c@60', 'd@120', 'b@180'], ['c@0', 'd@60', 'a@120', 'b@180']])
    expect(main(together(four(), 'a', 60, ['a', 'b']))).toEqual(['c@0', 'a@60', 'b@120', 'd@180'])
  })

  it('中间隔着没选中的：没越过谁就停在原处，越过了就收到一起', () => {
    const at = (startFrame: number) => main(together(four(), 'd', startFrame, ['b', 'd']))
    expect([at(160), at(140), at(0)]).toEqual([['a@0', 'b@60', 'c@120', 'd@180'], ['a@0', 'b@60', 'd@120', 'c@180'], ['b@0', 'd@60', 'a@120', 'c@180']])
  })

  it('一起拖去最上面多出来的那一行，再一起拖回来：和原来一样', () => {
    const { layer, insert } = rowTargetAt(measured(four()), 'picture', -10)
    const lifted = together(four(), 'c', 20, ['b', 'c'], { layer, insert })
    expect(drawn(lifted)).toEqual([[1, 'b@0', 'c@60'], [0, 'a@0', 'd@60'], [0, 'song@0']])
    expect(landingOf(four(), { kind: 'move', clipId: 'c', startFrame: 20, layer, insert, withClipIds: ['b', 'c'] }, 'c')?.landed).toMatchObject({ opens: true, outermost: true, clips: [{ id: 'b' }, { id: 'c' }] })
    expect(drawn(together(lifted, 'c', 120, ['b', 'c'], { layer: 0 }))).toEqual(drawn(four()))
  })

  it('不在同一行的几段只左右平移，谁也不换行', () => {
    const rows = edit(four(), { kind: 'move', clipId: 'd', startFrame: 200, layer: 1, insert: true })
    expect(drawn(together(rows, 'd', 230, ['c', 'd'], { layer: 0 }))).toEqual([[1, 'd@230'], [0, 'a@0', 'b@60', 'c@150'], [0, 'song@0']])
  })
})

describe('垫在下面的那一行存得下', () => {
  it('写回老名字，排在主行后面，读回来一样', () => {
    const under = edit(start(), { kind: 'move', clipId: 'c', startFrame: 30, layer: -1, insert: true }, { kind: 'move', clipId: 'b', startFrame: 0, layer: 1, insert: true })
    const saved = saveTimeline(under, null)
    expect(saved.version).toBe(1)
    expect(saved.tracks.map((track) => [track.id, track.type, (track.clips ?? []).map((item) => (item as { id: string }).id)])).toEqual([
      ['imageTrack', 'image', []], ['videoTrack', 'video', ['a']], ['videoTrack-2', 'video', ['b']], ['underTrack', 'video', ['c']], ['audioTrack', 'audio', ['song']],
    ])
    expect(loadTimeline(saved).timeline).toEqual(under)
  })
})

describe('老项目：图片垫在视频下面', () => {
  type Shot = [kind: 'image' | 'video', gap: number, length: number]
  const old = (shots: readonly Shot[]) => {
    const end = { image: 0, video: 0 }
    const rows = { image: [] as TimelineClip[], video: [] as TimelineClip[] }
    shots.forEach(([kind, gap, length], index) => {
      const from = end[kind] + gap
      end[kind] = from + length
      rows[kind].push(clip(`${kind}-${index}`, from, end[kind], kind))
    })
    return rows
  }
  const covers = (frame: number) => (item: TimelineClip) => item.startFrame <= frame && frame < item.endFrame

  it('打开以后每一帧都和从前一样：视频在上，图片只在没有视频的地方露出来；存回去还在原来那两行', () => {
    fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom('image' as const, 'video' as const), fc.nat(12), fc.integer({ min: 1, max: 20 })), { minLength: 1, maxLength: 12 }), (shots) => {
      const { image, video } = old(shots)
      const opened = loadTimeline({ tracks: [{ id: 'imageTrack', type: 'image', clips: image }, { id: 'videoTrack', type: 'video', clips: video }] }).timeline
      for (let frame = 0; frame < 400 && [...image, ...video].some((item) => item.endFrame > frame); frame += 1) {
        const before = [image, video].flatMap((row) => row.filter(covers(frame))).map((item) => item.id)
        expect([seen(opened, frame), pictureShownAt(opened, frame)?.id]).toEqual([before, before.at(-1)])
      }
      const ids = (row: readonly unknown[] | undefined) => (row ?? []).map((item) => (item as { id: string }).id)
      const saved = saveTimeline(opened, null).tracks
      expect(['imageTrack', 'videoTrack'].map((id) => ids(saved.find((track) => track.id === id)?.clips))).toEqual([ids(image), ids(video)])
      expect(saved.filter((track) => (track.clips ?? []).length > 0 && track.id !== 'imageTrack' && track.id !== 'videoTrack')).toEqual([])
    }))
  })
})

describe('上面盖住下面，只有一份先后', () => {
  it('大画面、导出、「这一帧是谁」都照它：垫底的老图片、下面那行、主行、上面那行；没选中就按 S，切的是主行那一段', () => {
    const timeline = edit(loadTimeline({ tracks: [
      { id: 'imageTrack', type: 'image', clips: [clip('photo', 0, 240, 'image')] },
      { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120), clip('c', 120, 180), clip('d', 180, 240)] },
    ] }).timeline, { kind: 'move', clipId: 'd', startFrame: 30, layer: 1, insert: true }, { kind: 'move', clipId: 'c', startFrame: 90, layer: -1, insert: true })
    const exported = (frame: number) => readTimeline(timeline, { aspectRatio: '16:9' }).tracks.flatMap((track) => track.clips.filter((item) => item.startFrame <= frame && frame < item.endFrame).map((item) => item.id))
    const stacks = { 10: ['photo', 'a'], 40: ['photo', 'a', 'd'], 100: ['photo', 'c', 'b'], 130: ['photo', 'c'] }
    for (const [at, stack] of Object.entries(stacks)) {
      const frame = Number(at)
      expect([seen(timeline, frame), exported(frame), pictureShownAt(timeline, frame)?.id]).toEqual([stack, stack, stack.at(-1)])
    }
    expect([10, 40, 100, 130].map((frame) => clipUnderFrame(timeline, frame))).toEqual(['a', 'a', 'b', 'c'])
  })
})

describe('跨行配音字幕、切分同源归属与按参照层移动回归', () => {
  const spans = (timeline: KernelTimeline) => drawnRows(timeline).flatMap(({ track, layer }) =>
    track.clips.map(({ id, startFrame, endFrame }) => [id, layer, startFrame, endFrame]))

  it('提上去的镜头带配音去新声音行时，配音上的识别字幕跟着走并能一起回到原位', () => {
    const base = loadTimeline({ tracks: [
      { id: 'videoTrack', type: 'video', clips: [clip('a', 0, 60), clip('b', 60, 120), clip('c', 120, 180)] },
      { id: 'audioTrack', type: 'audio', clips: [clip('va', 5, 55, 'audio'), clip('vb', 62, 118, 'audio'), clip('vc', 122, 178, 'audio')] },
    ] }).timeline
    const line = { text: '第二镜', sourceNodeId: 'node-vb', startFrame: 70, endFrame: 100 }
    const before = edit(base, { kind: 'spoken-captions', lines: [line] })
    expect(before.textClips).toMatchObject([{ ...line, spoken: true }])
    const up = edit(before, { kind: 'move', clipId: 'b', startFrame: 20, layer: 1, insert: true })
    expect(up.tracks.flatMap((track) => track.clips).filter((item) => item.id === 'vb')).toMatchObject([{ id: 'vb', startFrame: 22, endFrame: 78 }])
    expect(up.textClips).toMatchObject([{ ...line, id: before.textClips[0].id, spoken: true, startFrame: 30, endFrame: 60 }])
    const back = edit(up, { kind: 'move', clipId: 'b', startFrame: 60, layer: 0 })
    expect(back.textClips).toEqual(before.textClips)
  })

  it('同源镜头切开成两半，前半提上去后删除主行后半，前半的手写字幕留在原处不误删', () => {
    const base = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [clip('a', 0, 120)] }] }).timeline
    const split = edit(base, { kind: 'split', clipId: 'a', atFrame: 60, rightClipId: 'b' })
    const line = { id: 'typed', text: '左段手写字幕', style: 'caption' as const, startFrame: 5, endFrame: 55 }
    const before = edit(split, { kind: 'text', action: 'add', ...line })
    const up = edit(before, { kind: 'move', clipId: 'a', startFrame: 0, layer: 1 })
    expect(spans(up)).toEqual([['a', 1, 0, 60], ['b', 0, 0, 60]])
    expect(up.textClips).toMatchObject([line])
    const after = edit(up, { kind: 'remove', clipIds: ['b'], ripple: true })
    expect(after.tracks.flatMap((track) => track.clips)).toMatchObject([{ id: 'a', startFrame: 0, endFrame: 60 }])
    expect(after.textClips).toMatchObject([line])
  })

  it('move_clips 用 beforeClipId 定位并显式指定上层 layer 时，与指定 startFrame 同等停在上层不推长主行', () => {
    const withUrl = (type: TimelineClip['type'], id: string, startFrame: number, endFrame: number) =>
      ({ ...clip(id, startFrame, endFrame, type), url: `nomi-local://x/${id}` })
    const film = loadTimeline({ tracks: [
      { id: 'imageTrack', type: 'image', clips: [withUrl('image', 'c', 180, 240)] },
      { id: 'videoTrack', type: 'video', clips: [withUrl('video', 'a', 0, 90), withUrl('video', 'b', 90, 180)] },
      { id: 'audioTrack', type: 'audio', clips: [withUrl('audio', 'music', 0, 180)] },
    ], textClips: [] }).timeline
    const up = edit(film, { kind: 'move', clipId: 'c', startFrame: 30, layer: 1 })
    const move = (target: { startFrame: number } | { beforeClipId: string }) => {
      const request = { clipId: 'c', layer: 1, ...target }
      const parsed = timelineEditOf('move_clips', { moves: [request] })
      expect(parsed?.operations).toEqual([{ kind: 'move', ...request }])
      const operation = timelineOperationSchema.parse(parsed?.operations[0])
      if (operation.kind !== 'move') throw new Error('Expected a move')
      const result = editTimeline(up, [operation])
      expect(result.diagnostics).toEqual([])
      return { spans: spans(result.timeline), receipt: timelineReceipt(up, result.timeline, [operation], result, []) }
    }
    const control = move({ startFrame: 90 })
    expect(control.spans).toContainEqual(['c', 1, 90, 150])
    expect(control.spans).toContainEqual(['b', 0, 90, 180])
    const actual = move({ beforeClipId: 'b' })
    expect(actual.spans).toEqual(control.spans)
    expect(actual.receipt.changed).toEqual(control.receipt.changed)
  })
})
