// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NodeChangeset, useReactFlowStoreApi, type InternalNode, type NodeChange, type NodesStore, type ReactFlowState } from '@xyflow/react'
import GenerationCanvasReactFlow from './GenerationCanvasReactFlow'
import type { GenerationCanvasReactFlowViewport } from './GenerationCanvasReactFlowViewport'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationFlowEdge } from './generationCanvasReactFlowAdapter'
import type { GenerationFlowNode } from './generationCanvasReactFlowAdapter'
import {
  applyCanvasDragKernelPositionChanges,
  restoreCanvasDragKernelOwnership,
} from './canvasDragDraft'

// Capture the shell's actual gesture callbacks and its provider's live store.
// The headless viewport supplies the projection that the DOM normally measures.
type ViewportProps = ComponentProps<typeof GenerationCanvasReactFlowViewport>
const captureViewport = vi.fn<(props: ViewportProps, store: ReturnType<typeof useReactFlowStoreApi<GenerationFlowNode, GenerationFlowEdge>>) => void>()
vi.mock('./GenerationCanvasReactFlowViewport', () => ({
  GenerationCanvasReactFlowViewport: (props: ViewportProps) => {
    captureViewport(props, useReactFlowStoreApi<GenerationFlowNode, GenerationFlowEdge>())
    return null
  },
}))
vi.mock('./GenerationCanvasReactFlowOverlays', () => ({ GenerationCanvasReactFlowOverlays: () => null }))

function flowNode(id: string, x: number, y = 0): GenerationFlowNode {
  return {
    id,
    type: 'generation',
    position: { x, y },
    data: {
      generationNode: {
        id,
        kind: 'image',
        title: id,
        position: { x, y },
        size: { width: 240, height: 120 },
      },
      readOnly: false,
      primarySelection: false,
      appear: false,
      externalHighlight: null,
    },
    selected: false,
    draggable: true,
    selectable: true,
    connectable: true,
    focusable: true,
  }
}

