import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchIconButton } from '../../../design'
import { IconPointer } from '../../../vendor/tablerIcons'
import { cn } from '../../../utils/cn'
import { stopPointing, usePointing } from './pointedThings'

/** 「指一处」：按下以后，画布上拖一处、点一张卡、点时间轴一段，都写进句子里。再按一次、按 Esc、发出去就停。 */
export function PointButton({ onClick }: { onClick: () => void }): JSX.Element {
  const { t } = useTranslation()
  const pointing = usePointing((state) => state.pointing)
  React.useEffect(() => {
    if (!pointing) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      stopPointing()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [pointing])
  return (
    <TooltipProvider delayDuration={250} disableHoverableContent>
      <Tooltip>
        <TooltipTrigger asChild>
          <WorkbenchIconButton size="sm" icon={<IconPointer aria-hidden="true" />} label={t('agentPanelV4.pointing.start')} title="" data-v4-control="point" aria-pressed={pointing}
            onMouseDown={(event) => event.preventDefault()} onClick={onClick}
            className={cn('shrink-0 rounded-nomi-sm', pointing ? 'bg-nomi-ink text-nomi-paper hover:bg-nomi-ink hover:text-nomi-paper' : 'text-nomi-ink-80 hover:bg-nomi-ink-05')} />
        </TooltipTrigger>
        <TooltipContent side="top">{t('agentPanelV4.pointing.start')}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
