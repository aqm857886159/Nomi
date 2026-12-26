// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultWhiteboardState } from './whiteboardState'
import type { WhiteboardState } from './whiteboardTypes'

const harness = vi.hoisted(() => ({
  draftState: null as WhiteboardState | null,
  captureFile: vi.fn(),
  onDraftChange: null as (() => void) | null,
  onBoardDimensionsChange: null as ((dims: { width: number; height: number }) => void) | null,
}))

vi.mock('./WhiteboardLeaferCanvas', () => ({
  LeaferCanvas: React.forwardRef((_props: unknown, ref: React.ForwardedRef<unknown>) => {
    React.useImperativeHandle(ref, () => ({
      captureViewportFile: harness.captureFile,
      getSceneTransforms: () => ({ offsets: {}, assetTransforms: {}, flips: {} }),
      handleKeyDown: () => false,
      measureText: () => null,
      flipSelection: () => {},
      groupSelection: () => {},
      deleteSelection: () => {},
    }))
    return React.createElement('div', { 'data-testid': 'mock-leafer' })
  }),
}))
vi.mock('./WhiteboardEditingToolbar', () => ({
  WhiteboardEditingToolbar: ({ onPanelChange, onDone }: { onPanelChange: (p: 'layers' | null) => void; onDone: () => void }) =>
    React.createElement('div', null,
      React.createElement('button', { type: 'button', 'data-testid': 'open-layers', onClick: () => onPanelChange('layers') }, 'layers'),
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

import { __resetGenerationCanvasHistoryForTests, useGenerationCanvasStore } from '../../store/generationCanvasStore'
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

  it('draw -> 300ms flush -> resizeBoard -> Esc -> Cmd+Z never resurrects the cancelled doodle', async () => {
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
        position: { x: 0, y: 0 },
        size: { width: 320, height: 180 },
        status: 'success',
        result: originalResult,
        meta: { imageWidth: 1280, imageHeight: 720, keepMe: 'ok' },
      }],
      edges: [],
      groups: [],
      selectedNodeIds: ['n1'],
    })

    const onClose = vi.fn()
    const strokeState: WhiteboardState = {
      ...createDefaultWhiteboardState('16:9'),
      strokes: [{ id: 'stroke-1', layerId: 'layer-1', tool: 'brush', color: '#2563eb', size: 10, path: 'M 10 10 L 50 50', points: [[10, 10, 0.5], [50, 50, 0.5]] }],
    }
    harness.draftState = strokeState

    await act(async () => {
      root.render(
        <InlineWhiteboard
          nodeId="n1"
          sourceKind="image"
          initialState={strokeState}
          onClose={onClose}
        />,
      )
    })

    // Wait 300ms for draft flush to write whiteboardState into store.
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    // Simulate changing board dimensions/aspect (resizeBoard) — must NOT push an undo snapshot capturing the cancelled draft!
    useGenerationCanvasStore.getState().updateNode('n1', {
      size: { width: 480, height: 480 },
      meta: { ...useGenerationCanvasStore.getState().nodes[0]!.meta, userResized: true, whiteboardState: strokeState, whiteboardHasUnsavedChanges: true },
    }, { history: false })

    // Press Escape with focus on BODY.
    document.body.focus()
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(onClose).toHaveBeenCalledOnce()

    // Unmount InlineWhiteboard and advance timers past 250ms.
    await act(async () => root.unmount())
    await act(async () => {
      vi.advanceTimersByTime(500)
    })

    const afterCancel = useGenerationCanvasStore.getState().nodes[0]!
    expect(afterCancel.result).toEqual(originalResult)
    expect(afterCancel.size).toEqual({ width: 320, height: 180 })
    expect(afterCancel.meta?.whiteboardState).toBeUndefined()
    expect(afterCancel.meta?.whiteboardHasUnsavedChanges).toBeUndefined()
    expect(afterCancel.meta?.userResized).toBeUndefined()
    expect(afterCancel.meta?.keepMe).toBe('ok')
    expect(useGenerationCanvasStore.getState().canUndo).toBe(false)

    // Press Cmd+Z (undo): must NOT resurrect the cancelled stroke!
    useGenerationCanvasStore.getState().undo()
    const afterUndo = useGenerationCanvasStore.getState().nodes[0]!
    expect(afterUndo.meta?.whiteboardState).toBeUndefined()
    expect(afterUndo.size).toEqual({ width: 320, height: 180 })
    expect(afterUndo.result).toEqual(originalResult)
  })
})
