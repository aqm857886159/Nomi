import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { openModalInputLayer } from '../design/modalInputLayer'
import { registerTimelineHistoryShortcut, dispatchTimelineShortcut } from './timeline/timelineShortcuts'
import { dispatchHistoryShortcut, installShortcutSurfaceTracker, pressedInEditingArea, resetShortcutSurfaceForTest, shortcutSurfaceMayHandle } from './shortcutSurface'

type FakeSurface = {
  name: string
  offsetParent: object | null
  isConnected: boolean
  active: boolean
  closest(selector: string): FakeSurface | null
  contains(node: unknown): boolean
}

function surface(name: string, shown = true): FakeSurface {
  const value: FakeSurface = {
    name,
    offsetParent: shown ? {} : null,
    isConnected: true,
    active: shown,
    closest: (selector) => selector.includes('="false"') ? (value.active ? null : value) : value,
    contains: (node) => node === value,
  }
  return value
}

/** 一次真的 pointerdown（捕获期），目标落在某一面里（或哪一面都不是）。 */
function pointerDownIn(target: EventTarget, owner: FakeSurface | null): void {
  const event = new Event('pointerdown')
  Object.defineProperty(event, 'target', {
    value: {
      closest: (selector: string) => (selector === '[data-shortcut-surface]' ? owner : null),
      parentElement: owner,
    },
  })
  target.dispatchEvent(event)
}

function deleteKey(): KeyboardEvent {
  const event = new Event('keydown', { cancelable: true })
  Object.defineProperties(event, {
    key: { value: 'Delete' }, code: { value: 'Delete' }, metaKey: { value: false }, ctrlKey: { value: false }, shiftKey: { value: false }, altKey: { value: false },
    target: { value: { closest: () => null } },
  })
  return event as KeyboardEvent
}

function modZ(): KeyboardEvent {
  const event = new Event('keydown', { cancelable: true })
  Object.defineProperties(event, {
    key: { value: 'z' }, metaKey: { value: true }, ctrlKey: { value: false }, shiftKey: { value: false },
    target: { value: { closest: () => null } },
  })
  return event as KeyboardEvent
}

const CONTEXT = { hasSelection: false, hasPrimaryClip: false, splitMode: false, hasPlayer: true }

afterEach(() => resetShortcutSurfaceForTest())

// 单测跑在 node 环境：时间轴的「在输入框里就不认领」判据要用到 HTMLElement，给一个空类即可（假目标都不是它的实例）。
const hadHTMLElement = 'HTMLElement' in globalThis
beforeAll(() => { if (!hadHTMLElement) (globalThis as { HTMLElement?: unknown }).HTMLElement = class {} })
afterAll(() => { if (!hadHTMLElement) delete (globalThis as { HTMLElement?: unknown }).HTMLElement })

