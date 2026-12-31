// 权限菜单的接线：「直接生成」那一行要说清以后视频按哪一档、一条多少钱（只有没定过默认视频模型的新装的人有这一句）。
//
// 还没切时说卡上此刻选中的那一格；没有卡、或已经切了，按记住的那一格展示估价。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { getUnpickedVideoResolution, subscribeGenerationModelDefaults } from '../../generationCanvas/model/generationModelDefaults'
import { priceOrUnknown, priceTotalsText } from '../../generationCanvas/spend/sendCostFormat'
import { useSendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import { STARTER_CLIP_SECONDS, useStarterClipPrice } from '../../generationCanvas/spend/useStarterClipPrice'
import { V4PermissionPopover } from './AgentPanelV4Composer'
import { previewTotalsWhenReady } from './spendCardMoney'
import type { PermissionTier } from './agentPanelV4Types'

export function AgentPanelPermissionMenu({ permission, onCard, onSelect }: {
  permission: PermissionTier
  /** 确认卡此刻停在哪一格；没有卡、或几条不在同一格上 = null。 */
  onCard: StarterVideoResolution | null
  onSelect: (tier: PermissionTier) => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const remembered = React.useSyncExternalStore(subscribeGenerationModelDefaults, getUnpickedVideoResolution, getUnpickedVideoResolution)
  const resolution = remembered && permission !== 'direct' ? onCard ?? remembered : remembered
  const { vendorKey, quote, pending } = useStarterClipPrice(resolution)
  const say = (): string => {
    const totals = previewTotalsWhenReady(pending ? undefined : [{ vendorKey: vendorKey ?? '', price: quote }])
    const printed = totals && priceTotalsText(totals, i18n.language, unit, t)
    const price = printed && priceOrUnknown(printed, t)
    if (!price) return t('agentPanelV4.permissionLine.directTier', { resolution })
    return printed?.amount
      ? t('agentPanelV4.permissionLine.directAt', { resolution, seconds: STARTER_CLIP_SECONDS, price })
      : t('agentPanelV4.permissionLine.directUnpriced', { resolution, price })
  }
  return <V4PermissionPopover permission={permission} onSelect={onSelect} {...(resolution ? { directAt: say() } : {})} />
}
