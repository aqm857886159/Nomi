import { providerRemovalConfirmSchema } from '../../../electron/shared/contracts/providerRemovalConfirm'
import { confirmDialog } from '../../design'
import i18n from '../../i18n'

// Include stable IDs when names alone could describe more than one target.
function namedId(name: string, id: string): string {
  return name === id ? id : `${name} (${id})`
}

export async function confirmProviderRemovalForAgent(payload: unknown): Promise<{ confirmed: boolean }> {
  const parsed = providerRemovalConfirmSchema.safeParse(payload)
  if (!parsed.success) return { confirmed: false }
  const data = parsed.data
  const provider = namedId(data.vendorName, data.vendorKey)
  const danger = { danger: true, tone: 'danger' } as const

  if (data.target === 'connection') {
    const lines = [
      i18n.t('runtime.capability.removeConnection', { provider, count: data.modelCount }),
      data.hasSavedKey ? i18n.t('runtime.capability.removeSavedKey') : i18n.t('runtime.capability.removeNoKey'),
    ]
    if (data.builtinBackWithKey) lines.push(i18n.t('runtime.capability.removeBuiltinReconnect'))
    const confirmed = await confirmDialog({
      ...danger,
      title: i18n.t('runtime.capability.removeConnectionTitle'),
      message: lines.join('\n'),
      confirmLabel: data.hasSavedKey
        ? i18n.t('runtime.capability.deleteConnectionAndKey')
        : i18n.t('runtime.capability.deleteEntireConnection'),
    })
    return { confirmed }
  }

  const count = data.modelKeys.length
  const list = data.modelKeys.slice(0, 5).map((id, i) => namedId(data.modelLabels[i]!, id))
  if (count > list.length) list.push('…')
  const confirmed = await confirmDialog({
    ...danger,
    title: i18n.t('runtime.capability.removeModelsTitle', { count }),
    message: i18n.t('runtime.capability.removeModels', { provider, count, models: list.join('\n') }),
    confirmLabel: i18n.t('runtime.capability.deleteModels', { count }),
  })
  return { confirmed }
}
