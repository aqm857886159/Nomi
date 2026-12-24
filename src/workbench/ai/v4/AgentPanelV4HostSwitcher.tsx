import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdapterInstallProgress } from '../../../../electron/agentHost/acpAdapterStore'
import type { AcpHostState } from '../../../../electron/agentHost/acpHost'
import type { AcpDiscoveredAgent, AcpHostId } from '../../../../electron/shared/agentHost/acpHostContracts'
import { getAssistantBrandIcon } from '../../../config/assistantIcons'
import {
  DesignBadge,
  DesignProgress,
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
  adapterProgress?: AdapterInstallProgress | null
  errorMessage?: string | null
  nomiHeaderFace?: React.ReactNode
  compact?: boolean
  onSelectHost: (hostId: AcpHostId) => void
  onCopyInstallCommand: (command: string, agentId: AcpDiscoveredAgent['id']) => void
  onReconnect?: () => void
  copiedAgentId?: AcpDiscoveredAgent['id'] | null
}>

function BrandGlyph({ hostId, size = 16 }: { hostId: AcpHostId; size?: number }): JSX.Element {
  if (hostId === 'nomi') return <NomiLogoMark size={size} className="shrink-0" />
  const icon = getAssistantBrandIcon(hostId)
  return <img src={icon.src} alt="" aria-hidden="true" width={size} height={size} className={cn('shrink-0 object-contain', icon.monochrome && 'dark:invert')} />
}

function makeBrandIconComponent(hostId: AcpHostId) {
  return function HostIcon({ className }: { className?: string }) {
    return <span className={cn('inline-flex size-4 shrink-0 items-center justify-center', className)}><BrandGlyph hostId={hostId} size={15} /></span>
  }
}

function adapterProgressText(progress: AdapterInstallProgress | null, t: (key: string) => string) {
  const label = progress
    ? t(progress.phase === 'verifying' ? 'agentPanelV4.acpHost.adapterVerifying' : progress.phase === 'extracting' ? 'agentPanelV4.acpHost.adapterExtracting' : 'agentPanelV4.acpHost.adapterDownloading')
    : t('agentPanelV4.acpHost.connectingBadge')
  const pct = progress?.totalBytes ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100)) : null
  return { label, pct }
}

/** Slim full-width bar rendered right below the panel header so host names never crush to `C...`. */
export function AcpHostProgressBar({ hostState, adapterProgress }: Readonly<{ hostState: AcpHostState; adapterProgress: AdapterInstallProgress | null }>): JSX.Element | null {
  const { t } = useTranslation()
  if (hostState !== 'connecting' && !adapterProgress) return null
  const { label, pct } = adapterProgressText(adapterProgress, t)
  return (
    <div
      role="status"
      aria-live="polite"
      data-acp-adapter-progress={adapterProgress?.phase ?? 'connecting'}
      className="flex shrink-0 items-center gap-2 border-b border-nomi-line-soft px-3 py-1.5"
    >
      <NomiLoadingMark size={14} label={label} className="shrink-0" />
      <span className="shrink-0 text-micro text-nomi-ink-60">{pct !== null ? `${label} ${pct}%` : label}</span>
      {pct !== null ? (
        <DesignProgress
          value={pct}
          size="xs"
          color="var(--nomi-accent)"
          className="min-w-0 flex-1"
          classNames={{ root: 'bg-nomi-ink-10', section: 'bg-nomi-accent' }}
        />
      ) : null}
    </div>
  )
}

