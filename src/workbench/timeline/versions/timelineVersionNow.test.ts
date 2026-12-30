// 关掉再打开，「历史版本」里恰好一行是「现在」；两版不同的剪法永远是两行。真留版、真读盘，「现在」照助手和列表看到的那一行数。
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../../../scripts/_test-temp.mjs'
import { keepTimelineVersion, listTimelineVersions, readTimelineVersion } from '../../../../electron/projects/timelineVersions'
import { useWorkbenchStore } from '../../workbenchStore'
import { fullTimeline, newerTimeline } from '../kernel/timelineNewerFile.testkit'
import { loadTimeline, saveTimeline, type KernelTimeline } from '../kernel/timelineSavedForm'
import { liveTimeline } from '../timelineCommit'
import type { TimelineClip, TimelineClipAudio, TimelineState, TimelineTextClip, TimelineTrack, TimelineTransition } from '../timelineTypes'
import { goBackToCut } from './goBackToCut'
import { contentNow } from './timelineVersionContent'
import { openVersionKeeper, settleTimelineVersions, startKeepingVersions, stopKeepingVersions } from './timelineVersionKeeper'
import { recentVersions } from './timelineVersionLines'
import { useTimelineVersionStore } from './timelineVersionStore'

vi.mock('../../../../electron/logging/logger', () => ({ logError: vi.fn() }))
vi.mock('../../ai/lane/laneClient', () => ({ laneClient: { projection: () => ({ running: false, parts: [] }), subscribe: () => () => undefined } }))

let root = ''
const dirOf = (projectId: string) => path.join(root, projectId)
const ipc = async <T>(run: () => Promise<T>) => ({ ok: true as const, value: structuredClone(await run()) })
beforeEach(() => {
  root = makeTempDir('nomi-version-now-')
  vi.stubGlobal('window', { nomiDesktop: { projects: { timelineVersions: {
    keep: (id: string, version: unknown) => ipc(() => keepTimelineVersion(dirOf(id), structuredClone(version))),
    list: (id: string) => ipc(() => listTimelineVersions(dirOf(id))),
    read: (id: string, version: string) => ipc(() => readTimelineVersion(dirOf(id), version)),
  } } } })
})
afterEach(() => {
  stopKeepingVersions()
  vi.unstubAllGlobals()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState(), true)
  useTimelineVersionStore.setState({ rows: null, files: null, refused: null })
  fs.rmSync(root, { recursive: true, force: true })
})

const store = () => useWorkbenchStore.getState()
const rows = () => useTimelineVersionStore.getState().rows ?? []
const onDisk = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const saved = () => onDisk(saveTimeline(liveTimeline(store()), store().unreadTimelineContent ?? null))
function open(projectId: string, file: unknown): void {
  stopKeepingVersions()
  useTimelineVersionStore.setState({ rows: null, files: null })
  store().timelineHistory.release()
  store().setTimeline(file)
  startKeepingVersions(projectId, Date.now())
}
const linesNow = async (projectId: string) => ((await recentVersions(projectId))?.versions.recent ?? []).filter((line) => line.split(' · ').length > 1 && / · (现在|Now)$/i.test(line)).length
/** 盘上放一份 0.25.2 留下的版本：文件名和里面写着的都是它当时算的号。 */
function leaveOldVersion(projectId: string, at: string, content: string, timeline: unknown, more: object = {}): void {
  const folder = path.join(dirOf(projectId), '.nomi', 'timeline-versions')
  fs.mkdirSync(folder, { recursive: true })
  const stamp = `${at.slice(0, 19).replace(/[-:]/g, '')}Z`
  fs.writeFileSync(path.join(folder, `${stamp}-${content}.json.gz`), zlib.gzipSync(JSON.stringify({ at, content, done: [], seconds: 4, files: [], ...more, timeline })))
}
const filesIn = (projectId: string) => Object.fromEntries(fs.readdirSync(path.join(dirOf(projectId), '.nomi', 'timeline-versions')).map((name) => [name, fs.readFileSync(path.join(dirOf(projectId), '.nomi', 'timeline-versions', name)).toString('base64')]))

