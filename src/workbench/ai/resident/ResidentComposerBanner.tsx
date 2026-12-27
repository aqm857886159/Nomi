import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { V4AutoModeBanner } from '../v4/AgentPanelV4AutoMode'
import { V4ContextNotice } from '../v4/AgentPanelV4Context'
import { V4SandboxNotice } from '../v4/AgentPanelV4SandboxNotice'
import { contextNotice } from '../v4/agentPanelV4Logic'
import { v4SandboxNoticeText } from '../v4/agentPanelV4SandboxReason'
import type { AgentPanelAutoMode } from '../v4/useAgentPanelAutoMode'
import type { AgentPanelV4Actions } from '../v4/useAgentPanelV4Actions'
import type { AgentPanelV4Data } from '../v4/useAgentPanelV4Data'

/**
 * 输入框上沿那几条，从上往下：这段对话装了多少、命令沙箱没起来、「全自动」的常驻提醒。
 * 沙箱那条先于「全自动」：它解释的是**另一条为什么不作数**（开着全自动仍逐条问），反过来读就是自相矛盾。
 */
export function ResidentComposerBanner({ data, actions, autoMode, written, contextOpen }: {
  data: AgentPanelV4Data
  actions: AgentPanelV4Actions
  autoMode: AgentPanelAutoMode
  /** 输入框里有话要发。 */
  written: boolean
  /** 用量弹窗开着。 */
  contextOpen: boolean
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
      {sandboxInactive ? <V4SandboxNotice text={v4SandboxNoticeText(sandboxInactive, t)} /> : null}
      {autoMode.bannerVisible ? (
        <V4AutoModeBanner
          label={t('agentPanelV4.permission.direct')}
          note={t('agentPanelV4.autoModeBannerNote')}
          revertLabel={t('agentPanelV4.autoModeBannerRevert')}
          dismissLabel={t('agentPanelV4.autoModeBannerDismiss')}
          onRevert={() => actions.setPermission('request')}
          onDismiss={autoMode.dismissBanner}
        />
      ) : null}
    </>
  )
}
