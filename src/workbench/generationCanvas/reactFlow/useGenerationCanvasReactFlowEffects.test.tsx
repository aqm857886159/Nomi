// 对焦与选中让位的协调单测（canvas-focus-composer-visible）：
// 视口被缩放到 300% 时，通过 FOCUS_GENERATION_NODE_EVENT 对焦一个未选中的节点，
// handleFocusNode 会同步 selectNode(nodeId) 从而触发 useSelectionComposerPan 的双帧平移；
// 若对焦未取消该双帧平移，两帧后 selection pan 会用旧缩放（3.0）覆盖对焦的缩回全貌动画。
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { useWorkbenchStore } from '../../workbenchStore'
import { FOCUS_GENERATION_NODE_EVENT } from '../nodes/nodeSizing'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeExternalHighlightStore } from '../store/nodeExternalHighlightStore'
import { useSelectionComposerPan } from './useSelectionComposerPan'
import { useGenerationCanvasReactFlowHostEffects } from './useGenerationCanvasReactFlowEffects'

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  return {
    ...actual,
    useReactFlow: () => ({ getNodesBounds: () => ({ x: 0, y: 0, width: 400, height: 300 }), getNodes: () => [], getViewport: () => ({ x: 0, y: 0, zoom: 3 }), setViewport: vi.fn() }),
    useReactFlowStoreApi: () => ({ nodesStore: { getState: () => ({ nodeLookup: new Map() }) } }),
  }
})

vi.mock('./selectionComposerViewport', async (importOriginal) => ({
  ...await importOriginal<typeof import('./selectionComposerViewport')>(),
  editingView: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
  selectedEditor: () => ({
    node: { x: 200, y: 120, width: 320, height: 220 },
    composer: { width: 560, height: 220, gap: 14 },
  }),
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useGenerationCanvasReactFlowHostEffects focus vs selection pan', () => {
  function focusAt300(detail: { nodeId?: string; nodeIds?: string[]; select?: boolean }, others: Array<{ id: string; x: number }> = []) {
    const callbacks = new Map<number, () => void>()
    let sequence = 0
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { callbacks.set(++sequence, cb); return sequence })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id))
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
    const win = Object.assign(new EventTarget(), {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    })
    vi.stubGlobal('window', win)

    const node = { id: 'shot-a', kind: 'image' as const, categoryId: 'shots', title: 'shot-a', position: { x: 200, y: 120 }, size: { width: 480, height: 480 } }
    const nodes = [node, ...others.map(({ id, x }) => ({ ...node, id, title: id, position: { x, y: 120 } }))]
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
    useGenerationCanvasStore.setState({ nodes, edges: [], selectedNodeIds: [] })

    let currentViewport = { x: -400, y: -240, zoom: 3 }
    const animateCalls: Array<{ zoom: number; x: number; y: number; duration?: number }> = []
    const animateViewportTo = (zoom: number, offset: { x: number; y: number }, duration?: number) => {
      animateCalls.push({ zoom, x: offset.x, y: offset.y, duration })
      currentViewport = { x: offset.x, y: offset.y, zoom }
    }
    const host = Object.assign(new EventTarget(), {
      dataset: {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 984, height: 512, right: 984, bottom: 512 }),
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
    }) as unknown as HTMLDivElement

    const renderedNodesRef = { current: nodes }
    const draggingRef = { current: false }
    const hostRef = { current: host }
    const flowMock = {
      getViewport: () => currentViewport,
      setViewport: vi.fn(),
    }

    function Probe() {
      const cancelViewportAnimation = useSelectionComposerPan(
        hostRef,
        renderedNodesRef,
        draggingRef,
        flowMock.getViewport,
        (zoom, offset, duration) => animateViewportTo(zoom, offset, duration),
        vi.fn(),
        false,
      )
      useGenerationCanvasReactFlowHostEffects({
        activeCategoryId: 'shots',
        animateViewportTo,
        cancelViewportAnimation,
        flow: flowMock as never,
        hostRef,
        nodes,
        allNodes: nodes,
        setStageSize: vi.fn(),
        setFocusFlashNodeId: vi.fn(),
      })
      return null
    }

    const renderer = createReactTestRenderer()
    try {
      renderer.render(<Probe />)
      renderer.flushPassiveEffects()

      win.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail }))
      renderer.flushPassiveEffects()

      const tickAll = () => {
        while (callbacks.size > 0) {
          for (const [id, cb] of [...callbacks]) {
            callbacks.delete(id)
            cb()
          }
        }
      }
      tickAll()
      return { animateCalls, zoom: currentViewport.zoom, selected: useGenerationCanvasStore.getState().selectedNodeIds, x: currentViewport.x, lit: useNodeExternalHighlightStore.getState().flashNodeIds }
    } finally {
      renderer.close()
    }
  }

  it('cancels selection composer pan so focusing an unselected node at 300% zoom keeps the zoomed-out focus animation', () => {
    const { animateCalls, zoom } = focusAt300({ nodeId: 'shot-a' })
    expect(animateCalls.length).toBe(1)
    expect(animateCalls[0]!.zoom).toBeLessThanOrEqual(1)
    expect(zoom).toBeLessThanOrEqual(1)
  })

  it('only looking leaves the node unselected and does not shrink it for a composer that never opens', () => {
    const editing = focusAt300({ nodeId: 'shot-a' })
    const looking = focusAt300({ nodeId: 'shot-a', select: false })
    expect(editing.selected).toEqual(['shot-a'])
    expect(looking.selected).toEqual([])
    expect(looking.zoom).toBeGreaterThan(editing.zoom)
  })

  it('looking at a batch frames just that batch, lights it up together and selects nothing', () => {
    const { zoom, x, selected, lit } = focusAt300({ nodeIds: ['shot-a', 'shot-b'], select: false }, [{ id: 'shot-b', x: 900 }, { id: 'someone-else', x: 9000 }])
    expect(selected).toEqual([])
    expect(lit).toEqual(['shot-a', 'shot-b'])
    expect(x + 200 * zoom).toBeGreaterThanOrEqual(0)
    expect(x + (900 + 480) * zoom).toBeLessThanOrEqual(1280)
    expect(zoom).toBeGreaterThan(0.9)
  })
})
