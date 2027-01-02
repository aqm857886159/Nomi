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
  if (phase !== 'success' && phase !== 'error') return null
  const isSuccess = phase === 'success'
  return (
    <Stack gap={isSuccess ? 12 : 'sm'} align={isSuccess ? 'center' : undefined} py={isSuccess ? 8 : undefined}>
      {isSuccess ? (
        <>
          <div className="flex items-center justify-center size-12 rounded-full bg-workbench-success-soft text-workbench-success-ink">
            <IconCheck size={ICON_TIERS.empty.size} stroke={ICON_TIERS.empty.stroke} />
          </div>
          <Stack gap={4} align="center">
            <div className="text-body font-semibold text-nomi-ink">{t('modelSetup.added', { name: resultLabel })}</div>
            <div className="text-body-sm text-nomi-ink-60">{t('modelSetup.addedHint')}</div>
          </Stack>
        </>
      ) : (
        <>
          <div className="text-body font-semibold text-nomi-ink">{t('modelSetup.addFailed')}</div>
          <div className="text-body-sm text-nomi-ink">{errorReason}</div>
          {errorHint && <div className="text-body-sm text-nomi-ink-60">{errorHint}</div>}
        </>
      )}
      <Group justify={isSuccess ? 'center' : 'flex-end'} gap={isSuccess ? 8 : undefined} w={isSuccess ? '100%' : undefined} mt={isSuccess ? 4 : undefined}>
        <DesignButton size="xs" variant="subtle" onClick={onReset}>
          {t(isSuccess ? 'modelSetup.addAnother' : 'modelSetup.retryEdit')}
        </DesignButton>
        <DesignButton size="xs" variant={isSuccess ? 'filled' : undefined} onClick={onClose}>
          {t(isSuccess ? 'modelSetup.done' : 'modelSetup.close')}
        </DesignButton>
      </Group>
    </Stack>
  )
}
