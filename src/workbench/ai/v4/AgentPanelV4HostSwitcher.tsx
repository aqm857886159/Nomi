import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { AcpHostState } from '../../../../electron/agentHost/acpHost'
import type { AcpDiscoveredAgent, AcpHostId } from '../../../../electron/shared/agentHost/acpHostContracts'
import { getAssistantBrandIcon } from '../../../config/assistantIcons'
import {
  DesignBadge,
  NomiLoadingMark,
  NomiLogoMark,
  NomiWordmark,
  WORKBENCH_MENU_TRIGGER_OPEN_CLASS,
  WorkbenchButton,
  WorkbenchIconButton,
  WorkbenchMenu,
  type WorkbenchMenuNode,
} from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { cn } from '../../../utils/cn'
import { IconCheck, IconCopy, IconPlugConnectedX, IconRefresh } from '../../../vendor/tablerIcons'
import type { AcpHostSessionState } from '../acp/useAcpHostSession'
import { AgentPanelV4PermissionCard } from './AgentPanelV4PermissionCard'

export type AgentPanelV4HostSwitcherProps = Readonly<{
  activeHostId: AcpHostId
  agents: readonly AcpDiscoveredAgent[]
  hostState: AcpHostState
  nomiHeaderFace?: React.ReactNode
  compact?: boolean
  onSelectHost: (hostId: AcpHostId) => void
  onCopyInstallCommand: (command: string, agentId: AcpDiscoveredAgent['id']) => void
  onReconnect?: () => void
  copiedAgentId?: AcpDiscoveredAgent['id'] | null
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

export function AgentPanelV4HostSwitcher({
  activeHostId,
  agents,
  hostState,
  nomiHeaderFace,
  compact = false,
  onSelectHost,
  onCopyInstallCommand,
  onReconnect,
  copiedAgentId = null,
}: AgentPanelV4HostSwitcherProps): JSX.Element {
  const { t } = useTranslation()
  const activeAgent = activeHostId === 'nomi' ? null : agents.find((agent) => agent.id === activeHostId) ?? null
  const installed = agents.filter((agent) => agent.installed)
  const uninstalled = agents.filter((agent) => !agent.installed)

  const items: WorkbenchMenuNode[] = [
    {
      kind: 'group',
      id: 'built-in',
      label: t('agentPanelV4.acpHost.builtInGroup'),
      items: [
        {
          id: 'host-nomi',
          label: 'Nomi',
          description: t('agentPanelV4.acpHost.nomiSummary'),
          icon: makeBrandIconComponent('nomi'),
          trailing: activeHostId === 'nomi' ? '✓' : undefined,
          dataAttributes: { 'data-acp-host-option': 'nomi', 'data-acp-installed': 'true' },
          onSelect: () => onSelectHost('nomi'),
        },
      ],
    },
  ]

  if (installed.length > 0) {
    items.push({ kind: 'separator', id: 'sep-installed' })
    items.push({
      kind: 'group',
      id: 'installed',
      label: t('agentPanelV4.acpHost.installedGroup'),
      items: installed.map((agent) => ({
        id: `host-${agent.id}`,
        label: agent.displayName,
        description: t('agentPanelV4.acpHost.readyLocal'),
        icon: makeBrandIconComponent(agent.id),
        trailing: activeHostId === agent.id ? '● ✓' : '●',
        dataAttributes: { 'data-acp-host-option': agent.id, 'data-acp-installed': 'true' },
        onSelect: () => onSelectHost(agent.id),
      })),
    })
  }

  if (uninstalled.length > 0) {
    items.push({ kind: 'separator', id: 'sep-uninstalled' })
    items.push({
      kind: 'group',
      id: 'uninstalled',
      label: t('agentPanelV4.acpHost.notInstalledGroup'),
      items: uninstalled.map((agent) => ({
        id: `host-install-${agent.id}`,
        label: agent.displayName,
        description: agent.installCommand,
        icon: copiedAgentId === agent.id ? IconCheck : IconCopy,
        trailing: copiedAgentId === agent.id ? t('agentPanelV4.acpHost.copiedCommand') : t('agentPanelV4.acpHost.copyCommand'),
        closeOnSelect: false,
        dataAttributes: { 'data-acp-host-option': agent.id, 'data-acp-installed': 'false' },
        onSelect: (event) => {
          event.preventDefault()
          onCopyInstallCommand(agent.installCommand, agent.id)
        },
      })),
    })
  }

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
        <span className="min-w-0 truncate">{activeAgent?.displayName ?? activeHostId}</span>
      )}
    </WorkbenchButton>
  )

  return (
    <span className="inline-flex min-w-0 shrink items-center gap-1.5" data-v4-header-identity="">
      <WorkbenchMenu trigger={trigger} items={items} align="start" ariaLabel={t('agentPanelV4.acpHost.switcherAria')} />
      {activeHostId !== 'nomi' ? (
        hostState === 'connecting' ? (
          <NomiLoadingMark size={14} label={t('agentPanelV4.acpHost.connectingBadge')} />
        ) : hostState === 'disconnected' || hostState === 'error' ? (
          <span className="inline-flex shrink-0 items-center gap-1">
            <DesignBadge tone="danger" size="xs" data-acp-host-state={hostState}>
              <span className="inline-flex items-center gap-1">
                <IconPlugConnectedX size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
                {!compact ? t('agentPanelV4.acpHost.disconnectedBadge') : null}
              </span>
            </DesignBadge>
            {onReconnect ? (
              <WorkbenchIconButton
                size="sm"
                iconTier="corner"
                icon={<IconRefresh aria-hidden="true" />}
                label={t('agentPanelV4.acpHost.reconnect')}
                onClick={onReconnect}
                data-acp-action="reconnect"
              />
            ) : null}
          </span>
        ) : (
          <DesignBadge tone="success" size="xs" data-acp-host-state={hostState}>
            {!compact ? t('agentPanelV4.acpHost.connectedBadge') : '●'}
          </DesignBadge>
        )
      ) : null}
    </span>
  )
}

