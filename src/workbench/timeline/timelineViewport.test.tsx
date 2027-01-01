// @vitest-environment jsdom
// 滚轮、缩放键、跟随播放头、双击字幕，以及「点过 Agent 面板之后单个字母不许动片子」。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { TooltipProvider } from '../../design/tooltip'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { PREVIEW_TEXT_EDIT_EVENT, takePreviewTextEdit } from '../preview/previewExportRequest'
import { installShortcutSurfaceTracker, resetShortcutSurfaceForTest } from '../shortcutSurface'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import { dispatchTimelineShortcut } from './timelineShortcuts'
import { useTimelineViewport } from './useTimelineViewport'
import TimelineTextTrack from './TimelineTextTrack'

const store = () => useWorkbenchStore.getState()
let zoomListeners: Array<(direction: -1 | 1) => void> = []
let roots: Root[] = []
let zoomers: Array<(scale: number) => void> = []

const put = (element: HTMLElement, values: Record<string, number>) => {
  for (const [name, value] of Object.entries(values)) Object.defineProperty(element, name, { value, writable: true, configurable: true })
}

function Panel({ full }: { full: boolean }) {
  const scroller = React.useRef<HTMLDivElement>(null)
  const content = React.useRef<HTMLDivElement>(null)
  const panel = React.useRef<HTMLElement>(null)
  zoomers.push(useTimelineViewport(scroller, content, panel, full))
  return <section ref={panel} data-shortcut-surface="timeline"><div ref={scroller}><div ref={content}><TooltipProvider><TimelineTextTrack /></TooltipProvider></div></div></section>
}

function mount(active: boolean, full = true): HTMLElement {
  const host = document.body.appendChild(document.createElement('div'))
  host.dataset.workspaceInputActive = String(active)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(<Panel full={full} />))
  return host
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  zoomListeners = []
  zoomers = []
  Object.assign(window, { nomiDesktop: { window: { onZoomShortcut: (cb: (direction: -1 | 1) => void) => { zoomListeners.push(cb); return () => {} } } } })
  installShortcutSurfaceTracker(window)
  const timeline = createDefaultTimeline()
  timeline.scale = 1
  timeline.textClips = [{ id: 't1', text: '字幕', style: 'caption', startFrame: 0, endFrame: 3600 }]
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], timelinePlayheadFrame: 0 })
})
afterEach(() => {
  roots.forEach((root) => act(() => root.unmount()))
  roots = []
  document.body.innerHTML = ''
  Reflect.deleteProperty(window, 'nomiDesktop')
  resetShortcutSurfaceForTest()
})

const scrollerOf = (host: HTMLElement) => host.querySelector<HTMLElement>('section > div')!
const wheel = (target: HTMLElement, init: WheelEventInit) => {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
  act(() => { target.dispatchEvent(event) })
  return event
}

