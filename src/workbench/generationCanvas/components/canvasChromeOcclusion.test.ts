import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import {
  type CanvasChromeOcclusionController,
  CanvasChromeOcclusionScope,
  clipPathForHoles,
  createFrameCoalescer,
  occludedHoles,
  reportComposerRect,
  useCanvasChromeOcclusion,
  useCanvasChromeOcclusionController,
  useComposerOcclusionReport,
} from './useCanvasChromeOcclusion'

const dock = { left: 100, top: 700, right: 300, bottom: 740 }

describe('外框控件被生成框压住的那一块', () => {
  it('不相交 → 没有洞，也不加任何裁剪', () => {
    const holes = occludedHoles(dock, [{ left: 0, top: 0, right: 50, bottom: 650 }])
    expect(holes).toEqual([])
    expect(clipPathForHoles(200, 40, holes)).toBeUndefined()
  })

  it('相交 → 洞是交集，坐标相对外框控件左上角', () => {
    const holes = occludedHoles(dock, [{ left: 250, top: 600, right: 500, bottom: 720 }])
    expect(holes).toEqual([{ left: 150, top: -24, right: 224, bottom: 20 }])
  })

  it('只压住投影圈、没有碰到盒子 → 也要挖掉投影圈', () => {
    expect(occludedHoles(dock, [{ left: 76, top: 676, right: 100, bottom: 700 }])).toEqual([
      { left: -24, top: -24, right: 0, bottom: 0 },
    ])
  })

  it('生成框整个盖住盒子 → 洞延伸到被盖住的投影圈', () => {
    expect(occludedHoles(dock, [{ left: 50, top: 650, right: 350, bottom: 750 }])).toEqual([
      { left: -24, top: -24, right: 224, bottom: 50 },
    ])
  })

  it('洞转成 clip-path：超出盒子的洞坐标仍生成合法路径', () => {
    const path = clipPathForHoles(200, 40, [{ left: -24, top: -24, right: 224, bottom: 64 }])
    expect(path).toBe('path(nonzero,"M-24 -24H224V64H-24ZM-24 -24V64H224V-24Z")')
  })

  it('只擦边（不足半像素）不算压住', () => {
    expect(occludedHoles(dock, [{ left: 324.2, top: 700, right: 400, bottom: 740 }])).toEqual([])
  })
})

describe('量一次的时机：事件触发、合并到一帧，静止时零开销', () => {
  function harness(isPaused: () => boolean = () => false) {
    let measures = 0
    let nextId = 0
    const frames = new Map<number, () => void>()
    const coalescer = createFrameCoalescer(
      () => { measures += 1 },
      (cb) => { nextId += 1; frames.set(nextId, cb); return nextId },
      (id) => { frames.delete(id) },
      isPaused,
    )
    const flushFrame = () => { const batch = [...frames.values()]; frames.clear(); batch.forEach((cb) => cb()) }
    return { coalescer, flushFrame, measures: () => measures, pendingFrames: () => frames.size }
  }

  it('没有事件就一帧也不排：连续 120 帧过去，量的次数不变', () => {
    const h = harness()
    h.coalescer.schedule()
    h.flushFrame()
    expect(h.measures()).toBe(1)
    for (let i = 0; i < 120; i += 1) h.flushFrame()
    expect(h.measures()).toBe(1)
    expect(h.pendingFrames()).toBe(0)
  })

  it('同一帧里来 50 个事件（拖动 / 平移一连串变动）只量一次', () => {
    const h = harness()
    for (let i = 0; i < 50; i += 1) h.coalescer.schedule()
    expect(h.pendingFrames()).toBe(1)
    h.flushFrame()
    expect(h.measures()).toBe(1)
  })

  it('量完之后再来事件，下一帧再量一次', () => {
    const h = harness()
    h.coalescer.schedule(); h.flushFrame()
    h.coalescer.schedule(); h.flushFrame()
    expect(h.measures()).toBe(2)
  })

  it('拖动期间暂停：120 帧里每帧都有节点位移事件也量 0 次，松手翻回 false 量 1 次', () => {
    let dragging = true
    const h = harness(() => dragging)
    for (let i = 0; i < 120; i += 1) { h.coalescer.schedule(); h.flushFrame() }
    expect(h.measures()).toBe(0)
    expect(h.pendingFrames()).toBe(0)
    dragging = false
    h.coalescer.schedule(); h.flushFrame()
    expect(h.measures()).toBe(1)
  })

  it('卸载时取消还没跑的那一帧', () => {
    const h = harness()
    h.coalescer.schedule()
    h.coalescer.dispose()
    h.flushFrame()
    expect(h.measures()).toBe(0)
  })
})

