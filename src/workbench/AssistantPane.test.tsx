// @vitest-environment jsdom
import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { zhGenerationCommon, enGenerationCommon } from '../i18n/locales/generationCommon'
import { AssistantPane } from './AssistantPane'
import { ASSISTANT_WIDTH_MIN } from './assistantWidthBounds'
import { useWorkbenchStore } from './workbenchStore'

function dispatchPointer(target: Element, type: string, init: { clientX: number; clientY: number; pointerId?: number; button?: number }): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
    button: init.button ?? 0,
  })
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 })
  target.dispatchEvent(event)
}

describe('AssistantPane left-edge resize handle discoverability', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeAll(async () => {
    await i18n.changeLanguage('zh-CN')
  })

  afterEach(() => {
    if (root) flushSync(() => root!.unmount())
    container?.remove()
    root = null
    container = null
    useWorkbenchStore.setState((state) => ({
      ...state,
      editingPanelLayout: { ...state.editingPanelLayout, assistantWidth: 390 },
    }))
  })

  it('renders [data-assistant-resize] with resize cursor, accessible label/title, and token-only hover/focus/drag highlight classes', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    flushSync(() => root!.render(<AssistantPane />))

    const separator = container.querySelector<HTMLElement>('[data-assistant-resize]')
    expect(separator).not.toBeNull()
    expect(separator?.getAttribute('role')).toBe('separator')
    expect(separator?.getAttribute('aria-orientation')).toBe('vertical')
    expect(separator?.getAttribute('aria-label')).toBe(zhGenerationCommon.workspace.resizeAssistant)
    expect(separator?.getAttribute('title')).toBe(zhGenerationCommon.workspace.resizeAssistant)
    expect(separator?.className).toContain('cursor-col-resize')
    expect(separator?.className).toContain('group')

    const rail = separator?.querySelector<HTMLElement>('[data-assistant-resize-rail]')
    const grip = separator?.querySelector<HTMLElement>('[data-assistant-resize-grip]')
    expect(rail?.className).toContain('group-hover:bg-nomi-accent/40')
    expect(rail?.className).toContain('group-focus-visible:bg-nomi-accent/40')
    expect(grip?.className).toContain('bg-nomi-ink-20')
    expect(grip?.className).toContain('group-hover:bg-nomi-accent')
    expect(grip?.className).toContain('group-hover:h-12')
    expect(grip?.className).toContain('group-focus-visible:bg-nomi-accent')

    await i18n.changeLanguage('en')
    flushSync(() => root!.render(<AssistantPane />))
    expect(separator?.getAttribute('aria-label')).toBe(enGenerationCommon.workspace.resizeAssistant)
    expect(separator?.getAttribute('title')).toBe(enGenerationCommon.workspace.resizeAssistant)
  })

  it('switches to active dragging accent state on pointerdown and updates assistantWidth on drag and keyboard', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useWorkbenchStore.setState((state) => ({
      ...state,
      editingPanelLayout: { ...state.editingPanelLayout, assistantWidth: 390 },
    }))

    flushSync(() => root!.render(<AssistantPane />))

    const pane = container.querySelector<HTMLElement>('[data-assistant-pane="true"]')!
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({
      x: 800, y: 0, left: 800, top: 0, right: 1198, bottom: 800, width: 398, height: 800, toJSON: () => ({}),
    })

    const separator = container.querySelector<HTMLElement>('[data-assistant-resize]')!
    separator.setPointerCapture = vi.fn()
    separator.hasPointerCapture = vi.fn(() => true)
    separator.releasePointerCapture = vi.fn()

    flushSync(() => dispatchPointer(separator, 'pointerdown', { clientX: 804, clientY: 300 }))
    const rail = separator.querySelector<HTMLElement>('[data-assistant-resize-rail]')
    const grip = separator.querySelector<HTMLElement>('[data-assistant-resize-grip]') ?? separator.querySelector<HTMLElement>('span')
    expect(rail?.className).toContain('bg-nomi-accent/60')
    expect(grip?.className).toContain('bg-nomi-accent')
    expect(grip?.className).toContain('h-12')

    flushSync(() => dispatchPointer(separator, 'pointermove', { clientX: 764, clientY: 300 }))
    expect(useWorkbenchStore.getState().editingPanelLayout.assistantWidth).toBe(430)

    flushSync(() => dispatchPointer(separator, 'pointerup', { clientX: 764, clientY: 300 }))
    expect(rail?.className).toContain('bg-transparent')
    expect(grip?.className).toContain('bg-nomi-ink-20')

    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({
      x: 760, y: 0, left: 760, top: 0, right: 1198, bottom: 800, width: 438, height: 800, toJSON: () => ({}),
    })
    flushSync(() => {
      separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    })
    expect(useWorkbenchStore.getState().editingPanelLayout.assistantWidth).toBe(ASSISTANT_WIDTH_MIN)
  })

  it('returns null when collapsed', () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    flushSync(() => root!.render(<AssistantPane collapsed />))
    expect(container.querySelector('[data-assistant-resize]')).toBeNull()
  })
})
