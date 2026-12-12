import type { JSX } from 'react'
import { Group, Stack } from '@mantine/core'
import { IconCheck } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignButton, ICON_TIERS } from '../../design'

export function OnboardingWizardResult({
  phase,
  resultLabel,
  errorReason,
  errorHint,
  onReset,
  onClose,
}: {
  phase: 'input' | 'running' | 'success' | 'error'
  resultLabel: string
  errorReason: string
  errorHint: string
  onReset: () => void
  onClose: () => void
}): JSX.Element | null {
  const { t } = useTranslation()
  if (phase === 'success') {
    return (
      <Stack gap={12} align="center" py={8}>
        <div className="flex items-center justify-center size-12 rounded-full bg-workbench-success-soft text-workbench-success-ink">
          <IconCheck size={ICON_TIERS.empty.size} stroke={ICON_TIERS.empty.stroke} />
        </div>
        <Stack gap={4} align="center">
          <div className="text-body font-semibold text-nomi-ink">{t('modelSetup.added', { name: resultLabel })}</div>
          <div className="text-body-sm text-nomi-ink-60">{t('modelSetup.addedHint')}</div>
        </Stack>
        <Group justify="center" gap={8} w="100%" mt={4}>
          <DesignButton size="xs" variant="subtle" onClick={onReset}>{t('modelSetup.addAnother')}</DesignButton>
          <DesignButton size="xs" variant="filled" onClick={onClose}>{t('modelSetup.done')}</DesignButton>
        </Group>
      </Stack>
    )
  }
  if (phase !== 'error') return null
  return (
    <Stack gap="sm">
      <div className="text-body font-semibold text-nomi-ink">{t('modelSetup.addFailed')}</div>
      <div className="text-body-sm text-nomi-ink">{errorReason}</div>
      {errorHint && <div className="text-body-sm text-nomi-ink-60">{errorHint}</div>}
      <Group justify="flex-end">
        <DesignButton size="xs" variant="subtle" onClick={onReset}>{t('modelSetup.retryEdit')}</DesignButton>
        <DesignButton size="xs" onClick={onClose}>{t('modelSetup.close')}</DesignButton>
      </Group>
    </Stack>
  )
}
