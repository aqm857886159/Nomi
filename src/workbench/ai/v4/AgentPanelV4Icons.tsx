// Agent 面板 v4 · icon ↔ 动词的**唯一**映射（定稿 Process 板下半张表）。
//
// 规则（照抄定稿）：icon 标的是**动的那个对象**（文稿 / 时间轴 / 节点 / 图 / 视频 / 音频），
// 不是具体工具名——用户不认识 `read_timeline`，认识「时间轴」。「读」「写」由动词说，不占 icon。
// 状态永远在行尾，只用 spinner / ✓ / ⚠ 三个，不用 icon 表达状态。
//
// 明令禁用（定稿画的虚线框）：机器人头、闪光「AI」、芯片「模型」、纯转圈无文字、沙漏。
// 例外（2026-12-13 Mac 协调拍板）：模型切换弹层（AgentPanelV4ModelPopover）图片/视频默认首行「自动选 / Auto」
// 选用 IconSparkles（与 StoryboardPlanStrategyPanel / CustomCallEditor 同词义，取代与「定位」冲突的 IconFocus2），
// ACTION_ICONS 动词映射仍严守禁令不变。
// 这份表就是那条禁令的执行处——任何积木要 icon 都从这里取，不在组件里各写各的三元表达式。
import React, { type JSX } from 'react'
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowUp,
  IconBolt,
  IconBooks,
  IconBrain,
  IconBulb,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconExternalLink,
  IconFileText,
  IconFocus2,
  IconHandStop,
  IconHistory,
  IconLayersSubtract,
  IconLayoutSidebarRightCollapse,
  IconListCheck,
  IconLoader2,
  IconMessage,
  IconMovie,
  IconMusic,
  IconPackage,
  IconPaperclip,
  IconPencil,
  IconPhoto,
  IconPlug,
  IconPlus,
  IconRefresh,
  IconScissors,
  IconSearch,
  IconSparkles,
  IconTimeline,
  IconTransitionRight,
  IconX,
  type Icon,
} from '@tabler/icons-react'
import type { LaneActionOutcome } from '../../../../electron/shared/agentLane/laneToolNextAction'
import type { PermissionTier, V4ActionFamily, V4ToolStatus } from './agentPanelV4Types'

/** 家族 → Tabler 组件。逐项对着定稿样张 `_tabler.json` 的 path 反查得到，不是凭名字猜的。 */
const ACTION_ICONS: Readonly<Record<V4ActionFamily, Icon>> = {
  think: IconBrain,
  document: IconFileText,
  timeline: IconTimeline,
  canvas: IconLayersSubtract,
  search: IconSearch,
  write: IconPencil,
  image: IconPhoto,
  video: IconMovie,
  audio: IconMusic,
  edit: IconScissors,
  transition: IconTransitionRight,
  skill: IconPackage,
  plan: IconListCheck,
  export: IconDownload,
  attachment: IconPaperclip,
  layout: IconLayoutSidebarRightCollapse,
  spend: IconBolt,
  credential: IconPlug,
  question: IconMessage,
}

export function ActionIcon({ action, size = 14 }: { action: V4ActionFamily; size?: number }): JSX.Element {
  const Glyph = ACTION_ICONS[action]
  return <Glyph size={size} aria-hidden="true" />
}

/** 默认档是一只手，只放图标；切到「直接生成」才带上字，一直看得见——这就是它开着的记号，没有别的提醒条。 */
export function PermissionIcon({ tier }: { tier: PermissionTier }): JSX.Element {
  const Glyph = tier === 'direct' ? IconBolt : IconHandStop
  return <Glyph size={16} className="shrink-0" aria-hidden="true" />
}

/** 定稿 `.spin`：12px 圆环，accent 顶边转。`motion-reduce` 下不转（无障碍）。 */
export function StatusSpinner({ size = 12 }: { size?: number }): JSX.Element {
  return <IconLoader2 size={size} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
}

/** 行尾状态：只有 spinner / ✓ / ⚠ 三个。output-denied 是用户点的「不要」，用 ×。✓ 只给真做成的。 */
export function ToolStatusIcon({ status, outcome, size = 12 }: { status: V4ToolStatus; outcome?: LaneActionOutcome; size?: number }): JSX.Element | null {
  if (status === 'approval-requested' || (status === 'output-available' && outcome !== 'done')) return null
  if (status === 'output-error') return <IconAlertTriangle size={size} aria-hidden="true" />
  if (status === 'output-denied') return <IconX size={size} aria-hidden="true" />
  if (status === 'output-available') return <IconCheck size={size} aria-hidden="true" />
  return <StatusSpinner size={size} />
}

export {
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowUp,
  IconBooks,
  IconBulb,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconExternalLink,
  IconFocus2,
  IconHistory,
  IconLayoutSidebarRightCollapse,
  
  IconPackage,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconX,
}
