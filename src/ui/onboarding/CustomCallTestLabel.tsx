/** 「测试运行」那颗按钮上的字和图标：没在跑 / 在跑（可停）/ 正在停。 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlay, IconPlayerStop } from '@tabler/icons-react'
import type { CustomCallTestRunState } from './useCustomCallTestRun'

export function CustomCallTestLabel({ phase }: { phase: CustomCallTestRunState['phase'] }): React.JSX.Element {
  const { t } = useTranslation()
  const Icon = phase === 'running' || phase === 'cancelling' ? IconPlayerStop : IconPlayerPlay
  return (
    <>
      <Icon size={14} stroke={1.8} aria-hidden="true" />
      {phase === 'cancelling'
        ? t('onboardingProviders.customCall.testStopping')
        : phase === 'running'
          ? t('onboardingProviders.customCall.testStop')
          : t('onboardingProviders.customCall.testRun')}
    </>
  )
}
