import React from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { composerOverflowSide } from '../components/canvasArrivalModel'
import { CanvasChromeOcclusionScope, useCanvasChromeOcclusionController, type CanvasChromeOcclusionController } from '../components/useCanvasChromeOcclusion'
import { buildAspectRatioNodePatch, NODE_COMPOSER_WIDTH, resolveNodeVisualSize } from '../nodes/nodeSizing'
import { ensureDeconstructionShotTable } from '../nodes/shotTable/factBridge'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { composerScreenRect, stageView } from './selectionComposerViewport'
import { resolveArrivalViewport, useCanvasArrivalHint } from './useCanvasArrivalHint'
import { useReactFlowViewportAnimation } from './useReactFlowViewportAnimation'

describe('resolveArrivalViewport (group-baseline 边缘提示落位)', () => {
  it('点边缘提示框住含唯一选中节点的新到节点时，为其生成框在自由区留空，不压住左下角 zoom-bar 与底部 dock', () => {
    const bounds = { x: 461, y: -312, width: 792, height: 344 }
    const free = { left: 0, top: 0, width: 1212, height: 789 }
    const editor = {
      node: { x: 461, y: -312, width: 340, height: 344 },
      composer: { width: 600, height: 216, initialHeight: 216, gap: 8 },
    }
    const next = resolveArrivalViewport({ bounds, free, maxZoom: 1, editor })
    const composerLeft = (editor.node.x + editor.node.width / 2) * next.zoom + next.x - editor.composer.width / 2
    const composerRight = composerLeft + editor.composer.width
    const composerTop = (editor.node.y + editor.node.height + editor.composer.gap) * next.zoom + next.y
    const composerBottom = composerTop + editor.composer.height
    expect(composerBottom).toBeLessThanOrEqual(free.top + free.height)
    expect(composerLeft).toBeGreaterThanOrEqual(free.left)
    expect(composerRight).toBeLessThanOrEqual(free.left + free.width)
  })
})

// 「生成面板在下方」说的和点了框进来的必须是同一块：提示读 composerScreenRect，点击走 resolveArrivalViewport，两边同一套 composerSpan。
// 提示按舞台判（停靠条给生成框让位，只有舞台边缘裁得掉它），点击框进扣掉停靠条的空地；空地在舞台里，所以点完提示一定消失。
describe('composer hint and its click agree', () => {
  // 2026-12-19 付费体检（Mac2 任务 4 第 1 项）：1280×933 窗口（舞台 1212×845，停靠条上沿 790），方图出图后变成 9:16（293×520），生成框掉出舞台。
  const stage = { left: 0, top: 0, width: 1212, height: 845 }
  const free = { left: 0, top: 0, width: 1212, height: 790 }
  const editor = {
    node: { x: 688, y: 146, width: 293, height: 520 },
    composer: { width: 600, height: 216, initialHeight: 220, gap: 14 },
  }
  const landed = { x: 0, y: 0, zoom: 1 }

  it('reported case: after the 9:16 result lands the composer sticks out below the stage → hint says down; the click frames it whole in the free area', () => {
    expect(composerOverflowSide(composerScreenRect(landed, editor), stage)).toBe('down')
    const next = resolveArrivalViewport({ bounds: editor.node, free, maxZoom: landed.zoom, editor })
    expect(composerOverflowSide(composerScreenRect(next, editor), free)).toBeNull()
    expect(composerOverflowSide(composerScreenRect(next, editor), stage)).toBeNull()
    expect(next.zoom).toBeLessThanOrEqual(landed.zoom)
  })

  // 2026-12-20 真窗（1100×720，连了模型）：选 9:16 再选 2:3，底栏折成两行（246 高）伸进停靠条那一带；停靠条让位，生成框整块看得见。
  // 按扣掉停靠条的空地判会亮「生成面板在下方」，还盖在生成框自己的模型按钮上——这就是那次误报。
  it('class: a composer reaching into the dock band but still on the stage is seen (docks give way) → no hint', () => {
    const host = { getBoundingClientRect: () => ({ left: 60, top: 44, width: 1032, height: 632 }) } as unknown as HTMLElement
    const tall = { node: { x: 423, y: -73, width: 278, height: 417 }, composer: { width: 600, height: 246, initialHeight: 220, gap: 14 } }
    const rect = composerScreenRect(landed, tall)
    expect(rect.top + rect.height).toBeCloseTo(604)
    expect(composerOverflowSide(rect, stageView(host))).toBeNull()
    expect(composerOverflowSide(rect, { left: 0, top: 0, width: 1032, height: 576 })).toBe('down')
  })

  it('class: Agent panel narrows the free area and the composer sticks out on the left → hint says left; the click brings it back', () => {
    const narrow = { left: 0, top: 0, width: 820, height: 790 }
    const video = { node: { x: 49, y: 63, width: 420, height: 236 }, composer: { width: 600, height: 236, initialHeight: 240, gap: 14 } }
    expect(composerOverflowSide(composerScreenRect(landed, video), narrow)).toBe('left')
    const next = resolveArrivalViewport({ bounds: video.node, free: narrow, maxZoom: 1, editor: video })
    expect(composerOverflowSide(composerScreenRect(next, video), narrow)).toBeNull()
  })
})

