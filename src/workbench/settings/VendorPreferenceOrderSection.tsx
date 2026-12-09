// 「优先供应商」设置区（设置 → AI 策略）。
//
// 解决的摩擦：同一个模型常常好几家都能跑（Seedream 4.5 在火山方舟 / APIMart / Kie 各有一份）。
// 用户心里通常有一家更信得过——便宜、快、或者额度在那边。以前这件事没有任何地方能表达，
// 只能每开一张卡手动换一次家。这里排一次序，之后自动选家、模型下拉的第一顺位都跟着它。
//
// 为什么家在「AI 策略」而不是「模型」（设计系统 §1.7.2 的分界线）：
//   接入决定「有没有」，策略决定「怎么用」。填 key、连地址是接入（家在「模型」）；
//   「已经接好的几家里默认走哪家」是策略——和它同屏的「新建卡片默认模型」是同一族
//   （那块管默认选哪个**模型**，这块管默认走哪个**供应商**），两块必须住一起，
//   否则「默认用什么」会有两个家（§1.5.2 一功能一个家）。
//
// 只列**已配置**的家：没填 key 的家排进优先级没有意义（排第一也走不了），
// 而且会让人误以为排了就能用。要多一家先去「模型」tab 接入。
import React, { type JSX } from 'react'
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'

import { ICON_TIERS, IconActionButton } from '../../design'
import { saveVendorPreferenceOrder, useVendorPreferenceOrder } from '../common/useVendorPreference'
import { orderConfiguredVendors, type VendorPreferenceEntry } from './vendorPreferenceOrder'
import { SettingsGroup } from './SettingsPrimitives'

export function VendorPreferenceOrderSection({ entries }: { entries: readonly VendorPreferenceEntry[] }): JSX.Element | null {
  const { t } = useTranslation()
  const savedOrder = useVendorPreferenceOrder()
  const ordered = React.useMemo(() => orderConfiguredVendors(entries, savedOrder), [entries, savedOrder])

  // 顺序写在主进程（版本化原子 JSON）。写失败必须**说出来**：这个控件唯一的反馈就是行序变了，
  // 失败时行序不动 = 和「点了没反应」在屏幕上完全一样，用户只会以为按钮坏了。
  const [saveError, setSaveError] = React.useState(false)
  const move = React.useCallback(async (index: number, delta: -1 | 1) => {
    const next = ordered.map((entry) => entry.vendorKey)
    const target = index + delta
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    try {
      await saveVendorPreferenceOrder(next)
      setSaveError(false)
    } catch {
      setSaveError(true)
    }
  }, [ordered])

  // 只有一家（或一家都没有）时整块不出现：一个只能排第一的列表是纯噪音，
  // 而且会诱导用户以为「这里能加供应商」（加的家在「模型」tab）。
  if (ordered.length < 2) return null

  return (
    <div
      data-settings-section="vendor-preference-order"
      data-vendor-preference-order
    >
      <SettingsGroup
        title={t('settings.ai.vendorPreference.title')}
        titleId="settings-vendor-preference-title"
      >
        {saveError ? (
          <div role="alert" data-vendor-preference-error className="px-3 py-2 text-micro leading-4 text-workbench-danger-ink">
            {t('settings.ai.vendorPreference.saveFailed')}
          </div>
        ) : null}
        {ordered.map((entry, index) => (
          <div
            key={entry.vendorKey}
            data-vendor-preference-row={entry.vendorKey}
            className="flex min-h-11 min-w-0 items-center gap-3 px-3 py-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span
                aria-label={t('settings.ai.vendorPreference.rank', { rank: index + 1 })}
                className="grid size-5 shrink-0 place-items-center rounded-full bg-nomi-accent-soft text-micro font-semibold text-nomi-accent"
              >
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 text-body-sm text-nomi-ink [overflow-wrap:anywhere]">{entry.name}</span>
            </div>
            <span className="flex shrink-0 gap-1">
              <IconActionButton
                size={28}
                aria-label={t('settings.ai.vendorPreference.moveUp')}
                title={t('settings.ai.vendorPreference.moveUp')}
                disabled={index === 0}
                onClick={() => { void move(index, -1) }}
                className="!size-7 text-nomi-ink-60 hover:text-nomi-accent disabled:bg-transparent"
                icon={<IconChevronUp size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
              />
              <IconActionButton
                size={28}
                aria-label={t('settings.ai.vendorPreference.moveDown')}
                title={t('settings.ai.vendorPreference.moveDown')}
                disabled={index === ordered.length - 1}
                onClick={() => { void move(index, 1) }}
                className="!size-7 text-nomi-ink-60 hover:text-nomi-accent disabled:bg-transparent"
                icon={<IconChevronDown size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
              />
            </span>
          </div>
        ))}
      </SettingsGroup>
      <p className="mt-2 px-1 text-micro leading-4 text-nomi-ink-60">
        {t('settings.ai.vendorPreference.hint')}
      </p>
    </div>
  )
}
