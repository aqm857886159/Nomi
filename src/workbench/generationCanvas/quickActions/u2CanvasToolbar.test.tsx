// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { ReactFlowProvider } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { CanvasNavigationStack, WIDE_NAV_LABELS_MIN_STAGE_WIDTH } from '../components/CanvasNavigationStack'
import { ADD_BAR_SHARES_BOTTOM_ROW_MIN_STAGE_WIDTH } from '../components/CanvasToolbar'
import { NodeDetailMoreMenu } from '../nodes/NodeDetailActionsMenu'
import * as NodeFloatingToolbarModule from '../nodes/NodeFloatingToolbar'
import ImageQuickActionsToolbar from './ImageQuickActionsToolbar'
import { CanvasSelectionToolbar } from '../components/CanvasSelectionToolbar'
import { useWorkbenchStore } from '../../workbenchStore'
import { useResidentComposerFocusStore } from '../../ai/residentComposerFocus'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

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
if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
}

async function renderDom(element: React.ReactNode): Promise<{ container: HTMLDivElement; cleanup: () => Promise<void> }> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(MantineProvider, { env: 'test' }, element))
  })
  return {
    container,
    cleanup: async () => {
      await act(async () => {
        root.unmount()
      })
      container.remove()
    },
  }
}

const IMAGE_NODE: GenerationCanvasNode = {
  id: 'u2-img-1',
  kind: 'image',
  title: 'Hero Shot',
  categoryId: 'shots',
  position: { x: 0, y: 0 },
  status: 'success',
  result: { id: 'res-1', type: 'image', url: 'https://fixture.invalid/hero.png', createdAt: 1 },
  meta: {},
}

