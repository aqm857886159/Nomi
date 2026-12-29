import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { getViewportForBounds, type Viewport } from '@xyflow/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LIGHTWEIGHT_NODE_ZOOM_THRESHOLD } from '../components/canvasNodeLevelOfDetail'
import { fitPaddingFromRatio } from '../model/canvasFitBounds'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { closeRegionEdit, openRegionEdit, peekRegionBefore } from '../regionEdit/regionEditSession'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resolveBrandFigureSize, type NomiAgentPose } from '../../../design/brandPlaces.mjs'
import { BOTTOM_DOCK_ATTR, collectCanvasOverlayRects } from '../../generation/workspaceBottomDocks'
import { editingBoundsFitInView, editingView, fitEditingBounds, selectedEditor } from './selectionComposerViewport'
import { useCanvasEditingFit, useSelectionComposerPan } from './useSelectionComposerPan'

const { flowMock, viewportMockState } = vi.hoisted(() => ({
  viewportMockState: { useRealHelpers: false, composerMounted: true, multiSelectionActive: false },
  flowMock: {
    getNodesBounds: () => ({ x: 80, y: 80, width: 3800, height: 2600 }),
    getNodes: () => [],
    getViewport: () => ({ x: 0, y: 0, zoom: 0.22 }),
    setViewport: vi.fn(),
  },
}))

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  return {
    ...actual,
    useReactFlow: () => flowMock,
    useReactFlowStoreApi: () => ({ optionsStore: { getState: () => viewportMockState }, nodesStore: { getState: () => ({ nodeLookup: new Map([['idle', {}]]) }) } }),
  }
})

vi.mock('./selectionComposerViewport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./selectionComposerViewport')>()
  return {
    ...actual,
    composerMounted: (...args: Parameters<typeof actual.composerMounted>) => viewportMockState.useRealHelpers
      ? actual.composerMounted(...args)
      : viewportMockState.composerMounted,
    fitEditingBounds: vi.fn(actual.fitEditingBounds),
    editingView: (...args: Parameters<typeof actual.editingView>) => viewportMockState.useRealHelpers
      ? actual.editingView(...args)
      : { left: 0, top: 0, width: 750, height: 580 },
    selectedEditor: (...args: Parameters<typeof actual.selectedEditor>) => viewportMockState.useRealHelpers
      ? actual.selectedEditor(...args)
      : {
          node: { x: 800, y: 80, width: 420, height: 420 },
          composer: { width: 600, height: 220, gap: 12 },
        },
  }
})
const mount = useSelectionComposerPan
afterEach(() => {
  viewportMockState.useRealHelpers = false
  viewportMockState.composerMounted = true
  viewportMockState.multiSelectionActive = false
  vi.mocked(fitEditingBounds).mockClear()
  flowMock.setViewport.mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setupSelection() {
  const callbacks = new Map<number, () => void>()
  let sequence = 0
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { callbacks.set(++sequence, cb); return sequence })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id))
  const tick = () => { for (const [id, callback] of [...callbacks]) { callbacks.delete(id); callback() } }
  vi.spyOn(React, 'useRef').mockImplementation(current => ({ current }))
  vi.spyOn(React, 'useCallback').mockImplementation(cb => cb)
  let dispose: void | (() => void)
  vi.spyOn(React, 'useEffect').mockImplementation(effect => { dispose = effect() })
  const host = Object.assign(new EventTarget(), { dataset: {} }) as unknown as HTMLDivElement
  const animate = vi.fn()
  const source = { id: 'image', kind: 'image' as const, title: '', position: { x: 0, y: 0 } }
  const video = { ...source, id: 'video', kind: 'video' as const }
  useGenerationCanvasStore.setState({ nodes: [source], edges: [], selectedNodeIds: [] })
  const takeViewport = mount({ current: host }, { current: [source] }, { current: false },
    () => ({ x: 0, y: 0, zoom: 1 }), animate, vi.fn(), false)
  return { callbacks, tick, host, animate, source, video, takeViewport, dispose: () => dispose?.() }
}

it.each(['pointerdown', 'wheel', 'viewport', 'deselect', 'uninterrupted'] as const)(
  'a selection owns its two deferred frames and model wait until %s', (gesture) => {
    const { callbacks, tick, host, animate, source, video, takeViewport, dispose } = setupSelection()
    try {
      // The right ring and image toolbar connect the new card synchronously after selecting it.
      useGenerationCanvasStore.setState({ nodes: [source, video], selectedNodeIds: [video.id] })
      useGenerationCanvasStore.setState({ edges: [{ id: 'e', source: source.id, target: video.id }] })
      if (gesture !== 'pointerdown') { tick(); tick() } // The derived video now awaits its model.
      expect(callbacks.size).toBe(1)
      if (gesture === 'viewport') takeViewport()
      if (gesture === 'deselect') useGenerationCanvasStore.setState({ selectedNodeIds: [] })
      if (gesture === 'wheel' || gesture === 'pointerdown') host.dispatchEvent(new Event(gesture))
      useGenerationCanvasStore.setState({ nodes: [source, { ...video, meta: { modelKey: 'ready' } }] })
      tick()
      useGenerationCanvasStore.setState({ nodes: [{ ...source, title: 'edited' }, video] })
      tick()
      expect(animate).toHaveBeenCalledTimes(gesture === 'uninterrupted' ? 1 : 0)
      if (gesture === 'uninterrupted') expect(animate.mock.calls[0]![0]).toBeLessThan(1)
      expect(callbacks.size).toBe(0)
    } finally { dispose() }
  })

