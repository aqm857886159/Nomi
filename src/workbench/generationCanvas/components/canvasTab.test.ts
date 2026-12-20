// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { useNodePromptFocusStore } from '../nodes/nodePromptFocus'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { createCanvasKeydownHandler } from './useCanvasShortcuts'

const nodes = [
  createGenerationNode({ id: 'a', kind: 'image' }),
  createGenerationNode({ id: 'b', kind: 'video' }),
  createGenerationNode({ id: 'c', kind: 'asset' }),
]

afterEach(() => {
  document.body.replaceChildren()
  useGenerationCanvasStore.setState({ nodes: [], selectedNodeIds: [] })
  useNodePromptFocusStore.setState({ request: null })
})

function pressTab(selectedNodeIds: string[], editor?: HTMLElement) {
  useGenerationCanvasStore.setState({ nodes, selectedNodeIds })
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
  const event = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true })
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

  it.each(['input', 'textarea', 'div'])('leaves Tab in a focused %s editor alone', tag => {
    const editor = document.createElement(tag)
    if (tag === 'div') editor.setAttribute('contenteditable', 'true')
    const { event, openAddNodeMenu, request } = pressTab(['b'], editor)
    expect(event.defaultPrevented).toBe(false)
    expect(openAddNodeMenu).not.toHaveBeenCalled()
    expect(request).toBeNull()
  })
})
