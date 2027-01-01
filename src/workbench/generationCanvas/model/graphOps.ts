import { readReferenceList } from '../../../../electron/shared/canvas/canvasReferenceList'
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode, GenerationNodeKind } from './generationCanvasTypes'
import {
  getGenerationNodeDefaultSize,
  getGenerationNodeDefaultTitle,
} from './generationNodeKinds'


export function createGenerationNode(input: {
  id: string
  kind: GenerationNodeKind
  title?: string
  x?: number
  y?: number
  prompt?: string
}): GenerationCanvasNode {
  const size = getGenerationNodeDefaultSize(input.kind)
  return {
    id: input.id,
    kind: input.kind,
    title: input.title || getGenerationNodeDefaultTitle(input.kind),
    position: { x: input.x ?? 120, y: input.y ?? 120 },
    size,
    prompt: input.prompt || '',
    references: [],
    history: [],
    status: 'idle',
    meta: {},
  }
}

export function upsertNode(nodes: GenerationCanvasNode[], nextNode: GenerationCanvasNode): GenerationCanvasNode[] {
  const index = nodes.findIndex((node) => node.id === nextNode.id)
  if (index < 0) return [...nodes, nextNode]
  return nodes.map((node) => (node.id === nextNode.id ? { ...node, ...nextNode } : node))
}

export function removeNodes(
  nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
  nodeIds: string[],
): { nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] } {
  const idSet = new Set(nodeIds)
  return {
    nodes: nodes.filter((node) => !idSet.has(node.id)),
    edges: edges.filter((edge) => !idSet.has(edge.source) && !idSet.has(edge.target)),
  }
}

export function createEdgeId(source: string, target: string, order = 0): string {
  // mode 不适合进 id：用户改边标签时 mode 会变，边身份应该稳定。
  // 用 target 内单调 order 作序号，同两点的多语义边也能各自点中/删除。
  // 端点先 encode，再用 `::` 分隔，避免 a-b→c 与 a→b-c 这类字符串拼接冲突。
  return `edge-${encodeURIComponent(source)}::${encodeURIComponent(target)}::${order}`
}

export function connectNodes(
  edges: GenerationCanvasEdge[],
  source: string,
  targetNode: string | Pick<GenerationCanvasNode, 'id' | 'meta'>,
  mode: GenerationCanvasEdgeMode = 'reference',
  targetParamKey?: string,
  explicitOrder?: number,
): GenerationCanvasEdge[] {
  const target = typeof targetNode === 'string' ? targetNode : targetNode.id
  if (!source || !target || source === target) return edges
  // 去重按 (source,target,mode,targetParamKey)：同图可进入两个声明槽；未声明槽仍保留旧语义。
  // 同两点连第二种语义的参考(如 Kling 首帧+尾帧、或一图既当
  // 角色参考又当风格参考)是合法的、应能连上。旧版只看 (source,target) → 静默吞掉第二条边
  // (「同两点连不了第二种参考」)，且 connectToNode 仍报 ok、用户无感(治「线连不上」R2)。
  if (edges.some((edge) => edge.source === source && edge.target === target && edge.mode === mode && edge.targetParamKey === targetParamKey)) return edges
  // order = 该 target 现有入边数：保住「放入顺序」= 数组参考 character1..N 的真相源（audit 2026-06-16 §1d）。
  // 全模式单调（不按 mode 分桶）→ 数组槽落槽用单调序、首尾帧用 mode 位置偏好，互不打架。
  // 指定的序号要是已被同两点的另一条线占了，就往后排：序号进 id，照用会造出两条同 id 的线，改一条动两条。
  const occupied = new Set(edges.map(edge => edge.id))
  let order = typeof explicitOrder === 'number' && Number.isFinite(explicitOrder)
    && !occupied.has(createEdgeId(source, target, explicitOrder))
    ? explicitOrder
    : nextEdgeOrderForTarget(edges, target)
  // 复制品的编号序号可能与落槽顺序不同，删线后算出的下一位也可能还在用。
  let id = createEdgeId(source, target, order)
  while (occupied.has(id)) {
    order = order < Number.MAX_SAFE_INTEGER ? order + 1 : edges.length
    id = createEdgeId(source, target, order)
  }
  const uploadsBefore = mode === 'reference' && !targetParamKey && typeof targetNode !== 'string'
    ? readReferenceList(targetNode.meta).length
    : 0
  return [...edges, {
    id, source, target, mode, order,
    ...(targetParamKey ? { targetParamKey } : {}),
    ...(uploadsBefore ? { uploadsBefore } : {}),
  }]
}

/** 删掉边之前的上传图才移动边的位置。等长替换、对调和新增保持原位置。 */
export function reconcileEdgeUploadOrder(
  edges: GenerationCanvasEdge[],
  target: string,
  beforeMeta: GenerationCanvasNode['meta'],
  afterMeta: GenerationCanvasNode['meta'],
): GenerationCanvasEdge[] {
  if (beforeMeta === afterMeta) return edges
  const before = readReferenceList(beforeMeta)
  const after = readReferenceList(afterMeta)
  const removedCount = before.length - after.length
  if (removedCount <= 0) return edges

  const retained = new Set(after)
  let changed = false
  const next = edges.map((edge) => {
    if (edge.target !== target || !edge.uploadsBefore) return edge
    const removedBefore = before.slice(0, edge.uploadsBefore).filter((url) => !retained.has(url)).length
    if (!removedBefore) return edge
    changed = true
    const { uploadsBefore, ...rest } = edge
    const remaining = uploadsBefore - Math.min(removedBefore, removedCount)
    return remaining > 0 ? { ...rest, uploadsBefore: remaining } : rest
  })
  return changed ? next : edges
}

/** 落入某 target 的下一个 order 序号。删过中间边后也只向前走，不复用存量序号。 */
export function nextEdgeOrderForTarget(edges: GenerationCanvasEdge[], target: string): number {
  const targetEdges = edges.filter((edge) => edge.target === target)
  if (!targetEdges.length) return 0
  const maxExplicitOrder = targetEdges.reduce(
    (max, edge) => typeof edge.order === 'number' && Number.isFinite(edge.order) ? Math.max(max, edge.order) : max,
    -1,
  )
  // 无 order 的旧边也占一个序号；两者取大确保升级后不撞身份。
  return Math.max(targetEdges.length, maxExplicitOrder + 1)
}

/**
 * 把指向某 target 的边按 order 升序排（无 order 的旧边视作 +∞，排在显式 order 之后但**保持彼此原数组序**，
 * = 旧快照行为不变）。显示(resolveReferenceSlots)与生成(resolveGenerationReferences)共用这一份，
 * 保证两侧落槽顺序一致、稳定（治「显示读 meta、生成读边」分裂 + #4 整类）。
 */
export function sortEdgesByOrder(edges: GenerationCanvasEdge[]): GenerationCanvasEdge[] {
  return edges
    .map((edge, index) => ({ edge, index }))
    .sort((a, b) => {
      const ao = a.edge.order ?? Number.POSITIVE_INFINITY
      const bo = b.edge.order ?? Number.POSITIVE_INFINITY
      if (ao !== bo) return ao - bo
      return a.index - b.index // 稳定：同 order / 都无 order → 保持原数组序
    })
    .map((item) => item.edge)
}

export function disconnectEdge(edges: GenerationCanvasEdge[], edgeId: string): GenerationCanvasEdge[] {
  return edges.filter((edge) => edge.id !== edgeId)
}