it.each(['image', 'video'] as const)('keeps the viewport still when a standalone %s box overflows', (kind) => {
  const { callbacks, tick, animate, source, video, dispose } = setupSelection()
  const added = { ...video, kind, meta: { modelKey: 'ready' } }
  try {
    if (kind === 'image') {
      // Imports can add an unselected card and select it in separate writes before rendering.
      useGenerationCanvasStore.setState({ nodes: [source, added] })
      useGenerationCanvasStore.setState({ selectedNodeIds: [added.id] })
    } else {
      useGenerationCanvasStore.setState({ nodes: [source, added], selectedNodeIds: [added.id] })
    }
    tick()
    // An edge arriving after the first frame must not grant the insertion a reveal.
    if (kind === 'video') useGenerationCanvasStore.setState({ edges: [{ id: 'late', source: source.id, target: added.id }] })
    tick()
    tick()
    expect(animate).not.toHaveBeenCalled()
    expect(callbacks.size).toBe(0)
  } finally { dispose() }
})

it('pans an existing, previously unselected overflowing card once at its current zoom', () => {
  const { callbacks, tick, animate, source, dispose } = setupSelection()
  try {
    useGenerationCanvasStore.setState({ selectedNodeIds: [source.id] })
    tick()
    tick()
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenCalledWith(1, { x: expect.any(Number), y: expect.any(Number), zoom: 1 }, 200, expect.any(Function))
    useGenerationCanvasStore.setState({ selectedNodeIds: [source.id], nodes: [{ ...source, title: 'edit' }] })
    tick()
    expect(animate).toHaveBeenCalledTimes(1)
    expect(callbacks.size).toBe(0)
  } finally { dispose() }
})

// 真窗口里的坏法（2026-12-27）：按着 Shift 点第一张，编辑框挂上后画布右滑 157px，第二下落空，两张都没选上。
it.each([['按着 Shift 点第一张：编辑框晚到，画布也不挪', true, 0], ['普通单选：编辑框一到就挪出来', false, 1]] as const)('%s', (_, shift, moves) => {
  const { callbacks, tick, animate, source, dispose } = setupSelection()
  try {
    viewportMockState.composerMounted = false
    viewportMockState.multiSelectionActive = shift
    useGenerationCanvasStore.setState({ selectedNodeIds: [source.id] })
    tick()
    tick()
    viewportMockState.composerMounted = true
    tick()
    expect(animate).toHaveBeenCalledTimes(moves)
    expect(callbacks.size).toBe(0)
  } finally { dispose() }
})

it('reveals a low card inside the pane on first selection and again on repeat click, while ignoring drags and inner controls', () => {
  const { tick, host, animate, source, dispose } = setupSelection()
  const card = { dataset: { id: source.id } }
  const makeTarget = (control = false) => ({
    matches: () => false,
    closest: (selector: string) => {
      if (selector === '.react-flow__pane') return host
      if (selector === '.react-flow__node') return card
      if (control && selector.includes('button')) return {}
      return null
    },
  })
  const dispatch = (type: string, target: ReturnType<typeof makeTarget>, coords?: { clientX: number; clientY: number }) => {
    const event = new Event(type)
    Object.defineProperty(event, 'target', { value: target })
    if (coords) Object.assign(event, coords)
    host.dispatchEvent(event)
  }
  const cardTarget = makeTarget(false)
  try {
    for (const attempt of [1, 2]) {
      dispatch('pointerdown', cardTarget, { clientX: 200, clientY: 700 })
      useGenerationCanvasStore.setState({ selectedNodeIds: [source.id] })
      dispatch('click', cardTarget, { clientX: 200, clientY: 700 })
      tick()
      tick()
      expect(animate).toHaveBeenCalledTimes(attempt)
      const [zoom, next, , settled] = animate.mock.calls[attempt - 1]!
      expect(zoom).toBe(1)
      expect(next.y + 80 + 420 + 12).toBeGreaterThanOrEqual(0)
      expect(next.y + 80 + 420 + 12 + 220).toBeLessThanOrEqual(580)
      settled()
    }
    // Dragging an already-selected card or clicking a button inside it must not trigger reveal.
    dispatch('pointerdown', cardTarget, { clientX: 200, clientY: 700 })
    dispatch('click', cardTarget, { clientX: 240, clientY: 700 })
    dispatch('pointerdown', makeTarget(true), { clientX: 200, clientY: 700 })
    dispatch('click', makeTarget(true), { clientX: 200, clientY: 700 })
    tick()
    tick()
    expect(animate).toHaveBeenCalledTimes(2)
  } finally { dispose() }
})

