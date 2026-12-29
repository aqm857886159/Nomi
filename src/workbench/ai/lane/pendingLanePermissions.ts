import pLimit from 'p-limit'
import type { ProjectAgentApprovalPolicy } from '../../../../electron/shared/agentCapabilities/capabilityApprovalPolicy'

// 权限是全局设置，但每次写入都需要有效的项目会话。交接前排完撤回，不能带走排队的授权。
const writes = pLimit(1)
let draining: Promise<void> | undefined

export const permissionPending = () => writes.activeCount > 0 || writes.pendingCount > 0

export function writePermission(mode: ProjectAgentApprovalPolicy['mode'], apply: () => Promise<void>) {
  return writes(() => mode === 'direct' && draining ? undefined : apply())
}

async function drain() {
  // 面板处理每笔失败。队尾标记只等完成，交接期间新点的撤回也要等到。
  while (permissionPending()) await writes(() => undefined)
}

export function flushPermissionWrites() {
  if (!permissionPending()) return
  draining ??= drain().finally(() => { draining = undefined })
  return draining
}
