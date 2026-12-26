import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ListenResult } from '../../../electron/shared/localSpeech/listenResult'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { startAutoCaptions, stopAutoCaptions, useAutoCaptions } from './autoCaptions'
import { loadTimeline } from './kernel/timelineSavedForm'

type Ask = { requestId: string; clipUrl: string; allowDownload?: boolean; answer: (result: ListenResult | null) => void }
const world = vi.hoisted(() => ({ cancelled: [] as string[], progress: new Set<(event: unknown) => void>(), project: new AbortController() }))
const asks: Ask[] = []
vi.mock('../project/projectCanvasReadSurface', async (original) => ({
  ...await original<object>(),
  withProjectAction: (run: (project: unknown) => unknown) => run({ binding: { projectId: 'p' }, signal: world.project.signal, assertCurrent: () => undefined }),
}))

const video = {
  listen: (payload: Ask) => new Promise((resolve) => asks.push({ ...payload, answer: resolve })),
  cancelDeconstruct: async ({ requestId }: { requestId: string }) => { world.cancelled.push(requestId); return { ok: true } },
  onListenProgress: (callback: (event: unknown) => void) => { world.progress.add(callback); return () => world.progress.delete(callback) },
}

const film = (...urls: string[]) => loadTimeline({
  fps: 30,
  tracks: [{ id: 'v', type: 'video', clips: urls.map((url, index) => ({ id: `${url}${index}`, type: 'video', url, sourceNodeId: url, label: `片段 ${url}`, startFrame: index * 300, endFrame: index * 300 + 300, frameCount: 300, offsetStartFrame: 0, offsetEndFrame: 0 })) }],
}).timeline
const said = (text: string): ListenResult => ({ state: 'heard', segments: [{ text, start: 1, end: 3 }] })
const silent: ListenResult = { state: 'heard', segments: [] }
const captions = () => useWorkbenchStore.getState().timeline.textClips.map((clip) => clip.text)
const now = () => useAutoCaptions.getState()
/** 这台机器听完这一份花了几秒，再把结果给回去。 */
const answer = async (result: ListenResult | null, tookSeconds = 0) => {
  await vi.advanceTimersByTimeAsync(tookSeconds * 1000)
  asks[asks.length - 1].answer(result)
  await vi.advanceTimersByTimeAsync(0)
}
const tell = (download: string | null) => world.progress.forEach((callback) => callback({ requestId: asks[asks.length - 1].requestId, download }))
const load = (...urls: string[]) => useWorkbenchStore.setState({ timeline: film(...urls), timelineHistory: createTimelineHistory() })

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', { nomiDesktop: { video } }); asks.length = 0; world.cancelled.length = 0; world.project = new AbortController() })
afterEach(() => { stopAutoCaptions(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('自动字幕', () => {
  it('一份素材只听一次，全听完才上，一步撤销；一会儿自己收起来', async () => {
    load('a', 'b', 'a')
    startAutoCaptions()
    expect(now()).toMatchObject({ kind: 'listening', at: 1, of: 2 })
    await answer(said('甲说的'))
    expect([asks.length, now(), captions()]).toEqual([2, expect.objectContaining({ at: 2, of: 2 }), []])
    await answer(said('乙说的'))
    expect(asks.map(({ clipUrl }) => clipUrl)).toEqual(['a', 'b'])
    expect(captions()).toEqual(['甲说的', '乙说的', '甲说的'])
    expect(now()).toEqual({ kind: 'done', added: 3, spoke: true, missed: [] })
    await vi.advanceTimersByTimeAsync(8_000)
    expect(now().kind).toBe('idle')
    useWorkbenchStore.getState().undoTimeline()
    expect(captions()).toEqual([])
  })
  it('头一份慢（还要下载、把引擎搬进内存），不拿它估；从第二份起照它的速度报', async () => {
    load('a', 'b', 'c', 'd')
    startAutoCaptions(true)
    await vi.advanceTimersByTimeAsync(60_000)
    tell('正在下载 120 / 574 MB')
    expect(now()).toMatchObject({ download: '正在下载 120 / 574 MB', secondsLeft: 0 })
    tell(null)
    await answer(silent, 15)
    expect(now()).toMatchObject({ at: 2, of: 4, download: null, secondsLeft: 0 })
    await answer(silent, 4)
    expect(now()).toMatchObject({ at: 3, of: 4, secondsLeft: 8 })
    await vi.advanceTimersByTimeAsync(3_000)
    tell(null)
    expect(now()).toMatchObject({ secondsLeft: 5 })
  })
  it('短镜头不会被长镜头带得太少：引擎三十秒听一格，两秒也是一格', async () => {
    load('a', 'b', 'c')
    const { timeline } = useWorkbenchStore.getState()
    const long: Record<string, number> = { b: 1800, c: 60 }
    useWorkbenchStore.setState({ timeline: { ...timeline, tracks: timeline.tracks.map((track) => ({ ...track, clips: track.clips.map((clip) => ({ ...clip, frameCount: long[clip.url ?? ''] ?? clip.frameCount })) })) } })
    startAutoCaptions()
    await answer(silent, 15)
    await answer(silent, 9)
    expect(now()).toMatchObject({ at: 3, secondsLeft: 6 })
  })
  it('以前听过的一下就回来，不拿它算速度', async () => {
    load('a', 'b', 'c')
    startAutoCaptions()
    await answer(silent)
    await answer(silent)
    expect(now()).toMatchObject({ at: 3, secondsLeft: 0 })
  })
  it('识别文件没下载：先问；点下载才下；先不下就回到没点过', async () => {
    load('a')
    startAutoCaptions()
    expect(asks[0].allowDownload).toBe(false)
    await answer({ state: 'needs_download', megabytes: 574, minutes: 2 })
    expect(now()).toEqual({ kind: 'ask', megabytes: 574, minutes: 2 })
    startAutoCaptions(true)
    expect(asks[1].allowDownload).toBe(true)
    await answer(said('下完听到的'))
    expect(captions()).toEqual(['下完听到的'])
    load('b')
    startAutoCaptions()
    await answer({ state: 'needs_download', megabytes: 574, minutes: 2 })
    stopAutoCaptions()
    expect(now().kind).toBe('idle')
  })
  it('按停：正在听的那份也停，一句都不加；迟到的结果不算', async () => {
    load('a', 'b')
    startAutoCaptions()
    await answer(said('甲说的'))
    stopAutoCaptions()
    expect(world.cancelled).toEqual([asks[1].requestId])
    await answer(said('乙说的'))
    expect([now().kind, captions()]).toEqual(['idle', []])
  })
  it('换了项目：停掉，不往别的项目里加', async () => {
    load('a')
    startAutoCaptions()
    world.project.abort()
    expect([now().kind, world.cancelled.length]).toEqual(['idle', 1])
    await answer(said('甲说的'))
    expect(captions()).toEqual([])
  })
  it('听的时候剪掉了一段、又加了一段：照现在的时间轴听和上', async () => {
    load('a', 'b')
    startAutoCaptions()
    load('a', 'c')
    await answer(said('甲说的'))
    expect(asks[1].clipUrl).toBe('c')
    await answer(said('丙说的'))
    expect(captions()).toEqual(['甲说的', '丙说的'])
  })
  it('有一段没听成：别的照上，说清是哪一段，不自己收起来；再试只补那一段', async () => {
    load('a', 'b')
    startAutoCaptions()
    await answer({ state: 'failed', reason: '文件打不开' })
    await answer(said('乙说的'))
    expect(now()).toEqual({ kind: 'done', added: 1, spoke: true, missed: ['片段 a'] })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(now().kind).toBe('done')
    startAutoCaptions()
    await answer(said('甲说的'))
    await answer(said('乙说的'))
    expect(captions()).toHaveLength(2)
    expect(now()).toMatchObject({ added: 1, missed: [] })
  })
  it('一句没加的两种原因分得开', async () => {
    load('a')
    startAutoCaptions()
    await answer(silent)
    expect(now()).toMatchObject({ added: 0, spoke: false })
    stopAutoCaptions()
    startAutoCaptions()
    await answer(said('甲说的'))
    startAutoCaptions()
    await answer(said('甲说的'))
    expect(now()).toMatchObject({ added: 0, spoke: true })
  })
})
