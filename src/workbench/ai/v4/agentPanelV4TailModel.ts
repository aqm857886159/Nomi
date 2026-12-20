// 回复尾状态行的纯逻辑（P0-U1 板）：吃的那一份、用时怎么写、什么算「还在跑」。
// 和组件分文件：组件文件只导出组件（react-refresh），这几样面板和测试也要用。
import type { LaneActivity } from '../../../../electron/shared/agentLane/laneActivity'

/** 回复尾状态行吃的那一份：主进程的本轮活动，加上工具名的人话（和回执同一张显示名表）。 */
export type V4TailView = Readonly<{ activity: LaneActivity; toolLabel?: string }>

export type Translate = (key: string, options?: Record<string, unknown>) => string

/** 本轮用时：60 秒内 `42s`，满 60 秒 `3m 05s`，满 1 小时 `1h 02m`（P0-U1 设计卡「6 态定稿文案」）。 */
export function formatTailElapsed(ms: number, t: Translate): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total < 60) return t('agentPanelV4.tailStatus.elapsedSeconds', { s: total })
  if (total < 3600) {
    return t('agentPanelV4.tailStatus.elapsedMinutes', { m: Math.floor(total / 60), ss: String(total % 60).padStart(2, '0') })
  }
  return t('agentPanelV4.tailStatus.elapsedHours', { h: Math.floor(total / 3600), mm: String(Math.floor(total / 60) % 60).padStart(2, '0') })
}

/** 「回到最新」上的呼吸点读同一份：这一轮还没落定（在跑的几态）才亮。 */
export function tailIsLive(activity: LaneActivity): boolean {
  return activity.kind === 'thinking' || activity.kind === 'tool' || activity.kind === 'synthesizing'
    || activity.kind === 'streaming' || activity.kind === 'retrying'
}
