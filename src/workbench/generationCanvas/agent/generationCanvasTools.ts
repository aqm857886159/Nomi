import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { validateReferenceEdge, type EdgeSkipReason } from './referenceEdgeCapability'
import { boxedAreas } from '../regionEdit/regionEditSession'
import { useWorkbenchStore } from '../../workbenchStore'
import { storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { readDirectorSessionProject } from '../nodes/director/directorSessionRegistry'
import { DIRECTOR_NODE_KIND, DIRECTOR_PLAN_META_KEY, DIRECTOR_PROJECT_META_KEY } from '../nodes/director/model/directorNodeMeta'
import { readDirectorPlanMeta } from '../nodes/director/model/directorPreviewState'
import { normalizeDirectorProject } from '../nodes/director/model/directorProject'
import { deriveDirectorOverrides, directorIdentityConflict, readDirectorCompiledBase } from '../nodes/director/model/planOverrides'
import { compiledBaseOf } from '../nodes/director/agent/directorCompiledBase'
import { parseDirectorPlan } from '../../../../electron/shared/director/directorPlanSchema'

export type CreateGenerationNodeToolInput = {
  kind: GenerationNodeKind
  title?: string
  prompt?: string
  position?: { x: number; y: number }
  /** 所属分类（缺省按 kind 推断：角色→cast/场景→scene/其余→shots）。决定卡片归类与镜头编号。 */
  categoryId?: string
  /** bug①：agent 建议的模型/参数（modelKey/modelVendor/archetype/标量参数），写入 node.meta。 */
  meta?: Record<string, unknown>
  /** 不给 = 这种卡的缺省大小。 */
  size?: { width: number; height: number }
  /** 建完选不选中它（缺省选中最后一个）。 */
  select?: boolean
}

/** Renderer-owned document snapshot primitive for local planning and write RMW. */
export function readGenerationCanvasSnapshot() {
  return useGenerationCanvasStore.getState().readSnapshot()
}

/** 找出当前画布上已有创作者手调覆盖的 3D-BOX 节点（只读，不落盘），与 applyDirectorWrite 用同一套判据。 */
function readDirectorHandAdjustedIds(nodes: readonly GenerationCanvasNode[]): string[] {
  const ids: string[] = []
  for (const node of nodes) {
    if (node.kind !== DIRECTOR_NODE_KIND) continue
    const raw = node.meta?.[DIRECTOR_PLAN_META_KEY] as { compiledBase?: unknown } | undefined
    const current = readDirectorSessionProject(node.id) ?? normalizeDirectorProject(node.meta?.[DIRECTOR_PROJECT_META_KEY])
    if (raw && directorIdentityConflict(current) !== undefined) {
      ids.push(node.id)
      continue
    }
    let compiledBase = readDirectorCompiledBase(raw?.compiledBase)
    if (!compiledBase) {
      const meta = readDirectorPlanMeta(node)
      if (!meta) continue
      const parsed = parseDirectorPlan(meta.plan)
      if (!parsed.success) continue
      compiledBase = compiledBaseOf(raw, parsed.data)
    }
    if (deriveDirectorOverrides(compiledBase, current).length > 0) ids.push(node.id)
  }
  return ids
}

/**
 * Agent / MCP 的 canvas.read 源：画布快照 + 他在图上正框着的那一块（`boxedArea`）+ 分镜编号源（`storyboards`）+ 3D-BOX 手调标记（`directorHandAdjustedIds`）。
 * 分镜镜头对模型只报分镜号（「<分镜名> · 镜 03」），编号在 canvasRead 投影里按同一个 owner 解析。
 */
export function readCanvasReadSource() {
  const snapshot = readGenerationCanvasSnapshot()
  const boxed = boxedAreas(snapshot.nodes)
  return {
    ...snapshot,
    nodes: boxed.size === 0 ? snapshot.nodes : snapshot.nodes.map((node) => {
      const boxedArea = boxed.get(node.id)
      return boxedArea ? { ...node, boxedArea } : node
    }),
    storyboards: storyboardLabelSource(useWorkbenchStore.getState().storyboardDesignsByDocumentId),
    directorHandAdjustedIds: readDirectorHandAdjustedIds(snapshot.nodes),
  }
}

export const generationCanvasTools = {
  create_nodes(nodes: CreateGenerationNodeToolInput[]): GenerationCanvasNode[] {
    return useGenerationCanvasStore.getState().addNodes(nodes)
  },
  connect_nodes(edges: Array<Pick<GenerationCanvasEdge, 'source' | 'target' | 'mode' | 'order'>>) {
    // 两道校验,放不行的边都带 reason 进 skipped——applyCanvasToolCall 原样回报给 LLM,它据此纠正:
    //   1. 端点必须真实存在(reason:'dangling')——吊边一旦入 store 会被持久化且永不渲染(连线静默丢失)。
    //   2. 目标模型必须支持这条参考(reason:'source_not_referenceable'/'unsupported_reference',T8)——
    //      否则 character_ref→纯文生模型这类盲连会落库后在生成期被静默丢弃。
    //      文本→图片/视频的通用 reference 边是 prompt 上下文，由 validateReferenceEdge 特判放行。
    const nodeById = new Map(useGenerationCanvasStore.getState().nodes.map((node) => [node.id, node]))
    const skipped: Array<Pick<GenerationCanvasEdge, 'source' | 'target'> & { reason: EdgeSkipReason }> = []
    let connected = 0
    for (const edge of edges) {
      const source = nodeById.get(edge.source)
      const target = nodeById.get(edge.target)
      if (!source || !target) {
        skipped.push({ source: edge.source, target: edge.target, reason: 'dangling' })
        continue
      }
      const verdict = validateReferenceEdge(source, target, edge.mode)
      if (!verdict.ok) {
        skipped.push({ source: edge.source, target: edge.target, reason: verdict.reason })
        continue
      }
      // T1 轨迹语义:mode(first_frame/character_ref/…)随边落 store,
      // 生成期 generationReferenceResolver 按它分流参考槽。
      useGenerationCanvasStore.getState().connectNodes(edge.source, edge.target, edge.mode, undefined, edge.order)
      connected += 1
    }
    return { connected, skipped, edges: useGenerationCanvasStore.getState().edges }
  },
  delete_nodes(nodeIds: string[]): string[] {
    const existing = new Set(useGenerationCanvasStore.getState().nodes.map((node) => node.id))
    const deleted = Array.from(
      new Set(nodeIds.map((id) => String(id || '').trim()).filter((id) => id && existing.has(id))),
    )
    deleted.forEach((id) => useGenerationCanvasStore.getState().deleteNode(id))
    return deleted
  },
  update_node_prompt(nodeId: string, prompt: string) {
    useGenerationCanvasStore.getState().updateNodePrompt(nodeId, prompt)
    return useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId) || null
  },
}
