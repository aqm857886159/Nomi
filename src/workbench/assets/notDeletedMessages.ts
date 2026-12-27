import type { TFunction } from 'i18next'
import type { DeleteAssetResultOutcome } from './deleteAssetResult'

/** 删素材时没删成的那几个，每种原因一句：项目里还用着、只有历史版本还用着、进回收站失败。全删成了就没有话。 */
export function notDeletedMessages(outcomes: readonly DeleteAssetResultOutcome[], t: TFunction): string[] {
  const total = (field: keyof DeleteAssetResultOutcome) => outcomes.reduce((count, outcome) => count + outcome[field], 0)
  const [keptInUse, keptForVersions, failedFiles] = [total('keptInUseCount'), total('keptForVersionsCount'), total('failedFileCount')]
  return [
    ...(keptInUse ? [t('assetLibrary.keptInUse', { count: keptInUse })] : []),
    ...(keptForVersions ? [t('assetLibrary.keptForVersions', { count: keptForVersions })] : []),
    ...(failedFiles ? [t('assetLibrary.failedFiles', { count: failedFiles })] : []),
  ]
}