it('waits for deferred composer mount and pans a tall card clear of open timeline and assistant panels', () => {
  viewportMockState.useRealHelpers = true
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  const callbacks = new Map<number, () => void>()
  let sequence = 0
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { callbacks.set(++sequence, cb); return sequence })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id))
  const tick = () => { for (const [id, callback] of [...callbacks]) { callbacks.delete(id); callback() } }
  vi.spyOn(React, 'useRef').mockImplementation(current => ({ current }))
  vi.spyOn(React, 'useCallback').mockImplementation(cb => cb)
  let dispose = () => {}
  vi.spyOn(React, 'useEffect').mockImplementation(effect => { const c = effect(); if (typeof c === 'function') dispose = c })

  // 1440×900 with open timeline shrinking stage height to 590 and floating assistant at x >= 880.
  const shrunkStage = { left: 0, top: 0, width: 1200, height: 590, right: 1200, bottom: 590 }
  const bottomDock = { getBoundingClientRect: () => ({ left: 12, top: 534, right: 360, bottom: 578, width: 348, height: 44 }) }
  const assistantFloat = { getBoundingClientRect: () => ({ left: 880, top: 0, right: 1200, bottom: 590, width: 320, height: 590 }) }
  const scope = {
    querySelectorAll: (selector: string) =>
      selector === '[data-canvas-bottom-dock]' ? [bottomDock] : selector === '[data-agent-float]' ? [assistantFloat] : [],
  }
  let mounted = false
  const composerEl = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 350, right: 600, bottom: 350 }) }
  const cardEl = { querySelector: (selector: string) => (selector === '[data-composer-host="canvas"]' && mounted ? composerEl : null) }
  const host = Object.assign(new EventTarget(), {
    dataset: {},
    closest: (selector: string) => (selector === '.workbench-generation' ? scope : null),
    getBoundingClientRect: () => shrunkStage,
    querySelector: (selector: string) => (selector === '.react-flow__node[data-id="tall-1"]' ? cardEl : null),
  }) as unknown as HTMLDivElement

  const tallCard = { id: 'tall-1', kind: 'image' as const, title: '', position: { x: 640, y: 120 }, size: { width: 340, height: 450 } }
  useGenerationCanvasStore.setState({ nodes: [tallCard], edges: [], selectedNodeIds: [] })
  const animate = vi.fn()
  mount({ current: host }, { current: [tallCard] }, { current: false }, () => ({ x: 0, y: 0, zoom: 0.9 }), animate, vi.fn(), false)
  try {
    useGenerationCanvasStore.setState({ selectedNodeIds: [tallCard.id] })
    tick()
    tick()
    // Composer has not mounted yet: must wait instead of panning for the 220px fallback.
    expect(animate).not.toHaveBeenCalled()

    mounted = true
    tick()
    expect(animate).toHaveBeenCalledTimes(1)
    const [zoom, next] = animate.mock.calls[0]!
    expect(zoom).toBe(0.9)
    const centerX = next.x + (tallCard.position.x + tallCard.size.width / 2) * zoom
    const composerTop = next.y + (tallCard.position.y + tallCard.size.height + 14) * zoom
    expect(centerX + 300).toBeLessThanOrEqual(880)
    expect(centerX - 300).toBeGreaterThanOrEqual(0)
    expect(composerTop + 350).toBeLessThanOrEqual(534)
  } finally { dispose() }
})

it.each([
  { gesture: 'open', top: 511, left: 410, shift: -33 },
  { gesture: 'touch', top: 478, left: 410, shift: 0 },
  { gesture: 'beside', top: 511, left: 906, shift: 0 },
  { gesture: 'close', top: 511, left: 410, shift: 0 },
  { gesture: 'wheel', top: 511, left: 410, shift: 0 },
])('region edit on a reselected portrait clears only a covered bottom dock ($gesture)', ({ gesture, top, left, shift }) => {
  viewportMockState.useRealHelpers = true
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  const { host, tick, source, animate, callbacks, dispose } = setupSelection()
  const stage = { left: 60, top: 44, width: 956, height: 632 }
  const dock = { getBoundingClientRect: () => ({ left, right: left + 96, top: 620, bottom: 660, width: 96, height: 40 }) }
  const card = {
    ...source, position: { x: 328, y: top - stage.top - 520 - 14 }, size: { width: 300, height: 520 },
    result: { id: 'edited', type: 'image' as const, url: 'file:///edited.png', createdAt: 1 },
    meta: { imageWidth: 480, imageHeight: 832 },
  }
  let ready = false
  const composer = {
    querySelector: (selector: string) => selector === '[data-region-composer]' && ready ? {} : null,
    getBoundingClientRect: () => ({ width: 600, height: ready ? 142 : 220 }),
  }
  const node = { querySelector: (s: string) => s === '[data-composer-host="canvas"]' ? composer : null }
  Object.assign(host, {
    closest: () => null,
    getBoundingClientRect: () => stage,
    querySelector: (s: string) => s === '.react-flow__node[data-id="image"]' ? node : null,
    querySelectorAll: (s: string) => s === '[data-canvas-bottom-dock]' ? [dock] : [],
  })
  try {
    useGenerationCanvasStore.setState({ nodes: [card], selectedNodeIds: [card.id] })
    tick()
    host.dispatchEvent(new Event('pointerdown')) // Opening the refine menu interrupts the selection reveal.
    openRegionEdit(card.id)
    tick()
    tick()
    expect(animate).not.toHaveBeenCalled() // The regular editor is still mounted.
    if (gesture === 'close') closeRegionEdit(card.id)
    if (gesture === 'wheel') host.dispatchEvent(new Event('wheel'))
    ready = true
    tick()
    peekRegionBefore(card.id)
    tick()
    peekRegionBefore(null)
    tick()
    expect(callbacks.size).toBe(0)
    expect(animate).toHaveBeenCalledTimes(shift ? 1 : 0)
    if (shift) expect(animate.mock.calls[0]![1]).toEqual({ x: 0, y: shift, zoom: 1 })
  } finally {
    closeRegionEdit(card.id)
    dispose()
  }
})

