// @vitest-environment jsdom
import React, { act } from 'react'
import { ReactFlow } from '@xyflow/react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openModalInputLayer } from '../../../design/modalInputLayer'
import { NOMI_OVERLAY_Z_INDEX } from '../../../design/overlayLayers'
import NodeMediaPreviewDialog from './NodeMediaPreviewDialog'
import { escapeBelongsToVersionGrid } from './versionCards/versionGridCoverage'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string, options?: { title?: string }) => (options?.title ? `${key}:${options.title}` : key) }),
}))

describe('NodeMediaPreviewDialog · centralized modalInputLayer Escape and ArrowRight', () => {
  let host: HTMLDivElement
  let canvasViewport: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    host = document.createElement('div')
    host.setAttribute('data-workspace-input-active', 'true')
    const surface = document.createElement('div')
    surface.setAttribute('data-shortcut-surface', 'canvas')
    const mountPoint = document.createElement('div')
    canvasViewport = document.createElement('div')
    canvasViewport.className = 'workbench-generation__canvas'
    surface.appendChild(mountPoint)
    surface.appendChild(canvasViewport)
    host.appendChild(surface)
    document.body.appendChild(host)
    root = createRoot(mountPoint)
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([[480, 832], [1920, 1080], [0, 0]])('fits the preview to %i × %i metadata', (width, height) => {
    act(() => root.render(
      <NodeMediaPreviewDialog mediaType="video" url="nomi-local://clip.mp4" title="Shot" onClose={vi.fn()} />
    ))
    const video = canvasViewport.querySelector('video')!
    Object.defineProperties(video, { videoWidth: { value: width }, videoHeight: { value: height } })
    act(() => { video.dispatchEvent(new Event('loadedmetadata')) })
    const style = video.parentElement!.style
    expect(style.aspectRatio).toBe(width ? String(width / height) : '')
    if (width) {
      expect(style.width).toContain('cqh')
      expect(video.classList.contains('size-full')).toBe(true)
    } else {
      expect(style.width).toBe('')
      expect(video.classList.contains('size-full')).toBe(false)
    }
  })

  // A8d 的灯箱 portal 在画布格，合成键盘事件仍然会传回选中节点的 NodeWrapper。
  function renderSelectedNode(Preview: () => React.JSX.Element) {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const onNodesChange = vi.fn()
    act(() => {
      root.render(<ReactFlow
        nodes={[{ id: 'shared-node', type: 'preview', selected: true, position: { x: 0, y: 0 }, data: {} }]}
        nodeTypes={{ preview: Preview }}
        edges={[]}
        onNodesChange={onNodesChange}
      />)
    })
    onNodesChange.mockClear()
    return onNodesChange
  }

  it('A8d: ArrowRight from the focused portal button steps the version without moving the selected node', () => {
    const step = vi.fn()
    const change = renderSelectedNode(() => (
      <NodeMediaPreviewDialog mediaType="image" url="nomi-local://v2.png" title="Shot · v2" onClose={vi.fn()} onStep={step} />
    ))
    const button = canvasViewport.querySelector('button')
    expect(document.activeElement).toBe(button)
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    act(() => { button!.dispatchEvent(arrow) })
    expect(arrow.defaultPrevented).toBe(true)
    expect(step).toHaveBeenCalledWith(1, arrow)
    expect(change).not.toHaveBeenCalled()
  })

  it('A8d: lightbox over version grid — single Escape closes lightbox only, second Escape after unmount closes grid', () => {
    const versionGridClosed = vi.fn()
    const onWindowKeyDown = (event: KeyboardEvent): void => {
      if (escapeBelongsToVersionGrid(event)) versionGridClosed()
    }
    window.addEventListener('keydown', onWindowKeyDown)

    function Harness(): React.JSX.Element {
      const [open, setOpen] = React.useState(true)
      return open ? (
        <NodeMediaPreviewDialog
          mediaType="image"
          url="nomi-local://v1.png"
          title="Shot · v1"
          onClose={() => setOpen(false)}
        />
      ) : <></>
    }

    try {
      act(() => {
        root.render(<Harness />)
      })

      const dialog = canvasViewport.querySelector('[role="dialog"]')
      expect(dialog).not.toBeNull()

      const firstEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      const preventDefaultSpy = vi.spyOn(firstEsc, 'preventDefault')
      const stopPropagationSpy = vi.spyOn(firstEsc, 'stopPropagation')

      act(() => {
        ;(dialog?.querySelector('button') ?? document).dispatchEvent(firstEsc)
      })

      expect(canvasViewport.querySelector('[role="dialog"]')).toBeNull()
      expect(preventDefaultSpy).toHaveBeenCalledTimes(1)
      expect(stopPropagationSpy).toHaveBeenCalledTimes(1)
      expect(firstEsc.defaultPrevented).toBe(true)
      expect(versionGridClosed).not.toHaveBeenCalled()

      // 灯箱关闭后不再吞 Escape，第二次 Escape 归版本宫格。
      const secondEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      act(() => {
        document.dispatchEvent(secondEsc)
      })
      expect(secondEsc.defaultPrevented).toBe(false)
      expect(versionGridClosed).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('keydown', onWindowKeyDown)
    }
  })

  it('stacked layer above lightbox: single Escape dispatches only to top layer, lightbox stays open', () => {
    const lightboxClose = vi.fn()
    const topClose = vi.fn()

    act(() => {
      root.render(
        <NodeMediaPreviewDialog
          mediaType="image"
          url="nomi-local://v1.png"
          title="Shot · v1"
          onClose={lightboxClose}
        />,
      )
    })

    const topLayer = openModalInputLayer(null, { onEscape: topClose, priority: NOMI_OVERLAY_Z_INDEX.dialog })
    try {
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(topClose).toHaveBeenCalledTimes(1)
      expect(lightboxClose).not.toHaveBeenCalled()
    } finally {
      topLayer.close()
    }
  })

  it('ArrowRight stepping with inline onClose/onStep keeps single document listener and does not re-focus close button', () => {
    const closeHandlers: Array<() => void> = []

    function VersionLightboxHarness(): React.JSX.Element {
      const [index, setIndex] = React.useState(0)
      const [open, setOpen] = React.useState(true)
      if (!open) return <></>
      const onClose = (): void => setOpen(false)
      closeHandlers.push(onClose)
      return (
        <NodeMediaPreviewDialog
          mediaType="image"
          url={`nomi-local://v${index + 1}.png`}
          title={`Shot · v${index + 1}`}
          onClose={onClose}
          onStep={(delta) => setIndex((prev) => (prev + delta + 2) % 2)}
        />
      )
    }

    const addSpy = vi.spyOn(document, 'addEventListener')
    const removeSpy = vi.spyOn(document, 'removeEventListener')

    act(() => {
      root.render(<VersionLightboxHarness />)
    })

    const keydownAddsAfterMount = addSpy.mock.calls.filter(([type]) => type === 'keydown').length
    const keydownRemovesAfterMount = removeSpy.mock.calls.filter(([type]) => type === 'keydown').length
    expect(keydownAddsAfterMount).toBe(2)
    expect(keydownRemovesAfterMount).toBe(0)

    const closeButton = canvasViewport.querySelector<HTMLButtonElement>('button')
    expect(closeButton).not.toBeNull()
    const focusSpy = vi.spyOn(closeButton!, 'focus')

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })

    expect(canvasViewport.querySelector('[role="dialog"]')).not.toBeNull()
    expect(canvasViewport.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toContain('v2')
    expect(closeHandlers.length).toBe(2)
    expect(closeHandlers[0]).not.toBe(closeHandlers[1])

    const keydownAddsAfterStep = addSpy.mock.calls.filter(([type]) => type === 'keydown').length
    const keydownRemovesAfterStep = removeSpy.mock.calls.filter(([type]) => type === 'keydown').length
    expect(keydownAddsAfterStep).toBe(2)
    expect(keydownRemovesAfterStep).toBe(0)
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('calls the latest onClose when Escape is pressed after re-render, and ignores Escape when canvas host is inactive', () => {
    const firstClose = vi.fn()
    const secondClose = vi.fn()

    act(() => {
      root.render(
        <NodeMediaPreviewDialog
          mediaType="image"
          url="nomi-local://v1.png"
          title="Shot · v1"
          onClose={firstClose}
        />,
      )
    })

    host.setAttribute('data-workspace-input-active', 'false')
    const inactiveEsc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      document.dispatchEvent(inactiveEsc)
    })
    expect(firstClose).not.toHaveBeenCalled()
    expect(inactiveEsc.defaultPrevented).toBe(false)

    host.setAttribute('data-workspace-input-active', 'true')
    act(() => {
      root.render(
        <NodeMediaPreviewDialog
          mediaType="image"
          url="nomi-local://v2.png"
          title="Shot · v2"
          onClose={secondClose}
        />,
      )
    })

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })

    expect(firstClose).not.toHaveBeenCalled()
    expect(secondClose).toHaveBeenCalledTimes(1)
  })

  it('ArrowLeft/ArrowRight skips HTMLVideoElement target so video seek keys keep working', () => {
    const onStep = vi.fn()
    const change = renderSelectedNode(() => (
      <NodeMediaPreviewDialog mediaType="video" url="nomi-local://v1.mp4" title="Shot · v1" onClose={vi.fn()} onStep={onStep} />
    ))

    const video = canvasViewport.querySelector('video')
    expect(video).not.toBeNull()
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    act(() => {
      video!.dispatchEvent(arrow)
    })
    expect(onStep).not.toHaveBeenCalled()
    expect(arrow.defaultPrevented).toBe(false)
    expect(change).not.toHaveBeenCalled()
  })
})
