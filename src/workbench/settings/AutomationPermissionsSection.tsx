import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'

import { DesignButton, DesignSwitch, StatusBadge } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { McpInfo } from '../../desktop/mcpBridgeTypes'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import type { AutomationPolicySettings } from '../../../electron/shared/contracts/automationPolicyContract'
import { BUILTIN_MCP_CLIENTS } from '../../../electron/shared/mcpClientRegistry'
import { getAssistantBrandIcon } from '../../config/assistantIcons'
import { useMcpUsage } from '../../ui/onboarding/useMcpUsage'
import { ASSISTANT_CLIENT_LABEL, resolveAssistantClient, showAssistantClient, type AssistantClientKey } from '../../ui/onboarding/assistantActivationState'
import { SystemPromptSection } from '../ai/systemPrompt/SystemPromptSection'
import { AssistantBrandLogo, SettingsGroup, SettingsPageHeader, SettingsRow } from './SettingsPrimitives'

const ConnectAssistantCard = lazyWithChunkBoundary('MCP', () =>
  import('../../ui/onboarding/ConnectAssistantCard').then((module) => ({ default: module.ConnectAssistantCard })),
)

type Props = {
  settings: AutomationPolicySettings
  onChange: (patch: Partial<AutomationPolicySettings>) => void
}

type McpConnectionSnapshot =
  | { phase: 'ready'; info: McpInfo }
  | { phase: 'unavailable'; info: null }

function readMcpConnectionSnapshot(): McpConnectionSnapshot {
  try {
    const info = getDesktopBridge()?.capability?.mcpInfo?.()
    return info ? { phase: 'ready', info } : { phase: 'unavailable', info: null }
  } catch {
    return { phase: 'unavailable', info: null }
  }
}