// 时间轴里能有的字段全填上。类型写着 Required：以后加一个字段，这里不填就编译不过，填了就自动被下面逐个掏空。
const audio: Required<TimelineClipAudio> = { gainDb: -6, muted: false, fadeInFrames: 3, fadeOutFrames: 4 }
const clip: Required<Omit<TimelineClip, 'unseen' | 'text'>> = { // text：没有地方写它，读盘也不认
  id: 'voiced', type: 'video', sourceNodeId: 'node-voiced', label: '带声音的一镜', startFrame: 300, endFrame: 360, frameCount: 90, offsetStartFrame: 10, offsetEndFrame: 20,
  url: 'nomi-local://asset/p/voiced', thumbnailUrl: 'nomi-local://asset/p/voiced.jpg', sourceAspectRatio: 1.5, audioPairClipId: 'pair', audio,
  framings: { '9:16': { fit: 'cover', scale: 1.2, offsetX: 0, offsetY: 0.1 }, '16:9': { fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 } },
}
// 声音只有视频和音频带，画面比例只有画面带。
const { audio: _sound, audioPairClipId: _pair, ...card } = clip
const { sourceAspectRatio: _ratio, ...heard } = clip
const words: Required<Omit<TimelineTextClip, 'unseen'>> = {
  id: 'styled', sourceNodeId: 'node-voiced', clipId: 'voiced', spoken: true, text: '一句', style: 'title', look: { preset: 'outline' } as Required<TimelineTextClip>['look'],
  startFrame: 300, endFrame: 340, position: { x: 0.4, y: 0.6 }, scale: 1.5, rotation: 12, fontFamily: 'songti',
}
const seam: Required<Omit<TimelineTransition, 'unseen'>> = { fromClipId: 'voiced', toClipId: 'card', type: 'dissolve', durationFrames: 6 }
const music: Required<TimelineTrack> = { id: 'audioTrack-2', type: 'audio', label: '配乐', audioRole: 'bgm', clips: [{ ...heard, id: 'pair', type: 'audio', audioPairClipId: 'voiced' }] }
const everything: Required<Omit<TimelineState, 'unseen'>> = {
  version: 1, fps: 30, aspects: ['9:16', '16:9'], viewAspect: '16:9', aspectAuthority: 'explicit', resolution: '1080p', quality: 'standard', scale: 1, playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'visual', label: '图片轨', clips: [] },
    { id: 'videoTrack', type: 'visual', label: '视频轨', clips: [clip, { ...card, id: 'card', type: 'image', startFrame: 360, endFrame: 420 }] },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
    music,
  ],
  textClips: [words], transitions: [seam],
}
// 内存那一份只能读盘读出来，所以照文件的写法放进去：主画幅单写一格，黑边按主画幅和别的画幅分开写，主行里的图片写在图片格里。
const clipsOnFile = (row: string) => everything.tracks.flatMap((track) => track.clips.filter(({ type }) => (type === 'image' ? 'imageTrack' : track.id) === row))
  .map(({ framings, ...rest }) => ({ ...rest, framing: framings?.['9:16'], framingIn: { '16:9': framings?.['16:9'] }, ...(rest.type === 'image' ? { trackId: 'videoTrack' } : {}) }))
const everyField = loadTimeline({
  ...everything, aspect: '9:16', otherAspects: ['16:9'], tracks: everything.tracks.map((track) => ({ ...track, clips: clipsOnFile(track.id) })),
}).timeline

type Path = (string | number)[]
const at = (value: unknown, where: Path): unknown => where.reduce<unknown>((found, key) => found && typeof found === 'object' ? (found as Record<string | number, unknown>)[key] : undefined, value)
function pathsIn(value: unknown, where: Path = []): Path[] {
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, entry]) => [...(Array.isArray(value) ? [] : [[...where, key]]), ...pathsIn(entry, [...where, Array.isArray(value) ? Number(key) : key])])
}
function withEmpty(timeline: KernelTimeline, where: Path, empty: unknown): KernelTimeline {
  const copy = structuredClone(timeline)
  const [parent, key] = [at(copy, where.slice(0, -1)) as Record<string, unknown>, String(where.at(-1))]
  parent[key] = empty
  return copy
}
const emptyLike = (value: unknown): unknown[] => [undefined, ...(Array.isArray(value) ? [[]] : typeof value === 'object' ? [{}] : typeof value === 'string' ? [''] : [])]

it('每个「空的就不写进文件」的字段，空着留一版、存盘、关掉再开，存盘前后号一样，那一行还是「现在」', async () => {
  const full = everyField
  // 去掉它、存盘再读，那样东西还在、这个字段没回来：它就是「空的就不写」的。没了它连存都存不了的是必填的，内存里不会没有。
  const reread = (timeline: KernelTimeline) => { try { return loadTimeline(onDisk(saveTimeline(timeline, null))).timeline } catch { return null } }
  expect(reread(full), '样例里每个字段都是真能存下来的').toEqual(everything)
  const optional = pathsIn(full).filter((where) => {
    const [parent, key] = [at(reread(withEmpty(full, where, undefined)), where.slice(0, -1)), String(where.at(-1))]
    return parent !== null && typeof parent === 'object' && !(key in parent)
  })
  const names = new Set(optional.map((where) => where.filter((key) => typeof key === 'string').join('.')))
  expect([...names]).toEqual(expect.arrayContaining([
    'transitions', 'transitions.durationFrames', 'viewAspect', 'tracks.audioRole', 'tracks.clips.url', 'tracks.clips.thumbnailUrl', 'tracks.clips.sourceAspectRatio',
    'tracks.clips.audioPairClipId', 'tracks.clips.audio', 'tracks.clips.framings', 'textClips.sourceNodeId', 'textClips.clipId', 'textClips.spoken', 'textClips.look',
    'textClips.position', 'textClips.scale', 'textClips.rotation', 'textClips.fontFamily',
  ]))

  const cases = [{ name: '全都填着', timeline: full }, ...optional.flatMap((where) => emptyLike(at(full, where)).map((empty) => ({ name: `${where.join('.')} = ${JSON.stringify(empty)}`, timeline: withEmpty(full, where, empty) })))]
  const lost: string[] = []
  for (const [index, { name, timeline }] of cases.entries()) {
    const project = `field-${index}`
    open(project, undefined)
    useWorkbenchStore.setState({ timeline, unreadTimelineContent: null })
    const { content: before } = await openVersionKeeper()!.keepNow()
    open(project, saved())
    await settleTimelineVersions()
    if (rows().length !== 1 || rows()[0].content !== before || await linesNow(project) !== 1) lost.push(name)
  }
  expect(lost).toEqual([])
})

