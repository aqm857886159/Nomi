// 顶栏最右 Nomi 开关与收起态胶囊的状态映射（Option 2A D7 · 一个角色一个真身）：
//   · 顶栏入口（ShellNomiEntry）永远是安静的 36×36px 侧栏开关（shape = 'toggle'），绝不在顶栏塞压缩版 28px 小人脸或橙色胶囊；
//   · 收起时活小人（48px）住在 ShellAgentHost 右下角胶囊；打开时活小人（38px）住在 AgentPanelV4Panel 头部；
//   · 这里是状态 → 6 姿态（idle / unread / running / needs-confirm / done / failed）、开关角点、悬停文案的唯一计算口。
import type { NomiAgentPose } from '../../../design/identity'
import type { V4DockStatus } from '../../../workbench/ai/v4/agentPanelV4DockStatus'

/** 六种活形象姿态（含 needs-confirm）。 */
export type NomiEntryStatus = NomiAgentPose
/** D7：顶栏开关只呈现侧栏开关态（'toggle'），活形象在右下角胶囊（收起时）与面板头部（打开时）之间移交。 */
export type NomiEntryShape = 'toggle'

export type NomiEntryLook = {
  status: NomiEntryStatus
  shape: NomiEntryShape
  /** 顶栏开关不再画角标（待确认数改由右下角胶囊直接展示）。 */
  badge: string | null
  /** 顶栏开关收起态的可选状态点：待确认（橙）/ 有一步没成（红）/ 未读（蓝）；面板打开时 null。 */
  dot: 'unread' | 'needs-confirm' | 'failed' | null
}

/** 角标封顶 9+。 */
export const NOMI_ENTRY_BADGE_MAX = 9

export function nomiEntryBadgeText(pendingCount: number): string {
  return pendingCount > NOMI_ENTRY_BADGE_MAX ? `${NOMI_ENTRY_BADGE_MAX}+` : String(pendingCount)
}

export function nomiEntryLook({ face, pendingCount, unreadCount, open }: {
  face: V4DockStatus | null
  pendingCount: number
  unreadCount: number
  open: boolean
  roomy?: boolean
}): NomiEntryLook {
  const base: Exclude<NomiEntryStatus, 'unread'> =
    face === 'running' || face === 'done' || face === 'failed' || face === 'needs-confirm' ? face : 'idle'
  const pending = pendingCount > 0
  const status: NomiEntryStatus = pending && base !== 'running'
    ? 'needs-confirm'
    : base === 'idle' && unreadCount > 0
      ? 'unread'
      : base
  if (open) {
    return { status, shape: 'toggle', badge: null, dot: null }
  }
  return {
    status,
    shape: 'toggle',
    badge: null,
    dot: pending ? 'needs-confirm' : base === 'failed' ? 'failed' : unreadCount > 0 ? 'unread' : null,
  }
}

/** 快捷键前缀按平台写：Mac ⌘，其余 Ctrl+（G1）。 */
export function nomiEntryShortcutPrefix(platform: string): string {
  return /Mac/i.test(platform) ? '⌘' : 'Ctrl+'
}

export type NomiEntryTooltipLabels = {
  /** 「打开 Nomi（⌘J）」 */
  open: string
  /** 「收起面板（⌘\）」 */
  collapse: string
  /** 「等你确认 N」 */
  pending: (count: number) => string
  /** 合并状态那句（「Nomi 在这儿」「等你确认 N 条」…） */
  status: string
  /** 「N 条新消息」 */
  unread: (count: number) => string
}

/** 悬停 / 读屏那一句：开关动作 · 合并状态 ·（没有待确认时）N 条新消息。 */
export function nomiEntryTooltip(_look: NomiEntryLook, { pendingCount, unreadCount, open }: { pendingCount: number; unreadCount: number; open: boolean }, labels: NomiEntryTooltipLabels): string {
  const lead = open ? labels.collapse : labels.open
  const unread = pendingCount === 0 && unreadCount > 0 ? labels.unread(unreadCount) : null
  return [lead, labels.status, unread].filter(Boolean).join(' · ')
}
