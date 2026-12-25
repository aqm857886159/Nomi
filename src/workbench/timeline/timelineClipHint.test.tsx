// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../design/tooltip'
import { ClipHint } from './TimelineClipLayers'

// 片段和字幕的悬停提示：停上去会弹；按下（左键右键都算）之后，指针没离开过就不再弹，不盖住右键菜单。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let clip: HTMLElement
const send = (type: string, button = 0) => act(() => { clip.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', button })) })
const wait = () => act(() => { vi.advanceTimersByTime(2000) })
const hint = () => document.querySelector('[role="tooltip"]')?.textContent ?? ''

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<TooltipProvider><ClipHint hint="镜 05"><div data-testid="clip" /></ClipHint></TooltipProvider>))
  clip = host.querySelector<HTMLElement>('[data-testid="clip"]')!
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('停上去就弹', () => {
  send('pointermove')
  wait()
  expect(hint()).toContain('镜 05')
})

it('刚停上去还没弹就按右键：菜单开着时不再弹', () => {
  send('pointermove')
  send('pointerdown', 2)
  wait()
  expect(hint()).toBe('')
})

it('已经弹出来的，按下就收；离开再回来照样弹', () => {
  send('pointermove')
  wait()
  send('pointerdown')
  wait()
  expect(hint()).toBe('')
  send('pointerout')
  send('pointermove')
  wait()
  expect(hint()).toContain('镜 05')
})
