// 能力核 · MCP 画布方案确认的会话级信任 + 文案（见 plan 2026-08-18-t1-elicitation-first-plan-confirm）。
//
// 批量加节点（≥2 = 一套「方案」，免费可撤）在声明 elicitation 的客户端上改「聊天里问一次」：
// 首次某项目问过并批准 → 本会话对该项目记一次信任，后续批量直接放行（不再问、不弹 App 卡）。
// 信任**纯内存**、挂在协议实例（= 一条 MCP 连接/会话）闭包里，连接断随进程亡，不持久化；
// 只记成功派发的项目和租约，换项目或重领后再确认。
import { desktopT } from '../desktopStrings'
import type { ResultLocale } from './mcpToolResults'
import type { ElicitationClient } from './mcpElicitation'

export function createPlanTrustStore() {
  const trusted = new Set<string>()
  return async function applyBatch(
    args: Record<string, unknown>, count: number, confirm: ElicitationClient['booleanConfirm'],
    apply: () => Promise<unknown>, signal?: AbortSignal, locale: ResultLocale = 'zh-CN',
  ) {
    const key = typeof args.leaseHandle === 'string' && args.leaseHandle
      ? JSON.stringify([args.projectId, args.leaseHandle]) : undefined
    if (!key || !trusted.has(key)) {
      const decision = await confirm(planConfirmElicit(count, locale), signal)
      if (!decision.confirmed) return { denied: decision }
    }
    const result = await apply()
    if (key && result && typeof result === 'object' && 'applied' in result && result.applied === true) trusted.add(key)
    return { result }
  }
}

export function planConfirmElicit(nodeCount: number, locale: ResultLocale = 'zh-CN') {
  return {
    message: desktopT('plan.canvas.message', { nodeCount }, locale),
    title: desktopT('plan.canvas.title', {}, locale),
    description: desktopT('plan.canvas.description', {}, locale),
  }
}

export function storyboardConfirmElicit(operation: string, locale: ResultLocale = 'zh-CN') {
  const patch = operation === 'patch_shots'
  const arrange = operation === 'arrange_storyboard_to_timeline'
  return {
    message: desktopT(patch ? 'plan.storyboard.messagePatch'
      : arrange ? 'plan.storyboard.messageArrange' : 'plan.storyboard.message', {}, locale),
    title: desktopT(patch ? 'plan.storyboard.titlePatch' : 'plan.storyboard.title', {}, locale),
    description: desktopT('plan.storyboard.description', {}, locale),
  }
}
