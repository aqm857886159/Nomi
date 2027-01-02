import * as React from 'react'
import { useAssetFileDrop } from './assetFileDrop'
import i18n from '../../i18n'
import { getDesktopBridge, type DesktopAssetDto } from '../../desktop/bridge'
import { notify } from '../../ui/notificationPolicy'
import { isProjectExecutionContextCurrent, withProjectAction } from '../project/projectCanvasReadSurface'
import { presentLowImportStorageNotice } from '../api/assetUploadApi'
import { rememberImportNotice } from './importFileNotice'
import { mediaImportRejectionMessages } from './mediaImportMessage'
import type { MediaImportRejection } from '../../../electron/shared/contracts/mediaImportPolicy'
import { logRendererError } from '../../desktop/rendererLog'
import { isTextEntryTarget } from '../../design/textEntry'

export function libraryDropHandlers(importer: ReturnType<typeof useAssetLibraryLocalImport>, editing: boolean, charactersActive: boolean) {
  if (charactersActive) return {}
  if (editing) return { onPaste: importer.onPaste }
  return { onPaste: importer.onPaste, onDragOver: importer.onDragOver, onDragLeave: importer.onDragLeave, onDrop: importer.onDrop }
}

export type LocalImageImportResult = {
  created: DesktopAssetDto[]
  /** 被准入闸挡下的文件，带机器可读原因与数字。 */
  rejected: Array<{ fileName: string; rejection: MediaImportRejection }>
  failedCount: number
  lowStorageFreeBytes?: number
}

function isAbsoluteFilePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value)
}

export function filePathsFromDrop(files: ArrayLike<File>, getPathForFile?: (file: File) => string): string[] {
  const paths: string[] = []
  const seen = new Set<string>()
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    let candidate: unknown
    try {
      const nativePath = getPathForFile?.(file)
      candidate = typeof nativePath === 'string' && nativePath.trim() ? nativePath : undefined
    } catch {
      candidate = undefined
    }
    candidate ??= (file as File & { path?: unknown } | undefined)?.path
    const filePath = typeof candidate === 'string' ? candidate.trim() : ''
    if (!filePath || !isAbsoluteFilePath(filePath) || seen.has(filePath)) continue
    seen.add(filePath)
    paths.push(filePath)
  }
  return paths
}

/** Finder 拖入 / 粘贴素材库的落盘路。与「上传」按钮同一条（主进程 importLocalFiles），收全部媒体。 */
export async function importLocalPathsToLibrary(projectId: string | null, paths: string[]): Promise<LocalImageImportResult> {
  const normalizedProjectId = String(projectId || '').trim()
  if (!normalizedProjectId) throw new Error('projectId is required for local media import')
  const copyFiles = getDesktopBridge()?.assets?.copyFiles
  if (!copyFiles) throw new Error('native local media import is unavailable')
  return copyFiles({ projectId: normalizedProjectId, paths })
}

function reportImport(result: LocalImageImportResult, report: (message: string) => void): void {
  const messages = mediaImportRejectionMessages(result.rejected ?? [])
  for (const asset of result.created) if (asset.warning) messages.push(asset.warning)
  if (result.failedCount > 0) {
    messages.push(i18n.t('assetLibrary.localImportFailed', { count: result.failedCount }))
  }
  if (messages.length) report(messages.join(i18n.t('assetLibrary.listSeparator')))
}

type UseAssetLibraryLocalImportOptions = {
  projectId: string | null
  refreshProjectAssets: () => void
  refreshAllProjectAssets: () => void
  present: (message: string) => void
}

export function useAssetLibraryLocalImport({
  projectId,
  refreshProjectAssets,
  refreshAllProjectAssets,
  present,
}: UseAssetLibraryLocalImportOptions): {
  isDragOver: boolean
  onDragOver: React.DragEventHandler<HTMLDivElement>
  onDragLeave: React.DragEventHandler<HTMLDivElement>
  onDrop: React.DragEventHandler<HTMLDivElement>
  onPaste: React.ClipboardEventHandler<HTMLDivElement>
} {
  const report = React.useCallback((message: string, type: 'warning' | 'error' = 'warning') => {
    notify({ identity: `asset-import:${projectId ?? ''}`, reason: 'local-import', message, type, level: 'inline', present })
  }, [projectId, present])

  const runImport = React.useCallback(async (input: string[] | (() => Promise<string[]>)) => {
    // 剪贴板也可能跨项目才返回。粘贴当下就锁定本次打开，不能在回调里重新认领。
    const project = withProjectAction(context => context)
    if (!project || project.binding.projectId !== projectId) return
    present('')
    let paths: string[] | undefined
    try {
      paths = typeof input === 'function' ? await input() : input
      if (!isProjectExecutionContextCurrent(project)) return
      if (paths.length === 0) {
        report(i18n.t('assetLibrary.localImportNoImages'), 'warning')
        return
      }
      const result = await importLocalPathsToLibrary(project.binding.projectId, paths)
      if (!isProjectExecutionContextCurrent(project)) return
      presentLowImportStorageNotice(project.binding.projectId, result.lowStorageFreeBytes)
      for (const receipt of result.created) rememberImportNotice(receipt, project)
      refreshProjectAssets()
      refreshAllProjectAssets()
      reportImport(result, report)
    } catch (error) {
      if (!isProjectExecutionContextCurrent(project)) return
      logRendererError(paths ? 'asset-local-import-failed' : 'asset-clipboard-read-failed', error)
      report(i18n.t('assetLibrary.localImportFailed', { count: paths?.length ?? 1 }), 'error')
    }
  }, [projectId, refreshAllProjectAssets, refreshProjectAssets, present, report])

  const receive = React.useCallback((files: FileList) => {
    void runImport(filePathsFromDrop(files, getDesktopBridge()?.clipboard?.getPathForFile))
  }, [runImport])
  const drop = useAssetFileDrop(receive)

  const onPaste = React.useCallback<React.ClipboardEventHandler<HTMLDivElement>>((event) => {
    if (isTextEntryTarget(event.target)) return
    event.preventDefault()
    const readFilePaths = getDesktopBridge()?.clipboard?.readFilePaths
    if (!readFilePaths) {
      present('')
      report(i18n.t('assetLibrary.localImportUnavailable'), 'error')
      return
    }
    void runImport(readFilePaths)
  }, [runImport, present, report])

  return { ...drop, onPaste }
}