it('does not wait or pan when repeat-clicking a selected card whose version grid is expanded', () => {
  viewportMockState.useRealHelpers = true
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const callbacks = new Map<number, () => void>()
  let sequence = 0
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { callbacks.set(++sequence, cb); return sequence })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id))
  const tick = () => { for (const [id, callback] of [...callbacks]) { callbacks.delete(id); callback() } }
  vi.spyOn(React, 'useRef').mockImplementation(current => ({ current }))
  vi.spyOn(React, 'useCallback').mockImplementation(cb => cb)
  let dispose = () => {}
  vi.spyOn(React, 'useEffect').mockImplementation(effect => { const c = effect(); if (typeof c === 'function') dispose = c })

  const shrunkStage = { left: 0, top: 0, width: 1200, height: 590, right: 1200, bottom: 590 }
  const bottomDock = { getBoundingClientRect: () => ({ left: 12, top: 534, right: 360, bottom: 578, width: 348, height: 44 }) }
  const scope = { querySelectorAll: (selector: string) => (selector === '[data-canvas-bottom-dock]' ? [bottomDock] : []) }
  const cardEl = { dataset: { id: 'grid-1' }, querySelector: () => null }
  const host = Object.assign(new EventTarget(), {
    dataset: {},
    closest: (selector: string) => (selector === '.workbench-generation' ? scope : null),
    getBoundingClientRect: () => shrunkStage,
    querySelector: (selector: string) => (selector === '.react-flow__node[data-id="grid-1"]' ? cardEl : null),
  }) as unknown as HTMLDivElement

  const v1 = { id: 'v1', type: 'image' as const, url: 'file:///v1.png', versionNo: 1, createdAt: 1 }
  const v2 = { id: 'v2', type: 'image' as const, url: 'file:///v2.png', versionNo: 2, createdAt: 2 }
  const versionedCard = {
    id: 'grid-1',
    kind: 'image' as const,
    title: '',
    position: { x: 120, y: 260 },
    size: { width: 340, height: 340 },
    result: v2,
    history: [v2, v1],
    resultStackOpen: true,
  }
  useGenerationCanvasStore.setState({ nodes: [versionedCard], edges: [], selectedNodeIds: [versionedCard.id] })
  const animate = vi.fn()
  mount({ current: host }, { current: [versionedCard] }, { current: false }, () => ({ x: 0, y: 0, zoom: 1 }), animate, vi.fn(), false)
  const cardTarget = {
    matches: () => false,
    closest: (selector: string) => (selector === '.react-flow__node' ? cardEl : null),
  }
  const dispatch = (type: string) => {
    const event = new Event(type)
    Object.defineProperty(event, 'target', { value: cardTarget })
    Object.assign(event, { clientX: 240, clientY: 420 })
    host.dispatchEvent(event)
  }
  try {
    dispatch('pointerdown')
    dispatch('click')
    expect(callbacks.size).toBe(0)
    now += 600
    tick()
    tick()
    expect(animate).not.toHaveBeenCalled()
    expect(callbacks.size).toBe(0)
  } finally { dispose() }
})

const imageNode = {
  id: 'img-1', kind: 'image' as const, title: '',
  position: { x: 100, y: 100 }, size: { width: 340, height: 340 },
}
const stage = { left: 0, top: 0, width: 1280, height: 933, right: 1280, bottom: 933 }
const dockTop = 845

function renderFit(props: Parameters<typeof useCanvasEditingFit>[0]) {
  let fitView!: ReturnType<typeof useCanvasEditingFit>
  function Probe() {
    fitView = useCanvasEditingFit(props)
    return null
  }
  renderToStaticMarkup(React.createElement(Probe))
  return fitView
}

