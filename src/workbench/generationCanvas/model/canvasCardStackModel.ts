import type { GenerationCanvasEdge, GenerationCanvasNode, NodeGroup } from './generationCanvasTypes'
import { withGroupPort } from './groupPort'
import { resolveNodeVisualSize, safeNodePosition } from '../nodes/nodeSizing'

export type CollapsedGroupCardProjection = {
  groupId: string
  name: string
  colorToken?: string
  memberCount: number
  position: { x: number; y: number }
  coverNode?: GenerationCanvasNode
}

type AggregateGroupEdgeProjection = {
  groupId: string
  direction: 'input' | 'output'
  memberEdgeIds: string[]
}

export const COLLAPSED_GROUP_CARD_SIZE = 224

export type CollapsedCanvasProjection = {
  visibleNodes: GenerationCanvasNode[]
  visibleEdges: GenerationCanvasEdge[]
  edgeNodeById: Map<string, GenerationCanvasNode>
  aggregateEdges: ReadonlyMap<string, AggregateGroupEdgeProjection>
  cards: readonly CollapsedGroupCardProjection[]
  collapsedNodeIds: ReadonlySet<string>
}

export function getCardStackRearLayerCount(entryCount: number): 0 | 1 | 2 {
  if (entryCount <= 1) return 0
  return entryCount === 2 ? 1 : 2
}

function coverNodeForGroup(members: readonly GenerationCanvasNode[]): GenerationCanvasNode | undefined {
  for (let index = members.length - 1; index >= 0; index -= 1) {
    const node = members[index]
    try {
      if (node?.result?.type === 'image' || node?.result?.type === 'video') return node
    } catch {
      // Corrupt node result getter must not crash collapsed-group projection.
    }
  }
  return members.at(-1)
}

function safeCoverNodeSize(coverNode: GenerationCanvasNode | undefined): { width: number; height: number } | undefined {
  if (!coverNode) return undefined
  try {
    const raw = coverNode.size
    if (!raw) return undefined
    if (
      typeof raw.width === 'number' && Number.isFinite(raw.width) && raw.width > 0 &&
      typeof raw.height === 'number' && Number.isFinite(raw.height) && raw.height > 0
    ) {
      return { width: raw.width, height: raw.height }
    }
    return resolveNodeVisualSize(coverNode)
  } catch {
    return resolveNodeVisualSize(coverNode)
  }
}

function projectCollapsedMemberNode(
  member: GenerationCanvasNode,
  position: { x: number; y: number },
  coverSize: { width: number; height: number } | undefined,
): GenerationCanvasNode {
  try {
    return {
      ...member,
      position,
      ...(coverSize ? { size: { ...coverSize } } : {}),
    }
  } catch {
    let title = member.id
    try {
      if (typeof member.title === 'string') title = member.title
    } catch {
      // Ignore corrupt title getter strictly in-memory.
    }
    return {
      id: member.id,
      kind: member.kind,
      title,
      ...(member.categoryId ? { categoryId: member.categoryId } : {}),
      position,
      size: coverSize ? { ...coverSize } : resolveNodeVisualSize(member),
    }
  }
}

