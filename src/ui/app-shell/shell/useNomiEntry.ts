// Nomi 入口的数据那一层（NomiEntryTopbar / NomiCornerEntry 板）：原料 → 长相 + 悬停 / 读屏那一句；store 版再接上开 / 收。
// 画在 ShellNomiEntry.tsx（顶栏开关）和 ShellAgentHost.tsx（右下探头的纸人）；两处、设计实验室、形态探针都从这里拿同一份，不各算各的。
// 状态词只有一份：悬停 / 读屏的那句读 agentPanelV4.dockNeedsConfirm 等（dockStatusLabel），入口上不再有第二份文字。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useResidentActivityStore } from '../../../workbench/ai/residentActivity'
import { requestResidentComposerFocus } from '../../../workbench/ai/residentComposerFocus'
import { dockStatusLabel, type V4DockStatus } from '../../../workbench/ai/v4/agentPanelV4DockStatus'
import { useV4Labels } from '../../../workbench/ai/v4/agentPanelV4Labels'
import { collapseAgent, openAgent, useShownForm, type AgentFormSurface } from './agentFormStore'
import { nomiEntryLook, nomiEntryShortcutPrefix, nomiEntryTooltip, type NomiEntryLook } from './nomiEntryLook'

/** 入口此刻的原料：合并状态（悬停那句中段）、脸状态（不算待确认）、待确认数、未读数（含待确认那几条）、面板开没开。 */
export type NomiEntryState = {
  status: V4DockStatus | null
  face: V4DockStatus | null
  pendingCount: number
  unread: number
  open: boolean
  /** 剪辑页：开关管的是右边那张卡（属性和对话都在里面），提示的字照着说。 */
  card?: boolean
}

/** 原料 → 长相 + 悬停 / 读屏那一句。store 版（useNomiEntry）和设计实验室（NomiEntryPreview）共用这一份。 */
export function useNomiEntryView({ status, face, pendingCount, unread, open, card }: NomiEntryState): {
  look: NomiEntryLook
  label: string
  /** 纸人旁边那句，和悬停那句的中段同一份字。 */
  says: string
} {
  const { t } = useTranslation()
  const labels = useV4Labels()
  // 未读不含等你确认那几条（那几条已经在 pendingCount 里点名）。
  const unreadCount = Math.max(0, unread - pendingCount)
  const look = nomiEntryLook({ face, pendingCount, unreadCount, open })
  const mod = nomiEntryShortcutPrefix(typeof navigator !== 'undefined' ? navigator.platform : '')
  const shortcutHint = `${mod}J`
  const says = status ? dockStatusLabel(status, pendingCount, labels.dock) : labels.dock.idle
  const label = nomiEntryTooltip(look, { pendingCount, unreadCount, open }, {
    open: card ? t('appShell.agent.withShortcut', { label: t('appShell.agent.cardOpen'), shortcut: shortcutHint }) : t('appShell.agent.entryOpen', { shortcut: shortcutHint }),
    collapse: t('appShell.agent.withShortcut', { label: t(card ? 'appShell.agent.cardCollapse' : 'agentPanelV4.collapsePanel'), shortcut: `${mod}\\` }),
    status: says,
    unread: (count) => t('appShell.agent.entryUnread', { count }),
  })
  return { look, label, says }
}

/** 入口要的全部东西：长相、那一句、待确认数、开没开、点一下做什么。只读 residentActivity 的角标投影和这一页的形态。 */
export function useNomiEntry(surface: AgentFormSurface): {
  look: NomiEntryLook
  label: string
  says: string
  pendingCount: number
  open: boolean
  toggle: () => void
} {
  const status = useResidentActivityStore((state) => state.dockStatus)
  const face = useResidentActivityStore((state) => state.dockFaceStatus)
  const pendingCount = useResidentActivityStore((state) => state.dockPendingCount)
  const unread = useResidentActivityStore((state) => state.dockUnreadCount)
  const open = useShownForm(surface) !== 'collapsed'
  const { look, label, says } = useNomiEntryView({ status, face, pendingCount, unread, open, card: surface === 'preview' })
  const toggle = React.useCallback(() => {
    if (open) {
      collapseAgent(surface)
      return
    }
    openAgent(surface)
    requestResidentComposerFocus()
  }, [open, surface])
  return { look, label, says, pendingCount, open, toggle }
}
