// @vitest-environment jsdom
import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { NomiEntryButton } from './ShellNomiEntry'
import { nomiEntryLook } from './nomiEntryLook'

it('keeps capsule copy off the native toggle while forwarding button attributes and clicks', () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  const onClick = vi.fn()
  const label = '打开 Nomi'
  const look = nomiEntryLook({ face: 'idle', pendingCount: 2, unreadCount: 0, open: false })
  try {
    flushSync(() => root.render(
      <NomiEntryButton look={look} pendingCount={2} open={false} label={label}
        capsuleText="等你确认 2" title={label} onClick={onClick} />,
    ))
    const button = container.querySelector('button')!
    expect(button.hasAttribute('capsuletext')).toBe(false)
    expect(button.title).toBe(label)
    expect(button.getAttribute('aria-pressed')).toBe('false')
    button.click()
    expect(onClick).toHaveBeenCalledOnce()
  } finally {
    root.unmount()
  }
})