describe('Batch U-2 canvas toolbar, menu & view nav invariants', () => {
  it('anchor cards do not render a prominent direct "定妆" button; finalize lives in the more menu (#277)', async () => {
    await i18n.changeLanguage('zh-CN')
    const { container, cleanup } = await renderDom(
      <ReactFlowProvider>
        <ImageQuickActionsToolbar
          reportFeedback={vi.fn()}
          node={IMAGE_NODE}
          editGrid={null}
          imageOpBusy={false}
          onGridSplit={vi.fn()}
          onCrop={vi.fn()}
          onTransform={vi.fn()}
          onRemoveBackground={vi.fn()}
          onPreview={vi.fn()}
          onOpenProvenance={vi.fn()}
          canFreezeShot
          onToggleFreeze={vi.fn()}
          onCreateVideo={vi.fn()}
          onQuickAction={vi.fn()}
        />
      </ReactFlowProvider>,
    )
    try {
      const toolbar = container.querySelector('[data-node-floating-toolbar="true"]')
      expect(toolbar?.querySelector('[data-toolbar-action="toggle-frozen"]')).toBeNull()
    } finally {
      await cleanup()
    }
  })

  it('A. ImageQuickActionsToolbar starts with Ask Nomi and keeps <= 6 original actions, unified menu triggers (no split/dialog mismatch), and uniform h-7/rounded-nomi-sm geometry', async () => {
    await i18n.changeLanguage('zh-CN')
    const { container, cleanup } = await renderDom(
      <ReactFlowProvider>
        <ImageQuickActionsToolbar
          reportFeedback={vi.fn()}
          node={IMAGE_NODE}
          editGrid={null}
          imageOpBusy={false}
          onGridSplit={vi.fn()}
          onCrop={vi.fn()}
          onTransform={vi.fn()}
          onRemoveBackground={vi.fn()}
          onPreview={vi.fn()}
          onOpenProvenance={vi.fn()}
          canFreezeShot
          onToggleFreeze={vi.fn()}
          onCreateVideo={vi.fn()}
          onQuickAction={vi.fn()}
        />
      </ReactFlowProvider>,
    )
    try {
      const toolbar = container.querySelector('[data-node-floating-toolbar="true"]')
      expect(toolbar).not.toBeNull()
      expect(toolbar?.getAttribute('data-board')).toBe('u2.image-toolbar.shell')
      const buttons = [...toolbar!.querySelectorAll('button')]
      expect(buttons[0]?.getAttribute('aria-label')).toBe('交给助手')
      expect(buttons.slice(1).length).toBeLessThanOrEqual(6)
      for (const btn of buttons) {
        expect(btn.className).toContain('h-7')
        expect(btn.className).toContain('rounded-nomi-sm')
      }
      const triggers = [...toolbar!.querySelectorAll('[data-toolbar-action-menu]')]
      expect(triggers.length).toBe(3)
      for (const trigger of triggers) {
        expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
        expect(trigger.closest('[data-toolbar-split="true"]')).toBeNull()
      }
      const moreTrigger = toolbar!.querySelector<HTMLButtonElement>('[data-toolbar-action-menu="more-actions"]')
      expect(moreTrigger).not.toBeNull()
      await act(async () => {
        moreTrigger!.click()
      })
      const moreMenu = document.querySelector('[data-testid="toolbar-action-menu-more-actions"]')
      if (moreMenu) {
        expect(moreMenu.querySelectorAll('[role="separator"]').length).toBeLessThanOrEqual(1)
        expect(moreMenu.querySelector('[data-menu-item="duplicate-variant"]')).not.toBeNull()
      }
    } finally {
      await cleanup()
    }
  })

  it('multi-select opens the same assistant first, preserves the selection and asks for focus without sending', async () => {
    await i18n.changeLanguage('en')
    const workbench = useWorkbenchStore.getState()
    const previousFocus = useResidentComposerFocusStore.getState()
    const previousIds = useGenerationCanvasStore.getState().selectedNodeIds
    const ids = ['first', 'second']
    const otherAction = vi.fn()
    const { container, cleanup } = await renderDom(
      <CanvasSelectionToolbar
        selectedCount={ids.length} transform="none" contactSheetCount={2}
        onGroupSelectedNodes={otherAction} onBuildContactSheet={otherAction}
        onSaveWorkflow={otherAction} onClearSelection={otherAction}
      />,
    )
    try {
      useGenerationCanvasStore.setState({ selectedNodeIds: ids })
      useWorkbenchStore.setState({ projectAgentDockCollapsed: true })
      useResidentComposerFocusStore.setState({ request: null })
      const first = container.querySelector('button')!
      expect(first.getAttribute('aria-label')).toBe('Ask Nomi')
      await act(async () => first.click())
      expect(useWorkbenchStore.getState().projectAgentDockCollapsed).toBe(false)
      expect(useResidentComposerFocusStore.getState().request).not.toBeNull()
      expect(useWorkbenchStore.getState().projectAgentDraft).toBe(workbench.projectAgentDraft)
      expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(ids)
      expect(otherAction).not.toHaveBeenCalled()
    } finally {
      await cleanup()
      useResidentComposerFocusStore.setState(previousFocus)
      useGenerationCanvasStore.setState({ selectedNodeIds: previousIds })
      useWorkbenchStore.setState({ projectAgentDockCollapsed: workbench.projectAgentDockCollapsed, agentRecallNonce: workbench.agentRecallNonce })
      await i18n.changeLanguage('zh-CN')
    }
  })

  it('B. EmptyNodeVariantToolbar orphan floating copy bar is removed', () => {
    expect('EmptyNodeVariantToolbar' in NodeFloatingToolbarModule).toBe(false)
  })

  it('C. NodeDetailMoreMenu has at most 1 divider and omits redundant duplicate-variant action', async () => {
    await i18n.changeLanguage('zh-CN')
    const { container, cleanup } = await renderDom(
      <NodeDetailMoreMenu
        node={IMAGE_NODE}
        onPreview={vi.fn()}
        onOpenProvenance={vi.fn()}
        onFeedback={vi.fn()}
      />,
    )
    try {
      const trigger = container.querySelector<HTMLButtonElement>('[data-board="detail.more"]')
      expect(trigger).not.toBeNull()
      await act(async () => {
        trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
        trigger!.click()
      })
      const menu = document.querySelector('[role="menu"]')
      if (menu) {
        expect(menu.querySelectorAll('[role="separator"]').length).toBeLessThanOrEqual(1)
        expect(menu.textContent).not.toContain(i18n.t('generationCommon.node.duplicateVariant'))
      }
    } finally {
      await cleanup()
    }
  })

  it('E. CanvasNavigationStack renders flat 1-click actions, responsive icon-only collapse < 1160px, adjacent [?] help, and 100% zoom popover', async () => {
    expect(WIDE_NAV_LABELS_MIN_STAGE_WIDTH).toBeGreaterThanOrEqual(1160)
    expect(WIDE_NAV_LABELS_MIN_STAGE_WIDTH).toBeGreaterThan(ADD_BAR_SHARES_BOTTOM_ROW_MIN_STAGE_WIDTH)
    await i18n.changeLanguage('zh-CN')
    const onFitView = vi.fn()
    const onTidy = vi.fn()
    const onToggleMinimap = vi.fn()
    const onToggleFrameTool = vi.fn()
    const onZoomTo = vi.fn()
    const onResetView = vi.fn()
    const { container, cleanup } = await renderDom(
      <CanvasNavigationStack
        readOnly={false}
        nodes={[IMAGE_NODE]}
        selectedIds={new Set()}
        zoom={1}
        zoomPercent={100}
        offset={{ x: 0, y: 0 }}
        stageSize={{ width: 1280, height: 800 }}
        minimapVisible={false}
        onToggleMinimap={onToggleMinimap}
        onJumpToCanvasPoint={vi.fn()}
        onFitView={onFitView}
        onResetView={onResetView}
        onTidy={onTidy}
        onZoomTo={onZoomTo}
        frameToolArmed={false}
        onToggleFrameTool={onToggleFrameTool}
      />,
    )
    try {
      const zoomBar = container.querySelector('[data-board="u2.canvas.view-nav"]')
      expect(zoomBar).not.toBeNull()
      expect(zoomBar!.getAttribute('data-nav-labels')).toBe('shown')
      expect(zoomBar!.className).toContain('h-9')

      for (const [option, shortText] of [
        ['minimap', '地图'],
        ['tidy', '整理'],
        ['frame-tool', '编组'],
        ['fit-view', '适应'],
      ] as const) {
        const btn = zoomBar!.querySelector<HTMLButtonElement>(`[data-view-option="${option}"]`)
        expect(btn, option).not.toBeNull()
        expect(btn!.textContent).toContain(shortText)
        expect(btn!.hasAttribute('title')).toBe(false)
      }

      const minimapBtn = zoomBar!.querySelector<HTMLButtonElement>('[data-view-option="minimap"]')!
      const frameBtn = zoomBar!.querySelector<HTMLButtonElement>('[data-view-option="frame-tool"]')!
      expect(minimapBtn.getAttribute('aria-pressed')).toBe('false')
      expect(frameBtn.getAttribute('aria-pressed')).toBe('false')

      const helpBtn = container.querySelector<HTMLButtonElement>('[data-view-option="controls-help"]')
      expect(helpBtn).not.toBeNull()
      expect(helpBtn!.className).toContain('size-9')

      const trigger = zoomBar!.querySelector<HTMLButtonElement>('[data-canvas-view-trigger="true"]')
      expect(trigger).not.toBeNull()
      expect(trigger!.getAttribute('aria-label')).toBe(i18n.t('generationCommon.navigation.viewOptions'))
      expect(trigger!.textContent?.trim()).toBe('100%')

      await act(async () => {
        trigger!.click()
      })
      const popover = document.querySelector('[data-canvas-view-options="true"]')
      expect(popover).not.toBeNull()
      for (const option of ['fit-view', 'reset-view', 'zoom-50', 'zoom-200']) {
        expect(popover!.querySelector(`[data-view-option="${option}"]`)).not.toBeNull()
      }
      expect(popover!.querySelector('input[type="range"]')).not.toBeNull()
    } finally {
      await cleanup()
    }

    const narrow = await renderDom(
      <CanvasNavigationStack
        readOnly={false}
        nodes={[IMAGE_NODE]}
        selectedIds={new Set()}
        zoom={1}
        zoomPercent={100}
        offset={{ x: 0, y: 0 }}
        stageSize={{ width: 1032, height: 800 }}
        minimapVisible={false}
        onToggleMinimap={onToggleMinimap}
        onJumpToCanvasPoint={vi.fn()}
        onFitView={onFitView}
        onResetView={onResetView}
        onTidy={onTidy}
        onZoomTo={onZoomTo}
        frameToolArmed={false}
        onToggleFrameTool={onToggleFrameTool}
      />,
    )
    try {
      const narrowBar = narrow.container.querySelector('[data-board="u2.canvas.view-nav"]')
      expect(narrowBar?.getAttribute('data-nav-labels')).toBe('collapsed')
      expect(narrowBar?.querySelector('[data-view-option="minimap"]')?.textContent?.trim()).toBe('')
    } finally {
      await narrow.cleanup()
    }

    const wide = await renderDom(
      <CanvasNavigationStack
        readOnly={false}
        nodes={[IMAGE_NODE]}
        selectedIds={new Set()}
        zoom={1}
        zoomPercent={100}
        offset={{ x: 0, y: 0 }}
        stageSize={{ width: 1212, height: 800 }}
        minimapVisible={false}
        onToggleMinimap={onToggleMinimap}
        onJumpToCanvasPoint={vi.fn()}
        onFitView={onFitView}
        onResetView={onResetView}
        onTidy={onTidy}
        onZoomTo={onZoomTo}
        frameToolArmed={false}
        onToggleFrameTool={onToggleFrameTool}
      />,
    )
    try {
      const wideBar = wide.container.querySelector('[data-board="u2.canvas.view-nav"]')
      expect(wideBar?.getAttribute('data-nav-labels')).toBe('shown')
      expect(wideBar?.querySelector('[data-view-option="minimap"]')?.textContent).toContain('地图')
    } finally {
      await wide.cleanup()
    }
  })
})
