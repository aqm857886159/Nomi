import { getDesktopBridge } from '../../desktop/bridge'
import type { DesktopMp4ExportResult } from '../../desktop/bridge'
import { ExportCancelledError, isExportCancelledError, isExportSentence } from '../../../electron/shared/contracts/exportTypes'
import type { NomiProblemIdentity } from '../../../electron/shared/observability/errorTaxonomy'
import { classifyExportFailure } from '../../../electron/shared/observability/exportFailure'
import type { TelemetryResult } from '../../../electron/shared/contracts/telemetry'
import i18n from '../../i18n'
import { sameTimelineContent } from '../timeline/timelineCommit'
import type { TimelineState } from '../timeline/timelineTypes'
import type { PreviewAspectRatio } from '../workbenchTypes'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { ExportableManifest, ExportQuality, RendererRenderManifestRequest } from './exportTypes'
import { buildRenderManifestRequest } from './renderManifest'
import { renderTextOverlays } from './textOverlayPng'
import { saveTimelineMedia, TimelineMediaError, type LocalTimeline } from './timelineMedia'
import { resolveTimelinePlaybackUrls, useSavedLinks } from '../timeline/timelinePlaybackUrl'
import { readStructuredIpcFailure } from '../../../electron/shared/contracts/ipcInvokeFailure'
import { logRendererWarn } from '../../desktop/rendererLog'

export { isExportCancelledError }

export type ExportTimelineToMp4Options = {
  timeline: TimelineState
  /** 创作者看着的那份时间轴，点名时的秒数按它报。只导出其中一段时才要给：那一段自己总是从 0 秒开始。 */
  shownIn?: TimelineState
  aspectRatio: PreviewAspectRatio
  /** 导出归属的项目：调用方在导出动作起点签发后显式传入；缺失即报错，不回退当前项目。 */
  projectId: string
  outputName?: string
  resolution?: '720p' | '1080p'
  quality?: ExportQuality
  /** 必填：片段地址要按来源节点的现状解析，漏传会把已经在本机的素材当网页链接再下一遍。 */
  generationNodes: readonly GenerationCanvasNode[]
  signal?: AbortSignal
  onProgress?: (progress: { status: ExportProgressStatus; ratio: number }) => void
  /** Fired only after the main process has created and persisted the export job. */
  onJobStarted?: (job: { jobId: string }) => void
}

/**
 * 导出进度的**唯一** owner（语义词表 canonical owner）。UI 侧要表达 idle/error 时，
 * 从这里 derive 再并上那两个局部标志，不许另写一份四态联合。
 */
export type ExportProgressStatus = 'preparing' | 'converting' | 'done'

type TimelineManifestOptions = Pick<
  ExportTimelineToMp4Options,
  'aspectRatio' | 'projectId' | 'resolution' | 'quality'
>

function manifestRequestOptions<T extends TimelineState>(options: TimelineManifestOptions & { timeline: T }) {
  const projectId = String(options.projectId || '').trim()
  if (!projectId) throw new Error(i18n.t('runtime.export.missingProjectId'))
  return {
    projectId,
    timeline: options.timeline,
    aspectRatio: options.aspectRatio,
    resolution: options.resolution || '1080p',
    quality: options.quality || 'standard',
    preset: 'publish' as const,
  }
}

/** 时间轴 → 成片清单（不含字幕 PNG），给「去剪映」：按地址现状解析、不下载；不带「素材都在本机」的凭证，交不给成片导出。 */
export function createTimelineRenderPlan(
  options: TimelineManifestOptions & { timeline: TimelineState; generationNodes: readonly GenerationCanvasNode[] },
): { projectId: string; timeline: TimelineState; manifest: RendererRenderManifestRequest } {
  const timeline = resolveTimelinePlaybackUrls(options.timeline, options.generationNodes, useSavedLinks.getState().local)
  const request = manifestRequestOptions({ ...options, timeline })
  return { projectId: request.projectId, timeline, manifest: buildRenderManifestRequest(request) }
}

export function createTimelineExportManifest(
  options: TimelineManifestOptions & { timeline: LocalTimeline },
): { projectId: string; timeline: LocalTimeline; manifest: ExportableManifest } {
  const request = manifestRequestOptions(options)
  const { projectId, timeline } = request
  const manifest = buildRenderManifestRequest(request)
  manifest.textOverlays = renderTextOverlays(timeline, manifest.profile.width, manifest.profile.height)
  if (!timeline.textClips?.some((clip) => clip.style === 'caption' && clip.text.trim())) {
    manifest.diagnostics.warnings.push('Timeline has no subtitles.')
  }
  return { projectId, timeline, manifest }
}