describe('useCanvasArrivalHint during viewport motion', () => {
  const video = (id: string, x: number): GenerationCanvasNode => ({
    id, kind: 'video', title: id, position: { x, y: 100 }, size: { width: 300, height: 180 },
  })

  function mount() {
    const renderer = createReactTestRenderer()
    onTestFinished(renderer.close)
    const viewport = { x: 0, y: 0, zoom: 1 }
    const flow = {
      getViewport: () => viewport,
      setViewport: async (next: typeof viewport) => { Object.assign(viewport, next); return true },
    }
    const stageSize = { width: 1000, height: 600 }
    let motion!: CanvasChromeOcclusionController
    let animation!: ReturnType<typeof useReactFlowViewportAnimation>
    let current!: ReturnType<typeof useCanvasArrivalHint>
    let nodes = [video('original', 1700)]
    let viewportSettleVersion = 0
    function Host() {
      motion = useCanvasChromeOcclusionController()!
      animation = useReactFlowViewportAnimation({
        flow, zoomRef: React.useRef(1), offsetRef: React.useRef({ x: 0, y: 0 }),
        onAnimationActiveChange: active => active ? motion.beginPause('viewport-animation') : motion.endPause('viewport-animation'),
        onAnimationSettled: () => { viewportSettleVersion++ },
      })
      current = useCanvasArrivalHint({
        ready: true, allNodes: nodes, activeCategoryId: 'shots', getViewport: flow.getViewport,
        viewportSettleVersion, stageSize, animateViewportTo: animation.animateViewportTo,
      })
      return null
    }
    function render() {
      renderer.render(React.createElement(CanvasChromeOcclusionScope, null, React.createElement(Host)))
      renderer.flushPassiveEffects()
      return current.hint
    }
    render()
    return {
      motion, animation, render,
      add(id: string, x: number) {
        nodes = [...nodes, video(id, x)]
        return render()
      },
      settle(x: number, zoom = 1) {
        Object.assign(viewport, { x, zoom })
        viewportSettleVersion++
        return render()
      },
      hint() {
        renderer.flushPassiveEffects()
        return current.hint
      },
    }
  }

  it.each(['alone', 'replacing another animation'])('points at it when it arrives halfway through Fit View (%s)', (scenario) => {
    let frame!: FrameRequestCallback
    vi.stubGlobal('window', { requestAnimationFrame: (cb: FrameRequestCallback) => { frame = cb; return 1 }, cancelAnimationFrame: vi.fn() })
    onTestFinished(() => { vi.unstubAllGlobals() })
    const canvas = mount()
    if (scenario !== 'alone') canvas.animation.animateViewportTo(1, { x: 500, y: 0 })
    canvas.animation.animateViewportTo(1, { x: -1500, y: 0 }, 200)
    frame(0)
    frame(20)
    expect(canvas.add('new', 300)).toBeNull()
    frame(200)
    expect(canvas.render()).toMatchObject({ kind: 'direction', direction: 'left', count: 1, nodeIds: ['new'] })
    expect(canvas.animation.isViewportAnimating()).toBe(false)
  })

  it('counts only the rapid arrivals outside the final pan and zoom, even when the slider releases last', () => {
    const canvas = mount()
    canvas.motion.beginPause('reactflow-move')
    canvas.motion.beginPause('zoom-slider')
    expect(canvas.add('a', 600)).toBeNull()
    expect(canvas.add('b', 800)).toBeNull()
    expect(canvas.add('in-view', 200)).toBeNull()
    canvas.motion.endPause('reactflow-move')
    expect(canvas.settle(-300, 2)).toBeNull()
    canvas.motion.endPause('zoom-slider')
    expect(canvas.hint()).toMatchObject({ kind: 'direction', direction: 'right', count: 2, nodeIds: ['a', 'b'] })
  })

  it('never points at an arrival that lands onscreen, even after panning away again', () => {
    const canvas = mount()
    canvas.motion.beginPause('pointer-pan')
    expect(canvas.add('new', 2100)).toBeNull()
    canvas.motion.endPause('pointer-pan')
    expect(canvas.settle(-1500)).toBeNull()
    expect(canvas.settle(0)).toBeNull()
  })
})

