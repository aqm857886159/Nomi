import { isPreviewAspectRatio } from '../../preview/previewAspectRatios'
import {
  selectCompositionAspectRatio, selectCompositionQuality, selectCompositionResolution,
  type CompositionResolution, type CompositionQuality,
} from '../composition'
import type { ExportJobSnapshot, ExportJobVerification } from '../../../../electron/export/exportJobManager'
import { EXPORT_STAGES, type ExportStage } from '../../../../electron/export/exportTypes'
import { requireCapabilityProjectId } from '../../capability/capabilityProjectBinding'
import { getDesktopBridge } from '../../../desktop/bridge'
import { exportTimelineToMp4, isExportCancelledError } from '../../export/exportApi'
import { saveTimelineMedia, TimelineMediaError } from '../../export/timelineMedia'
import i18n from '../../../i18n'
import { exportCheckReceipt } from '../../export/exportCopy'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import type { PreviewAspectRatio } from '../../workbenchTypes'
import { normalizeKernelTimeline, timelineRevision } from '../kernel/timelineKernel'
import type { TimelineState } from '../timelineTypes'

/** 写类工具 60 秒没回就算失败（verbDeclaration 的 MODEL_TOOL_WRITE_TIMEOUT_MS_VALUE）：给存素材这么久，剩下的留给开任务。 */
const SAVE_MEDIA_WITHIN_MS = 40_000

type ExportProfileInput = {
  aspectRatio: PreviewAspectRatio
  resolution: CompositionResolution
  quality: CompositionQuality
  outputName?: string
}

export type ExportToolRuntime = {
  readTimeline(): TimelineState
  readGenerationNodes(): Parameters<typeof exportTimelineToMp4>[0]['generationNodes']
  startExport(input: {
    projectId: string
    timeline: TimelineState
    expectedRevision: string
    profile: ExportProfileInput
    /** 只管开任务之前那一段；任务开了归 cancel_job。 */
    signal?: AbortSignal
  }): Promise<{ jobId: string; backend: 'filtergraph' | 'webm' }>
  getJob(jobId: string): Promise<ExportJobSnapshot>
  verifyJob(jobId: string): Promise<ExportJobVerification>
  cancelJob(jobId: string): Promise<{ ok: boolean }>
}

function isActiveStatus(status: ExportJobSnapshot['status']): boolean {
  return status === 'queued' || EXPORT_STAGES.includes(status as ExportStage)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function requiredString(value: unknown, field: string, maxLength: number): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > maxLength) throw new Error(`${field} is required and must be at most ${maxLength} characters`)
  return text
}

function exportProfile(input: Record<string, unknown>, timeline: TimelineState): ExportProfileInput {
  const aspectRatio = isPreviewAspectRatio(input.aspectRatio) ? input.aspectRatio : selectCompositionAspectRatio({ timeline })
  const resolution = input.resolution === '720p' || input.resolution === '1080p'
    ? input.resolution : selectCompositionResolution({ timeline })
  const quality = input.quality === 'small' || input.quality === 'standard' || input.quality === 'high'
    ? input.quality : selectCompositionQuality({ timeline })
  const outputName = typeof input.outputName === 'string' && input.outputName.trim()
    ? input.outputName.trim().slice(0, 120)
    : undefined
  return { aspectRatio, resolution, quality, outputName }
}

/**
 * 导出作业按 projectId 在主进程登记表里寻址——不需要项目正开着。项目只认调用方显式给出的
 * （已校验的 lease，或应用内动作起点签发的项目），缺失即 project_scope_required，不回退 GUI 当前项目。
 */
function scopeProjectId(boundProjectId?: unknown): string {
  return requireCapabilityProjectId(boundProjectId, 'project_scope_required: an active project is required')
}

