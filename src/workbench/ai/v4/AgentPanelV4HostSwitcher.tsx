import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { AcpHostState } from '../../../../electron/agentHost/acpHost'
import type { AcpDiscoveredAgent, AcpHostId } from '../../../../electron/shared/agentHost/acpHostContracts'
import { getAssistantBrandIcon } from '../../../config/assistantIcons'
import {
  DesignBadge,
  NomiAgentFace,
  NomiLoadingMark,
  NomiWordmark,
  WORKBENCH_MENU_TRIGGER_OPEN_CLASS,
  WorkbenchMenu,
  type WorkbenchMenuNode,
} from '../../../design'
import type { NomiAgentPose } from '../../../design/identity'
import { cn } from '../../../utils/cn'
import { IconCheck, IconChevronDown, IconCopy, IconPlugConnectedX, IconRefresh } from '../../../vendor/tablerIcons'

export type AgentPanelV4HostSwitcherProps = Readonly<{
  activeHostId: AcpHostId
  agents: readonly AcpDiscoveredAgent[]
  hostState: AcpHostState
  personaFace?: NomiAgentPose
  showLivePersona?: boolean
  compact?: boolean
  onSelectHost: (hostId: AcpHostId) => void
  onCopyInstallCommand: (command: string, agentId: AcpDiscoveredAgent['id']) => void
  onReconnect?: () => void
  copiedAgentId?: AcpDiscoveredAgent['id'] | null
}>

function BrandGlyph({ hostId, size = 16 }: { hostId: AcpHostId; size?: number }): JSX.Element {
  if (hostId === 'nomi') {
    return <NomiAgentFace pose="idle" size={size} className="shrink-0 [&_[data-nomi-agent-body]]:shadow-none" />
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
  personaFace = 'idle',
  showLivePersona = true,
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
    <button
      type="button"
      className={cn(
        'inline-flex h-8 min-w-0 shrink items-center gap-1.5 rounded-nomi-sm px-1.5 text-body-sm font-semibold text-nomi-ink hover:bg-nomi-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
        WORKBENCH_MENU_TRIGGER_OPEN_CLASS,
      )}
      aria-label={t('agentPanelV4.acpHost.switcherAria')}
      data-board="acp.header.host-switcher"
      data-acp-active-host={activeHostId}
    >
      {activeHostId === 'nomi' && showLivePersona ? (
        <span className="relative block size-[38px] shrink-0" aria-hidden="true">
          <NomiAgentFace
            pose={personaFace}
            size={38}
            className="[&_[data-nomi-agent-body]]:shadow-none"
            ringProps={{ 'data-v4-header-progress': true }}
          />
        </span>
      ) : (
        <BrandGlyph hostId={activeHostId} size={18} />
      )}
      {activeHostId === 'nomi' ? (
        <NomiWordmark fontSize={14} className="shrink-0 text-nomi-ink" />
      ) : (
        <span className="min-w-0 truncate">{activeAgent?.displayName ?? activeHostId}</span>
      )}
      <IconChevronDown size={13} stroke={1.75} className="shrink-0 text-nomi-ink-60" aria-hidden="true" />
    </button>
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
                <IconPlugConnectedX size={11} aria-hidden="true" />
                {!compact ? t('agentPanelV4.acpHost.disconnectedBadge') : null}
              </span>
            </DesignBadge>
            {onReconnect ? (
              <button
                type="button"
                className="grid size-6 shrink-0 place-items-center rounded-nomi-sm text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink"
                aria-label={t('agentPanelV4.acpHost.reconnect')}
                onClick={onReconnect}
                data-acp-action="reconnect"
              >
                <IconRefresh size={13} aria-hidden="true" />
              </button>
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
