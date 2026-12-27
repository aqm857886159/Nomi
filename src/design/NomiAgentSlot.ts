// 顶栏开关上那个状态点的颜色（nomiEntryLook.dot → DotMark）。
import type { NomiAgentPose } from './identity'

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