function failureCategory(snapshot: ExportJobSnapshot): string | null {
  if (snapshot.status === 'cancelled') return 'cancelled'
  if (snapshot.status !== 'failed') return null
  const message = `${snapshot.error?.name ?? ''} ${snapshot.error?.message ?? ''}`.toLowerCase()
  if (message.includes('restart') || message.includes('interrupted')) return 'interrupted'
  if (message.includes('space') || message.includes('disk')) return 'storage'
  if (message.includes('ffmpeg') || message.includes('codec') || message.includes('encode') || message.includes('mux')) return 'render_engine'
  return 'export_failed'
}

function compactJob(snapshot: ExportJobSnapshot): Record<string, unknown> {
  const outputBytes = snapshot.result?.bytes
  const check = snapshot.status === 'succeeded' ? snapshot.result?.selfCheck : undefined
  const receipt = check && exportCheckReceipt(check)
  return {
    jobId: snapshot.id,
    taskRef: { domain: 'export', jobId: snapshot.id },
    status: snapshot.status,
    progress: {
      ratio: Math.max(0, Math.min(1, snapshot.progress.ratio)),
      stage: snapshot.progress.stage,
    },
    cancellable: isActiveStatus(snapshot.status),
    createdAt: snapshot.createdAt,
    updatedAt: snapshot.updatedAt,
    ...(snapshot.completedAt ? { completedAt: snapshot.completedAt } : {}),
    output: {
      available: snapshot.status === 'succeeded' && typeof outputBytes === 'number' && outputBytes > 0,
      ...(check && receipt ? { contentDecoded: check.contentDecoded, summary: receipt.summary } : {}),
      ...(typeof outputBytes === 'number' ? { bytes: outputBytes } : {}),
      ...(typeof snapshot.result?.durationMs === 'number' ? { durationMs: snapshot.result.durationMs } : {}),
    },
    warningCount: (snapshot.manifest.diagnostics?.warnings.length ?? 0) + (receipt?.warningCount ?? 0),
    ...(snapshot.manifestIntegrity ? { manifestIntegrity: snapshot.manifestIntegrity } : {}),
    ...(failureCategory(snapshot) ? { failure: { category: failureCategory(snapshot) } } : {}),
  }
}

async function scopedJob(runtime: ExportToolRuntime, jobId: string, boundProjectId?: unknown): Promise<ExportJobSnapshot> {
  const projectId = scopeProjectId(boundProjectId)
  const snapshot = await runtime.getJob(jobId)
  if (snapshot.projectId !== projectId) throw new Error('export_job_not_found: the job is not available in the active project')
  return snapshot
}

async function defaultStartExport(runtime: Omit<ExportToolRuntime, 'startExport'>, input: Parameters<ExportToolRuntime['startExport']>[0]): Promise<{ jobId: string; backend: 'filtergraph' | 'webm' }> {
  const generationNodes = runtime.readGenerationNodes()
  const timeline = await saveTimelineMedia({ ...input, generationNodes })
  let started = false
  let resolveStarted!: (value: { jobId: string; backend: 'filtergraph' | 'webm' }) => void
  let rejectStarted!: (error: unknown) => void
  const receipt = new Promise<{ jobId: string; backend: 'filtergraph' | 'webm' }>((resolve, reject) => {
    resolveStarted = resolve
    rejectStarted = reject
  })
  const completion = exportTimelineToMp4({
    projectId: input.projectId,
    timeline,
    ...input.profile,
    generationNodes,
    onJobStarted: (job) => {
      started = true
      resolveStarted(job)
    },
  })
  void completion.catch((error) => {
    if (!started) rejectStarted(error)
    // Once the persisted job exists, inspect_export_job owns diagnostics.
  })
  return receipt
}

