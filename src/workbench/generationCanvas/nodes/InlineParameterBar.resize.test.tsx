// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import InlineParameterBar from './InlineParameterBar'

function setupBar(withMode = false) {
  const observers: Observer[] = []
  class Observer {
    targets = new Set<Element>()
    constructor(readonly notify: (entries?: unknown[]) => void) { observers.push(this) }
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
  document.body.append(host)
  const root = createRoot(host)
  const bar = (
    trailing?: React.ReactNode,
    hostDensity?: string,
    singleLine?: boolean,
    send?: React.ComponentProps<typeof InlineParameterBar>['footer'] extends infer F ? F extends { send?: infer S } ? S : never : never,
  ) => <MantineProvider env="test">
    <InlineParameterBar modelOptions={modelOptions} selectedModelOption={modelOptions[0]}
      modelCatalogStatus={{ status: 'ready', message: '' }} renderedControls={[]} archetype={null} meta={{}}
      modeMenu={withMode ? {
        value: 'ref', ariaLabel: 'mode', heading: 'mode', onChange: vi.fn(),
        options: [{ value: 'ref', label: 'Ref', glyph: <i /> }],
      } : undefined}
      summaryParts={[{ text: '16:9', dropRank: 1 }, { text: 'HD', dropRank: 0 }]} summaryStatic footer={{ trailing, hostDensity, singleLine, send }}
      onModelChange={vi.fn()} onCatalogControlChange={vi.fn()} onParameterControlChange={vi.fn()} />
  </MantineProvider>
  const render = (
    trailing?: React.ReactNode,
    singleLine?: boolean,
    send?: React.ComponentProps<typeof InlineParameterBar>['footer'] extends infer F ? F extends { send?: infer S } ? S : never : never,
  ) => act(async () => root.render(bar(trailing, undefined, singleLine, send)))
  const cleanup = async () => {
    await act(async () => root.unmount())
    host.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
  return { host, root, bar, render, frames, observers, lastId: () => id, cleanup }
}

it('keeps the model wrap trigger, measures once per frame and cancels on teardown', async () => {
  const { host, root, render, frames, observers, lastId, cleanup } = setupBar()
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
    const tick = frames.get(lastId())!
    frames.delete(lastId())
    await act(async () => tick(16))
    expect(measure).toHaveBeenCalledTimes(1)
    // 行宽变了：不等下一帧，当场量（否则钮按旧宽度画一拍）。
    await act(async () => observer.notify([{ target: row, contentRect: { width: 342 } }]))
    expect(measure).toHaveBeenCalledTimes(2)
    expect(frames.size).toBe(0)
    await render()
    expect(observer.disconnect).not.toHaveBeenCalled()
    expect(measure).toHaveBeenCalledTimes(2)
    await render(<span data-quantity>2</span>)
    expect(observer.targets.has(row.querySelector('[data-quantity]')!)).toBe(true)
    expect(observer.disconnect).not.toHaveBeenCalled()
    observer.notify()
    const pending = lastId()
    expect(frames.has(pending)).toBe(true)
    await act(async () => root.render(null))
    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(frames.has(pending)).toBe(false)
  } finally {
    await cleanup()
  }
})

it('fits the new column in the parent layout commit before the first resize notification', async () => {
  const { host, root, bar, cleanup } = setupBar()
  try {
    const widths: number[] = []
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const width = this.hasAttribute('data-node-composer-footer') ? parseFloat(this.style.width)
        : this.hasAttribute('data-yield-item') ? 75 : 0
      if (this.hasAttribute('data-node-composer-footer')) widths.push(width)
      return new DOMRect(0, 0, width, 28)
    })
    function Host() {
      const [density, setDensity] = React.useState('wide')
      React.useLayoutEffect(() => { setDensity('narrow') }, [])
      return bar(<span ref={el => {
        const row = el?.closest<HTMLElement>('[data-node-composer-footer]')
        if (row) row.style.width = density === 'wide' ? '140px' : '180px'
      }} />, density)
    }
    await act(async () => root.render(<Host />))
    const row = host.querySelector<HTMLElement>('[data-node-composer-footer]')!
    expect(widths[0]).toBe(140)
    expect(widths.at(-1)).toBe(180)
    expect(row.hasAttribute('data-node-composer-footer-wrapped')).toBe(false)
  } finally {
    await cleanup()
  }
})

