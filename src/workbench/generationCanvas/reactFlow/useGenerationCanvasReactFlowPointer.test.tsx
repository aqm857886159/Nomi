// @vitest-environment jsdom
import React, { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BaseGenerationNode from '../nodes/BaseGenerationNode'
import { GenerationFlowNodeScope } from './generationFlowNodeContext'
import { useGenerationCanvasReactFlowPointer } from './useGenerationCanvasReactFlowPointer'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('useGenerationCanvasReactFlowPointer', () => {
  let container: HTMLElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    act(() => root?.unmount())
    container?.remove()
    container = null
    root = null
    vi.restoreAllMocks()
  })

  const pointer = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', isPrimary: true, buttons: 1 }
  function mountPane() {
    const flow = { getViewport: () => ({ x: 0, y: 0, zoom: 1 }), setViewport: vi.fn() }
    const onPaneMove = vi.fn()
    function Probe() {
      const hostRef = React.useRef<HTMLDivElement>(null)
      const pan = useGenerationCanvasReactFlowPointer({
        readOnly: false, hostRef, flow, activeCategoryId: 'shots', rememberCategoryViewport: vi.fn(),
      })
      return (
        <div ref={hostRef} className="generation-canvas-v2__stage"
          onPointerDownCapture={pan.handleCanvasPointerDownCapture} onPointerDown={pan.handleCanvasPointerDown}
          onPointerMoveCapture={pan.handleCanvasPointerMoveCapture} onPointerMove={pan.handleCanvasPointerMove}
          onPointerUp={pan.handleCanvasPointerEnd} onPointerCancel={pan.handleCanvasPointerEnd}>
          <div className="react-flow__pane" onPointerMove={onPaneMove}>
            <GenerationFlowNodeScope>
              <BaseGenerationNode selected={false} node={{
                id: 'video', kind: 'video', title: 'Video', prompt: '', categoryId: 'shots', position: { x: 0, y: 0 },
              }} />
            </GenerationFlowNodeScope>
          </div>
        </div>
      )
    }
    container = document.body.appendChild(document.createElement('div'))
    root = createRoot(container)
    act(() => root!.render(<Probe />))
    const pane = container.querySelector<HTMLElement>('.react-flow__pane')!
    const card = pane.querySelector('article')!
    // jsdom 没有指针捕获。由真实的按下和收尾处理器决定下次 move 发给谁。
    let captured: number | null = null
    pane.setPointerCapture = id => { captured = id }
    pane.hasPointerCapture = id => captured === id
    pane.releasePointerCapture = () => { captured = null }
    return { pane, card, flow, onPaneMove }
  }

  it('keeps a blank-pane pan off the moving video card and restores hover on release', () => {
    const { pane, card, flow, onPaneMove } = mountPane()
    const label = card.querySelector('[data-node-label-row]')!
    // 50607696791 的擦边情形：指针前进 2px 碰到卡边，视口跟上后又回到空白。
    const move = (target: Element, x: number, buttons: number) => {
      const hit = pane.hasPointerCapture(pointer.pointerId) ? pane : target
      const init = { ...pointer, buttons, clientX: x }
      act(() => {
        if (hit === card) pane.dispatchEvent(new MouseEvent('mouseout', { ...init, relatedTarget: card }))
        hit.dispatchEvent(new PointerEvent('pointermove', init))
      })
      if (hit === card && buttons) act(() => { card.dispatchEvent(new MouseEvent('mouseout', { ...init, relatedTarget: pane })) })
    }
    const changes = new MutationObserver(() => {})
    changes.observe(label, { attributeFilter: ['class'] })
    const down = new PointerEvent('pointerdown', { ...pointer, clientX: 661 })
    act(() => { pane.dispatchEvent(down) })
    expect(down.defaultPrevented).toBe(false)
    for (let step = 0; step < 60; step++) move(step ? card : pane, 661 + step * 2, 1)
    expect(changes.takeRecords()).toHaveLength(0)
    changes.disconnect()
    expect(onPaneMove).toHaveBeenCalledTimes(60)
    expect(flow.setViewport).not.toHaveBeenCalled()
    act(() => { pane.dispatchEvent(new PointerEvent('pointerup', { ...pointer, buttons: 0 })) })
    move(card, 782, 0)
    expect(label.classList.contains('right-11')).toBe(true)
  })

  it('leaves node presses and Shift selection alone and releases a cancelled pan', () => {
    const { pane, card } = mountPane()
    const press = (target: Element, shiftKey = false) => {
      act(() => { target.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, shiftKey })) })
      const held = pane.hasPointerCapture(pointer.pointerId)
      act(() => { target.dispatchEvent(new PointerEvent('pointercancel', { ...pointer, buttons: 0 })) })
      return held
    }
    expect(press(card)).toBe(false)
    expect(press(pane, true)).toBe(false)
    expect(press(pane)).toBe(true)
    expect(pane.hasPointerCapture(pointer.pointerId)).toBe(false)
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
