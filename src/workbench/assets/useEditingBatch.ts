import React from 'react'
import { useTranslation } from 'react-i18next'
import { confirmEditingCopy } from './confirmEditingCopy'
import { logRendererError } from '../../desktop/rendererLog'
import type { EditingFileLanding, EditingFileReceipt } from '../timeline/editingFileLanding'
import {
  isProjectExecutionContextCurrent, isProjectImportCancellation, withProjectAction, type ProjectExecutionContext,
} from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { ASSET_KIND_FILTER_VALUES } from './assetLibraryPanelFilters'
import { collectDroppedFiles, DropScanLimitError } from './assetFileDropIntake'
import type { EditingImport } from './assetEditingImport'
import { importFilesToLibrary, type LibrarySkip } from './importAudioToLibrary'
import type { ImportBatchFeedbackProps } from './ImportBatchFeedback'

type Source = File[] | DataTransfer
type Landing = (project: ProjectExecutionContext) => EditingFileLanding | null
type Progress = Omit<ImportBatchFeedbackProps, 'onDismiss' | 'onCancel'>
type Batch = {
  lifetime: AbortSignal
  owner: AbortController
  batchId: string
  order: Map<string, number>
  progress: Progress | null
  busy: boolean
}

const reasonKeys = {
  'reselect-local-file': 'assetLibrary.importReselectLocal',
  duplicate: 'assetLibrary.importDuplicate',
  'unsupported-kind': 'assetLibrary.importNotSupported',
  'over-hard-cap': 'assetLibrary.importTooLarge',
  'no-disk-space': 'assetLibrary.importNoRoom',
  'decode-failed': 'assetLibrary.importUnreadable',
  'unreadable-photo': 'assetLibrary.importUnreadable',
  unreadable: 'assetLibrary.importNotRead',
} as const satisfies Record<LibrarySkip, string>

