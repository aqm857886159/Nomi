import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { LaneThinking, LaneThinkingLevel } from '../../../../electron/shared/agentLane/laneContracts'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../design'
import { cn } from '../../../utils/cn'
import { IconBrain, IconCheck, IconChevronDown } from './AgentPanelV4Icons'
import { V4Row } from './AgentPanelV4Row'

const THINKING_SHORT_KEYS: Readonly<Record<LaneThinkingLevel, string>> = {
  off: 'agentPanelV4.thinkingShort.off',
  minimal: 'agentPanelV4.thinkingShort.minimal',
  low: 'agentPanelV4.thinkingShort.low',
  medium: 'agentPanelV4.thinkingShort.medium',
  high: 'agentPanelV4.thinkingShort.high',
  xhigh: 'agentPanelV4.thinkingShort.xhigh',
  max: 'agentPanelV4.thinkingShort.max',
}

const THINKING_LEVEL_KEYS: Readonly<Record<LaneThinkingLevel, string>> = {
  off: 'agentPanelV4.thinkingLevels.off',
  minimal: 'agentPanelV4.thinkingLevels.minimal',
  low: 'agentPanelV4.thinkingLevels.low',
  medium: 'agentPanelV4.thinkingLevels.medium',
  high: 'agentPanelV4.thinkingLevels.high',
  xhigh: 'agentPanelV4.thinkingLevels.xhigh',
  max: 'agentPanelV4.thinkingLevels.max',
}

const THINKING_DESC_KEYS: Readonly<Record<LaneThinkingLevel, string>> = {
  off: 'agentPanelV4.thinkingLevelDesc.off',
  minimal: 'agentPanelV4.thinkingLevelDesc.minimal',
  low: 'agentPanelV4.thinkingLevelDesc.low',
  medium: 'agentPanelV4.thinkingLevelDesc.medium',
  high: 'agentPanelV4.thinkingLevelDesc.high',
  xhigh: 'agentPanelV4.thinkingLevelDesc.xhigh',
  max: 'agentPanelV4.thinkingLevelDesc.max',
}

export function V4ThinkingControl({
  thinking,
  open = false,
  onToggle,
}: {
  thinking?: LaneThinking
  open?: boolean
  onToggle?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const supportedThinkingLevels = thinking?.supportedLevels ?? ['off']
  const currentThinkingLevel: LaneThinkingLevel = thinking?.level ?? 'off'
  const canConfigureThinking = supportedThinkingLevels.length > 1
  const thinkingActive = canConfigureThinking && currentThinkingLevel !== 'off'
  const thinkingAriaLabel = canConfigureThinking
    ? t('agentPanelV4.thinkingEffortAria', { level: t(THINKING_LEVEL_KEYS[currentThinkingLevel]) })
    : `${t('agentPanelV4.thinkingButton')} · ${t('agentPanelV4.thinkingUnsupported')}`

  return (
    <TooltipProvider delayDuration={250} disableHoverableContent>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex shrink-0" data-v4-thinking-trigger>
            <V4Row
              as="button"
              type="button"
              disabled={!canConfigureThinking}
              aria-disabled={!canConfigureThinking || undefined}
              aria-expanded={canConfigureThinking ? open : undefined}
              aria-label={thinkingAriaLabel}
              onClick={canConfigureThinking ? onToggle : undefined}
              data-v4-control="thinking"
              data-thinking-level={currentThinkingLevel}
              data-board="agent.composer.thinking"
              className={cn(
                'h-7 shrink-0 whitespace-nowrap rounded-nomi-sm px-1.5 text-caption transition-colors',
                !canConfigureThinking
                  ? 'cursor-not-allowed text-nomi-ink-40 opacity-60'
                  : thinkingActive
                    ? 'bg-nomi-accent/10 font-medium text-nomi-accent hover:bg-nomi-accent/15'
                    : 'text-nomi-ink-80 hover:bg-nomi-ink-05',
              )}
            >
              <IconBrain size={16} className="shrink-0" />
              <span className={thinkingActive ? '[@container_(max-width:320px)]:hidden' : '[@container_(max-width:380px)]:hidden'}>
                {thinkingActive ? t(THINKING_SHORT_KEYS[currentThinkingLevel]) : t('agentPanelV4.thinkingButton')}
              </span>
              {canConfigureThinking ? <IconChevronDown size={14} className="shrink-0 [@container_(max-width:380px)]:hidden" /> : null}
            </V4Row>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" data-v4-thinking-hint>
          {canConfigureThinking ? thinkingAriaLabel : t('agentPanelV4.thinkingUnsupported')}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function V4ThinkingPopover({
  thinking,
  onSelect,
}: {
  thinking: LaneThinking
  onSelect?: (level: LaneThinkingLevel) => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <aside
      className="w-[240px] overflow-hidden rounded-nomi border border-nomi-line bg-nomi-paper p-2 shadow-nomi-md"
      data-v4-popover="thinking"
    >
      <div role="radiogroup" className="flex flex-col gap-0.5" aria-label={t('agentPanelV4.thinkingGroup')}>
        {thinking.supportedLevels.map((level) => {
          const active = level === thinking.level
          return (
            <V4Row
              as="button"
              type="button"
              role="radio"
              aria-checked={active}
              key={level}
              data-thinking-option={level}
              data-active={active ? 'true' : undefined}
              onClick={() => onSelect?.(level)}
              className={cn(
                'flex w-full items-center gap-2 rounded-nomi-sm px-2.5 py-1.5 text-left',
                active ? 'bg-nomi-ink-05' : 'hover:bg-nomi-ink-05',
              )}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn('text-caption text-nomi-ink', active && 'font-semibold')}>
                  {t(THINKING_LEVEL_KEYS[level])}
                </span>
                <span className="text-micro text-nomi-ink-60">
                  {t(THINKING_DESC_KEYS[level])}
                </span>
              </span>
              {active ? <IconCheck size={14} className="shrink-0 text-nomi-accent" aria-hidden="true" /> : null}
            </V4Row>
          )
        })}
      </div>
    </aside>
  )
}