export function AgentPanelV4HostSwitcher({
  activeHostId, agents, hostState, adapterProgress = null, errorMessage = null,
  nomiHeaderFace, compact = false, onSelectHost, onCopyInstallCommand, onReconnect, copiedAgentId = null,
}: AgentPanelV4HostSwitcherProps): JSX.Element {
  const { t } = useTranslation()
  const activeAgent = activeHostId === 'nomi' ? null : agents.find((agent) => agent.id === activeHostId) ?? null
  const installed = agents.filter((agent) => agent.installed)
  const uninstalled = agents.filter((agent) => !agent.installed)
  const checkGlyph = <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="text-nomi-ink" aria-hidden="true" />
  const items: WorkbenchMenuNode[] = [{
    kind: 'group', id: 'built-in', label: t('agentPanelV4.acpHost.builtInGroup'),
    items: [{
      id: 'host-nomi', label: 'Nomi', description: t('agentPanelV4.acpHost.nomiSummary'), icon: makeBrandIconComponent('nomi'),
      trailing: activeHostId === 'nomi' ? checkGlyph : undefined,
      dataAttributes: { 'data-acp-host-option': 'nomi', 'data-acp-installed': 'true' },
      onSelect: () => onSelectHost('nomi'),
    }],
  }]
  if (installed.length > 0) {
    items.push({ kind: 'separator', id: 'sep-installed' })
    items.push({
      kind: 'group', id: 'installed', label: t('agentPanelV4.acpHost.installedGroup'),
      items: installed.map((agent) => ({
        id: `host-${agent.id}`, label: agent.displayName, description: t('agentPanelV4.acpHost.readyLocal'),
        icon: makeBrandIconComponent(agent.id),
        trailing: (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-nomi-success" aria-hidden="true" />
            {activeHostId === agent.id ? checkGlyph : null}
          </span>
        ),
        dataAttributes: { 'data-acp-host-option': agent.id, 'data-acp-installed': 'true' },
        onSelect: () => onSelectHost(agent.id),
      })),
    })
  }
  if (uninstalled.length > 0) {
    items.push({ kind: 'separator', id: 'sep-uninstalled' })
    items.push({
      kind: 'group', id: 'uninstalled', label: t('agentPanelV4.acpHost.notInstalledGroup'),
      items: uninstalled.map((agent) => ({
        id: `host-install-${agent.id}`, label: agent.displayName, description: agent.installCommand,
        icon: copiedAgentId === agent.id ? IconCheck : IconCopy,
        trailing: copiedAgentId === agent.id ? t('agentPanelV4.acpHost.copiedCommand') : t('agentPanelV4.acpHost.copyCommand'),
        closeOnSelect: false, dataAttributes: { 'data-acp-host-option': agent.id, 'data-acp-installed': 'false' },
        onSelect: (event) => { event.preventDefault(); onCopyInstallCommand(agent.installCommand, agent.id) },
      })),
    })
  }
  const trigger = (
    <WorkbenchButton
      variant="text" size="md" chevron
      className={cn('h-8 min-w-0 shrink rounded-nomi-sm px-1.5 text-body-sm font-semibold text-nomi-ink hover:bg-nomi-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink', WORKBENCH_MENU_TRIGGER_OPEN_CLASS)}
      aria-label={t('agentPanelV4.acpHost.switcherAria')}
      data-board="acp.header.host-switcher" data-acp-active-host={activeHostId}
    >
      {activeHostId === 'nomi' && nomiHeaderFace ? nomiHeaderFace : <BrandGlyph hostId={activeHostId} size={18} />}
      {activeHostId === 'nomi' ? <NomiWordmark fontSize={14} className="shrink-0 text-nomi-ink" /> : <span className="min-w-0 truncate">{activeAgent?.displayName ?? activeHostId}</span>}
    </WorkbenchButton>
  )
  return (
    <span className="inline-flex min-w-0 shrink items-center gap-1.5" data-v4-header-identity="">
      <WorkbenchMenu trigger={trigger} items={items} align="start" ariaLabel={t('agentPanelV4.acpHost.switcherAria')} truncateDescription className="w-[min(360px,calc(100vw-24px))] max-w-[360px]" />
      {hostState === 'connecting' || adapterProgress ? null : activeHostId !== 'nomi' ? (
        hostState === 'disconnected' || hostState === 'error' ? (
          <span className="inline-flex shrink-0 items-center gap-1" title={errorMessage ?? undefined}>
            <DesignBadge tone="danger" size="xs" tt="none" className="normal-case" data-acp-host-state={hostState}>
              <span className="inline-flex items-center gap-1">
                <IconPlugConnectedX size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
                {!compact ? t('agentPanelV4.acpHost.disconnectedBadge') : null}
              </span>
            </DesignBadge>
            {onReconnect ? (
              <WorkbenchIconButton size="sm" iconTier="corner" icon={<IconRefresh aria-hidden="true" />} label={t('agentPanelV4.acpHost.reconnect')} onClick={onReconnect} data-acp-action="reconnect" />
            ) : null}
          </span>
        ) : (
          <DesignBadge tone="success" size="xs" tt="none" className="normal-case" data-acp-host-state={hostState}>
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
      activeHostId={acpHost.activeHostId} agents={acpHost.agents} hostState={acpHost.hostState}
      adapterProgress={acpHost.adapterProgress} errorMessage={acpHost.error}
      nomiHeaderFace={nomiHeaderFace} compact={compact} copiedAgentId={acpHost.copiedAgentId}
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
      prompt={acpHost.pendingPermission} hostName={acpHost.activeHostName}
      onRespond={(requestId, optionId) => { void acpHost.respondPermission(requestId, optionId) }}
    />
  )
}

export function AcpHostComposerBadge({ acpHost }: Readonly<{ acpHost: AcpHostSessionState }>): JSX.Element | null {
  if (acpHost.activeHostId === 'nomi') return null
  return (
    <DesignBadge tone="neutral" size="sm" tt="none" className="min-w-0 max-w-[140px] shrink truncate normal-case" data-acp-composer-badge={acpHost.activeHostId}>
      {acpHost.activeHostName}
    </DesignBadge>
  )
}
