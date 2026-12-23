import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

export const TIMELINE_GENERATION_NODE_DRAG_MIME = 'application/x-tapcanvas-generation-node'

export type TimelineGenerationNodeDragPayload = {
  kind: 'generationNode'
  nodeId: string
  node: GenerationCanvasNode
  resultId?: string
}

function parseJsonPayload(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

export function encodeTimelineGenerationNodeDragPayload(node: GenerationCanvasNode, resultId?: string): string {
  const nodeId = String(node.id || '').trim()
  return JSON.stringify({
    kind: 'generationNode',
    nodeId,
    node,
    ...(resultId ? { resultId } : {}),
  } satisfies TimelineGenerationNodeDragPayload)
}

export function decodeTimelineGenerationNodeDragPayload(value: string): TimelineGenerationNodeDragPayload | null {
  const parsed = parseJsonPayload(value)
  if (!parsed || typeof parsed !== 'object') return null
  const payload = parsed as { kind?: unknown; nodeId?: unknown; node?: unknown; resultId?: unknown }
  if (payload.kind !== 'generationNode' || !payload.node || typeof payload.node !== 'object') return null
  const node = payload.node as GenerationCanvasNode
  const id = typeof payload.nodeId === 'string' && payload.nodeId.trim()
    ? payload.nodeId.trim()
    : typeof node.id === 'string'
      ? node.id.trim()
      : ''
  if (!id) return null
  return {
    kind: 'generationNode',
    nodeId: id,
    node: {
      ...node,
      id,
    },
    ...(typeof payload.resultId === 'string' && payload.resultId.trim() ? { resultId: payload.resultId.trim() } : {}),
  }
}
