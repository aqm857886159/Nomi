// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { CanvasGroupToolbar } from './CanvasGroupToolbar'
import FrameContextMenu from './FrameContextMenu'
import { useCanvasFrameActions } from './useCanvasFrameActions'
import { useCanvasGroupToolbar } from './useCanvasGroupToolbar'

function Doors({ group, nodes }: { group: NodeGroup; nodes: GenerationCanvasNode[] }) {
  const stageRef = React.useRef<HTMLDivElement>(null)
  const { openFrameMenu, frameMenu, runFrameAction, handleFrameMenuAction } = useCanvasFrameActions({ readOnly: false, stageRef })
  const model = useCanvasGroupToolbar({
    selectedGroup: group, allNodes: nodes, visibleNodeIds: new Set(group.nodeIds), canvasZoom: 1,
    canvasOffsetX: 0, canvasOffsetY: 0, stageWidth: 700, stageHeight: 720, readOnly: false, runFrameAction,
  })
  return <div ref={stageRef}>
    <button onClick={() => openFrameMenu(group.id, { x: 0, y: 0 })}>Open</button>
    {model && <CanvasGroupToolbar {...model} placement={{ side: 'above', offset: 8 }}
      horizontal={{ frameLeft: 0, frameWidth: 400, offsetX: 0, stageWidth: model.stageWidth }} />}
    {frameMenu && <FrameContextMenu {...frameMenu} onAction={handleFrameMenuAction} />}
  </div>
}

const image = createGenerationNode({ id: 'i', kind: 'image' })
const video = createGenerationNode({ id: 'v', kind: 'video' })
const ready = { ...video, result: { id: 'result', type: 'video', url: 'file:///ready.mp4', createdAt: 1 } } as const
const cases = [
  { name: 'mixed', nodes: [image, video], key: 'timelineEditor.frameDisabled.mixed' },
  { name: 'no_result', nodes: [video], key: 'timelineEditor.frameDisabled.noResult' },
  { name: 'not_moving_image', nodes: [image], key: 'timelineEditor.frameDisabled.notMovingImage' },
  { name: 'empty', nodes: [], key: 'generationCommon.canvas.group.timelineEmpty' },
  { name: 'enabled with skipped images', nodes: [image, ready], key: null },
] as const

describe.each(['zh-CN', 'en'])('group timeline feedback (%s)', locale => {
  it.each(cases)('$name', async ({ nodes, key }) => {
    await i18n.changeLanguage(locale)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const rootEl = document.body.appendChild(document.createElement('div'))
    const root = createRoot(rootEl)
    const previous = useGenerationCanvasStore.getState()
    const group: NodeGroup = { id: 'g', name: 'Long group title '.repeat(12), categoryId: 'shots', createdAt: 1, updatedAt: 1, nodeIds: nodes.map(node => node.id) }
    useGenerationCanvasStore.setState({ nodes: [...nodes], groups: [group] })
    // The toolbar is hidden for a truly empty selection. A stale member id still resolves to an empty plan.
    const selection = nodes.length ? group : { ...group, nodeIds: ['removed'] }
    try {
      await act(async () => root.render(<MantineProvider env="test"><Doors group={selection} nodes={[...nodes]} /></MantineProvider>))
      await act(async () => rootEl.querySelector('button')!.click())
      const label = i18n.t('generationCommon.canvas.group.toolbarTimeline')
      const toolbar = rootEl.querySelector<HTMLButtonElement>(`[data-group-toolbar] button[aria-label="${label}"]`)!
      const menu = document.querySelector(
        '[data-frame-menu="true"] [data-menu-item="timeline"]',
      )!
      expect(menu.textContent).toContain(
        i18n.t('generationCommon.canvas.group.menuTimeline'),
      )
      const reason = key && i18n.t(key)
      if (key) expect(reason).not.toBe(key)
      expect(toolbar.disabled).toBe(Boolean(key))
      expect(toolbar.parentElement?.getAttribute('title')).toBe(reason)
      expect(menu.getAttribute('aria-disabled') === 'true').toBe(Boolean(key))
      expect(menu.getAttribute('title')).toBe(reason)
      expect(toolbar.parentElement?.getAttribute('data-group-timeline-reason')).toBe(key ? 'true' : null)
      expect(toolbar.getAttribute('title')).toBe(key ? null : label)
      if (locale === 'en' && key === 'timelineEditor.frameDisabled.mixed') {
        const bar = toolbar.closest<HTMLElement>('[data-group-toolbar]')!
        expect(bar.style.maxWidth).toBe('684px')
        expect(bar.classList.contains('flex-wrap')).toBe(true)
        expect(bar.classList.contains('w-max')).toBe(false)
        expect(bar.querySelector('[data-group-toolbar-count] .min-w-0.truncate')?.textContent).toBe(group.name)
        for (const key of ['generationCommon.canvas.group.toolbarGenerate', 'generationCommon.canvas.group.toolbarTimeline', 'generationCommon.canvas.group.toolbarDissolve']) {
          expect(bar.querySelector(`button[aria-label="${i18n.t(key)}"]`)).toBeTruthy()
        }
      }
      if (key === 'timelineEditor.frameDisabled.mixed') {
        // A new result from the reactive props must enable placement even before the store snapshot changes.
        await act(async () => root.render(<MantineProvider env="test"><Doors group={selection} nodes={[image, ready]} /></MantineProvider>))
        expect(toolbar.disabled).toBe(false)
        expect(toolbar.parentElement?.hasAttribute('title')).toBe(false)
      }
    } finally {
      await act(async () => root.unmount())
      rootEl.remove()
      useGenerationCanvasStore.setState(previous)
      vi.unstubAllGlobals()
    }
  })
})