describe('shortcut surface ownership', () => {
  it('reported case: after the user clicks the canvas, an expanded timeline no longer swallows ⌘Z', () => {
    const eventWindow = new EventTarget()
    installShortcutSurfaceTracker(eventWindow as Window)
    const canvas = surface('canvas')
    const timeline = surface('timeline')
    pointerDownIn(eventWindow, canvas)

    const onAction = vi.fn()
    const event = modZ()
    expect(dispatchTimelineShortcut(event, CONTEXT, onAction, timeline as unknown as Element)).toBe(false)
    expect(onAction).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
    expect(shortcutSurfaceMayHandle(canvas as unknown as Element)).toBe(true)
  })

  it('the surface the pointer last landed in owns shortcuts; the other visible surface yields', () => {
    const eventWindow = new EventTarget()
    installShortcutSurfaceTracker(eventWindow as Window)
    const canvas = surface('canvas') as unknown as Element
    const timeline = surface('timeline') as unknown as Element
    pointerDownIn(eventWindow, timeline as unknown as FakeSurface)
    expect(shortcutSurfaceMayHandle(timeline)).toBe(true)
    expect(shortcutSurfaceMayHandle(canvas)).toBe(false)
    // 落在两面之外（Agent 面板、顶栏）不改归属。
    pointerDownIn(eventWindow, null)
    expect(shortcutSurfaceMayHandle(canvas)).toBe(false)
    pointerDownIn(eventWindow, canvas as unknown as FakeSurface)
    expect(shortcutSurfaceMayHandle(canvas)).toBe(true)
    expect(shortcutSurfaceMayHandle(timeline)).toBe(false)
  })

  it('a hidden surface (keep-alive, display:none) never claims a shortcut, even if it was clicked last', () => {
    const eventWindow = new EventTarget()
    installShortcutSurfaceTracker(eventWindow as Window)
    const hiddenTimeline = surface('timeline', false)
    const canvas = surface('canvas')
    pointerDownIn(eventWindow, hiddenTimeline)
    expect(shortcutSurfaceMayHandle(hiddenTimeline as unknown as Element)).toBe(false)
    // 上一次按下的那一面已经看不见了：不再挡住看得见的那一面。
    expect(shortcutSurfaceMayHandle(canvas as unknown as Element)).toBe(true)
    const onAction = vi.fn()
    expect(dispatchTimelineShortcut(modZ(), CONTEXT, onAction, hiddenTimeline as unknown as Element)).toBe(false)
    expect(onAction).not.toHaveBeenCalled()
  })

  it('a click in the generation list makes the still-visible timeline yield', () => {
    const eventWindow = new EventTarget()
    installShortcutSurfaceTracker(eventWindow as Window)
    const list = surface('generation-list')
    const timeline = surface('timeline')
    pointerDownIn(eventWindow, list)
    expect(shortcutSurfaceMayHandle(timeline as unknown as Element)).toBe(false)
    expect(shortcutSurfaceMayHandle(list as unknown as Element)).toBe(true)
  })

  it('before any pointer lands in a surface, each visible surface keeps its previous behaviour', () => {
    const timeline = surface('timeline') as unknown as Element
    const onAction = vi.fn()
    vi.stubGlobal('window', new EventTarget())
    const unregister = registerTimelineHistoryShortcut(() => timeline, onAction, vi.fn())
    expect(dispatchHistoryShortcut(modZ())).toBe(true)
    expect(onAction).toHaveBeenCalledOnce()
    unregister()
    vi.unstubAllGlobals()
    expect(shortcutSurfaceMayHandle(null)).toBe(false)
  })

  it('clicking inside a full-window modal does not clear timeline editing-area ownership after close', () => {
    vi.stubGlobal('document', { documentElement: { contains: () => false }, querySelector: () => null, addEventListener: () => undefined, removeEventListener: () => undefined })
    try {
      const eventWindow = new EventTarget()
      installShortcutSurfaceTracker(eventWindow as Window)
      const timeline = surface('timeline')
      pointerDownIn(eventWindow, timeline)
      expect(pressedInEditingArea(timeline as unknown as Element)).toBe(true)

      const modal = openModalInputLayer(null)
      pointerDownIn(eventWindow, null)
      modal.close()

      expect(pressedInEditingArea(timeline as unknown as Element)).toBe(true)
      const onAction = vi.fn()
      expect(dispatchTimelineShortcut(deleteKey(), { ...CONTEXT, hasSelection: true }, onAction, timeline as unknown as Element)).toBe(true)
      expect(onAction).toHaveBeenCalledWith({ type: 'remove-selection' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a regional modal ignores clicks inside its covered region, while clicks on an uncovered timeline still claim it', () => {
    vi.stubGlobal('document', { documentElement: { contains: () => false }, querySelector: () => null, addEventListener: () => undefined, removeEventListener: () => undefined })
    try {
      const eventWindow = new EventTarget()
      installShortcutSurfaceTracker(eventWindow as Window)
      const canvas = surface('canvas')
      const timeline = surface('timeline')
      pointerDownIn(eventWindow, timeline)
      expect(pressedInEditingArea(timeline as unknown as Element)).toBe(true)

      const lightbox = openModalInputLayer(canvas as unknown as Element)
      // 点在灯箱盖住的画布区域内：不抢走原本的时间轴编辑区归属。
      const insideCanvas = new Event('pointerdown')
      Object.defineProperty(insideCanvas, 'target', {
        value: { closest: (selector: string) => (selector === '[data-shortcut-surface]' ? canvas : null), parentElement: canvas },
      })
      const canvasAsElement = canvas as unknown as Element
      canvas.contains = (node) => node === canvas || node === insideCanvas.target
      eventWindow.dispatchEvent(insideCanvas)
      expect(pressedInEditingArea(timeline as unknown as Element)).toBe(true)
      expect(pressedInEditingArea(canvasAsElement)).toBe(false)

      // 先把最后按下移出时间轴，再在灯箱开着时点露着的时间轴：露着的那一面照常接管。
      lightbox.close()
      pointerDownIn(eventWindow, null)
      expect(pressedInEditingArea(timeline as unknown as Element)).toBe(false)
      const lightbox2 = openModalInputLayer(canvasAsElement)
      pointerDownIn(eventWindow, timeline)
      expect(pressedInEditingArea(timeline as unknown as Element)).toBe(true)
      lightbox2.close()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
