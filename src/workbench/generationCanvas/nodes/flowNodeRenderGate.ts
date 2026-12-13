import type { EdgeProps, NodeProps } from '@xyflow/react'
import type { GenerationFlowEdge, GenerationFlowNode } from '../reactFlow/generationCanvasReactFlowAdapter'

/**
 * 卡片外壳的重渲染门（React Flow 性能指南：自定义节点必须 memo，https://reactflow.dev/learn/advanced-use/performance）。
 * 拖动时 React Flow 每一帧都把被拖节点的 positionAbsoluteX / Y 当成新 props 传进来；位置早已由外层 NodeWrapper
 * 的 transform 摆好，卡片内容一个字都不用变。以前每帧整张卡（含每个 t() 文案）重算：全选 320 张拖一下，
 * 一帧就是几百次完整渲染（2026-10-05 卡 17：BaseGenerationNode 2.1 万次、拖动 249 个长任务）。
 * 这里只忽略这两个坐标；其余任何 prop 变了照常重渲。GenerationFlowNodeView 不读这两个坐标（测试钉住）。
 */
export const POSITION_ONLY_NODE_PROPS = ['positionAbsoluteX', 'positionAbsoluteY'] as const
export function sameGenerationFlowNodeRender(previous: NodeProps<GenerationFlowNode>, next: NodeProps<GenerationFlowNode>): boolean {
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]) as Set<keyof NodeProps<GenerationFlowNode>>
  for (const key of keys) {
    if ((POSITION_ONLY_NODE_PROPS as readonly string[]).includes(key)) continue
    if (!Object.is(previous[key], next[key])) return false
  }
  return true
}

function sameGenerationFlowEdgeData(
  previous: GenerationFlowEdge['data'] | undefined,
  next: GenerationFlowEdge['data'] | undefined,
): boolean {
  if (Object.is(previous, next)) return true
  if (!previous || !next) return false
  return (
    Object.is(previous.generationEdge, next.generationEdge) &&
    previous.sourceNode?.title === next.sourceNode?.title &&
    previous.targetNode?.title === next.targetNode?.title &&
    Boolean(previous.readOnly) === Boolean(next.readOnly) &&
    Boolean(previous.incident) === Boolean(next.incident) &&
    previous.aggregateGroupId === next.aggregateGroupId &&
    previous.aggregateDirection === next.aggregateDirection
  )
}

/**
 * 边组件的重渲染门：拖动一小组卡片时，未跟着移动的边 coordinates (sourceX/Y, targetX/Y) 与 data 都未变，
 * 跳过 getBezierPath 与 SVG 子树重建。
 */
export function sameGenerationFlowEdgeRender(
  previous: EdgeProps<GenerationFlowEdge>,
  next: EdgeProps<GenerationFlowEdge>,
): boolean {
  return (
    previous.id === next.id &&
    previous.sourceX === next.sourceX &&
    previous.sourceY === next.sourceY &&
    previous.targetX === next.targetX &&
    previous.targetY === next.targetY &&
    previous.sourcePosition === next.sourcePosition &&
    previous.targetPosition === next.targetPosition &&
    Boolean(previous.selected) === Boolean(next.selected) &&
    sameGenerationFlowEdgeData(previous.data, next.data)
  )
}
