// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import InlineParameterBar from './InlineParameterBar'

it('keeps the model wrap trigger, measures once per frame and cancels on teardown', async () => {
  const observers: Observer[] = []
  class Observer {
    targets = new Set<Element>()
    constructor(readonly notify: () => void) { observers.push(this) }
    observe(el: Element) { this.targets.add(el) }
    unobserve(el: Element) { this.targets.delete(el) }
    disconnect = vi.fn(() => this.targets.clear())
  }
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', Observer)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++id, cb); return id })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  const modelOptions = toCatalogModelOptions([{
    modelKey: 'seedance-2', vendorKey: 'apimart', labelZh: 'Seedance 2',
    kind: 'video', enabled: true, published: true, availability: { usable: true }, publishedModes: ['text_to_video'], createdAt: '', updatedAt: '',
  }])
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (trailing?: React.ReactNode) => act(async () => root.render(<MantineProvider env="test">
    <InlineParameterBar modelOptions={modelOptions} selectedModelOption={modelOptions[0]}
      modelCatalogStatus={{ status: 'ready', message: '' }} renderedControls={[]} archetype={null} meta={{}}
      summaryParts={[{ text: '16:9', dropRank: 0 }]} summaryStatic footer={{ trailing }}
      onModelChange={vi.fn()} onCatalogControlChange={vi.fn()} onParameterControlChange={vi.fn()} />
  </MantineProvider>))
  try {
    await render()
    const row = host.querySelector<HTMLElement>('[data-node-composer-footer]')!
    expect(row.classList.contains('flex-wrap')).toBe(true)
    expect(row.querySelector('[data-nomi-select-text]')?.classList.contains('[overflow-wrap:anywhere]')).toBe(true)
    const observer = observers.find(item => item.targets.has(row))!
    const measure = vi.spyOn(row, 'getBoundingClientRect')
    frames.clear()
    observer.notify()
    observer.notify()
    expect(measure).not.toHaveBeenCalled()
    expect(frames.size).toBe(1)
    const tick = frames.get(id)!
    frames.delete(id)
    await act(async () => tick(16))
    expect(measure).toHaveBeenCalledTimes(1)
    await render()
    expect(observer.disconnect).not.toHaveBeenCalled()
    expect(measure).toHaveBeenCalledTimes(1)
    await render(<span data-quantity>2</span>)
    expect(observer.targets.has(row.querySelector('[data-quantity]')!)).toBe(true)
    expect(observer.disconnect).not.toHaveBeenCalled()
    observer.notify()
    const pending = id
    expect(frames.has(pending)).toBe(true)
    await act(async () => root.render(null))
    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(frames.has(pending)).toBe(false)
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
