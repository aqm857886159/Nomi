// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../design', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const Pass = ({ children }: { children?: unknown }) => children ?? null
  return {
    ...actual,
    Tooltip: Pass,
    TooltipTrigger: Pass,
    TooltipContent: () => null,
    TooltipProvider: Pass,
    NomiAgentFace: () => null,
  }
})
vi.mock('../../../workbench/assets/PromptEditor', () => ({ default: () => null }))
vi.mock('use-stick-to-bottom', () => ({
  useStickToBottom: () => ({
    scrollRef: { current: null },
    contentRef: { current: null },
    scrollToBottom: vi.fn(),
    state: { isAtBottom: true },
    isAtBottom: true,
  }),
}))

import i18n from '../../../i18n'
import { zhAppShell, enAppShell } from '../../../i18n/locales/appShell'
import { AgentPanelV4Panel } from '../../../workbench/ai/v4/AgentPanelV4Panel'
import * as headerSlot from './agentPanelHeaderSlot'
import { ShellAgentHost } from './ShellAgentHost'
import { chooseAgentPlacement, useAgentFormStore } from './agentFormStore'

const DOCK_HINT_KEY = (headerSlot as { DOCK_HEADER_DRAG_HINT_SEEN_KEY?: string }).DOCK_HEADER_DRAG_HINT_SEEN_KEY ?? 'nomi:shell-agent-dock-drag-hint-seen:v1'

class StubResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = StubResizeObserver

function pointerOn(
  target: EventTarget,
  type: string,
  init: { clientX: number; clientY: number; button?: number; buttons?: number; pointerId?: number },
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
    button: init.button ?? 0,
    buttons: init.buttons ?? (type === 'pointerup' ? 0 : 1),
  })
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 })
  act(() => { target.dispatchEvent(event) })
}

function dragHeader(header: Element, from: { x: number; y: number }, to: { x: number; y: number }): void {
  pointerOn(header, 'pointerdown', { clientX: from.x, clientY: from.y, buttons: 1 })
  pointerOn(header, 'pointermove', { clientX: to.x, clientY: to.y, buttons: 1 })
  pointerOn(header, 'pointerup', { clientX: to.x, clientY: to.y, buttons: 0 })
}

const NO_HANDLERS = {
  onPlanToggle: vi.fn(),
  onCollapsePlan: vi.fn(),
}

