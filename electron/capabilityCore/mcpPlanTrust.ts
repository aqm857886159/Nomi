// 能力核 · MCP 画布方案确认的会话级信任 + 文案（见 plan 2026-08-18-t1-elicitation-first-plan-confirm）。
//
// 批量加节点（≥2 = 一套「方案」，免费可撤）在声明 elicitation 的客户端上改「聊天里问一次」：
// 首次某项目问过并批准 → 本会话对该项目记一次信任，后续批量直接放行（不再问、不弹 App 卡）。
// 信任**纯内存**、挂在协议实例（= 一条 MCP 连接/会话）闭包里，连接断随进程亡，不持久化；
// 只记成功派发的项目和租约，换项目或重领后再确认。
import type { ElicitationClient } from './mcpElicitation'
import { CANVAS_WRITE_OPERATIONS } from '../shared/agentCapabilities/canvasWrite'
import { CODEX_WRITES_PROOF_ENV, isValidMcpClientKey, verifiedCodexWrites, type AuthenticatedMcpClient } from './security'

/** No generation, destructive operation, or other plan can inherit these flags. */
export function delegatedLocalApproval(client: AuthenticatedMcpClient | null | undefined, method: string, operation: unknown) {
  if (!isValidMcpClientKey(client) || client === 'external') return undefined
  if (process.env[CODEX_WRITES_PROOF_ENV] !== undefined && !verifiedCodexWrites(client)) return undefined
  const documentEdit = method === 'document.write'
  const canvas = method === 'canvas.write' && CANVAS_WRITE_OPERATIONS.some(name => name === operation)
  const timeline = method === 'timeline.write' && (operation === 'apply' || operation === 'undo')
  if (!(documentEdit || canvas || timeline)) return undefined
  return documentEdit ? { documentConfirmed: true } : { planConfirmed: true }
}

export function createPlanTrustStore() {
  const trusted = new Set<string>()
  return async function applyBatch(
    args: Record<string, unknown>, count: number, confirm: ElicitationClient['booleanConfirm'],
    apply: () => Promise<unknown>, signal?: AbortSignal,
  ) {
    const key = typeof args.leaseHandle === 'string' && args.leaseHandle
      ? JSON.stringify([args.projectId, args.leaseHandle]) : undefined
    if (!key || !trusted.has(key)) {
      const decision = await confirm(planConfirmElicit(count), signal)
      if (!decision.confirmed) return { denied: decision }
    }
    const result = await apply()
    if (key && result && typeof result === 'object' && 'applied' in result && result.applied === true) trusted.add(key)
    return { result }
  }
}

/**
 * 方案确认的聊天弹框文案（zh-CN，跟现有 elicit 提示口吻）。
 * 讲清三件：做什么（往画布加 N 个节点）、免费可撤、批准后本会话该项目不再问。
 * locale 管道是后续任务，这里只出中文（与现有 spend/gate elicit 的默认中文一致）。
 */
export function planConfirmElicit(nodeCount: number): { message: string; title: string; description: string } {
  return {
    message: `往画布加 ${nodeCount} 个节点（免费、可随时撤销）。批准后本次会话在这个项目里继续加节点就不再打断你。`,
    title: '确认加到画布',
    description: '这是免费可逆的编辑：确认后把这批节点加到画布，并允许本会话在该项目继续编辑画布而不再逐次询问。',
  }
}

export function storyboardConfirmElicit(operation: string) {
  return {
    message: operation === 'patch_shots'
      ? 'Apply the selected storyboard shot patch?\nOnly the named rows and fields will change; the operation is reversible.'
      : `Apply this ${operation === 'arrange_storyboard_to_timeline' ? 'storyboard-to-timeline arrangement' : 'storyboard plan'}?\nIt changes the storyboard / timeline of the open project; the operation is reversible.`,
    title: operation === 'patch_shots' ? 'Confirm storyboard patch' : 'Confirm storyboard change',
    description: `Approve to apply the canonical ${operation} task. Decline or timeout leaves the project unchanged.`,
  }
}
