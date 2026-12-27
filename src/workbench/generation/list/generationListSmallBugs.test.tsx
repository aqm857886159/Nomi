// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptAttrForSurface, MEDIA_IMPORT_SURFACES } from '../../../../electron/shared/contracts/mediaImportPolicy'
import i18n from '../../../i18n'
import { createGenerationNode } from '../../generationCanvas/model/graphOps'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { GenerationListSection } from './generationListModel'
import { DetailRail } from './GenerationListDetail'
import { ListCreateMenuButton } from './GenerationListParts'
import { GenerationListView } from './GenerationListView'
import { useGenerationViewStore } from './generationViewStore'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

let observedWidth = 1200

if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class ResizeObserver {
    private readonly callback: ResizeObserverCallback
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
    }
    observe(target: Element): void {
      Object.defineProperties(target, {
        clientWidth: { configurable: true, value: observedWidth },
        clientHeight: { configurable: true, value: 400 },
      })
      queueMicrotask(() => {
        this.callback(
          [{
            target,
            contentRect: { x: 0, y: 0, top: 0, left: 0, right: observedWidth, bottom: 400, width: observedWidth, height: 400, toJSON: () => ({}) } as DOMRectReadOnly,
            borderBoxSize: [{ inlineSize: observedWidth, blockSize: 400 }],
            contentBoxSize: [{ inlineSize: observedWidth, blockSize: 400 }],
            devicePixelContentBoxSize: [{ inlineSize: observedWidth, blockSize: 400 }],
          }],
          this as unknown as ResizeObserver,
        )
      })
    }
    unobserve(): void {}
    disconnect(): void {}
  }
}

async function mountDom(element: React.ReactNode, attrs: Record<string, string> = {}): Promise<{ container: HTMLDivElement; rerender: (next: React.ReactNode) => Promise<void>; cleanup: () => Promise<void> }> {
  const container = document.createElement('div')
  for (const [key, value] of Object.entries(attrs)) container.setAttribute(key, value)
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(MantineProvider, { env: 'test' }, element))
  })
  return {
    container,
    rerender: async (next: React.ReactNode) => {
      await act(async () => {
        root.render(React.createElement(MantineProvider, { env: 'test' }, next))
      })
    },
    cleanup: async () => {
      await act(async () => {
        root.unmount()
      })
      container.remove()
    },
  }
}

beforeEach(async () => {
  observedWidth = 1200
  await i18n.changeLanguage('zh-CN')
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationViewStore.setState({ view: 'list', inspectorKey: null, reveal: null })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ListB1 · import picker accept and menu hint match single owner', () => {
  it.each(['zh-CN', 'en'] as const)('accept derives from generation-canvas surface and menu hint omits audio (%s)', async (locale) => {
    await i18n.changeLanguage(locale)
    const { container, cleanup } = await mountDom(<ListCreateMenuButton />)
    try {
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')
      expect(input).not.toBeNull()
      expect(input!.getAttribute('accept')).toBe(acceptAttrForSurface('generation-canvas'))
      expect(input!.getAttribute('accept')).toContain('image/*')
      expect(input!.getAttribute('accept')).toContain('video/*')
      expect(input!.getAttribute('accept')).not.toContain('audio/*')
      expect(MEDIA_IMPORT_SURFACES['generation-canvas'].kinds).toEqual(['image', 'video'])

      const hint = i18n.t('generationList.createMenu.importHint')
      expect(hint).toBe(locale === 'zh-CN' ? '图 · 视频' : 'Image · video')
      expect(hint).not.toMatch(/音频|audio/i)

      const trigger = container.querySelector<HTMLButtonElement>('[data-list-create-bar="menu"]')!
      await act(async () => {
        trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
        trigger.click()
      })
      const importItem = document.querySelector('[data-add-intent="import-file"]')
      if (importItem) {
        expect(importItem.textContent).toContain(hint)
        expect(importItem.textContent).not.toMatch(/音频|audio/i)
      }
    } finally {
      await cleanup()
    }
  })
})

