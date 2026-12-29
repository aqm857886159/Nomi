import { confirmDialog } from '../../design'
import i18n from '../../i18n'
import { formatMediaBytes, IMPORT_DISK_RESERVE_BYTES } from '../../../electron/shared/contracts/mediaImportPolicy'
import type { EditingCopyBudget } from './importAudioToLibrary'

export function confirmEditingCopy(budget: EditingCopyBudget): Promise<boolean> {
  const { freeBytes, originalBytes, claimedBytes, noRoom, count } = budget
  const message = [
    noRoom > 0 && i18n.t('assetLibrary.copyBudgetSkipped', { count: noRoom }),
    i18n.t('assetLibrary.copyBudget', {
      size: formatMediaBytes(originalBytes), estimate: formatMediaBytes(claimedBytes),
    }),
    freeBytes === null || !Number.isFinite(freeBytes)
      ? i18n.t('assetLibrary.copyBudgetUnknown')
      : i18n.t('assetLibrary.copyBudgetAvailable', {
          reserve: formatMediaBytes(IMPORT_DISK_RESERVE_BYTES),
          available: formatMediaBytes(freeBytes - IMPORT_DISK_RESERVE_BYTES),
        }),
    i18n.t('assetLibrary.copyBudgetActual'),
  ]
  return confirmDialog({
    title: i18n.t('assetLibrary.copyBudgetTitle'),
    message: message.filter(Boolean).join('\n'),
    confirmLabel: noRoom > 0 ? i18n.t('assetLibrary.importFitting', { count }) : i18n.t('assetLibrary.importContinue'),
  })
}
