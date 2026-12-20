// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NodeMediaPreviewDialog from './NodeMediaPreviewDialog'
import { escapeBelongsToVersionGrid } from './versionCards/versionGridCoverage'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('NodeMediaPreviewDialog · Escape ownership and ArrowRight stability', () => {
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
  })

  it('Escape calls preventDefault, stops propagation, closes only the lightbox, and leaves a window Escape listener untouched', () => {
    const onClose = vi.fn()
    const versionGridClosed = vi.fn()
    const onWindowKeyDown = (event: KeyboardEvent): void => {
      if (escapeBelongsToVersionGrid(event)) versionGridClosed()
    }
    window.addEventListener('keydown', onWindowKeyDown)

    try {
      act(() => {
        root.render(
          <NodeMediaPreviewDialog
            mediaType="image"
            url="nomi-local://v1.png"
            title="Shot · v1"
            onClose={onClose}
          />,
        )
      })

      const dialog = canvasViewport.querySelector('[role="dialog"]')
      expect(dialog).not.toBeNull()

      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      const preventDefaultSpy = vi.spyOn(event, 'preventDefault')
      const stopPropagationSpy = vi.spyOn(event, 'stopPropagation')

      act(() => {
        ;(dialog?.querySelector('button') ?? document).dispatchEvent(event)
      })

      expect(onClose).toHaveBeenCalledTimes(1)
      expect(preventDefaultSpy).toHaveBeenCalledTimes(1)
      expect(stopPropagationSpy).toHaveBeenCalledTimes(1)
      expect(event.defaultPrevented).toBe(true)
      expect(versionGridClosed).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', onWindowKeyDown)
    }
  })

  it('Escape dispatched on document outside dialog still stops propagation and does not close the version grid', () => {
    const onClose = vi.fn()
    const versionGridClosed = vi.fn()
    const onWindowKeyDown = (event: KeyboardEvent): void => {
      if (escapeBelongsToVersionGrid(event)) versionGridClosed()
    }
    window.addEventListener('keydown', onWindowKeyDown)

    try {
      act(() => {
        root.render(
          <NodeMediaPreviewDialog
            mediaType="image"
            url="nomi-local://v1.png"
            title="Shot · v1"
            onClose={onClose}
          />,
        )
      })

      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      act(() => {
        document.dispatchEvent(event)
      })

      expect(onClose).toHaveBeenCalledTimes(1)
      expect(event.defaultPrevented).toBe(true)
      expect(versionGridClosed).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', onWindowKeyDown)
    }
  })

  it('ArrowRight stepping with inline onClose does not detach/re-attach the document keydown listener or re-steal focus', () => {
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
    expect(keydownAddsAfterMount).toBe(1)
    expect(keydownRemovesAfterMount).toBe(0)

    const closeButton = canvasViewport.querySelector<HTMLButtonElement>('button')
    expect(closeButton).not.toBeNull()
    const focusSpy = vi.spyOn(closeButton!, 'focus')

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })

    expect(canvasViewport.querySelector('[role="dialog"]')).not.toBeNull()
    expect(closeHandlers.length).toBe(2)
    expect(closeHandlers[0]).not.toBe(closeHandlers[1])

    const keydownAddsAfterStep = addSpy.mock.calls.filter(([type]) => type === 'keydown').length
    const keydownRemovesAfterStep = removeSpy.mock.calls.filter(([type]) => type === 'keydown').length
    expect(keydownAddsAfterStep).toBe(1)
    expect(keydownRemovesAfterStep).toBe(0)
    expect(focusSpy).not.toHaveBeenCalled()
  })

  it('calls the latest onClose ref when Escape is pressed after re-render', () => {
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
})