describe('useCanvasChromeOcclusion · 框架生命周期与零手势重排守卫', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    useGenerationCanvasStore.setState(useGenerationCanvasStore.getInitialState(), true)
  })

  it('源码里不再挂任何 MutationObserver（零 stage subtree / viewport style 监听）', () => {
    const here = path.dirname(fileURLToPath(import.meta.url))
    const source = fs.readFileSync(path.join(here, 'useCanvasChromeOcclusion.ts'), 'utf8')
    expect(source).not.toContain('MutationObserver')
  })

  it('手势暂停期间（缩放/平移/滑杆）触发 0 次 getBoundingClientRect，松手后精确量一次并去重 observe', () => {
    const rafQueue = new Map<number, () => void>()
    let nextRafId = 0
    const flushRaf = () => {
      const batch = [...rafQueue.values()]
      rafQueue.clear()
      for (const cb of batch) cb()
    }
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      nextRafId += 1
      rafQueue.set(nextRafId, cb)
      return nextRafId
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafQueue.delete(id)
    })
    vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }))
    const observedCount = new Map<unknown, number>()
    const resizeCallbacks: Array<() => void> = []
    class FakeResizeObserver {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb)
      }
      observe(target: unknown) {
        observedCount.set(target, (observedCount.get(target) ?? 0) + 1)
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('window', {
      addEventListener: () => {},
      removeEventListener: () => {},
    })

    let composerRect = { left: 250, top: 600, right: 500, bottom: 720, width: 250, height: 120 }
    let composerGetRectCalls = 0
    let dockGetRectCalls = 0
    const composerEl = {
      hasAttribute: () => false,
      getBoundingClientRect: () => {
        composerGetRectCalls += 1
        return composerRect
      },
    } as unknown as HTMLElement

    const styleMap = new Map<string, string>()
    const dockEl = {
      style: {
        set clipPath(val: string) { styleMap.set('clip-path', val) },
        get clipPath() { return styleMap.get('clip-path') ?? '' },
        removeProperty(prop: string) { styleMap.delete(prop) },
      },
      closest: () => stageEl,
      getBoundingClientRect: () => {
        dockGetRectCalls += 1
        return { left: 100, top: 700, right: 300, bottom: 740, width: 200, height: 40 }
      },
    } as unknown as HTMLElement

    let cornerReads = 0
    let capsulePresent = true
    const capsule = {
      getBoundingClientRect: () => {
        cornerReads++
        return { left: 400, top: 660, right: 496, bottom: 740, width: 96, height: 80 }
      },
    }
    const slot = {
      style: { visibility: '' },
      querySelector: () => capsulePresent ? capsule : null,
    }
    const stageEl = {
      closest: () => ({ querySelector: () => slot }),
      getAttribute: () => null,
      querySelectorAll: () => [composerEl],
    } as unknown as HTMLElement

    useGenerationCanvasStore.setState({
      nodes: [{ id: 'n1', kind: 'image', title: 'n1', position: { x: 0, y: 0 }, size: { width: 240, height: 180 } }],
      selectedNodeIds: ['n1'],
    })

    let controller!: CanvasChromeOcclusionController
    function Harness() {
      controller = useCanvasChromeOcclusionController()!
      const ref = React.useRef<HTMLElement | null>(dockEl)
      useCanvasChromeOcclusion(ref, { withAgentCorner: true })
      return null
    }

    const renderer = createReactTestRenderer()
    try {
      renderer.render(
        React.createElement(CanvasChromeOcclusionScope, null, React.createElement(Harness)),
      )
      renderer.flushPassiveEffects()
      flushRaf()
      expect(composerGetRectCalls).toBe(1)
      expect(dockGetRectCalls).toBe(1)
      expect(styleMap.get('clip-path')).toContain('path(nonzero,')
      expect(slot.style.visibility).toBe('hidden')
      expect(cornerReads).toBe(1)
      expect(observedCount.get(slot)).toBe(1)
      expect(observedCount.get(composerEl)).toBe(1)

      // 叠加手势暂停（zoom-slider + reactflow-move）：30 轮更新期间应保持 0 次测量。
      composerGetRectCalls = 0
      dockGetRectCalls = 0
      controller.beginPause('reactflow-move')
      controller.beginPause('zoom-slider')
      composerRect = { left: 120, top: 690, right: 260, bottom: 730, width: 140, height: 40 }
      for (let i = 0; i < 30; i += 1) {
        controller.notifyComposerChange()
        controller.notifySettled()
        resizeCallbacks.forEach((cb) => cb())
        flushRaf()
      }
      expect(composerGetRectCalls).toBe(0)
      expect(dockGetRectCalls).toBe(0)

      // 只结束 reactflow-move，zoom-slider 仍在按住：仍为 0 次。
      controller.endPause('reactflow-move')
      flushRaf()
      expect(composerGetRectCalls).toBe(0)
      expect(dockGetRectCalls).toBe(0)

      // 松开最后一个暂停锁：量 1 次并更新 clip-path，且不重复 observe 同一个 composerEl。
      expect(cornerReads).toBe(1)
      controller.endPause('zoom-slider')
      flushRaf()
      expect(composerGetRectCalls).toBe(1)
      expect(dockGetRectCalls).toBe(1)
      expect(observedCount.get(composerEl)).toBe(1)
      expect(styleMap.get('clip-path')).toBe(
        clipPathForHoles(200, 40, occludedHoles({ left: 100, top: 700, right: 300, bottom: 740 }, [composerRect])),
      )
      expect(cornerReads).toBe(2)
      expect(slot.style.visibility).toBe('')
      // 紧靠时阴影可以相遇，纸人不应消失。真遮住发送才整块让位。
      composerRect = { left: 250, top: 550, right: 500, bottom: 659, width: 250, height: 109 }
      controller.notifySettled()
      flushRaf()
      expect(slot.style.visibility).toBe('')
      composerRect = { ...composerRect, bottom: 695, height: 145 }
      controller.notifySettled()
      flushRaf()
      expect(slot.style.visibility).toBe('hidden')
      capsulePresent = false
      controller.notifySettled()
      flushRaf()
      expect(slot.style.visibility).toBe('')
      capsulePresent = true
      controller.notifySettled()
      flushRaf()
      expect(slot.style.visibility).toBe('hidden')
    } finally {
      renderer.close()
    }
    expect(slot.style.visibility).toBe('')
  })
})