/** Capture the project and the drag entries before the browser closes the drop event. */
export function useEditingBatch() {
  const { t } = useTranslation()
  const active = React.useRef<AbortController | null>(null)
  const [batch, setBatch] = React.useState<Batch | null>(null)
  React.useEffect(() => () => {
    const previous = active.current
    active.current = null
    previous?.abort()
  }, [])
  // Opening the same project again can preserve every binding field. The previous session still ended.
  const lifetime = batch?.lifetime
  const owner = batch?.owner
  React.useEffect(() => {
    if (!lifetime || !owner) return
    const retire = () => {
      if (active.current === owner) active.current = null
      setBatch(previous => previous?.owner === owner ? null : previous)
    }
    if (lifetime.aborted) { retire(); return }
    lifetime.addEventListener('abort', retire, { once: true })
    return () => lifetime.removeEventListener('abort', retire)
  }, [lifetime, owner])

  const start = React.useCallback(async (source: Source, capture?: Landing) => {
    if (active.current) return
    return withProjectAction(project => {
      const controller = new AbortController()
      const signal = AbortSignal.any([project.signal, controller.signal])
      // Keep the drop target tied to this session, before any directory reads yield.
      const landing = capture?.(project)
      const receipts: EditingFileReceipt[] = []
      const batchId = crypto.randomUUID()
      const order = new Map<string, number>()
      const previews = new Map<File, NonNullable<Progress['activeFile']>>()
      const progress: Progress = { total: 0, done: 0, skipped: [] }
      let timer: ReturnType<typeof setTimeout> | undefined
      active.current = controller
      const current = () => active.current === controller && isProjectExecutionContextCurrent(project)
      const publish = (busy: boolean) => {
        if (!current()) return
        setBatch({
          lifetime: project.signal, owner: controller, batchId, busy, order: new Map(order),
          progress: { ...progress, skipped: progress.skipped.slice() },
        })
      }
      const refresh = () => {
        if (!timer) timer = setTimeout(() => { timer = undefined; publish(true) }, 100)
      }
      publish(true)
      const run = async () => {
        const sourceFiles = await collectDroppedFiles(source, signal)
        const { files, skipped } = sourceFiles
        progress.total = files.length + skipped.length
        progress.skipped = skipped.map(name => ({ name, reason: t('assetLibrary.importNotRead') }))
        progress.done = skipped.length
        if (!progress.total) {
          progress.notice = t('assetLibrary.importEmpty')
          return
        }
        publish(true)
        const names = new Map(files.map(row => [row.file, row.relativePath]))
        await importFilesToLibrary(files.map(row => row.file), project, {
          signal, names,
          confirmCopy: confirmEditingCopy,
          onProgress: (file, event) => {
            if (!current() || signal.aborted) return
            if (event) {
              const previous = previews.get(file)
              previews.set(file, {
                name: names.get(file) ?? file.name, phase: event.phase, ratio: event.ratio,
                durationSeconds: event.durationSeconds ?? previous?.durationSeconds,
                previewUrl: event.previewUrl ?? previous?.previewUrl,
              })
            } else previews.delete(file)
            progress.activeFile = previews.values().next().value
            refresh()
          },
          onSettled: row => {
            if (!current()) return
            progress.done++
            if ('asset' in row) {
              const path = row.asset.data.relativePath
              const state = useWorkbenchStore.getState()
              if (landing) receipts[row.index] = { ...row.asset, inputName: files[row.index].relativePath }
              if (!capture && !order.size && !signal.aborted && state.workspaceMode === 'preview') {
                state.askTimelineAssets(ASSET_KIND_FILTER_VALUES)
              }
              if (typeof path === 'string' && path) order.set(path, Math.min(row.index, order.get(path) ?? row.index))
            } else {
              progress.skipped.push({ name: row.name, reason: t(reasonKeys[row.reason]) })
            }
            refresh()
          },
        })
        signal.throwIfAborted()
        if (!capture || !current() || !order.size) return
        if (!landing) {
          progress.notice = t('assetLibrary.importKept')
          return
        }
        progress.notice = t('assetLibrary.importPlacing')
        publish(true)
        // Skip holes left by rejected files. Completion order must never decide clip order.
        const placed = await landing.place(receipts.filter(Boolean), signal)
        if (placed.status === 'cancelled') progress.notice = t('assetLibrary.importStopped')
        else if (placed.status === 'placed' || placed.status === 'empty') {
          progress.notice = undefined
          for (const name of placed.skipped) {
            progress.skipped.push({ name, reason: t('assetLibrary.importNotPlaced') })
          }
        } else if (placed.status === 'failed') {
          logRendererError('asset-import-failed', placed.error, { recovered: placed.recovered })
          progress.notice = placed.recovered ? t('assetLibrary.importKept') : t('timelineEditor.adoption.needsRecovery')
        } else progress.notice = t('assetLibrary.importKept')
      }
      return run().catch((error: unknown) => {
        if (!current()) return
        if (signal.aborted || isProjectImportCancellation(error) || (error instanceof Error && error.name === 'AbortError')) {
          progress.notice = progress.done > progress.skipped.length
            ? t('assetLibrary.importStopped')
            : t('assetLibrary.importStoppedEmpty')
        } else if (error instanceof DropScanLimitError) {
          progress.notice = t('assetLibrary.importScanLimit')
        } else {
          logRendererError('asset-import-failed', error)
          progress.notice = t('assetLibrary.importNotRead')
        }
      }).finally(() => {
        clearTimeout(timer)
        progress.activeFile = undefined
        progress.total = progress.done
        publish(false)
        if (active.current === controller) active.current = null
      })
    })
  }, [t])

  const visible = batch?.lifetime.aborted ? null : batch
  const value: EditingImport = React.useMemo(() => ({
    busy: !!visible?.busy, batchId: visible?.batchId, order: visible?.order,
    pick: (files: File[]) => { void start(files) },
  }), [visible, start])
  const feedback: ImportBatchFeedbackProps | null = visible?.progress ? {
    ...visible.progress,
    onCancel: visible.busy ? () => visible.owner.abort() : undefined,
    onDismiss: () => setBatch(prev => prev?.batchId === visible.batchId ? { ...prev, progress: null } : prev),
  } : null
  return { value, feedback, drop: start }
}
