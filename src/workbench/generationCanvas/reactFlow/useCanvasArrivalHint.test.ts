import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { composerOverflowSide } from '../components/canvasArrivalModel'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { composerScreenRect, stageView } from './selectionComposerViewport'
import { resolveArrivalViewport, useCanvasArrivalHint } from './useCanvasArrivalHint'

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

describe('useCanvasArrivalHint shell selection isolation', () => {
  afterEach(() => {
    useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState(), true)
  })

  it('offers a single reveal when the assistant makes an already selected composer unreachable, without moving the canvas', () => {
    const nodes: GenerationCanvasNode[] = [
      { id: 'shot', kind: 'image', title: 'Shot', categoryId: 'shots', position: { x: 436, y: 210 } },
    ]
    useGenerationCanvasStore.setState({ nodes, edges: [], selectedNodeIds: ['shot'] })
    const viewport = { x: 0, y: 0, zoom: 1 }
    const getViewport = () => viewport
    const animateViewportTo = vi.fn()
    const size = { width: 1212, height: 845 }
    const composer = { getBoundingClientRect: () => ({ width: 600, height: 216 }) }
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
    function Host({ width }: { width: number }) {
      current = useCanvasArrivalHint({
        ready: true, allNodes: nodes, activeCategoryId: 'shots', getViewport,
        viewportSettleVersion: 0, stageSize: { width, height: size.height }, animateViewportTo, hostRef,
      })
      return null
    }
    const render = (width: number) => {
      size.width = width
      renderer.render(React.createElement(Host, { width }))
      renderer.flushPassiveEffects()
      return current.hint
    }
    try {
      expect(render(1212)).toBeNull()
      expect(render(814)).toMatchObject({ kind: 'composer', direction: 'right', nodeIds: ['shot'] })
      expect(animateViewportTo).not.toHaveBeenCalled()
      expect(render(1212)).toBeNull()
      expect(render(814)).toMatchObject({ kind: 'composer', direction: 'right' })
      current.goToArrivals()
      expect(animateViewportTo).toHaveBeenCalledTimes(1)
      expect(render(814)).toBeNull()
    } finally {
      renderer.close()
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
