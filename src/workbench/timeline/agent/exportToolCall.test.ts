import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { notifications, notificationsStore } from '@mantine/notifications'
import { exportWriteResultSchema, projectExportReadResult } from '../../../../electron/shared/agentCapabilities/exportCapabilities'
import { ExportCancelledError } from '../../../../electron/shared/contracts/exportTypes'
import { TimelineMediaError } from '../../export/timelineMedia'
import i18n from '../../../i18n'
import { enTimelinePreview, zhTimelinePreview } from '../../../i18n/locales/timelinePreview'
import { reportPreviewExportSuccess } from '../../preview/previewExportFeedback'
import { buildExportJobTaskRows, exportJobTaskLabels } from '../../taskCenter/exportJobTaskCenter'
import { TaskRow } from '../../taskCenter/TaskCenterRow'
import { describe, expect, it, vi } from 'vitest'
import type { ExportJobSnapshot, ExportJobVerification } from '../../../../electron/export/exportJobManager'
import { createDefaultTimeline, loadTimeline } from '../kernel/timelineSavedForm'
import { timelineRevision } from '../kernel/timelineKernel'
import { applyExportToolCall, type ExportToolRuntime } from './exportToolCall'

const timeline = () => loadTimeline({
  tracks: [{ id: 'videoTrack', type: 'video', clips: [{ id: 'clip-1', type: 'video', sourceNodeId: 'node-1', label: 'Clip', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }] }],
}).timeline

function job(overrides: Partial<ExportJobSnapshot> = {}): ExportJobSnapshot {
  return {
    id: 'job-1', projectId: 'project-1', projectIdentity: null, projectDir: 'C:/private/project', jobDir: 'C:/private/job',
    manifest: { version: 1, projectId: 'project-1', createdAt: '2026-08-28T00:00:00.000Z',
      timeline: { fps: 30, durationFrames: 60, range: { startFrame: 0, endFrame: 60 }, tracks: [] },
      profile: { preset: 'publish', container: 'mp4', quality: 'standard', width: 1920, height: 1080, fps: 30, videoCodec: 'h264', pixelFormat: 'yuv420p', audioCodec: 'none', audioMode: 'mute' }, assets: {},
      execution: { backend: 'filtergraph' } },
    manifestIntegrity: 'canonical',
    status: 'encoding', progress: { ratio: 0.5, stage: 'encoding', message: 'Encoding MP4' }, cancelled: false,
    createdAt: '2026-08-28T00:00:00.000Z', updatedAt: '2026-08-28T00:00:01.000Z',
    ...overrides,
  }
}

function runtime(overrides: Partial<ExportToolRuntime> = {}): ExportToolRuntime {
  const state = timeline()
  return {
    readTimeline: () => state,
    readGenerationNodes: () => [],
    startExport: vi.fn(async () => ({ jobId: 'job-1' })),
    getJob: vi.fn(async () => job()),
    verifyJob: vi.fn(async (): Promise<ExportJobVerification> => ({
      jobId: 'job-1', verified: false, verificationLevel: 'export_job_output' as const, contentDecoded: false as const,
      status: 'encoding', manifestIntegrity: 'canonical' as const, code: 'export_encoding',
    })),
    cancelJob: vi.fn(async () => ({ ok: true })),
    ...overrides,
  }
}