describe('useCanvasArrivalHint shell selection isolation', () => {
  afterEach(() => {
    useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState(), true)
  })

  function mountCard(initial: GenerationCanvasNode, size: { width: number; height: number }, viewport: { x: number; y: number; zoom: number }) {
    let nodes = [initial]
    useGenerationCanvasStore.setState({ nodes, edges: [], selectedNodeIds: [initial.id] })
    const getViewport = () => viewport
    const animateViewportTo = vi.fn()
    const composer = {
      getBoundingClientRect: () => ({ width: NODE_COMPOSER_WIDTH, height: 216 }),
      getAttribute: (name: string) => name === 'data-shot-table-composer' ? 'deconstruct' : null,
    }
    const shell = { querySelector: (selector: string) => selector === '[data-composer-host="canvas"]' ? composer : null }
    const hostRef = { current: {
      getBoundingClientRect: () => size,
      querySelector: () => shell,
      querySelectorAll: () => [],
      closest: () => null,
    } as unknown as HTMLDivElement }
    vi.stubGlobal('CSS', { escape: (s: string) => s })
    const renderer = createReactTestRenderer()
    let current!: ReturnType<typeof useCanvasArrivalHint>
    function Host({ tick }: { tick: number }) {
      current = useCanvasArrivalHint({
        ready: true, allNodes: useGenerationCanvasStore.getState().nodes, activeCategoryId: 'shots', getViewport,
        viewportSettleVersion: tick, stageSize: size, animateViewportTo, hostRef,
      })
      return null
    }
    let tick = 0
    const render = (width: number, next?: GenerationCanvasNode) => {
      size.width = width
      if (next) {
        nodes = [next]
        useGenerationCanvasStore.setState({ nodes })
      }
      renderer.render(React.createElement(Host, { tick: tick++ }))
      renderer.flushPassiveEffects()
      return current.hint
    }
    return { render, animateViewportTo, go: () => current.goToArrivals(), close: () => renderer.close() }
  }

  it('offers one voluntary reveal when a derived shot table is seen but its deconstruct button is clipped', () => {
    const source: GenerationCanvasNode = {
      id: 'reference', kind: 'video', title: 'Reference', categoryId: 'shots',
      position: { x: 120, y: 160 }, size: { width: 420, height: 236 },
      result: { id: 'clip', type: 'video', url: 'nomi-local://isolated-project/reference.mp4', createdAt: 1 },
    }
    const viewport = { x: 0, y: 0, zoom: 1 }
    const stage = { width: 1212, height: 845 }
    const { render, animateViewportTo, go, close } = mountCard(source, stage, viewport)
    try {
      expect(render(stage.width)).toBeNull()
      const id = ensureDeconstructionShotTable(source.id)!
      const { nodes, edges, selectedNodeIds } = useGenerationCanvasStore.getState()
      expect(selectedNodeIds).toEqual([id])
      expect(edges.some(edge => edge.source === source.id && edge.target === id)).toBe(true)
      const table = nodes.find(node => node.id === id)!
      const center = table.position.x + resolveNodeVisualSize(table).width / 2
      expect(center).toBeLessThan(stage.width)
      expect(center + NODE_COMPOSER_WIDTH / 2).toBeGreaterThan(stage.width)
      expect(render(stage.width)).toMatchObject({ kind: 'composer', direction: 'right', deconstruct: true, nodeIds: [id] })
      expect(animateViewportTo).not.toHaveBeenCalled()
      go()
      expect(animateViewportTo).toHaveBeenCalledTimes(1)
      const [zoom, offset] = animateViewportTo.mock.calls[0]!
      expect(zoom).toBeLessThanOrEqual(viewport.zoom)
      expect(center * zoom + offset.x + NODE_COMPOSER_WIDTH / 2).toBeLessThanOrEqual(stage.width)
      expect(center * zoom + offset.x - NODE_COMPOSER_WIDTH / 2).toBeGreaterThanOrEqual(0)
      viewport.x += 100
      expect(render(stage.width)).toBeNull()
      expect(animateViewportTo).toHaveBeenCalledTimes(1)
    } finally {
      close()
      vi.unstubAllGlobals()
    }
  })

  it('offers a single reveal when the assistant makes an already selected composer unreachable, without moving the canvas', () => {
    const { render, animateViewportTo, go, close } = mountCard(
      { id: 'shot', kind: 'image', title: 'Shot', categoryId: 'shots', position: { x: 436, y: 210 } },
      { width: 1212, height: 845 }, { x: 0, y: 0, zoom: 1 },
    )
    try {
      expect(render(1212)).toBeNull()
      expect(render(814)).toMatchObject({ kind: 'composer', direction: 'right', nodeIds: ['shot'] })
      expect(animateViewportTo).not.toHaveBeenCalled()
      expect(render(1212)).toBeNull()
      expect(render(814)).toMatchObject({ kind: 'composer', direction: 'right' })
      go()
      expect(animateViewportTo).toHaveBeenCalledTimes(1)
      expect(render(814)).toBeNull()
    } finally {
      close()
      vi.unstubAllGlobals()
    }
  })

  const wide: GenerationCanvasNode = {
    id: 'follow', kind: 'video', title: 'Shot', categoryId: 'shots', position: { x: 545, y: 80 },
    size: { width: 330, height: 191 }, meta: { aspect_ratio: '16:9' },
  }
  const portrait = { ...wide, ...buildAspectRatioNodePatch(wide, { aspect_ratio: '9:16' }, 9 / 16) }

  it('offers one click to reveal the top of the selected video when a portrait frame grows it upward', () => {
    // At 77% the bottom stays fixed. The full composer remains visible even when the title crosses the top.
    const viewport = { x: 318, y: 12, zoom: 0.77 }
    const size = { width: 1372, height: 872 }
    const { render, animateViewportTo, go, close } = mountCard(wide, size, viewport)
    try {
      expect(render(size.width)).toBeNull()
      expect(render(size.width, portrait)).toMatchObject({ kind: 'composer', direction: 'up', cardTop: true, nodeIds: ['follow'] })
      expect(animateViewportTo).not.toHaveBeenCalled()
      go()
      expect(animateViewportTo).toHaveBeenCalledTimes(1)
      const [zoom, offset] = animateViewportTo.mock.calls[0]!
      expect(zoom).toBe(viewport.zoom)
      expect((portrait.position.y - 34) * zoom + offset.y).toBeGreaterThanOrEqual(0)
      expect((portrait.position.y + portrait.size!.height + 14) * zoom + offset.y + 216).toBeLessThanOrEqual(size.height)
      expect(render(size.width)).toBeNull()
      // After dismissal, panning away or moving a card doesn't re-arm the hint.
      viewport.y -= 20
      expect(render(size.width)).toBeNull()
      expect(render(size.width, { ...portrait, position: { ...portrait.position, y: portrait.position.y - 1 } })).toBeNull()
      expect(animateViewportTo).toHaveBeenCalledTimes(1)
    } finally {
      close()
      vi.unstubAllGlobals()
    }
  })

  it.each([
    { scenario: 'the title was already above the stage', y: -80, zoom: 0.77, height: 872, side: null },
    { scenario: 'even minimum zoom cannot fit the entire card', y: 0, zoom: 0.2, height: 288, side: null },
    { scenario: 'the generation panel also overflows', y: 12, zoom: 0.77, height: 380, side: 'down' },
  ])('keeps the current behavior when $scenario', ({ y, zoom, height, side }) => {
    const { render, animateViewportTo, close } = mountCard(wide, { width: 1372, height }, { x: 318, y, zoom })
    try {
      expect(render(1372)).toBeNull()
      const hint = render(1372, portrait)
      if (side) expect(hint).toMatchObject({ kind: 'composer', direction: side, cardTop: false })
      else expect(hint).toBeNull()
      expect(animateViewportTo).not.toHaveBeenCalled()
    } finally {
      close()
      vi.unstubAllGlobals()
    }
  })

  it('does not re-render its host component when selectedNodeIds changes', () => {
    const nodes: GenerationCanvasNode[] = [
      { id: 'n1', kind: 'image', title: 'Shot 1', categoryId: 'shots', position: { x: 100, y: 100 } },
      { id: 'n2', kind: 'image', title: 'Shot 2', categoryId: 'shots', position: { x: 400, y: 100 } },
    ]
    useGenerationCanvasStore.setState({ nodes, edges: [], selectedNodeIds: [] })
    const getViewport = () => ({ x: 0, y: 0, zoom: 1 })
    const animateViewportTo = () => {}
    const stageSize = { width: 1200, height: 800 }
    let renders = 0

    function Host() {
      renders += 1
      useCanvasArrivalHint({
        ready: true,
        allNodes: nodes,
        activeCategoryId: 'shots',
        getViewport,
        viewportSettleVersion: 0,
        stageSize,
        animateViewportTo,
      })
      return null
    }

    const renderer = createReactTestRenderer()
    try {
      renderer.render(React.createElement(Host))
      renderer.flushPassiveEffects()
      const mountedRenders = renders

      for (const selectedNodeIds of [['n1'], ['n1', 'n2'], ['n2'], []]) {
        useGenerationCanvasStore.setState({ selectedNodeIds })
        renderer.flushPassiveEffects()
      }

      expect(renders).toBe(mountedRenders)
    } finally {
      renderer.close()
    }
  })
})

