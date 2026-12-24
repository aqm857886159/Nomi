import { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { PermissionOption, ToolCallContent } from '@agentclientprotocol/sdk'
import type { AcpPermissionPromptPayload } from '../../../../electron/shared/agentHost/acpHostContracts'
import { WorkbenchButton } from '../../../design'
import { ICON_TIERS } from '../../../design/iconTiers'
import { IconPencil, IconTerminal2 } from '../../../vendor/tablerIcons'
import { V4SlotShell } from './AgentPanelV4SlotShell'

export type AgentPanelV4PermissionCardProps = Readonly<{
  prompt: AcpPermissionPromptPayload
  priorContent?: readonly ToolCallContent[] | null
  hostName: string
  onRespond: (requestId: string, optionId: string | null) => void
}>

function optionLabel(option: PermissionOption, t: (key: string) => string): string {
  if (option.kind === 'allow_once') return t('agentPanelV4.acpHost.allowOnce')
  if (option.kind === 'reject_once') return t('agentPanelV4.acpHost.rejectOnce')
  return option.name
}

function isFileEditToolCall(prompt: AcpPermissionPromptPayload): boolean {
  const { kind, rawInput, locations } = prompt.request.toolCall
  if (kind === 'edit' || kind === 'delete' || kind === 'move') return true
  return rawInput == null && Boolean(locations?.length)
}

function extractDiffLines(contents: readonly ToolCallContent[]): string[] {
  const lines: string[] = []
  for (const item of contents) {
    if (item.type === 'diff') {
      lines.push(`--- ${item.path}`)
      if (item.oldText != null) {
        for (const line of item.oldText.split('\n')) lines.push(`- ${line}`)
      }
      for (const line of item.newText.split('\n')) lines.push(`+ ${line}`)
    } else if (item.type === 'content' && item.content.type === 'text' && item.content.text.trim()) {
      lines.push(item.content.text)
    }
  }
  return lines
}

/**
 * Inline permission card for Codex (commands and file edits).
 * Only renders single-shot choices (`reject_once`, `allow_once`) because codex-acp overloads
 * `allow_always` across session, execpolicy prefix, and network rules without a structured scope field.
 * Always displays full command text or file paths/diffs inside a scrollable block (never truncated).
 */
export function AgentPanelV4PermissionCard({
  prompt,
  priorContent,
  hostName,
  onRespond,
}: AgentPanelV4PermissionCardProps): JSX.Element {
  const { t } = useTranslation()
  const toolCall = prompt.request.toolCall
  const fileEdit = isFileEditToolCall(prompt)
  const rawInput = toolCall.rawInput
  const commandText = typeof rawInput === 'string'
    ? rawInput
    : rawInput && typeof rawInput === 'object'
      ? JSON.stringify(rawInput, null, 2)
      : null

  const locations = toolCall.locations?.map((loc) => loc.path).filter(Boolean) ?? []
  const mergedContent = [...(toolCall.content ?? []), ...(priorContent ?? [])]
  const diffText = extractDiffLines(mergedContent).join('\n')

  const visibleOptions = prompt.request.options
    .filter((option) => option.kind === 'reject_once' || option.kind === 'allow_once')
    .sort((a, b) => (a.kind === 'reject_once' ? 0 : 1) - (b.kind === 'reject_once' ? 0 : 1))

  const HeaderIcon = fileEdit ? IconPencil : IconTerminal2
  const titleKey = fileEdit ? 'agentPanelV4.acpHost.permissionEditTitle' : 'agentPanelV4.acpHost.permissionTitle'

  return (
    <V4SlotShell
      kind="approval-reversible"
      waiting={false}
      className="border-nomi-line"
      data-board="acp.slot.permission-card"
      data-acp-permission-request={prompt.requestId}
      data-acp-permission-kind={fileEdit ? 'edit' : 'command'}
      title={(
        <span className="flex min-w-0 items-center gap-1.5">
          <HeaderIcon
            size={ICON_TIERS.corner.size}
            stroke={ICON_TIERS.corner.stroke}
            className="shrink-0 text-nomi-ink-60"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">
            {t(titleKey, { host: hostName })}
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
      {fileEdit ? (
        <div className="flex flex-col gap-1.5">
          {locations.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 font-mono text-micro text-nomi-ink" data-acp-permission-files="true">
              {locations.map((filePath) => (
                <li key={filePath} className="break-all">{filePath}</li>
              ))}
            </ul>
          ) : null}
          {diffText ? (
            <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-nomi-sm bg-nomi-ink-05 px-2.5 py-1.5 font-mono text-micro text-nomi-ink">
              <code data-acp-permission-diff="true">{diffText}</code>
            </pre>
          ) : null}
        </div>
      ) : commandText ? (
        <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-nomi-sm bg-nomi-ink-05 px-2.5 py-1.5 font-mono text-micro text-nomi-ink">
          <code data-acp-permission-command="true">{commandText}</code>
        </pre>
      ) : null}
    </V4SlotShell>
  )
}