describe('生成框锚点报位置（按真实矩形，变了才报）', () => {
  const box = (left: number, top: number, width = 600, height = 216) => ({ left, top, width, height, right: left + width, bottom: top + height })
  const spy = (paused = false) => {
    let notified = 0
    let paused_ = paused
    return {
      controller: { isPaused: () => paused_, notifyComposerChange: () => { notified += 1 } },
      notified: () => notified,
      setPaused: (value: boolean) => { paused_ = value },
    }
  }

  it('矩形变了就报（出图只挪位置、大小不变也算）；没变不报', () => {
    const s = spy()
    let rect = box(390, 468)
    const el = { getBoundingClientRect: () => rect as DOMRect }
    const reported = { current: null as string | null }
    reportComposerRect(s.controller, el, reported)
    expect(s.notified()).toBe(1) // 挂上第一次必报
    reportComposerRect(s.controller, el, reported)
    reportComposerRect(s.controller, el, reported)
    expect(s.notified()).toBe(1) // 没挪：打字之类的重渲不报
    rect = box(390, 519.8) // 1280×800 出了 1024×1180：生成框往下挪 51.8，宽高不变
    reportComposerRect(s.controller, el, reported)
    expect(s.notified()).toBe(2)
    rect = box(390, 519.8, 600, 246) // 底栏折成两行：只变高
    reportComposerRect(s.controller, el, reported)
    expect(s.notified()).toBe(3)
  })

  it('手势暂停期间一次都不读矩形、不报；松开后下一次提交矩形不同照报', () => {
    const s = spy(true)
    let reads = 0
    let rect = box(390, 468)
    const el = { getBoundingClientRect: () => { reads += 1; return rect as DOMRect } }
    const reported = { current: null as string | null }
    for (let i = 0; i < 30; i += 1) {
      rect = box(390 + i, 468 + i)
      reportComposerRect(s.controller, el, reported)
    }
    expect(reads).toBe(0)
    expect(s.notified()).toBe(0)
    s.setPaused(false)
    reportComposerRect(s.controller, el, reported)
    expect(reads).toBe(1)
    expect(s.notified()).toBe(1)
  })

  it('锚点挂的 hook：挂上报一次；重渲矩形没变不报、挪了报；卸下报一次', () => {
    let emits = 0
    // 排在锚点前面，锚点挂上那一次也听得到。
    function Listener() {
      const controller = useCanvasChromeOcclusionController()
      React.useLayoutEffect(() => { controller?.subscribe(() => { emits += 1 }) }, [controller])
      return null
    }
    let rect = box(390, 468)
    const el = { getBoundingClientRect: () => rect as DOMRect } as unknown as HTMLElement
    function Anchor({ tick }: { tick: number }) {
      const ref = React.useRef<HTMLElement | null>(el)
      useComposerOcclusionReport(ref)
      return React.createElement('div', { tick })
    }
    const view = (tick: number) => React.createElement(CanvasChromeOcclusionScope, null, React.createElement(Listener), React.createElement(Anchor, { tick }))
    const renderer = createReactTestRenderer()
    try {
      renderer.render(view(0))
      expect(emits).toBe(1)
      renderer.render(view(1))
      expect(emits).toBe(1)
      rect = box(390, 519.8)
      renderer.render(view(2))
      expect(emits).toBe(2)
      renderer.render(null)
      expect(emits).toBe(3)
    } finally {
      renderer.close()
    }
  })

  it('没有控制器（面板宿主）或元素还没挂上：什么都不做', () => {
    const reported = { current: null as string | null }
    let reads = 0
    reportComposerRect(null, { getBoundingClientRect: () => { reads += 1; return box(0, 0) as DOMRect } }, reported)
    reportComposerRect(spy().controller, null, reported)
    expect(reads).toBe(0)
    expect(reported.current).toBeNull()
  })
})
