// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import {
  BOTTOM_DOCK_ATTR,
  PEER_DOCK_BOTTOM_VAR,
  collectBottomDockRects,
  observeBottomDockClearance,
  observePeerDockBottomOffset,
  resolveCornerSafeAreaInsets,
  resolvePeerDockBottomOffset,
} from './workspaceBottomDocks'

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

it('measures corner safe-area insets for generation/non-generation capsules and zeros hidden overlays', () => {
  expect(resolveCornerSafeAreaInsets({ right: 1280, bottom: 720 }, null)).toEqual({ bottom: 0, right: 0 })
  expect(resolveCornerSafeAreaInsets({ right: 1280, bottom: 720 }, { left: 1228, top: 668, width: 0, height: 36 })).toEqual({ bottom: 0, right: 0 })
  // generation: right-4 bottom-4 (16px) + 36×36 capsule = 52px
  expect(resolveCornerSafeAreaInsets({ right: 1280, bottom: 720 }, { left: 1228, top: 668, width: 36, height: 36 })).toEqual({ bottom: 52, right: 52 })
  // non-generation: right-5 bottom-5 (20px) + 36×36 capsule = 56px
  expect(resolveCornerSafeAreaInsets({ right: 1280, bottom: 720 }, { left: 1224, top: 664, width: 36, height: 36 })).toEqual({ bottom: 56, right: 56 })
  // overlay past layer edge clamps to 0
  expect(resolveCornerSafeAreaInsets({ right: 1280, bottom: 720 }, { left: 1300, top: 740, width: 36, height: 36 })).toEqual({ bottom: 0, right: 0 })
})

it('computes peer dock bottom offset only when horizontally overlapping another dock', () => {
  const liftedToolbar = { left: 146, top: 620, right: 486, bottom: 660 } // 720px tall, lifted 60..100px from bottom
  // 248px live mini-preview at right-3 of 632px stage: x = 372..620 overlaps 146..486 -> lift to 112px
  expect(resolvePeerDockBottomOffset({
    parentHeight: 720,
    span: { left: 372, right: 620 },
    docks: [liftedToolbar],
    clearance: 12,
  })).toBe(112)
  // 108px collapsed pill at right-3 of 632px stage: x = 512..620 misses 146..486 -> 0px
  expect(resolvePeerDockBottomOffset({
    parentHeight: 720,
    span: { left: 512, right: 620 },
    docks: [liftedToolbar],
    clearance: 12,
  })).toBe(0)
  // ultra-narrow 520px stage: toolbar 80..420, pill 400..508 overlaps -> lift to 112px
  expect(resolvePeerDockBottomOffset({
    parentHeight: 720,
    span: { left: 400, right: 508 },
    docks: [{ left: 80, top: 620, right: 420, bottom: 660 }],
    clearance: 12,
  })).toBe(112)
})

it('excludes inert and visibility:hidden docks and updates peer offset reactively without self-mutation loops', async () => {
  const scope = document.createElement('div')
  scope.className = 'workbench-generation'
  const canvasWrap = document.createElement('div')
  const toolbar = document.createElement('div')
  toolbar.setAttribute(BOTTOM_DOCK_ATTR, 'true')
  toolbar.className = 'bottom-4'
  const mini = document.createElement('div')
  mini.setAttribute(BOTTOM_DOCK_ATTR, 'true')
  mini.setAttribute('data-bottom-dock-avoids', 'true')
  canvasWrap.append(toolbar)
  scope.append(canvasWrap, mini)
  document.body.append(scope)

  let toolbarTop = 664
  scope.getBoundingClientRect = () => new DOMRect(0, 0, 632, 720)
  toolbar.getBoundingClientRect = () => new DOMRect(146, toolbarTop, 340, 40)
  mini.getBoundingClientRect = () => new DOMRect(372, 500, 248, 156)

  expect(collectBottomDockRects(mini, { left: 0, top: 0 }, mini, { skipAvoiders: true })).toHaveLength(1)

  const setPropertySpy = vi.spyOn(mini.style, 'setProperty')
  const release = observePeerDockBottomOffset(mini, 12)
  // initial unlifted toolbar: 664 - 12 = 652 -> 720 - 652 = 68px
  expect(mini.style.getPropertyValue(PEER_DOCK_BOTTOM_VAR)).toBe('68px')
  expect(setPropertySpy).toHaveBeenCalledTimes(1)

  // mutating dock's own style does NOT re-trigger measure
  mini.style.opacity = '0.9'
  await Promise.resolve()
  expect(setPropertySpy).toHaveBeenCalledTimes(1)

  // peer dock class flip (bottom-4 -> bottom-[60px]) re-measures reactively
  toolbarTop = 620
  toolbar.className = 'bottom-[60px]'
  await Promise.resolve()
  expect(mini.style.getPropertyValue(PEER_DOCK_BOTTOM_VAR)).toBe('112px')
  expect(setPropertySpy).toHaveBeenCalledTimes(2)

  // inert toggle clears peer dock
  canvasWrap.setAttribute('inert', '')
  await Promise.resolve()
  expect(collectBottomDockRects(mini, { left: 0, top: 0 }, mini, { skipAvoiders: true })).toHaveLength(0)
  expect(mini.style.getPropertyValue(PEER_DOCK_BOTTOM_VAR)).toBe('0px')

  canvasWrap.removeAttribute('inert')
  toolbar.style.visibility = 'hidden'
  await Promise.resolve()
  expect(collectBottomDockRects(mini, { left: 0, top: 0 }, mini, { skipAvoiders: true })).toHaveLength(0)
  expect(mini.style.getPropertyValue(PEER_DOCK_BOTTOM_VAR)).toBe('0px')

  // collapsed Nomi capsule is owned solely by --nomi-shell-safe-bottom, never double-counted here
  toolbar.style.visibility = 'visible'
  const capsule = document.createElement('button')
  capsule.setAttribute(BOTTOM_DOCK_ATTR, 'true')
  capsule.setAttribute('data-shell-agent-collapsed-capsule', '')
  capsule.getBoundingClientRect = () => new DOMRect(580, 668, 36, 36)
  scope.append(capsule)
  await Promise.resolve()
  expect(mini.style.getPropertyValue(PEER_DOCK_BOTTOM_VAR)).toBe('112px')

  // removing peer toolbar resets peer offset to 0px immediately even while capsule remains mounted
  toolbar.remove()
  await Promise.resolve()
  expect(mini.style.getPropertyValue(PEER_DOCK_BOTTOM_VAR)).toBe('0px')

  release()
  expect(mini.style.getPropertyValue(PEER_DOCK_BOTTOM_VAR)).toBe('')
})
