/** 「测试运行」那颗按钮上的字和图标：没在跑 / 在跑（可停）/ 正在停。 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlay, IconPlayerStop } from '@tabler/icons-react'
import { WorkbenchButton } from '../../design'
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

export function TestAssets({ assets }: { assets: readonly string[] }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)
  const preview = 4
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2 max-h-64 overflow-y-auto">
        {(expanded ? assets : assets.slice(0, preview)).map((asset, i) =>
          /^data:image|\.(png|jpe?g|webp)(\?|$)/i.test(asset) || asset.startsWith('data:image') ? (
            <img
              key={i}
              src={asset}
              alt=""
              className="h-16 w-16 rounded-nomi-sm border border-nomi-line object-cover"
            />
          ) : (
            <span
              key={i}
              className="max-w-full break-all rounded-nomi-sm bg-nomi-ink-05 px-2 py-1 font-nomi-mono text-micro text-nomi-ink-60"
            >
              {asset}
            </span>
          ),
        )}
      </div>
      {assets.length > preview && (
        <WorkbenchButton variant="text" size="sm" aria-expanded={expanded} className="self-start text-caption text-nomi-accent" onClick={() => setExpanded(!expanded)}>
          {expanded ? t('onboardingProviders.customCall.collapseAssets') : t('onboardingProviders.customCall.moreAssets', { rest: assets.length - preview })}
        </WorkbenchButton>
      )}
    </div>
  )
}
