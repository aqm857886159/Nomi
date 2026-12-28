import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ListenResult } from '../../../electron/shared/localSpeech/listenResult'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { lostClips, startAutoCaptions, stopAutoCaptions, useAutoCaptions } from './autoCaptions'
import { loadTimeline } from './kernel/timelineSavedForm'
import { useTimelineVersionStore } from './versions/timelineVersionStore'

type Ask = { requestId: string; clipUrl: string; allowDownload?: boolean; answer: (result: ListenResult | null) => void }
const world = vi.hoisted(() => ({ cancelled: [] as string[], progress: new Set<(event: unknown) => void>(), project: new AbortController(), gone: [] as string[] }))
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

const film = (urls: string[], lengths: Record<string, number> = {}) => loadTimeline({
  fps: 30,
  tracks: [{ id: 'v', type: 'video', clips: urls.map((url, index) => ({ id: `${url}${index}`, type: 'video', url, sourceNodeId: url, label: `片段 ${url}`, startFrame: index * 2000, endFrame: index * 2000 + (lengths[url] ?? 300), frameCount: lengths[url] ?? 300, offsetStartFrame: 0, offsetEndFrame: 0 })) }],
}).timeline
const said = (text: string): ListenResult => ({ state: 'heard', segments: [{ text, start: 1, end: 3 }] })
const silent: ListenResult = { state: 'heard', segments: [] }
const captions = () => useWorkbenchStore.getState().timeline.textClips.map((clip) => clip.text)
const now = () => useAutoCaptions.getState()
/** 这台机器又花了几秒，把等着的这几份听完（不写就是正等着的全部）；结果按地址给。 */
const answer = async (results: Record<string, ListenResult | null>, tookSeconds = 0) => {
  await vi.advanceTimersByTimeAsync(tookSeconds * 1000)
  for (const [url, result] of Object.entries(results)) asks.splice(asks.findIndex((ask) => ask.clipUrl === url), 1)[0].answer(result)
  await vi.advanceTimersByTimeAsync(0)
}
const tell = (url: string, download: string | null) => world.progress.forEach((callback) => callback({ requestId: asks.find((ask) => ask.clipUrl === url)!.requestId, download }))
const load = (...urls: string[]) => useWorkbenchStore.setState({ timeline: film(urls), timelineHistory: createTimelineHistory() })

const page = Object.assign(new EventTarget(), { nomiDesktop: { video, assets: { missingFiles: async ({ urls }: { urls: string[] }) => urls.filter((url) => world.gone.includes(url)) } } })
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', page); asks.length = 0; world.cancelled.length = 0; world.gone = []; world.project = new AbortController() })
afterEach(() => { stopAutoCaptions(); vi.useRealTimers(); vi.unstubAllGlobals() })
const start = async (allowDownload?: boolean) => { startAutoCaptions(allowDownload); await vi.advanceTimersByTimeAsync(0) }

