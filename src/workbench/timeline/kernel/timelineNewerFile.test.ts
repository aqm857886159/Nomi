import { describe, expect, it } from 'vitest'
import { buildRenderManifestRequest } from '../../export/renderManifest'
import { editTimeline, withTimelineProfile, type TimelineOperation } from './timelineKernel'
import type { LocalTimeline } from '../../export/timelineMedia'
import { primaryAspect } from '../composition'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { newerTimeline } from './timelineNewerFile.testkit'
import { createDefaultTimeline, loadTimeline, saveTimeline } from './timelineSavedForm'

type SavedItem = Record<string, unknown> & { id?: string }
type SavedFile = Record<string, unknown> & { tracks: Array<Record<string, unknown> & { clips: SavedItem[] }>; textClips: SavedItem[] }

const newerFile = () => newerTimeline() as unknown as SavedFile
const itemsOf = (file: SavedFile) => [...file.tracks.flatMap((track) => track.clips), ...file.textClips]
const idsIn = (file: unknown): string[] => JSON.stringify(file).match(/"id":"[^"]+"/g) ?? []

const ownClip = (): TimelineClip => ({ id: 'own', type: 'video', sourceNodeId: 'node-own', label: 'own', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 })

/** 打开这份文件，照样改一刀，存回去。改不成就是测试红：「全部拦下」过不了。 */
function editAndSave(file: unknown, operations: TimelineOperation[]) {
  const { timeline, unread } = loadTimeline(file)
  const edited = editTimeline(timeline, operations)
  expect(edited.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([])
  expect(edited.timeline).not.toBe(timeline)
  return { timeline, edited: edited.timeline, saved: saveTimeline(edited.timeline, unread) as unknown as SavedFile }
}

describe('用这一版打开新一点的 Nomi 存的项目', () => {
  it('没改过：存回去逐字节相同', () => {
    const { timeline, unread } = loadTimeline(newerTimeline())
    expect(JSON.stringify(saveTimeline(timeline, unread))).toBe(JSON.stringify(newerTimeline()))
  })

  it('挪一镜再存：只有挪动的几段换了时间，其余逐字节还在、位置不变，版本号还是 2', () => {
    const { timeline, edited, saved } = editAndSave(newerTimeline(), [{ kind: 'move', clipId: 'shot-4', startFrame: 300 }])
    const spans = (from: typeof timeline) => new Map([...from.tracks.flatMap((track) => track.clips), ...from.textClips]
      .map((clip) => [clip.id, { startFrame: clip.startFrame, endFrame: clip.endFrame }]))
    const [before, after] = [spans(timeline), spans(edited)]
    const moved = [...after.keys()].filter((id) => before.get(id)!.startFrame !== after.get(id)!.startFrame)
    expect(moved).toContain('shot-4')

    const expected = newerFile()
    itemsOf(expected).forEach((item) => { if (moved.includes(item.id ?? '')) Object.assign(item, after.get(item.id!)) })
    // 第 3、4 镜不再挨着，两镜之间的淡化照规矩去掉；这一版认不出的那个转场不动。
    expected.transitions = (expected.transitions as SavedItem[]).filter((transition) => transition.toClipId !== 'shot-4')
    expect(JSON.stringify(saved)).toBe(JSON.stringify(expected))
    expect(saved.version).toBe(2)
  })

  it('切一刀、删一段也存得下：切出来的后半段带着认不出的字段，转场跟着接缝走、还排在原来第几个，删掉的那行没了', () => {
    const { edited, saved } = editAndSave(newerTimeline(), [{ kind: 'split', clipId: 'shot-2', atFrame: 90 }, { kind: 'remove', clipId: 'shot-1' }])
    const right = edited.tracks[1].clips.find((clip) => clip.startFrame === 90)!
    const expected = newerFile()
    const [main] = expected.tracks
    const shot2 = main.clips[1]
    main.clips = [
      { ...shot2, endFrame: 90, offsetEndFrame: 30 },
      ...main.clips.slice(2),
      { ...shot2, id: right.id, startFrame: 90, offsetStartFrame: 30 },
    ]
    const [, glitch, fade] = expected.transitions as SavedItem[]
    expected.transitions = [{ ...glitch, fromClipId: right.id }, fade]
    expect(JSON.stringify(saved)).toBe(JSON.stringify(expected))
  })

  it('打开、改、存，再打开、再存：结果不再变', () => {
    const file = newerFile()
    file.textClips.push({ id: 'line-1', text: '重号的一句', style: 'caption', startFrame: 120, endFrame: 150 })
    const { saved } = editAndSave(file, [{ kind: 'move', clipId: 'shot-1', startFrame: 200 }, { kind: 'split', clipId: 'shot-3', atFrame: 110 }])
    const again = loadTimeline(saved)
    expect(JSON.stringify(saveTimeline(again.timeline, again.unread))).toBe(JSON.stringify(saved))
  })

  it('认得的字段、不认得的值也留着；创作者在这一版改了它，才换成他选的', () => {
    const { timeline, unread } = loadTimeline({ ...newerTimeline(), aspect: '32:9' })
    const save = (now: typeof timeline) => saveTimeline(now, unread) as unknown as SavedFile
    expect([primaryAspect(timeline), timeline.resolution, timeline.textClips[1].style]).toEqual(['16:9', '1080p', 'caption'])
    const kept = save(timeline)
    expect([kept.aspect, kept.resolution, kept.textClips[2].style]).toEqual(['32:9', '2160p', 'karaoke'])
    const chosen = save(withTimelineProfile(timeline, { aspects: ['9:16'], resolution: '720p' }))
    expect([chosen.aspect, chosen.resolution]).toEqual(['9:16', '720p'])
  })

  const restyle = (style: 'title' | 'caption'): TimelineOperation => ({ kind: 'text', action: 'style', clipId: 'line-2', style })
  const retype = (type: 'fade' | 'cut'): TimelineOperation => ({ kind: 'transition', action: 'set', fromClipId: 'shot-3', toClipId: 'shot-4', type })
  it.each([
    { what: '字幕样式', pickShown: restyle('caption'), pickOther: restyle('title'), saved: (file: SavedFile) => file.textClips[2].style, expected: ['karaoke', 'karaoke', 'title', 'caption'] },
    { what: '转场类型', pickShown: retype('cut'), pickOther: retype('fade'), saved: (file: SavedFile) => (file.transitions as SavedItem[])[2].type, expected: ['glitch', 'glitch', 'fade', 'cut'] },
  ])('$what：没换过就还是新版那个；换过再换回这一版的默认值，存的是他选的，不会变回去', ({ pickShown, pickOther, saved, expected }) => {
    const file = newerFile()
    Object.assign((file.transitions as SavedItem[])[2], { type: 'glitch' })
    const { timeline, unread } = loadTimeline(file)
    const after = (...picks: TimelineOperation[]) => saved(saveTimeline(picks.reduce((current, pick) => editTimeline(current, [pick]).timeline, timeline), unread) as unknown as SavedFile)
    expect([after(), after(pickShown), after(pickOther), after(pickOther, pickShown)]).toEqual(expected)
  })

  it('同一条接缝：点加号是改这一条，不会变两条；删掉以后再加的是新的一条，不带旧内容', () => {
    const file = newerFile()
    Object.assign((file.transitions as SavedItem[])[2], { type: 'glitch', seed: 9 })
    const seam = { kind: 'transition', fromClipId: 'shot-3', toClipId: 'shot-4' } as const
    const add = { ...seam, action: 'set', type: 'dissolve', durationFrames: 15 } as const
    const onSeam = (...operations: TimelineOperation[]) => (editAndSave(file, operations).saved.transitions as SavedItem[]).filter((item) => item.fromClipId === 'shot-3')
    expect(onSeam(add)).toEqual([{ fromClipId: 'shot-3', toClipId: 'shot-4', type: 'dissolve', durationFrames: 15, seed: 9 }])
    expect(onSeam({ ...seam, action: 'remove' }, add)).toEqual([{ fromClipId: 'shot-3', toClipId: 'shot-4', type: 'dissolve', durationFrames: 15 }])
  })

  it.each([
    ['片段', (file: SavedFile) => { Object.assign(file.tracks[1].clips[0], { blend: 'screen' }) }],
    ['字幕', (file: SavedFile) => { file.textClips.push({ id: 't', text: '一句', style: 'karaoke', startFrame: 0, endFrame: 30 }) }],
    ['转场', (file: SavedFile) => { file.transitions = [{ fromClipId: 'own', toClipId: 'next', type: 'glitch' }] }],
    ['整条轨', (file: SavedFile) => { file.tracks[1].muted = true }],
    ['项目顶层', (file: SavedFile) => { file.markers = [{ frame: 3 }] }],
  ])('认不出的只有%s上这一处，也照样记着：要说一句、要另留原文件', (_name, add) => {
    const { timeline } = loadTimeline()
    const own = editTimeline(timeline, [{ kind: 'place', clips: [{ clip: ownClip(), startFrame: 0 }, { clip: { ...ownClip(), id: 'next' }, startFrame: 60 }] }]).timeline
    const file = JSON.parse(JSON.stringify(saveTimeline(own, null))) as SavedFile
    expect(loadTimeline(file).unread).toBeNull()
    add(file)
    expect(loadTimeline(file).unread?.unrecognized).toBeTruthy()
  })

  it('认不出的内容连成的那一串：换位置、挪镜头都不变，内容变了才变；版本号不同不算', () => {
    const told = (file: unknown) => loadTimeline(file).unread?.unrecognized ?? ''
    const base = told(newerTimeline())
    const shuffled = newerFile()
    shuffled.tracks.reverse()
    shuffled.textClips.reverse()
    expect(base).not.toBe('')
    expect(told(shuffled)).toBe(base)
    expect(told(editAndSave(newerTimeline(), [{ kind: 'move', clipId: 'shot-4', startFrame: 300 }]).saved)).toBe(base)
    const changed = newerFile()
    changed.tracks[2].muted = false
    expect(told(changed)).not.toBe(base)
    for (const version of [9, '2-beta']) expect(told({ ...saveTimeline(createDefaultTimeline(), null), version })).toBe('')
  })

  it.each([
    ['tracks', { videoTrack: [] }, [{ kind: 'place', clips: [{ clip: ownClip(), startFrame: 0 }] }]],
    ['textClips', '一句字幕', [{ kind: 'text', action: 'add', id: 'line-9', text: '新的', style: 'caption', startFrame: 0, endFrame: 30 }]],
  ] as Array<[string, unknown, TimelineOperation[]]>)('%s 不是列表：没往里放东西就照原样写回，放了就写这一版的', (field, raw, operations) => {
    const file = { ...saveTimeline(createDefaultTimeline(), null), [field]: raw }
    const { timeline, unread } = loadTimeline(file)
    expect(unread).toMatchObject({ unrecognized: '', malformed: [{ field, raw }] })
    expect(JSON.stringify(saveTimeline(timeline, unread))).toBe(JSON.stringify(file))
    const saved = editAndSave(file, operations).saved
    expect(loadTimeline(saved).unread).toBeNull()
    expect(itemsOf(saved)).toHaveLength(1)
  })

  it('某条轨的 clips、转场不是列表，整条时间轴不是对象：都记成读不进来，不当成新版内容', () => {
    const badTrack = newerFile()
    Object.assign(badTrack.tracks[1], { clips: 'gone' })
    expect(loadTimeline(badTrack).unread?.malformed).toEqual([{ field: 'tracks[1].clips', raw: 'gone' }])
    const moved = editAndSave(badTrack, [{ kind: 'move', clipId: 'shot-4', startFrame: 300 }]).saved
    expect(moved.tracks[1]).toEqual(badTrack.tracks[1])
    expect(loadTimeline({ ...newerTimeline(), transitions: { a: 1 } }).unread?.malformed).toEqual([{ field: 'transitions', raw: { a: 1 } }])
    expect(loadTimeline('broken').unread).toMatchObject({ unrecognized: '', malformed: [{ field: '', raw: 'broken' }] })
  })

  it('切开、复制、重号改名取的编号，避开这一版看不到的轨上占着的', () => {
    const file = newerFile()
    file.textClips.push({ id: 'line-1', text: '重号的一句', style: 'caption', startFrame: 120, endFrame: 150 })
    const { saved } = editAndSave(file, [{ kind: 'split', clipId: 'shot-1', atFrame: 30 }, { kind: 'duplicate', clipId: 'shot-1' }])
    const ids = idsIn(saved)
    expect(ids).toHaveLength(idsIn(file).length + 2)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
  })
})

describe('导出清单', () => {
  it('不因为看不到的内容、也不因为文件里轨的次序而变：图片仍在视频下面', () => {
    const { timeline } = loadTimeline(newerTimeline())
    const { tracks } = buildRenderManifestRequest({ projectId: 'p', timeline: timeline as TimelineState as LocalTimeline, aspectRatio: '16:9', resolution: '1080p', quality: 'standard', preset: 'publish' }).timeline
    expect(tracks.map((track) => [track.id, track.clips.map((clip) => clip.id)])).toEqual([
      ['imageTrack', ['backdrop']],
      ['videoTrack', ['shot-1', 'shot-2', 'shot-3', 'shot-4']],
      ['audioTrack', ['voice']],
    ])
  })
})