export function AutomationPermissionsSection({ settings, onChange }: Props): JSX.Element {
  const { t } = useTranslation()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const backButtonRef = React.useRef<HTMLButtonElement>(null)
  const [page, setPage] = React.useState<'main' | 'mcp' | 'prompt'>('main')
  const usageByClient = useMcpUsage(page === 'main')
  const [selectedClient, setSelectedClient] = React.useState<AssistantClientKey | 'generic' | undefined>(undefined)
  const [mcpSnapshot, setMcpSnapshot] = React.useState<McpConnectionSnapshot>(readMcpConnectionSnapshot)
  const refreshMcpInfo = React.useCallback(() => {
    setMcpSnapshot(readMcpConnectionSnapshot())
  }, [])
  // 「可信发起方」的唯一写入口：住在每张客户端卡的第二个开关里（ConnectAssistantCard），不再是独立一栏。
  const toggleHost = (host: string, enabled: boolean): void => {
    if (host === 'nomi') return
    const next = new Set(settings.trustedHosts)
    if (enabled) next.add(host)
    else next.delete(host)
    onChange({ trustedHosts: ['nomi', ...[...next].filter((item) => item !== 'nomi')] })
  }

  React.useEffect(() => {
    if (page === 'main') return
    const frame = window.requestAnimationFrame(() => backButtonRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [page])

  const openMcpManage = React.useCallback((client?: AssistantClientKey | 'generic') => {
    setSelectedClient(client)
    refreshMcpInfo()
    setPage('mcp')
  }, [refreshMcpInfo])

  const escapeToMain = (event: React.KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    setPage('main')
  }

  if (page === 'prompt') {
    return (
      <div ref={rootRef} className="flex h-full min-h-0 flex-col overflow-hidden" data-settings-section="system-prompt" data-board="settings.system-prompt" onKeyDown={escapeToMain}>
        <SettingsPageHeader
          title={t('settings.ai.systemPrompt.title')}
          onBack={() => setPage('main')}
          backLabel={t('settings.automation.mcp.back')}
          backButtonRef={backButtonRef}
        />
        <div className="min-h-0 flex-1 overflow-y-auto p-4"><SystemPromptSection /></div>
      </div>
    )
  }

  if (page === 'mcp') {
    return (
      <div
        ref={rootRef}
        className="flex h-full min-h-0 flex-col overflow-hidden"
        data-settings-section="mcp-assistant-connections"
        onKeyDown={escapeToMain}
      >
        <SettingsPageHeader
          title={t('settings.automation.mcp.title')}
          onBack={() => setPage('main')}
          backLabel={t('settings.automation.mcp.back')}
          backButtonRef={backButtonRef}
        />

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {mcpSnapshot.phase === 'ready' ? (
            <React.Suspense
              fallback={(
                <div role="status" className="rounded-nomi bg-nomi-ink-05 px-3 py-3 text-caption text-nomi-ink-40">
                  {t('settings.automation.mcp.loading')}
                </div>
              )}
            >
              <ConnectAssistantCard
                info={{ ...mcpSnapshot.info, trustedHosts: settings.trustedHosts }}
                onChanged={refreshMcpInfo}
                onTrustChange={toggleHost}
                initialClient={selectedClient}
                detailMode
              />
            </React.Suspense>
          ) : (
            <div role="status" className="rounded-nomi bg-nomi-ink-05 px-3 py-3 text-caption leading-relaxed text-nomi-ink-60">
              {t('settings.automation.mcp.unavailable')}
            </div>
          )}
        </div>
      </div>
    )
  }

  const info = mcpSnapshot.phase === 'ready' ? mcpSnapshot.info : null
  const visibleClients = info
    ? BUILTIN_MCP_CLIENTS.filter((key) => showAssistantClient(info.clients[key], usageByClient[key]))
    : BUILTIN_MCP_CLIENTS.slice(0, 3)
  const clientsToShow = visibleClients.length > 0 ? visibleClients : BUILTIN_MCP_CLIENTS.slice(0, 3)

  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 flex-col overflow-hidden"
      data-settings-section="automation"
      data-board="settings.automation.mcp-explicit"
    >
      <SettingsPageHeader
        title={t('settings.automation.title')}
        subtitle={t('settings.automation.subtitle')}
      />

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {/* 2026-09-14 删掉了「默认制作模式」三段与「支出与风险边界」整栏（§1.7.1 不放非交互伪设置行）。 */}
        <div>
          <SettingsGroup
            title={t('settings.automation.mcp.clientsGroupTitle')}
            titleId="settings-mcp-title"
            headerRight={(
              <DesignButton
                type="button"
                size="xs"
                variant="default"
                data-settings-action="manage-mcp-connections"
                onClick={() => openMcpManage()}
              >
                {t('settings.automation.mcp.manage')}
              </DesignButton>
            )}
          >
            {clientsToShow.map((key) => {
              const entry = info?.clients[key]
              const status = resolveAssistantClient({
                target: key, entry, usage: usageByClient[key], trustedHosts: settings.trustedHosts,
              })
              const pending = status.box === 'none'
                ? t('settings.automation.mcp.statusDisconnected')
                : status.box === 'broken'
                  ? t('onboardingProviders.assistant.status.broken')
                  : status.box === 'elsewhere' || entry?.configState === 'custom'
                    ? t('onboardingProviders.assistant.status.review')
                    : t('onboardingProviders.assistant.status.configured')
              const label = `${ASSISTANT_CLIENT_LABEL[key]} (MCP)`
              return (
                <SettingsRow
                  key={key}
                  wideHint
                  title={label}
                  subtitle={t('settings.automation.mcp.hint')}
                  leadingLogo={<AssistantBrandLogo icon={getAssistantBrandIcon(key)} size={18} />}
                  trailing={status.headerStatus === 'ok' ? (
                    <StatusBadge tone="success">{t('onboardingProviders.assistant.status.connected')}</StatusBadge>
                  ) : (
                    <span className="text-caption text-nomi-ink-60">{pending}</span>
                  )}
                  chevron
                  onClick={() => openMcpManage(key)}
                  data-mcp-client-row={key}
                />
              )
            })}
            <SettingsRow
              wideHint
              title={t('settings.automation.mcp.genericRowTitle')}
              subtitle={t('settings.automation.mcp.genericRowHint')}
              leadingLogo={<AssistantBrandLogo icon={getAssistantBrandIcon('mcp')} size={18} />}
              chevron
              onClick={() => openMcpManage('generic')}
              data-mcp-client-row="generic"
            />
          </SettingsGroup>
          <p className="mt-2 px-1 text-caption leading-4 text-nomi-ink-60">
            {t('settings.automation.mcp.separationHint')}
          </p>
        </div>

        <SettingsGroup>
          <SettingsRow
            title={t('settings.ai.systemPrompt.title')}
            chevron
            onClick={() => setPage('prompt')}
            dataAttrs={{ 'data-settings-action': 'edit-system-prompt' }}
          />
        </SettingsGroup>

        <SettingsGroup
          title={t('settings.automation.notifications.title')}
          titleId="settings-notifications-title"
        >
          <SettingsRow
            wideHint
            title={t('settings.automation.notifications.system')}
            subtitle={t('settings.automation.notifications.systemHint')}
            trailing={(
              <DesignSwitch
                checked={settings.systemNotifications}
                onChange={(event) => onChange({ systemNotifications: event.currentTarget.checked })}
                aria-label={t('settings.automation.notifications.system')}
              />
            )}
          />
        </SettingsGroup>
      </div>
    </div>
  )
}
