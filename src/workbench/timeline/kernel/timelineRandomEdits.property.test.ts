import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { useWorkbenchStore } from '../../workbenchStore'
import { commitTimelineEdit } from '../timelineCommit'
import { contentNow } from '../versions/timelineVersionContent'
import { pictureShownAt } from '../timelineMath'
import { drawnRows, pictureRows, soundRows, underRows, type TimelineClip, type TimelineRowTarget } from '../timelineTypes'
import type { TimelineOperation } from './timelineKernel'
import { loadTimeline, saveTimeline, type KernelTimeline } from './timelineSavedForm'

// 随手乱剪：切、挪、插、删、改长短、加一行，几十步，再一路撤销。每一步之后这几件事都得成立。
// 哪一步坏了，fast-check 会自己缩到最短的几步再报出来。

const clip = (type: TimelineClip['type'], id: string, startFrame: number, endFrame: number): TimelineClip =>
  ({ id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, frameCount: (endFrame - startFrame) * 2, offsetStartFrame: 10, offsetEndFrame: endFrame - startFrame - 10 })
const FILM = () => loadTimeline({
  fps: 30, scale: 1,
  tracks: [
    { id: 'imageTrack', type: 'image', clips: [clip('image', 'old', 20, 70), clip('image', 'b', 90, 150)] }, // old 是老项目里垫在底下的；b 在主行，主行上的图片在文件里也放这一格
    { id: 'videoTrack', type: 'video', clips: [clip('video', 'a', 0, 90), clip('video', 'c', 180, 300)] },
    { id: 'audioTrack', type: 'audio', clips: [clip('audio', 'm', 0, 200)] },
    { id: 'videoTrack-2', type: 'video', clips: [clip('video', 'over', 30, 80)] },
    { id: 'underTrack', type: 'video', clips: [clip('image', 'under', 100, 160)] },
  ],
  textClips: [{ id: 't', style: 'caption', text: 't', startFrame: 100, endFrame: 130 }],
}).timeline

/** 撤销最多记这么多步：再多就退不到最开始，那是定好的上限，不是坏了。 */
const UNDO_STEPS = 30

/** 一步：做哪种事、对第几段做、挪到第几帧、改多少、去第几行。段数每步都在变，所以只存「第几段」，做的时候再对上。 */
const step = fc.record({
  kind: fc.constantFrom('move', 'move', 'together', 'insert', 'trim', 'split', 'remove', 'shift'),
  which: fc.nat(30), at: fc.nat(400), delta: fc.integer({ min: -80, max: 80 }), layer: fc.integer({ min: -3, max: 3 }), insert: fc.boolean(), flag: fc.boolean(),
})
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

const live = () => useWorkbenchStore.getState().timeline
const clipsOf = (timeline: KernelTimeline) => timeline.tracks.flatMap((track) => track.clips)
/** 垫在底下的老图片挪开以后，下次打开就在主行：换了行，段数、位置和每一帧看到的都不变。 */
const byId = (timeline: KernelTimeline) => clipsOf(timeline).sort((a, b) => a.id.localeCompare(b.id))

function operationOf({ kind, which, at, delta, layer, insert, flag }: Step, index: number): TimelineOperation | null {
  const clips = clipsOf(live()), picked = clips[which % Math.max(1, clips.length)]
  const type = flag ? 'video' : which % 2 ? 'image' : 'audio'
  const row = (sound: boolean): TimelineRowTarget => ({ layer: sound ? Math.abs(layer) : layer, insert })
  if (kind === 'insert') return { kind: 'place', sequence: [{ clip: clip(type, `n${index}`, 0, 40 + which) }], startFrame: at, ...row(type === 'audio') }
  if (!picked) return null
  if (kind === 'move') return { kind: 'move', clipId: picked.id, startFrame: at, ...row(picked.type === 'audio') }
  if (kind === 'together') return { kind: 'move', clipId: picked.id, startFrame: at, withClipIds: [picked, clips[(which + 1) % clips.length], clips[Math.abs(delta) % clips.length], ...(flag ? live().textClips : [])].map((item) => item.id), ...row(picked.type === 'audio') }
  if (kind === 'trim') return { kind: 'trim', clipId: picked.id, edge: flag ? 'left' : 'right', deltaFrame: delta, ...(insert ? { ripple: true } : {}) }
  if (kind === 'split') return { kind: 'split', clipId: picked.id, atFrame: picked.startFrame + 1 + (at % Math.max(1, picked.endFrame - picked.startFrame - 1)) }
  if (kind === 'remove') return { kind: 'remove', clipIds: [picked.id], ripple: flag }
  return { kind: 'shift', clipIds: [picked.id, clips[at % clips.length].id], deltaFrame: delta }
}

function holds(timeline: KernelTimeline): void {
  for (const track of timeline.tracks) {
    track.clips.forEach((item, index) => {
      expect([item.startFrame, item.endFrame].every(Number.isInteger) && item.startFrame >= 0 && item.endFrame > item.startFrame, `${item.id} ${item.startFrame}-${item.endFrame}`).toBe(true)
      if (index > 0) expect(item.startFrame, `${track.id}：${track.clips[index - 1].id} 和 ${item.id} 叠着`).toBeGreaterThanOrEqual(track.clips[index - 1].endFrame)
    })
  }
  // 拖空的那一行自己没了：屏上画着的，除了主行都有东西；多出来的行一条空的都不剩。
  const spare = [...pictureRows(timeline).slice(1), ...underRows(timeline), ...soundRows(timeline).slice(1)]
  expect(spare.filter((track) => track.clips.length === 0).map((track) => track.id)).toEqual([])
  expect(drawnRows(timeline).flatMap(({ track }) => track.clips).length).toBe(clipsOf(timeline).length)
}

describe('随手乱剪', () => {
  it('几十步里同一行不叠、长短不变负、空行不留；存下再打开一样，内容号也一样；一路撤销回到最开始', async () => {
    let changed = 0
    const reopenings: [KernelTimeline, KernelTimeline][] = []
    fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: UNDO_STEPS, size: 'max' }), (steps) => {
      const start = FILM()
      useWorkbenchStore.setState({ timeline: start, timelinePlayheadFrame: 0, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], detachedTimelineClips: {} })
      const opened = JSON.stringify(saveTimeline(live(), null))
      for (const [index, each] of steps.entries()) {
        const operation = operationOf(each, index), before = live()
        if (operation) useWorkbenchStore.setState((state) => commitTimelineEdit(state, [operation]) ?? state)
        if (live() !== before) { changed += 1; holds(live()) }
      }
      const kept = JSON.stringify(saveTimeline(live(), null))
      const reopened = loadTimeline(JSON.parse(kept)).timeline
      reopenings.push([live(), reopened])
      expect(byId(reopened)).toEqual(byId(live()))
      for (let frame = 0; frame < 600; frame += 7) expect(pictureShownAt(reopened, frame)?.id, `第 ${frame} 帧`).toBe(pictureShownAt(live(), frame)?.id)
      expect(JSON.stringify(saveTimeline(reopened, null))).toBe(kept)
      for (const _ of steps) useWorkbenchStore.getState().undoTimeline()
      expect(JSON.stringify(saveTimeline(live(), null))).toBe(opened)
    }), { numRuns: 100, seed: 331 })
    // 全部拒绝也能「什么都没坏」：一半以上的步子要真改到东西。
    expect(changed).toBeGreaterThan(1000)
    const contents = (at: 0 | 1) => Promise.all(reopenings.map((pair) => contentNow({ timeline: pair[at], unreadTimelineContent: null })))
    expect(await contents(1)).toEqual(await contents(0))
  })
})