function mountDockedHost(): { container: HTMLDivElement; unmount: () => void } {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1280 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 800 })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root: Root = createRoot(container)

  const Harness = (): React.ReactElement => {
    const [dock, setDock] = React.useState<HTMLDivElement | null>(null)
    return (
      <>
        <div ref={setDock} data-testid="dock-target" />
        <ShellAgentHost
          surface="creation"
          dockTarget={dock}
          agent={(
            <AgentPanelV4Panel
              flow={[]}
              context={{}}
              slotHandlers={NO_HANDLERS}
              emptyOverride={<span />}
            />
          )}
        />
      </>
    )
  }

  act(() => root.render(<Harness />))
  act(() => chooseAgentPlacement('creation', 'dock'))
  return {
    container,
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

describe('ShellAgentHost docked header one-time drag hint', () => {
  let mounted: { container: HTMLDivElement; unmount: () => void } | null = null

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.useFakeTimers()
    ;(headerSlot as { resetDockDragHintFallbackForTest?: () => void }).resetDockDragHintFallbackForTest?.()
    window.localStorage.clear()
    await i18n.changeLanguage('zh-CN')
    useAgentFormStore.setState((s) => ({
      bySurface: {
        ...s.bySurface,
        creation: { placement: 'dock', collapsed: false, float: null },
      },
    }))
  })

  afterEach(() => {
    mounted?.unmount()
    mounted = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows the one-time zh hint on the first docked header drag attempt and suppresses all subsequent attempts', async () => {
    mounted = mountDockedHost()
    await Promise.resolve()

    const header = document.querySelector<HTMLElement>('[data-board="agent.header.crisp-single-tier"]')!
    expect(header).not.toBeNull()
    expect(header.className).toContain('select-none')
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    // Simple click (< 4px movement) must NOT trigger the hint.
    dragHeader(header, { x: 1000, y: 60 }, { x: 1002, y: 61 })
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    // Clicking a header button (e.g. float toggle) must NOT trigger the hint.
    const floatBtn = header.querySelector<HTMLButtonElement>('[data-agent-form-to="float"]')!
    pointerOn(floatBtn, 'pointerdown', { clientX: 1180, clientY: 60 })
    pointerOn(header, 'pointermove', { clientX: 1100, clientY: 90 })
    pointerOn(header, 'pointerup', { clientX: 1100, clientY: 90 })
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    // First real drag attempt on docked header shows the hint once and persists seen flag.
    dragHeader(header, { x: 1020, y: 68 }, { x: 900, y: 140 })
    const hint = document.querySelector<HTMLElement>('[data-agent-dock-drag-hint="true"]')
    expect(hint).not.toBeNull()
    expect(hint?.textContent).toContain(zhAppShell.agent.dockDragHint)
    expect(window.localStorage.getItem(DOCK_HINT_KEY)).toBe('1')

    // Dismissing hides the hint, and a second drag attempt must NOT show it again.
    const dismiss = document.querySelector<HTMLButtonElement>('[data-agent-dock-drag-hint-dismiss="true"]')!
    act(() => dismiss.click())
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    dragHeader(header, { x: 1020, y: 68 }, { x: 860, y: 160 })
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    // Even after remounting the host, the persisted flag keeps repeat attempts suppressed.
    mounted.unmount()
    mounted = mountDockedHost()
    await Promise.resolve()
    const remountedHeader = document.querySelector<HTMLElement>('[data-board="agent.header.crisp-single-tier"]')!
    dragHeader(remountedHeader, { x: 1020, y: 68 }, { x: 860, y: 160 })
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()
  })

  it('renders exact English copy in en locale, auto-dismisses after timeout, and hides when switching to float', async () => {
    await i18n.changeLanguage('en')
    mounted = mountDockedHost()
    await Promise.resolve()

    const header = document.querySelector<HTMLElement>('[data-board="agent.header.crisp-single-tier"]')!
    dragHeader(header, { x: 1020, y: 68 }, { x: 920, y: 120 })

    const hint = document.querySelector<HTMLElement>('[data-agent-dock-drag-hint="true"]')
    expect(hint).not.toBeNull()
    expect(hint?.textContent).toContain(enAppShell.agent.dockDragHint)

    // Switching to float clears any visible dock-drag hint immediately.
    act(() => chooseAgentPlacement('creation', 'float'))
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    // Switching back to dock and dragging again must NOT re-trigger.
    act(() => chooseAgentPlacement('creation', 'dock'))
    dragHeader(header, { x: 1020, y: 68 }, { x: 900, y: 140 })
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    // Verify auto-dismiss timer when freshly triggered.
    window.localStorage.clear()
    mounted.unmount()
    mounted = mountDockedHost()
    await Promise.resolve()
    const freshHeader = document.querySelector<HTMLElement>('[data-board="agent.header.crisp-single-tier"]')!
    dragHeader(freshHeader, { x: 1020, y: 68 }, { x: 900, y: 140 })
    expect(document.querySelector('[data-agent-dock-drag-hint="true"]')).not.toBeNull()
    act(() => { vi.advanceTimersByTime(5000) })
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()
  })

  it('captures the pressed pointer and releases it at the 4px threshold', async () => {
    mounted = mountDockedHost()
    await Promise.resolve()

    const header = document.querySelector<HTMLElement>('[data-board="agent.header.crisp-single-tier"]')!
    header.setPointerCapture = vi.fn()
    header.releasePointerCapture = vi.fn()
    pointerOn(header, 'pointerdown', { clientX: 1020, clientY: 68, pointerId: 7 })
    expect(header.setPointerCapture).toHaveBeenCalledWith(7)
    pointerOn(header, 'pointermove', { clientX: 900, clientY: 68, pointerId: 8 })
    pointerOn(header, 'pointerup', { clientX: 900, clientY: 68, pointerId: 8 })
    expect(header.releasePointerCapture).not.toHaveBeenCalled()
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    pointerOn(header, 'pointermove', { clientX: 1016, clientY: 68, pointerId: 7 })
    expect(header.releasePointerCapture).toHaveBeenCalledWith(7)
    expect(document.querySelector('[data-agent-dock-drag-hint]')).not.toBeNull()
  })

  it('ignores interrupted gestures and suppresses repeats even when localStorage write fails', async () => {
    mounted = mountDockedHost()
    await Promise.resolve()

    const header = document.querySelector<HTMLElement>('[data-board="agent.header.crisp-single-tier"]')!

    // 1) Missed pointerup: pointerdown with primary button, then pointermove with buttons=0 -> no false trigger.
    pointerOn(header, 'pointerdown', { clientX: 1020, clientY: 68, buttons: 1 })
    pointerOn(header, 'pointermove', { clientX: 900, clientY: 140, buttons: 0 })
    expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()

    // 2) Cancellation or loss of capture ends the gesture even if the button stays down.
    for (const type of ['pointercancel', 'lostpointercapture']) {
      pointerOn(header, 'pointerdown', { clientX: 1020, clientY: 68, buttons: 1 })
      pointerOn(header, type, { clientX: 1020, clientY: 68 })
      pointerOn(header, 'pointermove', { clientX: 900, clientY: 140, buttons: 1 })
      expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()
    }

    // 3) Storage write failure: setItem throws for hint key -> in-memory fallback still prevents a 2nd trigger across remount.
    const origSetItem = Storage.prototype.setItem
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === DOCK_HINT_KEY) throw new Error('QuotaExceededError')
      return origSetItem.call(this, key, value)
    })
    try {
      dragHeader(header, { x: 1020, y: 68 }, { x: 900, y: 140 })
      expect(document.querySelector('[data-agent-dock-drag-hint="true"]')).not.toBeNull()

      mounted.unmount()
      mounted = mountDockedHost()
      await Promise.resolve()
      const remountedHeader = document.querySelector<HTMLElement>('[data-board="agent.header.crisp-single-tier"]')!
      dragHeader(remountedHeader, { x: 1020, y: 68 }, { x: 900, y: 140 })
      expect(document.querySelector('[data-agent-dock-drag-hint]')).toBeNull()
    } finally {
      setItemSpy.mockRestore()
    }
  })
})