function setupFit(nodes: typeof imageNode[], selectedNodeIds: string[], agentLeft?: number,
  groupBoxes: Parameters<typeof useCanvasEditingFit>[0]['groupBoxes'] = []) {
  viewportMockState.useRealHelpers = true
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  const dock = {
    dataset: { canvasBottomDock: '' },
    getBoundingClientRect: () => ({ ...stage, top: dockTop, height: stage.bottom - dockTop }),
  }
  const agent = agentLeft === undefined ? null : {
    dataset: { agentFloat: '' },
    getBoundingClientRect: () => ({ ...stage, left: agentLeft, width: stage.right - agentLeft }),
  }
  const scope = {
    querySelector: (selector: string) => selector === '[data-agent-float]' ? agent : null,
    querySelectorAll: (selector: string) => {
      if (selector === '[data-canvas-bottom-dock]') return [dock]
      return selector === '[data-agent-float]' && agent ? [agent] : []
    },
  }
  const host = {
    closest: (selector: string) => selector === '.workbench-generation' ? scope : null,
    getBoundingClientRect: () => stage,
    querySelector: () => null,
    querySelectorAll: () => [],
  } as unknown as HTMLDivElement
  useGenerationCanvasStore.setState({ nodes, edges: [], selectedNodeIds })
  const rememberManualViewport = vi.fn()
  const fitView = renderFit({
    rememberManualViewport,
    hostRef: { current: host },
    nodes,
    nodeById: new Map(nodes.map(node => [node.id, node])),
    groupBoxes,
    activeCategoryId: 'shots',
    hasRememberedViewport: true,
    ready: true,
    readOnly: false,
    zoomRange: [0.2, 3],
    draggingRef: { current: false },
    zoomRef: { current: 1 },
    offsetRef: { current: { x: 0, y: 0 } },
    animateViewportTo: vi.fn(),
    cancelViewportAnimation: vi.fn(),
  })
  return { fitView, host, rememberManualViewport }
}

const largeBounds = { x: 80, y: 80, width: 3800, height: 2600 }
const largeNodes = [
  { ...imageNode, id: 'top-left', position: { x: 80, y: 80 } },
  { ...imageNode, id: 'bottom-right', position: { x: 3540, y: 2340 } },
]

/** 全览 = 在现量空地里按留白 0.12 框住内容（getViewportForBounds 算的是空地自己的坐标，再平移到空地所在处）。 */
function overviewIn(view: ReturnType<typeof editingView>, bounds: typeof largeBounds) {
  const withLabels = { ...bounds, y: bounds.y - 34, height: bounds.height + 34 }
  const inView = getViewportForBounds(withLabels, view.width, view.height, 0.2, 1, fitPaddingFromRatio(0.12))
  return { x: inView.x + view.left, y: inView.y + view.top, zoom: inView.zoom }
}

it('records an instant manual fit but leaves opening fit ephemeral', () => {
  const { fitView, rememberManualViewport } = setupFit([imageNode], [])
  fitView(false, false)
  expect(rememberManualViewport).toHaveBeenCalledExactlyOnceWith(flowMock.getViewport())
  fitView(false, true)
  expect(rememberManualViewport).toHaveBeenCalledOnce()
})

it('fits the outer label at the target zoom, independently of the starting zoom', () => {
  const bounds = { x: 100, y: -80, width: 340, height: 1200 }
  vi.spyOn(flowMock, 'getNodesBounds').mockReturnValue(bounds)
  const { fitView, host } = setupFit([imageNode], [])
  const view = editingView(host)
  for (const zoom of [0.25, 2]) {
    vi.spyOn(flowMock, 'getViewport').mockReturnValue({ x: 0, y: 0, zoom })
    fitView()
    const result = flowMock.setViewport.mock.lastCall![0] as Viewport
    expect(result.zoom).toBeLessThan(1)
    const topGap = result.y + (bounds.y - 34) * result.zoom - view.top
    const bottomGap = view.top + view.height - result.y - (bounds.y + bounds.height) * result.zoom
    expect(topGap).toBeGreaterThan(0)
    expect(bottomGap).toBeGreaterThan(0)
    expect(result).toEqual(overviewIn(view, bounds))
  }
})

it('does not add another label above an existing group header', () => {
  const group = { id: 'g', name: 'Header', createdAt: 1, updatedAt: 1, categoryId: 'shots', nodeIds: [imageNode.id] }
  const frame = { x: 76, y: 28, width: 388, height: 436 }
  vi.spyOn(flowMock, 'getNodesBounds').mockReturnValue({ ...imageNode.position, ...imageNode.size })
  const { fitView, host } = setupFit([imageNode], [], undefined, [{
    group, left: frame.x, top: frame.y, width: frame.width, height: frame.height, memberCount: 1, empty: false,
  }])
  fitView()
  const view = editingView(host)
  const expected = getViewportForBounds(frame, view.width, view.height, 0.2, 1, fitPaddingFromRatio(0.12))
  expect(flowMock.setViewport).toHaveBeenCalledExactlyOnceWith(expected, { duration: 0 })
})

it('focuses only the requested frame even with other nodes above it and a selected editor', () => {
  const group = { id: 'g', name: 'Header', createdAt: 1, updatedAt: 1, categoryId: 'shots', nodeIds: ['bottom-right'] }
  const frame = { group, left: 3516, top: 2268, width: 388, height: 436, memberCount: 1, empty: false }
  const { fitView, host } = setupFit(largeNodes, ['top-left'], undefined, [frame])
  const view = editingView(host)
  const bounds = { x: frame.left, y: frame.top, width: frame.width, height: frame.height }
  fitView(false, false, frame)
  expect(fitEditingBounds).not.toHaveBeenCalled()
  const expected = getViewportForBounds(bounds, view.width, view.height, 0.2, 1, fitPaddingFromRatio(0.12))
  expect(flowMock.setViewport).toHaveBeenCalledExactlyOnceWith(expected, { duration: 0 })
})

