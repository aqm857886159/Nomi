import type { MediaImportRejection } from '../../../electron/shared/contracts/mediaImportPolicy'
// 剪辑片库的图、视频和音频，以及画布素材库的音频，只写入当前项目，不创建画布节点。
import { AssetImportError } from '../../../electron/shared/contracts/assetImportResult'
import { importWorkbenchLocalAssetFile, LocalFileReselectionRequired, type WorkbenchAssetDto, type LocalFileProgress } from '../api/assetUploadApi'
import { logRendererError } from '../../desktop/rendererLog'
import { IMPORT_CONCURRENCY, type MediaImportSkip } from './uploadClassification'
import { rememberImportNotice } from './importFileNotice'
import { LARGE_IMPORT_BYTES, preflightImport } from './assetImportPreflight'
import { readStorageCapacitySnapshot } from './storageCapacitySnapshot'
import { isProjectImportCancellation, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'

export type LibraryImportResult = {
  uploadedCount: number
  skippedDuplicateCount: number
  rejected: MediaImportSkip[]
  failedCount: number
}

export type LibrarySkip =
  | 'duplicate' | 'unsupported-kind' | 'over-hard-cap' | 'no-disk-space'
  | 'decode-failed' | 'unreadable-photo' | 'unreadable' | 'reselect-local-file'
export type LibrarySettlement = { index: number; asset: WorkbenchAssetDto } | { name: string; reason: LibrarySkip }
export type EditingCopyBudget = {
  count: number
  originalBytes: number
  claimedBytes: number
  freeBytes: number | null
  noRoom: number
}

type LibraryOptions = {
  signal?: AbortSignal
  names?: ReadonlyMap<File, string>
  onProgress?: (file: File, event?: LocalFileProgress) => void
  onSettled?: (item: LibrarySettlement) => void
  confirmCopy?: (budget: EditingCopyBudget) => Promise<boolean>
}

function skipReason(error: unknown): LibrarySkip {
  if (error instanceof LocalFileReselectionRequired) return 'reselect-local-file'
  if (error instanceof AssetImportError) {
    const { reason } = error
    if (reason === 'unreadable-photo' || reason === 'decode-failed' || reason === 'no-disk-space'
      || reason === 'unsupported-kind' || reason === 'over-hard-cap') return reason
  }
  return 'unreadable'
}

/** 仅按实际回执报告进展。队列只占用固定数量的读写任务，停止后等在途任务收尾。 */
export async function importFilesToLibrary(
  inputFiles: File[],
  project: ProjectExecutionContext,
  options: LibraryOptions = {},
): Promise<LibraryImportResult> {
  const { signal = project.signal, names, onSettled, confirmCopy } = options
  const check = () => {
    project.assertCurrent()
    signal.throwIfAborted()
  }
  check()
  const capacity = await readStorageCapacitySnapshot(project.binding.projectId)
  check()
  const label = (file: File) => names?.get(file) || file.name
  const filtered = await preflightImport('asset-library', inputFiles, project.binding.projectId, capacity, names,
    file => onSettled?.({ name: label(file), reason: 'duplicate' }))
  check()
  let noRoom = 0
  for (const { fileName, rejection } of filtered.rejected) {
    if (rejection.reason === 'no-disk-space') noRoom++
    onSettled?.({ name: fileName, reason: rejection.reason })
  }
  const { confirmationBytes: claimedBytes = filtered.claimedBytes, originalBytes } = filtered
  // Before starting any work, confirm a large estimate or an incomplete selection once.
  if (confirmCopy && filtered.files.length > 0 && (claimedBytes >= LARGE_IMPORT_BYTES || noRoom > 0)) {
    const agreed = await confirmCopy({
      count: filtered.files.length, originalBytes, claimedBytes, noRoom, freeBytes: capacity?.freeBytes ?? null,
    })
    if (!agreed) throw new DOMException('Import declined', 'AbortError')
  }
  check()
  const position = new Map<File, number>()
  inputFiles.forEach((file, index) => {
    if (!position.has(file)) position.set(file, index)
  })
  let failedCount = 0
  const rejected = [...filtered.rejected]
  const queue = filtered.files.values()
  const worker = async () => {
    for (const file of queue) {
      check()
      let asset: WorkbenchAssetDto
      try {
        asset = await importWorkbenchLocalAssetFile(file, file.name, {
          projectBinding: project.binding, assertCurrent: project.assertCurrent, signal,
          onProgress: options.onProgress && (event => options.onProgress?.(file, event)),
        })
      } catch (error) {
        if (signal.aborted || isProjectImportCancellation(error)) throw error
        const reason = skipReason(error)
        if (reason === 'no-disk-space' && error instanceof AssetImportError) {
          const rejection = { reason, waitingForImports: error.waitingForImports, ...error.diskSpace } as Extract<MediaImportRejection, { reason: 'no-disk-space' }>
          rejected.push({ fileName: label(file), rejection })
        } else {
          failedCount += 1
        }
        onSettled?.({ name: label(file), reason })
        logRendererError('asset-import-failed', error)
        continue
      } finally {
        options.onProgress?.(file)
      }
      if (asset) rememberImportNotice(asset, project)
      onSettled?.({ index: position.get(file)!, asset })
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: Math.min(IMPORT_CONCURRENCY, filtered.files.length) }, worker))
  check()
  for (const result of workers) {
    if (result.status === 'rejected') throw result.reason
  }
  return {
    uploadedCount: filtered.files.length - failedCount - (rejected.length - filtered.rejected.length),
    skippedDuplicateCount: filtered.skippedDuplicateCount,
    rejected,
    failedCount,
  }
}
