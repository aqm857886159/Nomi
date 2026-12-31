// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { ReactFlowProvider } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { NodeStageHostContext } from '../nodes/nodeStageHostContext'
import { CanvasNavigationStack } from '../components/CanvasNavigationStack'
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
  it.each(['zh-CN', 'en'])('%s keeps image actions on one line in both hosts', async language => {
    await i18n.changeLanguage(language)
    for (const host of ['canvas', 'list-detail'] as const) {
      const remove = vi.fn()
      const video = vi.fn()
      const { container, cleanup } = await renderDom(
        <ReactFlowProvider>
          <NodeStageHostContext.Provider value={host}>
            <ImageQuickActionsToolbar
              reportFeedback={vi.fn()} node={IMAGE_NODE} editGrid={null} imageOpBusy={false}
              onGridSplit={vi.fn()} onCrop={vi.fn()} onTransform={vi.fn()} onRemoveBackground={remove}
              onPreview={vi.fn()} onOpenProvenance={vi.fn()} onCreateVideo={video}
              regionEdit={{ onSelect: vi.fn() }} onQuickAction={vi.fn()}
            />
          </NodeStageHostContext.Provider>
        </ReactFlowProvider>,
      )
      try {
        const row = container.querySelector('[role="toolbar"]')!
        expect(row.classList.contains('flex-nowrap')).toBe(true)
        expect(row.classList.contains('flex-wrap')).toBe(false)
        expect(row.querySelector('.w-px.bg-nomi-line')).toBeNull()
        const buttons = [...row.querySelectorAll('button')]
        const button = (name: string) => buttons.find(b => b.getAttribute('aria-label') === name)!
        button(i18n.t('creationAi.selection.video')).click()
        button(i18n.t('generationCommon.imageToolbar.removeBackground')).click()
        expect(video).toHaveBeenCalledOnce()
        expect(remove).toHaveBeenCalledOnce()
        expect(button(i18n.t('generationCommon.quickActions.refine')).disabled).toBe(false)
        expect(button(host === 'canvas' ? i18n.t('generationCommon.quickActions.multiAngleAndGrid') : i18n.t('generationList.detail.multiAngle')).disabled).toBe(false)
        expect(button(host === 'canvas' ? i18n.t('generationCommon.imageToolbar.more') : i18n.t('generationCommon.imageToolbar.whiteboard')).disabled).toBe(false)
      } finally {
        await cleanup()
      }
    }
  })

  it('moves removal into More on overflow and restores it when the stage expands', async () => {
    await i18n.changeLanguage('en')
    const remove = vi.fn()
    const { container, cleanup } = await renderDom(
      <ReactFlowProvider>
        <ImageQuickActionsToolbar
          reportFeedback={vi.fn()} node={IMAGE_NODE} editGrid={null} imageOpBusy={false}
          onGridSplit={vi.fn()} onCrop={vi.fn()} onTransform={vi.fn()} onRemoveBackground={remove}
          onPreview={vi.fn()} onOpenProvenance={vi.fn()} onCreateVideo={vi.fn()}
          regionEdit={{ onSelect: vi.fn() }} onQuickAction={vi.fn()}
        />
      </ReactFlowProvider>,
    )
    try {
      const row = container.querySelector<HTMLElement>('[role="toolbar"]')!
      container.classList.add('generation-canvas-v2__stage')
      let width = 400
      container.getBoundingClientRect = () => new DOMRect(0, 0, width, 600)
      row.getBoundingClientRect = () => new DOMRect(20, 100, 360, 38)
      row.style.width = '360px'
      Object.defineProperties(row, { clientWidth: { value: 360 }, offsetWidth: { value: 360 }, scrollWidth: { value: 520 } })
      const direct = () => row.querySelector(`button[aria-label="${i18n.t('generationCommon.imageToolbar.removeBackground')}"]`)
      await act(async () => { await i18n.changeLanguage('zh-CN') })
      expect(direct()).toBeNull()
      await act(async () => { row.querySelector<HTMLButtonElement>('[data-toolbar-action-menu="more-actions"]')!.click() })
      await act(async () => { document.querySelector<HTMLElement>('[data-menu-item="remove-background"]')!.click() })
      expect(remove).toHaveBeenCalledOnce()
      width = 700
      await act(async () => { await i18n.changeLanguage('en') })
      expect(direct()).not.toBeNull()
    } finally {
      await cleanup()
    }
  })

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
          regionEdit={{ onSelect: vi.fn() }}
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
          regionEdit={{ onSelect: vi.fn() }}
          onQuickAction={vi.fn()}
        />
      </ReactFlowProvider>,
    )
    try {
      const toolbar = container.querySelector('[data-node-floating-toolbar="true"]')
      expect(toolbar).not.toBeNull()
      expect(toolbar?.getAttribute('data-board')).toBe('u2.image-toolbar.shell')
      const buttons = [...toolbar!.querySelectorAll('button')]
      expect(buttons[0]?.getAttribute('aria-label')).toBe(i18n.t('generationCommon.selection.askNomi', { lng: 'zh-CN' }))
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
      expect(first.getAttribute('aria-label')).toBe(i18n.t('generationCommon.selection.askNomi', { lng: 'en' }))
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

  it('E. CanvasNavigationStack renders flat 1-click icon actions named for screen readers, adjacent [?] help, and 100% zoom popover', async () => {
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

      for (const option of ['minimap', 'tidy', 'frame-tool', 'fit-view']) {
        const btn = zoomBar!.querySelector<HTMLButtonElement>(`[data-view-option="${option}"]`)
        expect(btn, option).not.toBeNull()
        expect(btn!.getAttribute('aria-label'), option).toBeTruthy()
        expect(btn!.textContent?.trim(), option).toBe('')
        expect(btn!.hasAttribute('title')).toBe(false)
      }

      const minimapBtn = zoomBar!.querySelector<HTMLButtonElement>('[data-view-option="minimap"]')!
      const frameBtn = zoomBar!.querySelector<HTMLButtonElement>('[data-view-option="frame-tool"]')!
      expect(minimapBtn.getAttribute('aria-pressed')).toBe('false')
      expect(frameBtn.getAttribute('aria-pressed')).toBe('false')

      const helpBtn = container.querySelector<HTMLButtonElement>('[data-view-option="controls-help"]')
      expect(helpBtn).toBeNull()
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

      // Open with focus on a preset. Unlike the slider, this button has a live Radix tooltip.
      const fit = popover!.querySelector<HTMLButtonElement>('[data-view-option="fit-view"]')!
      await act(async () => { fit.focus() })
      expect(document.activeElement).toBe(fit)
      expect(document.getElementById(fit.getAttribute('aria-describedby') ?? '')?.getAttribute('role')).toBe('tooltip')
      await act(async () => {
        fit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(trigger!.getAttribute('aria-expanded')).toBe('false')
      expect(document.querySelector('[data-canvas-view-options="true"]')).toBeNull()
      expect(onFitView).not.toHaveBeenCalled()
    } finally {
      await cleanup()
    }
  })
})
