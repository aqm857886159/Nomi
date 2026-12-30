// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { BOTTOM_DOCK_ATTR, collectCanvasOverlayRects, observeBottomDockClearance } from './workspaceBottomDocks'

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function fixture(rowBottom: number, initialTop?: number) {
  const scroll = document.createElement('div')
  const row = document.createElement('div')
  const bar = document.createElement('div')
  bar.setAttribute(BOTTOM_DOCK_ATTR, 'true')
  scroll.append(row, bar)
  document.body.append(scroll)
  const viewport = new DOMRect(20, 100, 660, 559)
  const gap = 16
  const inset = 24
  let height = initialTop === undefined ? 42 : viewport.bottom - inset - initialTop
  scroll.style.rowGap = `${gap}px`
  scroll.getBoundingClientRect = () => viewport
  row.getBoundingClientRect = () => new DOMRect(viewport.left, viewport.top - scroll.scrollTop, viewport.width, rowBottom - viewport.top)
  bar.getBoundingClientRect = () => new DOMRect(viewport.left, viewport.bottom - inset - height, viewport.width, height)
  const observe = vi.fn()
  const disconnect = vi.fn()
  let notify: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { notify = callback }
    observe = observe
    disconnect = disconnect
  })
  return {
    scroll, row, bar, observe, disconnect, gap, inset,
    resize(next: number) { height = next; notify() },
  }
}

it.each([536, 535.5])('reveals the selected row ending at %s above the live dock, including fractional overlap', bottom => {
  const { scroll, row, bar, gap, inset, observe, disconnect } = fixture(bottom, 529)
  const original = '1rem'
  scroll.style.scrollPaddingBottom = original
  const release = observeBottomDockClearance(scroll, row)
  expect(observe).toHaveBeenCalledWith(bar, { box: 'border-box' })
  expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.getBoundingClientRect().top - gap)
  expect(scroll.scrollTop).toBe(Math.ceil(bottom - 529 + gap))
  expect(scroll.style.scrollPaddingBottom).toBe(`${bar.getBoundingClientRect().height + inset + gap}px`)
  release()
  expect(disconnect).toHaveBeenCalledOnce()
  expect(scroll.style.scrollPaddingBottom).toBe(original)
})

it('updates for wrapping and shrinking without moving a clear row or retaining a previous reserve', () => {
  const { scroll, row, bar, resize, gap, inset } = fixture(540)
  const release = observeBottomDockClearance(scroll, row)
  const single = bar.getBoundingClientRect().height
  expect(scroll.scrollTop).toBe(0)
  resize(single * 2)
  expect(scroll.style.scrollPaddingBottom).toBe(`${single * 2 + inset + gap}px`)
  expect(row.getBoundingClientRect().bottom).toBe(bar.getBoundingClientRect().top - gap)
  const offset = scroll.scrollTop
  resize(single)
  expect(scroll.style.scrollPaddingBottom).toBe(`${single + inset + gap}px`)
  expect(scroll.scrollTop).toBe(offset)
  release()
})

it('ignores one-way avoiders and docks outside the scroll surface', () => {
  const { scroll, row, bar } = fixture(620)
  bar.setAttribute('data-bottom-dock-avoids', 'true')
  const outside = bar.cloneNode() as HTMLElement
  outside.removeAttribute('data-bottom-dock-avoids')
  outside.getBoundingClientRect = bar.getBoundingClientRect
  document.body.append(outside)
  const original = scroll.style.scrollPaddingBottom
  const release = observeBottomDockClearance(scroll, row)
  expect(scroll.scrollTop).toBe(0)
  expect(scroll.style.scrollPaddingBottom).toBe(original)
  release()
})

// nomi-collab#305：700 宽的列表单镜页，右下角收起的助手压住了发送那颗按钮的一半。
it('keeps the shot editor clear of a corner dock as it grows, and leaves it alone when they do not cross', () => {
  const { scroll, row, bar, gap, resize } = fixture(540)
  let editor = { left: 60, right: 640, bottom: 640 }
  row.getBoundingClientRect = () => new DOMRect(editor.left, 300 - scroll.scrollTop, editor.right - editor.left, editor.bottom - 300)
  bar.getBoundingClientRect = () => new DOMRect(588, 559, 80, 100)
  const release = observeBottomDockClearance(scroll, row)
  expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(559 - gap)
  editor = { ...editor, bottom: 690 }
  resize(100)
  expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(559 - gap)
  release()

  scroll.scrollTop = 0
  editor = { left: 60, right: 560, bottom: 640 }
  observeBottomDockClearance(scroll, row)()
  expect(scroll.scrollTop).toBe(0)
})

it('does not make room for a dock nobody can see', () => {
  const { scroll, row, bar } = fixture(640, 529)
  bar.checkVisibility = () => false
  observeBottomDockClearance(scroll, row)()
  expect(scroll.scrollTop).toBe(0)
})

it('新建前量空画布的双行工具条，只给插入位置附上同排常驻条的上沿', () => {
  const row = document.createElement('div')
  row.dataset.canvasBottomRow = 'true'
  const nav = document.createElement('div')
  nav.dataset.board = 'u2.canvas.view-nav'
  const add = document.createElement('div')
  add.setAttribute(BOTTOM_DOCK_ATTR, 'true')
  add.dataset.emptyCanvasTasks = 'true'
  row.append(nav, add)
  document.body.append(row)
  const origin = { top: 44, left: 60 }
  add.getBoundingClientRect = () => new DOMRect(580, 846, 340, 54)
  nav.getBoundingClientRect = () => new DOMRect(76, 860, 240, 40)
  const current = { left: 520, top: 802, right: 860, bottom: 856 }
  expect(collectCanvasOverlayRects(row, origin)).toEqual([current])
  const insertion = () => collectCanvasOverlayRects(row, origin, { forInsertion: true })
  expect(insertion()).toEqual([{ ...current, afterInsertTop: 816 }])
  nav.remove()
  expect(insertion()).toEqual([current])
})