it('caps Fit View at 100% for a single unselected node in overview', () => {
  const bounds = { ...imageNode.position, ...imageNode.size }
  vi.spyOn(flowMock, 'getNodesBounds').mockReturnValue(bounds)
  const { fitView, host } = setupFit([imageNode], [])
  fitView(false, false)

  expect(fitEditingBounds).not.toHaveBeenCalled()
  const { zoom } = flowMock.setViewport.mock.calls[0]![0] as Viewport
  expect(zoom).toBeLessThanOrEqual(1)
  expect(flowMock.setViewport).toHaveBeenCalledExactlyOnceWith(overviewIn(editingView(host), bounds), { duration: 0 })
})

it('frames unselected manual fit with 0.12 padding inside the free view, and uses editing bounds on open', () => {
  const { fitView, host } = setupFit(largeNodes, [])
  fitView(false, false)
  expect(fitEditingBounds).not.toHaveBeenCalled()
  const view = editingView(host)
  expect(flowMock.setViewport).toHaveBeenCalledWith(overviewIn(view, largeBounds), { duration: 0 })

  fitView(false, true)
  expect(fitEditingBounds).toHaveBeenCalledExactlyOnceWith(largeBounds, editingView(host), null)
  expect(flowMock.setViewport).toHaveBeenCalledTimes(2)
  expect(flowMock.setViewport).toHaveBeenLastCalledWith(vi.mocked(fitEditingBounds).mock.results[0]!.value, { duration: 0 })
})

it('keeps every unselected card above the bottom dock and clear of the floating Agent window on manual fit', () => {
  // 12-17：三张竖排编组的卡不选中点「适应」，全览按整块舞台算，最下面那张压到底部停靠条下面。
  // 判据只用舞台、停靠条、浮窗这三个矩形，不经过 editingView。
  const bounds = { x: 400, y: 60, width: 420, height: 1460 }
  vi.spyOn(flowMock, 'getNodesBounds').mockReturnValue(bounds)
  const column = [0, 1, 2].map((index) => ({ ...imageNode, id: `card-${index}`, position: { x: 400, y: 120 + index * 460 } }))
  for (const agentLeft of [undefined, 900]) {
    flowMock.setViewport.mockClear()
    const { fitView } = setupFit(column, [], agentLeft)
    fitView(false, false)
    const { x, y, zoom } = flowMock.setViewport.mock.calls[0]![0] as Viewport
    expect(y + (bounds.y + bounds.height) * zoom).toBeLessThanOrEqual(dockTop)
    expect(y + bounds.y * zoom).toBeGreaterThanOrEqual(stage.top)
    expect(x + bounds.x * zoom).toBeGreaterThanOrEqual(stage.left)
    expect(x + (bounds.x + bounds.width) * zoom).toBeLessThanOrEqual(agentLeft ?? stage.right)
  }
})

it('fits a single selected image and its composer above the bottom dock on manual fit', () => {
  const bounds = { ...imageNode.position, ...imageNode.size }
  vi.spyOn(flowMock, 'getNodesBounds').mockReturnValue(bounds)
  vi.spyOn(flowMock, 'getViewport').mockReturnValue({ x: 0, y: 0, zoom: 1 })
  const { fitView, host } = setupFit([imageNode], [imageNode.id])
  fitView(false, false)

  const view = editingView(host)
  const editor = selectedEditor(host, imageNode, 1)!
  expect(editor).not.toBeNull()
  expect(view.top + view.height).toBeLessThanOrEqual(dockTop)
  expect(fitEditingBounds).toHaveBeenCalledExactlyOnceWith(bounds, view, editor)
  const viewport = flowMock.setViewport.mock.calls[0]![0] as Viewport
  expect(viewport.zoom).toBeGreaterThan(0)
  expect(viewport.zoom).toBeLessThanOrEqual(1)
  const bottom = viewport.y + (imageNode.position.y + imageNode.size.height + editor.composer.gap) * viewport.zoom + editor.composer.height
  expect(bottom).toBeLessThanOrEqual(view.top + view.height)
})

it('fits a readable multi-node cluster and its selected composer above the bottom dock on manual fit', () => {
  const bounds = { x: 80, y: 80, width: 900, height: 400 }
  vi.spyOn(flowMock, 'getNodesBounds').mockReturnValue(bounds)
  const first = { ...imageNode, id: 'top-left', position: { x: 80, y: 80 } }
  const selected = { ...imageNode, position: { x: 640, y: 140 } }
  const { fitView, host } = setupFit([first, selected], [selected.id])
  const overview = overviewIn(editingView(host), bounds)
  expect(overview.zoom).toBeGreaterThanOrEqual(LIGHTWEIGHT_NODE_ZOOM_THRESHOLD)
  fitView(false, false)

  const view = editingView(host)
  const editor = selectedEditor(host, selected, flowMock.getViewport().zoom)!
  expect(editor).not.toBeNull()
  expect(fitEditingBounds).toHaveBeenCalledExactlyOnceWith(bounds, view, editor)
  const { x, y, zoom } = flowMock.setViewport.mock.calls[0]![0] as Viewport
  expect(zoom).toBeGreaterThan(0)
  const right = view.left + view.width
  const bottom = view.top + view.height
  expect(bottom).toBeLessThanOrEqual(dockTop)
  expect(x + bounds.x * zoom).toBeGreaterThanOrEqual(view.left)
  expect(x + (bounds.x + bounds.width) * zoom).toBeLessThanOrEqual(right)
  expect(y + bounds.y * zoom).toBeGreaterThanOrEqual(view.top)
  expect(y + (bounds.y + bounds.height) * zoom).toBeLessThanOrEqual(bottom)
  const centerX = x + (selected.position.x + selected.size.width / 2) * zoom
  const composerTop = y + (selected.position.y + selected.size.height + editor.composer.gap) * zoom
  expect(centerX - editor.composer.width / 2).toBeGreaterThanOrEqual(view.left)
  expect(centerX + editor.composer.width / 2).toBeLessThanOrEqual(right)
  expect(composerTop).toBeGreaterThanOrEqual(view.top)
  expect(composerTop + editor.composer.height).toBeLessThanOrEqual(bottom)
})

