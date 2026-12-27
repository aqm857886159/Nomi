// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { NomiColorSchemeProvider } from './NomiColorSchemeProvider'
import { resolveInitialColorScheme, useNomiColorScheme } from './colorScheme'

it('honors an explicit system choice across OS changes, a forced dark view and a restart', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 27, 20))
  const system = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', (query: string) => {
    expect(query).toBe('(prefers-color-scheme: dark)')
    return system
  })
  const key = 'nomi-color-scheme'
  const previous = localStorage.getItem(key)
  const root = createRoot(document.createElement('div'))
  let theme!: ReturnType<typeof useNomiColorScheme>
  function Probe() {
    theme = useNomiColorScheme()
    return null
  }
  const change = async (matches: boolean) => {
    await act(async () => {
      system.matches = matches
      system.dispatchEvent(new Event('change'))
    })
  }
  try {
    localStorage.setItem(key, 'dark')
    await act(async () => root.render(<NomiColorSchemeProvider><Probe /></NomiColorSchemeProvider>))
    expect(theme.colorScheme).toBe('dark')
    await act(async () => theme.setColorSchemePreference('system'))
    expect(theme.colorScheme).toBe('light')
    expect(resolveInitialColorScheme()).toBe('light')
    await change(true)
    expect(theme.colorScheme).toBe('dark')
    let release!: () => void
    await act(async () => { release = theme.acquireForcedDark() })
    await change(false)
    expect(theme.colorScheme).toBe('dark')
    await act(async () => release())
    expect(theme.colorScheme).toBe('light')
    await act(async () => theme.setColorScheme('light'))
    await change(true)
    expect(theme.colorScheme).toBe('light')
    expect(resolveInitialColorScheme()).toBe('light')
  } finally {
    await act(async () => root.unmount())
    if (previous === null) localStorage.removeItem(key)
    else localStorage.setItem(key, previous)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
