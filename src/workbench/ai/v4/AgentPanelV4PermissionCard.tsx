import { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { PermissionOption } from '@agentclientprotocol/sdk'
import type { AcpPermissionPromptPayload } from '../../../../electron/shared/agentHost/acpHostContracts'
import { DesignBadge, WorkbenchButton } from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { IconTerminal2 } from '../../../vendor/tablerIcons'
import { V4SlotShell } from './AgentPanelV4SlotShell'

export type AgentPanelV4PermissionCardProps = Readonly<{
  prompt: AcpPermissionPromptPayload
  hostName: string
  onRespond: (requestId: string, optionId: string | null) => void
}>

function optionLabel(option: PermissionOption, t: (key: string) => string): string {
  if (option.kind === 'allow_once') return t('agentPanelV4.acpHost.allowOnce')
  if (option.kind === 'allow_always') return t('agentPanelV4.acpHost.allowAlways')
  if (option.kind === 'reject_once') return t('agentPanelV4.acpHost.rejectOnce')
  if (option.kind === 'reject_always') return t('agentPanelV4.acpHost.rejectAlways')
  return option.name
}

function optionOrder(kind: PermissionOption['kind']): number {
  if (kind === 'reject_always') return 0
  if (kind === 'reject_once') return 1
  if (kind === 'allow_always') return 2
  if (kind === 'allow_once') return 3
  return 2
}

/**
 * Inline ACP `session/request_permission` card.
 * Intentionally lighter than Nomi's `V4SpendBar` (`border-nomi-line`, neutral badge, `size="sm"`),
 * and does NOT bind Enter auto-confirm.
 */
export function AgentPanelV4PermissionCard({
  prompt,
  hostName,
  onRespond,
}: AgentPanelV4PermissionCardProps): JSX.Element {
  const { t } = useTranslation()
  const titleText = prompt.request.toolCall.title || t('agentPanelV4.acpHost.permissionTitle', { host: hostName })
  const rawInput = prompt.request.toolCall.rawInput
  const commandText = typeof rawInput === 'string'
    ? rawInput
    : rawInput && typeof rawInput === 'object'
      ? JSON.stringify(rawInput)
      : null
  const orderedOptions = [...prompt.request.options].sort((a, b) => optionOrder(a.kind) - optionOrder(b.kind))

  return (
    <V4SlotShell
      kind="approval-reversible"
      waiting={false}
      className="border-nomi-line"
      data-board="acp.slot.permission-card"
      data-acp-permission-request={prompt.requestId}
      title={(
        <span className="flex min-w-0 items-center gap-1.5">
          <IconTerminal2 size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="shrink-0 text-nomi-ink-60" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{titleText}</span>
          <DesignBadge tone="neutral" size="xs" tt="none" className="shrink-0 normal-case">
            {t('agentPanelV4.acpHost.permissionBadge')}
          </DesignBadge>
        </span>
      )}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {orderedOptions.map((option) => (
            <WorkbenchButton
              key={option.optionId}
              size="sm"
              variant={option.kind === 'allow_once' ? 'primary' : 'default'}
              data-acp-permission-option={option.kind}
              onClick={() => onRespond(prompt.requestId, option.optionId)}
            >
              {optionLabel(option, t)}
            </WorkbenchButton>
          ))}
        </div>
      )}
    >
      <div className="flex flex-col gap-1.5 text-caption text-nomi-ink-60">
        <p>{t('agentPanelV4.acpHost.permissionDesc')}</p>
        {commandText ? (
          <code className="block truncate rounded-nomi-sm bg-nomi-ink-05 px-2 py-1 font-mono text-micro text-nomi-ink">
            {commandText}
          </code>
        ) : null}
      </div>
    </V4SlotShell>
  )
}
