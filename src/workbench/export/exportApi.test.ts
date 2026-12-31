import { classifyExportFailure } from '../../../electron/shared/observability/exportFailure'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { exportFailureStands, exportTimelineToMp4, isExportCancelledError, readExportFailure, type ExportTimelineToMp4Options } from './exportApi'
import { TimelineMediaError } from './timelineMedia'
import i18n from '../../i18n'
import { buildRenderManifestRequest } from './renderManifest'

vi.mock('./renderManifest', async (importOriginal) => {
  const real = await importOriginal<typeof import('./renderManifest')>()
  return { ...real, buildRenderManifestRequest: vi.fn(real.buildRenderManifestRequest) }
})

const film = { absolutePath: '/tmp/out.mp4', relativePath: 'exports/out.mp4', size: 4 }
const refused = (channel: string, thrown: string) => new Error(`Error invoking remote method 'nomi:exports:${channel}': ${thrown}`)

function makeTimeline(clip?: Partial<TimelineClip>): TimelineState {
  return {
    version: 1, fps: 30, scale: 1, playheadFrame: 0, textClips: [],
    tracks: clip ? [{ id: 'videoTrack', type: 'visual', label: '视频轨', clips: [{
      id: 'c1', type: 'video', sourceNodeId: 'n1', label: '雨夜', startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0, ...clip,
    }] }] : [],
  }
}

type JobEvent = { jobId: string; snapshot: { status?: string; progress: { ratio: number; stage: string; message: string } } }

