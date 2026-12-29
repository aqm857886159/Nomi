import type { ExportJobSnapshot } from '../../../electron/shared/contracts/exportJobManager'
import type { ExportJobStatus } from '../../../electron/shared/contracts/exportTypes'
import { isExportJobTerminalStatus, isExportSentence } from '../../../electron/shared/contracts/exportTypes'
import type { ExportJobTaskCenterProjection, TaskCenterProjection } from './taskCenterProjection'
import type { TFunction } from 'i18next'
import { previewExportStageKey, type PreviewExportState } from '../preview/previewExportRequest'
import type { TranslationKey } from '../../i18n/translationKey'
import { exportCheckReceipt } from '../export/exportCopy'

type Labels = {
  title: string
  failed: string
  missingFile: string
  diskFull: string
  permissionDenied: string
  mediaUnreadable: string
  statuses: Record<ExportJobStatus, string>
}

/** 任务按钮（徽标）和任务面板共用的一份文案表——此前两边各手抄一份。 */
export function exportJobTaskLabels(t: (key: TranslationKey) => string): Labels {
  return {
    title: t('taskCenter.exportJob.title'),
    failed: t('taskCenter.exportJob.failed'),
    missingFile: t('taskCenter.exportJob.missingFile'),
    diskFull: t('taskCenter.exportJob.diskFull'),
    permissionDenied: t('taskCenter.exportJob.permissionDenied'),
    mediaUnreadable: t('taskCenter.exportJob.mediaUnreadable'),
    statuses: {
      queued: t('taskCenter.exportJob.statuses.queued'),
      preparing: t('taskCenter.exportJob.statuses.preparing'),
      planning: t('taskCenter.exportJob.statuses.planning'),
      rendering: t('taskCenter.exportJob.statuses.rendering'),
      encoding: t('taskCenter.exportJob.statuses.encoding'),
      muxing: t('taskCenter.exportJob.statuses.muxing'),
      finalizing: t('taskCenter.exportJob.statuses.finalizing'),
      succeeded: t('taskCenter.exportJob.statuses.succeeded'),
      failed: t('taskCenter.exportJob.statuses.failed'),
      cancelled: t('taskCenter.exportJob.statuses.cancelled'),
    },
  }
}

export function buildExportJobTaskRows(
  jobs: readonly ExportJobSnapshot[],
  labels: Labels,
): ExportJobTaskCenterProjection[] {
  return jobs.map((job) => {
    const terminal = isExportJobTerminalStatus(job.status)
    const queued = job.status === 'queued'
    const receipt = job.status === 'succeeded' && job.result?.selfCheck ? exportCheckReceipt(job.result.selfCheck) : undefined
    return {
      id: `export-job:${job.id}`,
      kind: 'export_job',
      jobId: job.id,
      title: job.outputName ? `${labels.title} · ${job.outputName}` : labels.title,
      group: terminal ? 'done' : queued ? 'queued' : 'running',
      ...(job.status === 'succeeded'
        ? { outcome: 'success' as const }
        : job.status === 'failed'
          ? { outcome: 'error' as const, error: exportFailureReason(job.error, labels) }
          : job.status === 'cancelled'
            ? { outcome: 'cancelled' as const }
            : {}),
      recoverable: false,
      ...(!terminal && !queued
        ? { percent: Math.max(0, Math.min(100, job.progress.ratio * 100)) }
        : {}),
      phaseText: receipt?.summary ?? labels.statuses[job.status],
      ...(receipt?.warningCount ? { checkWarning: true } : {}),
      cancel: terminal ? 'none' : queued ? 'free' : 'interrupt',
      target: { kind: 'export_job' as const, jobId: job.id },
      action: !terminal
        ? { kind: 'cancel_export_job' as const, jobId: job.id }
        : job.status === 'succeeded' && job.result?.relativeOutputPath
          ? { kind: 'reveal_export_output' as const, projectId: job.projectId, relativePath: job.result.relativeOutputPath }
          : { kind: 'return_to_export' as const, projectId: job.projectId },
    }
  })
}

/** 同一次导出只有一行。作业号未返回时也能取消，有了真实作业后沿用它的标题和阶段。 */
export function withPreviewExport(
  rows: ExportJobTaskCenterProjection[],
  projectId: string | null | undefined,
  preview: PreviewExportState,
  t: TFunction,
): TaskCenterProjection[] {
  const { run, part, progress, cancelling } = preview
  const stage = previewExportStageKey(preview.status)
  if (!run || !stage || run.projectId !== projectId) return rows
  const current = rows.find((row) => row.jobId === run.jobId)
  if (current?.group === 'done') return rows
  return [{
    id: current?.id ?? 'preview-export',
    kind: 'preview_export',
    title: current?.title ?? t('taskCenter.exportJob.title'),
    group: 'running',
    recoverable: false,
    phaseText: cancelling ? t('timelinePreview.exportCancelling')
      : [part && t('timelinePreview.exportingPart', { ...part }), current?.phaseText ?? t(stage)].filter(Boolean).join(' · '),
    percent: part ? progress * 100 : current?.percent ?? progress * 100,
    cancel: cancelling ? 'none' : 'interrupt',
    action: cancelling ? null : { kind: 'cancel_preview_export', signal: run.signal },
  }, ...rows.filter((row) => row !== current)]
}

/** 写给创作者的整句原样用；0.25.1 及以前的记录里是带路径的原话，只按码取文案。 */
function exportFailureReason(error: ExportJobSnapshot['error'], labels: Labels): string {
  if (isExportSentence(error)) return error.message
  switch (error?.code) {
    case 'ENOSPC': return labels.diskFull
    case 'EACCES': case 'EPERM': return labels.permissionDenied
    case 'ENOENT': case 'missing_file': return labels.missingFile
    case 'probe_failed': case 'unsupported_media': case 'invalid_probe_output': return labels.mediaUnreadable
    default: return labels.failed
  }
}
