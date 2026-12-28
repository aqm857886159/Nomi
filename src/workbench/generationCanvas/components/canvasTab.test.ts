// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { useNodeAttachedPanel } from '../nodes/nodeAttachedPanel'
import { useClearHiddenNodePromptFocus, useNodePromptFocusRequest, useNodePromptFocusStore } from '../nodes/nodePromptFocus'
import { runNodeTryRecipe } from '../quickActions/nodeTryRecipes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'
import { createCanvasKeydownHandler } from './useCanvasShortcuts'

const nodes = [
  createGenerationNode({ id: 'a', kind: 'image' }),
  createGenerationNode({ id: 'b', kind: 'video' }),
  createGenerationNode({ id: 'c', kind: 'asset' }),
]

function versionGridNodes() {
  const history = ['first', 'second'].map(id => ({
    id, type: 'image' as const, url: `nomi-local://asset/${id}.png`, createdAt: 1,
  }))
  return [{ ...nodes[0], result: history[0], history, resultStackOpen: true }]
}

afterEach(() => {
  document.body.replaceChildren()
  __resetGenerationCanvasHistoryForTests()
  useGenerationCanvasStore.setState({ nodes: [], edges: [], selectedNodeIds: [] })
  useNodePromptFocusStore.setState({ request: null })
})

function pressTab(selectedNodeIds: string[], options: {
  editor?: HTMLElement
  shiftKey?: boolean
  canvasNodes?: typeof nodes
} = {}) {
  const { editor, shiftKey = false, canvasNodes = nodes } = options
  useGenerationCanvasStore.setState({ nodes: canvasNodes, selectedNodeIds })
  const stage = document.createElement('div')
  stage.dataset.workspaceInputActive = 'true'
  document.body.append(stage)
  const openAddNodeMenu = vi.fn()
  const handler = createCanvasKeydownHandler({
    stageRef: { current: stage }, selectedNodeCount: selectedNodeIds.length, selectedGroupCount: 0, activeCategoryId: 'shots',
    setActiveEdge: vi.fn(), cancelConnection: vi.fn(), deleteSelectedNodes: vi.fn(),
    groupSelectedNodes: vi.fn(), ungroupSelectedNodes: vi.fn(), copySelectedNodes: vi.fn(), cutSelectedNodes: vi.fn(),
    pasteNodes: vi.fn(), zoomByStep: vi.fn(), undo: vi.fn(), redo: vi.fn(), duplicateSelectedNodes: vi.fn(),
    connectSelectedNodes: vi.fn(), tidyCanvas: vi.fn(), openAddNodeMenu,
  })
  stage.addEventListener('keydown', handler)
  if (editor) {
    stage.append(editor)
    editor.focus()
    expect(document.activeElement).toBe(editor)
  }
  const event = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey, bubbles: true, cancelable: true })
  ;(editor ?? stage).dispatchEvent(event)
  return { event, openAddNodeMenu, request: useNodePromptFocusStore.getState().request }
}

