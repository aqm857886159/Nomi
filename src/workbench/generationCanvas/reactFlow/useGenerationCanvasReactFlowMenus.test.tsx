import React from 'react'
import { useCanvasShortcuts } from '../components/useCanvasShortcuts'
import { clearClipboard, markNativeCanvasCopy, setClipboard } from '../store/canvasClipboard'
import { useCanvasPastePlacement } from './useCanvasPastePlacement'
import { afterEach, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationCanvasReactFlowMenus } from './useGenerationCanvasReactFlowMenus'

const { input } = vi.hoisted(() => ({ input: new EventTarget() }))
vi.mock('../../shortcutSurface', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../shortcutSurface')>(),
  canvasWindowInput: input,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState(), true)
})

it.each([
  { drop: 'foreground video', clientX: 60, targets: ['video'] },
  { drop: 'exposed group', clientX: 140, targets: ['member-a', 'member-b'] },
])('connects a touch drag released on the $drop to exactly its intended targets', ({ clientX, targets }) => {
  const nodes: GenerationCanvasNode[] = ['image', 'video', 'member-a', 'member-b'].map((id) => ({
    id, title: id, kind: id === 'image' ? 'image' : 'video', position: { x: 0, y: 0 }, categoryId: 'shots',
  }))
  const group = { id: 'group', name: 'Group', nodeIds: ['member-a', 'member-b'], categoryId: 'shots', createdAt: 1, updatedAt: 1 }
  const store = useGenerationCanvasStore.getState()
  store.restoreSnapshot({ nodes, groups: [group], edges: [] })

  // The card covers only the left half of the group. The Node renderer has no layout engine.
  const card = {
    getAttribute: () => 'video',
    getBoundingClientRect: () => ({ left: 40, right: 100, top: 20, bottom: 80 }),
    closest: () => null,
  }
  const frame = {
    getAttribute: () => group.id,
    getBoundingClientRect: () => ({ left: 20, right: 180, top: 0, bottom: 100 }),
    closest: () => ({ dataset: { groupId: group.id } }),
  }
  const host = {
    querySelectorAll: (selector: string) => ({
      '.generation-canvas-v2-node[data-node-id]': [card],
      '[data-group-id]': [frame],
    })[selector] ?? [],
  } as unknown as HTMLDivElement
  vi.stubGlobal('window', input)
  vi.stubGlobal('document', { elementsFromPoint: (x: number) => x <= 100 ? [card, frame] : [frame] })

  let menus!: ReturnType<typeof useGenerationCanvasReactFlowMenus>
  function Probe() {
    menus = useGenerationCanvasReactFlowMenus({
      ...store, pasteAtClientPoint: vi.fn(),
      readOnly: false, activeCategoryId: 'shots', hostRef: { current: host },
      offsetRef: { current: { x: 0, y: 0 } }, zoomRef: { current: 1 },
      pendingConnectionSourceId: useGenerationCanvasStore((state) => state.pendingConnectionSourceId),
      nodeById: new Map(nodes.map((node) => [node.id, node])), visibleGroups: [group],
      handleConnectToGroup: store.connectToGroup, groupSelectedNodes: () => store.groupSelectedNodes('shots'),
      getCanvasPointFromClientPoint: (x, y) => ({ x, y }),
      handleCanvasPointerDownCapture: vi.fn(), handleCanvasPointerDown: vi.fn(),
      handleCanvasPointerMove: vi.fn(), handleCanvasPointerEnd: vi.fn(), shouldSuppressContextMenu: () => false,
    })
    return null
  }

  const renderer = createReactTestRenderer()
  try {
    renderer.render(<Probe />)
    renderer.flushPassiveEffects()
    const point = { clientX, clientY: 55 }
    menus.handleConnectStart(new Event('touchstart') as TouchEvent, { nodeId: 'image', handleId: 'source-right', handleType: 'source' })
    renderer.render(<Probe />)
    renderer.flushPassiveEffects()
    // Chromium dispatches pointerup before React Flow finishes the drag on touchend.
    input.dispatchEvent(Object.assign(new Event('pointerup'), point, { pointerType: 'touch' }))
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(0)
    const ended = Object.assign(new Event('touchend'), { changedTouches: [point] }) as unknown as TouchEvent
    menus.handleConnectEnd(ended, {
      isValid: null, from: null, fromNode: null, fromHandle: null, fromPosition: null,
      to: null, toNode: null, toHandle: null, toPosition: null, pointer: null,
    })
    expect(useGenerationCanvasStore.getState().edges.map(({ source, target }) => [source, target]))
      .toEqual(targets.map((target) => ['image', target]))
  } finally {
    renderer.close()
  }
})

