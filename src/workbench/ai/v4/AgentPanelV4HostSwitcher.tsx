import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { AcpDiscoveredAgent, AcpHostId } from '../../../../electron/shared/agentHost/acpHostContracts'
import { getAssistantBrandIcon } from '../../../config/assistantIcons'
import {
  NomiLogoMark,
  NomiWordmark,
  WORKBENCH_MENU_TRIGGER_OPEN_CLASS,
  WorkbenchButton,
  WorkbenchMenu,
  type WorkbenchMenuNode,
} from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { IconCheck } from '../../../vendor/tablerIcons'
import type { AcpHostSessionState } from '../acp/useAcpHostSession'
import { AgentPanelV4PermissionCard } from './AgentPanelV4PermissionCard'

export type AgentPanelV4HostSwitcherProps = Readonly<{
  activeHostId: AcpHostId
  agents: readonly AcpDiscoveredAgent[]
  nomiHeaderFace?: React.ReactNode
  onSelectHost: (hostId: AcpHostId) => void
  onOpenSetup: () => void
}>

function BrandGlyph({ hostId, size = 16 }: { hostId: AcpHostId; size?: number }): JSX.Element {
  if (hostId === 'nomi') {
    return <NomiLogoMark size={size} className="shrink-0" />
  }
  const icon = getAssistantBrandIcon(hostId)
  return (
    <img
      src={icon.src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={cn('shrink-0 object-contain', icon.monochrome && 'dark:invert')}
    />
  )
}

function makeBrandIconComponent(hostId: AcpHostId) {
  return function HostIcon({ className }: { className?: string }) {
    return (
      <span className={cn('inline-flex size-4 shrink-0 items-center justify-center', className)}>
        <BrandGlyph hostId={hostId} size={15} />
      </span>
    )
  }
}

function openExternalAssistantSetup(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'automation' } }))
  }
}

/**
 * Header switcher for S2 (Nomi + Codex only).
 * Flat single-line rows: icon + name + checkmark. No subtitles, green dots, group headers,
 * terminal commands, connected badge, or header error pills.
 */
export function AgentPanelV4HostSwitcher({
  activeHostId,
  agents,
  nomiHeaderFace,
  onSelectHost,
  onOpenSetup,
}: AgentPanelV4HostSwitcherProps): JSX.Element {
  const { t } = useTranslation()
  const codex = agents.find((agent) => agent.id === 'codex') ?? null
  const codexInstalled = Boolean(codex?.installed)
  const checkGlyph = (
    <IconCheck
      size={ICON_TIERS.corner.size}
      stroke={ICON_TIERS.corner.stroke}
      className="text-nomi-ink"
      aria-hidden="true"
    />
  )

  const items: WorkbenchMenuNode[] = [
    {
      id: 'host-nomi',
      label: 'Nomi',
      icon: makeBrandIconComponent('nomi'),
      trailing: activeHostId === 'nomi' ? checkGlyph : undefined,
      dataAttributes: { 'data-acp-host-option': 'nomi', 'data-acp-installed': 'true' },
      onSelect: () => onSelectHost('nomi'),
    },
    {
      id: 'host-codex',
      label: codexInstalled ? 'Codex' : t('agentPanelV4.acpHost.codexNotInstalled'),
      icon: makeBrandIconComponent('codex'),
      trailing: codexInstalled && activeHostId === 'codex' ? checkGlyph : undefined,
      dataAttributes: {
        'data-acp-host-option': 'codex',
        'data-acp-installed': codexInstalled ? 'true' : 'false',
      },
      onSelect: () => {
        if (codexInstalled) {
          onSelectHost('codex')
        } else {
          onOpenSetup()
        }
      },
    },
  ]

  const trigger = (
    <WorkbenchButton
      variant="text"
      size="md"
      chevron
      className={cn(
        'h-8 min-w-0 shrink rounded-nomi-sm px-1.5 text-body-sm font-semibold text-nomi-ink hover:bg-nomi-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
        WORKBENCH_MENU_TRIGGER_OPEN_CLASS,
      )}
      aria-label={t('agentPanelV4.acpHost.switcherAria')}
      data-board="acp.header.host-switcher"
      data-acp-active-host={activeHostId}
    >
      {activeHostId === 'nomi' && nomiHeaderFace ? nomiHeaderFace : <BrandGlyph hostId={activeHostId} size={18} />}
      {activeHostId === 'nomi' ? (
        <NomiWordmark fontSize={14} className="shrink-0 text-nomi-ink" />
      ) : (
        <span className="min-w-0 truncate">Codex</span>
      )}
    </WorkbenchButton>
  )

  return (
    <span className="inline-flex min-w-0 shrink items-center gap-1.5" data-v4-header-identity="">
      <WorkbenchMenu
        trigger={trigger}
        items={items}
        align="start"
        ariaLabel={t('agentPanelV4.acpHost.switcherAria')}
        className="w-[220px] max-w-[calc(100vw-24px)]"
      />
    </span>
  )
}

