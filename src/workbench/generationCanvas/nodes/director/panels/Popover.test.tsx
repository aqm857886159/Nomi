// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openModalInputLayer } from '../../../../../design/modalInputLayer'
import { GenerationPageLayerProvider } from '../../../../generation/pageLayerContext'
import { Popover } from './Popover'

const closeParent = vi.fn()
const closeChild = vi.fn()
const canvasKey = vi.fn()
let root: ReturnType<typeof createRoot>
let host: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(async () => {
  await act(() => root.unmount())
  host.remove()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

async function renderMenus(active = true, nested = true) {
  await act(async () => {
    root.render(
      <GenerationPageLayerProvider value={{ host, active }}>
        <div onKeyDown={canvasKey}>
          <Popover open trigger={<button>Parent</button>} onClose={closeParent}>
            <input />
            <Popover open={nested} trigger={<button>Child</button>} onClose={closeChild}>
              <button>Item</button>
            </Popover>
          </Popover>
        </div>
      </GenerationPageLayerProvider>,
    )
  })
}

function escape(target: EventTarget) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

function press(target: EventTarget) {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
}

it('keeps nested portal presses inside and dismisses only the innermost panel per outside press', async () => {
  await renderMenus()
  const panels = document.querySelectorAll('[data-nomi-escape-layer="director-popover"]')
  expect(panels).toHaveLength(2)
  press(panels[1].querySelector('button')!)
  expect(closeParent).not.toHaveBeenCalled()
  expect(closeChild).not.toHaveBeenCalled()
  press(host)
  expect(closeChild).toHaveBeenCalledOnce()
  expect(closeParent).not.toHaveBeenCalled()
  await renderMenus(true, false)
  press(host)
  expect(closeParent).toHaveBeenCalledOnce()
})

it('routes Escape from the child trigger to the child, leaves search alone and isolates the canvas', async () => {
  await renderMenus()
  escape(document.querySelector('[role="dialog"] button')!)
  expect(closeChild).toHaveBeenCalledOnce()
  expect(closeParent).not.toHaveBeenCalled()
  await renderMenus(true, false)
  escape(document.querySelector('input')!)
  expect(closeParent).not.toHaveBeenCalled()
  escape(host.querySelector('button')!)
  expect(closeParent).toHaveBeenCalledOnce()
  expect(canvasKey).not.toHaveBeenCalled()
})

it('releases the body portal and lets Escape reach the visible page while the director is hidden', async () => {
  await renderMenus()
  await renderMenus(false)
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  const pageKey = vi.fn()
  window.addEventListener('keydown', pageKey, { once: true })
  try {
    escape(document.body)
    press(host)
    expect(pageKey).toHaveBeenCalledOnce()
    expect(closeParent).not.toHaveBeenCalled()
    expect(closeChild).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('keydown', pageKey)
  }
})

it('does not dismiss on Escape or outside pointerdown while covered by a modal input layer', async () => {
  await renderMenus()
  let regionModal!: ReturnType<typeof openModalInputLayer>
  await act(async () => { regionModal = openModalInputLayer(host) })
  try {
    escape(document.querySelector('[role="dialog"] button')!)
    press(document.body)
    expect(closeParent).not.toHaveBeenCalled()
    expect(closeChild).not.toHaveBeenCalled()
  } finally {
    await act(async () => { regionModal.close() })
  }
  const windowEsc = vi.fn()
  window.addEventListener('keydown', windowEsc)
  let windowModal!: ReturnType<typeof openModalInputLayer>
  await act(async () => { windowModal = openModalInputLayer(null) })
  try {
    escape(document.body)
    escape(document.querySelector('[role="dialog"] button')!)
    press(document.body)
    expect(windowEsc).toHaveBeenCalledTimes(2)
    expect(closeParent).not.toHaveBeenCalled()
    expect(closeChild).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('keydown', windowEsc)
    await act(async () => { windowModal.close() })
  }
  await renderMenus(true, false)
  const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  host.querySelector('button')!.dispatchEvent(esc)
  expect(esc.defaultPrevented).toBe(true)
  expect(closeParent).toHaveBeenCalledOnce()
})