describe('canvas Tab', () => {
  it('requests focus for the sole selected node even before its composer mounts', () => {
    const { event, openAddNodeMenu, request } = pressTab(['b'])
    expect(request?.nodeId).toBe('b')
    expect(openAddNodeMenu).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(true)
  })

  it.each([[], ['a', 'b'], ['a', 'b', 'c'], ['c']].map(ids => ({ ids })))('opens the menu for $ids without queuing focus', ({ ids }) => {
    const { event, openAddNodeMenu, request } = pressTab(ids)
    expect(request).toBeNull()
    expect(openAddNodeMenu).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('still focuses when the open flag has no version cards to display', () => {
    const { request } = pressTab(['a'], { canvasNodes: [{ ...nodes[0], resultStackOpen: true }] })
    expect(request?.nodeId).toBe('a')
  })

  it('opens the menu without queuing focus while the version grid is open', () => {
    const canvasNodes = versionGridNodes()
    expect(pressTab(['a']).request?.nodeId).toBe('a')
    const { openAddNodeMenu, request } = pressTab(['a'], { canvasNodes })
    expect(request).toBeNull()
    expect(openAddNodeMenu).toHaveBeenCalledTimes(1)
  })

  it('opens the menu without queuing focus while an attached panel is open', () => {
    function Panel() {
      useNodeAttachedPanel('b')
      return null
    }
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const root = createRoot(document.createElement('div'))
    try {
      act(() => root.render(createElement(Panel)))
      const { openAddNodeMenu, request } = pressTab(['b'])
      expect(request).toBeNull()
      expect(openAddNodeMenu).toHaveBeenCalledTimes(1)
    } finally {
      act(() => root.unmount())
      vi.unstubAllGlobals()
    }
  })

  it('preserves Try focus until projected selection catches up', () => {
    function Card({ selected }: { selected: boolean }) {
      useClearHiddenNodePromptFocus('a', selected, false)
      return null
    }
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const root = createRoot(document.createElement('div'))
    try {
      useGenerationCanvasStore.setState({ nodes, selectedNodeIds: [] })
      act(() => root.render(createElement(Card, { selected: false })))
      act(() => runNodeTryRecipe('a', 'image.reference'))
      expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['a'])
      expect(useNodePromptFocusStore.getState().request?.nodeId).toBe('a')
      act(() => useGenerationCanvasStore.getState().selectNode('b'))
      expect(useNodePromptFocusStore.getState().request).toBeNull()
    } finally {
      act(() => root.unmount())
      vi.unstubAllGlobals()
    }
  })

  it.each(['read-only', 'version grid'])('drops stale focus on %s without cancelling another node or a fresh Tab', reason => {
    const focus = vi.fn(() => true)
    function Composer() {
      useNodePromptFocusRequest('a', focus)
      return null
    }
    function Host({ wanted }: { wanted: boolean }) {
      useClearHiddenNodePromptFocus('a', wanted, !wanted && reason === 'read-only')
      return wanted ? createElement(Composer) : null
    }
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.useFakeTimers()
    const root = createRoot(document.createElement('div'))
    try {
      expect(pressTab(['a']).request?.nodeId).toBe('a')
      if (reason === 'version grid') {
        useGenerationCanvasStore.setState({ nodes: versionGridNodes() })
      }
      act(() => root.render(createElement(Host, { wanted: false })))
      expect(useNodePromptFocusStore.getState().request).toBeNull()
      act(() => { useGenerationCanvasStore.setState({ nodes }) })
      act(() => root.render(createElement(Host, { wanted: true })))
      act(() => { vi.advanceTimersByTime(32) })
      expect(focus).not.toHaveBeenCalled()
      act(() => { pressTab(['a']) })
      act(() => { vi.advanceTimersByTime(32) })
      expect(focus).toHaveBeenCalledTimes(1)
      act(() => { pressTab(['b']) })
      act(() => root.render(createElement(Host, { wanted: false })))
      expect(useNodePromptFocusStore.getState().request?.nodeId).toBe('b')
    } finally {
      act(() => root.unmount())
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('leaves Shift+Tab to native focus navigation', () => {
    const { event, openAddNodeMenu, request } = pressTab(['b'], { shiftKey: true })
    expect(event.defaultPrevented).toBe(false)
    expect(openAddNodeMenu).not.toHaveBeenCalled()
    expect(request).toBeNull()
  })

  it.each(['input', 'textarea', 'div'])('leaves Tab in a focused %s editor alone', tag => {
    const editor = document.createElement(tag)
    if (tag === 'div') editor.setAttribute('contenteditable', 'true')
    const { event, openAddNodeMenu, request } = pressTab(['b'], { editor })
    expect(event.defaultPrevented).toBe(false)
    expect(openAddNodeMenu).not.toHaveBeenCalled()
    expect(request).toBeNull()
  })
})
