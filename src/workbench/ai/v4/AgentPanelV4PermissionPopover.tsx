// 权限菜单弹层：一行一档，点一下就切，不再弹第二张卡（2026-12-26）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../design'
import { cn } from '../../../utils/cn'
import { IconCheck, PermissionIcon } from './AgentPanelV4Icons'
import { V4Row } from './AgentPanelV4Row'
import { PERMISSION_TIERS, type PermissionTier } from './agentPanelV4Types'

/**
 * 权限菜单：一行一档，点一下就切，不再弹第二张卡（2026-12-26）。每行右边一句说会发生什么；完整的规矩（连着失败会停、
 * 撤销不了的照旧问、按文稿的分镜方案出图每批问一次）停上去看得到。
 *
 * `directAt`：没定过默认视频模型的新装的人，「直接生成」那一行说清以后按哪一档、一条多少钱；别的人写一句通用的。
 */
export function V4PermissionPopover({
  permission,
  onSelect,
  directAt,
}: {
  permission: PermissionTier
  onSelect?: (tier: PermissionTier) => void
  directAt?: string
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <aside
      className="overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper p-0.5 shadow-nomi-md [container-type:inline-size]"
      data-v4-popover="permission"
      data-board="permission.menu"
    >
      <TooltipProvider delayDuration={500} disableHoverableContent>
        <div role="radiogroup" className="flex flex-col" aria-label={t('agentPanelV4.permissionGroup')}>
          {PERMISSION_TIERS.map((tier) => {
            const active = tier === permission
            return (
              <Tooltip key={tier}>
                <TooltipTrigger asChild>
                  <V4Row as="button"
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-tier={tier}
                    data-active={active ? 'true' : undefined}
                    onClick={() => onSelect?.(tier)}
                    className="h-7 w-full cursor-pointer gap-2 whitespace-nowrap rounded-nomi-sm border-0 bg-transparent px-2 text-left text-caption text-nomi-ink hover:bg-nomi-ink-05 [@container_(max-width:329px)]:gap-1.5 [@container_(max-width:329px)]:px-1.5"
                  >
                    {/* 窄的时候放不下行尾那个勾，就让它顶替左边的图标。 */}
                    <span className={cn('inline-flex shrink-0', active && '[@container_(max-width:329px)]:hidden')}><PermissionIcon tier={tier} /></span>
                    {active ? <IconCheck size={16} stroke={2} className="hidden shrink-0 [@container_(max-width:329px)]:block" aria-hidden="true" /> : null}
                    <span className={active ? 'font-semibold' : 'font-medium'}>{t(`agentPanelV4.permission.${tier}`)}</span>
                    <span data-v4-permission-why={tier} className="min-w-0 flex-1 truncate tabular-nums text-nomi-ink-60">
                      {tier === 'direct' && directAt ? (
                        <><span className="[@container_(max-width:329px)]:hidden">{t('agentPanelV4.permissionLine.directLead')}</span>{directAt}</>
                      ) : t(`agentPanelV4.permissionLine.${tier}`)}
                    </span>
                    {active ? <IconCheck size={16} stroke={2} className="shrink-0 [@container_(max-width:329px)]:hidden" aria-hidden="true" /> : null}
                  </V4Row>
                </TooltipTrigger>
                <TooltipContent side="top" data-v4-permission-rules={tier}>
                  {[t(`agentPanelV4.permissionWhy.${tier}`), ...(tier === 'direct' ? [t('agentPanelV4.permissionStillAsks')] : [])].join('\n')}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </TooltipProvider>
    </aside>
  )
}
