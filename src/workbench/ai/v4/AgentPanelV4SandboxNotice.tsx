// 输入框上沿保留对话容量、整理状态、选的模型看不了图与命令沙箱不可用的提示。
// 沙箱未生效时即使选择直接生成，命令也仍需逐条确认。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../../design'
import { V4ContextNotice } from './AgentPanelV4Context'
import { contextNotice } from './agentPanelV4Logic'
import { V4Row } from './AgentPanelV4Row'
import { v4SandboxNoticeText } from './agentPanelV4SandboxReason'
import type { AgentPanelV4Actions } from './useAgentPanelV4Actions'
import type { AgentPanelV4Data } from './useAgentPanelV4Data'

function V4SandboxNotice({ text }: { text: string }): JSX.Element {
  return (
    <V4Row
      as="div"
      className="h-5 shrink-0 px-0.5 text-micro text-nomi-ink-60"
      data-v4-block="sandbox-notice"
    >
      <span className="size-1.5 shrink-0 rounded-pill bg-nomi-ink-20" aria-hidden="true" />
      <span className="min-w-0 truncate">{text}</span>
    </V4Row>
  )
}

/**
 * 选的模型看不了图，旁边就能换。两处用：发之前（他指着画面），和答完之后（`refused` = 服务商退了图）。只提醒，不拦。
 */
export function V4BlindModelNotice({ reason = 'unsupported', onSwitch }: { reason?: 'refused' | 'unsupported'; onSwitch: (from: Element) => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <p role="status" className="m-0 shrink-0 px-0.5 text-caption leading-[18px] text-nomi-warning-ink" data-v4-block="model-cannot-see" data-reason={reason}>
      {reason === 'refused' ? t('agentPanelV4.picturesRefused') : t('agentPanelV4.pointing.cannotSee')}
      <WorkbenchButton variant="text" size="sm" className="ml-1 h-[18px] px-1 text-caption font-semibold text-nomi-warning-ink hover:text-nomi-warning-ink" onClick={(event) => onSwitch(event.currentTarget)}>
        {t('agentPanelV4.pointing.switchModel')}
      </WorkbenchButton>
    </p>
  )
}

export function V4ComposerBanner({ data, actions, written, contextOpen, onSwitchModel }: {
  data: AgentPanelV4Data
  actions: AgentPanelV4Actions
  /** 输入框里有话要发。 */
  written: boolean
  /** 用量弹窗开着。 */
  contextOpen: boolean
  /** 句子里指着画面而选的模型看不了图时才给：打开模型框。 */
  onSwitchModel?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { compacting, sandboxInactive } = data.snapshot.active
  const notice = contextNotice(t, {
    compacting: compacting === true,
    detailsOpen: contextOpen,
    failure: actions.tidyFailure,
    full: data.context.full === true && !data.running && written,
  })
  return (
    <>
      {notice ? <V4ContextNotice {...notice} /> : null}
      {onSwitchModel ? <V4BlindModelNotice onSwitch={onSwitchModel} /> : null}
      {sandboxInactive ? <V4SandboxNotice text={v4SandboxNoticeText(sandboxInactive, t)} /> : null}
    </>
  )
}
