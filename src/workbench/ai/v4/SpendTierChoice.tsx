import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { NomiSegmented } from '../../../design'
import { SendCostTotalsAmount } from '../../generationCanvas/spend/SendCostAmount'
import type { SpendCardTierChoice } from './spendCardMoney'

// 一格里放不下时：左半先让出「更清楚」，右半再让出「约」——让的那样折到第二行、被这一行的高度盖住；清晰度和数字从不让。
const LINE: React.CSSProperties = { height: 18, lineHeight: '18px' }
const NAME: React.CSSProperties = { ...LINE, flex: '1 0 2.5em' }

/** 确认卡上的 480p / 720p 两格：左边清晰度、右边这一批一共多少钱。换一格就换整批，不能在这里挑型号和秒数。 */
export function SpendTierChoice({ tier, disabled, onChange }: {
  tier: SpendCardTierChoice
  disabled: boolean
  onChange: (value: StarterVideoResolution) => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div data-v4-block="spend-tier" data-board="card.tier">
      <NomiSegmented
        density="compact"
        ariaLabel={t('agentPanelV4.spendCard.tier.label')}
        value={tier.selected ?? ''}
        onChange={(value) => onChange(value as StarterVideoResolution)}
        itemClassName="flex-row justify-start text-nomi-ink-80 aria-checked:ring-1 aria-checked:ring-inset aria-checked:ring-nomi-ink"
        options={tier.cells.map(({ value, total }) => {
          const sharper = value === '720p' ? t('agentPanelV4.spendCard.tier.sharper') : ''
          const prefix = total.words === null ? '' : total.atLeast ? '≥' : t('agentPanelV4.spendCard.tier.about')
          const amount = total.words ?? t('agentPanelV4.spendCard.tier.unknown')
          return {
            value,
            disabled,
            ariaLabel: [value, sharper, `${prefix} ${amount}`.trim()].filter(Boolean).join(' '),
            dataAttrs: { 'data-v4-tier': value },
            label: (
              <>
                <span className="flex flex-wrap gap-x-1.5 overflow-hidden text-left" style={NAME}>
                  <span>{value}</span>
                  {sharper ? <span className="font-normal">{sharper}</span> : null}
                </span>
                <span className="flex min-w-0 flex-row-reverse flex-wrap gap-x-1 overflow-hidden tabular-nums" style={LINE}>
                  <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                    {total.words === null ? amount : <SendCostTotalsAmount parts={total.parts} />}
                  </span>
                  {prefix ? <span>{prefix}</span> : null}
                </span>
              </>
            ),
          }
        })}
      />
    </div>
  )
}