describe('ListDetailA1 · non-layout navigation & scroll continuity', () => {
  it('DetailRail scrolls the active shot into view on mount and when activeKey changes', async () => {
    const scrolledRows: Array<{ key: string | null; arg: unknown }> = []
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = function scrollIntoView(arg?: boolean | ScrollIntoViewOptions) {
      scrolledRows.push({ key: this.getAttribute('data-list-detail-row'), arg })
    }
    try {
      const nodes = ['shot-1', 'shot-2', 'shot-3'].map((id) => createGenerationNode({ id, kind: 'image', title: id }))
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
      const sections: GenerationListSection[] = [{
        key: 'ungrouped',
        kind: 'ungrouped',
        title: '',
        groupId: null,
        storyboard: null,
        anchors: [],
        unreferencedAssetIds: [],
        cards: nodes.map((node) => ({
          key: node.id,
          nodeId: node.id,
          variant: 'generation',
          storyboardShotNumber: null,
          storyboardScope: null,
          title: node.title,
          status: 'ready',
          referenceNodeIds: [],
        })),
      }]
      const { rerender, cleanup } = await mountDom(
        <DetailRail sections={sections} activeKey="shot-3" onSelect={() => undefined} />,
      )
      try {
        expect(scrolledRows).toEqual([{ key: 'shot-3', arg: { block: 'nearest' } }])
        await rerender(<DetailRail sections={sections} activeKey="shot-1" onSelect={() => undefined} />)
        expect(scrolledRows).toEqual([
          { key: 'shot-3', arg: { block: 'nearest' } },
          { key: 'shot-1', arg: { block: 'nearest' } },
        ])
      } finally {
        await cleanup()
      }
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('steps prev/next non-tool shots via [ and ] in detail view (including narrow <760px) while respecting input guards', async () => {
    observedWidth = 640
    const nodes = [
      createGenerationNode({ id: 'shot-1', kind: 'image', title: 'Shot 1' }),
      createGenerationNode({ id: 'shot-2', kind: 'video', title: 'Shot 2' }),
      createGenerationNode({ id: 'tool-1', kind: 'director', title: 'Director' }),
      createGenerationNode({ id: 'shot-3', kind: 'image', title: 'Shot 3' }),
    ]
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
    useGenerationViewStore.setState({ view: 'list', inspectorKey: 'shot-1', reveal: null })

    const { container, cleanup } = await mountDom(
      <GenerationListView />,
      { 'data-workspace-input-active': 'true' },
    )
    try {
      expect(container.querySelector('[data-list-detail-rail]')).toBeNull()
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-1')

      // '[' at first card is a no-op
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-1')

      // ']' advances shot-1 -> shot-2
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-2')

      // ']' skips tool-1 and advances shot-2 -> shot-3
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-3')

      // Modifier key (Meta + '[') is ignored
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '[', metaKey: true, bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-3')

      // Keystrokes originating inside an input are ignored
      const input = document.createElement('input')
      container.appendChild(input)
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-3')
      input.remove()

      // '[' steps back shot-3 -> shot-2
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-2')
    } finally {
      await cleanup()
    }
  })

  it('restores grid scroll position to the last inspected shot when returning from detail view', async () => {
    observedWidth = 600 // 2 cards per row (CARD_WIDTH=256, CARD_GAP=24, SIDE_PADDING=32 -> 2 cols)
    const originalScrollTo = HTMLElement.prototype.scrollTo
    const scrollCalls: number[] = []
    HTMLElement.prototype.scrollTo = function scrollTo(arg?: ScrollToOptions | number, y?: number) {
      const top = typeof arg === 'number' ? (y ?? 0) : (arg?.top ?? 0)
      this.scrollTop = top
      scrollCalls.push(top)
    }
    const nodes = Array.from({ length: 24 }, (_, index) =>
      createGenerationNode({ id: `shot-${index + 1}`, kind: 'image', title: `Shot ${index + 1}` }))
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
    useGenerationViewStore.setState({ view: 'list', inspectorKey: 'shot-20', reveal: null })

    const { container, cleanup } = await mountDom(
      <GenerationListView />,
      { 'data-workspace-input-active': 'true' },
    )
    try {
      // Step to shot-21 inside detail, then press Escape to return to grid
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBe('shot-21')

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(useGenerationViewStore.getState().inspectorKey).toBeNull()

      const scrollEl = container.querySelector<HTMLDivElement>('[data-list-scroll]')
      expect(scrollEl).not.toBeNull()
      // Returning from shot-21 (row 10+ in a 2-column grid) must scroll well past top (scrollTop > 0)
      expect(scrollCalls.length).toBeGreaterThan(0)
      expect(scrollEl!.scrollTop).toBeGreaterThan(0)
    } finally {
      await cleanup()
      HTMLElement.prototype.scrollTo = originalScrollTo
    }
  })
})