describe('canvas drag draft', () => {
  it('moves only the Alt preview in the React Flow kernel and removes its temporary ID on release', () => {
    const original = flowNode('a', 10)
    const originalPosition = { ...original.position }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [original.data.generationNode], edges: [], groups: [] })
    const domainBeforeDrag = useGenerationCanvasStore.getState().nodes
    renderToStaticMarkup(createElement(GenerationCanvasReactFlow, {}))
    const [viewport, store] = captureViewport.mock.lastCall!
    viewport.projectedFlowNodesRef.current = [original]
    store.optionsStore.getState().setNodes([original])

    // XYDrag reports the ID of the grabbed original throughout the gesture.
    const event = { altKey: true, changedTouches: [] } as unknown as TouchEvent
    viewport.onNodeDragStart(event, original, [original])
    const copy = store.nodesStore.getState().nodes.find(node => node.id !== original.id)
    expect(copy).toBeDefined()
    expect(store.optionsStore.getState().hasDefaultNodes).toBe(false)
    const position = { x: 42, y: 18 }
    viewport.onNodesChange(new NodeChangeset<GenerationFlowNode>([{ type: 'position', id: original.id, position, dragging: true }]))
    const { nodeLookup } = store.nodesStore.getState()
    expect(nodeLookup.get(copy!.id)?.internals.positionAbsolute).toEqual(position)
    expect(nodeLookup.get(original.id)?.position).toEqual(originalPosition)
    expect(useGenerationCanvasStore.getState().nodes).toBe(domainBeforeDrag)

    const dropped = { ...original, position }
    viewport.onNodeDragStop(event, dropped, [dropped])
    const persisted = useGenerationCanvasStore.getState().nodes
    expect(persisted).toHaveLength(2)
    expect(persisted.find(node => node.id === original.id)?.position).toEqual(originalPosition)
    expect(persisted.find(node => node.id !== original.id)).toMatchObject({ position })
    expect(persisted.some(node => node.id === copy!.id)).toBe(false)
    expect(store.nodesStore.getState().nodeLookup.has(copy!.id)).toBe(false)
    expect(store.optionsStore.getState().hasDefaultNodes).toBe(true)
  })

  it.each([true, false])('updates only kernel geometry preserving business nodes and existing ownership %s', (ownsNodes) => {
    const storeNodes = [flowNode('a', 10), flowNode('b', 200)]
    const businessNodes = storeNodes
    const internal = (node: GenerationFlowNode): InternalNode<GenerationFlowNode> => ({
      ...node,
      measured: { width: 240, height: 120 },
      internals: {
        positionAbsolute: { ...node.position },
        z: 0,
        isParent: false,
        userNode: node,
      },
    })
    const nodesState = {
      nodes: storeNodes,
      nodeLookup: new Map(storeNodes.map((node) => [node.id, internal(node)])),
    } as unknown as Pick<NodesStore<GenerationFlowNode>, 'nodes' | 'nodeLookup'>
    const publishNodes = vi.fn()
    const optionsState = { hasDefaultNodes: ownsNodes, pubSub: { publishNodes } } as unknown as Pick<ReactFlowState<GenerationFlowNode>, 'hasDefaultNodes' | 'pubSub'>
    const setState = vi.fn((partial: Partial<typeof nodesState>) => Object.assign(nodesState, partial))
    const setOptionsState = vi.fn()

    applyCanvasDragKernelPositionChanges({
      nodesStore: { getState: () => nodesState, setState },
      optionsStore: { getState: () => optionsState, setState: setOptionsState },
    }, [{
      type: 'position',
      id: 'a',
      position: { x: 42, y: 18 },
      dragging: true,
    }] as NodeChange<GenerationFlowNode>[])

    expect(businessNodes).toBe(storeNodes)
    expect(nodesState.nodes).toBe(businessNodes)
    expect(nodesState.nodeLookup.get('a')?.internals.positionAbsolute).toEqual({ x: 42, y: 18 })
    expect(nodesState.nodeLookup.get('b')).toBeDefined()
    expect(optionsState.hasDefaultNodes).toBe(ownsNodes)
    expect(setOptionsState).not.toHaveBeenCalled()
    // v13 的节点外壳只听 pubSub：直接改 nodeLookup 却不通知，节点就原地不动。
    expect(publishNodes).toHaveBeenCalledWith(new Set(['a']))
  })

  // 回归护栏（S4 尾修 2026-09-02）：拖动内核关掉 hasDefaultNodes 后必须在松手时还原，否则
  // React Flow 的 triggerNodeChanges 与 BatchProvider setNodes 都停止自应用变更，投影同步变空操作，
  // 拖过一次后点选/取消选中不再更新 data.primarySelection —— 磁吸把手消失（canvas-full 走查断言）。
  it('re-arms React Flow ownership after a drag so selection projection stops no-op-ing', () => {
    const state = { hasDefaultNodes: false } as Pick<ReactFlowState<GenerationFlowNode>, 'hasDefaultNodes'>
    const setState = vi.fn((partial: Partial<typeof state>) => Object.assign(state, partial))

    restoreCanvasDragKernelOwnership({
      optionsStore: { getState: () => state, setState },
      nodesStore: {} as never,
    })

    expect(state.hasDefaultNodes).toBe(true)
    expect(setState).toHaveBeenCalledWith({ hasDefaultNodes: true })
  })

  it('leaves ownership untouched when React Flow already owns the nodes', () => {
    const state = { hasDefaultNodes: true } as Pick<ReactFlowState<GenerationFlowNode>, 'hasDefaultNodes'>
    const setState = vi.fn()

    restoreCanvasDragKernelOwnership({
      optionsStore: { getState: () => state, setState },
      nodesStore: {} as never,
    })

    expect(setState).not.toHaveBeenCalled()
  })
})
