import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { loadTimeline } from '../timeline/kernel/timelineSavedForm'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'

const { resetRemoteMediaSavesForTests } = await import('../generationCanvas/runner/resultAssetLocalization')
const { saveTimelineMedia, TimelineMediaError } = await import('./timelineMedia')
const { useWorkbenchStore } = await import('../workbenchStore')
const { default: i18n } = await import('../../i18n')

const clip = (id: string, url: string, partial: Partial<TimelineClip> = {}): TimelineClip => ({
  id, type: 'video', sourceNodeId: `n-${id}`, label: id, startFrame: 0, endFrame: 24, frameCount: 24, offsetStartFrame: 0, offsetEndFrame: 0, url, ...partial,
})
const timelineOf = (...clips: TimelineClip[]): TimelineState => ({
  version: 1, fps: 24, scale: 1, playheadFrame: 0, textClips: [],
  tracks: (['image', 'video', 'audio'] as const).map((type) => ({ id: `${type}Track`, type: type === 'audio' ? 'audio' as const : 'visual' as const, label: type, clips: clips.filter((one) => one.type === type) })),
})
const node = (id: string, url: string, partial: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id: `n-${id}`, kind: 'video', title: id, position: { x: 0, y: 0 }, status: 'success',
  result: { id: `r-${id}`, type: 'video', url, createdAt: 1 }, ...partial,
}) as GenerationCanvasNode
const urls = (timeline: TimelineState) => timeline.tracks.flatMap((track) => track.clips.map((one) => one.url))
const localOf = (url: string) => `nomi-local://asset/p1/assets/generated/${url.split('/').at(-1)}`

