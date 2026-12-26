import { isRetiredShotTableNode, normalizeShotTableMeta } from '../../electron/shared/canvas/shotTable'
import { stripEphemeralNodeViewState, stripEphemeralTemplateViewState } from './generationCanvas/store/canvasGuards'
import { normalizeWorkbenchDocument } from './workbenchTypes'
import type { GenerationCanvasSnapshot } from './generationCanvas/model/generationCanvasTypes'

export { normalizeWorkbenchDocument }

function isGenerationCanvasSnapshot(input: unknown): input is GenerationCanvasSnapshot {
  if (!input || typeof input !== 'object') return false
  const raw = input as Record<string, unknown>
  return Array.isArray(raw.nodes) && Array.isArray(raw.edges) && Array.isArray(raw.selectedNodeIds)
}

export function normalizeGenerationCanvasSnapshot(input: unknown): GenerationCanvasSnapshot {
  if (!isGenerationCanvasSnapshot(input)) {
    return {
      nodes: [],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    }
  }
  // 已退役的分镜表 / Agent 分镜表节点整个丢掉（同 canvasSnapshotNormalizer），连着它们的边和选中一起收。
  const nodes = input.nodes.filter((node) => !isRetiredShotTableNode(node))
  const alive = new Set(nodes.map((node) => node.id))
  return {
    ...input,
    nodes: nodes.map((node) => {
      const cleaned = stripEphemeralNodeViewState(node)
      return cleaned.kind === 'shot_table'
        ? { ...cleaned, meta: normalizeShotTableMeta(cleaned.meta) }
        : cleaned
    }),
    edges: input.edges.filter((edge) => alive.has(edge.source) && alive.has(edge.target)),
    selectedNodeIds: (input.selectedNodeIds ?? []).filter((id) => alive.has(id)),
    groups: Array.isArray(input.groups) ? input.groups : [],
    ...(Array.isArray(input.workflowTemplates)
      ? { workflowTemplates: input.workflowTemplates.map(stripEphemeralTemplateViewState) }
      : {}),
  }
}
