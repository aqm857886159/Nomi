// 剪辑片库的图、视频和音频，以及画布素材库的音频，只写入当前项目，不创建画布节点。
import pLimit from 'p-limit'
import { importWorkbenchLocalAssetFile } from '../api/assetUploadApi'
import { extensionsForKind } from '../../../electron/assets/mediaTypes'
import { logRendererError } from '../../desktop/rendererLog'
import { filterImportableMediaFiles, IMPORT_CONCURRENCY, type MediaImportSkip } from './uploadClassification'
import { readStorageCapacitySnapshot } from './storageCapacitySnapshot'
import { isProjectImportCancellation, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'

// 从媒体类型单一真相源派生，与 workspaceFileIndex 的音频分类同源（不再手维护第二份）。
const AUDIO_EXTENSIONS = new Set(extensionsForKind('audio'))

/** 文件是否音频：MIME 优先，缺 MIME 时回落扩展名（部分系统拖来的音频 file.type 为空）。 */
export function isAudioFile(file: File): boolean {
  const type = (file.type || '').toLowerCase()
  if (type.startsWith('audio/')) return true
  if (type) return false
  const ext = (file.name.split('.').pop() || '').toLowerCase()
  return AUDIO_EXTENSIONS.has(ext)
}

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
