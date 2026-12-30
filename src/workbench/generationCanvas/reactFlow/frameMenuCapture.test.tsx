// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import '../../../i18n'
import { createProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import FrameContextMenu from '../components/FrameContextMenu'
import { GroupFrameList } from '../components/GroupFrame'
import { useCanvasFrameActions } from '../components/useCanvasFrameActions'
import { useCanvasSelectionDrag } from '../components/useCanvasSelectionDrag'
import { clearHistory } from '../events/canvasPatchHistory'
import { createGenerationNode } from '../model/graphOps'
import { useGenerationCanvasStore as canvas } from '../store/generationCanvasStore'
import { useGenerationCanvasReactFlowMenus } from './useGenerationCanvasReactFlowMenus'
import { useGenerationCanvasReactFlowPointer } from './useGenerationCanvasReactFlowPointer'

async function mountStage() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  // jsdom 不提供 CSS.escape。夹具只用简单字母作组号和成员号。
  if (typeof globalThis.CSS?.escape !== 'function') vi.stubGlobal('CSS', { escape: (id: string) => id })
  const session = createProjectSessionTestHarness()
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(async () => {
    await act(async () => root.unmount())
    host.remove()
    session.dispose()
    canvas.setState(canvas.getInitialState(), true)
    clearHistory()
    vi.unstubAllGlobals()
  })
  const boxes = ['A', 'B'].map((id, index) => ({
    group: { id, name: id, nodeIds: [id.toLowerCase()], categoryId: 'shots', createdAt: 1, updatedAt: 1 },
    left: index * 500, top: 0, width: 440, height: 440, memberCount: 1, empty: false,
  }))
  const nodes = boxes.map(({ group, left }) => ({
    ...createGenerationNode({ id: group.nodeIds[0], kind: 'image', x: left + 80, y: 80 }),
    categoryId: 'shots', groupId: group.id,
  }))
  const flow = { getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: vi.fn() }
  const captured = vi.fn()
  function Stage() {
    const hostRef = React.useRef<HTMLDivElement>(null)
    const zoomRef = React.useRef(1)
    const offsetRef = React.useRef({ x: 0, y: 0 })
    const store = canvas.getState()
    const frame = useCanvasFrameActions({ readOnly: false, stageRef: hostRef })
    const drag = useCanvasSelectionDrag({ ...store, zoomRef, readOnly: false, onSelectEmptyFrame: frame.selectFrame })
    const pan = useGenerationCanvasReactFlowPointer({
      hostRef, flow, readOnly: false, activeCategoryId: 'shots', rememberCategoryViewport: vi.fn(),
    })
    const frameMenu = { onFrameMenu: frame.openFrameMenu, onCloseFrameMenu: frame.frameMenu?.onClose }
    const menus = useGenerationCanvasReactFlowMenus({
      ...store, ...pan, ...frameMenu, readOnly: false, hostRef, zoomRef, offsetRef, activeCategoryId: 'shots',
      nodeById: new Map(nodes.map(node => [node.id, node])), visibleGroups: store.groups,
      handleConnectToGroup: store.connectToGroup, groupSelectedNodes: () => store.groupSelectedNodes('shots'),
      getCanvasPointFromClientPoint: (x, y) => ({ x, y }), pasteAtClientPoint: vi.fn(),
    })
    return (
      <div ref={hostRef} className="generation-canvas-v2__stage" data-shortcut-surface="canvas" data-workspace-input-active="true"
        onPointerDownCapture={event => { captured(event.target); menus.handleStagePointerDownCapture(event) }}
        onPointerDown={menus.handleStagePointerDown} onPointerMove={menus.handleStagePointerMove}
        onPointerUp={menus.handleStagePointerEnd} onContextMenu={menus.handleStageContextMenu}>
        <GroupFrameList boxes={boxes} onPointerDown={drag.handleGroupFramePointerDown} frame={{
          membershipPreview: null, editingGroupId: frame.editingFrameId, onEditingChange: frame.setEditingFrameId,
          onRename: store.renameGroup, onDescribe: store.setGroupDescription, onOpenMenu: frame.openFrameMenu,
        }} />
        {frame.frameMenu && <FrameContextMenu {...frame.frameMenu} onAction={frame.handleFrameMenuAction}
          onPointerDown={event => event.stopPropagation()} />}
      </div>
    )
  }

  await session.open('frame-menu')
  canvas.setState({ nodes, groups: boxes.map(box => box.group), edges: [], selectedNodeIds: ['a'] })
  await act(async () => root.render(<Stage />))
  const a = host.querySelector<HTMLElement>('[data-group-id="A"]')!
  const b = host.querySelector<HTMLElement>('[data-group-id="B"]')!
  const menu = () => document.querySelector<HTMLElement>('[data-frame-menu="true"]')
  await pointer(a, 'pointerdown', 2, 2, 20)
  await pointer(a, 'pointerup', 2, 0, 20)
  expect(menu()?.isConnected).toBe(true)
  expect(canvas.getState().selectedNodeIds).toEqual(['a'])
  return { host, a, b, menu, captured }
}

async function pointer(target: Element, type: string, button: number, buttons: number, clientX: number) {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button, buttons, clientX, clientY: 120,
  })
  await act(async () => { target.dispatchEvent(event) })
  return event
}

it('dismisses the original frame menu on a press consumed by another frame and still drags that frame', async () => {
  const { b, menu, captured } = await mountStage()
  const down = await pointer(b, 'pointerdown', 0, 1, 520)
  expect(captured).toHaveBeenLastCalledWith(b)
  expect(down.defaultPrevented).toBe(true)
  expect(canvas.getState().selectedNodeIds).toEqual(['b'])
  // Radix 的 document 冒泡处理拿不到这次按下；不补 click 或 focusin 来帮它关菜单。
  expect(menu()).toBeNull()
  await pointer(b, 'pointermove', -1, 1, 550)
  await pointer(b, 'pointerup', 0, 0, 550)
  expect(canvas.getState().nodes.map(node => [node.id, node.position.x])).toEqual([['a', 80], ['b', 610]])
})

it('lets the frame menu portal finish editing its target despite capture by the stage', async () => {
  const { host, a, b, menu, captured } = await mountStage()
  const edit = menu()!.querySelector<HTMLButtonElement>('[data-menu-item="edit"]')!
  expect(edit).toBeInstanceOf(HTMLButtonElement)
  expect(host.contains(edit)).toBe(false)
  await pointer(edit, 'pointerdown', 0, 1, 35)
  expect(captured).toHaveBeenLastCalledWith(edit)
  expect(edit.isConnected).toBe(true)
  await pointer(edit, 'pointerup', 0, 0, 35)
  await act(async () => { edit.click() })
  expect(menu()).toBeNull()
  expect(a.querySelector<HTMLInputElement>('[data-field="name"]')?.value).toBe('A')
  expect(b.querySelector('[data-field="name"]')).toBeNull()
})