// 画布还在动（点「适应」、滚轮、拖动）时来了一张新卡，停下来以后它在屏外：边上要有箭头指过去。
describe('a card that arrives while the canvas is still moving', () => {
  /** 画布从 from 挪到 to；新卡在 settledFirst 时等停稳了才来，否则在半路上来。返回停稳以后的提示。 */
  function arriveDuringMove(settledFirst: boolean) {
    const viewport = { x: 0, y: 0, zoom: 1 }
    const arrival: GenerationCanvasNode = { id: 'new', kind: 'image', title: 'Shot', categoryId: 'shots', position: { x: 100, y: 100 } }
    let hint: unknown
    let nodes: GenerationCanvasNode[] = []
    const getViewport = () => viewport
    const stageSize = { width: 700, height: 600 }
    function Host({ settled }: { settled: number }) {
      hint = useCanvasArrivalHint({ ready: true, allNodes: nodes, activeCategoryId: 'shots', getViewport, viewportSettleVersion: settled, stageSize, animateViewportTo: () => {} }).hint
      return null
    }
    const renderer = createReactTestRenderer()
    const render = (settled: number) => {
      renderer.render(React.createElement(Host, { settled }))
      renderer.flushPassiveEffects()
    }
    try {
      render(0)
      viewport.x = -1000
      if (settledFirst) render(1)
      nodes = [arrival]
      render(settledFirst ? 1 : 0)
      render(settledFirst ? 1 : 2)
      return hint
    } finally {
      renderer.close()
    }
  }

  it('points at it when it arrives after the canvas has settled', () => {
    expect(arriveDuringMove(true)).toMatchObject({ kind: 'direction', direction: 'left', count: 1, nodeIds: ['new'] })
  })

  // 今天做不到：半路上按出发时的画面判「看见过」，箭头就没了。修好那天这条会变红，把 `.fails` 去掉就行。
  it.fails('points at it when it arrives halfway', () => {
    expect(arriveDuringMove(false)).toMatchObject({ kind: 'direction', direction: 'left', count: 1, nodeIds: ['new'] })
  })
})