function defaultRuntime(): ExportToolRuntime {
  const base = {
    readTimeline: () => useWorkbenchStore.getState().timeline,
    readGenerationNodes: () => useGenerationCanvasStore.getState().nodes,
    getJob: async (jobId: string) => {
      const bridge = getDesktopBridge()
      if (!bridge?.exports?.status) throw new Error('export_status_unavailable: desktop export status is unavailable')
      return bridge.exports.status(jobId)
    },
    verifyJob: async (jobId: string) => {
      const bridge = getDesktopBridge()
      if (!bridge?.exports?.verify) throw new Error('export_verify_unavailable: desktop export verification is unavailable')
      return bridge.exports.verify(jobId)
    },
    cancelJob: async (jobId: string) => {
      const bridge = getDesktopBridge()
      if (!bridge?.exports?.cancel) throw new Error('export_cancel_unavailable: desktop export cancellation is unavailable')
      return bridge.exports.cancel(jobId)
    },
  }
  return { ...base, startExport: (input) => defaultStartExport(base, input) }
}

export async function applyExportToolCall(
  toolName: string,
  args: unknown,
  runtime: ExportToolRuntime = defaultRuntime(),
  signal?: AbortSignal,
): Promise<unknown> {
  const input = asRecord(args)
  if (toolName === 'export_timeline') {
    const projectId = scopeProjectId(input.projectId)
    const expectedRevision = requiredString(input.expectedRevision, 'expectedRevision', 64)
    const timeline = normalizeKernelTimeline(runtime.readTimeline())
    const currentRevision = timelineRevision(timeline)
    if (expectedRevision !== currentRevision) {
      return { operation: toolName, accepted: false, code: 'stale_revision', expectedRevision, currentRevision }
    }
    const durationFrames = Math.max(0, ...timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.endFrame)), ...timeline.textClips.map((clip) => clip.endFrame))
    if (durationFrames === 0) return { operation: toolName, accepted: false, code: 'empty_timeline', currentRevision }
    const profile = exportProfile(input, timeline)
    const saveInTime = AbortSignal.timeout(SAVE_MEDIA_WITHIN_MS)
    let started: Awaited<ReturnType<ExportToolRuntime['startExport']>>
    try {
      started = await runtime.startExport({ projectId, timeline, expectedRevision, profile, signal: signal ? AbortSignal.any([signal, saveInTime]) : saveInTime })
    } catch (error) {
      signal?.throwIfAborted()
      const refused = { operation: toolName, accepted: false, currentRevision }
      if (error instanceof TimelineMediaError) return { ...refused, code: 'media_unavailable', message: error.message.slice(0, 4_000) }
      if (isExportCancelledError(error)) return { ...refused, code: 'media_saving', message: i18n.t('runtime.export.media.stillSaving') }
      throw error
    }
    if (signal?.aborted) {
      // 任务刚开就点了停：任务一起停掉，不留半个文件。
      await runtime.cancelJob(started.jobId)
      signal.throwIfAborted()
    }
    return {
      operation: toolName,
      accepted: true,
      jobId: started.jobId,
      taskRef: { domain: 'export', jobId: started.jobId },
      backend: started.backend,
      timelineRevision: currentRevision,
      durationFrames,
      profile: {
        aspectRatio: profile.aspectRatio,
        resolution: profile.resolution,
        quality: profile.quality,
      },
    }
  }

  const jobId = requiredString(input.jobId, 'jobId', 160)
  if (toolName === 'verify_render') {
    // 与 inspect/cancel 同族：作业归属必须先过项目闸，否则一条 lease 能验别的项目的渲染产物。
    await scopedJob(runtime, jobId, input.projectId)
    const { selfCheck, ...verification } = await runtime.verifyJob(jobId)
    return { operation: toolName, ...verification, ...(selfCheck ? exportCheckReceipt(selfCheck) : {}) }
  }
  const snapshot = await scopedJob(runtime, jobId, input.projectId)
  if (toolName === 'inspect_export_job') return { operation: toolName, ...compactJob(snapshot) }
  if (toolName === 'cancel_export_job') {
    if (!isActiveStatus(snapshot.status)) {
      return { operation: toolName, jobId, cancelled: false, status: snapshot.status, code: 'export_not_cancellable' }
    }
    await runtime.cancelJob(jobId)
    return { operation: toolName, jobId, taskRef: { domain: 'export', jobId }, cancelled: true, status: 'cancelled' }
  }
  throw new Error(`unknown export tool ${toolName}`)
}
