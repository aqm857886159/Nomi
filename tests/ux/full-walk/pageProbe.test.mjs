import { describe, expect, it, vi, afterEach } from 'vitest'
import { installProbe } from './pageProbe.mjs'
import { finishedNodeSpinner, SPINNER_SAMPLE_INTERVAL_MS } from './spinnerVerdict.mjs'

describe('pageProbe', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function stubPage() {
    vi.stubGlobal('window', { addEventListener() {} })
    vi.stubGlobal('document', { querySelector: () => null, querySelectorAll: () => [], documentElement: {} })
    vi.stubGlobal('MutationObserver', class { observe() {} })
    vi.stubGlobal('requestAnimationFrame', () => 0)
    vi.stubGlobal('setInterval', () => 0)
    vi.stubGlobal('getComputedStyle', () => ({}))
  }

  it('installs without a completion receipt ledger', () => {
    stubPage()
    installProbe()
    expect(window.__nomiFullWalk.completionReceipts).toBeUndefined()
  })

  it.each(['idle', 'transparent', 'missed sample'])('tracks real busy intervals across %s on reused controls', (gap) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const completedAt = 10_000
    vi.setSystemTime(completedAt)
    stubPage()
    class Control {
      isConnected = true
      tagName = 'BUTTON'
      getClientRects() { return [{}] }
      getAttribute() { return null }
    }
    vi.stubGlobal('Element', Control)
    const button = new Control()
    const span = new Control()
    const animation = { playState: 'running', effect: { target: span, getComputedTiming: () => ({ iterations: Infinity }) } }
    let busy = true
    let opacity = 1
    document.getAnimations = () => busy ? [animation] : []
    document.querySelectorAll = (selector) => selector === '[aria-busy="true"]' && busy ? [button] : []
    vi.stubGlobal('getComputedStyle', () => ({ opacity }))
    const timers = new Map()
    vi.stubGlobal('setInterval', (run, ms) => timers.set(ms, run))
    installProbe()
    const sample = timers.get(SPINNER_SAMPLE_INTERVAL_MS)
    const entries = () => Object.values(window.__nomiFullWalk.spinners)
    expect(entries().map((e) => e.kind).sort()).toEqual(['aria-busy', 'perpetual-animation'])

    vi.setSystemTime(completedAt + SPINNER_SAMPLE_INTERVAL_MS)
    busy = gap !== 'idle'
    opacity = gap === 'transparent' ? 0 : 1
    if (gap !== 'missed sample') sample()
    vi.setSystemTime(completedAt + 9000)
    busy = true
    opacity = 1
    sample()
    const readAt = completedAt + 9000 + SPINNER_SAMPLE_INTERVAL_MS
    vi.setSystemTime(readAt)
    sample()

    const closed = entries().filter((e) => e.gone != null)
    const live = entries().filter((e) => e.gone == null)
    expect(closed).toHaveLength(gap === 'idle' ? 2 : 0)
    expect(live).toHaveLength(2)
    for (const spinner of live) {
      const sampledAt = window.__nomiFullWalk.spinnersSampledAt
      expect(finishedNodeSpinner({ spinner, completedAt, readAt, sampledAt })).toEqual({
        verdict: 'fresh-present',
        lingeringMs: gap === 'idle' ? SPINNER_SAMPLE_INTERVAL_MS : readAt - completedAt,
      })
    }
  })
})
