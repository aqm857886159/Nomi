import type { LaneConversationRef, LaneSwitchFrom, LaneWorkspaceProjection } from './laneContracts'

/** Identity comes from the same published snapshot as the selected conversation. */
export function laneConversationOf(snapshot: LaneWorkspaceProjection): LaneConversationRef | null {
  if (snapshot.closed) return null
  const lane = snapshot.lanes.find(item => item.laneName === snapshot.active.lane)
  return lane ? { laneName: lane.laneName, sessionId: lane.sessionId } : null
}

/** 确认框关闭和宿主真正切换各核一次。流式更新不变更回复编号。 */
export function laneSwitchStillCurrent(snapshot: LaneWorkspaceProjection, from: LaneSwitchFrom, target?: string): boolean {
  const current = laneConversationOf(snapshot)
  return current?.laneName === from.laneName && current.sessionId === from.sessionId
    && snapshot.active.running === Boolean(from.operationId) && snapshot.active.operationId === from.operationId
    && (target === undefined || snapshot.lanes.some(lane => lane.laneName === target && lane.sessionId === from.targetSessionId))
}
