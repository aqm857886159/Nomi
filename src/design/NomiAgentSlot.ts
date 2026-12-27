// Nomi 形象的槽位表（点 / 数字角标）：NomiAgentFigure 画，顶栏开关的点（nomiEntryLook.dot → DotMark）读同一张表（一物一家）。
// 放在 identity.tsx 之外：那个文件只出组件（react-refresh）。
import type { NomiAgentPose } from './identity'

/** 姿态 → 槽位里那个点的色调：脸上的点和顶栏开关的点（nomiEntryLook.dot → DotMark）读同一张表。 */
export type NomiAgentDotTone = 'accent' | 'warning' | 'success' | 'danger'
const AGENT_POSE_DOT_TONE: Partial<Record<NomiAgentPose, NomiAgentDotTone>> = {
  unread: 'accent',
  'needs-confirm': 'warning',
  done: 'success',
  failed: 'danger',
}

export function nomiAgentPoseDotTone(pose: NomiAgentPose): NomiAgentDotTone | null {
  return AGENT_POSE_DOT_TONE[pose] ?? null
}

/** 槽位里数字角标封顶（9+）；悬停与读屏写全数。 */
export const NOMI_ENTRY_BADGE_MAX = 9

export function nomiAgentCountText(count: number): string {
  return count > NOMI_ENTRY_BADGE_MAX ? `${NOMI_ENTRY_BADGE_MAX}+` : String(count)
}

export const NOMI_AGENT_DOT_TONE_CLASS: Record<NomiAgentDotTone, string> = {
  accent: 'bg-nomi-accent',
  warning: 'bg-nomi-warning',
  success: 'bg-nomi-success',
  danger: 'bg-nomi-danger',
}