it.each([false, true])('settles at the wrap boundary with a remounted mode trigger = %s', async (withMode) => {
  const { host, render, frames, observers, lastId, cleanup } = setupBar(withMode)
  try {
    await render()
    const row = host.querySelector<HTMLElement>('[data-node-composer-footer]')!
    const observer = observers.find(item => item.targets.has(row))!
    const summary = row.querySelector<HTMLElement>('[data-parameter-summary]')!
    const identity = row.querySelector('[data-yield-item]')
    const mode = () => row.querySelector<HTMLElement>('button[aria-label="mode"]')
    // 模型与组间距共 100，摘要外框 22。短档共 142，长档实字比尺子窄 2px。
    // 方式展开 74，图标 34。切到图标后旧按钮脱离 DOM，丢掉两道 4px 的缝。
    const widthOf = (el: HTMLElement) => {
      const short = el.textContent === '16:9'
      if (el === row) return parseFloat(row.style.width)
      if (el === identity) return 100 + (withMode ? mode()?.querySelector('[data-nomi-select-text]') ? 74 : 34 : 0)
      if (el === summary) return 22 + (short ? 20 : 58)
      if (el.parentElement === summary) return short ? 20 : 58
      if (el.textContent === 'Ref' && (el.isConnected || el.getRootNode() instanceof ShadowRoot)) return 20
      if (el.getRootNode() instanceof ShadowRoot) return short ? 20 : el.textContent === '16:9 · HD' ? 60 : 0
      return 0
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, 0, widthOf(this), 28)
    })
    const sample = async (width: number) => {
      row.style.width = width + 'px'
      const states = []
      for (let i = 0; i < 4; i++) {
        const button = mode()
        if (button) button.style.columnGap = '4px'
        observer.notify()
        const tick = frames.get(lastId())!
        frames.delete(lastId())
        await act(async () => tick(i * 16))
        if (button && !button.isConnected) button.style.columnGap = ''
        states.push([row.hasAttribute('data-node-composer-footer-wrapped'), summary.textContent, Boolean(mode()?.querySelector('[data-nomi-select-text]'))])
      }
      return states
    }
    if (withMode) {
      const expanded = mode()!
      expect(await sample(210)).toEqual(Array(4).fill([false, '16:9', false]))
      expect(expanded.isConnected).toBe(false)
      expect(await sample(200)).toEqual(Array(4).fill([false, '16:9', false]))
      expect(await sample(260)).toEqual(Array(4).fill([false, '16:9 · HD', true]))
      return
    }
    expect(await sample(142)).toEqual(Array(4).fill([true, '16:9 · HD', false]))
    expect(await sample(143)).toEqual(Array(4).fill([false, '16:9', false]))
    expect(await sample(183)).toEqual(Array(4).fill([false, '16:9 · HD', false]))
  } finally {
    await cleanup()
  }
})

it('locks singleLine HUD bars to flex-nowrap at >= 480px and falls back to wrap below 480px', async () => {
  const { host, render, frames, observers, lastId, cleanup } = setupBar()
  try {
    await render(undefined, true)
    const row = host.querySelector<HTMLElement>('[data-node-composer-footer]')!
    const identity = row.querySelector('[data-yield-item]')
    const summary = row.querySelector<HTMLElement>('[data-parameter-summary]')!
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === row) return new DOMRect(0, 0, parseFloat(row.style.width) || 574, 28)
      if (this === identity) return new DOMRect(0, 0, 520, 28)
      if (this === summary) return new DOMRect(0, 0, 80, 28)
      if (this.getRootNode() instanceof ShadowRoot) return new DOMRect(0, 0, 60, 28)
      return new DOMRect(0, 0, 0, 28)
    })
    const measureAt = async (width: number) => {
      row.style.width = `${width}px`
      const activeObserver = [...observers].reverse().find(item => item.targets.has(row))!
      activeObserver.notify()
      const tick = frames.get(lastId())!
      frames.delete(lastId())
      await act(async () => tick(16))
    }
    await measureAt(574)
    expect(row.classList.contains('flex-nowrap')).toBe(true)
    expect(row.hasAttribute('data-node-composer-footer-wrapped')).toBe(false)
    expect(row.querySelector('[data-nomi-select-text]')?.classList.contains('truncate')).toBe(true)
    await measureAt(340)
    expect(row.classList.contains('flex-wrap')).toBe(true)
    expect(row.hasAttribute('data-node-composer-footer-wrapped')).toBe(true)
    expect(row.querySelector('[data-nomi-select-text]')?.classList.contains('[overflow-wrap:anywhere]')).toBe(true)
  } finally {
    await cleanup()
  }
})

