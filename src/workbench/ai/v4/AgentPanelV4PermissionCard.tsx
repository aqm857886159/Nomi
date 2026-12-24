import { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { PermissionOption } from '@agentclientprotocol/sdk'
import type { AcpPermissionPromptPayload } from '../../../../electron/shared/agentHost/acpHostContracts'
import { WorkbenchButton } from '../../../design'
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
  if (option.kind === 'reject_once') return t('agentPanelV4.acpHost.rejectOnce')
  return option.name
}

/**
 * Inline command permission card for Codex.
 * Only renders single-shot choices (`reject_once`, `allow_once`) because codex-acp overloads
 * `allow_always` across session, execpolicy prefix, and network rules without a structured scope field.
 * Always displays the full command text inside a scrollable block (never truncated).
 */
export function AgentPanelV4PermissionCard({
  prompt,
  hostName,
  onRespond,
}: AgentPanelV4PermissionCardProps): JSX.Element {
  const { t } = useTranslation()
  const rawInput = prompt.request.toolCall.rawInput
  const commandText = typeof rawInput === 'string'
    ? rawInput
    : rawInput && typeof rawInput === 'object'
      ? JSON.stringify(rawInput, null, 2)
      : null

  const visibleOptions = prompt.request.options
    .filter((option) => option.kind === 'reject_once' || option.kind === 'allow_once')
    .sort((a, b) => (a.kind === 'reject_once' ? 0 : 1) - (b.kind === 'reject_once' ? 0 : 1))

  return (
    <V4SlotShell
      kind="approval-reversible"
      waiting={false}
      className="border-nomi-line"
      data-board="acp.slot.permission-card"
      data-acp-permission-request={prompt.requestId}
      title={(
        <span className="flex min-w-0 items-center gap-1.5">
          <IconTerminal2
            size={ICON_TIERS.corner.size}
            stroke={ICON_TIERS.corner.stroke}
            className="shrink-0 text-nomi-ink-60"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">
            {t('agentPanelV4.acpHost.permissionTitle', { host: hostName })}
          </span>
        </span>
      )}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {visibleOptions.map((option) => (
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
      {commandText ? (
        <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-nomi-sm bg-nomi-ink-05 px-2.5 py-1.5 font-mono text-micro text-nomi-ink">
          <code data-acp-permission-command="true">{commandText}</code>
        </pre>
      ) : null}
    </V4SlotShell>
  )
}
