// 新卡落点读的「空地」（store 层 addNode / Agent 批量落点）跟画布宿主同一把尺，而且是此刻的：
// 浮动 Agent 窗打开、拖动、关上都不改变画布宿主的尺寸（ResizeObserver 不响），下一次落点照样得扣掉它此刻的位置。
// 画布藏起来（切到「创作」页，宿主量成 0×0）时，落点仍按用户回来会看到的那一块算。
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { useWorkbenchStore } from '../../workbenchStore'
import { visibleCanvasRect } from '../store/canvasVisibleArea'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationCanvasReactFlowHostEffects } from './useGenerationCanvasReactFlowEffects'

type Box = { left: number; top: number; width: number; height: number }
const domRect = (box: Box) => ({ ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height })
const overlay = (box: Box) => ({ getBoundingClientRect: () => domRect(box), hasAttribute: () => false, contains: () => false })

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('landing area read by the store is measured now, not when the canvas last resized', () => {
  it('a floating Agent window opened, dragged, then the canvas hidden: every read matches what the user sees', () => {
    vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    }))
    let stage: Box = { left: 0, top: 0, width: 1280, height: 800 }
    let liveViewport = { x: 0, y: 0, zoom: 1 }
    const dock = overlay({ left: 0, top: 744, width: 1280, height: 56 })
    const floats: ReturnType<typeof overlay>[] = []
    const scope = {
      querySelectorAll: (selector: string) =>
        selector === '[data-agent-float]' ? floats : selector === '[data-canvas-bottom-dock]' && stage.width > 0 ? [dock] : [],
    }
    const host = Object.assign(new EventTarget(), {
      dataset: {},
      getBoundingClientRect: () => domRect(stage),
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: (selector: string) => (selector === '.workbench-generation' ? scope : null),
    }) as unknown as HTMLDivElement
    useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 1, offset: { x: 0, y: 0 } } } })
    useGenerationCanvasStore.setState({ nodes: [], edges: [], selectedNodeIds: [] })

    function Probe() {
      useGenerationCanvasReactFlowHostEffects({
        activeCategoryId: 'shots',
        animateViewportTo: vi.fn(),
        cancelViewportAnimation: vi.fn(),
        flow: { getViewport: () => liveViewport, setViewport: vi.fn() } as never,
        hostRef: { current: host },
        nodes: [],
        allNodes: [],
        setStageSize: vi.fn(),
        setFocusFlashNodeId: vi.fn(),
      })
      return null
    }

    const renderer = createReactTestRenderer()
    try {
      renderer.render(<Probe />)
      renderer.flushPassiveEffects()
      expect(visibleCanvasRect('shots')).toEqual({ x: 0, y: 0, width: 1280, height: 744 })

      floats.push(overlay({ left: 880, top: 0, width: 400, height: 800 }))
      expect(visibleCanvasRect('shots'), '浮窗在右边打开：落点区是它左边那块').toEqual({ x: 0, y: 0, width: 880, height: 744 })

      floats[0] = overlay({ left: 0, top: 0, width: 400, height: 800 })
      expect(visibleCanvasRect('shots'), '浮窗拖到左边：落点区跟着换到右边').toEqual({ x: 400, y: 0, width: 880, height: 744 })

      liveViewport = { x: -300, y: -150, zoom: 0.5 }
      expect(visibleCanvasRect('shots'), '平移缩放尚未落盘到 store：立刻按 React Flow 实时视口算空地').toEqual({ x: 1400, y: 300, width: 1760, height: 1488 })

      stage = { left: 0, top: 0, width: 0, height: 0 }
      floats.length = 0
      expect(visibleCanvasRect('shots'), '画布藏起来：退回记住的视口与最后在屏空地').toEqual({ x: 400, y: 0, width: 880, height: 744 })
    } finally {
      renderer.close()
    }
  })
})