describe('timeline viewport', () => {
  it('⌘ + wheel keeps the frame under the pointer where it is', () => {
    const scroller = scrollerOf(mount(true))
    put(scroller, { scrollLeft: 0 })
    expect(wheel(scroller, { deltaY: -100, ctrlKey: true, clientX: 100 }).defaultPrevented).toBe(true)
    expect(store().timeline.scale).toBeCloseTo(1.24)
    expect(scroller.scrollLeft).toBeCloseTo(24)
  })

  it('zoom keys and buttons keep the playhead where it is on screen', () => {
    // 两分钟的片子，播放头在 1:00，画面里露出 600px，播放头在屏幕 300px 处。
    const scroller = scrollerOf(mount(true))
    put(scroller, { scrollLeft: 1500, clientWidth: 600 })
    const content = scroller.firstElementChild as HTMLElement
    content.getBoundingClientRect = () => ({ left: -scroller.scrollLeft }) as DOMRect
    act(() => { store().setTimelinePlayhead(1800) })
    const onScreen = () => 1800 * store().timeline.scale - scroller.scrollLeft
    for (let press = 0; press < 3; press += 1) act(() => zoomListeners.forEach((listener) => listener(1)))
    expect(store().timeline.scale).toBeCloseTo(1.953)
    expect(store().timelinePlayheadFrame).toBe(1800)
    expect(Math.abs(onScreen() - 300)).toBeLessThanOrEqual(1)
    act(() => zoomers[zoomers.length - 1](1))
    expect(Math.abs(onScreen() - 300)).toBeLessThanOrEqual(1)
    // 播放头本来不在视野里：缩放后滚到它那里。
    scroller.scrollLeft = 0
    act(() => zoomers[zoomers.length - 1](2))
    expect(onScreen()).toBeCloseTo(300)
  })

  it('a plain wheel scrolls sideways only when there is nothing to scroll down', () => {
    const scroller = scrollerOf(mount(true))
    put(scroller, { scrollLeft: 0, scrollHeight: 100, clientHeight: 100 })
    wheel(scroller, { deltaY: 40 })
    expect(scroller.scrollLeft).toBe(40)
    put(scroller, { scrollHeight: 300 })
    expect(wheel(scroller, { deltaY: 40 }).defaultPrevented).toBe(false)
    expect(scroller.scrollLeft).toBe(40)
  })

  it('turns the page when the playhead leaves the visible range', () => {
    const scroller = scrollerOf(mount(true))
    put(scroller, { scrollLeft: 0, clientWidth: 300 })
    act(() => { store().setTimelinePlayhead(500) })
    expect(scroller.scrollLeft).toBe(492)
    const content = scroller.firstElementChild as HTMLElement
    content.getBoundingClientRect = () => ({ left: -scroller.scrollLeft }) as DOMRect
    act(() => { store().setTimelinePlayhead(4000) })
    expect(store().timelinePlayheadFrame).toBe(3600)
    expect(scroller.scrollLeft).toBe(3592)
  })

  it('the system zoom keys move only the visible panel', () => {
    mount(true)
    mount(false)
    act(() => zoomListeners.forEach((listener) => listener(1)))
    expect(store().timeline.scale).toBeCloseTo(1.25)
  })

  it('on the canvas page the zoom keys wait until the timeline was pressed', () => {
    const scroller = scrollerOf(mount(true, false))
    act(() => zoomListeners.forEach((listener) => listener(1)))
    expect(store().timeline.scale).toBe(1)
    act(() => { scroller.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
    act(() => zoomListeners.forEach((listener) => listener(1)))
    expect(store().timeline.scale).toBeCloseTo(1.25)
  })

  it('double-clicking a caption asks the preview to edit it', () => {
    const host = mount(true)
    const asked: Array<{ id: string; draft?: string } | null> = []
    const listen = () => { asked.push(takePreviewTextEdit()) }
    window.addEventListener(PREVIEW_TEXT_EDIT_EVENT, listen)
    act(() => { host.querySelector('[data-text-clip-id="t1"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
    window.removeEventListener(PREVIEW_TEXT_EDIT_EVENT, listen)
    expect(asked).toEqual([{ id: 't1' }])
  })
})

describe('single letters need the last press to be in the editing area', () => {
  const press = (element: Element) => element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  const type = (key: string, surface: Element, target: Element = document.body) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    Object.defineProperty(event, 'target', { value: target })
    const done: string[] = []
    dispatchTimelineShortcut(event, { hasSelection: true, hasPrimaryClip: true, splitMode: false, hasPlayer: true }, (action) => { done.push(action.type) }, surface)
    return { done, prevented: event.defaultPrevented }
  }

  it('Q W B S after clicking an Agent reply leave the film alone, and work again after pressing the timeline', () => {
    const host = mount(true)
    const surface = host.querySelector('section')!
    const reply = document.body.appendChild(document.createElement('p'))
    press(reply)
    expect(['q', 'w', 'b', 's'].flatMap((key) => type(key, surface).done)).toEqual([])
    press(surface)
    expect(['q', 'w', 'b', 's'].flatMap((key) => type(key, surface).done)).toHaveLength(4)
  })

  it('space plays, even right after clicking a button with the mouse', () => {
    const host = mount(true)
    const button = host.querySelector('section')!.appendChild(document.createElement('button'))
    act(() => { button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
    expect(type(' ', host.querySelector('section')!, button)).toEqual({ done: ['toggle-playback'], prevented: true })
  })

  it('space typed into a field stays a space', () => {
    const host = mount(true)
    const field = document.body.appendChild(document.createElement('input'))
    expect(type(' ', host.querySelector('section')!, field)).toEqual({ done: [], prevented: false })
  })
})
