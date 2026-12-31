// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { filmSheetRequestSchema, noPicture, type FilmSheetReply, type FilmSheetRequest } from '../../../../electron/shared/agentCapabilities/filmSheet'
import type { RendererRenderManifestRequest } from '../../export/exportTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { loadTimeline } from '../kernel/timelineSavedForm'
import { useSavedLinks } from '../timelinePlaybackUrl'
import * as timelineCapabilityTarget from './timelineCapabilityTarget'
import { readTimelineSurface } from './timelineFilm'

const filmSheet = vi.fn<(request: FilmSheetRequest) => Promise<FilmSheetReply>>()
const cancelFilmSheet = vi.fn(async () => undefined)
const written: string[] = []

const draw = async ({ cells }: FilmSheetRequest): Promise<FilmSheetReply> => ({
  findings: [{ clipId: 'v', startFrame: 0, endFrame: 90, verdict: 'usable' }],
  picture: { given: true, width: 768, height: 432, cells, image: { type: 'image', mimeType: 'image/jpeg', data: '/9j/2Q==' } },
})
const read = (range: { startFrame?: number; endFrame?: number } = {}, signal = new AbortController().signal) =>
  readTimelineSurface({ input: { operation: 'preview_timeline', ...range }, projectId: 'p', signal })
const asked = () => filmSheet.mock.calls[0][0]

const film = (shots: Array<[string, number, number]>, captions: Array<[string, number, number]> = [], fps = 30) => loadTimeline({
  fps,
  tracks: [{ id: 'videoTrack', type: 'video', clips: shots.map(([id, startFrame, endFrame]) => ({
    id, type: 'video', sourceNodeId: 'n', startFrame, endFrame, label: id,
    frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0, url: 'https://example.com/video.mp4',
  })) }],
  textClips: captions.map(([id, startFrame, endFrame]) => ({ id, text: id, style: 'caption', startFrame, endFrame })),
}).timeline

