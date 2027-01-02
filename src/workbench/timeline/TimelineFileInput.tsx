import React from 'react'
import equal from 'fast-deep-equal'
import { useTranslation } from 'react-i18next'
import { logRendererError } from '../../desktop/rendererLog'
import { ImportBatchFeedback, type ImportBatchFeedbackProps } from '../assets/ImportBatchFeedback'
import { EditingImportContext, useEditingImport } from '../assets/assetEditingImport'
import { confirmEditingCopy } from '../assets/confirmEditingCopy'
import { importFilesToLibrary, type LibrarySettlement } from '../assets/importAudioToLibrary'
import { mediaImportRejectionMessage, mediaImportRejectionMessages } from '../assets/mediaImportMessage'
import { dropKindFromFile } from '../generationCanvas/model/nodeAssetDrop'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { clipFromReceipt } from './editingFileLanding'
import { matchesFileTarget } from './clipSource'
import { spokenCaptionsAffectedByReplacement } from './kernel/timelineFollow'
import { refusedWhileLookingBack } from './timelineCommit'
import type { TimelineClip, TimelineTextClip } from './timelineTypes'

export type FilePickerTarget = { project: ProjectExecutionContext; clip: TimelineClip; trackId: string; fps: number; relink: boolean; spoken: readonly TimelineTextClip[] }

// 进度只刷新这一小块，画布和剪辑上的时间轴都能停止这一次重选。
export function TimelineFileInput({ inputRef, take, report }: {
  inputRef: React.RefObject<HTMLInputElement | null>
  take: () => FilePickerTarget | null
  report: (message: string) => void
}) {
  const { t } = useTranslation()
  const editing = useEditingImport()
  const active = React.useRef<AbortController | null>(null)
  const [progress, setProgress] = React.useState<ImportBatchFeedbackProps['activeFile']>()
  React.useEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  const replace = async ({ project, clip, fps, trackId, relink, spoken }: FilePickerTarget, file: File) => {
    const unavailable = () => !isProjectExecutionContextCurrent(project) || refusedWhileLookingBack(useWorkbenchStore.getState())
    const wordsChanged = () => !relink && !equal(spoken, spokenCaptionsAffectedByReplacement(useWorkbenchStore.getState().timeline, clip))
    if (unavailable()) return
    if (!matchesFileTarget(useWorkbenchStore.getState().timeline, clip, trackId, fps)) return report(t('timelineEditor.fileTargetChanged'))
    if (wordsChanged()) return report(t('timelineEditor.fileCaptionsChanged'))
    if (active.current || editing?.busy) return report(t('assetLibrary.importBusy'))
    const failed = () => report(t('timelineEditor.fileNotChanged', { name: file.name }))
    if (dropKindFromFile(file) !== clip.type) return failed()
    const owner = new AbortController()
    const signal = AbortSignal.any([project.signal, owner.signal])
    active.current = owner
    setProgress({ name: file.name })
    const rows: LibrarySettlement[] = []
    try {
      const result = await importFilesToLibrary([file], project, {
        signal, confirmCopy: confirmEditingCopy, onSettled: row => rows.push(row),
        onProgress: (_, event) => {
          if (!event || signal.aborted || active.current !== owner) return
          setProgress(previous => ({
            name: file.name, phase: event.phase, ratio: event.ratio,
            previewUrl: event.previewUrl ?? previous?.previewUrl,
            durationSeconds: event.durationSeconds ?? previous?.durationSeconds,
          }))
        },
      })
      if (signal.aborted || unavailable()) return
      const rejection = mediaImportRejectionMessages(result.rejected)[0]
      if (rejection) return report(rejection)
      const row = rows[0]
      if (!row) return failed()
      if ('reason' in row) {
        if (row.reason === 'decode-failed' || row.reason === 'unreadable-photo') return report(mediaImportRejectionMessage(row.name, { reason: row.reason }))
        if (row.reason === 'reselect-local-file') return report(t('timelineEditor.fileReselectLocal', { name: row.name }))
        if (row.reason === 'over-hard-cap') return report(t('assetLibrary.importTooLarge'))
        if (row.reason === 'no-disk-space') return report(t('assetLibrary.importNoRoom'))
        return failed()
      }
      const { asset: receipt } = row
      if (receipt.projectId !== project.binding.projectId) return failed()
      if (receipt.warning) return report(t('timelineEditor.fileNotVerified', { warning: receipt.warning }))
      const next = await clipFromReceipt(receipt, fps, clip)
      if (signal.aborted || unavailable()) return
      if (!next) return failed()
      // 只保护这次换片会裁短或移除的口播。识别结果或手工校对也可能先回来。
      if (wordsChanged()) return report(t('timelineEditor.fileCaptionsChanged'))
      // 原片从哪一帧入点就从哪一帧接。保留剪点，缺素材不偷偷回零或缩短。
      const source = { ...next, offsetStartFrame: clip.offsetStartFrame }
      const outcome = useWorkbenchStore.getState().replaceTimelineFile(clip, source, fps, trackId, relink)
      if (outcome === 'stale') return report(t('timelineEditor.fileTargetChanged'))
      if (outcome === 'short') return report(t(clip.type === 'audio' ? 'timelineEditor.musicTooShort' : 'timelineEditor.videoTooShort', { name: file.name }))
      if (outcome !== 'changed') failed()
    } catch (error) {
      if (signal.aborted || !isProjectExecutionContextCurrent(project) || isProjectImportCancellation(error)
        || ((error instanceof DOMException || error instanceof Error) && error.name === 'AbortError')) return
      logRendererError('timeline-replace-file-failed', error)
      failed()
    } finally {
      if (active.current === owner) {
        active.current = null
        setProgress(undefined)
        // 停止换件时，主进程可能已确认原件入库。只在原项目提示。
        if (owner.signal.aborted && isProjectExecutionContextCurrent(project) && rows.some(row =>
          'asset' in row && row.asset.projectId === project.binding.projectId,
        )) report(t('assetLibrary.importStopped'))
      }
    }
  }

  const cancel = () => active.current?.abort()
  return <>
    <input ref={inputRef} type="file" hidden disabled={!!progress} onChange={event => {
      const file = event.currentTarget.files?.[0]
      const target = take()
      event.currentTarget.value = ''
      if (target && file) void replace(target, file)
    }} />
    {progress && <div className="absolute inset-x-0 bottom-0 z-[30] mx-auto max-w-lg">
      {/* 换件进度留在发起的时间轴，不占文件夹导入的抽屉反馈位。 */}
      <EditingImportContext.Provider value={null}>
        <ImportBatchFeedback done={0} total={1} skipped={[]} activeFile={progress} onCancel={cancel} onDismiss={cancel} />
      </EditingImportContext.Provider>
    </div>}
  </>
}