export function projectCollapsedGroups(
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  groups: readonly NodeGroup[],
): CollapsedCanvasProjection {
  const collapsedGroups = groups.filter((group) => group.collapsed && group.nodeIds.length > 0)
  const baseNodeById = new Map(nodes.map((node) => [node.id, node]))
  if (collapsedGroups.length === 0) {
    return {
      visibleNodes: [...nodes],
      visibleEdges: [...edges],
      edgeNodeById: baseNodeById,
      aggregateEdges: new Map(),
      cards: [],
      collapsedNodeIds: new Set(),
    }
  }

  const groupByMemberId = new Map<string, string>()
  const cards: CollapsedGroupCardProjection[] = []
  const projectedNodeById = new Map(baseNodeById)

  for (const group of collapsedGroups) {
    const members = group.nodeIds.flatMap((nodeId) => {
      const node = baseNodeById.get(nodeId)
      return node && (node.categoryId || 'shots') === group.categoryId ? [node] : []
    })
    if (members.length === 0) continue
    const memberPositions = members.map((node) => safeNodePosition(node))
    const position = {
      x: Math.min(...memberPositions.map((pos) => pos.x)),
      y: Math.min(...memberPositions.map((pos) => pos.y)),
    }
    const coverNode = coverNodeForGroup(members)
    const coverSize = safeCoverNodeSize(coverNode)
    cards.push({
      groupId: group.id,
      name: group.name,
      ...(group.colorToken ? { colorToken: group.colorToken } : {}),
      memberCount: members.length,
      position,
      ...(coverNode ? { coverNode } : {}),
    })
    if (!baseNodeById.has(group.id)) {
      projectedNodeById.set(group.id, withGroupPort({
        id: group.id,
        kind: 'image',
        title: group.name,
        categoryId: group.categoryId,
        position,
        size: { width: COLLAPSED_GROUP_CARD_SIZE, height: COLLAPSED_GROUP_CARD_SIZE },
        status: 'idle',
      }, { groupId: group.id, selected: false }))
    }
    for (const member of members) {
      groupByMemberId.set(member.id, group.id)
      projectedNodeById.set(member.id, projectCollapsedMemberNode(member, position, coverSize))
    }
  }

  const collapsedNodeIds = new Set(groupByMemberId.keys())
  const visibleNodes = nodes.filter((node) => !collapsedNodeIds.has(node.id))
  const visibleEdges: GenerationCanvasEdge[] = []
  const aggregateEdges = new Map<string, AggregateGroupEdgeProjection>()
  const aggregateRepresentativeByRelation = new Map<string, string>()
  const collapsedGroupById = new Map(collapsedGroups.map((group) => [group.id, group]))
  for (const edge of edges) {
    // 悬空边（任一端点不在真实节点集里，含直接指向编组代理 ID 的原始边）绝不参与折叠组聚合或改写，
    // 原样交到适配器投影逐条跳过并告警。
    if (!baseNodeById.has(edge.source) || !baseNodeById.has(edge.target)) {
      visibleEdges.push(edge)
      continue
    }
    const sourceGroupId = groupByMemberId.get(edge.source)
    const targetGroupId = groupByMemberId.get(edge.target)
    if (sourceGroupId && targetGroupId && sourceGroupId === targetGroupId) continue

    let aggregate: Omit<AggregateGroupEdgeProjection, 'memberEdgeIds'> | null = null
    let relationKey = ''
    const declaredGroup = edge.viaGroupId ? collapsedGroupById.get(edge.viaGroupId) : undefined
    const outputLink = declaredGroup?.outputLinks?.find((link) => link.targetNodeId === edge.target)
    const inputLink = declaredGroup?.inputLinks?.find((link) => (
      link.sourceNodeId === edge.source && (link.mode == null || link.mode === edge.mode)
    ))
    if (declaredGroup && outputLink && sourceGroupId === declaredGroup.id) {
      aggregate = { groupId: sourceGroupId, direction: 'output' }
      relationKey = `${sourceGroupId}:output:${edge.target}`
    } else if (declaredGroup && inputLink && targetGroupId === declaredGroup.id) {
      aggregate = { groupId: targetGroupId, direction: 'input' }
      relationKey = `${targetGroupId}:input:${edge.source}:${inputLink.mode || 'auto'}`
    }

    if (!aggregate) {
      visibleEdges.push(edge)
      continue
    }
    const representativeId = aggregateRepresentativeByRelation.get(relationKey)
    if (representativeId) {
      aggregateEdges.get(representativeId)?.memberEdgeIds.push(edge.id)
      continue
    }
    aggregateRepresentativeByRelation.set(relationKey, edge.id)
    aggregateEdges.set(edge.id, { ...aggregate, memberEdgeIds: [edge.id] })
    visibleEdges.push(edge)
  }

  return {
    visibleNodes,
    visibleEdges,
    edgeNodeById: projectedNodeById,
    aggregateEdges,
    cards,
    collapsedNodeIds,
  }
}
