import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionGlobalConfig } from 'framer-motion'
import { vi } from 'vitest'
import { setAppLocale } from '../../../i18n'
import { NomiAppProviders } from '../../../NomiAppProviders'
import { NomiColorSchemeProvider } from '../../../theme/NomiColorSchemeProvider'
import { persistColorScheme, primeNomiColorScheme } from '../../../theme/colorScheme'
import { releaseWorkbenchProjectRuntimeState } from '../../../workbench/project/releaseWorkbenchProjectSession'
import { designLabHoldCount } from '../labReadyHold'
import { pendingSuspenseBoundaryCount } from '../labSuspenseProbe'
import type { LabState } from '../labScreen'
import { serializeTileDom } from './serializeTileDom.testkit'
import { resetCatalogStoreForTests } from '../../../config/modelCatalogCache'
import { assertRecommendationsShown } from '../labCatalog'

const FROZEN_LAB_NOW = Date.UTC(2026, 11, 29, 12, 0, 0)
const nextMacrotask = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let shimsInstalled = false

export function installLabJsdomShims(): void {
  if (shimsInstalled) return
  shimsInstalled = true
  MotionGlobalConfig.skipAnimations = true

  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    })
  }

  if (typeof globalThis.ResizeObserver !== 'function') {
    const parseStageBox = (target: Element): { width: number; height: number } => {
      let cur: HTMLElement | null = target instanceof HTMLElement ? target : null
      while (cur) {
        const w = Number.parseFloat(cur.style.width)
        const h = Number.parseFloat(cur.style.height)
        if (w > 0 && h > 0) return { width: w, height: h }
        cur = cur.parentElement
      }
      return { width: 1200, height: 900 }
    }
    let pendingResizeCallbacks = 0
    globalThis.ResizeObserver = class ResizeObserver {
      private readonly cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb
      }
      observe(target: Element) {
        const { width, height } = parseStageBox(target)
        pendingResizeCallbacks += 1
        queueMicrotask(() => {
          pendingResizeCallbacks = Math.max(0, pendingResizeCallbacks - 1)
          if (!target.isConnected) return
          const rect = { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRectReadOnly
          this.cb(
            [{
              target,
              contentRect: rect,
              borderBoxSize: [{ inlineSize: width, blockSize: height }],
              contentBoxSize: [{ inlineSize: width, blockSize: height }],
              devicePixelContentBoxSize: [{ inlineSize: width, blockSize: height }],
            }],
            this,
          )
        })
      }
      unobserve() {}
      disconnect() {}
    }
    ;(globalThis as Record<string, unknown>).__nomiLabPendingResize = () => pendingResizeCallbacks
  }

  // jsdom 不提供 CSS.escape；产品里用它拼属性选择器（如 RemadeTable 滚到摊开的那一镜）。样张里的 id 都是简单字符，只转义引号和反斜杠。
  if (typeof (globalThis as { CSS?: { escape?: unknown } }).CSS?.escape !== 'function') {
    const existing = (globalThis as { CSS?: object }).CSS ?? {}
    Object.defineProperty(globalThis, 'CSS', {
      writable: true,
      configurable: true,
      value: Object.assign(existing, { escape: (value: string) => String(value).replace(/["\\]/g, '\\$&') }),
    })
  }

  if (typeof globalThis.IntersectionObserver !== 'function') {
    globalThis.IntersectionObserver = class IntersectionObserver {
      readonly root = null
      readonly rootMargin = ''
      readonly thresholds = []
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return [] }
    } as unknown as typeof IntersectionObserver
  }

  if (typeof HTMLElement !== 'undefined') {
    const stageSizeOf = (el: HTMLElement): { width: number; height: number } => {
      let cur: HTMLElement | null = el
      while (cur) {
        const w = Number.parseFloat(cur.style.width)
        const h = Number.parseFloat(cur.style.height)
        if (w > 0 && h > 0) return { width: w, height: h }
        cur = cur.parentElement
      }
      return { width: 1200, height: 900 }
    }
    for (const [prop, axis] of [['clientWidth', 'width'], ['offsetWidth', 'width'], ['clientHeight', 'height'], ['offsetHeight', 'height']] as const) {
      Object.defineProperty(HTMLElement.prototype, prop, {
        configurable: true,
        get(this: HTMLElement) {
          return this.isConnected ? stageSizeOf(this)[axis] : 0
        },
      })
    }
    if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
      HTMLElement.prototype.scrollIntoView = () => {}
    }
    if (typeof Element.prototype.scrollTo !== 'function') {
      Element.prototype.scrollTo = () => {}
    }
    if (typeof HTMLElement.prototype.hasPointerCapture !== 'function') {
      HTMLElement.prototype.hasPointerCapture = () => false
    }
    if (typeof HTMLElement.prototype.setPointerCapture !== 'function') {
      HTMLElement.prototype.setPointerCapture = () => {}
    }
    if (typeof HTMLElement.prototype.releasePointerCapture !== 'function') {
      HTMLElement.prototype.releasePointerCapture = () => {}
    }
  }

  if (typeof window.scrollTo !== 'function') {
    window.scrollTo = () => {}
  }

  if (!('fonts' in document) || !document.fonts) {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve(), load: async () => [] },
    })
  }

  if (typeof URL.createObjectURL !== 'function') {
    URL.createObjectURL = () => 'blob:nomi-lab-object'
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    URL.revokeObjectURL = () => {}
  }

  if (typeof HTMLMediaElement !== 'undefined') {
    HTMLMediaElement.prototype.play = () => Promise.resolve()
    HTMLMediaElement.prototype.pause = () => {}
    HTMLMediaElement.prototype.load = () => {}
  }

  if (typeof Range !== 'undefined') {
    const zeroRect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, bottom: 0, right: 0, toJSON: () => ({}) } as DOMRect
    if (typeof Range.prototype.getBoundingClientRect !== 'function') {
      Range.prototype.getBoundingClientRect = () => zeroRect
    }
    if (typeof Range.prototype.getClientRects !== 'function') {
      Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} } as unknown as DOMRectList)
    }
  }

  if (typeof SVGElement !== 'undefined' && typeof (SVGElement.prototype as unknown as { getBBox?: unknown }).getBBox !== 'function') {
    ;(SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = () =>
      ({ x: 0, y: 0, width: 16, height: 16, top: 0, left: 0, bottom: 16, right: 16, toJSON: () => ({}) } as DOMRect)
  }

  if (typeof globalThis.PointerEvent !== 'function' && typeof MouseEvent === 'function') {
    globalThis.PointerEvent = MouseEvent as unknown as typeof PointerEvent
  }

  if (typeof window.DOMMatrixReadOnly !== 'function') {
    class LabDOMMatrixReadOnly {
      m11 = 1; m12 = 0; m13 = 0; m14 = 0
      m21 = 0; m22 = 1; m23 = 0; m24 = 0
      m31 = 0; m32 = 0; m33 = 1; m34 = 0
      m41 = 0; m42 = 0; m43 = 0; m44 = 1
      a = 1; b = 0; c = 0; d = 1; e = 0; f = 0
      is2D = true; isIdentity = true
    }
    ;(window as unknown as { DOMMatrixReadOnly: unknown }).DOMMatrixReadOnly = LabDOMMatrixReadOnly
    ;(globalThis as unknown as { DOMMatrixReadOnly: unknown }).DOMMatrixReadOnly = LabDOMMatrixReadOnly
  }

  // jsdom 没有 Web Animations API（Element.prototype.animate），framer-motion / 面板过渡会调它
  if (typeof Element !== 'undefined' && typeof Element.prototype.animate !== 'function') {
    Element.prototype.animate = (() => ({
      cancel() {},
      finish() {},
      pause() {},
      play() {},
      reverse() {},
      addEventListener() {},
      removeEventListener() {},
      finished: Promise.resolve(),
    })) as unknown as typeof Element.prototype.animate
  }

  // jsdom 没有 canvas 2d 上下文，避免部分组件探 canvas 时直接抛 Not implemented
  if (typeof HTMLCanvasElement !== 'undefined') {
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext
  }

  // 把 rAF 接到 setImmediate：不按 16ms 墙钟拖慢单测，又让依赖 rAF 的交互夹具稳定落定
  let rafId = 0
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = ++rafId
    const handle = setImmediate(() => {
      activeRafHandles.delete(id)
      cb(0)
    })
    activeRafHandles.set(id, handle)
    return id
  }) as typeof window.requestAnimationFrame
  window.cancelAnimationFrame = (id: number) => {
    const handle = activeRafHandles.get(id)
    if (handle) {
      clearImmediate(handle)
      activeRafHandles.delete(id)
    }
  }
}

