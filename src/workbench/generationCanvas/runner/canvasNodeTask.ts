import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { buildDialoguePromptSuffix } from '../agent/storyboardDialogue'
import { effectiveArchetypeMode } from '../nodes/controls/archetypeMeta'
import { resolveTaskArchetype, type CatalogTaskRunOptions } from './catalogTaskResolve'
import { withConnectedTextPrompts } from './connectedTextPrompt'
import { resolveGenerationReferences } from './generationReferenceResolver'
import type { GenerationNodeExecutorContext } from './generationNodeExecutor'

/**
 * 这一次追加在提示词后面的字：QA 定向重试的那一句，加上这一镜的台词（模型的当前方式吃台词才有）。
 * 出高清不带提示词，一个字都不加。
 */
export function sendPromptSuffix(node: GenerationCanvasNode, graph: Required<Pick<GenerationNodeExecutorContext, 'nodes' | 'edges'>>, correction?: string): string {
  const meta = (node.meta || {}) as Record<string, unknown>
  const archetype = resolveTaskArchetype(meta)
  const mode = archetype ? effectiveArchetypeMode(archetype, node, graph).mode : null
  return [correction, buildDialoguePromptSuffix(mode, meta, meta.dialogue)].filter(Boolean).join('\n\n')
}

/**
 * 一个要花钱的节点这一次交给目录的是什么：接上连线文字的节点 + 读好的参考 + 后缀。
 * 真发（下面的执行器）和批量卡点头（`approveCanvasRequests`）都从这里拿，不各拼一份。
 */
export function catalogTaskOf(node: GenerationCanvasNode, context: GenerationNodeExecutorContext): { node: GenerationCanvasNode; options: CatalogTaskRunOptions } {
  const { projectTarget, canvasRun, idempotencyKey, promptSuffix, sampleFinal, regionEdit } = context
  // gate = 付费相关透传（单镜 Run 号 + 幂等键），随各付费 action 一路进 buildCatalogTaskRequest 与「交」。
  const gate = { projectTarget, ...(canvasRun ? { canvasRun } : {}), ...(idempotencyKey ? { idempotencyKey } : {}) }
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  // 出高清只带样片号和清晰度：不读参考、不接文字、不加后缀。
  if (executionKind === 'video' && sampleFinal) return { node, options: { ...gate, sampleFinal } }
  return {
    // 连线文字接进图、视频、3D 的提示词（isTextPromptEdge 的目标面）；声音没有这种边。
    node: executionKind === 'audio' ? node : withConnectedTextPrompts(node, context),
    options: {
      ...gate,
      references: resolveGenerationReferences(node, context),
      referenceContext: { nodes: context.nodes, edges: context.edges },
      ...(promptSuffix ? { promptSuffix } : {}),
      // 改一块的圈图：漏了这一格，发出去就成了整张重画，照样扣钱。
      ...(regionEdit ? { regionEdit } : {}),
    },
  }
}