describe('project-scoped export Agent tools', () => {
  it('starts the existing export pipeline only for the exact timeline revision', async () => {
    const deps = runtime()
    const current = deps.readTimeline()
    const result = await applyExportToolCall('export_timeline', {
      projectId: 'project-1', expectedRevision: timelineRevision(current), aspectRatio: '9:16', resolution: '720p', quality: 'high', outputName: 'vertical-cut',
    }, deps)
    expect(result).toMatchObject({ accepted: true, jobId: 'job-1', durationFrames: 60,
      profile: { aspectRatio: '9:16', resolution: '720p', quality: 'high' } })
    expect(deps.startExport).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1', profile: expect.objectContaining({ outputName: 'vertical-cut' }) }))
  })

  it('uses the composition at the requested revision for both export and receipt', async () => {
    const current = timeline()
    current.aspect = '4:5'
    current.aspectAuthority = 'explicit'
    current.quality = 'high'
    current.resolution = '720p'
    const deps = runtime({ readTimeline: () => current })
    const result = await applyExportToolCall('export_timeline', {
      projectId: 'project-1', expectedRevision: timelineRevision(current),
    }, deps)
    const profile = { aspectRatio: '4:5', quality: 'high', resolution: '720p' }
    expect(deps.startExport).toHaveBeenCalledWith(expect.objectContaining({ profile: expect.objectContaining(profile) }))
    expect(result).toMatchObject({ accepted: true, profile })
  })

  // 2026-09-06 根因回归（docs/fixes/2026-09-06-mcp-lease-project-binding.root-cause.json）：
  // 导出作业按 projectId 在主进程登记表里寻址，跟「Nomi 里正开着哪个项目」无关。调用必须带
  // 显式 projectId（lease 或动作起点签发的项目）；没带就 project_scope_required，绝不回退读 GUI 当前项目。
  it('addresses export jobs by the verified lease project, not by what the GUI has open', async () => {
    const noProjectOpen = runtime()
    await expect(applyExportToolCall('inspect_export_job', { jobId: 'job-1' }, noProjectOpen))
      .rejects.toThrow('project_scope_required')
    await expect(applyExportToolCall('inspect_export_job', { jobId: 'job-1', projectId: 'project-1' }, noProjectOpen))
      .resolves.toMatchObject({ operation: 'inspect_export_job', jobId: 'job-1', status: 'encoding' })
    await expect(applyExportToolCall('cancel_export_job', { jobId: 'job-1', projectId: 'project-1' }, noProjectOpen))
      .resolves.toMatchObject({ cancelled: true })

    const started = runtime()
    await expect(applyExportToolCall('export_timeline', {
      projectId: 'project-1', expectedRevision: timelineRevision(started.readTimeline()),
    }, started)).resolves.toMatchObject({ accepted: true, jobId: 'job-1' })
    expect(started.startExport).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1' }))
  })

  it('scopes verify_render to the same project boundary as inspect and cancel', async () => {
    const foreign = runtime({ getJob: vi.fn(async () => job({ projectId: 'project-2' })) })
    await expect(applyExportToolCall('verify_render', { jobId: 'job-1', projectId: 'project-1' }, foreign))
      .rejects.toThrow('export_job_not_found')
    expect(foreign.verifyJob).not.toHaveBeenCalled()
  })

  it('rejects stale and empty timelines before creating an export job', async () => {
    const deps = runtime()
    await expect(applyExportToolCall('export_timeline', { projectId: 'project-1', expectedRevision: 'stale' }, deps)).resolves.toMatchObject({ accepted: false, code: 'stale_revision' })
    expect(deps.startExport).not.toHaveBeenCalled()
    const empty = createDefaultTimeline()
    const emptyRuntime = runtime({ readTimeline: () => empty })
    await expect(applyExportToolCall('export_timeline', { projectId: 'project-1', expectedRevision: timelineRevision(empty) }, emptyRuntime)).resolves.toMatchObject({ accepted: false, code: 'empty_timeline' })
  })

  it('素材存不到本机：不开任务，把点名的那句话交给 Agent；还没存完也不说成开始了', async () => {
    const args = { projectId: 'project-1', expectedRevision: timelineRevision(runtime().readTimeline()) }
    const named = runtime({ startExport: vi.fn(async () => { throw new TimelineMediaError('「镜 03」的视频链接已失效') }) })
    const refused = await applyExportToolCall('export_timeline', args, named)
    expect(refused).toMatchObject({ accepted: false, code: 'media_unavailable', message: '「镜 03」的视频链接已失效' })
    expect(exportWriteResultSchema.safeParse(refused).success).toBe(true)
    // 存素材那几十秒里创作者把那段删了：和界面说同一句，不让 Agent 去修一段已经不在的。
    let now = named.readTimeline()
    const changed = runtime({ readTimeline: () => now, startExport: vi.fn(async () => { now = createDefaultTimeline(); throw new TimelineMediaError('「镜 03」的视频链接已失效') }) })
    await expect(applyExportToolCall('export_timeline', args, changed)).resolves.toMatchObject({ accepted: false, message: i18n.t('runtime.export.timelineChanged') })
    const slow = runtime({ startExport: vi.fn(async () => { throw new ExportCancelledError() }) })
    const saving = await applyExportToolCall('export_timeline', args, slow)
    expect(saving).toMatchObject({ accepted: false, code: 'media_saving' })
    expect(exportWriteResultSchema.safeParse(saving).success).toBe(true)
  })

  it('主进程说做不出来：开始前给点名的整句；开始后从任务里读到同一种整句，老记录里的原话不外传', async () => {
    const sentence = '视频没有导出：0:03 处的「a.mp4」读不出来'
    const deps = runtime({ startExport: vi.fn(async () => { throw new Error(`Error invoking remote method 'nomi:exports:start-job': ExportClipError: ${sentence}`) }) })
    const refused = await applyExportToolCall('export_timeline', { projectId: 'project-1', expectedRevision: timelineRevision(deps.readTimeline()) }, deps)
    expect(refused).toMatchObject({ accepted: false, code: 'cannot_export', message: sentence })
    expect(exportWriteResultSchema.safeParse(refused).success).toBe(true)

    const read = async (error: ExportJobSnapshot['error']) => projectExportReadResult(await applyExportToolCall(
      'inspect_export_job', { jobId: 'job-1', projectId: 'project-1' }, runtime({ getJob: vi.fn(async () => job({ status: 'failed', error })) }),
    ), 'inspect_export_job')
    await expect(read({ name: 'ExportFailedError', code: 'render_failed', message: '导出失败，时间轴没有变' })).resolves.toMatchObject({ failure: { category: 'render_engine', message: '导出失败，时间轴没有变' } })
    await expect(read({ name: 'ExportClipError', code: 'asset_unreadable', message: sentence })).resolves.toMatchObject({ failure: { message: sentence } })
    await expect(read({ name: 'ExportFailedError', code: 'interrupted', message: '上次没有导完' })).resolves.toMatchObject({ failure: { category: 'interrupted', message: '上次没有导完' } })
    const old = await read({ name: 'Error', message: 'ffmpeg failed on C:/private/a.mp4' })
    expect(old).toMatchObject({ failure: { category: 'render_engine' } })
    expect(JSON.stringify(old)).not.toContain('private')
  })

  it('Agent 这一轮被取消：存素材跟着停，按取消报，不说成「过一会儿再导」', async () => {
    const turn = new AbortController()
    const deps = runtime({ startExport: vi.fn(({ signal }) => new Promise<never>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new ExportCancelledError()))
    })) })
    const pending = applyExportToolCall('export_timeline', { projectId: 'project-1', expectedRevision: timelineRevision(deps.readTimeline()) }, deps, turn.signal)
    turn.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('任务刚开就点了停：任务一起停掉，不说成已经开始', async () => {
    const turn = new AbortController()
    const deps = runtime({ startExport: vi.fn(async () => { turn.abort(); return { jobId: 'job-1' } }) })
    await expect(applyExportToolCall('export_timeline', { projectId: 'project-1', expectedRevision: timelineRevision(deps.readTimeline()) }, deps, turn.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(deps.cancelJob).toHaveBeenCalledWith('job-1')
  })

  it('returns a path-free status receipt with useful progress diagnostics', async () => {
    const deps = runtime({ getJob: vi.fn(async () => job({ manifest: { ...job().manifest, diagnostics: { warnings: ['fallback'] } } })) })
    const result = await applyExportToolCall('inspect_export_job', { jobId: 'job-1', projectId: 'project-1' }, deps)
    expect(result).toMatchObject({ jobId: 'job-1', status: 'encoding', cancellable: true, warningCount: 1, progress: { ratio: 0.5, stage: 'encoding' } })
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('projectDir')
    expect(serialized).not.toContain('jobDir')
    expect(serialized).not.toContain('C:/private')
    // manifestIntegrity is an intentional status summary; the raw manifest object
    // (its "manifest" key with timeline/profile/asset internals) must not leak.
    expect(serialized).not.toContain('"manifest"')
    expect(result).not.toHaveProperty('manifest')
  })

  it('binds inspection and cancellation to the active project', async () => {
    const foreign = runtime({ getJob: vi.fn(async () => job({ projectId: 'project-2' })) })
    await expect(applyExportToolCall('inspect_export_job', { jobId: 'job-1', projectId: 'project-1' }, foreign)).rejects.toThrow('export_job_not_found')
    expect(foreign.cancelJob).not.toHaveBeenCalled()

    const deps = runtime()
    await expect(applyExportToolCall('cancel_export_job', { jobId: 'job-1', projectId: 'project-1' }, deps)).resolves.toEqual({
      operation: 'cancel_export_job', jobId: 'job-1', taskRef: { domain: 'export', jobId: 'job-1' }, cancelled: true, status: 'cancelled',
    })
    expect(deps.cancelJob).toHaveBeenCalledWith('job-1')
  })

  it('does not rewrite terminal jobs when cancellation is requested', async () => {
    const deps = runtime({ getJob: vi.fn(async () => job({ status: 'succeeded', progress: { ratio: 1, stage: 'succeeded', message: 'Succeeded' }, result: { outputPath: 'C:/private/out.mp4', bytes: 1234, durationMs: 2000, execution: { auditManifestDigest: 'a'.repeat(64), input: { kind: 'filtergraph' }, correlationDigest: 'c'.repeat(64) } } })) })
    await expect(applyExportToolCall('cancel_export_job', { jobId: 'job-1', projectId: 'project-1' }, deps)).resolves.toMatchObject({ cancelled: false, code: 'export_not_cancellable', status: 'succeeded' })
    expect(deps.cancelJob).not.toHaveBeenCalled()
  })

  it('preserves byte-only verification for legacy jobs without a decode result', async () => {
    const success = runtime({ verifyJob: vi.fn(async (): Promise<ExportJobVerification> => ({
      jobId: 'job-1', verified: true, verificationLevel: 'export_job_output' as const, contentDecoded: false as const,
      status: 'succeeded', manifestIntegrity: 'canonical' as const, bytes: 4096, durationMs: 2000,
    })) })
    await expect(applyExportToolCall('verify_render', { jobId: 'job-1', projectId: 'project-1' }, success)).resolves.toEqual({
      operation: 'verify_render',
      jobId: 'job-1', verified: true, verificationLevel: 'export_job_output', contentDecoded: false,
      status: 'succeeded', manifestIntegrity: 'canonical', bytes: 4096, durationMs: 2000,
    })
    const failed = runtime({ verifyJob: vi.fn(async (): Promise<ExportJobVerification> => ({
      jobId: 'job-1', verified: false, verificationLevel: 'export_job_output' as const, contentDecoded: false as const,
      status: 'succeeded', manifestIntegrity: 'canonical' as const, code: 'missing_output',
    })) })
    const result = await applyExportToolCall('verify_render', { jobId: 'job-1', projectId: 'project-1' }, failed)
    expect(result).toMatchObject({ verified: false, status: 'succeeded', code: 'missing_output' })
    expect(JSON.stringify(result)).not.toContain('C:/private')
  })
})

