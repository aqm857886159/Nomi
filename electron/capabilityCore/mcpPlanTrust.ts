// 能力核 · MCP 画布方案确认的会话级信任 + 文案（见 plan 2026-08-18-t1-elicitation-first-plan-confirm）。
//
// 批量加节点（≥2 = 一套「方案」，免费可撤）在声明 elicitation 的客户端上改「聊天里问一次」：
// 首次某项目问过并批准 → 本会话对该项目记一次信任，后续批量直接放行（不再问、不弹 App 卡）。
// 信任**纯内存**、挂在协议实例（= 一条 MCP 连接/会话）闭包里，连接断随进程亡，不持久化；
// 只记成功派发的项目和租约，换项目或重领后再确认。
import type { ResultLocale } from './mcpToolResults'
import type { ElicitationClient } from './mcpElicitation'
import { CANVAS_WRITE_OPERATIONS, type CanvasWriteOperation, type CANVAS_WRITE_ELICIT_FIRST_OPERATIONS } from '../shared/agentCapabilities/canvasWrite'
import { CODEX_WRITES_PROOF_ENV, isValidMcpClientKey, verifiedCodexWrites, type AuthenticatedMcpClient } from './security'

/** No generation, irreversible destructive operation, or other plan can inherit these flags. */
export function delegatedLocalApproval(client: AuthenticatedMcpClient | null | undefined, method: string, operation: unknown) {
  if (!isValidMcpClientKey(client) || client === 'external') return undefined
  if (client === 'codex' && process.env[CODEX_WRITES_PROOF_ENV] !== undefined && !verifiedCodexWrites(client)) return undefined
  const documentEdit = method === 'document.write'
  const canvas = method === 'canvas.write' && CANVAS_WRITE_OPERATIONS.some(name => name === operation)
  const timeline = method === 'timeline.write' && (operation === 'apply' || operation === 'undo')
  const canvasMaintenance = method === 'canvas.delete' && (operation === 'delete_canvas_nodes' || operation === 'undo_canvas_delete')
  if (canvasMaintenance) return { confirmation: true }
  if (!(documentEdit || canvas || timeline)) return undefined
  return documentEdit ? { documentConfirmed: true } : { planConfirmed: true }
}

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
  return locale === 'en' ? {
    message: `Add ${nodeCount} nodes to the canvas? This is free and can be undone.`,
    title: 'Add nodes to the canvas',
    description: 'If you approve, Nomi can add more batches to this project in this session without asking again.',
  } : {
    message: `往画布加 ${nodeCount} 个节点（免费、可随时撤销）。批准后本次会话在这个项目里继续加节点就不再打断你。`,
    title: '确认加到画布',
    description: '确认后，本次会话在该项目中继续批量添加节点时不会再次询问。',
  }
}

export function storyboardConfirmElicit(operation: string, locale: ResultLocale = 'zh-CN') {
  const patch = operation === 'patch_shots'
  const arrange = operation === 'arrange_storyboard_to_timeline'
  return locale === 'en' ? {
    message: patch ? 'Update only the selected storyboard shots and fields?'
      : arrange ? 'Arrange these storyboard shots on the timeline?' : 'Apply this storyboard plan to the open project?',
    title: patch ? 'Confirm storyboard patch' : 'Confirm storyboard change',
    description: 'You can undo this edit. Declining or timing out leaves the project unchanged.',
  } : {
    message: patch ? '只修改选中的分镜及指定字段吗？'
      : arrange ? '将这些分镜按顺序排到时间轴上吗？' : '将这份分镜方案应用到当前项目吗？',
    title: patch ? '确认修改选中分镜' : '确认分镜更改',
    description: '这次编辑可以撤销。拒绝或超时都不会修改项目。',
  }
}

type LocalCanvasEdit = Exclude<CanvasWriteOperation, typeof CANVAS_WRITE_ELICIT_FIRST_OPERATIONS[number]>

const editMessages = {
  create_canvas_nodes: ['在当前画布添加节点吗？', 'Add a node to this canvas?'],
  connect_canvas_edges: ['连接这些画布节点吗？', 'Connect these canvas nodes?'],
  tidy_canvas: ['整理画布布局吗？', 'Rearrange the canvas layout?'],
  create_staging_reference: ['在画布上添加场面调度参考吗？', 'Add a staging reference to this canvas?'],
  create_camera_move: ['在画布上添加运镜设计吗？', 'Add a camera move to this canvas?'],
  set_node_prompt: ['修改节点提示词吗？', 'Change the node prompt?'],
  set_node_text: ['修改节点文字吗？', 'Edit the node text?'],
} satisfies Record<LocalCanvasEdit, [string, string]>

export function canvasEditConfirmElicit(operation: LocalCanvasEdit, locale: ResultLocale) {
  const [zh, en] = editMessages[operation]
  return locale === 'en'
    ? { title: 'Confirm canvas edit', message: en, description: 'This local edit is reversible.' }
    : { title: '确认编辑画布', message: zh, description: '这次本地编辑可以撤销。' }
}
