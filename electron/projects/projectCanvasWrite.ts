import { updateProject, type ProjectRecord } from './repository'
import { sameProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding'

type JsonObject = Record<string, unknown>

const asObject = (value: unknown): JsonObject | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null

/**
 * 改盘上项目画布的唯一主人：拿锁内现值的画布，返回要换成的画布；返回 null = 不用改。
 * 盘上合出来的画布不再是界面拍下的那一份，所以连它的范围戳一起去掉。
 */
export function withCanvasOnDisk(record: ProjectRecord, change: (canvas: JsonObject | null) => JsonObject | null): ProjectRecord | null {
  const { generationCanvasScopeStamp: _staleStamp, ...payload } = asObject(record.payload) ?? {}
  const canvas = change(asObject(payload.generationCanvas))
  return canvas ? { ...record, payload: { ...payload, generationCanvas: canvas } } : null
}

function projectBindingOf(record: ProjectRecord): ProjectBinding {
  const raw = record as ProjectRecord & { immutableProjectUuid?: string; projectGeneration?: number }
  return {
    projectId: record.id,
    immutableProjectUuid: raw.immutableProjectUuid ?? '',
    projectGeneration: raw.projectGeneration ?? 0,
  }
}

/** 没打开的项目里一个节点的结果落盘（生成结局等）。节点已经不在、项目不在 = 没写。 */
export async function applyCanvasNodePatch(input: {
  projectId: string
  nodeId: string
  patch: Record<string, unknown>
  expectedBinding?: ProjectBinding
}): Promise<{ applied: boolean }> {
  let applied = false
  await updateProject(input.projectId, (current) => {
    if (input.expectedBinding && !sameProjectAgentBinding(input.expectedBinding, projectBindingOf(current))) {
      throw new Error('project_binding_stale')
    }
    return withCanvasOnDisk(current, (canvas) => {
      const nodes = Array.isArray(canvas?.nodes) ? canvas.nodes as Array<JsonObject | null> : []
      if (!nodes.some((node) => node?.id === input.nodeId)) return null
      applied = true
      return { ...canvas, nodes: nodes.map((node) => (node?.id === input.nodeId ? { ...node, ...input.patch } : node)) }
    })
  })
  return { applied }
}