it('keeps both currency unit switcher and plain text round cost visibly mounted at 574px tight singleLine', async () => {
  const { host, render, frames, observers, lastId, cleanup } = setupBar()
  try {
    const onSend = vi.fn()
    const onUnitChange = vi.fn()
    const unitOptions = [
      { unit: 'credits' as const, label: 'Credits', formatted: '0.35' },
      { unit: 'usd' as const, label: 'USD', formatted: '$0.04' },
      { unit: 'cny' as const, label: 'CNY', formatted: '¥0.26' },
    ]
    await render(undefined, true, {
      ariaLabel: 'Generate',
      onClick: onSend,
      cost: {
        credits: '~$0.04',
        description: 'Estimated ~$0.04',
        unit: 'usd',
        unitOptions,
        unitMenuHeading: 'Estimated',
        onUnitChange,
      },
    })
    const row = host.querySelector<HTMLElement>('[data-node-composer-footer]')!
    const identity = row.querySelector('[data-yield-item]')
    const summary = row.querySelector<HTMLElement>('[data-parameter-summary]')!
    const unitButton = host.querySelector<HTMLButtonElement>('[data-send-cost-group] button[aria-haspopup="menu"]')!
    const generateButton = host.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')!
    expect(unitButton).toBeInstanceOf(HTMLButtonElement)
    expect(generateButton).toBeInstanceOf(HTMLButtonElement)
    await act(async () => { unitButton.focus() })
    expect(document.activeElement).toBe(unitButton)

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === row) return new DOMRect(0, 0, parseFloat(row.style.width) || 574, 28)
      if (this === identity) return new DOMRect(0, 0, 490, 28)
      if (this === summary) return new DOMRect(0, 0, 60, 28)
      if (this.hasAttribute('data-send-cost-group')) return new DOMRect(0, 0, 96, 30)
      if (this.getRootNode() instanceof ShadowRoot) return new DOMRect(0, 0, 68, 28)
      return new DOMRect(0, 0, 0, 28)
    })

    const measureAt = async (width: number) => {
      row.style.width = `${width}px`
      const activeObserver = [...observers].reverse().find(item => item.targets.has(row))!
      activeObserver.notify()
      const tick = frames.get(lastId())!
      frames.delete(lastId())
      await act(async () => tick(16))
    }

    await measureAt(574)
    expect(row.classList.contains('flex-nowrap')).toBe(true)
    expect(unitButton.isConnected).toBe(true)
    expect(document.activeElement).toBe(unitButton)
    expect(host.querySelector('button[data-composer-action="generate"]')).toBe(generateButton)
    expect(onSend).not.toHaveBeenCalled()

    // Plain non-interactive round cost (without unit switcher) MUST also remain visible at tight 574px (never hidden into hover tooltip).
    await render(undefined, true, {
      ariaLabel: 'Generate',
      onClick: onSend,
      cost: {
        credits: '~0.35 credits',
        description: 'Estimated ~0.35 credits',
      },
    })
    const plainGenButton = host.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')!
    await measureAt(574)
    expect(row.classList.contains('flex-nowrap')).toBe(true)
    expect(row.hasAttribute('data-node-composer-footer-wrapped')).toBe(false)
    expect(row.querySelector('[data-nomi-select-text]')?.classList.contains('truncate')).toBe(true)
    expect(host.querySelector('[data-send-cost="credits"]')?.textContent).toBe('~0.35 credits')
    expect(host.querySelector('button[data-composer-action="generate"]')).toBe(plainGenButton)
    expect(onSend).not.toHaveBeenCalled()
  } finally {
    await cleanup()
  }
})