it('keeps the zoomed-out 0.12 overview even when the top-left editor fits with the Agent panel collapsed', () => {
  const bounds = { x: 80, y: 80, width: 3744, height: 3340 }
  vi.spyOn(flowMock, 'getNodesBounds').mockReturnValue(bounds)
  vi.spyOn(flowMock, 'getViewport').mockReturnValue({ x: 0, y: 0, zoom: 1 })
  const selected = { ...imageNode, position: { x: 80, y: 80 } }
  const opposite = { ...imageNode, id: 'bottom-right', position: { x: 3484, y: 3080 } }
  const { fitView, host } = setupFit([selected, opposite], [selected.id])
  const view = editingView(host)
  expect(view).toEqual({ left: 0, top: 0, width: stage.width, height: dockTop })
  const editor = selectedEditor(host, selected, flowMock.getViewport().zoom)
  expect(editor).not.toBeNull()
  expect(editingBoundsFitInView(bounds, view, editor)).toBe(true)
  const overview = overviewIn(view, bounds)
  expect(overview.zoom).toBeLessThan(LIGHTWEIGHT_NODE_ZOOM_THRESHOLD)

  fitView(false, false)

  expect(fitEditingBounds).not.toHaveBeenCalled()
  expect(flowMock.setViewport).toHaveBeenCalledExactlyOnceWith(overview, { duration: 0 })
})

it('suppresses auto-pan while a marquee selection box is mounted or pane pointer is held down', () => {
  const { tick, host, animate, source, dispose } = setupSelection()
  const mutableHost = host as unknown as { querySelector?: (selector: string) => Element | null }
  mutableHost.querySelector = (selector: string) => (selector === '.react-flow__selection' ? ({} as Element) : null)
  try {
    useGenerationCanvasStore.setState({ selectedNodeIds: [source.id] })
    tick()
    tick()
    expect(animate).not.toHaveBeenCalled()
  } finally {
    delete mutableHost.querySelector
    dispose()
  }
})

it('keeps pan and zoom unchanged when the toolbar adds and selects a card', () => {
  const { tick, animate, callbacks, dispose } = setupSelection()
  try {
    const card = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'shots' })
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual([card.id])
    tick()
    tick()
    expect(animate).not.toHaveBeenCalled()
    expect(callbacks.size).toBe(0)
  } finally { dispose() }
})

it.each(['batch', 'agent'] as const)('keeps a wired %s addition still even when connected before the first frame', (kind) => {
  const { tick, animate, source, dispose } = setupSelection()
  try {
    const store = useGenerationCanvasStore.getState()
    const input = { kind: 'image' as const, categoryId: 'shots' as const }
    const target = kind === 'batch'
      ? store.addNodes([input, input])[1]!
      : withCanvasGestureContext({ source: 'agent', txnId: 'plan' }, () => store.addNode(input))
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual([target.id])
    useGenerationCanvasStore.setState({ edges: [{ id: 'plan', source: source.id, target: target.id }] })
    tick()
    tick()
    expect(animate).not.toHaveBeenCalled()
  } finally { dispose() }
})

