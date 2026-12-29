// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultWhiteboardState, readWhiteboardEditingState } from './whiteboardState'
import type { CanvasStroke } from './whiteboardCanvasTypes'
import type { WhiteboardState } from './whiteboardTypes'
import { closeWhiteboard, openWhiteboard, useWhiteboardSession } from './whiteboardSession'

const harness = vi.hoisted(() => ({
  draftState: null as WhiteboardState | null,
  captureFile: vi.fn(),
  resizerProps: null as null | {
    onResizeStart?: (e: unknown, g: { x: number; y: number; width: number; height: number }) => void
    onResizeEnd?: (e: unknown, g: { x: number; y: number; width: number; height: number }) => void
  },
  stroke: {
    id: 'stroke-1',
    layerId: 'layer-1',
    tool: 'brush' as const,
    color: '#2563eb',
    size: 10,
    path: 'M 10 10 L 50 50',
    points: [[10, 10, 0.5], [50, 50, 0.5]] as [number, number, number][],
  } satisfies CanvasStroke,
}))

vi.mock('@xyflow/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@xyflow/react')>()),
  NodeResizer: (props: {
    onResizeStart?: (e: unknown, g: { x: number; y: number; width: number; height: number }) => void
    onResizeEnd?: (e: unknown, g: { x: number; y: number; width: number; height: number }) => void
  }) => {
    harness.resizerProps = props
    return null
  },
}))
vi.mock('../renderRegistry', () => ({
  getGenerationNodeComponentForNode: () => function StubNode() {
    return React.createElement('div', { 'data-testid': 'stub-node' })
  },
}))

vi.mock('./WhiteboardLeaferCanvas', () => ({
  LeaferCanvas: React.forwardRef(
    (props: { onStrokeCommit?: (stroke: CanvasStroke) => void }, ref: React.ForwardedRef<unknown>) => {
      React.useImperativeHandle(ref, () => ({
        captureViewportFile: harness.captureFile,
        getSceneTransforms: () => ({ offsets: {}, assetTransforms: {}, flips: {} }),
        handleKeyDown: () => false,
        measureText: () => null,
        flipSelection: () => {},
        groupSelection: () => {},
        deleteSelection: () => {},
      }))
      return React.createElement(
        'div',
        { 'data-testid': 'mock-leafer' },
        React.createElement(
          'button',
          { type: 'button', 'data-testid': 'commit-stroke', onClick: () => props.onStrokeCommit?.(harness.stroke) },
          'commit-stroke',
        ),
      )
    },
  ),
}))
vi.mock('./WhiteboardEditingToolbar', () => ({
  WhiteboardEditingToolbar: ({
    onPanelChange,
    onDone,
    onDimensionsChange,
  }: {
    onPanelChange: (p: 'layers' | null) => void
    onDone: () => void
    onDimensionsChange?: (dims: { width: number; height: number }) => void
  }) =>
    React.createElement('div', null,
      React.createElement('button', { type: 'button', 'data-testid': 'open-layers', onClick: () => onPanelChange('layers') }, 'layers'),
      React.createElement('button', { type: 'button', 'data-testid': 'resize-board', onClick: () => onDimensionsChange?.({ width: 1024, height: 1024 }) }, 'resize'),
      React.createElement('input', { type: 'range', 'data-testid': 'wb-brush-size', min: 1, max: 50, defaultValue: 10 }),
      React.createElement('input', { type: 'color', 'data-testid': 'wb-color-picker', defaultValue: '#2563eb' }),
      React.createElement('input', { type: 'text', 'data-testid': 'wb-text-input', defaultValue: '' }),
      React.createElement('button', { type: 'button', 'data-testid': 'wb-done', onClick: onDone }, 'done'),
    ),
}))
vi.mock('../../../project/projectCanvasReadSurface', () => ({
  isProjectImportCancellation: () => false,
  withProjectAction: (run: (project: { binding: { projectId: string }; assertCurrent: () => void; signal: AbortSignal }) => unknown) =>
    run({ binding: { projectId: 'p-1' }, assertCurrent() {}, signal: new AbortController().signal }),
}))
vi.mock('../../adapters/persistNodeImage', () => ({
  persistNodeImageFile: vi.fn(),
}))