it('怎么看、怎么导出不是怎么剪：挪播放头、缩放、换着看画幅、改清晰度和质量，不多一行，那一行还是「现在」', async () => {
  open('view', onDisk(saveTimeline(everyField, null)))
  await openVersionKeeper()!.keepNow()
  store().setTimelinePlayhead(200)
  store().setTimelineZoom(3, 'user')
  store().viewCompositionAspect('9:16')
  store().setCompositionResolution('720p')
  store().setCompositionQuality('high')
  expect(saved()).toMatchObject({ playheadFrame: 200, scale: 3, resolution: '720p', quality: 'high' })
  expect(saved().viewAspect).toBeUndefined()
  await settleTimelineVersions()
  expect([rows().length, await linesNow('view')]).toEqual([1, 1])
  open('view', saved())
  await settleTimelineVersions()
  expect([rows().length, await linesNow('view')]).toEqual([1, 1])
})

it('片子没动就不重算：关掉列表再打开，「现在」当场标在那一行，点它就是不看了', async () => {
  open('again', onDisk(saveTimeline(everyField, null)))
  const { content } = await openVersionKeeper()!.keepNow()
  const digest = vi.spyOn(crypto.subtle, 'digest')
  expect([await contentNow(store()), await contentNow(store()), digest.mock.calls.length]).toEqual([content, content, 0])
  digest.mockRestore()
})

it('老版本留下的旧号照样认得：同一个剪法只列最早那一行，文件一个字节不动，回去再换回来行数不变', async () => {
  const { transitions: _seams, ...file } = fullTimeline()
  const [before, after] = [fullTimeline(), { ...file, transitions: [] }]
  leaveOldVersion('old', '2026-12-30T08:09:00.000Z', '94581821468fd601', before)
  leaveOldVersion('old', '2026-12-30T09:35:00.000Z', 'a5d0c6ee7ce0b93f', after, { by: 'you', done: [{ what: 'shotsRemoved', count: 1 }] })
  leaveOldVersion('old', '2026-12-30T16:52:40.000Z', '28e85ce59659be4c', { ...after, playheadFrame: 30, scale: 3 }, { files: ['nomi-local://asset/p/only-here.mp4'] })
  const written = filesIn('old')

  open('old', after)
  await settleTimelineVersions()
  expect(rows().map(({ at: when }) => when)).toEqual(['2026-12-30T09:35:00.000Z', '2026-12-30T08:09:00.000Z'])
  expect(await linesNow('old')).toBe(1)
  // 没列出来的那份也还在用着它的文件。
  expect(useTimelineVersionStore.getState().files).toEqual(['nomi-local://asset/p/only-here.mp4'])

  const [now, earlier] = rows().map(({ id }) => id)
  expect(await goBackToCut(earlier)).toBe(now)
  await settleTimelineVersions()
  expect(await goBackToCut(now)).toBe(earlier)
  await settleTimelineVersions()
  expect(rows()).toHaveLength(2)
  expect(await linesNow('old')).toBe(1)
  expect(filesIn('old')).toEqual(written)
})

it('两版只差在这一版 Nomi 认不出的内容、差在哪一镜上：还是两版，都留得住，回得去', async () => {
  const graded = (shot: string) => {
    const file = newerTimeline()
    return { ...file, tracks: file.tracks.map((track) => ({ ...track, clips: track.clips.map((item) => item.id === shot ? { ...item, grade: { look: 'warm' } } : item) })) }
  }
  open('newer', graded('shot-1'))
  await openVersionKeeper()!.keepNow()
  const [first] = rows()
  open('newer', graded('shot-4'))
  await settleTimelineVersions()
  expect(await linesNow('newer')).toBe(0)
  const second = await goBackToCut(first.id)
  expect(second).not.toBe(first.id)
  expect(saved()).toEqual(onDisk({ ...graded('shot-1') }))
  expect(rows()).toHaveLength(2)
  expect(await linesNow('newer')).toBe(1)
  open('newer', saved())
  await settleTimelineVersions()
  expect(rows()).toHaveLength(2)
  expect(await linesNow('newer')).toBe(1)
})
