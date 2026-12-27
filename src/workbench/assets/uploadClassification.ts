import {
  admitMediaImport,
  diskFootprintMultiplier,
  type MediaImportRejection,
  type StorageCapacity,
} from '../../../electron/shared/contracts/mediaImportPolicy'
import { dropKindFromFile } from '../generationCanvas/model/nodeAssetDrop'
import type { AssetLibraryUsageContext } from './assetLibraryUsage'

/** 一次拖多少进多少；同时读尺寸 / 存文件最多这么多个，其余排队（不截断）。 */
export const IMPORT_CONCURRENCY = 4

/** 被准入闸挡下的一个文件——带机器可读原因与数字，调用方据此说人话（「过大」不可行动）。 */
export type MediaImportSkip = { fileName: string; rejection: MediaImportRejection }

export type UploadClassification = {
  canvasFiles: File[]
  libraryFiles: File[]
  unsupported: File[]
}

/** 剪辑的片库只收项目文件。只有画布入口的图和视频需要建卡。 */
export function classifyUploadFiles(files: File[], usage: AssetLibraryUsageContext): UploadClassification {
  const canvasFiles: File[] = []
  const libraryFiles: File[] = []
  const unsupported: File[] = []
  for (const file of files) {
    const kind = dropKindFromFile(file)
    if (!kind) unsupported.push(file)
    else if (usage === 'canvas' && kind !== 'audio') canvasFiles.push(file)
    else libraryFiles.push(file)
  }
  return { canvasFiles, libraryFiles, unsupported }
}

function fileSignature(file: File): string {
  return [
    file.name || '',
    file.type || '',
    typeof file.size === 'number' ? file.size : 0,
  ].join('|')
}

export function filterImportableMediaFiles(
  surface: 'generation-canvas' | 'asset-library',
  files: File[],
  capacity: StorageCapacity | null,
): {
  files: File[]
  skippedDuplicateCount: number
  rejected: MediaImportSkip[]
} {
  const seen = new Set<string>()
  let skippedDuplicateCount = 0
  const rejected: MediaImportSkip[] = []
  const out: File[] = []
  // 一批文件共用一块磁盘：前面收下的要从余量里扣掉，不能每个都拿整块余量比。
  let claimedBytes = 0
  for (const file of files) {
    const signature = fileSignature(file)
    if (seen.has(signature)) {
      skippedDuplicateCount += 1
      continue
    }
    seen.add(signature)
    const admission = admitMediaImport(
      surface,
      { kind: dropKindFromFile(file), sizeBytes: typeof file.size === 'number' ? file.size : 0 },
      capacity && { ...capacity, freeBytes: capacity.freeBytes - claimedBytes },
    )
    if (!admission.ok) {
      rejected.push({ fileName: file.name || '', rejection: admission })
      continue
    }
    claimedBytes += (file.size || 0) * diskFootprintMultiplier(admission.kind)
    out.push(file)
  }
  return { files: out, skippedDuplicateCount, rejected }
}
