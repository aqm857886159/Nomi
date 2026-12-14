import type { InternalNode, NodeChange, NodesStore, ReactFlowState } from '@xyflow/react'
import { toGenerationFlowNode, type GenerationFlowEdge, type GenerationFlowNode } from './generationCanvasReactFlowAdapter'

// 只取 nodeLookup，**不碰 parentLookup**：Nomi 的投影从不写 `parentId`
// （`toGenerationFlowNode` 是唯一构造点，由 generationCanvasReactFlowAdapter.test.ts
// 的结构断言钉死），所以内核的父子索引在本仓恒为空。2026-09-07 R29 §6.5 之前这里
// 顺手维护了一份 parentLookup —— 一条永远为 false 的分支，却让「我们不用它的父子语义、
// 却在写它的父子索引」这句话成立。删掉（P1）。
type KernelStore<State> = {
  getState: () => State
  setState: (partial: Partial<State>) => void
}
// v13 把内核拆成多块 store：`hasDefaultNodes` 与 `pubSub` 住 options，`nodeLookup` 住 nodes。
// 节点外壳不再靠订阅整张 nodeLookup 重渲，而是订阅 pubSub 里按节点 id 的通知——绕过 setNodes 直接改 nodeLookup 时必须自己 publishNodes，否则节点不动。
type CanvasDragOwnershipStore = {
  optionsStore: KernelStore<Pick<ReactFlowState<GenerationFlowNode, GenerationFlowEdge>, 'hasDefaultNodes'>>
}
type CanvasDragKernelStore = {
  optionsStore: KernelStore<Pick<ReactFlowState<GenerationFlowNode, GenerationFlowEdge>, 'hasDefaultNodes' | 'pubSub'>>
  nodesStore: KernelStore<Pick<NodesStore<GenerationFlowNode>, 'nodeLookup'>>
}

/**
 * Re-arms React Flow's ownership after a drag ends. The kernel path
 * (drag-start) turns `hasDefaultNodes`
 * off so React Flow does not double-apply drag geometry it never received via
 * setNodes. That flag also gates React Flow's own change self-application:
 * while it is false both `store.triggerNodeChanges` and the batched
 * `useReactFlow().setNodes` stop writing back to the internal store, so
 * selection changes (and the projection sync) silently no-op. Restoring it to
 * true on drag-stop is what keeps post-drag click/marquee selection — and the
 * primary-selection-gated magnetic handles — working.
 */
export function restoreCanvasDragKernelOwnership(store: CanvasDragOwnershipStore): void {
  if (store.optionsStore.getState().hasDefaultNodes) return
  store.optionsStore.setState({ hasDefaultNodes: true })
}

export function applyCanvasDragKernelPositionChanges(
  store: CanvasDragKernelStore,
  changes: readonly NodeChange<GenerationFlowNode>[],
): void {
  const positionChanges = changes.filter((change): change is Extract<NodeChange<GenerationFlowNode>, { type: 'position' }> => (
    change.type === 'position' && Boolean(change.position)
  ))
  if (positionChanges.length === 0) return

  const state = store.nodesStore.getState()
  const nodeLookup = new Map(state.nodeLookup)
  const changedIds = new Set<string>()
  for (const change of positionChanges) {
    const node = nodeLookup.get(change.id) as InternalNode<GenerationFlowNode> | undefined
    if (!node || !change.position) continue
    const previousPosition = node.position
    const previousAbsolute = node.internals.positionAbsolute
    const nextPosition = { ...change.position }
    const nextNode = {
      ...node,
      position: nextPosition,
      dragging: change.dragging,
      internals: {
        ...node.internals,
        positionAbsolute: {
          x: previousAbsolute.x + nextPosition.x - previousPosition.x,
          y: previousAbsolute.y + nextPosition.y - previousPosition.y,
        },
        userNode: {
          ...node.internals.userNode,
          position: nextPosition,
          dragging: change.dragging,
        },
      },
    }
    nodeLookup.set(change.id, nextNode)
    changedIds.add(change.id)
  }
  store.nodesStore.setState({ nodeLookup })
  store.optionsStore.getState().pubSub.publishNodes(changedIds)
}

/** Option-drag previews have only a kernel identity until release. */
export function previewCanvasDragCopies(nodes: GenerationFlowNode[], ids: ReadonlyMap<string, string>): GenerationFlowNode[] {
  const originals = nodes.map(node => node.selected ? { ...node, selected: false, data: { ...node.data, primarySelection: false } } : node)
  for (const node of nodes) {
    const id = ids.get(node.id)
    if (id) originals.push(toGenerationFlowNode({ ...node.data.generationNode, id }, true, true, ids.size === 1))
  }
  return originals
}
