// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ReactFlowProvider, type NodeProps } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createCanvasKeydownHandler, registerCanvasHistoryShortcut, tabBelongsToCanvas } from '../components/useCanvasShortcuts'
import {
  __resetGenerationCanvasHistoryForTests,
  useGenerationCanvasStore,
} from '../store/generationCanvasStore'
import {
  FLOW_SOURCE_LEFT,
  FLOW_SOURCE_RIGHT,
  FLOW_TARGET_LEFT,
  FLOW_TARGET_RIGHT,
  projectGenerationFlowEdges,
  projectGenerationFlowNodes,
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

  it('supports retry button focus, keyboard accessibility, and manual recovery without bubbling click', () => {
    let shouldThrow = true
    const onParentClick = vi.fn()
    const bad = makeNode('retry-focus', 0, {
      meta: {
        previewHeight: 150,
        userResized: true,
        get throwInBody() {
          return shouldThrow
        },
      },
    })
    const flowNodes = toGenerationFlowNodes([bad], new Set(), false)

    const host = mount(
      <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
        <div onClick={onParentClick}>
          <GuardedNode {...toNodeProps(flowNodes[0])} />
        </div>
      </ReactFlowProvider>,
    )

    const retryBtn = host.querySelector<HTMLButtonElement>('[data-node-error-retry="retry-focus"]')
    expect(retryBtn).not.toBeNull()
    retryBtn!.focus()
    expect(document.activeElement).toBe(retryBtn)
    expect(tabBelongsToCanvas(document.activeElement)).toBe(false)

    shouldThrow = false
    act(() => {
      retryBtn!.click()
    })
    expect(onParentClick).not.toHaveBeenCalled()
    expect(host.querySelector('[data-node-error-card="retry-focus"]')).toBeNull()
    expect(host.querySelector('[data-healthy-node="retry-focus"]')).not.toBeNull()
  })

  it('hides delete action on read-only canvas while keeping retry and edge anchors, in both zh and en', async () => {
    const bad = makeNode('ro-bad', 0, { meta: { previewHeight: 150, userResized: true, throwInBody: true } })
    const initialRevision = useGenerationCanvasStore.getState().persistRevision
    const renderReadOnly = () => {
      const flowNodes = toGenerationFlowNodes([bad], new Set(), true)
      return (
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <GuardedNode {...toNodeProps(flowNodes[0])} />
        </ReactFlowProvider>
      )
    }

    const host = mount(renderReadOnly())
    expect(host.querySelector('[data-node-error-delete="ro-bad"]')).toBeNull()
    expect(host.querySelector('[data-node-error-retry="ro-bad"]')?.textContent).toBe(
      i18n.t('generationCommon.node.renderError.retry', { lng: 'zh-CN' }),
    )
    expect(host.textContent).toContain(i18n.t('generationCommon.node.renderError.title', { lng: 'zh-CN' }))

    await act(async () => {
      await i18n.changeLanguage('en')
    })
    mount(renderReadOnly())
    expect(host.querySelector('[data-node-error-retry="ro-bad"]')?.textContent).toBe(
      i18n.t('generationCommon.node.renderError.retry', { lng: 'en' }),
    )
    expect(host.textContent).toContain(i18n.t('generationCommon.node.renderError.title', { lng: 'en' }))
    expect(host.querySelector('[data-node-error-delete="ro-bad"]')).toBeNull()
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(initialRevision)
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

  it('falls back strictly in-memory when node meta throws during projection or edges dangle, without writing back to store', () => {
    const healthy = makeNode('good-1', 0)
    const corruptMeta = {} as Record<string, unknown>
    Object.defineProperty(corruptMeta, 'previewHeight', {
      enumerable: true,
      get() {
        throw new Error('corrupt meta getter')
      },
    })
    const corruptNode = makeNode('corrupt-meta', 360, { meta: corruptMeta })
    const validEdge: GenerationCanvasEdge = { id: 'edge-good-corrupt', source: 'good-1', target: 'corrupt-meta' }
    const danglingEdge: GenerationCanvasEdge = { id: 'edge-dangling', source: 'missing-node', target: 'good-1' }

    useGenerationCanvasStore.setState({
      nodes: [healthy, corruptNode],
      edges: [validEdge, danglingEdge],
    })
    const beforeRevision = useGenerationCanvasStore.getState().persistRevision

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

    // Persisted store document was NEVER mutated or bumped by projection/render fallback.
    const afterState = useGenerationCanvasStore.getState()
    expect(afterState.persistRevision).toBe(beforeRevision)
    expect(afterState.nodes[1]).toBe(corruptNode)
    expect(afterState.edges).toEqual([validEdge, danglingEdge])

    // Direct toGenerationFlowNode fallback stays strictly in-memory as well.
    const directFallback = toGenerationFlowNode(corruptNode, false, false)
    expect(directFallback).toMatchObject({ id: 'corrupt-meta', width: 320, height: 180 })
    expect(useGenerationCanvasStore.getState().persistRevision).toBe(beforeRevision)
  })
})
