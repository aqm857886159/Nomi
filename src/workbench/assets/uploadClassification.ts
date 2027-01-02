import {
  admitMediaImport,
  importDiskBytes,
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
  names?: ReadonlyMap<File, string>,
  onDuplicate?: (file: File) => void,
  /** 量过的实际写入字节；没有的按最坏情况算。 */
  writeBytes?: ReadonlyMap<File, number>,
): {
  files: File[]
  originalBytes: number
  claimedBytes: number
  skippedDuplicateCount: number
  rejected: MediaImportSkip[]
} {
  const seen = new Set<string | File>()
  let skippedDuplicateCount = 0
  const rejected: MediaImportSkip[] = []
  const out: File[] = []
  // 一批文件共用一块磁盘：前面收下的要从余量里扣掉，不能每个都拿整块余量比。
  let originalBytes = 0
  let claimedBytes = 0
  for (const file of files) {
    // 两个同名目录交来的相对路径也能相同。剪辑入口只认同一个 File，内容是否相同由落盘层判定。
    const signature = names?.has(file) ? file : fileSignature(file)
    if (seen.has(signature)) {
      onDuplicate?.(file)
      skippedDuplicateCount += 1
      continue
    }
    seen.add(signature)
    const sizeBytes = Number.isFinite(file.size) && file.size > 0 ? file.size : 0
    const admission = admitMediaImport(
      surface,
      { kind: dropKindFromFile(file), sizeBytes, writeBytes: writeBytes?.get(file) },
      capacity && { ...capacity, reservedBytes: (capacity.reservedBytes ?? 0) + claimedBytes },
    )
    if (!admission.ok) {
      rejected.push({ fileName: names?.get(file) || file.name || '', rejection: admission })
      continue
    }
    originalBytes += sizeBytes
    claimedBytes += importDiskBytes(admission.kind, { sizeBytes, writeBytes: writeBytes?.get(file) })
    out.push(file)
  }
  return { files: out, originalBytes, claimedBytes, skippedDuplicateCount, rejected }
}
