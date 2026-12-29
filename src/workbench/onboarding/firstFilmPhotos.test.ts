import { beforeEach, describe, expect, it } from 'vitest'
import { FIRST_FILM_CAPTIONS, FIRST_FILM_ENDING, FIRST_FILM_FRAMES, FIRST_FILM_MEDIA_KEYS, FIRST_FILM_SHOTS, type FirstFilmAssets } from '../../../electron/shared/firstFilm'
import { resolveClipFraming } from '../timeline/clipFraming'
import { saveTimeline } from '../timeline/kernel/timelineSavedForm'
import { computeTimelineDuration } from '../timeline/timelineMath'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { workbenchStoreLifetime } from '../workbenchStoreLifetime'
import { planPhotoSwap, shippedShots } from './firstFilmPhotos'
import { buildFirstFilmTimeline } from './firstFilmProject'
import { blankLines } from './firstFilmWords'

const store = useWorkbenchStore.getState
const ASSETS = Object.fromEntries(FIRST_FILM_MEDIA_KEYS.map((key) => [key, { url: `nomi-local://asset/p1/${key}` }])) as FirstFilmAssets
const photo = (index: number, sourceAspectRatio = index % 2 ? 4 / 3 : 3 / 4): TimelineClip => ({
  id: `photo-${index}`, type: 'image', sourceNodeId: `asset-${index}`, label: `照片 ${index}.jpg`, url: `nomi-local://asset/p1/assets/imports/${index}.jpg`,
  startFrame: 0, endFrame: 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0, sourceAspectRatio,
})
const photos = (count: number) => Array.from({ length: count }, (_, index) => photo(index + 1))
const pictures = () => store().timeline.tracks.flatMap((track) => track.clips).filter((clip) => clip.type !== 'audio').sort((a, b) => a.startFrame - b.startFrame)
const words = () => store().timeline.textClips.map((clip) => clip.text)
const plan = (count: number) => planPhotoSwap(store().timeline, shippedShots(store().timeline, []), photos(count))
const swap = (count: number) => {
  const { operations, firstBlank } = plan(count)
  return store().commitTimelineBatch(operations, firstBlank)
}

describe('把护手霜换成他的照片', () => {
  beforeEach(() => {
    workbenchStoreLifetime.releaseProject?.()
    store().setTimeline(saveTimeline(buildFirstFilmTimeline(ASSETS, 'zh-CN'), null))
  })

  it.each([
    [1, ['1', '1', '1']], [2, ['1', '2', '1']], [3, ['1', '2', '3']], [5, ['1', '2', '3']],
  ] as const)('%d 张：三段都是照片，长短先后一格不变，满屏，不露黑', (count, expected) => {
    const before = pictures().map(({ id, startFrame, endFrame }) => ({ id, startFrame, endFrame }))
    expect(swap(count)).toBe(true)
    expect(computeTimelineDuration(store().timeline)).toBe(FIRST_FILM_FRAMES)
    expect(FIRST_FILM_FRAMES).toBe(426)
    expect(pictures().map(({ id, startFrame, endFrame }) => ({ id, startFrame, endFrame }))).toEqual(before)
    expect(pictures().map((clip) => [clip.type, clip.url])).toEqual(expected.map((name) => ['image', `nomi-local://asset/p1/assets/imports/${name}.jpg`]))
    expect(pictures().map((clip) => resolveClipFraming(clip, '9:16'))).toEqual(expected.map(() => ({ fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 })))
  })

  it('护手霜那几句一起没了，他的话还在；前两段各空出一句，停在第一个空位上', () => {
    store().updateTimelineTextClip(FIRST_FILM_ENDING.id, '天冷了 进来喝杯热的')
    swap(3)
    expect([...words()].sort()).toEqual(['', '', '天冷了 进来喝杯热的'])
    const blanks = blankLines(store().timeline)
    expect(blanks.map((clip) => [clip.startFrame, clip.endFrame])).toEqual([[2, 150], [154, 272]])
    const ending = store().timeline.textClips.find((clip) => clip.id === FIRST_FILM_ENDING.id)!
    for (const blank of blanks) expect(blank).toMatchObject({ style: ending.style, position: ending.position, scale: ending.scale, fontFamily: ending.fontFamily })
    expect(store()).toMatchObject({ selectedTimelineClipIds: [blanks[0].id], timelinePlayheadFrame: 2, timelinePlaying: false })
  })

  it('撤销一次就回到原来那三段、原来那几句', () => {
    const before = store().timeline
    swap(2)
    store().undoTimeline()
    expect(store().timeline.tracks).toEqual(before.tracks)
    expect(store().timeline.textClips).toEqual(before.textClips)
  })

  it('他改过的那句字幕是他的话，留着；那一段就不再空出一句', () => {
    store().updateTimelineTextClip(FIRST_FILM_CAPTIONS[0].id, '今天开门')
    swap(1)
    expect(words()).toContain('今天开门')
    expect(blankLines(store().timeline).map((clip) => clip.startFrame)).toEqual([154])
  })

  it('先把那几句删光再换照片，结果一样', () => {
    store().removeTimelineClips(FIRST_FILM_CAPTIONS.map((line) => line.id), false)
    expect(plan(3).captionsGone).toBe(false)
    swap(3)
    expect(blankLines(store().timeline)).toHaveLength(2)
    expect(computeTimelineDuration(store().timeline)).toBe(426)
  })

  it('只剩一段是护手霜，就只换那一段；三段都是他的了，就没有要换的', () => {
    const [first, second] = pictures()
    store().commitTimelineBatch([{ kind: 'replace', clipId: first.id, clip: photo(8) }, { kind: 'replace', clipId: second.id, clip: photo(9) }])
    expect(shippedShots(store().timeline, [])).toHaveLength(1)
    swap(1)
    expect(pictures().map((clip) => clip.sourceNodeId)).toEqual(['asset-8', 'asset-9', 'asset-1'])
    expect(plan(1).operations).toEqual([])
  })

  it('他重拍过的那一镜是他的，不换', () => {
    const retaken = { id: FIRST_FILM_SHOTS[1].nodeId, result: { id: 'his-own', type: 'video' as const, url: 'nomi-local://asset/p1/his.mp4', createdAt: 1 } }
    expect(shippedShots(store().timeline, [retaken]).map((clip) => clip.sourceNodeId)).toEqual([FIRST_FILM_SHOTS[0].nodeId, FIRST_FILM_SHOTS[2].nodeId])
  })
})
