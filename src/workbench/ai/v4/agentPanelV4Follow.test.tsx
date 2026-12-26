import React from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { AgentPanelV4Panel } from './AgentPanelV4Panel'
import type { V4InterventionHandlers } from './AgentPanelV4Cards'
import type { V4FlowItem } from './agentPanelV4Types'
import { createReactTestRenderer } from './testReactRenderer'

vi.mock('../../assets/PromptEditor', () => ({ default: () => null }))
vi.mock('../../../design/tooltip', () => {
  const pass = ({ children }: { children: React.ReactNode }) => children
  return { TooltipProvider: pass, Tooltip: pass, TooltipTrigger: pass, TooltipContent: () => null }
})

const stickMock = vi.hoisted(() => {
  const listeners: Record<string, Array<() => void>> = {}
  const scrollEl = {
    scrollTop: 100,
    clientHeight: 400,
    scrollHeight: 500,
    addEventListener: (event: string, fn: () => void) => {
      listeners[event] ??= []
      listeners[event].push(fn)
    },
    removeEventListener: (event: string, fn: () => void) => {
      listeners[event] = (listeners[event] ?? []).filter(item => item !== fn)
    },
    emit: (event: string) => {
      for (const fn of listeners[event] ?? []) fn()
    },
  }
  const contentEl = { tagName: 'DIV' }
  const state = {
    isAtBottom: true,
    get scrollDifference() {
      return Math.max(0, state.calculatedTargetScrollTop - scrollEl.scrollTop)
    },
    calculatedTargetScrollTop: 100,
    set scrollTop(value: number) {
      if (typeof globalThis.getComputedStyle !== 'function') {
        throw new ReferenceError('getComputedStyle is not defined')
      }
      scrollEl.scrollTop = value
    },
    get scrollTop() {
      return scrollEl.scrollTop
    },
  }
  const scrollRef = {
    get current() {
      return scrollEl
    },
    set current(_value) {
      // Keep stickMock.scrollEl as the measured scroll container element in testReactRenderer.
    },
  }
  return { scrollEl, scrollRef, contentEl, state, scrollToBottom: vi.fn(), stopScroll: vi.fn(), listeners }
})

vi.mock('use-stick-to-bottom', () => ({
  useStickToBottom: () => ({
    scrollRef: stickMock.scrollRef,
    contentRef: { current: stickMock.contentEl },
    scrollToBottom: stickMock.scrollToBottom,
    stopScroll: stickMock.stopScroll,
    state: stickMock.state,
    isAtBottom: stickMock.state.isAtBottom,
  }),
}))

let resizeCallback: ResizeObserverCallback | undefined

beforeAll(() => {
  vi.stubGlobal('getComputedStyle', () => ({ scrollBehavior: 'auto' }))
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private readonly emit: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) { this.emit([{ target, isIntersecting: true, intersectionRatio: 1 }]) }
    disconnect() {}
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(cb: ResizeObserverCallback) { resizeCallback = cb }
    observe() {}
    disconnect() {}
  })
})

let renderer: ReturnType<typeof createReactTestRenderer> | undefined
afterEach(() => {
  renderer?.render(null)
  renderer = undefined
  stickMock.scrollEl.scrollTop = 100
  stickMock.scrollEl.clientHeight = 400
  stickMock.scrollEl.scrollHeight = 500
  stickMock.state.isAtBottom = true
  stickMock.state.calculatedTargetScrollTop = 100
  stickMock.scrollToBottom.mockClear()
  stickMock.stopScroll.mockClear()
  resizeCallback = undefined
})

const slotHandlers = {
  onPlanToggle: vi.fn<V4InterventionHandlers['onPlanToggle']>(),
  onCollapsePlan: vi.fn<V4InterventionHandlers['onCollapsePlan']>(),
}

const message = (identity: string, text: string): V4FlowItem => ({
  identity, kind: 'assistant', text, status: 'streaming',
})

