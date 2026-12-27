// 剪辑片库的图、视频和音频，以及画布素材库的音频，只写入当前项目，不创建画布节点。
import pLimit from 'p-limit'
import { importWorkbenchLocalAssetFile } from '../api/assetUploadApi'
import { logRendererError } from '../../desktop/rendererLog'
import { filterImportableMediaFiles, IMPORT_CONCURRENCY, type MediaImportSkip } from './uploadClassification'
import { readStorageCapacitySnapshot } from './storageCapacitySnapshot'
import { isProjectImportCancellation, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'

export type LibraryImportResult = {
  uploadedCount: number
  skippedDuplicateCount: number
  rejected: MediaImportSkip[]
  failedCount: number
}

/**
 * 把当前入口只需入库的文件落进项目素材库（项目文件源）。返回各计数供调用方提示。
 * 落盘后调用方负责触发库刷新（useAssetPool.refresh）——项目文件源不像画布 store 自动反应。
 */
export async function importFilesToLibrary(
  inputFiles: File[],
  project: ProjectExecutionContext,
): Promise<LibraryImportResult> {
  const filtered = filterImportableMediaFiles('asset-library', inputFiles, await readStorageCapacitySnapshot(project.binding.projectId))
  project.assertCurrent()
  const limit = pLimit(IMPORT_CONCURRENCY)
  let failedCount = 0
  await Promise.all(
    filtered.files.map((file) => limit(async () => {
      project.assertCurrent()
      try {
        await importWorkbenchLocalAssetFile(file, file.name, { projectBinding: project.binding, assertCurrent: project.assertCurrent })
      } catch (error) {
        if (isProjectImportCancellation(error)) throw error
        failedCount += 1
        logRendererError('asset-import-failed', error)
      }
    })),
  )
  return {
    uploadedCount: filtered.files.length - failedCount,
    skippedDuplicateCount: filtered.skippedDuplicateCount,
    rejected: filtered.rejected,
    failedCount,
  }
}
