// @vitest-environment jsdom
import React, { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasReactFlowPointer } from './useGenerationCanvasReactFlowPointer'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('useGenerationCanvasReactFlowPointer mid-pan callback stability', () => {
  let container: HTMLElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    act(() => root?.unmount())
    container?.remove()
    container = null
    root = null
    vi.restoreAllMocks()
  })

  it('keeps middle-button auxiliary pan alive when onPanActiveChange/onPanSettled identities change mid-drag', () => {
    let viewport = { x: 0, y: 0, zoom: 1 }
    const setViewport = vi.fn((next: { x: number; y: number; zoom: number }) => {
      viewport = next
      return Promise.resolve(true)
    })
    const rememberCategoryViewport = vi.fn()
    const panActiveCalls: boolean[] = []
    let latestHandlers: ReturnType<typeof useGenerationCanvasReactFlowPointer> | null = null

    function Probe({ tick }: { tick: number }) {
      const hostRef = { current: container as HTMLDivElement }
      latestHandlers = useGenerationCanvasReactFlowPointer({
        readOnly: false,
        hostRef,
        flow: { getViewport: () => viewport, setViewport } as never,
        activeCategoryId: 'shots',
        rememberCategoryViewport,
        onPanActiveChange: (active) => {
          panActiveCalls.push(active)
          void tick
        },
        onPanSettled: () => {
          void tick
        },
      })
      return null
    }

    container = document.createElement('div')
    Object.assign(container, {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
      hasPointerCapture: () => false,
    })
    document.body.append(container)
    root = createRoot(container)
    act(() => root!.render(createElement(Probe, { tick: 0 })))

    const makePointerEvent = (overrides: Partial<PointerEvent> = {}) => ({
      button: 1,
      buttons: 4,
      isPrimary: true,
      clientX: 100,
      clientY: 100,
      pointerId: 1,
      pointerType: 'mouse',
      target: container,
      currentTarget: container,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      ...overrides,
    }) as unknown as React.PointerEvent<HTMLDivElement>

    act(() => {
      latestHandlers!.handleCanvasPointerDownCapture(makePointerEvent())
    })
    act(() => {
      latestHandlers!.handleCanvasPointerMove(
        makePointerEvent({ clientX: 140, clientY: 120 }),
      )
    })
    expect(panActiveCalls).toEqual([false, true])
    expect(viewport).toEqual({ x: 40, y: 20, zoom: 1 })

    // Re-render with fresh inline callback identities (e.g. viewportSettleVersion bump on frame 1).
    act(() => root!.render(createElement(Probe, { tick: 1 })))

    // Must NOT have triggered cleanup blur/cancel mid-drag; pointer move must keep panning viewport.
    expect(panActiveCalls).toEqual([false, true])
    act(() => {
      latestHandlers!.handleCanvasPointerMove(
        makePointerEvent({ clientX: 180, clientY: 140 }),
      )
    })
    expect(setViewport).toHaveBeenCalledTimes(2)
    expect(viewport).toEqual({ x: 80, y: 40, zoom: 1 })

    act(() => {
      latestHandlers!.handleCanvasPointerEnd(makePointerEvent({ buttons: 0 }))
    })
    expect(panActiveCalls).toEqual([false, true, false])
  })
})
