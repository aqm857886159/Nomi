// @vitest-environment jsdom
// `initialFocus` 只管弹出那一下：不传照旧把焦点拿进浮层，传 false 就不拿。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'

import { AnchoredPopover } from './AnchoredPopover'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

async function focusAfterOpening(initialFocus?: boolean): Promise<string> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <AnchoredPopover onClose={() => {}} initialFocus={initialFocus}>
        <button type="button">inside</button>
      </AnchoredPopover>,
    )
  })
  const focused = document.activeElement === document.body ? 'page' : document.activeElement?.textContent ?? ''
  await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  return focused
}

describe('AnchoredPopover initialFocus', () => {
  it('takes focus unless told not to', async () => {
    expect(await focusAfterOpening()).toBe('inside')
    expect(await focusAfterOpening(true)).toBe('inside')
    expect(await focusAfterOpening(false)).toBe('page')
  })
})
