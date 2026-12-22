/**
 * 示例项目「修好一个小机器人」落画布的唯一入口：新手引导与官网演示台共用，不各写一份。
 *
 * 和用户自己的分镜走同一条路、带同一个绑定：先登记分镜方案拿到 design，再 create_canvas_nodes
 * （每个节点 meta 带 storyboardDesignId / creationDocumentId，同 storyboardRowActions）→ 把这份方案标为
 * 已落画布 → 挂预置成图。
 *
 * 为什么拆成三步而不是一个函数：引导在「登记方案」和「落画布」之间要演一段拆分镜的讲解，成图又要等主进程落盘；
 * 官网演示台三步连着调即可。落画布那一步**只收 design**——没有 design id 就写不出调用，不会再落出没绑分镜的节点
 * （2026-12-20 之前引导只登记方案、落画布不带 id：列表视图认不出这些节点属于哪份分镜，8 个镜头全进「未分组」、
 * 三张参考卡进「未被引用的素材」）。
 */
import { useWorkbenchStore } from '../workbenchStore'
import type { StoryboardDesign } from '../workbenchTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { applyCanvasToolCall } from '../generationCanvas/agent/applyCanvasToolCall'
import { storyboardPlanToCreateNodesArgs } from '../generationCanvas/agent/storyboardPlan'
import { buildDemoStoryboardPlan } from './demoProject'

/** clientId（kid / robot / rooftop / shot-N）→ 画布上的真实节点 id。 */
export type DemoClientIdToNodeId = Record<string, string>

/**
 * 第一步：把示例分镜方案登记进当前原稿，返回这份方案。
 * null = 当前没有可写的原稿——调用方必须收场，不许拿方案不绑定就落画布。
 */
export function registerDemoStoryboard(): StoryboardDesign | null {
  return useWorkbenchStore.getState().setStoryboardPlan(buildDemoStoryboardPlan())
}

/** 第二步：按这份方案落画布，节点绑到它，方案转「已落画布」。 */
export async function landDemoStoryboard(design: StoryboardDesign): Promise<DemoClientIdToNodeId> {
  const args = storyboardPlanToCreateNodesArgs(design.plan, {
    storyboardDesignId: design.id,
    creationDocumentId: design.documentId,
  })
  const result = (await applyCanvasToolCall('create_canvas_nodes', args)) as { clientIdToNodeId?: DemoClientIdToNodeId }
  useWorkbenchStore.getState().commitStoryboardPlan(design.documentId, design.id)
  return result?.clientIdToNodeId ?? {}
}

/**
 * 第三步：预置成图挂进对应节点（status=success），示例画布即显成片。
 * 图从哪来由调用方给：桌面端是主进程落进本项目的 nomi-local 地址（seedDemoNodeImages），官网演示台是打包产物地址。
 */
export function attachDemoImages(clientIdToNodeId: DemoClientIdToNodeId, imageUrlByClientId: Readonly<Record<string, string>>): void {
  const canvas = useGenerationCanvasStore.getState()
  for (const [clientId, nodeId] of Object.entries(clientIdToNodeId)) {
    const url = imageUrlByClientId[clientId]
    if (url && nodeId) canvas.addNodeResult(nodeId, { id: `demo-${clientId}`, type: 'image', url, createdAt: Date.now() })
  }
}
