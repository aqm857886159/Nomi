// 顶栏最右 Nomi 开关与收起态胶囊的状态映射（Option 2A D7 · 一个角色一个真身）：
//   · 顶栏入口（ShellNomiEntry）永远是安静的 36×36px 侧栏开关（shape = 'toggle'），绝不在顶栏塞压缩版 28px 小人脸或橙色胶囊；
//   · 收起时活小人（28 舞台，36×36 小方）住在 ShellAgentHost 右下角；打开时活小人（38px）住在 AgentPanelV4Panel 头部；
//   · 这里是状态 → 6 姿态（idle / unread / running / needs-confirm / done / failed）、容器色调、开关角点、悬停文案的唯一计算口；
//     点的色调表归 NomiAgentFace（nomiAgentPoseDotTone），数字角标归它的槽位（count），这里不再有第二份。
import { nomiAgentPoseDotTone } from '../../../design/agentFaceSlot'
import type { NomiAgentPose } from '../../../design/identity'
import type { V4DockStatus } from '../../../workbench/ai/v4/agentPanelV4DockStatus'

/** 六种活形象姿态（含 needs-confirm）。 */
export type NomiEntryStatus = NomiAgentPose
/** D7：顶栏开关只呈现侧栏开关态（'toggle'），活形象在右下角胶囊（收起时）与面板头部（打开时）之间移交。 */
export type NomiEntryShape = 'toggle'

export type NomiEntryLook = {
  status: NomiEntryStatus
  shape: NomiEntryShape
  /** 右下入口容器的色调：待确认换 warning 底，其余纸面。状态 → 颜色只在这里算。 */
  tone: 'warning' | 'paper'
  /** 顶栏开关收起态的状态点（姿态 → 点的那张表归 NomiAgentFace）；面板打开时 null。 */
  dot: NomiEntryStatus | null
}

export function nomiEntryLook({ face, pendingCount, unreadCount, open }: {
  face: V4DockStatus | null
  pendingCount: number
  unreadCount: number
  open: boolean
}): NomiEntryLook {
  const base: Exclude<NomiEntryStatus, 'unread'> =
    face === 'running' || face === 'done' || face === 'failed' || face === 'needs-confirm' ? face : 'idle'
  const pending = pendingCount > 0
  const status: NomiEntryStatus = pending
    ? 'needs-confirm'
    : base === 'idle' && unreadCount > 0
      ? 'unread'
      : base
  return {
    status,
    shape: 'toggle',
    tone: status === 'needs-confirm' ? 'warning' : 'paper',
    dot: open || !nomiAgentPoseDotTone(status) ? null : status,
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