/** React component wrappers so this file only exports components (react-refresh clean). */
export function AcpHostHeaderSlot({ acpHost, compact, nomiHeaderFace }: Readonly<{
  acpHost: AcpHostSessionState; compact: boolean; nomiHeaderFace?: React.ReactNode
}>): JSX.Element | null {
  if (!acpHost.available) return null
  return (
    <AgentPanelV4HostSwitcher
      activeHostId={acpHost.activeHostId}
      agents={acpHost.agents}
      hostState={acpHost.hostState}
      nomiHeaderFace={nomiHeaderFace}
      compact={compact}
      copiedAgentId={acpHost.copiedAgentId}
      onSelectHost={(hostId) => { void acpHost.selectHost(hostId) }}
      onCopyInstallCommand={acpHost.copyInstallCommand}
      onReconnect={() => { void acpHost.reconnect() }}
    />
  )
}

export function AcpHostPermissionSlot({ acpHost }: Readonly<{ acpHost: AcpHostSessionState }>): JSX.Element | null {
  if (!acpHost.pendingPermission) return null
  return (
    <AgentPanelV4PermissionCard
      prompt={acpHost.pendingPermission}
      hostName={acpHost.activeHostName}
      onRespond={(requestId, optionId) => { void acpHost.respondPermission(requestId, optionId) }}
    />
  )
}

export function AcpHostComposerBadge({ acpHost }: Readonly<{ acpHost: AcpHostSessionState }>): JSX.Element | null {
  if (acpHost.activeHostId === 'nomi') return null
  return (
    <DesignBadge tone="neutral" size="sm" className="min-w-0 max-w-[140px] shrink truncate" data-acp-composer-badge={acpHost.activeHostId}>
      {acpHost.activeHostName}
    </DesignBadge>
  )
}
