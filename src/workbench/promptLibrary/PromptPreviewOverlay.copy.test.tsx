// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { exitDurationMs, NOMI_DURATION_MS } from '../../design/motion'
import type { LibraryPrompt } from '../api/promptLibraryApi'
import { PromptPreviewOverlay } from './PromptPreviewOverlay'

// UXC-030：复制失败不再显示「已复制」，改为就地说明；复制成功才出「已复制」且不出失败说明。
const prompt = { id: 'p1', title: 't', prompt: 'hello prompt', promptType: 'image', origin: 'builtin', tags: [] } as unknown as LibraryPrompt

describe('PromptPreviewOverlay', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const mount = async (writeText: ((text: string) => Promise<void>) | undefined, onClose = vi.fn()): Promise<HTMLButtonElement> => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: writeText ? { writeText } : undefined })
    await act(async () => root.render(<MantineProvider><PromptPreviewOverlay prompt={prompt} originRect={new DOMRect(0, 0, 10, 10)} onClose={onClose} onAddToCanvas={() => undefined} /></MantineProvider>))
    return document.querySelector('[data-prompt-detail-copy]') as HTMLButtonElement
  }
  const click = async (button: HTMLButtonElement): Promise<void> => {
    await act(async () => { button.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    Element.prototype.animate = (() => ({ finished: Promise.resolve(), cancel() {}, onfinish: null })) as unknown as typeof Element.prototype.animate
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const escape = () => act(() => {
    document.querySelector<HTMLButtonElement>('[data-prompt-detail-close]')!.focus()
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })
  const add = () => act(() => { document.querySelector<HTMLButtonElement>('[data-prompt-detail-add]')!.click() })

  it('skips both entry and exit when reduced motion is enabled', async () => {
    vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), {
      matches: query === '(prefers-reduced-motion: reduce)',
    }))
    const onClose = vi.fn()
    await mount(undefined, onClose)
    expect(document.querySelector<HTMLElement>('[data-prompt-preview]')!.style.transform).toBe('')
    escape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('finishes entry and closes once after the sent confirmation', async () => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    await mount(undefined, onClose)
    const box = document.querySelector<HTMLElement>('[data-prompt-preview]')!
    act(() => { vi.advanceTimersToNextFrame() })
    expect(box.style.opacity).toBe('1')
    add()
    act(() => { vi.advanceTimersByTime(950) })
    expect(box.style.opacity).toBe('0')
    expect(onClose).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(exitDurationMs(NOMI_DURATION_MS.spatial)) })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Escape interrupts the pending entry frame and closes once even after Add', async () => {
    vi.useFakeTimers()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 50, 100, 100))
    const onClose = vi.fn()
    await mount(undefined, onClose)
    const box = document.querySelector<HTMLElement>('[data-prompt-preview]')!
    expect(box.style.opacity).toBe('0.4')
    add()
    escape()
    escape()
    act(() => { vi.advanceTimersToNextFrame() })
    expect(box.style.opacity).toBe('0')
    expect(box.style.transform).toBe('translate(-50px, -50px) scale(0.1)')
    expect(onClose).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(exitDurationMs(NOMI_DURATION_MS.spatial)) })
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => { vi.runAllTimers() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each(['auto-close', 'exit'])('cancels pending %s on unmount', async (phase) => {
    vi.useFakeTimers()
    const onClose = vi.fn()
    await mount(undefined, onClose)
    if (phase === 'auto-close') add()
    else escape()
    act(() => root.render(null))
    act(() => { vi.runAllTimers() })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('剪贴板写入被拒：不显示「已复制」，就地出失败说明', async () => {
    const button = await mount(async () => { throw new Error('denied') })
    await click(button)
    expect(button.getAttribute('aria-label')).not.toBe(i18n.t('libraries.prompt.preview.copied'))
    expect(document.querySelector('[data-prompt-detail-copy-error]')?.textContent).toBe(i18n.t('libraries.prompt.preview.copyFailed'))
  })

  it('没有剪贴板能力：同样说失败', async () => {
    const button = await mount(undefined)
    await click(button)
    expect(document.querySelector('[data-prompt-detail-copy-error]')).not.toBeNull()
  })

  it('复制成功：显示「已复制」，不出失败说明', async () => {
    const writeText = vi.fn(async () => undefined)
    const button = await mount(writeText)
    await click(button)
    expect(writeText).toHaveBeenCalledWith('hello prompt')
    expect(button.getAttribute('aria-label')).toBe(i18n.t('libraries.prompt.preview.copied'))
    expect(document.querySelector('[data-prompt-detail-copy-error]')).toBeNull()
  })
})
