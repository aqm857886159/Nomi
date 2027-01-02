import { getDesktopBridge } from '../../desktop/bridge'
import type { StorageCapacity } from '../../../electron/shared/contracts/mediaImportPolicy'
import { filterImportableMediaFiles } from './uploadClassification'
import { dropKindFromFile } from '../generationCanvas/model/nodeAssetDrop'

/** 占这么多就算大：导入前要问他一声。 */
export const LARGE_IMPORT_BYTES = 1024 ** 3

/**
 * 导入预检。先按每份都要整份抄来算（不花一次查询）；这样算出来要弹框或要跳过时，才去量实际要写多少再算一遍。
 */
export async function preflightImport(
  surface: 'generation-canvas' | 'asset-library',
  files: File[],
  projectId: string,
  capacity: StorageCapacity | null,
  names?: ReadonlyMap<File, string>,
  onDuplicate?: (file: File) => void,
): Promise<ReturnType<typeof filterImportableMediaFiles> & { confirmationBytes?: number }> {
  const worst = filterImportableMediaFiles(surface, files, capacity, names)
  const tight = worst.claimedBytes >= LARGE_IMPORT_BYTES
    || worst.rejected.some(item => item.rejection.reason === 'no-disk-space')
  const measure = tight ? getDesktopBridge()?.assets?.importWriteBytes : undefined
  const measured = new Map<File, number>()
  const copyEstimate = new Map<File, number>()
  const bytes = measure ? await measure(files, projectId).catch(() => []) : []
  files.forEach((file, index) => {
    const value = bytes[index]
    const video = dropKindFromFile(file) === 'video'
    if (typeof value === 'number') {
      measured.set(file, value)
      if (!video || value === 0) copyEstimate.set(file, value)
    } else if (video) {
      // 视频派生大小在编码前未知，空间准入按此刻要写的原件量。
      measured.set(file, file.size)
    }
  })
  const admitted = filterImportableMediaFiles(surface, files, capacity, names, onDuplicate, measured)
  if (surface !== 'asset-library') return admitted
  // 大批量确认可估计转码成本，空间准入只采已有的写入事实。
  const estimate = filterImportableMediaFiles(surface, admitted.files, null, names, undefined, copyEstimate)
  return { ...admitted, confirmationBytes: estimate.claimedBytes }
}