describe('自动字幕', () => {
  it('几份一起听，一份素材剪成几段只听一次；全听完才上，一步撤销', async () => {
    load('a', 'b', 'a')
    await start()
    expect(asks.map(({ clipUrl }) => clipUrl)).toEqual(['a', 'b'])
    expect(now()).toMatchObject({ kind: 'listening', at: 1, of: 3 })
    await answer({ a: said('甲说的') })
    expect([now(), captions()]).toEqual([expect.objectContaining({ at: 3, of: 3 }), []])
    await answer({ b: said('乙说的') })
    expect(captions()).toEqual(['甲说的', '乙说的', '甲说的'])
    expect(now()).toEqual({ kind: 'done', added: 3, spoke: true, failed: 0, lost: [] })
    useWorkbenchStore.getState().undoTimeline()
    expect(captions()).toEqual([])
  })
  it('都听成了：过几秒自己收起来；他先接着做别的，当场就收', async () => {
    load('a')
    await start()
    await answer({ a: said('甲说的') })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(now().kind).toBe('idle')
    load('b')
    await start()
    await answer({ b: said('乙说的') })
    expect(now().kind).toBe('done')
    page.dispatchEvent(new Event('keydown'))
    expect(now().kind).toBe('idle')
  })
  it('二十段也只有两份在手上，听完一份补一份', async () => {
    const urls = Array.from({ length: 20 }, (_, index) => `u${index}`)
    load(...urls)
    await start()
    expect(asks).toHaveLength(2)
    await answer({ u0: silent })
    expect(asks.map(({ clipUrl }) => clipUrl)).toEqual(['u1', 'u2'])
  })
  it('头一份慢（还要下载、把引擎搬进内存），不拿它估；从下一份起照它的速度报', async () => {
    load('a', 'b', 'c', 'd', 'e')
    await start(true)
    await vi.advanceTimersByTimeAsync(60_000)
    tell('a', '正在下载 120 / 574 MB')
    tell('b', null)
    expect(now()).toMatchObject({ download: '正在下载 120 / 574 MB', secondsLeft: 0 })
    tell('a', null)
    await answer({ a: silent }, 15)
    expect(now()).toMatchObject({ at: 2, of: 5, download: null, secondsLeft: 0 })
    await answer({ b: silent }, 4)
    expect(now()).toMatchObject({ at: 3, of: 5, secondsLeft: 12 })
    await vi.advanceTimersByTimeAsync(3_000)
    tell('c', null)
    expect(now()).toMatchObject({ secondsLeft: 9 })
  })
  it('短镜头不会被长镜头带得太少：认语言那一格不分长短', async () => {
    useWorkbenchStore.setState({ timeline: film(['a', 'b', 'c'], { b: 1800, c: 60 }) })
    await start()
    await answer({ a: silent }, 15)
    await answer({ b: silent }, 9)
    expect(now()).toMatchObject({ at: 3, secondsLeft: 3 })
  })
  it('以前听过的一下就回来，不拿它算速度', async () => {
    load('a', 'b', 'c')
    await start()
    await answer({ a: silent, b: silent })
    expect(now()).toMatchObject({ at: 3, secondsLeft: 0 })
  })
  it('识别文件没下载：先问；点下载才下；先不下就回到没点过', async () => {
    const needed: ListenResult = { state: 'needs_download', megabytes: 574, minutes: 2 }
    load('a', 'b')
    await start()
    expect(asks.map((ask) => ask.allowDownload)).toEqual([false, false])
    await answer({ a: needed })
    expect(now()).toEqual({ kind: 'ask', megabytes: 574, minutes: 2 })
    await answer({ b: needed })
    await start(true)
    expect(asks.map((ask) => ask.allowDownload)).toEqual([true, true])
    await answer({ a: said('下完听到的'), b: silent })
    expect(captions()).toEqual(['下完听到的'])
    load('b')
    await start()
    await answer({ b: needed })
    stopAutoCaptions()
    expect(now().kind).toBe('idle')
  })
  it('按停：手上的几份都停，一句都不加；迟到的结果不算', async () => {
    load('a', 'b', 'c')
    await start()
    await answer({ a: said('甲说的') })
    const inHand = asks.map(({ requestId }) => requestId)
    stopAutoCaptions()
    expect(inHand).toHaveLength(2)
    expect(world.cancelled).toEqual(inHand)
    await answer({ b: said('乙说的'), c: null })
    expect([now().kind, captions()]).toEqual(['idle', []])
  })
  it('回看旧版时点自动字幕，听写中退出也不应写进当前版；退出后正常加一条并可撤销', async () => {
    load('live')
    useTimelineVersionStore.setState({ rows: [], files: [], refused: null })
    const { openTimelineVersions, viewTimelineVersion, leaveTimelineVersion, closeTimelineVersions, persistRevision } = useWorkbenchStore.getState()
    openTimelineVersions()
    try {
      viewTimelineVersion('earlier', film(['earlier']))
      await start()
      await start(true)
      const targets = asks.map(({ clipUrl }) => clipUrl)
      expect(useTimelineVersionStore.getState().refused).toBe('edit')
      leaveTimelineVersion()
      // 入口若误派听写，让已发出的结果完整返回，确认正片没被改。
      await answer(Object.fromEntries(targets.map((url) => [url, said('迟到的字幕')])))
      const after = useWorkbenchStore.getState()
      expect({
        targets,
        captions: captions(),
        revision: after.persistRevision - persistRevision,
        undo: after.timelineHistory.entries.pastStates.length,
      }).toEqual({ targets: [], captions: [], revision: 0, undo: 0 })
    } finally {
      closeTimelineVersions()
      useTimelineVersionStore.setState({ rows: null, files: null, refused: null })
    }
    // 普通模式正常添加一条并可撤销
    await start()
    await answer({ live: said('正常字幕') })
    expect(captions()).toEqual(['正常字幕'])
    useWorkbenchStore.getState().undoTimeline()
    expect(captions()).toEqual([])
  })
  it('听写中途切进回看旧版：结果回来时不改正片，也不误报「说话的地方都有字幕了」', async () => {
    load('live')
    useTimelineVersionStore.setState({ rows: [], files: [], refused: null })
    const { openTimelineVersions, viewTimelineVersion, closeTimelineVersions, persistRevision } = useWorkbenchStore.getState()
    await start()
    expect(asks.map(({ clipUrl }) => clipUrl)).toEqual(['live'])
    openTimelineVersions()
    try {
      viewTimelineVersion('earlier', film(['earlier']))
      await answer({ live: said('回看期间听完的') })
      const after = useWorkbenchStore.getState()
      expect({
        kind: now().kind,
        captions: captions(),
        revision: after.persistRevision - persistRevision,
        refused: useTimelineVersionStore.getState().refused,
      }).toEqual({ kind: 'idle', captions: [], revision: 0, refused: 'edit' })
    } finally {
      closeTimelineVersions()
      useTimelineVersionStore.setState({ rows: null, files: null, refused: null })
    }
  })
  it('换了项目：停掉，不往别的项目里加', async () => {
    load('a')
    await start()
    world.project.abort()
    expect([now().kind, world.cancelled.length]).toEqual(['idle', 1])
    await answer({ a: said('甲说的') })
    expect(captions()).toEqual([])
  })
  it('听的时候剪掉了一段、又加了一段：照现在的时间轴听和上', async () => {
    load('a', 'b', 'cut')
    await start()
    load('a', 'b', 'new')
    await answer({ a: said('甲说的') })
    expect(asks.map(({ clipUrl }) => clipUrl)).toEqual(['b'])
    await answer({ b: silent })
    expect(asks.map(({ clipUrl }) => clipUrl)).toEqual(['new'])
    await answer({ new: said('新加的') })
    expect(captions()).toEqual(['甲说的', '新加的'])
  })
  it('有几段没听成：别的照上，不自己收起来；再试只补那几段', async () => {
    load('a', 'b')
    await start()
    await answer({ a: { state: 'failed', reason: '引擎没起来' }, b: said('乙说的') })
    expect(now()).toEqual({ kind: 'done', added: 1, spoke: true, failed: 1, lost: [] })
    page.dispatchEvent(new Event('click'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(now().kind).toBe('done')
    await start()
    await answer({ a: said('甲说的'), b: said('乙说的') })
    expect(captions()).toHaveLength(2)
    expect(now()).toMatchObject({ added: 1, failed: 0 })
  })
  it('原文件已经不在的另说：几段都数上，带得到第一段', async () => {
    load('here', 'gone', 'broken', 'gone')
    world.gone = ['gone']
    await start()
    const failed: ListenResult = { state: 'failed', reason: '打不开' }
    await answer({ here: said('在的'), gone: failed })
    await answer({ broken: failed })
    expect(now()).toMatchObject({ added: 1, failed: 1, lost: ['gone'] })
    expect(lostClips(['gone']).map((clip) => clip.startFrame)).toEqual([2000, 6000])
  })
  it('一句没加的两种原因分得开', async () => {
    load('a')
    await start()
    await answer({ a: silent })
    expect(now()).toMatchObject({ added: 0, spoke: false })
    stopAutoCaptions()
    await start()
    await answer({ a: said('甲说的') })
    await start()
    await answer({ a: said('甲说的') })
    expect(now()).toMatchObject({ added: 0, spoke: true })
  })
})