/** 桌面桥：默认开得了任务、拿得到成片。 */
function desktop(more: Record<string, unknown> = {}, importRemoteUrl?: () => Promise<unknown>) {
  const listeners = new Set<(event: JobEvent) => void>()
  const exports = {
    startJob: vi.fn().mockResolvedValue({ jobId: 'job-1' }),
    waitForResult: vi.fn().mockResolvedValue(film),
    cancel: vi.fn().mockResolvedValue({ ok: true }),
    onEvent: vi.fn((listener: (event: JobEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }),
    ...more,
  }
  const track = vi.fn().mockResolvedValue({ queued: true })
  vi.stubGlobal('window', { nomiDesktop: { exports, telemetry: { track }, assets: { importRemoteUrl: vi.fn(importRemoteUrl) } } })
  return { exports, track, listeners, emit: (event: JobEvent) => { for (const listener of listeners) listener(event) } }
}

const run = (more: Partial<ExportTimelineToMp4Options> = {}) => exportTimelineToMp4({
  generationNodes: [], projectId: 'project-1', timeline: makeTimeline(), aspectRatio: '16:9', ...more,
})
const outcome = (pending: Promise<unknown>) => pending.then(() => null, (error: unknown) => error)
/** 失败时说的那句；now 不给就是片子没动过。 */
const said = (error: unknown, exported = makeTimeline({}), now = exported) => readExportFailure(error, exported, now).sentence

describe('exportTimelineToMp4', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('开任务、等结局、交成片：中间不录屏、不传文件，也不取消', async () => {
    const { exports, track, listeners } = desktop()
    const onJobStarted = vi.fn()

    await expect(run({ onJobStarted })).resolves.toEqual(film)

    expect(onJobStarted).toHaveBeenCalledExactlyOnceWith({ jobId: 'job-1' })
    expect(exports.waitForResult).toHaveBeenCalledExactlyOnceWith('job-1')
    expect(exports.cancel).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)
    expect(track).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ props: expect.objectContaining({ format: 'mp4', result: 'success' }) }))
  })

  it('清单带着每个素材的地址和类型；有没有声音由主进程查了再定', async () => {
    const { exports } = desktop()
    const url = 'nomi-local://project-1/assets/clip.webm'

    await run({ timeline: makeTimeline({ url }) })

    const { manifest } = exports.startJob.mock.calls[0][0]
    expect(manifest.timeline.tracks).toHaveLength(1)
    expect(manifest.assets.n1).toMatchObject({ id: 'n1', kind: 'video', url })
    expect(manifest.profile).toMatchObject({ container: 'mp4', audioCodec: 'none', audioMode: 'mute' })
  })

  it('resolves old ComfyUI providerUrl clips to local assets before starting the desktop export job', async () => {
    const { exports } = desktop()
    const providerUrl = 'http://192.168.10.2:8188/view?filename=ComfyUI_00025_.mp4&subfolder=video&type=output'
    const url = 'nomi-local://asset/project-1/assets/generated/video.mp4'

    await run({
      timeline: makeTimeline({ url: providerUrl }),
      generationNodes: [{
        id: 'n1', kind: 'video', title: 'clip', position: { x: 0, y: 0 }, status: 'idle',
        result: { id: 'result-1', type: 'video', url, providerUrl, createdAt: 1 },
      }],
    })

    expect(exports.startJob.mock.calls[0][0].manifest.assets.n1.url).toBe(url)
  })

  it('只报自己这个任务的进度，结束后不再听', async () => {
    const onProgress = vi.fn()
    const { emit, listeners } = desktop({ waitForResult: vi.fn(async () => {
      emit({ jobId: 'job-1', snapshot: { progress: { ratio: 0.91, stage: 'encoding', message: 'Encoding MP4' } } })
      emit({ jobId: 'other-job', snapshot: { progress: { ratio: 0.5, stage: 'encoding', message: 'Wrong job' } } })
      return film
    }) })

    await run({ onProgress })

    expect(onProgress).toHaveBeenCalledWith({ status: 'converting', ratio: 0.91 })
    expect(onProgress).not.toHaveBeenCalledWith({ status: 'converting', ratio: 0.5 })
    expect(listeners.size).toBe(0)
  })

  it('builds the manifest once for one MP4 export', async () => {
    desktop()
    vi.mocked(buildRenderManifestRequest).mockClear()
    await run({ timeline: makeTimeline({ url: 'nomi-local://asset/p/a.mp4' }) })
    expect(buildRenderManifestRequest).toHaveBeenCalledTimes(1)
  })

  it('classifies export failures into closed failureReason enums and never leaks paths', async () => {
    expect(classifyExportFailure(new Error('ENOENT: no such file /Users/me/shot.mp4'))).toEqual({ class: 'user', code: 'export.media' })
    expect(classifyExportFailure(Object.assign(new Error('read failed'), { code: 'asset_unreadable' }))).toEqual({ class: 'user', code: 'export.media' })
    expect(classifyExportFailure(new Error('ENOSPC: no space left on device'))).toEqual({ class: 'user', code: 'export.filesystem' })
    expect(classifyExportFailure(new Error('ffmpeg filtergraph exited with code 1'))).toEqual({ class: 'ours', code: 'export.encoding' })
    expect(classifyExportFailure(new Error('unexpected internal state'))).toEqual({ class: 'unknown', code: 'export.unknown' })
    expect(isExportCancelledError(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe(true)

    const rendering = desktop({ waitForResult: vi.fn().mockRejectedValue(new Error('ffmpeg filtergraph failed on /Users/me/secret.mp4')) })
    await expect(run()).rejects.toThrow()
    expect(rendering.track.mock.calls).toMatchObject([[{ eventName: 'export.completed', props: { format: 'mp4', result: 'failure', class: 'ours', code: 'export.encoding' } }]])
    expect(JSON.stringify(rendering.track.mock.calls)).not.toContain('/Users/me/secret.mp4')

    const starting = desktop({ startJob: vi.fn().mockRejectedValue(new Error('EACCES: permission denied')) })
    await expect(run()).rejects.toThrow('EACCES: permission denied')
    expect(starting.exports.cancel).not.toHaveBeenCalled()
    expect(starting.track.mock.calls).toMatchObject([[{ props: { result: 'failure', class: 'user', code: 'export.filesystem' } }]])
  })

  it('渲染中取消：只取消一次，记成取消，马上能再导一次', async () => {
    let stop!: (reason: unknown) => void
    const { exports, track } = desktop({
      startJob: vi.fn().mockResolvedValueOnce({ jobId: 'job-1' }).mockResolvedValueOnce({ jobId: 'job-2' }),
      waitForResult: vi.fn((jobId: string) => jobId === 'job-1' ? new Promise((_resolve, reject) => { stop = reject }) : Promise.resolve(film)),
      cancel: vi.fn(async () => { stop(refused('wait', 'ExportCancelledError: Export cancelled')); return { ok: true } }),
    })
    const controller = new AbortController()
    const first = outcome(run({ signal: controller.signal }))
    await vi.waitFor(() => expect(exports.waitForResult).toHaveBeenCalledWith('job-1'))
    controller.abort()

    expect(isExportCancelledError(await first)).toBe(true)
    expect(exports.cancel).toHaveBeenCalledExactlyOnceWith('job-1')
    await expect(run()).resolves.toEqual(film)
    expect(track.mock.calls.map(([event]) => event.props.result)).toEqual(['cancel', 'success'])
  })

  it('在任务中心或由 Agent 取消，也记成取消，不记成失败', async () => {
    const { exports, track } = desktop({ waitForResult: vi.fn().mockRejectedValue(refused('wait', 'ExportCancelledError: Export cancelled')) })

    expect(isExportCancelledError(await outcome(run()))).toBe(true)

    expect(exports.cancel).not.toHaveBeenCalled()
    expect(track.mock.calls).toMatchObject([[{ props: { result: 'cancel' } }]])
  })

  it('任务还在开的时候就取消：任务一开出来立刻取消掉，不留它在后台渲染', async () => {
    let opened!: (job: { jobId: string }) => void
    const { exports } = desktop({ startJob: vi.fn(() => new Promise((resolve) => { opened = resolve })) })
    const controller = new AbortController()
    const pending = outcome(run({ signal: controller.signal }))
    await vi.waitFor(() => expect(exports.startJob).toHaveBeenCalled())
    controller.abort()
    const { preparationId } = exports.startJob.mock.calls[0][0]
    expect(exports.cancel).toHaveBeenCalledExactlyOnceWith(preparationId)
    opened({ jobId: preparationId })

    expect(isExportCancelledError(await pending)).toBe(true)
    expect(exports.cancel).toHaveBeenCalledExactlyOnceWith(preparationId)
    expect(exports.waitForResult).not.toHaveBeenCalled()
  })

  it('主进程写好的整句（开始前就做不出来，或渲染到一半失败）原样给创作者；别的失败不冒充', () => {
    for (const channel of ['start-job', 'wait']) expect(said(refused(channel, 'ExportClipError: 0:03 处的「a.mp4」读不出来'))).toBe('0:03 处的「a.mp4」读不出来')
    expect(said(refused('wait', 'ExportFailedError: 磁盘空间不够'))).toBe('磁盘空间不够')
    expect(said(refused('wait', 'Error: disk full'))).toBeNull()
  })

  it('导出途中时间轴改过：点了名的句子换成再导一次；磁盘满、别的失败照说', () => {
    const again = i18n.t('runtime.export.timelineChanged')
    const change = [makeTimeline({}), makeTimeline({ endFrame: 20 })] as const
    expect(said(refused('wait', 'ExportClipError: 0:03 处的「a.mp4」读不出来'), ...change)).toBe(again)
    expect(said(new TimelineMediaError('「雨夜」的视频链接已失效'), ...change)).toBe(again)
    expect(said(refused('wait', 'ExportFailedError: 磁盘空间不够'), ...change)).toBe('磁盘空间不够')
    expect(said(refused('wait', 'Error: disk full'), ...change)).toBeNull()
  })

  it('说过的那句跟着说它时的时间轴走：再改就不算数，撤销回去还算；片子不在眼前时照点名', () => {
    const [exported, now] = [makeTimeline({}), makeTimeline({ endFrame: 20 })]
    const failure = readExportFailure(refused('wait', 'ExportClipError: 0:03 处的「a.mp4」读不出来'), exported, now)
    expect([now, makeTimeline({ endFrame: 20 }), exported].map((timeline) => exportFailureStands(failure, timeline))).toEqual([true, true, false])
    expect(readExportFailure(refused('wait', 'ExportClipError: 0:03 处的「a.mp4」读不出来'), exported, undefined)).toEqual({ sentence: '0:03 处的「a.mp4」读不出来', timeline: exported })
  })

  // 2026-12-23 实测的坏结果：片段还是网页链接时，成片没声音、比时间轴长 1.25 秒，却报「已导出」。
  describe('片段还挂在网页链接上', () => {
    const web = 'https://cdn.test/a.mp4'
    const timeline = makeTimeline({ url: web })

    it('存的时候磁盘满了、时间轴也刚改过：说磁盘满，不说再导一次', async () => {
      desktop({}, async () => ({ ok: false, failure: { code: 'capability_execution_failed', reason: 'no-disk-space' } }))
      const error = await exportTimelineToMp4({ projectId: 'p-full', timeline, aspectRatio: '16:9', generationNodes: [] }).catch((caught: unknown) => caught)
      expect(said(error, timeline, makeTimeline({}))).toBe((error as Error).message)
    })

    it('能存下来就替创作者存好，清单里只有本机地址', async () => {
      const local = 'nomi-local://asset/p/assets/generated/a.mp4'
      const { exports } = desktop({}, async () => ({ ok: true, asset: { id: 'a1', data: { url: local } } }))
      await exportTimelineToMp4({ projectId: 'p-saved', timeline, aspectRatio: '16:9', generationNodes: [] })
      const { manifest } = exports.startJob.mock.calls[0][0]
      expect(manifest.assets.n1.url).toBe(local)
      // 三个入口（预览、剪辑卡、Agent）都走这里：主进程点名用的叫法跟着清单走。
      expect(manifest.clipNames).toEqual({ c1: '0:00 处的「雨夜」' })
    })

    it('存不下来就不开任务，错误是点名的那句话，按素材问题记', async () => {
      const { exports, track } = desktop({}, async () => ({ ok: false, failure: { code: 'capability_execution_failed', reason: 'link-expired' } }))
      const error = await exportTimelineToMp4({ projectId: 'p-dead', timeline, aspectRatio: '16:9', generationNodes: [] }).catch((caught: unknown) => caught)
      expect(said(error)).toContain('雨夜')
      expect(exports.startJob).not.toHaveBeenCalled()
      expect(track).toHaveBeenCalledWith(expect.objectContaining({ props: expect.objectContaining({ result: 'failure', ...classifyExportFailure({ code: 'clip_unavailable' }) }) }))
    })

    it('没走存素材这一步的时间轴搭不了清单（类型检查判：下面那行不报错，typecheck 就红）', async () => {
      const { createTimelineExportManifest } = await import('./exportApi')
      // @ts-expect-error 只收 saveTimelineMedia 给出的时间轴
      const bypass = () => createTimelineExportManifest({ projectId: 'p', aspectRatio: '16:9', timeline })
      expect(bypass).toBeTypeOf('function')
    })

    it('存的时候取消，不再往下导出，记成取消', async () => {
      const { exports, track } = desktop({}, () => new Promise(() => undefined))
      const controller = new AbortController()
      const pending = exportTimelineToMp4({ projectId: 'p-cancel', timeline, aspectRatio: '16:9', generationNodes: [], signal: controller.signal }).catch((caught: unknown) => caught)
      controller.abort()
      expect(isExportCancelledError(await pending)).toBe(true)
      expect(exports.startJob).not.toHaveBeenCalled()
      expect(track).toHaveBeenCalledWith(expect.objectContaining({ props: expect.objectContaining({ result: 'cancel' }) }))
    })
  })
})
