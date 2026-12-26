// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ReactFlowProvider, type NodeProps } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createCanvasKeydownHandler, registerCanvasHistoryShortcut, tabBelongsToCanvas } from '../components/useCanvasShortcuts'
import { CanvasChromeOcclusionScope, useCanvasChromeOcclusion } from '../components/useCanvasChromeOcclusion'
import { CanvasMinimap } from '../components/CanvasMinimap'
import { anyNodeVisibleInViewport } from '../components/useAutoFitOnLoad'
import { getSelectedBounds } from '../components/generationCanvasGeometry'
import { projectCollapsedGroups } from '../model/canvasCardStackModel'
import { resolveGroupFrameRect } from '../model/canvasGroupFrameRect'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { saveCanvas } from '../store/canvasSavedForm'
import { normalizeStoreSnapshot } from '../store/canvasSnapshotNormalizer'
import {
  __resetGenerationCanvasHistoryForTests,
  useGenerationCanvasStore,
} from '../store/generationCanvasStore'
import {
  FLOW_SOURCE_LEFT,
  FLOW_SOURCE_RIGHT,
  FLOW_TARGET_LEFT,
  FLOW_TARGET_RIGHT,
  MAX_PROJECTION_WARN_KEYS,
  projectGenerationFlowEdges,
  projectGenerationFlowNodes,
  selectCategoryFlowEdges,
  toGenerationFlowEdges,
  toGenerationFlowNode,
  toGenerationFlowNodes,
  type GenerationFlowNode,
} from './generationCanvasReactFlowAdapter'
import { nodeTypes } from './GenerationCanvasReactFlowNodes'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const {
  logRendererCrashMock,
  logRendererWarnMock,
  mockZoomedOutRef,
  mockLightweightThrowIds,
  mockPickSelectorThrowIds,
} = vi.hoisted(() => ({
  logRendererCrashMock: vi.fn(),
  logRendererWarnMock: vi.fn(),
  mockZoomedOutRef: { current: false },
  mockLightweightThrowIds: new Set<string>(),
  mockPickSelectorThrowIds: new Set<string>(),
}))

vi.mock('../../../desktop/rendererLog', () => ({
  logRendererCrash: logRendererCrashMock,
  logRendererWarn: logRendererWarnMock,
  logRendererError: vi.fn(),
}))

vi.mock('../nodes/nodeOutsideRows', () => ({
  useNodeOutsideRowsHidden: () => mockZoomedOutRef.current,
}))

vi.mock('../store/canvasPickMode', () => ({
  useCanvasPickNodeState: (nodeId: string) => {
    if (mockPickSelectorThrowIds.has(nodeId)) {
      throw new Error(`selector boom on ${nodeId}`)
    }
    return null
  },
}))

vi.mock('../components/LightweightGenerationNode', () => ({
  LightweightGenerationNode: ({ node }: { node: GenerationCanvasNode }) => {
    if (mockLightweightThrowIds.has(node.id)) {
      throw new Error(`lightweight boom on ${node.id}`)
    }
    return <div data-lightweight-node={node.id}>{node.title}</div>
  },
}))

vi.mock('../nodes/renderRegistry', () => ({
  getGenerationNodeComponentForNode: () => function StubGenerationNode({ node }: { node: GenerationCanvasNode }) {
    if (node.meta?.throwInBody === true) {
      throw new Error(`body boom on ${node.id}`)
    }
    return <div data-healthy-node={node.id}>{node.title}</div>
  },
}))

const GuardedNode = nodeTypes.generation as React.ComponentType<NodeProps<GenerationFlowNode>>

function makeNode(id: string, x: number, overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id,
    kind: 'image',
    title: `Node ${id}`,
    categoryId: 'shots',
    position: { x, y: 100 },
    size: { width: 240, height: 150 },
    meta: { previewHeight: 150, userResized: true },
    ...overrides,
  }
}

function toNodeProps(flowNode: GenerationFlowNode): NodeProps<GenerationFlowNode> {
  return {
    id: flowNode.id,
    data: flowNode.data,
    selected: Boolean(flowNode.selected),
    type: 'generation',
    dragging: false,
    draggable: true,
    selectable: Boolean(flowNode.selectable),
    deletable: true,
    isConnectable: Boolean(flowNode.connectable),
    zIndex: flowNode.zIndex ?? 0,
    positionAbsoluteX: flowNode.position.x,
    positionAbsoluteY: flowNode.position.y,
    width: flowNode.width,
    height: flowNode.height,
  } as unknown as NodeProps<GenerationFlowNode>
}

let container: HTMLElement | null = null
let root: Root | null = null
let consoleErrorSpy: ReturnType<typeof vi.spyOn> | null = null

function mount(element: React.ReactElement): HTMLElement {
  if (!container) {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  }
  act(() => {
    root!.render(element)
  })
  return container
}

beforeEach(async () => {
  logRendererCrashMock.mockClear()
  logRendererWarnMock.mockClear()
  mockZoomedOutRef.current = false
  mockLightweightThrowIds.clear()
  mockPickSelectorThrowIds.clear()
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  __resetGenerationCanvasHistoryForTests()
  useGenerationCanvasStore.setState({
    nodes: [],
    edges: [],
    groups: [],
    selectedNodeIds: [],
    pendingConnectionSourceId: '',
  })
  await i18n.changeLanguage('zh-CN')
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  container?.remove()
  container = null
  root = null
  consoleErrorSpy?.mockRestore()
  consoleErrorSpy = null
})

