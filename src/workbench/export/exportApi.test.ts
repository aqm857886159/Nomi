import { classifyExportFailure } from '../../../electron/shared/observability/exportFailure'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TimelineState } from '../timeline/timelineTypes'

const exportTimelineToWebmMock = vi.fn()
const downloadTimelineBlobMock = vi.fn()

type ExportProgressEvent = {
  jobId: string
  snapshot: {
    progress: { ratio: number; stage: string; message: string }
  }
}

vi.mock('./timelineFrameCanvas', () => ({
  createTimelineExportFilename: vi.fn(() => 'fallback.webm'),
  downloadTimelineBlob: downloadTimelineBlobMock,
  exportTimelineToWebm: exportTimelineToWebmMock,
}))

function makeTimeline(): TimelineState {
  return {
    version: 1,
    fps: 30,
    scale: 1,
    playheadFrame: 0,
    tracks: [],
    textClips: [],
  }
}

describe('exportTimelineToMp4', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true }))) // 本机素材都在
  })

  it('cancels the desktop export job when temp input upload fails after chunks were written and keeps WebM fallback', async () => {
    const startJob = vi.fn().mockResolvedValue({ jobId: 'job-1' })
    const writeTempInput = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, size: 1024 * 1024 })
      .mockRejectedValueOnce(new Error('disk full'))
    const finishTempInput = vi.fn()
    const cancel = vi.fn().mockResolvedValue({ ok: true })
    const webmBlob = new Blob([new Uint8Array(1024 * 1024 + 1)], { type: 'video/webm' })
    exportTimelineToWebmMock.mockResolvedValue(webmBlob)

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: {
          startJob,
          writeTempInput,
          finishTempInput,
          cancel,
        },
      },
    })

    const { exportTimelineToMp4 } = await import('./exportApi')

    await expect(
      exportTimelineToMp4({
        generationNodes: [],
        projectId: 'project-1',
        timeline: makeTimeline(),
        aspectRatio: '16:9',
      }),
    ).rejects.toThrow('已自动下载 WebM 备用文件：fallback.webm')

    expect(writeTempInput).toHaveBeenCalledTimes(2)
    expect(cancel).toHaveBeenCalledWith('job-1')
    expect(downloadTimelineBlobMock).toHaveBeenCalledWith(webmBlob, 'fallback.webm')
    expect(finishTempInput).not.toHaveBeenCalled()
  })

  it('filtergraph backend: skips WebM recording/upload and finishes directly from source', async () => {
    const startJob = vi.fn().mockResolvedValue({ jobId: 'job-1', backend: 'filtergraph' })
    const writeTempInput = vi.fn()
    const finishTempInput = vi.fn().mockResolvedValue({
      absolutePath: '/tmp/out.mp4',
      relativePath: 'exports/out.mp4',
      size: 4,
    })

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: { startJob, writeTempInput, finishTempInput },
      },
    })

    const { exportTimelineToMp4 } = await import('./exportApi')

    const onJobStarted = vi.fn()
    await expect(
      exportTimelineToMp4({ generationNodes: [], projectId: 'project-1', timeline: makeTimeline(), aspectRatio: '16:9', onJobStarted }),
    ).resolves.toEqual({ absolutePath: '/tmp/out.mp4', relativePath: 'exports/out.mp4', size: 4 })

    // 主路径不录 WebM、不上传分块
    expect(exportTimelineToWebmMock).not.toHaveBeenCalled()
    expect(writeTempInput).not.toHaveBeenCalled()
    expect(finishTempInput).toHaveBeenCalledWith({ jobId: 'job-1' })
    expect(onJobStarted).toHaveBeenCalledWith({ jobId: 'job-1', backend: 'filtergraph' })
  })

  it('does not cancel the desktop export job after finishTempInput succeeds', async () => {
    const startJob = vi.fn().mockResolvedValue({ jobId: 'job-1' })
    const writeTempInput = vi.fn().mockResolvedValue({ ok: true, size: 4 })
    const finishTempInput = vi.fn().mockResolvedValue({
      absolutePath: '/tmp/out.mp4',
      relativePath: 'exports/out.mp4',
      size: 4,
    })
    const cancel = vi.fn()
    exportTimelineToWebmMock.mockResolvedValue(new Blob([new Uint8Array(4)], { type: 'video/webm' }))

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: {
          startJob,
          writeTempInput,
          finishTempInput,
          cancel,
        },
      },
    })

    const { exportTimelineToMp4 } = await import('./exportApi')

    await expect(
      exportTimelineToMp4({
        generationNodes: [],
        projectId: 'project-1',
        timeline: makeTimeline(),
        aspectRatio: '16:9',
      }),
    ).resolves.toEqual({
      absolutePath: '/tmp/out.mp4',
      relativePath: 'exports/out.mp4',
      size: 4,
    })

    expect(cancel).not.toHaveBeenCalled()
    expect(downloadTimelineBlobMock).not.toHaveBeenCalled()
  })

  it('starts the desktop job with a muted no-audio P0 default manifest profile', async () => {
    const startJob = vi.fn().mockResolvedValue({ jobId: 'job-1' })
    const writeTempInput = vi.fn().mockResolvedValue({ ok: true, size: 4 })
    const finishTempInput = vi.fn().mockResolvedValue({
      absolutePath: '/tmp/out.mp4',
      relativePath: 'exports/out.mp4',
      size: 4,
    })
    exportTimelineToWebmMock.mockResolvedValue(new Blob([new Uint8Array(4)], { type: 'video/webm' }))

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: {
          startJob,
          writeTempInput,
          finishTempInput,
        },
      },
    })

    const { exportTimelineToMp4 } = await import('./exportApi')

    await exportTimelineToMp4({
      generationNodes: [],
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
    })

    expect(startJob).toHaveBeenCalledWith(expect.objectContaining({
      manifest: expect.objectContaining({
        profile: expect.objectContaining({
          audioCodec: 'none',
          audioMode: 'mute',
        }),
      }),
    }))
  })

  it('starts the desktop job with the renderer manifest snapshot before WebM upload', async () => {
    const startJob = vi.fn().mockResolvedValue({ jobId: 'job-1' })
    const writeTempInput = vi.fn().mockResolvedValue({ ok: true, size: 4 })
    const finishTempInput = vi.fn().mockResolvedValue({
      absolutePath: '/tmp/out.mp4',
      relativePath: 'exports/out.mp4',
      size: 4,
    })
    exportTimelineToWebmMock.mockResolvedValue(new Blob([new Uint8Array(4)], { type: 'video/webm' }))
    const timeline: TimelineState = {
      ...makeTimeline(),
      tracks: [
        {
          id: 'videoTrack',
          type: 'visual',
          label: '视频轨',
          clips: [
            {
              id: 'clip-1',
              type: 'video',
              sourceNodeId: 'asset-1',
              label: 'clip',
              startFrame: 0,
              endFrame: 30,
              frameCount: 30,
              offsetStartFrame: 0,
              offsetEndFrame: 30,
              url: 'nomi-local://project-1/assets/clip.webm',
            },
          ],
        },
      ],
    }

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: {
          startJob,
          writeTempInput,
          finishTempInput,
        },
      },
    })

    const { exportTimelineToMp4 } = await import('./exportApi')

    await exportTimelineToMp4({ generationNodes: [], projectId: 'project-1', timeline, aspectRatio: '16:9' })

    const payload = startJob.mock.calls[0][0]
    expect(payload.manifest.timeline.tracks).toHaveLength(1)
    expect(payload.manifest.assets['asset-1']).toMatchObject({
      id: 'asset-1',
      kind: 'video',
      url: 'nomi-local://project-1/assets/clip.webm',
    })
    expect(payload.manifest.diagnostics.warnings.join('\n')).toMatch(/unsupported tracks|timeline model/i)
  })

  it('resolves old ComfyUI providerUrl clips to local assets before starting the desktop export job', async () => {
    const startJob = vi.fn().mockResolvedValue({ jobId: 'job-1', backend: 'filtergraph' })
    const finishTempInput = vi.fn().mockResolvedValue({
      absolutePath: '/tmp/out.mp4',
      relativePath: 'exports/out.mp4',
      size: 4,
    })
    const providerUrl = 'http://192.168.10.2:8188/view?filename=ComfyUI_00025_.mp4&subfolder=video&type=output'
    const localUrl = 'nomi-local://asset/project-1/assets/generated/video.mp4'
    const timeline: TimelineState = {
      ...makeTimeline(),
      tracks: [
        {
          id: 'videoTrack',
          type: 'visual',
          label: '视频轨',
          clips: [
            {
              id: 'clip-1',
              type: 'video',
              sourceNodeId: 'node-1',
              label: 'clip',
              startFrame: 0,
              endFrame: 30,
              frameCount: 30,
              offsetStartFrame: 0,
              offsetEndFrame: 0,
              url: providerUrl,
            },
          ],
        },
      ],
    }

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: {
          startJob,
          writeTempInput: vi.fn(),
          finishTempInput,
        },
      },
    })

    const { exportTimelineToMp4 } = await import('./exportApi')

    await exportTimelineToMp4({
      projectId: 'project-1',
      timeline,
      aspectRatio: '16:9',
      generationNodes: [
        {
          id: 'node-1',
          kind: 'video',
          title: 'clip',
          position: { x: 0, y: 0 },
          status: 'idle',
          result: { id: 'result-1', type: 'video', url: localUrl, providerUrl, createdAt: 1 },
        },
      ],
    })

    const payload = startJob.mock.calls[0][0]
    expect(payload.manifest.assets['node-1'].url).toBe(localUrl)
    expect(payload.manifest.assets['node-1'].url).not.toBe(providerUrl)
  })

  it('subscribes to matching job progress events and unsubscribes after export completes', async () => {
    const startJob = vi.fn().mockResolvedValue({ jobId: 'job-1' })
    const writeTempInput = vi.fn().mockResolvedValue({ ok: true, size: 4 })
    const unsubscribe = vi.fn()
    let listener: ((event: ExportProgressEvent) => void) | null = null
    const onEvent = vi.fn((callback: (event: ExportProgressEvent) => void) => {
      listener = callback
      return unsubscribe
    })
    const finishTempInput = vi.fn().mockImplementation(async () => {
      listener?.({
        jobId: 'job-1',
        snapshot: {
          progress: { ratio: 0.91, stage: 'encoding', message: 'Encoding MP4' },
        },
      })
      listener?.({
        jobId: 'other-job',
        snapshot: {
          progress: { ratio: 0.5, stage: 'encoding', message: 'Wrong job' },
        },
      })
      return { absolutePath: '/tmp/out.mp4', relativePath: 'exports/out.mp4', size: 4 }
    })
    const onProgress = vi.fn()
    exportTimelineToWebmMock.mockResolvedValue(new Blob([new Uint8Array(4)], { type: 'video/webm' }))

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: {
          startJob,
          writeTempInput,
          finishTempInput,
          onEvent,
        },
      },
    })

    const { exportTimelineToMp4 } = await import('./exportApi')

    await exportTimelineToMp4({ generationNodes: [], projectId: 'project-1', timeline: makeTimeline(), aspectRatio: '16:9', onProgress })

    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onProgress).toHaveBeenCalledWith({ status: 'converting', ratio: 0.91 })
    expect(onProgress).not.toHaveBeenCalledWith({ status: 'converting', ratio: 0.5 })
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('classifies export failures into closed failureReason enums and never leaks paths', async () => {
    const { exportTimelineToMp4, isExportCancelledError } = await import('./exportApi')

    expect(classifyExportFailure(new Error('ENOENT: no such file /Users/me/shot.mp4'))).toEqual({ class: 'user', code: 'export.media' })
    expect(classifyExportFailure(Object.assign(new Error('read failed'), { code: 'asset_unreadable' }))).toEqual({ class: 'user', code: 'export.media' })
    expect(classifyExportFailure(new Error('ENOSPC: no space left on device'))).toEqual({ class: 'user', code: 'export.filesystem' })
    expect(classifyExportFailure(new Error('ffmpeg filtergraph exited with code 1'))).toEqual({ class: 'ours', code: 'export.encoding' })
    expect(classifyExportFailure(new Error('unexpected internal state'))).toEqual({ class: 'unknown', code: 'export.unknown' })
    expect(isExportCancelledError(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe(true)

    const tracked: unknown[] = []
    vi.stubGlobal('window', {
      nomiDesktop: {
        telemetry: {
          track: (payload: unknown) => { tracked.push(payload); return Promise.resolve({ queued: true }) },
        },
        exports: {
          startJob: vi.fn().mockResolvedValue({ jobId: 'job-err', backend: 'filtergraph' }),
          writeTempInput: vi.fn(),
          finishTempInput: vi.fn().mockRejectedValue(new Error('ffmpeg filtergraph failed on /Users/me/secret.mp4')),
          cancel: vi.fn().mockResolvedValue({ ok: true }),
        },
      },
    })

    await expect(
      exportTimelineToMp4({ generationNodes: [], projectId: 'project-1', timeline: makeTimeline(), aspectRatio: '16:9' }),
    ).rejects.toThrow()

    expect(tracked).toHaveLength(1)
    expect(tracked[0]).toMatchObject({
      eventName: 'export.completed',
      props: { format: 'mp4', result: 'failure', class: 'ours', code: 'export.encoding' },
    })
    expect(JSON.stringify(tracked)).not.toContain('/Users/me/secret.mp4')

    const startJobTracked: unknown[] = []
    const cancelSpy = vi.fn()
    vi.stubGlobal('window', {
      nomiDesktop: {
        telemetry: {
          track: (payload: unknown) => { startJobTracked.push(payload); return Promise.resolve({ queued: true }) },
        },
        exports: {
          startJob: vi.fn().mockRejectedValue(new Error('EACCES: permission denied')),
          writeTempInput: vi.fn(),
          finishTempInput: vi.fn(),
          cancel: cancelSpy,
        },
      },
    })

    await expect(
      exportTimelineToMp4({ generationNodes: [], projectId: 'project-1', timeline: makeTimeline(), aspectRatio: '16:9' }),
    ).rejects.toThrow('EACCES: permission denied')

    expect(cancelSpy).not.toHaveBeenCalled()
    expect(startJobTracked).toEqual([
      expect.objectContaining({
        eventName: 'export.completed',
        props: expect.objectContaining({ format: 'mp4', result: 'failure', class: 'user', code: 'export.filesystem' }),
      }),
    ])
  })

  it('filtergraph backend: aborts in-flight finishTempInput via desktop.exports.cancel, tracks cancel telemetry, and allows immediate re-export', async () => {
    let runCount = 0
    const startJob = vi.fn().mockImplementation(async () => {
      runCount += 1
      return { jobId: `job-${runCount}`, backend: 'filtergraph' as const }
    })
    const writeTempInput = vi.fn()
    let rejectFirstFinish!: (reason: unknown) => void
    const finishTempInput = vi.fn().mockImplementation(({ jobId }: { jobId: string }) => {
      if (jobId === 'job-1') {
        return new Promise((_resolve, reject) => {
          rejectFirstFinish = reject
        })
      }
      return Promise.resolve({
        absolutePath: '/out/second.mp4',
        relativePath: 'exports/second.mp4',
        size: 128,
      })
    })
    const cancel = vi.fn().mockImplementation(async (jobId: string) => {
      if (jobId === 'job-1') {
        rejectFirstFinish(new Error("Error invoking remote method 'nomi:exports:finish-temp-input': ExportCancelledError: Export cancelled"))
      }
      return { ok: true }
    })
    const track = vi.fn().mockResolvedValue({ queued: true })

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: { startJob, writeTempInput, finishTempInput, cancel },
        telemetry: { track },
      },
    })

    const { exportTimelineToMp4, isExportCancelledError } = await import('./exportApi')
    const controller = new AbortController()
    const firstExport = exportTimelineToMp4({
      generationNodes: [],
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
      signal: controller.signal,
    })

    await vi.waitFor(() => expect(finishTempInput).toHaveBeenCalledWith({ jobId: 'job-1' }))
    controller.abort()

    const firstError = await firstExport.then(() => null, (err: unknown) => err)
    expect(isExportCancelledError(firstError)).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledWith('job-1')
    expect(downloadTimelineBlobMock).not.toHaveBeenCalled()
    expect(track).toHaveBeenCalledWith(expect.objectContaining({
      eventName: 'export.completed',
      props: expect.objectContaining({ format: 'mp4', result: 'cancel' }),
    }))
    expect(track).not.toHaveBeenCalledWith(expect.objectContaining({
      props: expect.objectContaining({ result: 'failure' }),
    }))

    // Immediate second export after cancellation succeeds cleanly without cross-run interference
    const secondResult = await exportTimelineToMp4({
      generationNodes: [],
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
    })
    expect(secondResult).toEqual({
      absolutePath: '/out/second.mp4',
      relativePath: 'exports/second.mp4',
      size: 128,
    })
    expect(track).toHaveBeenLastCalledWith(expect.objectContaining({
      eventName: 'export.completed',
      props: expect.objectContaining({ format: 'mp4', result: 'success' }),
    }))
  })

  it('webm backend: aborts recording or chunk upload cleanly without downloading partial WebM fallback or tracking failure', async () => {
    const startJob = vi.fn()
      .mockResolvedValueOnce({ jobId: 'job-rec', backend: 'webm' })
      .mockResolvedValueOnce({ jobId: 'job-upload', backend: 'webm' })
    const cancel = vi.fn().mockResolvedValue({ ok: true })
    const track = vi.fn().mockResolvedValue({ queued: true })

    // Case 1: aborted mid-recording inside exportTimelineToWebm
    exportTimelineToWebmMock.mockImplementationOnce(({ signal }: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => {
        const err = new Error('Export cancelled')
        err.name = 'ExportCancelledError'
        reject(err)
      }, { once: true })
    }))

    // Case 2: aborted mid-chunk upload after webmBlob already exists
    const controllerUpload = new AbortController()
    const multiChunkBlob = new Blob([new Uint8Array(1024 * 1024 + 32)], { type: 'video/webm' })
    exportTimelineToWebmMock.mockResolvedValueOnce(multiChunkBlob)
    const writeTempInput = vi.fn().mockImplementation(async () => {
      controllerUpload.abort()
      return { ok: true, size: 1024 * 1024 }
    })
    const finishTempInput = vi.fn()

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: { startJob, writeTempInput, finishTempInput, cancel },
        telemetry: { track },
      },
    })

    const { exportTimelineToMp4, isExportCancelledError } = await import('./exportApi')

    const controllerRec = new AbortController()
    const recPromise = exportTimelineToMp4({
      generationNodes: [],
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
      signal: controllerRec.signal,
    })
    await vi.waitFor(() => expect(exportTimelineToWebmMock).toHaveBeenCalledTimes(1))
    controllerRec.abort()
    const recErr = await recPromise.then(() => null, (err: unknown) => err)
    expect(isExportCancelledError(recErr)).toBe(true)

    const uploadErr = await exportTimelineToMp4({
      generationNodes: [],
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
      signal: controllerUpload.signal,
    }).then(() => null, (err: unknown) => err)
    expect(isExportCancelledError(uploadErr)).toBe(true)

    expect(cancel).toHaveBeenCalledWith('job-rec')
    expect(cancel).toHaveBeenCalledWith('job-upload')
    expect(finishTempInput).not.toHaveBeenCalled()
    expect(downloadTimelineBlobMock).not.toHaveBeenCalled()
    expect(track).toHaveBeenCalledTimes(2)
    for (const call of track.mock.calls) {
      expect(call[0]).toMatchObject({
        eventName: 'export.completed',
        props: { format: 'mp4', result: 'cancel' },
      })
    }
  })

  it('treats external job cancellation (Task Center / Agent cancel_job) and pre-job abort as cancelled rather than failure', async () => {
    let listener: ((event: ExportProgressEvent & { snapshot: { status?: string; cancelled?: boolean; progress: { ratio: number; stage: string; message: string } } }) => void) | null = null
    let resolveStartJob!: (value: { jobId: string; backend: 'filtergraph' }) => void
    const startJob = vi.fn()
      .mockResolvedValueOnce({ jobId: 'job-ext', backend: 'filtergraph' })
      .mockImplementationOnce(() => new Promise<{ jobId: string; backend: 'filtergraph' }>((resolve) => {
        resolveStartJob = resolve
      }))
    const onEvent = vi.fn((cb: typeof listener) => {
      listener = cb
      return () => { listener = null }
    })
    const finishTempInput = vi.fn().mockImplementation(async () => {
      listener?.({
        jobId: 'job-ext',
        snapshot: {
          status: 'cancelled',
          cancelled: true,
          progress: { ratio: 0.4, stage: 'encoding', message: 'Cancelled' },
        },
      })
      throw new Error("Error invoking remote method 'nomi:exports:finish-temp-input': ExportCancelledError: Export cancelled")
    })
    const cancel = vi.fn().mockResolvedValue({ ok: true })
    const track = vi.fn().mockResolvedValue({ queued: true })

    vi.stubGlobal('window', {
      nomiDesktop: {
        exports: { startJob, writeTempInput: vi.fn(), finishTempInput, cancel, onEvent },
        telemetry: { track },
      },
    })

    const { exportTimelineToMp4, isExportCancelledError } = await import('./exportApi')

    // External cancel (no local signal aborted)
    const extErr = await exportTimelineToMp4({
      generationNodes: [],
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
    }).then(() => null, (err: unknown) => err)
    expect(isExportCancelledError(extErr)).toBe(true)

    // Early abort while startJob is still probing in main process -> cancels created job immediately upon resolution
    const earlyController = new AbortController()
    const earlyPromise = exportTimelineToMp4({
      generationNodes: [],
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
      signal: earlyController.signal,
    })
    await vi.waitFor(() => expect(startJob).toHaveBeenCalledTimes(2))
    earlyController.abort()
    resolveStartJob({ jobId: 'job-early', backend: 'filtergraph' })
    const earlyErr = await earlyPromise.then(() => null, (err: unknown) => err)
    expect(isExportCancelledError(earlyErr)).toBe(true)
    expect(cancel).toHaveBeenCalledWith('job-early')
    expect(finishTempInput).toHaveBeenCalledTimes(1)
  })

  // 2026-12-23 实测的坏结果：片段还是网页链接时，成片没声音、比时间轴长 1.25 秒，却报「已导出」。
  describe('片段还挂在网页链接上', () => {
    const web = 'https://cdn.test/a.mp4'
    const timeline: TimelineState = { ...makeTimeline(), tracks: [{ id: 'videoTrack', type: 'visual', label: '视频轨', clips: [{
      id: 'c1', type: 'video', sourceNodeId: 'n1', label: '雨夜', startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0, url: web,
    }] }] }
    const desktop = (importRemoteUrl: () => Promise<unknown>) => {
      const exports = {
        startJob: vi.fn().mockResolvedValue({ jobId: 'job-1', backend: 'filtergraph' }), writeTempInput: vi.fn(), cancel: vi.fn(),
        finishTempInput: vi.fn().mockResolvedValue({ absolutePath: '/out.mp4', relativePath: 'exports/out.mp4', size: 4 }),
      }
      const track = vi.fn().mockResolvedValue({ queued: true })
      vi.stubGlobal('window', { nomiDesktop: { exports, telemetry: { track }, assets: { importRemoteUrl: vi.fn(importRemoteUrl) } } })
      return { exports, track }
    }

    it('能存下来就替创作者存好，清单里只有本机地址', async () => {
      const local = 'nomi-local://asset/p/assets/generated/a.mp4'
      const { exports } = desktop(async () => ({ ok: true, asset: { id: 'a1', data: { url: local } } }))
      const { exportTimelineToMp4 } = await import('./exportApi')
      await exportTimelineToMp4({ projectId: 'p-saved', timeline, aspectRatio: '16:9', generationNodes: [] })
      expect(exports.startJob.mock.calls[0][0].manifest.assets.n1.url).toBe(local)
      expect(exportTimelineToWebmMock).not.toHaveBeenCalled()
    })

    it('存不下来就不开任务，错误是点名的那句话，按素材问题记', async () => {
      const { exports, track } = desktop(async () => ({ ok: false, failure: { code: 'capability_execution_failed', reason: 'link-expired' } }))
      const { exportTimelineToMp4, exportFailureSentence } = await import('./exportApi')
      const error = await exportTimelineToMp4({ projectId: 'p-dead', timeline, aspectRatio: '16:9', generationNodes: [] }).catch((caught: unknown) => caught)
      expect(exportFailureSentence(error)).toContain('雨夜')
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
      const { exports, track } = desktop(() => new Promise(() => undefined))
      const { exportTimelineToMp4, isExportCancelledError } = await import('./exportApi')
      const controller = new AbortController()
      const pending = exportTimelineToMp4({ projectId: 'p-cancel', timeline, aspectRatio: '16:9', generationNodes: [], signal: controller.signal }).catch((caught: unknown) => caught)
      controller.abort()
      expect(isExportCancelledError(await pending)).toBe(true)
      expect(exports.startJob).not.toHaveBeenCalled()
      expect(track).toHaveBeenCalledWith(expect.objectContaining({ props: expect.objectContaining({ result: 'cancel' }) }))
    })

    it('主进程点名读不出的素材，那句话也原样给创作者；别的失败不冒充', async () => {
      const { exportFailureSentence } = await import('./exportApi')
      expect(exportFailureSentence(new Error("Error invoking remote method 'nomi:exports:start-job': ExportAssetProbeError: 读不出素材「a.mp4」"))).toBe('读不出素材「a.mp4」')
      expect(exportFailureSentence(new Error("Error invoking remote method 'nomi:exports:start-job': Error: disk full"))).toBeNull()
    })
  })
})
