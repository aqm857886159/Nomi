import React from 'react'
import type { CollapsedCanvasProjection } from '../model/canvasCardStackModel'
import { selectExternalHoverNodeId, useNodeExternalHighlightStore } from '../store/nodeExternalHighlightStore'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  projectGenerationFlowEdges,
  projectGenerationFlowNodes,
  type FlowEdgeProjection,
  type FlowNodeProjection,
  type GenerationFlowEdge,
  type GenerationFlowNode,
} from './generationCanvasReactFlowAdapter'

/** 画布壳交给视口层的投影输入：全是「结构」，不含选区（选区由视口层自己订阅，壳不因选中重渲）。 */
export type CanvasFlowProjectionInput = {
  nodes: readonly GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
  /** 边两端的节点表（含折叠编组的代理节点）。 */
  edgeNodeById: ReadonlyMap<string, GenerationCanvasNode>
  aggregateByEdgeId?: ReadonlyMap<string, { groupId: string; direction: 'input' | 'output' }>
  selectedEdgeId: string | null
  readOnly: boolean
  appearingNodeIds?: ReadonlySet<string>
  focusFlashNodeId?: string | null
}

export function useCollapsedGroupEdges({ visibleEdges, aggregateEdges }: CollapsedCanvasProjection) {
  return React.useMemo(
    () => visibleEdges.map((edge) => {
      const aggregate = aggregateEdges.get(edge.id)
      if (!aggregate) return edge
      return aggregate.direction === 'output'
        ? { ...edge, source: aggregate.groupId }
        : { ...edge, target: aggregate.groupId }
    }),
    [visibleEdges, aggregateEdges],
  )
}

function samePlainObjectExcept(
  previous: Record<string, unknown> | undefined,
  next: Record<string, unknown> | undefined,
  ignoredKey?: string,
): boolean {
  if (Object.is(previous, next)) return true
  if (!previous || !next) return false
  const prevKeys = Object.keys(previous)
  const nextKeys = Object.keys(next)
  if (prevKeys.length !== nextKeys.length) return false
  for (const key of prevKeys) {
    if (key === ignoredKey) continue
    if (!Object.prototype.hasOwnProperty.call(next, key)) return false
    if (!Object.is(previous[key], next[key])) return false
  }
  return true
}

function sameProjectedEdgeOutput(previous: GenerationFlowEdge, next: GenerationFlowEdge): boolean {
  if (Object.is(previous, next)) return true
  if (
    previous.id !== next.id ||
    previous.type !== next.type ||
    previous.source !== next.source ||
    previous.target !== next.target ||
    previous.sourceHandle !== next.sourceHandle ||
    previous.targetHandle !== next.targetHandle ||
    Boolean(previous.selected) !== Boolean(next.selected) ||
    previous.selectable !== next.selectable ||
    previous.focusable !== next.focusable ||
    previous.reconnectable !== next.reconnectable ||
    previous.interactionWidth !== next.interactionWidth ||
    previous.className !== next.className
  ) {
    return false
  }
  const prevData = previous.data
  const nextData = next.data
  if (Object.is(prevData, nextData)) return true
  if (!prevData || !nextData) return false
  return (
    samePlainObjectExcept(
      prevData.generationEdge as unknown as Record<string, unknown>,
      nextData.generationEdge as unknown as Record<string, unknown>,
    ) &&
    samePlainObjectExcept(
      prevData.sourceNode as unknown as Record<string, unknown>,
      nextData.sourceNode as unknown as Record<string, unknown>,
      'position',
    ) &&
    samePlainObjectExcept(
      prevData.targetNode as unknown as Record<string, unknown>,
      nextData.targetNode as unknown as Record<string, unknown>,
      'position',
    ) &&
    prevData.aggregateGroupId === nextData.aggregateGroupId &&
    prevData.aggregateDirection === nextData.aggregateDirection &&
    prevData.incident === nextData.incident &&
    prevData.readOnly === nextData.readOnly
  )
}

function stabilizeEdgeProjectionOutput(
  previous: FlowEdgeProjection | null,
  candidate: FlowEdgeProjection,
): FlowEdgeProjection {
  if (!previous || previous === candidate) return candidate
  if (previous.output.length !== candidate.output.length) return candidate
  let reusedCount = 0
  const stabilized = candidate.output.map((nextEdge, index) => {
    const prevEdge = previous.output[index]
    if (prevEdge && sameProjectedEdgeOutput(prevEdge, nextEdge)) {
      reusedCount += 1
      return prevEdge
    }
    return nextEdge
  })
  if (reusedCount === candidate.output.length) {
    return previous
  }
  return { ...candidate, output: stabilized }
}

export function useGenerationCanvasReactFlowProjection({
  nodes,
  edges,
  edgeNodeById,
  aggregateByEdgeId,
  selectedNodeIds,
  selectedEdgeId,
  readOnly,
  appearingNodeIds,
  focusFlashNodeId,
}: CanvasFlowProjectionInput & { selectedNodeIds: readonly string[] }): {
  flowNodes: GenerationFlowNode[]
  flowEdges: GenerationFlowEdge[]
} {
  const selectedSet = React.useMemo(() => new Set(selectedNodeIds), [selectedNodeIds])
  // 边只关心「唯一选中的那张卡」（挨着它的边高亮）；多选之间换来换去，边层一条都不碰。
  const incidentNodeId = selectedSet.size === 1 ? selectedSet.values().next().value ?? null : null
  // 选区是叠在结构投影上的一层：结构没变时，选区变化只换选中过 / 被选中的那几张卡（见 projectGenerationFlowNodes）。
  const nodeProjectionRef = React.useRef<FlowNodeProjection | null>(null)
  // 聊天里的指向元素正悬停着哪个节点（D2 P1）：只有前后被指的两张卡重投，别的卡交回同一个对象。
  const pointerHoverNodeId = useNodeExternalHighlightStore(selectExternalHoverNodeId)
  // 付费卡交出去的那几镜在卡关掉那一刻一起闪一下：同样只重投被点名的那几张。
  const pointerFlashNodeIds = useNodeExternalHighlightStore((state) => state.flashNodeIds)
  const flowNodes = React.useMemo(() => {
    nodeProjectionRef.current = projectGenerationFlowNodes(nodeProjectionRef.current, {
      nodes,
      selected: selectedSet,
      readOnly,
      appearingNodeIds,
      focusFlashNodeId,
      pointerHoverNodeId,
      pointerFlashNodeIds,
    })
    return nodeProjectionRef.current.output
  }, [appearingNodeIds, focusFlashNodeId, nodes, pointerFlashNodeIds, pointerHoverNodeId, readOnly, selectedSet])
  const edgeProjectionRef = React.useRef<FlowEdgeProjection | null>(null)
  const flowEdges = React.useMemo(() => {
    const candidate = projectGenerationFlowEdges(edgeProjectionRef.current, {
      edges,
      nodeById: edgeNodeById,
      aggregateByEdgeId,
      readOnly,
      selectedEdgeId,
      incidentNodeId,
    })
    edgeProjectionRef.current = stabilizeEdgeProjectionOutput(edgeProjectionRef.current, candidate)
    return edgeProjectionRef.current.output
  }, [aggregateByEdgeId, edgeNodeById, edges, incidentNodeId, readOnly, selectedEdgeId])

  return { flowNodes, flowEdges }
}