describe('看成片：渲染层备料', () => {
  beforeEach(() => {
    filmSheet.mockReset().mockImplementation(draw)
    cancelFilmSheet.mockClear()
    written.length = 0
    vi.stubGlobal('nomiDesktop', { exports: { filmSheet, cancelFilmSheet } })
    const context = new Proxy({}, { get: (_target, key) => key === 'measureText' ? (text: string) => ({ width: text.length * 10 }) : (text: string) => { if (key === 'fillText') written.push(text) }, set: () => true })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'], { type: 'image/png' })))
    useGenerationCanvasStore.setState({ nodes: [{
      id: 'n', kind: 'video', title: 'Video', position: { x: 0, y: 0 }, status: 'idle',
      result: { id: 'r', type: 'video', providerUrl: 'https://example.com/video.mp4', url: 'nomi-local://asset/p/assets/v.mp4', createdAt: 1 },
    }] })
    useWorkbenchStore.setState({ timeline: film([['a', 0, 60], ['v', 60, 90]], [['early', 0, 20], ['late', 70, 90], ['between', 21, 22]]) })
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('不给范围就是整片：6 到 12 格，每段的最后一帧都在里面', async () => {
    const result = await read()
    expect(result).toMatchObject({ operation: 'preview_timeline', projectId: 'p', fps: 30, startFrame: 0, endFrame: 90, captionsChecked: 3, findingsOmitted: 0 })
    const request = asked()
    expect(filmSheetRequestSchema.safeParse(request).success).toBe(true)
    expect(request.cells.length).toBeGreaterThanOrEqual(6)
    expect(request.cells).toEqual(expect.arrayContaining([{ frame: 59, clipId: 'a' }, { frame: 89, clipId: 'v' }]))
  })

  it('成片检查随片段身份给镜号，空隙只给时间', async () => {
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: nodes.map(node => ({ ...node, shotIndex: 8, meta: { productionShotId: 'video' } })) }))
    filmSheet.mockImplementationOnce(async (request) => ({ ...await draw(request), findings: [
      { clipId: 'v', startFrame: 60, endFrame: 90, verdict: 'usable' },
      { startFrame: 0, endFrame: 30, verdict: 'unchecked' },
    ] }))
    const result = await read()
    expect(result.findings).toEqual([
      { clipId: 'v', startFrame: 60, endFrame: 90, time: '0:02.00-0:03.00', shot: '镜 08', verdict: 'usable' },
      { startFrame: 0, endFrame: 30, time: '0:00.00-0:01.00', verdict: 'unchecked' },
    ])
  })

  it('创作者问的是第几秒：每格帧号后面、每行结果里都写着几分几秒，不让模型自己换算', async () => {
    useWorkbenchStore.setState({ timeline: film([['b', 0, 288], ['c', 312, 1800]], [], 24) })
    filmSheet.mockImplementationOnce(async (request) => ({ ...await draw(request), findings: [{ startFrame: 288, endFrame: 312, verdict: 'broken', why: 'no picture for 1.0s' }] }))
    const { findings } = await read({ startFrame: 276, endFrame: 324 }) as { findings: unknown }
    expect(findings).toEqual([{ startFrame: 288, endFrame: 312, time: '0:12.00-0:13.00', verdict: 'broken', why: 'no picture for 1.0s' }])
    // 空隙前的最后一帧还有画面：四舍五入成 0:12.0 就和「0:12 起没画面」打架。
    expect(written).toEqual(expect.arrayContaining(['frame 287 · 0:11.96', 'frame 299 · 0:12.46', 'frame 311 · 0:12.96']))
    expect(written).toHaveLength(asked().cells.length)
    await read({ startFrame: 1700, endFrame: 1800 })
    expect(written.at(-1)).toBe('frame 1799 · 1:14.96')
  })

  it('还没量完的那句话原样交给 Agent；量完了就没有这一项', async () => {
    filmSheet.mockImplementationOnce(async (request) => ({ ...await draw(request), unfinished: 'Clips not fully measured yet: 1.' }))
    await expect(read()).resolves.toMatchObject({ unfinished: 'Clips not fully measured yet: 1.' })
    await expect(read({ startFrame: 0, endFrame: 60 })).resolves.not.toHaveProperty('unfinished')
  })

  it('和导出同一份清单：放的是存到本机的那一份，不是网页链接', async () => {
    await read()
    const manifest = asked().manifest as RendererRenderManifestRequest
    expect(Object.values(manifest.assets)[0].url).toBe('nomi-local://asset/p/assets/v.mp4')
    // 来源节点只剩网页链接、已经替他存过的，也看存好的那份，和预览同一个地址。
    const web = { id: 'r', type: 'video' as const, url: 'https://example.com/video.mp4', createdAt: 1 }
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: nodes.map((node) => ({ ...node, result: web })) }))
    useSavedLinks.setState({ local: new Map([['https://example.com/video.mp4', { url: 'nomi-local://asset/p/assets/saved.mp4' }]]) })
    await read()
    useSavedLinks.setState({ local: new Map() })
    expect(Object.values((filmSheet.mock.calls[1][0].manifest as RendererRenderManifestRequest).assets)[0].url).toBe('nomi-local://asset/p/assets/saved.mp4')
    expect(manifest).toMatchObject({ projectId: 'p', timeline: { durationFrames: 90 }, profile: { width: 1920, height: 1080, fps: 30 } })
  })

  it('字幕：图只画露面的，框一条不落', async () => {
    await read()
    const { manifest, textBoxes } = asked()
    expect((manifest as RendererRenderManifestRequest).textOverlays?.map((overlay) => overlay.id)).toEqual(['early', 'late'])
    expect(textBoxes.map((box) => box.clipId)).toEqual(['early', 'between', 'late'])
    expect(textBoxes[0].box.width).toBeGreaterThan(0)
  })

  it('范围超出片尾就看到片尾；整截都在片尾之后，看片尾同样长的一截；时间轴是空的，说清下一步，不去画', async () => {
    await expect(read({ startFrame: 60, endFrame: 900 })).resolves.toMatchObject({ startFrame: 60, endFrame: 90, captionsChecked: 1 })
    expect(asked().cells.every((cell) => cell.frame >= 60 && cell.frame < 90)).toBe(true)
    await expect(read({ startFrame: 900, endFrame: 930 })).resolves.toMatchObject({ startFrame: 60, endFrame: 90, picture: { given: true } })
    await expect(read({ startFrame: 90, endFrame: 900 })).resolves.toMatchObject({ startFrame: 0, endFrame: 90, picture: { given: true } })
    filmSheet.mockClear()
    useWorkbenchStore.setState({ timeline: film([]) })
    await expect(read()).resolves.toMatchObject({ picture: noPicture('The timeline is empty: put clips on it first.') })
    expect(filmSheet).not.toHaveBeenCalled()
  })

  it('看的途中时间轴变了，不拿旧画面当新的；取消会叫停主进程', async () => {
    filmSheet.mockImplementationOnce(async (request) => { useWorkbenchStore.setState({ timeline: film([['a', 0, 60], ['v', 60, 90]], [], 60) }); return draw(request) })
    await expect(read()).rejects.toMatchObject({ code: 'capability_target_stale' })
    const abort = new AbortController()
    filmSheet.mockImplementationOnce(async (request) => { abort.abort(); return draw(request) })
    await expect(read({}, abort.signal)).rejects.toMatchObject({ code: 'capability_cancelled' })
    expect(cancelFilmSheet).toHaveBeenCalledWith(filmSheet.mock.calls[1][0].requestId)
    await expect(read({}, abort.signal)).rejects.toMatchObject({ code: 'capability_cancelled' })
    expect(filmSheet).toHaveBeenCalledTimes(2)
  })

  it('propose_edit_plan 交给 previewTimelineEditPlan，带齐 projectId 和 signal', async () => {
    const expected = { operation: 'propose_edit_plan', ok: true }
    const preview = vi.spyOn(timelineCapabilityTarget, 'previewTimelineEditPlan').mockResolvedValue(expected as never)
    const input = { operation: 'propose_edit_plan' as const, planId: 'plan-1', baseRevision: 'rev-1', summary: 'test', operations: [] }
    const abort = new AbortController()
    await expect(readTimelineSurface({ input, projectId: 'p-1', signal: abort.signal })).resolves.toBe(expected)
    expect(preview).toHaveBeenCalledTimes(1)
    expect(preview).toHaveBeenCalledWith(input, { projectId: 'p-1', signal: abort.signal })
  })
})