it('includes a corner-registered peek figure in overlay rects and computes exact 700×720 and 1280×800 free rects', () => {
  viewportMockState.useRealHelpers = true
  const rectOf = (left: number, top: number, right: number, bottom: number) => ({
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  })
  const boxOf = ({ left, top, right, bottom }: ReturnType<typeof rectOf>) => ({ left, top, right, bottom })
  const cornerDockRect = (right: number, bottom: number, pose: NomiAgentPose = 'idle') => {
    const { width, height } = resolveBrandFigureSize('corner', pose)
    return rectOf(right - width, bottom - height, right, bottom)
  }
  const makeDock = (rect: ReturnType<typeof rectOf>, registered = true) => ({
    attributes: registered ? { [BOTTOM_DOCK_ATTR]: 'true' } : {},
    getBoundingClientRect: () => rect,
  })
  const makeHost = (stageRect: ReturnType<typeof rectOf>, docks: ReturnType<typeof makeDock>[]) => {
    const scope = {
      querySelectorAll: (selector: string) => {
        if (selector === `[${BOTTOM_DOCK_ATTR}]`) return docks.filter(dock => dock.attributes[BOTTOM_DOCK_ATTR] !== undefined)
        return []
      },
    }
    return {
      closest: (selector: string) => selector === '.workbench-generation' ? scope : null,
      getBoundingClientRect: () => stageRect,
    } as unknown as HTMLDivElement
  }

  // 700×720 window with 60px rail, 8px gutter, 44px topbar, and 1-video-track expanded timeline (175px) → 632×493 stage.
  // TimelineMiniPreviewLive (src/workbench/timeline/TimelineMiniPreview.tsx): w-[248px] border-box + 1px border (2px) → 246px inner width;
  // header py-1.5 (12px) + h-5 collapse button (20px) = 32px; aspect-video (16:9) of 246px = 138.375px → 172.375px total height.
  const narrowStage = rectOf(0, 0, 632, 493)
  const cornerRight = narrowStage.right - 12 // right-3
  const cornerBottom = narrowStage.bottom - 12 // pb-3
  const miniPreviewWidth = 248
  const miniPreviewBorder = 2
  const miniPreviewHeaderHeight = 32
  const miniPreviewHeight = miniPreviewBorder + miniPreviewHeaderHeight + ((miniPreviewWidth - miniPreviewBorder) * 9) / 16
  const miniPreviewRect = rectOf(cornerRight - miniPreviewWidth, cornerBottom - miniPreviewHeight, cornerRight, cornerBottom)
  const liftedToolbarRect = rectOf(16, 393, 368, 433)
  expect(miniPreviewRect.height).toBe(172.375)
  expect(miniPreviewRect.top).toBe(308.625)

  const miniPreview = makeDock(miniPreviewRect)
  const liftedToolbar = makeDock(liftedToolbarRect)
  const unregisteredCapsule = makeDock(cornerDockRect(cornerRight, miniPreviewRect.top, 'idle'), false)
  const narrowWithoutCapsule = makeHost(narrowStage, [miniPreview, liftedToolbar, unregisteredCapsule])
  expect(collectCanvasOverlayRects(narrowWithoutCapsule, narrowStage)).toEqual([boxOf(miniPreviewRect), boxOf(liftedToolbarRect)])
  // Mini preview cuts top to 308.625 (632×308.625 = 195,051 > 372×493 = 183,396).
  expect(editingView(narrowWithoutCapsule)).toEqual({ left: 0, top: 0, width: 632, height: 308.625 })

  // The figure peeks out from behind the mini preview (bottom = 308.625): 96px head, 100.47px wide,
  // 77 / 125 / 58px tall. It hugs the right edge, so cutting right to 620 - 100.47 beats cutting top.
  const narrowPoses: readonly [NomiAgentPose, number][] = [
    ['idle', 231.63],
    ['needs-confirm', 183.63],
    ['failed', 250.63],
  ]
  for (const [pose, expectedTop] of narrowPoses) {
    const stackedCapsuleRect = cornerDockRect(cornerRight, miniPreviewRect.top, pose)
    expect(stackedCapsuleRect.top).toBeCloseTo(expectedTop, 2)
    const narrowWithCapsule = makeHost(narrowStage, [miniPreview, liftedToolbar, makeDock(stackedCapsuleRect, true)])
    expect(collectCanvasOverlayRects(narrowWithCapsule, narrowStage)).toEqual([
      boxOf(miniPreviewRect),
      boxOf(liftedToolbarRect),
      boxOf(stackedCapsuleRect),
    ])
    expect(editingView(narrowWithCapsule)).toEqual({ left: 0, top: 0, width: stackedCapsuleRect.left, height: miniPreviewRect.top })
    expect(editingView(narrowWithCapsule).width).toBeCloseTo(519.53, 2)
  }

  // 1280×800 wide stage (timeline collapsed): the figure stands on the stage's bottom edge (1268, 800).
  // A resting or slumped head only trims a little height; standing up to the waist, giving it the right edge costs less.
  const wideStage = rectOf(0, 0, 1280, 800)
  const centeredToolbar = makeDock(rectOf(460, 744, 820, 784))
  const wideWithoutCapsule = makeHost(wideStage, [centeredToolbar])
  expect(editingView(wideWithoutCapsule)).toEqual({ left: 0, top: 0, width: 1280, height: 744 })

  const wideIdleRect = cornerDockRect(1268, 800, 'idle')
  const wideWithIdle = makeHost(wideStage, [centeredToolbar, makeDock(wideIdleRect, true)])
  expect(editingView(wideWithIdle)).toEqual({ left: 0, top: 0, width: 1280, height: wideIdleRect.top })
  expect(editingView(wideWithIdle).height).toBeCloseTo(723, 2)

  const wideConfirmRect = cornerDockRect(1268, 800, 'needs-confirm')
  const wideWithConfirm = makeHost(wideStage, [centeredToolbar, makeDock(wideConfirmRect, true)])
  expect(editingView(wideWithConfirm)).toEqual({ left: 0, top: 0, width: wideConfirmRect.left, height: 744 })
  expect(editingView(wideWithConfirm).width).toBeCloseTo(1167.53, 2)

  const wideFailedRect = cornerDockRect(1268, 800, 'failed')
  const wideWithFailed = makeHost(wideStage, [centeredToolbar, makeDock(wideFailedRect, true)])
  expect(editingView(wideWithFailed)).toEqual({ left: 0, top: 0, width: 1280, height: 742 })
})