import { ReactFlowProvider, type NodeProps } from '@xyflow/react'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../../events/canvasPatchHistory'
import { toGenerationFlowNode, type GenerationFlowNode } from '../../reactFlow/generationCanvasReactFlowAdapter'
import { GenerationFlowNodeView } from '../../reactFlow/GenerationCanvasReactFlowNodes'
import { isEditableKeyboardTarget } from './whiteboardCanvasGeometry'
import WhiteboardDrawingTool from './WhiteboardDrawingTool'
import InlineWhiteboard from './InlineWhiteboard'

describe('Whiteboard Escape cancel with BODY focus & real-store undo integrity (Item 21)', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    container = document.createElement('div')
    container.setAttribute('data-workspace-input-active', 'true')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    useWhiteboardSession.setState({ nodeId: null, cancelBaseline: null })
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('handles Escape even when focus is on document.body right after opening, closing sub-panel first then aborting', async () => {
    const onDone = vi.fn()
    const onAbort = vi.fn()
    await act(async () => {
      root.render(
        <WhiteboardDrawingTool
          ownerNodeId="n1"
          initialState={createDefaultWhiteboardState('16:9')}
          onDone={onDone}
          onAbort={onAbort}
        />,
      )
    })

    // Focus stays on document.body (not inside the whiteboard container).
    document.body.focus()
    expect(document.activeElement).toBe(document.body)

    // Open layers sub-panel -> first Esc closes sub-panel without aborting.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="open-layers"]')!.click()
    })
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onAbort).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()

    // Second Esc with focus on BODY aborts (never calls onDone).
    document.body.focus()
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onAbort).toHaveBeenCalledOnce()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('allows Escape abort when focus stays on non-text toolbar inputs (range/color), while preserving Escape suppression in text inputs', async () => {
    const onDone = vi.fn()
    const onAbort = vi.fn()
    await act(async () => {
      root.render(
        <WhiteboardDrawingTool
          ownerNodeId="n1"
          initialState={createDefaultWhiteboardState('16:9')}
          onDone={onDone}
          onAbort={onAbort}
        />,
      )
    })

    const slider = container.querySelector<HTMLInputElement>('[data-testid="wb-brush-size"]')!
    const color = container.querySelector<HTMLInputElement>('[data-testid="wb-color-picker"]')!
    const textInput = container.querySelector<HTMLInputElement>('[data-testid="wb-text-input"]')!
    expect(isEditableKeyboardTarget(slider)).toBe(false)
    expect(isEditableKeyboardTarget(color)).toBe(false)
    expect(isEditableKeyboardTarget(textInput)).toBe(true)

    // Positive contrast: text input keeps Escape suppressed.
    textInput.focus()
    await act(async () => {
      textInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onAbort).not.toHaveBeenCalled()

    // Non-text brush slider & color picker must NOT deadlock Escape.
    slider.focus()
    await act(async () => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onAbort).toHaveBeenCalledTimes(1)

    color.focus()
    await act(async () => {
      color.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onAbort).toHaveBeenCalledTimes(2)
    expect(onDone).not.toHaveBeenCalled()
  })

  it('real stroke commit -> 300ms flush -> real resizeBoard -> Esc -> Cmd+Z reverts prior edit without resurrecting cancelled doodle', async () => {
    vi.useFakeTimers()
    __resetGenerationCanvasHistoryForTests()
    const originalResult = { id: 'orig-img', type: 'image' as const, url: 'nomi-local://asset/p/orig.png', createdAt: 1 }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{
        id: 'n1',
        kind: 'image',
        title: 'shot',
        prompt: 'before',
        categoryId: 'shots',
        position: { x: 10, y: 20 },
        size: { width: 320, height: 180 },
        status: 'success',
        result: originalResult,
        meta: { imageWidth: 1280, imageHeight: 720, keepMe: 'ok' },
      }],
      edges: [],
      groups: [],
      selectedNodeIds: ['n1'],
    })
    // Push a real prior undoable edit so canUndo === true before opening the whiteboard.
    useGenerationCanvasStore.getState().updateNodePrompt('n1', 'after-edit')
    expect(useGenerationCanvasStore.getState().canUndo).toBe(true)

    const onClose = vi.fn()
    useWhiteboardSession.setState({ nodeId: 'n1' })
    await act(async () => {
      root.render(
        <InlineWhiteboard
          nodeId="n1"
          sourceKind="image"
          initialState={createDefaultWhiteboardState('16:9')}
          onClose={onClose}
        />,
      )
    })

    // Drive a real stroke commit through LeaferCanvas -> WhiteboardDrawingTool.commitStroke -> scheduleDraft.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="commit-stroke"]')!.click()
    })
    // Wait 300ms for the real debounced draft flush to persist whiteboardState into the store.
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    const flushedState = useGenerationCanvasStore.getState().nodes[0]?.meta?.whiteboardState as WhiteboardState | undefined
    expect(flushedState?.strokes.some((s) => s.id === 'stroke-1')).toBe(true)

    // Drive InlineWhiteboard's real resizeBoard callback through WhiteboardEditingToolbar.onDimensionsChange.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="resize-board"]')!.click()
    })
    expect(useGenerationCanvasStore.getState().nodes[0]?.size).toEqual({ width: 256, height: 256 })

    // Press Escape with focus on BODY.
    document.body.focus()
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()

    // Unmount InlineWhiteboard, end session, and advance timers past 250ms.
    useWhiteboardSession.setState({ nodeId: null })
    await act(async () => root.unmount())
    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    const afterCancel = useGenerationCanvasStore.getState().nodes[0]!
    expect(afterCancel.prompt).toBe('after-edit')
    expect(afterCancel.result).toEqual(originalResult)
    expect(afterCancel.position).toEqual({ x: 10, y: 20 })
    expect(afterCancel.size).toEqual({ width: 320, height: 180 })
    expect(afterCancel.meta?.whiteboardState).toBeUndefined()
    expect(afterCancel.meta?.whiteboardHasUnsavedChanges).toBeUndefined()
    expect(afterCancel.meta?.userResized).toBeUndefined()
    expect(afterCancel.meta?.keepMe).toBe('ok')
    expect(useGenerationCanvasStore.getState().canUndo).toBe(true)

    // Press Cmd+Z (undo) once: reverts the real prior edit ('after-edit' -> 'before') and NEVER resurrects the cancelled stroke/resize!
    useGenerationCanvasStore.getState().undo()
    const afterUndo = useGenerationCanvasStore.getState().nodes[0]!
    expect(afterUndo.prompt).toBe('before')
    expect(afterUndo.meta?.whiteboardState).toBeUndefined()
    expect(afterUndo.size).toEqual({ width: 320, height: 180 })
    expect(afterUndo.result).toEqual(originalResult)
  })

  it('outer-frame NodeResizer drag during active inline whiteboard skips captureHistory (no draft resurrection on Esc + Cmd+Z), while normal closed-whiteboard resize still records undo', async () => {
    __resetGenerationCanvasHistoryForTests()
    const strokeDraft: WhiteboardState = {
      ...createDefaultWhiteboardState('16:9'),
      strokes: [harness.stroke],
    }
    const baseNode = {
      id: 'n1',
      kind: 'image' as const,
      title: 'shot',
      prompt: 'before',
      categoryId: 'shots' as const,
      position: { x: 10, y: 20 },
      size: { width: 320, height: 180 },
      status: 'success' as const,
      meta: { imageWidth: 1280, imageHeight: 720, whiteboardState: strokeDraft },
    }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [baseNode],
      edges: [],
      groups: [],
      selectedNodeIds: ['n1'],
    })
    const flowNode = toGenerationFlowNode(useGenerationCanvasStore.getState().nodes[0]!, true, false, true)
    const nodeProps = {
      id: flowNode.id,
      data: flowNode.data,
      selected: true,
      type: 'generation',
      dragging: false,
      draggable: true,
      selectable: true,
      deletable: true,
      isConnectable: true,
      zIndex: 5,
      positionAbsoluteX: flowNode.position.x,
      positionAbsoluteY: flowNode.position.y,
      width: flowNode.width,
      height: flowNode.height,
    } as unknown as NodeProps<GenerationFlowNode>

    harness.resizerProps = null
    useWhiteboardSession.setState({ nodeId: 'n1' })
    await act(async () => {
      root.render(
        <ReactFlowProvider initialNodes={[flowNode]} initialEdges={[]}>
          <GenerationFlowNodeView {...nodeProps} />
        </ReactFlowProvider>,
      )
    })
    expect(harness.resizerProps).not.toBeNull()

    // Drag outer frame while inline whiteboard is active -> must NOT push an undo snapshot capturing whiteboardState!
    await act(async () => {
      harness.resizerProps!.onResizeStart?.({}, { x: 10, y: 20, width: 320, height: 180 })
      harness.resizerProps!.onResizeEnd?.({}, { x: 0, y: 0, width: 480, height: 270 })
    })
    expect(useGenerationCanvasStore.getState().canUndo).toBe(false)
    expect(useGenerationCanvasStore.getState().nodes[0]?.size).toEqual({ width: 480, height: 270 })

    // Positive contrast: once whiteboard is closed, outer-frame resize DOES record an undo step.
    useWhiteboardSession.setState({ nodeId: null })
    await act(async () => {
      harness.resizerProps!.onResizeStart?.({}, { x: 0, y: 0, width: 480, height: 270 })
      harness.resizerProps!.onResizeEnd?.({}, { x: 0, y: 0, width: 520, height: 292 })
    })
    expect(useGenerationCanvasStore.getState().canUndo).toBe(true)
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes[0]?.size).toEqual({ width: 480, height: 270 })
  })

  it('interleaved move of another node while whiteboard has stroke + outer-frame resize -> Esc -> Undo moves other node back without resurrecting cancelled draft', async () => {
    vi.useFakeTimers()
    __resetGenerationCanvasHistoryForTests()
    const originalResult = { id: 'orig-img', type: 'image' as const, url: 'nomi-local://asset/p/orig.png', createdAt: 1 }
    const n1 = {
      id: 'n1',
      kind: 'image' as const,
      title: 'shot-1',
      prompt: 'before',
      categoryId: 'shots' as const,
      position: { x: 10, y: 20 },
      size: { width: 320, height: 180 },
      status: 'success' as const,
      result: originalResult,
      meta: { imageWidth: 1280, imageHeight: 720, keepMe: 'ok' },
    }
    const n2 = {
      id: 'n2',
      kind: 'image' as const,
      title: 'shot-2',
      prompt: 'other',
      categoryId: 'shots' as const,
      position: { x: 400, y: 0 },
      size: { width: 320, height: 180 },
      status: 'idle' as const,
    }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [n1, n2],
      edges: [],
      groups: [],
      selectedNodeIds: ['n1'],
    })

    const flowNode = toGenerationFlowNode(useGenerationCanvasStore.getState().nodes[0]!, true, false, true)
    const nodeProps = {
      id: flowNode.id,
      data: flowNode.data,
      selected: true,
      type: 'generation',
      dragging: false,
      draggable: true,
      selectable: true,
      deletable: true,
      isConnectable: true,
      zIndex: 5,
      positionAbsoluteX: flowNode.position.x,
      positionAbsoluteY: flowNode.position.y,
      width: flowNode.width,
      height: flowNode.height,
    } as unknown as NodeProps<GenerationFlowNode>

    const onClose = vi.fn()
    harness.resizerProps = null
    useWhiteboardSession.setState({ nodeId: 'n1' })
    await act(async () => {
      root.render(
        <ReactFlowProvider initialNodes={[flowNode]} initialEdges={[]}>
          <GenerationFlowNodeView {...nodeProps} />
          <InlineWhiteboard
            nodeId="n1"
            sourceKind="image"
            initialState={createDefaultWhiteboardState('16:9')}
            onClose={onClose}
          />
        </ReactFlowProvider>,
      )
    })

    // 1. Draw stroke on n1 & wait for 300ms debounced draft flush
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="commit-stroke"]')!.click()
    })
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    expect((useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')?.meta?.whiteboardState as WhiteboardState | undefined)?.strokes.length).toBe(1)

    // 2. Drag outer frame of n1 while whiteboard is open
    await act(async () => {
      harness.resizerProps!.onResizeStart?.({}, { x: 10, y: 20, width: 320, height: 180 })
      harness.resizerProps!.onResizeEnd?.({}, { x: 0, y: 0, width: 480, height: 270 })
    })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')?.size).toEqual({ width: 480, height: 270 })

    // 3. Interleaved undoable edit on ANOTHER node (move n2)
    useGenerationCanvasStore.getState().captureHistory()
    useGenerationCanvasStore.getState().moveNodes([{ nodeId: 'n2', position: { x: 640, y: 80 } }])
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n2')?.position).toEqual({ x: 640, y: 80 })
    expect(useGenerationCanvasStore.getState().canUndo).toBe(true)

    // 4. Press Esc to cancel n1 whiteboard
    document.body.focus()
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()
    useWhiteboardSession.setState({ nodeId: null })
    await act(async () => root.unmount())
    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    // 5. Press Cmd+Z (undo): must undo n2's move ONLY, and NEVER resurrect n1's cancelled strokes or resized frame!
    useGenerationCanvasStore.getState().undo()
    const n1AfterUndo = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')!
    const n2AfterUndo = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n2')!
    expect(n2AfterUndo.position).toEqual({ x: 400, y: 0 })
    expect(n1AfterUndo.position).toEqual({ x: 10, y: 20 })
    expect(n1AfterUndo.size).toEqual({ width: 320, height: 180 })
    expect(n1AfterUndo.result).toEqual(originalResult)
    expect(n1AfterUndo.meta?.whiteboardState).toBeUndefined()
    expect(n1AfterUndo.meta?.whiteboardHasUnsavedChanges).toBeUndefined()
    expect(n1AfterUndo.meta?.userResized).toBeUndefined()
    expect(n1AfterUndo.meta?.keepMe).toBe('ok')
  })

  it('survives viewport virtualization unmount/remount while session stays open: Esc still restores pre-session state and Undo only reverts interleaved edit on n2', async () => {
    vi.useFakeTimers()
    __resetGenerationCanvasHistoryForTests()
    const originalResult = { id: 'orig-img', type: 'image' as const, url: 'nomi-local://asset/p/orig.png', createdAt: 1 }
    const n1 = {
      id: 'n1',
      kind: 'image' as const,
      title: 'shot-1',
      prompt: 'before',
      categoryId: 'shots' as const,
      position: { x: 10, y: 20 },
      size: { width: 320, height: 180 },
      status: 'success' as const,
      result: originalResult,
      meta: { imageWidth: 1280, imageHeight: 720, keepMe: 'ok' },
    }
    const n2 = {
      id: 'n2',
      kind: 'image' as const,
      title: 'shot-2',
      prompt: 'other',
      categoryId: 'shots' as const,
      position: { x: 400, y: 0 },
      size: { width: 320, height: 180 },
      status: 'idle' as const,
    }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [n1, n2],
      edges: [],
      groups: [],
      selectedNodeIds: ['n1'],
    }, 'p-1')

    // Open session through real single owner so cancelBaseline is captured before any mount mutation.
    await act(async () => {
      await openWhiteboard('n1')
    })
    expect(useWhiteboardSession.getState().nodeId).toBe('n1')
    expect(useWhiteboardSession.getState().cancelBaseline?.size).toEqual({ width: 320, height: 180 })

    const renderWhiteboard = async () => {
      const liveN1 = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')!
      const flowNode = toGenerationFlowNode(liveN1, true, false, true)
      const nodeProps = {
        id: flowNode.id,
        data: flowNode.data,
        selected: true,
        type: 'generation',
        dragging: false,
        draggable: true,
        selectable: true,
        deletable: true,
        isConnectable: true,
        zIndex: 5,
        positionAbsoluteX: flowNode.position.x,
        positionAbsoluteY: flowNode.position.y,
        width: flowNode.width,
        height: flowNode.height,
      } as unknown as NodeProps<GenerationFlowNode>
      harness.resizerProps = null
      await act(async () => {
        root.render(
          <ReactFlowProvider initialNodes={[flowNode]} initialEdges={[]}>
            <GenerationFlowNodeView {...nodeProps} />
            <InlineWhiteboard
              nodeId="n1"
              sourceKind="image"
              initialState={readWhiteboardEditingState(liveN1) ?? createDefaultWhiteboardState('16:9')}
              onClose={() => closeWhiteboard('n1')}
            />
          </ReactFlowProvider>,
        )
      })
    }

    await renderWhiteboard()

    // 1. Draw stroke + 300ms flush + resize (both board ratio resize and outer-frame drag).
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="commit-stroke"]')!.click()
    })
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="resize-board"]')!.click()
    })
    await act(async () => {
      harness.resizerProps!.onResizeStart?.({}, { x: 10, y: 20, width: 256, height: 256 })
      harness.resizerProps!.onResizeEnd?.({}, { x: 0, y: 0, width: 480, height: 270 })
    })
    expect((useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')?.meta?.whiteboardState as WhiteboardState | undefined)?.strokes.length).toBe(1)
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')?.size).toEqual({ width: 480, height: 270 })
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')?.position).toEqual({ x: 0, y: 0 })

    // 2. Simulate React Flow onlyRenderVisibleElements unmounting InlineWhiteboard while session stays open.
    await act(async () => {
      root.render(null)
    })
    expect(useWhiteboardSession.getState().nodeId).toBe('n1')

    // 3. Interleaved undoable edit on n2 while n1 is virtualized away.
    useGenerationCanvasStore.getState().captureHistory()
    useGenerationCanvasStore.getState().moveNodes([{ nodeId: 'n2', position: { x: 640, y: 80 } }])
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n2')?.position).toEqual({ x: 640, y: 80 })

    // 4. Pan back: remount InlineWhiteboard with the already-mutated live node.
    await renderWhiteboard()
    // Remount must NOT overwrite the active in-session resized dimensions or recapture mutated state as cancel baseline.
    expect(useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')?.size).toEqual({ width: 480, height: 270 })

    // 5. Press Escape -> restores original pre-session position, size, and meta (zero strokes / no whiteboardState).
    document.body.focus()
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(useWhiteboardSession.getState().nodeId).toBeNull()
    expect(useWhiteboardSession.getState().cancelBaseline).toBeNull()

    await act(async () => {
      root.render(null)
      vi.advanceTimersByTime(500)
    })

    const n1AfterCancel = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')!
    expect(n1AfterCancel.position).toEqual({ x: 10, y: 20 })
    expect(n1AfterCancel.size).toEqual({ width: 320, height: 180 })
    expect(n1AfterCancel.result).toEqual(originalResult)
    expect(n1AfterCancel.meta?.whiteboardState).toBeUndefined()
    expect(n1AfterCancel.meta?.whiteboardHasUnsavedChanges).toBeUndefined()
    expect(n1AfterCancel.meta?.userResized).toBeUndefined()
    expect(n1AfterCancel.meta?.keepMe).toBe('ok')

    // 6. Undo reverts ONLY n2 without resurrecting n1's cancelled draft or resize!
    useGenerationCanvasStore.getState().undo()
    const n1AfterUndo = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n1')!
    const n2AfterUndo = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'n2')!
    expect(n2AfterUndo.position).toEqual({ x: 400, y: 0 })
    expect(n1AfterUndo.position).toEqual({ x: 10, y: 20 })
    expect(n1AfterUndo.size).toEqual({ width: 320, height: 180 })
    expect(n1AfterUndo.result).toEqual(originalResult)
    expect(n1AfterUndo.meta?.whiteboardState).toBeUndefined()
    expect(n1AfterUndo.meta?.whiteboardHasUnsavedChanges).toBeUndefined()
    expect(n1AfterUndo.meta?.userResized).toBeUndefined()
    expect(n1AfterUndo.meta?.keepMe).toBe('ok')
  })
})