describe('CanvasNodeErrorBoundary (dual-layer single-node isolation)', () => {
  it('isolates body throw inside inner boundary, keeps sibling healthy, deduplicates crash logs, and ignores progress updates', () => {
    const bad = makeNode('bad-body', 0, { meta: { previewHeight: 150, userResized: true, throwInBody: true } })
    const healthy = makeNode('ok-1', 360)
    const renderPair = (nodes: GenerationCanvasNode[]) => {
      const flowNodes = toGenerationFlowNodes(nodes, new Set(), false)
      return (
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          {flowNodes.map((flowNode) => (
            <GuardedNode key={flowNode.id} {...toNodeProps(flowNode)} />
          ))}
        </ReactFlowProvider>
      )
    }

    const host = mount(renderPair([bad, healthy]))

    const errorCard = host.querySelector('[data-node-error-card="bad-body"]')
    expect(errorCard).not.toBeNull()
    expect(errorCard?.getAttribute('data-node-error-layer')).toBe('body')
    expect(host.querySelector('[data-healthy-node="ok-1"]')?.textContent).toBe('Node ok-1')
    expect(host.querySelectorAll('.generation-canvas-react-flow__handle')).toHaveLength(8)
    expect(logRendererCrashMock).toHaveBeenCalledTimes(1)
    expect(logRendererCrashMock).toHaveBeenCalledWith(
      'canvas-node-boundary',
      expect.objectContaining({ message: 'body boom on bad-body' }),
      expect.any(String),
      { nodeId: 'bad-body', boundaryLayer: 'body' },
    )

    // Progress / status / position updates create a new `node` reference but must NOT reset the boundary.
    const badWithProgress: GenerationCanvasNode = {
      ...bad,
      status: 'running',
      position: { x: 40, y: 120 },
      progress: { updatedAt: 1001, heartbeat: { phase: 'waiting', updatedAt: 1001 } },
    }
    mount(renderPair([badWithProgress, healthy]))
    expect(host.querySelector('[data-node-error-card="bad-body"]')).not.toBeNull()
    expect(logRendererCrashMock).toHaveBeenCalledTimes(1)

    // Clicking Retry while still broken keeps error card and does NOT spam duplicate crash logs.
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-node-error-retry="bad-body"]')!
    act(() => {
      retryBtn.click()
    })
    expect(host.querySelector('[data-node-error-card="bad-body"]')).not.toBeNull()
    expect(logRendererCrashMock).toHaveBeenCalledTimes(1)
  })

  it('isolates outer selector throw and renders all four edge anchor handles so edges never disappear', () => {
    mockPickSelectorThrowIds.add('bad-selector')
    const bad = makeNode('bad-selector', 0)
    const healthy = makeNode('ok-2', 360)
    const flowNodes = toGenerationFlowNodes([bad, healthy], new Set(), false)

    const host = mount(
      <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
        {flowNodes.map((flowNode) => (
          <GuardedNode key={flowNode.id} {...toNodeProps(flowNode)} />
        ))}
      </ReactFlowProvider>,
    )

    const outerShell = host.querySelector('[data-node-error-boundary="outer"][data-node-id="bad-selector"]')
    expect(outerShell).not.toBeNull()
    expect(host.querySelector('[data-node-error-card="bad-selector"]')?.getAttribute('data-node-error-layer')).toBe('outer')
    expect(host.querySelector('[data-healthy-node="ok-2"]')).not.toBeNull()

    const handleIds = [...outerShell!.querySelectorAll('[data-handleid]')].map((el) => el.getAttribute('data-handleid')).sort()
    expect(handleIds).toEqual([FLOW_SOURCE_LEFT, FLOW_SOURCE_RIGHT, FLOW_TARGET_LEFT, FLOW_TARGET_RIGHT].sort())
    expect(logRendererCrashMock).toHaveBeenCalledTimes(1)
    expect(logRendererCrashMock).toHaveBeenCalledWith(
      'canvas-node-boundary',
      expect.objectContaining({ message: 'selector boom on bad-selector' }),
      expect.any(String),
      { nodeId: 'bad-selector', boundaryLayer: 'outer' },
    )
  })

  it('isolates zoomed-out lightweight card throw and recovers when zooming back in', () => {
    mockZoomedOutRef.current = true
    mockLightweightThrowIds.add('bad-zoom')
    const node = makeNode('bad-zoom', 0)
    const renderZoomed = () => {
      const flowNodes = toGenerationFlowNodes([node], new Set(), false)
      return (
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <GuardedNode {...toNodeProps(flowNodes[0])} />
        </ReactFlowProvider>
      )
    }

    const host = mount(renderZoomed())
    expect(host.querySelector('[data-node-error-card="bad-zoom"]')?.getAttribute('data-node-error-layer')).toBe('body')
    expect(logRendererCrashMock).toHaveBeenCalledTimes(1)

    // Zoom back in -> fullContent switches from false to true -> resetKeys changes -> automatic recovery.
    mockZoomedOutRef.current = false
    mount(renderZoomed())
    expect(host.querySelector('[data-node-error-card="bad-zoom"]')).toBeNull()
    expect(host.querySelector('[data-healthy-node="bad-zoom"]')).not.toBeNull()
  })

  it('allows forward Tab from a focused RF node shell into the error card Retry button without canvas shortcuts trapping it', () => {
    let shouldThrow = true
    const onParentClick = vi.fn()
    const openAddNodeMenu = vi.fn()
    const bad = makeNode('retry-focus', 0, {
      meta: {
        previewHeight: 150,
        userResized: true,
        get throwInBody() {
          return shouldThrow
        },
      },
    })
    const healthy = makeNode('healthy-tab', 360)
    useGenerationCanvasStore.setState({
      nodes: [bad, healthy],
      edges: [],
      selectedNodeIds: ['retry-focus'],
    })

    function TabCanvasHarness() {
      const nodes = useGenerationCanvasStore((s) => s.nodes)
      const selectedNodeIds = useGenerationCanvasStore((s) => s.selectedNodeIds)
      const stageRef = React.useRef<HTMLDivElement>(null)
      const flowNodes = toGenerationFlowNodes(nodes, new Set(selectedNodeIds), false)

      React.useEffect(() => {
        const onKeyDown = createCanvasKeydownHandler({
          stageRef,
          selectedNodeCount: selectedNodeIds.length,
          selectedGroupCount: 0,
          activeCategoryId: 'shots',
          setActiveEdge: () => {},
          cancelConnection: () => {},
          deleteSelectedNodes: () => {},
          groupSelectedNodes: () => {},
          ungroupSelectedNodes: () => {},
          copySelectedNodes: () => {},
          cutSelectedNodes: () => {},
          pasteNodes: () => {},
          zoomByStep: () => {},
          undo: () => {},
          redo: () => {},
          duplicateSelectedNodes: () => {},
          connectSelectedNodes: () => {},
          openAddNodeMenu,
          tidyCanvas: () => {},
        })
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [selectedNodeIds.length])

      return (
        <div
          ref={stageRef}
          data-canvas-stage="true"
          data-workspace-input-active="true"
          data-shortcut-surface="canvas"
        >
          <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
            <div onClick={onParentClick}>
              {flowNodes.map((flowNode) => (
                <div
                  key={flowNode.id}
                  className="react-flow__node"
                  data-id={flowNode.id}
                  tabIndex={0}
                >
                  <GuardedNode {...toNodeProps(flowNode)} />
                </div>
              ))}
            </div>
          </ReactFlowProvider>
        </div>
      )
    }

    const host = mount(<TabCanvasHarness />)
    const badShell = host.querySelector<HTMLElement>('.react-flow__node[data-id="retry-focus"]')!
    const healthyShell = host.querySelector<HTMLElement>('.react-flow__node[data-id="healthy-tab"]')!
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-node-error-retry="retry-focus"]')!
    expect(host.querySelector('[data-node-error-delete="retry-focus"]')).toBeNull()
    expect(host.querySelectorAll('[data-node-error-card="retry-focus"] button')).toHaveLength(1)

    const pressForwardTab = (target: HTMLElement): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true })
      act(() => {
        target.dispatchEvent(event)
      })
      if (!event.defaultPrevented) {
        const tabbables = [...host.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        const index = tabbables.indexOf(document.activeElement as HTMLElement)
        if (index >= 0 && index + 1 < tabbables.length) {
          tabbables[index + 1].focus()
        }
      }
      return event
    }

    // Focus the RF node shell of the broken card -> forward Tab must NOT be swallowed and must reach Retry.
    badShell.focus()
    expect(document.activeElement).toBe(badShell)
    expect(tabBelongsToCanvas(badShell)).toBe(false)

    const firstTab = pressForwardTab(badShell)
    expect(firstTab.defaultPrevented).toBe(false)
    expect(openAddNodeMenu).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(retryBtn)
    expect(tabBelongsToCanvas(document.activeElement)).toBe(false)

    // Another forward Tab from the sole Retry button is also not swallowed and moves past the broken card.
    const secondTab = pressForwardTab(retryBtn)
    expect(secondTab.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(healthyShell)

    // Healthy RF node shell still hands Tab to canvas shortcut (unchanged behavior).
    act(() => {
      useGenerationCanvasStore.getState().selectNodes(['healthy-tab'])
    })
    healthyShell.focus()
    expect(tabBelongsToCanvas(healthyShell)).toBe(true)
    const healthyTab = pressForwardTab(healthyShell)
    expect(healthyTab.defaultPrevented).toBe(true)

    // Clicking Retry after fixing data recovers without bubbling click.
    shouldThrow = false
    act(() => {
      retryBtn.click()
    })
    expect(onParentClick).not.toHaveBeenCalled()
    expect(host.querySelector('[data-node-error-card="retry-focus"]')).toBeNull()
    expect(host.querySelector('[data-healthy-node="retry-focus"]')).not.toBeNull()
  })

  it('renders plain zh/en reassurance copy with only a single Retry button (no Delete button, no render jargon) and never mutates node data', async () => {
    const bad = makeNode('ro-bad', 0, {
      prompt: 'rainy alley neon reflection',
      meta: { previewHeight: 150, userResized: true, throwInBody: true },
    })
    useGenerationCanvasStore.setState({ nodes: [bad], edges: [], selectedNodeIds: [] })
    const initialRevision = useGenerationCanvasStore.getState().persistRevision
    const renderCard = (readOnly: boolean) => {
      const flowNodes = toGenerationFlowNodes([bad], new Set(), readOnly)
      return (
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <GuardedNode {...toNodeProps(flowNodes[0])} />
        </ReactFlowProvider>
      )
    }

    // Editable mode & read-only mode both expose only the single Retry button and dictionary-backed zh-CN copy.
    for (const readOnly of [false, true]) {
      const host = mount(renderCard(readOnly))
      const card = host.querySelector('[data-node-error-card="ro-bad"]')!
      expect(card.querySelectorAll('button')).toHaveLength(1)
      expect(card.querySelector('[data-node-error-delete="ro-bad"]')).toBeNull()
      expect(card.querySelector('[data-node-error-retry="ro-bad"]')?.textContent).toBe(
        i18n.t('generationCommon.node.renderError.retry'),
      )
      expect(card.textContent).toContain(i18n.t('generationCommon.node.renderError.title'))
      expect(card.textContent).toContain(i18n.t('generationCommon.node.renderError.description'))
      expect(card.textContent).not.toContain('渲染')
      expect(card.textContent).not.toContain('删除')
    }

    // English copy: dictionary-backed strings, single button, no "render" jargon.
    await act(async () => {
      await i18n.changeLanguage('en')
    })
    const host = mount(renderCard(false))
    const enCard = host.querySelector('[data-node-error-card="ro-bad"]')!
    expect(enCard.querySelectorAll('button')).toHaveLength(1)
    expect(enCard.querySelector('[data-node-error-delete="ro-bad"]')).toBeNull()
    expect(enCard.querySelector('[data-node-error-retry="ro-bad"]')?.textContent).toBe(
      i18n.t('generationCommon.node.renderError.retry'),
    )
    expect(enCard.textContent).toContain(i18n.t('generationCommon.node.renderError.title'))
    expect(enCard.textContent).toContain(i18n.t('generationCommon.node.renderError.description'))
    expect(enCard.textContent?.toLowerCase()).not.toContain('render')
    expect(enCard.textContent?.toLowerCase()).not.toContain('delete')
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(initialRevision)
    expect(useGenerationCanvasStore.getState().nodes[0]).toBe(bad)
    expect(useGenerationCanvasStore.getState().nodes[0]?.prompt).toBe('rainy alley neon reflection')
  })

  it('completes full bad-card click-select -> Delete -> Cmd+Z -> restored edges -> data-fixed normal render chain', () => {
    const sourceNode = makeNode('src-a', 0)
    const badNode = makeNode('bad-b', 360, { meta: { previewHeight: 150, userResized: true, throwInBody: true } })
    const edge: GenerationCanvasEdge = { id: 'edge-ab', source: 'src-a', target: 'bad-b', mode: 'reference' }

    useGenerationCanvasStore.setState({
      nodes: [sourceNode, badNode],
      edges: [edge],
      selectedNodeIds: [],
    })

    function CanvasHarness() {
      const nodes = useGenerationCanvasStore((s) => s.nodes)
      const edges = useGenerationCanvasStore((s) => s.edges)
      const selectedNodeIds = useGenerationCanvasStore((s) => s.selectedNodeIds)
      const selectNode = useGenerationCanvasStore((s) => s.selectNode)
      const deleteSelectedNodes = useGenerationCanvasStore((s) => s.deleteSelectedNodes)
      const undo = useGenerationCanvasStore((s) => s.undo)
      const redo = useGenerationCanvasStore((s) => s.redo)
      const stageRef = React.useRef<HTMLDivElement>(null)

      const flowNodes = toGenerationFlowNodes(nodes, new Set(selectedNodeIds), false)
      const nodeById = new Map(nodes.map((item) => [item.id, item]))
      const flowEdges = toGenerationFlowEdges(edges, nodeById, { selectedNodeIds: new Set(selectedNodeIds) })

      React.useEffect(() => {
        const onKeyDown = createCanvasKeydownHandler({
          stageRef,
          selectedNodeCount: selectedNodeIds.length,
          selectedGroupCount: 0,
          activeCategoryId: 'shots',
          setActiveEdge: () => {},
          cancelConnection: () => {},
          deleteSelectedNodes,
          groupSelectedNodes: () => {},
          ungroupSelectedNodes: () => {},
          copySelectedNodes: () => {},
          cutSelectedNodes: () => {},
          pasteNodes: () => {},
          zoomByStep: () => {},
          undo,
          redo,
          duplicateSelectedNodes: () => {},
          connectSelectedNodes: () => {},
          openAddNodeMenu: () => {},
          tidyCanvas: () => {},
        })
        const unregisterHistory = registerCanvasHistoryShortcut({ stageRef, undo, redo })
        window.addEventListener('keydown', onKeyDown)
        return () => {
          window.removeEventListener('keydown', onKeyDown)
          unregisterHistory()
        }
      }, [deleteSelectedNodes, redo, selectedNodeIds.length, undo])

      return (
        <div
          ref={stageRef}
          data-canvas-stage="true"
          data-workspace-input-active="true"
          data-shortcut-surface="canvas"
        >
          <ReactFlowProvider initialNodes={flowNodes} initialEdges={flowEdges}>
            {flowNodes.map((flowNode) => (
              <div
                key={flowNode.id}
                data-flow-node-wrapper={flowNode.id}
                onClick={() => selectNode(flowNode.id)}
              >
                <GuardedNode {...toNodeProps(flowNode)} />
              </div>
            ))}
            <div data-projected-edge-ids={flowEdges.map((item) => item.id).join(',')} />
          </ReactFlowProvider>
        </div>
      )
    }

    const host = mount(<CanvasHarness />)
    const stage = host.querySelector<HTMLElement>('[data-canvas-stage="true"]')!

    expect(host.querySelector('[data-healthy-node="src-a"]')).not.toBeNull()
    expect(host.querySelector('[data-node-error-card="bad-b"]')).not.toBeNull()
    expect(host.querySelector('[data-projected-edge-ids]')?.getAttribute('data-projected-edge-ids')).toBe('edge-ab')

    // 1. Click-select the bad card (clicking card body selects node in store).
    const badCard = host.querySelector<HTMLElement>('[data-node-error-card="bad-b"]')!
    act(() => {
      badCard.click()
    })
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['bad-b'])

    // 2. Press Delete (even while focus is on the Retry button inside the bad card).
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-node-error-retry="bad-b"]')!
    retryBtn.focus()
    expect(document.activeElement).toBe(retryBtn)
    act(() => {
      retryBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }))
    })
    expect(useGenerationCanvasStore.getState().nodes.map((n) => n.id)).toEqual(['src-a'])
    expect(useGenerationCanvasStore.getState().edges).toEqual([])
    expect(host.querySelector('[data-node-error-card="bad-b"]')).toBeNull()

    // 3. Press Cmd+Z -> restores bad-b AND its connected edge edge-ab.
    act(() => {
      stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', metaKey: true, bubbles: true, cancelable: true }))
    })
    expect(useGenerationCanvasStore.getState().nodes.map((n) => n.id)).toEqual(['src-a', 'bad-b'])
    expect(useGenerationCanvasStore.getState().edges.map((e) => e.id)).toEqual(['edge-ab'])
    expect(host.querySelector('[data-projected-edge-ids]')?.getAttribute('data-projected-edge-ids')).toBe('edge-ab')
    expect(host.querySelector('[data-node-error-card="bad-b"]')).not.toBeNull()

    // 4. Fix the bad card's data -> explicit resetKeys recovers normal render automatically.
    act(() => {
      useGenerationCanvasStore.getState().updateNode('bad-b', {
        meta: { previewHeight: 150, userResized: true, throwInBody: false },
      })
    })
    expect(host.querySelector('[data-node-error-card="bad-b"]')).toBeNull()
    expect(host.querySelector('[data-healthy-node="bad-b"]')?.textContent).toBe('Node bad-b')
    expect(host.querySelector('[data-projected-edge-ids]')?.getAttribute('data-projected-edge-ids')).toBe('edge-ab')
  })

  it('falls back strictly in-memory when node meta/dimensions throw or edges dangle, without crashing chrome occlusion or writing back to store', () => {
    const healthy = makeNode('good-1', 0)
    const corruptMeta = {} as Record<string, unknown>
    Object.defineProperty(corruptMeta, 'previewHeight', {
      enumerable: true,
      get() {
        throw new Error('corrupt previewHeight getter')
      },
    })
    Object.defineProperty(corruptMeta, 'whiteboardFrameScale', {
      enumerable: true,
      get() {
        throw new Error('corrupt meta getter')
      },
    })
    Object.freeze(corruptMeta)
    const corruptNode = makeNode('corrupt-meta', 360, { meta: corruptMeta })
    const nanSizeNode = makeNode('nan-size', 720, {
      position: { x: Number.NaN, y: Number.POSITIVE_INFINITY },
      size: { width: Number.NaN, height: -40 },
      meta: { previewHeight: Number.NaN },
    })
    const validEdge: GenerationCanvasEdge = { id: 'edge-good-corrupt', source: 'good-1', target: 'corrupt-meta' }
    const danglingEdge: GenerationCanvasEdge = { id: 'edge-dangling', source: 'missing-node', target: 'good-1' }

    useGenerationCanvasStore.setState({
      nodes: [healthy, corruptNode, nanSizeNode],
      edges: [validEdge, danglingEdge],
      selectedNodeIds: ['corrupt-meta'],
    })
    const beforeRevision = useGenerationCanvasStore.getState().persistRevision

    // Size readers (resolveNodeVisualSize, multi-select bounds, group frame bounds, snapshot normalizer)
    // all survive corrupt previewHeight / NaN dimensions with finite positive in-memory fallbacks.
    expect(resolveNodeVisualSize(corruptNode)).toEqual({ width: 320, height: 180 })
    const nanVisual = resolveNodeVisualSize(nanSizeNode)
    expect(Number.isFinite(nanVisual.width) && nanVisual.width > 0).toBe(true)
    expect(Number.isFinite(nanVisual.height) && nanVisual.height > 0).toBe(true)

    const multiBounds = getSelectedBounds([healthy, corruptNode, nanSizeNode], ['good-1', 'corrupt-meta', 'nan-size'])
    expect(multiBounds).not.toBeNull()
    expect(Number.isFinite(multiBounds!.width) && multiBounds!.width > 0).toBe(true)
    expect(Number.isFinite(multiBounds!.height) && multiBounds!.height > 0).toBe(true)

    const groupRect = resolveGroupFrameRect(
      { nodeIds: ['good-1', 'corrupt-meta', 'nan-size'], categoryId: 'shots' },
      new Map([healthy, corruptNode, nanSizeNode].map((item) => [item.id, item])),
    )
    expect(groupRect).not.toBeNull()
    expect(Number.isFinite(groupRect!.rect.w) && groupRect!.rect.w > 0).toBe(true)
    expect(Number.isFinite(groupRect!.rect.h) && groupRect!.rect.h > 0).toBe(true)

    // Mounting useCanvasChromeOcclusion while selecting the corrupt previewHeight node must NEVER crash.
    function OcclusionProbe() {
      const dockRef = React.useRef<HTMLDivElement>(null)
      useCanvasChromeOcclusion(dockRef)
      return (
        <div data-shortcut-surface="canvas">
          <div ref={dockRef} data-chrome-dock="true" />
        </div>
      )
    }
    const occlusionHost = mount(
      <CanvasChromeOcclusionScope>
        <OcclusionProbe />
      </CanvasChromeOcclusionScope>,
    )
    expect(occlusionHost.querySelector('[data-chrome-dock="true"]')).not.toBeNull()
    act(() => {
      useGenerationCanvasStore.getState().selectNodes(['nan-size'])
    })
    expect(occlusionHost.querySelector('[data-chrome-dock="true"]')).not.toBeNull()

    // Node projection falls back in-memory to default dimensions without throwing.
    const nodeProjection = projectGenerationFlowNodes(null, {
      nodes: [healthy, corruptNode],
      selected: new Set(),
      readOnly: false,
      appearingNodeIds: undefined,
      focusFlashNodeId: null,
      pointerHoverNodeId: null,
    })
    expect(nodeProjection.output).toHaveLength(2)
    expect(nodeProjection.output[1]).toMatchObject({ id: 'corrupt-meta', width: 320, height: 180 })

    // Edge projection skips the dangling edge (logging warn) and keeps the edge attached to corruptNode.
    const edgeProjection = projectGenerationFlowEdges(null, {
      edges: [validEdge, danglingEdge],
      nodeById: new Map([healthy, corruptNode].map((item) => [item.id, item])),
      aggregateByEdgeId: undefined,
      readOnly: false,
      selectedEdgeId: null,
      incidentNodeId: null,
    })
    expect(edgeProjection.output.map((e) => e.id)).toEqual(['edge-good-corrupt'])
    expect(edgeProjection.output[0]).toMatchObject({
      sourceHandle: FLOW_SOURCE_RIGHT,
      targetHandle: FLOW_TARGET_LEFT,
    })
    expect(logRendererWarnMock).toHaveBeenCalledWith(
      'canvas-edge-dangling-skipped',
      { edgeId: 'edge-dangling', sourceId: 'missing-node', targetId: 'good-1' },
      undefined,
    )

    // Mounting the corrupt node still isolates it inside the outer boundary with all 4 edge anchor handles.
    const host = mount(
      <ReactFlowProvider initialNodes={nodeProjection.output} initialEdges={edgeProjection.output}>
        {nodeProjection.output.map((flowNode) => (
          <GuardedNode key={flowNode.id} {...toNodeProps(flowNode)} />
        ))}
      </ReactFlowProvider>,
    )
    expect(host.querySelector('[data-healthy-node="good-1"]')).not.toBeNull()
    const outerShell = host.querySelector('[data-node-error-boundary="outer"][data-node-id="corrupt-meta"]')
    expect(outerShell).not.toBeNull()
    expect(outerShell!.querySelectorAll('[data-handleid]')).toHaveLength(4)

    // Persisted store document was NEVER mutated or bumped by projection/render/occlusion fallback.
    const afterState = useGenerationCanvasStore.getState()
    expect(afterState.persistRevision).toBe(beforeRevision)
    expect(afterState.nodes[1]).toBe(corruptNode)
    expect(afterState.edges).toEqual([validEdge, danglingEdge])

    // Direct toGenerationFlowNode fallback stays strictly in-memory as well.
    const directFallback = toGenerationFlowNode(corruptNode, false, false)
    expect(directFallback).toMatchObject({ id: 'corrupt-meta', width: 320, height: 180 })
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(beforeRevision)
  })

  it('preserves raw bad card and raw dangling edges across healthy-card move/edit and save, while RF category projection skips dangling edges and warns once', () => {
    const rawBadCard = { kind: 'image', title: 'Missing Id Raw Card', customRaw: 7 }
    const rawUnknownCard = { id: 'future-1', kind: 'future-custom-kind', title: 'Future', position: { x: 800, y: 0 } }
    const rawDanglingWithExtra = {
      id: 'edge-dangling-extra',
      source: 'missing-ghost',
      target: 'healthy-shot',
      mode: 'reference',
      rawExtra: 'preserve-me',
    }
    const rawDanglingPlain = {
      id: 'edge-dangling-plain',
      source: 'ghost-a',
      target: 'ghost-b',
      mode: 'reference',
    }
    const rawUnknownEdge = { id: 'edge-to-future', source: 'healthy-shot', target: 'future-1', mode: 'reference' }
    const rawCastEdge = { id: 'edge-cast-only', source: 'cast-1', target: 'cast-2', mode: 'reference' }
    const rawDanglingOtherCategory = { id: 'edge-dangling-other-cat', source: 'missing-for-cast', target: 'cast-1', mode: 'reference' }
    const rawFile = {
      nodes: [
        { id: 'healthy-shot', kind: 'image', title: 'Healthy Shot', categoryId: 'shots', position: { x: 10, y: 20 } },
        { id: 'cast-1', kind: 'character', title: 'Cast 1', categoryId: 'cast', position: { x: 0, y: 0 } },
        { id: 'cast-2', kind: 'character', title: 'Cast 2', categoryId: 'cast', position: { x: 300, y: 0 } },
        rawBadCard,
        rawUnknownCard,
      ],
      edges: [rawDanglingWithExtra, rawDanglingPlain, rawUnknownEdge, rawCastEdge, rawDanglingOtherCategory],
      groups: [],
    }

    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot(rawFile as never, 'proj-preserve')

    // Dangling edges stay in store; unknown-node edge stays in unreadCanvasContent.
    expect(useGenerationCanvasStore.getState().edges.map((e) => e.id)).toEqual([
      'edge-dangling-extra',
      'edge-dangling-plain',
      'edge-cast-only',
      'edge-dangling-other-cat',
    ])

    // Move and edit the unrelated healthy card, then serialize via saveCanvas.
    useGenerationCanvasStore.getState().moveNode('healthy-shot', { x: 420, y: 260 })
    useGenerationCanvasStore.getState().updateNode('healthy-shot', { title: 'Moved Healthy Shot' })

    const saved = saveCanvas(
      useGenerationCanvasStore.getState().readDocumentSnapshot(),
      useGenerationCanvasStore.getState().unreadCanvasContent,
    ) as { nodes: unknown[]; edges: unknown[] }

    expect(saved.nodes).toContainEqual(expect.objectContaining({
      id: 'healthy-shot',
      title: 'Moved Healthy Shot',
      position: { x: 420, y: 260 },
    }))
    expect(saved.nodes).toContainEqual(rawBadCard)
    expect(saved.nodes).toContainEqual(rawUnknownCard)
    expect(saved.edges).toEqual([rawDanglingWithExtra, rawDanglingPlain, rawUnknownEdge, rawCastEdge, rawDanglingOtherCategory])

    // Also verify the clean-unread path (only healthy node + plain dangling edge, unread === null).
    const plainDanglingOnly = {
      nodes: [{ id: 'solo-shot', kind: 'image', title: 'Solo', categoryId: 'shots', position: { x: 0, y: 0 } }],
      edges: [{ id: 'edge-dangling-solo', source: 'ghost-x', target: 'solo-shot', mode: 'reference' }],
      groups: [],
    }
    const normalizedSolo = normalizeStoreSnapshot(plainDanglingOnly)
    expect(normalizedSolo.edges.map((e) => e.id)).toEqual(['edge-dangling-solo'])
    useGenerationCanvasStore.getState().restoreSnapshot(plainDanglingOnly as never, 'proj-preserve-plain')
    expect(useGenerationCanvasStore.getState().unreadCanvasContent).toBeNull()
    useGenerationCanvasStore.getState().moveNode('solo-shot', { x: 99, y: 88 })
    const savedSolo = saveCanvas(
      useGenerationCanvasStore.getState().readDocumentSnapshot(),
      useGenerationCanvasStore.getState().unreadCanvasContent,
    )
    expect(savedSolo.edges).toEqual([expect.objectContaining({ id: 'edge-dangling-solo', source: 'ghost-x', target: 'solo-shot' })])

    // Production RF edge path: selectCategoryFlowEdges hides other-category valid edges without warning,
    // while routing ALL dangling edges (even when the surviving endpoint is in another category) to the
    // single adapter projection so the deduplicated warning fires.
    useGenerationCanvasStore.getState().restoreSnapshot(rawFile as never, 'proj-preserve-rf')
    const liveState = useGenerationCanvasStore.getState()
    const shotsNodes = liveState.nodes.filter((n) => (n.categoryId || 'shots') === 'shots')
    const allNodeIds = new Set(liveState.nodes.map((n) => n.id))
    const visibleNodeIds = new Set(shotsNodes.map((n) => n.id))
    const categoryEdges = selectCategoryFlowEdges(liveState.edges, allNodeIds, visibleNodeIds)
    expect(categoryEdges.map((e) => e.id)).toEqual([
      'edge-dangling-extra',
      'edge-dangling-plain',
      'edge-dangling-other-cat',
    ])

    const collapsed = projectCollapsedGroups(shotsNodes, categoryEdges, [])
    const projected = projectGenerationFlowEdges(null, {
      edges: collapsed.visibleEdges,
      nodeById: collapsed.edgeNodeById,
      aggregateByEdgeId: collapsed.aggregateEdges,
      readOnly: false,
      selectedEdgeId: null,
      incidentNodeId: null,
    })
    expect(projected.output).toEqual([])
    expect(logRendererWarnMock).toHaveBeenCalledWith(
      'canvas-edge-dangling-skipped',
      { edgeId: 'edge-dangling-extra', sourceId: 'missing-ghost', targetId: 'healthy-shot' },
      undefined,
    )
    expect(logRendererWarnMock).toHaveBeenCalledWith(
      'canvas-edge-dangling-skipped',
      { edgeId: 'edge-dangling-plain', sourceId: 'ghost-a', targetId: 'ghost-b' },
      undefined,
    )
    expect(logRendererWarnMock).toHaveBeenCalledWith(
      'canvas-edge-dangling-skipped',
      { edgeId: 'edge-dangling-other-cat', sourceId: 'missing-for-cast', targetId: 'cast-1' },
      undefined,
    )
    expect(logRendererWarnMock).not.toHaveBeenCalledWith(
      'canvas-edge-dangling-skipped',
      expect.objectContaining({ edgeId: 'edge-cast-only' }),
      undefined,
    )
  })

  it('survives corrupt null position, throwing coordinate getter, and throwing coverNode.size across collapsed groups, minimap, and auto-fit', () => {
    const nullPosNode = {
      ...makeNode('corrupt-null-pos', 0),
      position: null,
    } as unknown as GenerationCanvasNode

    const throwingPosNode = makeNode('corrupt-throw-pos', 120)
    Object.defineProperty(throwingPosNode, 'position', {
      enumerable: true,
      get() {
        throw new Error('corrupt position getter')
      },
    })

    const throwingCoverSizeNode = makeNode('corrupt-cover-size', 240, {
      result: { id: 'res-cover', type: 'image', url: 'nomi-local://asset/cover.png', createdAt: 1 },
    })
    Object.defineProperty(throwingCoverSizeNode, 'size', {
      enumerable: true,
      get() {
        throw new Error('corrupt cover size getter')
      },
    })

    const healthyNodes = [
      makeNode('minimap-ok-1', 400),
      makeNode('minimap-ok-2', 760),
      makeNode('minimap-ok-3', 1120),
    ]
    const allSix = [nullPosNode, throwingPosNode, throwingCoverSizeNode, ...healthyNodes]

    // 1. projectCollapsedGroups survives null position, throwing position getter, and throwing coverNode.size.
    const collapsed = projectCollapsedGroups(allSix, [], [{
      id: 'g-corrupt',
      name: 'Collapsed Corrupt',
      categoryId: 'shots',
      nodeIds: ['corrupt-null-pos', 'corrupt-throw-pos', 'corrupt-cover-size'],
      collapsed: true,
      createdAt: 1,
      updatedAt: 1,
    }])
    expect(collapsed.cards).toHaveLength(1)
    expect(Number.isFinite(collapsed.cards[0].position.x)).toBe(true)
    expect(Number.isFinite(collapsed.cards[0].position.y)).toBe(true)
    const projectedCover = collapsed.edgeNodeById.get('corrupt-cover-size')
    expect(projectedCover).toBeDefined()
    expect(Number.isFinite(projectedCover!.position.x)).toBe(true)
    expect(Number.isFinite(projectedCover!.position.y)).toBe(true)
    expect(Number.isFinite(projectedCover!.size?.width ?? NaN)).toBe(true)
    expect(Number.isFinite(projectedCover!.size?.height ?? NaN)).toBe(true)

    // 2. CanvasMinimap renders 6 nodes including corrupt position/size with zero throws and zero NaN styles.
    const minimapHost = mount(
      <CanvasMinimap
        nodes={allSix}
        selectedIds={new Set(['corrupt-null-pos'])}
        zoom={1}
        offset={{ x: 0, y: 0 }}
        stageSize={{ width: 1200, height: 800 }}
        onJumpToCanvasPoint={() => {}}
      />,
    )
    const minimap = minimapHost.querySelector('.generation-canvas-v2__minimap')
    expect(minimap).not.toBeNull()
    const dots = [...minimap!.querySelectorAll<HTMLElement>('.absolute')]
    expect(dots.length).toBeGreaterThanOrEqual(6)
    for (const dot of dots) {
      expect(dot.style.left).not.toContain('NaN')
      expect(dot.style.top).not.toContain('NaN')
      expect(dot.style.width).not.toContain('NaN')
      expect(dot.style.height).not.toContain('NaN')
    }

    // 3. anyNodeVisibleInViewport (useAutoFitOnLoad) survives corrupt position/size without throwing or NaN.
    expect(anyNodeVisibleInViewport([nullPosNode, throwingPosNode, throwingCoverSizeNode], 1, { x: 0, y: 0 }, 1200, 800)).toBe(true)
    expect(anyNodeVisibleInViewport([nullPosNode, throwingPosNode, throwingCoverSizeNode], 1, { x: -5000, y: -5000 }, 1200, 800)).toBe(false)
  })

  it('does not collapse dangling edges sharing a collapsed-group relation and rejects raw edges targeting group proxy IDs', () => {
    const memberA = makeNode('cg-a', 0)
    const memberB = makeNode('cg-b', 300)
    const outside = makeNode('cg-outside', 700)
    const collapsedGroup = {
      id: 'cg-group',
      name: 'Collapsed Group',
      categoryId: 'shots',
      nodeIds: ['cg-a', 'cg-b'],
      collapsed: true,
      outputLinks: [{ targetNodeId: 'cg-missing' }, { targetNodeId: 'cg-outside' }],
      inputLinks: [{ sourceNodeId: 'cg-gone' }],
      createdAt: 1,
      updatedAt: 1,
    }

    const danglingOut1: GenerationCanvasEdge = { id: 'cg-out-1', source: 'cg-a', target: 'cg-missing', mode: 'reference', viaGroupId: 'cg-group' }
    const danglingOut2: GenerationCanvasEdge = { id: 'cg-out-2', source: 'cg-b', target: 'cg-missing', mode: 'reference', viaGroupId: 'cg-group' }
    const danglingIn1: GenerationCanvasEdge = { id: 'cg-in-1', source: 'cg-gone', target: 'cg-a', mode: 'reference', viaGroupId: 'cg-group' }
    const danglingIn2: GenerationCanvasEdge = { id: 'cg-in-2', source: 'cg-gone', target: 'cg-b', mode: 'reference', viaGroupId: 'cg-group' }
    const rawToGroup: GenerationCanvasEdge = { id: 'cg-raw-to-group', source: 'cg-outside', target: 'cg-group', mode: 'reference' }
    const rawFromGroup: GenerationCanvasEdge = { id: 'cg-raw-from-group', source: 'cg-group', target: 'cg-outside', mode: 'reference' }
    const validAgg1: GenerationCanvasEdge = { id: 'cg-valid-out-1', source: 'cg-a', target: 'cg-outside', mode: 'reference', viaGroupId: 'cg-group' }
    const validAgg2: GenerationCanvasEdge = { id: 'cg-valid-out-2', source: 'cg-b', target: 'cg-outside', mode: 'reference', viaGroupId: 'cg-group' }

    const allNodes = [memberA, memberB, outside]
    const allEdges = [danglingOut1, danglingOut2, danglingIn1, danglingIn2, rawToGroup, rawFromGroup, validAgg1, validAgg2]
    const allNodeIds = new Set(allNodes.map((n) => n.id))
    const categoryEdges = selectCategoryFlowEdges(allEdges, allNodeIds, allNodeIds)

    const collapsed = projectCollapsedGroups(allNodes, categoryEdges, [collapsedGroup])
    // All 4 dangling edges + 2 raw group-ID edges pass through unaggregated; only the 2 valid group edges collapse to 1.
    expect(collapsed.visibleEdges.map((e) => e.id)).toEqual([
      'cg-out-1',
      'cg-out-2',
      'cg-in-1',
      'cg-in-2',
      'cg-raw-to-group',
      'cg-raw-from-group',
      'cg-valid-out-1',
    ])
    expect(collapsed.aggregateEdges.get('cg-valid-out-1')).toEqual({
      groupId: 'cg-group',
      direction: 'output',
      memberEdgeIds: ['cg-valid-out-1', 'cg-valid-out-2'],
    })

    // Rewrite only genuine aggregate edges (matching useCollapsedGroupEdges).
    const rewrittenEdges = collapsed.visibleEdges.map((edge) => {
      const aggregate = collapsed.aggregateEdges.get(edge.id)
      if (!aggregate) return edge
      return aggregate.direction === 'output'
        ? { ...edge, source: aggregate.groupId }
        : { ...edge, target: aggregate.groupId }
    })

    const projected = projectGenerationFlowEdges(null, {
      edges: rewrittenEdges,
      nodeById: collapsed.edgeNodeById,
      aggregateByEdgeId: collapsed.aggregateEdges,
      readOnly: false,
      selectedEdgeId: null,
      incidentNodeId: null,
    })

    // Only the 1 genuine aggregated edge renders; all 6 dangling edges (4 missing-node + 2 raw group-id) are skipped with 6 distinct warnings.
    expect(projected.output.map((e) => e.id)).toEqual(['cg-valid-out-1'])
    expect(projected.output[0]).toMatchObject({ source: 'cg-group', target: 'cg-outside' })
    expect(logRendererWarnMock).toHaveBeenCalledTimes(6)
    for (const expectedEdge of [danglingOut1, danglingOut2, danglingIn1, danglingIn2, rawToGroup, rawFromGroup]) {
      expect(logRendererWarnMock).toHaveBeenCalledWith(
        'canvas-edge-dangling-skipped',
        { edgeId: expectedEdge.id, sourceId: expectedEdge.source, targetId: expectedEdge.target },
        undefined,
      )
    }
  })

  it('deduplicates 201 repeating dangling edges across renders without spamming and evicts LRU entries one-by-one', () => {
    const anchor = makeNode('dedup-anchor', 0)
    const dangling201: GenerationCanvasEdge[] = Array.from({ length: 201 }, (_, index) => ({
      id: `dedup-201-edge-${index}`,
      source: `dedup-201-missing-${index}`,
      target: anchor.id,
    }))

    // Render 1 logs each of the 201 dangling edges once.
    const first = projectGenerationFlowEdges(null, {
      edges: dangling201,
      nodeById: new Map([[anchor.id, anchor]]),
      aggregateByEdgeId: undefined,
      readOnly: false,
      selectedEdgeId: null,
      incidentNodeId: null,
    })
    expect(first.output).toEqual([])
    expect(logRendererWarnMock).toHaveBeenCalledTimes(201)

    // Render 2 & 3 with fresh nodeById maps (forcing full re-projection) must NOT spam warnings again.
    logRendererWarnMock.mockClear()
    projectGenerationFlowEdges(first, {
      edges: [...dangling201],
      nodeById: new Map([[anchor.id, { ...anchor }]]),
      aggregateByEdgeId: undefined,
      readOnly: false,
      selectedEdgeId: null,
      incidentNodeId: null,
    })
    projectGenerationFlowEdges(first, {
      edges: [...dangling201],
      nodeById: new Map([[anchor.id, { ...anchor }]]),
      aggregateByEdgeId: undefined,
      readOnly: false,
      selectedEdgeId: null,
      incidentNodeId: null,
    })
    expect(logRendererWarnMock).toHaveBeenCalledTimes(0)

    // Exceeding MAX_PROJECTION_WARN_KEYS evicts only the oldest single entry instead of clearing all entries.
    const overflowEdges: GenerationCanvasEdge[] = Array.from({ length: MAX_PROJECTION_WARN_KEYS + 1 }, (_, index) => ({
      id: `dedup-lru-edge-${index}`,
      source: `dedup-lru-missing-${index}`,
      target: anchor.id,
    }))
    toGenerationFlowEdges(overflowEdges, new Map([[anchor.id, anchor]]))
    expect(logRendererWarnMock).toHaveBeenCalledTimes(MAX_PROJECTION_WARN_KEYS + 1)

    // Re-projecting the most recent MAX_PROJECTION_WARN_KEYS entries produces 0 warnings (cache was NOT wiped).
    logRendererWarnMock.mockClear()
    toGenerationFlowEdges(overflowEdges.slice(1), new Map([[anchor.id, anchor]]))
    expect(logRendererWarnMock).toHaveBeenCalledTimes(0)
  })
})