/** 手动导出和制作任务在同一处准备素材与清单。 */
export async function prepareTimelineExport(options: ExportTimelineToMp4Options) {
  const timeline = await saveTimelineMedia({
    ...options,
    onProgress: (ratio) => options.onProgress?.({ status: 'preparing', ratio: ratio * 0.1 }),
  })
  return createTimelineExportManifest({ ...options, timeline })
}

/** 一次没导出来。sentence 是写好的一整句（哪一段、为什么、怎么办），没有就是 null；timeline 是说这句时时间轴的样子。 */
export type ExportFailure = { readonly sentence: string | null; readonly timeline: TimelineState }

/**
 * 失败的是哪一段、那一段现在还在不在：预览、剪辑节点、Agent 都只问这里。
 * exported 是点导出那一刻的时间轴，now 是现在的；片子已经不在眼前（切了项目、节点删了）给 undefined，当没人改过。
 * 改过的话，点了名的那几句指着的可能已经不是那一段，换成「再导出一次」；磁盘满、组件缺失这些和哪一段无关的，照常说原因。
 */
export function readExportFailure(error: unknown, exported: TimelineState, now: TimelineState | undefined): ExportFailure {
  const timeline = now ?? exported
  const failure = readStructuredIpcFailure(error)
  const named = error instanceof TimelineMediaError ? !error.diskFull : failure?.name === 'ExportClipError'
  if (named && !sameTimelineContent(timeline, exported)) return { sentence: i18n.t('runtime.export.timelineChanged'), timeline }
  if (error instanceof TimelineMediaError) return { sentence: error.message, timeline }
  return { sentence: isExportSentence(failure) ? failure.message : null, timeline }
}

/** 说过的那句还算不算数：时间轴又改了就收掉，撤销回去还算。 */
export const exportFailureStands = (failure: ExportFailure, timeline: TimelineState): boolean => sameTimelineContent(failure.timeline, timeline)

export async function exportTimelineToMp4(options: ExportTimelineToMp4Options): Promise<DesktopMp4ExportResult> {
  const desktop = getDesktopBridge()
  if (!desktop?.exports?.startJob || !desktop.exports.waitForResult) {
    throw new Error(i18n.t('runtime.export.mp4RequiresDesktop'))
  }
  if (options.signal?.aborted) {
    throw new ExportCancelledError()
  }
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const trackExport = (result: TelemetryResult, problem?: NomiProblemIdentity): void => {
    const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const elapsed = endedAt - startedAt
    void desktop.telemetry?.track({
      eventName: 'export.completed',
      props: {
        format: 'mp4',
        durationBucket: elapsed < 1000 ? '<1s' : elapsed <= 5000 ? '1-5s' : '>5s',
        result,
        ...problem,
      },
    })
  }
  let jobId: string | null = null
  let cancelling: Promise<unknown> | null = null
  let unsubscribe: (() => void) | undefined

  const cancelRemoteJob = (): void => {
    if (jobId === null) return
    cancelling ??= desktop.exports.cancel(jobId).catch((cancelError: unknown) => {
      logRendererWarn('export-cancel-failed', undefined, cancelError)
    })
  }

  try {
    const { projectId, manifest } = await prepareTimelineExport(options)
    jobId = (await desktop.exports.startJob({ projectId, outputName: options.outputName, manifest })).jobId
    options.signal?.addEventListener('abort', cancelRemoteJob, { once: true })
    options.signal?.throwIfAborted()
    options.onJobStarted?.({ jobId })
    unsubscribe = desktop.exports.onEvent?.((event) => {
      if (event.jobId !== jobId || event.snapshot.status === 'cancelled') return
      const { stage, ratio } = event.snapshot.progress
      const status = stage === 'succeeded' ? 'done' : stage === 'encoding' || stage === 'muxing' || stage === 'finalizing' ? 'converting' : 'preparing'
      options.onProgress?.({ status, ratio: Math.max(0, Math.min(1, ratio)) })
    })
    options.onProgress?.({ status: 'converting', ratio: 0.12 })
    const result = await desktop.exports.waitForResult(jobId)
    options.onProgress?.({ status: 'done', ratio: 1 })
    trackExport('success')
    return result
  } catch (error) {
    if (options.signal?.aborted || isExportCancelledError(error)) {
      if (options.signal?.aborted) cancelRemoteJob()
      await cancelling
      trackExport('cancel')
      throw new ExportCancelledError()
    }
    trackExport('failure', classifyExportFailure(error))
    throw error
  } finally {
    options.signal?.removeEventListener('abort', cancelRemoteJob)
    unsubscribe?.()
  }
}
