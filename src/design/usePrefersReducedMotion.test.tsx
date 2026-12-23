// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { usePrefersReducedMotion } from './motion'

function Preference() {
  return <span>{usePrefersReducedMotion() ? 'reduce' : 'allow'}</span>
}

afterEach(() => { vi.unstubAllGlobals() })

it('follows live changes in both directions and unsubscribes on unmount', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const query = Object.assign(new EventTarget(), { matches: true })
  const remove = vi.spyOn(query, 'removeEventListener')
  const matchMedia = vi.fn(() => query)
  vi.stubGlobal('matchMedia', matchMedia)
  const container = document.createElement('div')
  const root = createRoot(container)
  act(() => root.render(<Preference />))
  expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
  expect(container.textContent).toBe('reduce')
  for (const matches of [false, true]) {
    query.matches = matches
    act(() => { query.dispatchEvent(new Event('change')) })
    expect(container.textContent).toBe(matches ? 'reduce' : 'allow')
  }
  act(() => root.unmount())
  expect(remove).toHaveBeenCalledWith('change', expect.any(Function))
})

it('renders without a browser media query', () => {
  vi.stubGlobal('window', undefined)
  expect(renderToString(<Preference />)).toContain('allow')
})