describe('AgentPanelV4Panel synchronous bottom follow', () => {
  it('snaps scrollTop synchronously on streaming flow growth and content ResizeObserver when at bottom', () => {
    renderer = createReactTestRenderer({
      createInstance: (_type, props) => ({
        ownerDocument: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
        props,
        addEventListener() {},
        removeEventListener() {},
      }),
    })
    const draft = { id: 'fixed', subscribe: () => () => {}, getSnapshot: () => '', write: () => {} }
    renderer.render(
      <AgentPanelV4Panel flow={[message('m1', 'line 1')]} context={{}} slotHandlers={slotHandlers} emptyOverride={<span />} composer={{ draft, onSubmit: vi.fn() }} />,
    )

    // Simulate streaming text increasing target scrollTop by 96px (>70px) before stick-to-bottom's rAF fires
    stickMock.state.calculatedTargetScrollTop = 196
    stickMock.scrollEl.scrollHeight = 596
    renderer.render(
      <AgentPanelV4Panel flow={[message('m1', 'line 1\nline 2\nline 3')]} context={{}} slotHandlers={slotHandlers} emptyOverride={<span />} composer={{ draft, onSubmit: vi.fn() }} />,
    )
    expect(stickMock.scrollEl.scrollTop).toBe(196)

    // Simulate content wrapper ResizeObserver wrapping another paragraph synchronously
    stickMock.state.calculatedTargetScrollTop = 280
    stickMock.scrollEl.scrollHeight = 680
    resizeCallback?.(
      [{ target: stickMock.contentEl as unknown as Element, contentRect: { height: 680 } as DOMRectReadOnly } as ResizeObserverEntry],
      {} as ResizeObserver,
    )
    expect(stickMock.scrollEl.scrollTop).toBe(280)
  })

  it('does not pull scrollTop to bottom when user scrolled up even if flow updates', () => {
    renderer = createReactTestRenderer({
      createInstance: (_type, props) => ({
        ownerDocument: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
        props,
        addEventListener() {},
        removeEventListener() {},
      }),
    })
    const draft = { id: 'fixed', subscribe: () => () => {}, getSnapshot: () => '', write: () => {} }
    renderer.render(
      <AgentPanelV4Panel flow={[message('m1', 'initial')]} context={{}} slotHandlers={slotHandlers} emptyOverride={<span />} composer={{ draft, onSubmit: vi.fn() }} />,
    )

    // User scrolls up before state.isAtBottom updates
    stickMock.scrollEl.scrollTop = 40
    stickMock.scrollEl.emit('scroll')
    stickMock.state.isAtBottom = false
    stickMock.state.calculatedTargetScrollTop = 220

    renderer.render(
      <AgentPanelV4Panel flow={[message('m1', 'initial + more streaming')]} context={{}} slotHandlers={slotHandlers} emptyOverride={<span />} composer={{ draft, onSubmit: vi.fn() }} />,
    )
    expect(stickMock.scrollEl.scrollTop).toBe(40)
  })

  it('falls back to node.scrollTop when globalThis.getComputedStyle is absent in non-browser test envs', () => {
    const prev = globalThis.getComputedStyle
    vi.stubGlobal('getComputedStyle', undefined)
    try {
      renderer = createReactTestRenderer({
        createInstance: (_type, props) => ({
          ownerDocument: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
          props,
          addEventListener() {},
          removeEventListener() {},
        }),
      })
      const draft = { id: 'fixed', subscribe: () => () => {}, getSnapshot: () => '', write: () => {} }
      stickMock.state.calculatedTargetScrollTop = 180
      stickMock.scrollEl.scrollHeight = 580
      renderer.render(
        <AgentPanelV4Panel flow={[message('m1', 'line 1')]} context={{}} slotHandlers={slotHandlers} emptyOverride={<span />} composer={{ draft, onSubmit: vi.fn() }} />,
      )
      expect(stickMock.scrollEl.scrollTop).toBe(180)
    } finally {
      vi.stubGlobal('getComputedStyle', prev)
    }
  })
})