const activeRafHandles = new Map<number, NodeJS.Immediate>()
function clearPendingRafHandles(): void {
  for (const handle of activeRafHandles.values()) clearImmediate(handle)
  activeRafHandles.clear()
}

class TileCrashCatcher extends React.Component<
  { onError: (error: Error) => void; children: React.ReactNode },
  { crashed: boolean }
> {
  state = { crashed: false }
  static getDerivedStateFromError(): { crashed: boolean } {
    return { crashed: true }
  }
  componentDidCatch(error: Error): void {
    this.props.onError(error)
  }
  render(): React.ReactNode {
    return this.state.crashed ? null : this.props.children
  }
}

/**
 * 在 jsdom 里独立挂载一格样张、等待微任务落定并导出可见结构文本，然后彻底卸载清理。
 */
export async function renderLabTileToText(screenId: string, state: LabState): Promise<string> {
  installLabJsdomShims()
  vi.useFakeTimers({ now: FROZEN_LAB_NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })

  const prevBridge = (window as unknown as { nomiDesktop?: unknown }).nomiDesktop
  resetCatalogStoreForTests() // 目录是全局缓存：上一格装的不许漏到这一格。
  localStorage.clear()
  sessionStorage.clear()
  setAppLocale('zh-CN')
  persistColorScheme(state.scheme ?? 'light')
  primeNomiColorScheme()

  const host = document.createElement('div')
  host.setAttribute('data-tile-lock-root', 'true')
  document.body.appendChild(host)
  const root = createRoot(host)
  let renderError: Error | null = null

  try {
    await act(async () => {
      root.render(
        <NomiColorSchemeProvider>
          <NomiAppProviders>
            <TileCrashCatcher onError={(error) => { renderError = error }}>
              <div data-design-lab-shot={state.id}>{state.render()}</div>
            </TileCrashCatcher>
          </NomiAppProviders>
        </NomiColorSchemeProvider>,
      )
    })
    // 用与 designLab.tsx 相同的就绪信号（labReadyHold + Suspense）+ 推过防抖计时器（零墙钟等待）+ 连续两轮稳定
    const shot = host.querySelector(`[data-design-lab-shot="${state.id}"]`) ?? host
    await act(async () => {
      await nextMacrotask()
      vi.advanceTimersByTime(250)
      await nextMacrotask()
    })
    let lastText = ''
    let stableTurns = 0
    for (let turn = 0; turn < 50; turn += 1) {
      await act(async () => {
        await nextMacrotask()
      })
      const pendingResize = ((globalThis as Record<string, unknown>).__nomiLabPendingResize as (() => number) | undefined)?.() ?? 0
      const suspense = pendingSuspenseBoundaryCount(host)
      if (pendingResize !== 0 || designLabHoldCount() !== 0 || suspense !== 0) {
        // 冷加载的节点模块可能慢于整轮 setImmediate。只在 Suspense 显示占位时等真实导入。
        if (suspense) await act(async () => { await vi.dynamicImportSettled() })
        if (turn === 5 || turn === 15) {
          await act(async () => { vi.advanceTimersByTime(600) })
        }
        stableTurns = 0
        continue
      }
      const currentText = serializeTileDom(shot, document.body)
      if (currentText.trim() && currentText === lastText) {
        stableTurns += 1
        if (stableTurns >= 2) break
      } else {
        lastText = currentText
        stableTurns = 0
      }
    }

    if (renderError) throw renderError
    if (pendingSuspenseBoundaryCount(host) !== 0) {
      throw new Error(`样张格 ${screenId}/${state.id} 尚未加载完成，不能把占位内容锁进快照`)
    }
    const bodyText = serializeTileDom(shot, document.body)
    assertRecommendationsShown(bodyText, `${screenId}/${state.id}`)
    if (!bodyText.trim()) {
      throw new Error(`样张格 ${screenId}/${state.id} 在 jsdom 里未渲染出可见内容`)
    }
    return `# ${screenId}/${state.id}\n${bodyText}`
  } finally {
    clearPendingRafHandles()
    act(() => {
      root.unmount()
    })
    clearPendingRafHandles()
    document.body.replaceChildren()
    localStorage.clear()
    sessionStorage.clear()
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = prevBridge
    releaseWorkbenchProjectRuntimeState()
    vi.useRealTimers()
  }
}