it('passes the same live viewport through native and menu paste, preserving their distinct target points', () => {
  vi.stubGlobal('window', input)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { activeElement: null }))
  const values = new Map<string, string>()
  const clipboardData = { getData: (key: string) => values.get(key) ?? '', setData: (key: string, value: string) => { values.set(key, value) } }
  setClipboard({ nodes: [], edges: [] })
  markNativeCanvasCopy(clipboardData)
  const pasteNodes = vi.fn()
  let stageWidth = 800
  const bounds = { visibleBounds: { x: -200, y: -100, width: 1600, height: 1200 }, zoom: 0.5 }
  const host = {
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    closest: (selector: string) => selector === '[data-workspace-input-active="true"]' ? host : null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, right: stageWidth, bottom: 600, width: stageWidth, height: 600 }),
  } as unknown as HTMLDivElement
  let menus!: ReturnType<typeof useGenerationCanvasReactFlowMenus>
  function Probe() {
    const { pasteAtClientPoint, getPastePlacement } = useCanvasPastePlacement({ current: host }, (x, y) => ({ x: 2 * x - 200, y: 2 * y - 100 }), pasteNodes)
    useCanvasShortcuts({
      ...useGenerationCanvasStore.getState(), readOnly: false, stageRef: { current: host },
      activeCategoryId: 'shots', selectedGroupCount: 0, setActiveEdge: vi.fn(),
      groupSelectedNodes: vi.fn(), ungroupSelectedNodes: vi.fn(), connectSelectedNodes: vi.fn(),
      pasteAtClientPoint, getPastePlacement, zoomByStep: vi.fn(), openAddNodeMenu: vi.fn(), tidyCanvas: vi.fn(),
    })
    menus = useGenerationCanvasReactFlowMenus({
      readOnly: false, activeCategoryId: 'shots', hostRef: { current: host },
      offsetRef: { current: { x: 0, y: 0 } }, zoomRef: { current: 1 },
      pendingConnectionSourceId: null, nodeById: new Map(), visibleGroups: [],
      getCanvasPointFromClientPoint: (x, y) => ({ x, y }),
      handleConnectToGroup: vi.fn(), clearSelection: vi.fn(), cancelConnection: vi.fn(),
      addNode: vi.fn(() => ({ id: 'n' })), startConnection: vi.fn(),
      copySelectedNodes: vi.fn(), cutSelectedNodes: vi.fn(),
      pasteAtClientPoint,
      groupSelectedNodes: vi.fn(), deleteSelectedNodes: vi.fn(),
      handleCanvasPointerDownCapture: vi.fn(), handleCanvasPointerDown: vi.fn(),
      handleCanvasPointerMove: vi.fn(), handleCanvasPointerEnd: vi.fn(),
      shouldSuppressContextMenu: () => false,
    })
    return null
  }
  const renderer = createReactTestRenderer()
  try {
    renderer.render(<Probe />)
    renderer.flushPassiveEffects()
    input.dispatchEvent(Object.assign(new Event('paste', { cancelable: true }), { clipboardData }))
    expect(pasteNodes).toHaveBeenNthCalledWith(1, { x: 600, y: 500 }, { xRatio: 0.5, yRatio: 0.5 }, bounds)
    menus.openAddNodeMenuAt(12, 90)
    renderer.render(<Probe />)
    renderer.flushPassiveEffects()
    menus.handleNodeContextAction('paste')
    expect(pasteNodes).toHaveBeenNthCalledWith(2, { x: -176, y: 80 }, { xRatio: 0.5, yRatio: 0.5 }, bounds)
    stageWidth = 0
    input.dispatchEvent(Object.assign(new Event('paste', { cancelable: true }), { clipboardData }))
    expect(pasteNodes).toHaveBeenCalledTimes(2)
  } finally {
    renderer.close()
    clearClipboard()
  }
})
