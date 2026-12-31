// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { handleShotRowKey } from './StoryboardShotRow'

it.each(['MacIntel', 'Win32'])('respects editors, composition and button eligibility on %s', platform => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const generate = vi.fn()
  const move = vi.fn()
  const focus = vi.fn()
  act(() => root.render(<div onKeyDown={event => handleShotRowKey(event, platform, { onKeyboardMove: move, onKeyboardFocus: focus })}>
    <textarea /><div contentEditable suppressContentEditableWarning><span /></div>
    <button data-storyboard-generate-state="idle" onClick={generate} />
  </div>))
  const row = host.firstElementChild!
  const press = (target: Element, key: string, init: KeyboardEventInit = {}, consumed = false) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init })
    if (consumed) event.preventDefault()
    target.dispatchEvent(event)
  }
  const mod = platform === 'MacIntel' ? { metaKey: true } : { ctrlKey: true }
  for (const target of row.querySelectorAll('textarea,span')) {
    press(target, 'ArrowDown')
    press(target, 'ArrowUp', { altKey: true })
    press(target, 'Enter', mod)
  }
  press(row, 'ArrowDown', { isComposing: true })
  press(row, 'ArrowUp', { altKey: true }, true)
  expect(move).not.toHaveBeenCalled()
  expect(focus).not.toHaveBeenCalled()
  press(row, 'ArrowDown')
  press(row, 'ArrowUp', { altKey: true })
  expect(move).toHaveBeenCalledWith(-1)
  expect(focus).toHaveBeenCalledWith(1)
  press(row, 'Enter', platform === 'MacIntel' ? { ctrlKey: true } : { metaKey: true })
  expect(generate).not.toHaveBeenCalled()
  press(row, 'Enter', mod)
  row.querySelector('button')!.disabled = true
  press(row, 'Enter', mod)
  expect(generate).toHaveBeenCalledTimes(1)
  act(() => root.unmount())
})