describe('export completion facts', () => {
  const good = { contentDecoded: true, width: 90, height: 160, durationSeconds: 1, audioExpected: true, audio: 'present', black: 'none' } as const
  it.each([
    ['zh-CN', good, 'MP4 已导出 · 竖版 90×160，1 秒，有声音，未检测到黑屏', 0],
    ['en', good, 'MP4 exported · Portrait 90×160, 1s, audio present, no black sections detected', 0],
    ['zh-CN', { ...good, audio: 'silent' }, zhTimelinePreview.exportCheck.silent, 1],
    ['en', { ...good, audio: 'none' }, enTimelinePreview.exportCheck.missing, 1],
    ['en', { ...good, black: 'mostly', audio: 'silent' }, 'mostly black', 2],
    ['zh-CN', { ...good, audio: 'silent', audioExpected: false }, '已静音', 0],
    ['en', { ...good, audio: 'none', audioExpected: false }, enTimelinePreview.exportCheck.noTrack, 0],
    ['zh-CN', { contentDecoded: false }, '无法完整解码', 1],
    ['en', { contentDecoded: false }, 'could not decode', 1],
  ] as const)('renders the same %s line for %j in the card, notification and both Agent reads', async (locale, selfCheck, expected, warningCount) => {
    const previous = i18n.language
    await i18n.changeLanguage(locale)
    try {
      const snapshot = job({ status: 'succeeded', result: {
        outputPath: 'C:/private/file.mp4', relativeOutputPath: 'exports/file.mp4', bytes: 100, selfCheck,
        execution: { auditManifestDigest: 'a', input: { kind: 'filtergraph' }, correlationDigest: 'c' },
      } })
      const deps = runtime({
        getJob: async () => snapshot,
        verifyJob: async () => ({ jobId: snapshot.id, verified: selfCheck.contentDecoded, status: 'succeeded',
          manifestIntegrity: 'canonical', verificationLevel: 'export_job_output', contentDecoded: selfCheck.contentDecoded, selfCheck }),
      })
      const input = { jobId: snapshot.id, projectId: snapshot.projectId }
      const [row] = buildExportJobTaskRows([snapshot], exportJobTaskLabels((key) => i18n.t(key)))
      const summary = row.phaseText
      expect(summary).toContain(expected)
      expect(Boolean(row.checkWarning)).toBe(warningCount > 0)
      expect(renderToStaticMarkup(createElement(TaskRow, { row }))).toContain(summary)
      reportPreviewExportSuccess({ projectId: snapshot.projectId, relativePath: 'exports/file.mp4', selfCheck, actionLabel: 'Show file' })
      const toast = notificationsStore.getState().notifications[0].message as ReactElement<{ message: string }>
      expect(toast.props.message).toBe(summary)
      for (const operation of ['inspect_export_job', 'verify_render'] as const) {
        const receipt = projectExportReadResult(await applyExportToolCall(operation, input, deps), operation)
        expect(receipt.warningCount).toBe(warningCount)
        expect(receipt.operation === 'inspect_export_job' ? receipt.output : receipt).toMatchObject({ summary, contentDecoded: selfCheck.contentDecoded })
        expect(JSON.stringify(receipt)).not.toContain('private')
      }
    } finally {
      notifications.clean()
      await i18n.changeLanguage(previous)
    }
  })
})
