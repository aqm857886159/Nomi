import { describe, expect, it } from 'vitest'
import { primaryAspect, viewedAspect } from '../composition'
import { fullTimeline, newerClip } from './timelineNewerFile.testkit'
import { editTimeline, timelineRevision, withTimelineView, type TimelineOperation } from './timelineKernel'
import { loadTimeline, saveTimeline } from './timelineSavedForm'

type SavedItem = Record<string, unknown>
type SavedFile = SavedItem & { tracks: Array<{ clips: SavedItem[] }> }
const clipOf = (file: unknown, id: string) => (file as SavedFile).tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)
/** 打开，照样改几下，存回去。改不成就是测试红。 */
function editAndSave(file: unknown, operations: TimelineOperation[]) {
  const { timeline, unread } = loadTimeline(file)
  const edited = editTimeline(timeline, operations)
  expect(edited.ok).toBe(true)
  return JSON.parse(JSON.stringify(saveTimeline(edited.timeline, unread))) as SavedFile
}
const cover = { fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 } as const

describe('一条片子留着几种画幅：存、读、改', () => {
  it('没改过：存回去逐字节相同；读出来每种画幅各有各的黑边，共用的那份只记一次', () => {
    const { timeline, unread } = loadTimeline(fullTimeline())
    expect(JSON.stringify(saveTimeline(timeline, unread))).toBe(JSON.stringify(fullTimeline()))
    expect([timeline.aspects, timeline.viewAspect]).toEqual([['9:16', '16:9', '1:1'], '16:9'])
    const [still, shot1, shot2] = ['still', 'shot-1', 'shot-2'].map((id) => timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)!)
    expect(still.framings).toEqual({ every: { ...cover, scale: 1.2, offsetY: 0.1 } })
    expect(shot1.framings).toEqual({ '9:16': { fit: 'contain', scale: 1.5, offsetX: 0, offsetY: 0.1 }, '16:9': { ...cover, offsetY: 0.1 } })
    expect(shot2).not.toHaveProperty('framings')
  })

  it('调黑边只动正在看的那种；别的画幅、拍点、第二条画面轨都原样在', () => {
    const saved = editAndSave(fullTimeline(), [{ kind: 'clip-framing', clipId: 'shot-1', framing: { scale: 2 } }])
    const expected = fullTimeline()
    Object.assign((clipOf(expected, 'shot-1')!.framingIn as SavedItem)['16:9'] as SavedItem, { scale: 2 })
    expect(saved).toEqual(expected)
  })

  it('加一种就接着看它：主画幅、别的几种和它们的黑边都不动', () => {
    const saved = editAndSave(fullTimeline(), [{ kind: 'aspect', aspectRatio: '4:5', authority: 'explicit' }])
    expect(saved).toEqual({ ...fullTimeline(), otherAspects: ['16:9', '1:1', '4:5'], viewAspect: '4:5' })
  })

  it('分镜来换画幅：创作者选过就不动；要的那种排第一位、接着看它，原来那种手调过就留着', () => {
    const { timeline } = loadTimeline(fullTimeline())
    const byBoard = (from: typeof timeline, aspectRatio: '3:4' | '1:1') => editTimeline(from, [{ kind: 'aspect', aspectRatio, authority: 'storyboard' }]).timeline
    expect(byBoard(timeline, '3:4')).toBe(timeline)
    const open = loadTimeline({ ...fullTimeline(), aspectAuthority: 'storyboard' }).timeline
    const added = byBoard(open, '3:4')
    expect([added.aspects, viewedAspect(added)]).toEqual([['3:4', '9:16', '16:9', '1:1'], '3:4'])
    expect(added.tracks).toEqual(open.tracks)
    const promoted = byBoard(open, '1:1')
    expect(promoted.aspects).toEqual(['1:1', '9:16', '16:9'])
    expect(promoted.tracks).toEqual(open.tracks)
    expect(byBoard(promoted, '1:1')).toBe(promoted)
  })

  it('换着看不算改内容：版本号不变；看主画幅时不记；片子里没有的那种看不了', () => {
    const { timeline, unread } = loadTimeline(fullTimeline())
    const square = withTimelineView(timeline, { viewAspect: '1:1' })
    expect([viewedAspect(square), primaryAspect(square), timelineRevision(square)]).toEqual(['1:1', '9:16', timelineRevision(timeline)])
    expect(saveTimeline(square, unread).viewAspect).toBe('1:1')
    expect(saveTimeline(withTimelineView(timeline, { viewAspect: '9:16' }), unread)).not.toHaveProperty('viewAspect')
    expect(viewedAspect(withTimelineView(timeline, { viewAspect: '21:9' }))).toBe('9:16')
  })

  it('只有一种画幅的老项目：调黑边存的还是老字段；再加一种，老字段照旧，只多两样', () => {
    const { otherAspects: _others, viewAspect: _view, ...rest } = fullTimeline()
    const old = { ...rest, tracks: [{ id: 'videoTrack', type: 'video', label: '视频轨', clips: [newerClip('a', 'video', 0, 60)] }] }
    const framed = editAndSave(old, [{ kind: 'clip-framing', clipId: 'a', framing: { fit: 'cover' } }])
    expect(Object.keys(framed)).toEqual(Object.keys(saveTimeline(loadTimeline(old).timeline, null)))
    expect(clipOf(framed, 'a')).toEqual({ ...newerClip('a', 'video', 0, 60), framing: cover })
    const saved = editAndSave(framed, [{ kind: 'aspect', aspectRatio: '1:1', authority: 'explicit' }])
    expect(saved).toEqual({ ...framed, otherAspects: ['1:1'], viewAspect: '1:1' })
  })

  it('没有画幅字段的老项目：黑边记在推出来的那种画幅上，不是默认的 16:9', () => {
    const old = { tracks: [{ id: 'videoTrack', type: 'video', clips: [newerClip('a', 'video', 0, 60, { framing: cover })] }] }
    const { timeline } = loadTimeline(old, { previewAspect: { ratio: '9:16', source: 'manual' } })
    expect(timeline.aspects).toEqual(['9:16'])
    expect(timeline.tracks.flatMap((track) => track.clips)[0].framings).toEqual({ '9:16': cover })
  })

  it('这一版没见过的画幅和它的黑边：改别的画幅也不丢', () => {
    const file = { ...fullTimeline(), otherAspects: ['16:9', '2:1'], viewAspect: '2:1' }
    Object.assign(clipOf(file, 'shot-1')!.framingIn as SavedItem, { '2:1': { ...cover, tilt: 3 } })
    expect(viewedAspect(loadTimeline(file).timeline)).toBe('9:16')
    const saved = editAndSave(file, [{ kind: 'aspect', aspectRatio: '4:5', authority: 'explicit' }])
    expect(saved).toMatchObject({ aspect: '9:16', otherAspects: ['16:9', '4:5', '2:1'], viewAspect: '4:5' })
    expect(clipOf(saved, 'shot-1')!.framingIn).toEqual(clipOf(file, 'shot-1')!.framingIn)
  })
})
