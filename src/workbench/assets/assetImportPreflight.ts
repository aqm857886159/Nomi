import { getDesktopBridge } from '../../desktop/bridge'
import type { StorageCapacity } from '../../../electron/shared/contracts/mediaImportPolicy'
import { filterImportableMediaFiles } from './uploadClassification'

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
): Promise<ReturnType<typeof filterImportableMediaFiles>> {
  const worst = filterImportableMediaFiles(surface, files, capacity, names)
  const tight = worst.claimedBytes >= LARGE_IMPORT_BYTES
    || worst.rejected.some(item => item.rejection.reason === 'no-disk-space')
  const measure = tight ? getDesktopBridge()?.assets?.importWriteBytes : undefined
  const measured = new Map<File, number>()
  if (measure) {
    // 量不到就按整份抄算，和没量一样。
    const bytes = await measure(files, projectId).catch(() => [])
    files.forEach((file, index) => { const value = bytes[index]; if (typeof value === 'number') measured.set(file, value) })
  }
  return filterImportableMediaFiles(surface, files, capacity, names, onDuplicate, measured)
}