describe('导出前把素材存到本机', () => {
  let importRemoteUrl: ReturnType<typeof vi.fn>
  let dead: Record<string, string>
  let gone: Set<string>
  const save = (timeline: TimelineState, generationNodes: GenerationCanvasNode[] = [], more: Partial<Parameters<typeof saveTimelineMedia>[0]> = {}) =>
    saveTimelineMedia({ projectId: 'p1', timeline, generationNodes, ...more })

  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    resetRemoteMediaSavesForTests()
    dead = {}
    gone = new Set()
    importRemoteUrl = vi.fn(async ({ url }: { url: string }) => dead[url]
      ? { ok: false, failure: { code: 'capability_execution_failed', reason: dead[url] } }
      : { ok: true, asset: { id: 'a1', data: { url: localOf(url) } } })
    const missingFiles = async ({ urls }: { urls: string[] }) => urls.filter((url) => gone.has(url))
    vi.stubGlobal('window', { nomiDesktop: { assets: { importRemoteUrl, missingFiles } } })
  })

  it('网页片段存到本机再交出去：只换地址，起止不动（配乐更长也一样）；剪开的两段、两处用同一条地址只下一遍', async () => {
    const progress: number[] = []
    const web = 'https://cdn.test/a.mp4'
    const timeline = timelineOf(clip('a', web), clip('a2', web, { sourceNodeId: 'n-a', startFrame: 24, endFrame: 48 }), clip('song', 'https://cdn.test/b.mp3', { type: 'audio', endFrame: 480, frameCount: 480 }))
    const saved = await save(timeline, [], { onProgress: (ratio) => progress.push(ratio) })
    const withoutUrls = ({ tracks, ...rest }: TimelineState) => ({ ...rest, tracks: tracks.map((track) => ({ ...track, clips: track.clips.map((one) => ({ ...one, url: '' })) })) })
    expect(withoutUrls(saved)).toEqual(withoutUrls(timeline))
    expect(urls(saved)).toEqual([localOf('a.mp4'), localOf('a.mp4'), localOf('b.mp3')])
    expect(importRemoteUrl.mock.calls.map(([request]) => [request.url, request.expectedKind])).toEqual([[web, 'video'], ['https://cdn.test/b.mp3', 'audio']])
    expect(progress).toEqual([0.5, 1])
  })

  it('本机素材一遍都不下，片段原样；片段记着网页链接、节点已经在本机的，也不下', async () => {
    const local = 'nomi-local://asset/p1/assets/a.mp4'
    const timeline = timelineOf(clip('a', local))
    expect(await save(timeline)).toEqual(timeline)
    const web = 'https://cdn.test/a.mp4'
    const stale = node('a', local, { result: { id: 'r', type: 'video', url: local, providerUrl: web, createdAt: 1 } })
    expect(urls(await save(timelineOf(clip('a', web)), [stale]))).toEqual([local])
    expect(importRemoteUrl).not.toHaveBeenCalled()
  })

  it('存不下来就停，一次点名全部：哪几段、为什么、去哪改', async () => {
    dead = { 'https://cdn.test/a.mp4': 'link-expired', 'https://cdn.test/b.mp4': 'link-expired', 'https://cdn.test/s.mp3': 'link-unreachable' }
    gone.add('nomi-local://asset/p1/assets/gone.png')
    const timeline = timelineOf(
      clip('雨夜', 'https://cdn.test/a.mp4'), clip('车站', 'https://cdn.test/b.mp4'), clip('好的', 'https://cdn.test/ok.mp4'),
      clip('配乐', 'https://cdn.test/s.mp3', { type: 'audio' }),
      clip('', 'nomi-local://asset/p1/assets/gone.png', { type: 'image', startFrame: 302 }),
    )
    const nodes = [node('雨夜', 'https://cdn.test/a.mp4'), node('车站', 'https://cdn.test/b.mp4')]
    const error = await save(timeline, nodes).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(TimelineMediaError)
    expect((error as Error).message.split('\n')).toEqual([
      '「0:12 处的片段」的图像文件在本机找不到了，这次没有开始。在时间轴换掉，再来一次。',
      '「雨夜」、「车站」的视频链接已失效，这次没有开始。到画布重新生成或换掉，再来一次。',
      '「配乐」的音频链接现在连不上，这次没有开始。检查网络，再来一次。',
    ])
    await i18n.changeLanguage('en')
    await expect(save(timeline, nodes)).rejects.toThrow("雨夜, 车站: the video link has expired, so this didn't start. Regenerate or replace on the canvas, then try again.")
  })

  it('交出去的片段带着时间轴上看到的名字：节点改过的标题、缩短的长名；没名字的留空', async () => {
    const local = 'nomi-local://asset/p1/assets/a.mp4'
    const timeline = timelineOf(clip('旧名字', local), clip('雨夜街角的长镜头一直慢慢推到窗前第12条', local, { sourceNodeId: '' }), clip('', local))
    const saved = await save(timeline, [node('旧名字', local, { title: '雨夜' })])
    expect(saved.tracks.flatMap((track) => track.clips.map((one) => one.label))).toEqual(['雨夜', '雨夜街角的长镜头一直…窗前第12条', ''])
  })

  it('照提示到画布重新生成：时间轴跟着换成新的，再来一次就走得通', async () => {
    const web = 'https://cdn.test/a.mp4'
    dead = { [web]: 'link-expired' }
    const old = node('雨夜', web)
    useWorkbenchStore.setState({ timeline: loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [clip('雨夜', web)] }] }).timeline })
    await expect(save(useWorkbenchStore.getState().timeline, [old])).rejects.toThrow(i18n.t('runtime.export.media.replaceOnCanvas'))
    const fresh = { id: 'r-new', type: 'video' as const, url: localOf('new.mp4'), createdAt: 2 }
    useWorkbenchStore.getState().reconcileTimelineForUpdatedNodes('n-雨夜', fresh)
    expect(urls(await save(useWorkbenchStore.getState().timeline, [{ ...old, result: fresh, history: [fresh, old.result!] }]))).toEqual([localOf('new.mp4')])
  })

  it('长名字留头留尾，结尾的编号还分得清', async () => {
    const long = '雨夜书店门口她回头看了一眼路灯下的人影然后慢慢推门走进去'
    dead = { 'https://cdn.test/a.mp4': 'link-expired', 'https://cdn.test/b.mp4': 'link-expired' }
    await expect(save(timelineOf(clip(`${long} 1`, 'https://cdn.test/a.mp4'), clip(`${long} 2`, 'https://cdn.test/b.mp4'))))
      .rejects.toThrow('「雨夜书店门口她回头看…门走进去 1」、「雨夜书店门口她回头看…门走进去 2」的视频链接已失效')
  })

  it('没下完就取消：马上停；那一条在后台下完，下次直接用', async () => {
    let finish!: (value: unknown) => void
    importRemoteUrl.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const controller = new AbortController()
    const web = 'https://cdn.test/a.mp4'
    const pending = save(timelineOf(clip('a', web)), [], { signal: controller.signal })
    await vi.waitFor(() => expect(importRemoteUrl).toHaveBeenCalledTimes(1))
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'ExportCancelledError' })
    finish({ ok: true, asset: { id: 'a1', data: { url: localOf(web) } } })
    expect(urls(await save(timelineOf(clip('a', web))))).toEqual([localOf(web)])
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })
})
