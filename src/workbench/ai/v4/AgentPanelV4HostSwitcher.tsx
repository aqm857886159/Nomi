import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { AcpDiscoveredAgent, AcpHostErrorCode, AcpHostId } from '../../../../electron/shared/agentHost/acpHostContracts'
import { getAssistantBrandIcon } from '../../../config/assistantIcons'
import {
  DesignEmptyState,
  NomiAgentFace,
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
  codexRunning?: boolean
  codexNeedsApproval?: boolean
  nomiHeaderFace?: React.ReactNode
  onSelectHost: (hostId: AcpHostId) => void
  onOpenMenu?: () => void
}>

function BrandGlyph({ hostId, size = 16 }: { hostId: AcpHostId; size?: number }): JSX.Element {
  if (hostId === 'nomi') {
    return <NomiAgentFace variant="mark" size={size} className="shrink-0" />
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

const CODEX_INSTALL_DOCS_URL = 'https://developers.openai.com/codex/cli'

/**
 * Header switcher for S2 (Nomi + Codex only).
 * Flat single-line rows: icon + name + checkmark. Shows Codex background status
 * (`正在做` / `等你确认`) when running or awaiting approval.
 */
export function AgentPanelV4HostSwitcher({
  activeHostId,
  agents,
  codexRunning = false,
  codexNeedsApproval = false,
  nomiHeaderFace,
  onSelectHost,
  onOpenMenu,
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

  const codexLabel = !codexInstalled
    ? t('agentPanelV4.acpHost.codexNotInstalled')
    : codexNeedsApproval
      ? t('agentPanelV4.acpHost.codexNeedsApproval')
      : codexRunning
        ? t('agentPanelV4.acpHost.codexWorking')
        : t('agentPanelV4.acpHost.codexName')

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
      label: codexLabel,
      icon: makeBrandIconComponent('codex'),
      trailing: codexInstalled && activeHostId === 'codex' ? checkGlyph : undefined,
      dataAttributes: {
        'data-acp-host-option': 'codex',
        'data-acp-installed': codexInstalled ? 'true' : 'false',
        ...(codexNeedsApproval ? { 'data-acp-status': 'needs-approval' } : codexRunning ? { 'data-acp-status': 'working' } : {}),
      },
      onSelect: () => {
        onSelectHost('codex')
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
        <span className="min-w-0 truncate">{codex?.displayName ?? t('agentPanelV4.acpHost.codexName')}</span>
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
        className="w-[240px] max-w-[calc(100vw-24px)]"
        onOpenChange={(open) => {
          if (open) onOpenMenu?.()
        }}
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
      codexRunning={acpHost.codexRunning}
      codexNeedsApproval={acpHost.codexNeedsApproval}
      nomiHeaderFace={nomiHeaderFace}
      onSelectHost={(hostId) => { void acpHost.selectHost(hostId) }}
      onOpenMenu={() => { void acpHost.refreshDiscovery?.() }}
    />
  )
}

export function AcpHostPermissionSlot({
  acpHost,
}: Readonly<{
  acpHost: AcpHostSessionState
}>): JSX.Element | null {
  if (acpHost.activeHostId === 'nomi' || !acpHost.pendingPermission) return null
  const callId = acpHost.pendingPermission.request.toolCall.toolCallId
  const priorCall = acpHost.callsById[callId]
  return (
    <AgentPanelV4PermissionCard
      prompt={acpHost.pendingPermission}
      priorContent={priorCall?.content}
      hostName={acpHost.activeHostName}
      onRespond={(requestId, optionId) => { void acpHost.respondPermission(requestId, optionId) }}
    />
  )
}

function errorCopyKey(code: AcpHostErrorCode | null, hasActiveSession: boolean): string {
  if (code === 'not-signed-in') return 'agentPanelV4.acpHost.errorNotSignedIn'
  if (code === 'not-installed') return 'agentPanelV4.acpHost.errorNotInstalled'
  if (code === 'stopped-mid-step') return 'agentPanelV4.acpHost.errorStoppedMidStep'
  if (code === 'start-failed' || code === 'invalid-request') {
    return 'agentPanelV4.acpHost.errorStartFailed'
  }
  return hasActiveSession ? 'agentPanelV4.acpHost.errorStoppedMidStep' : 'agentPanelV4.acpHost.errorStartFailed'
}

export function AcpHostEmptyState(): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="my-auto" data-v4-block="empty" data-acp-empty="codex">
      <DesignEmptyState density="inline" title={t('agentPanelV4.acpHost.emptyTitle')} />
    </div>
  )
}

/** Single-location connecting / error banner rendered directly above the composer when Codex is active. */
export function AcpHostStatusBanner({
  acpHost,
  errorText,
  onRestoreDraft,
}: Readonly<{
  acpHost: AcpHostSessionState
  errorText: string
  onRestoreDraft?: (text: string) => void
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
  const failed = acpHost.hostState === 'disconnected' || acpHost.hostState === 'error' || Boolean(errorText) || Boolean(acpHost.errorCode)
  if (!failed) return null
  const isNotSignedIn = acpHost.errorCode === 'not-signed-in'
  const isNotInstalled = acpHost.errorCode === 'not-installed'
  const message = t(errorCopyKey(acpHost.errorCode, acpHost.flow.length > 0))
  const rawDetail = errorText || acpHost.error || undefined

  const handleAction = () => {
    if (isNotSignedIn) {
      void acpHost.signIn()
      return
    }
    if (isNotInstalled) {
      if (typeof window !== 'undefined') window.open(CODEX_INSTALL_DOCS_URL, '_blank', 'noopener')
      return
    }
    if (acpHost.unfinishedPrompt && onRestoreDraft) {
      const draft = acpHost.consumeUnfinishedPrompt()
      if (draft) onRestoreDraft(draft)
      if (acpHost.hostState === 'disconnected' || acpHost.hostState === 'error') {
        void acpHost.reconnect()
      }
      return
    }
    void acpHost.reconnect()
  }

  return (
    <div
      role="alert"
      data-acp-error="true"
      data-acp-error-code={acpHost.errorCode ?? undefined}
      className={cn(
        'flex items-center gap-2 rounded-nomi-sm border px-3 py-1.5 text-caption',
        isNotInstalled
          ? 'border-nomi-line bg-nomi-ink-05 text-nomi-ink'
          : 'border-nomi-danger-edge bg-nomi-danger-soft text-nomi-danger-ink',
      )}
    >
      <span className="min-w-0 flex-1 break-words" title={rawDetail}>{message}</span>
      <WorkbenchButton
        size="sm"
        variant={isNotSignedIn || isNotInstalled ? 'primary' : 'default'}
        data-acp-action={isNotSignedIn ? 'sign-in' : isNotInstalled ? 'install' : 'retry'}
        onClick={handleAction}
      >
        {isNotSignedIn ? t('agentPanelV4.acpHost.signIn') : isNotInstalled ? t('agentPanelV4.acpHost.installCodex') : t('agentPanelV4.acpHost.retry')}
      </WorkbenchButton>
    </div>
  )
}