/** React component wrappers so this file only exports components (react-refresh clean). */
export function AcpHostHeaderSlot({
  acpHost,
  nomiHeaderFace,
}: Readonly<{
  acpHost: AcpHostSessionState
  nomiHeaderFace?: React.ReactNode
}>): JSX.Element {
  if (!acpHost.available) {
    return (
      <span className="inline-flex shrink-0 items-center gap-2" data-v4-header-identity="">
        {nomiHeaderFace}
        <NomiWordmark fontSize={14} className="shrink-0 text-nomi-ink" />
      </span>
    )
  }
  return (
    <AgentPanelV4HostSwitcher
      activeHostId={acpHost.activeHostId}
      agents={acpHost.agents}
      nomiHeaderFace={nomiHeaderFace}
      onSelectHost={(hostId) => { void acpHost.selectHost(hostId) }}
      onOpenSetup={openExternalAssistantSetup}
    />
  )
}

export function AcpHostPermissionSlot({
  acpHost,
}: Readonly<{
  acpHost: AcpHostSessionState
}>): JSX.Element | null {
  if (!acpHost.pendingPermission) return null
  return (
    <AgentPanelV4PermissionCard
      prompt={acpHost.pendingPermission}
      hostName={acpHost.activeHostName}
      onRespond={(requestId, optionId) => { void acpHost.respondPermission(requestId, optionId) }}
    />
  )
}

/** Single-location connecting / disconnect banner rendered directly above the composer when an external host is active. */
export function AcpHostStatusBanner({
  acpHost,
  errorText,
}: Readonly<{
  acpHost: AcpHostSessionState
  errorText: string
}>): JSX.Element | null {
  const { t } = useTranslation()
  if (acpHost.activeHostId === 'nomi') return null
  if (acpHost.hostState === 'connecting') {
    return (
      <div role="status" aria-live="polite" data-acp-connecting="true" className="px-1 text-caption text-nomi-ink-60">
        {t('agentPanelV4.acpHost.connecting', { host: acpHost.activeHostName })}
      </div>
    )
  }
  const failed = acpHost.hostState === 'disconnected' || acpHost.hostState === 'error' || Boolean(errorText)
  if (!failed) return null
  const message = errorText
    ? t('agentPanelV4.acpHost.disconnectedError', { host: acpHost.activeHostName, reason: errorText })
    : t('agentPanelV4.acpHost.disconnected', { host: acpHost.activeHostName })
  return (
    <div
      role="alert"
      data-acp-error="true"
      className="flex items-center justify-between gap-2 rounded-nomi-sm border border-nomi-danger-edge bg-nomi-danger-soft px-3 py-1.5 text-caption text-nomi-danger-ink"
    >
      <span className="min-w-0 flex-1 break-words">{message}</span>
      <WorkbenchButton size="sm" variant="default" data-acp-action="retry" onClick={() => { void acpHost.reconnect() }}>
        {t('agentPanelV4.acpHost.retry')}
      </WorkbenchButton>
    </div>
  )
}
