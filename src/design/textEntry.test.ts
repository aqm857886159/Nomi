// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { isImeComposing, isShortcutTextTarget, isTextEntryTarget, textEntryKey } from './textEntry'

function element(html: string, selector = '*'): Element {
  const host = document.createElement('div')
  host.innerHTML = html
  return host.querySelector(selector)!
}

describe('键打给谁', () => {
  it.each([
    ['<input>', '*', true, true],
    ['<input type="password">', '*', true, true],
    ['<textarea></textarea>', '*', true, true],
    ['<select></select>', '*', true, true],
    ['<div contenteditable="true"><b>字</b></div>', 'b', true, true],
    ['<div contenteditable=""></div>', '*', true, true],
    ['<div contenteditable="plaintext-only"></div>', '*', true, true],
    ['<div contenteditable="false"></div>', '*', false, false],
    ['<input type="range">', '*', true, false],
    ['<input type="checkbox">', '*', true, false],
    ['<input type="color">', '*', true, false],
    ['<button></button>', '*', false, false],
  ])('%s', (html, selector, control, text) => {
    const target = element(html, selector)
    expect(isShortcutTextTarget(target)).toBe(control)
    expect(isTextEntryTarget(target)).toBe(text)
  })

  it('没有目标、目标是 window 时都不算', () => {
    for (const target of [null, undefined, window]) {
      expect(isShortcutTextTarget(target)).toBe(false)
      expect(isTextEntryTarget(target)).toBe(false)
    }
  })
})

describe('组字中', () => {
  it('原生与合成事件、isComposing 与 229 都认', () => {
    expect(isImeComposing({ isComposing: true })).toBe(true)
    expect(isImeComposing({ keyCode: 229 })).toBe(true)
    expect(isImeComposing({ nativeEvent: { isComposing: true } })).toBe(true)
    expect(isImeComposing({ keyCode: 229, nativeEvent: {} })).toBe(true)
    expect(isImeComposing({ nativeEvent: { isComposing: false }, keyCode: 13 })).toBe(false)
  })

  it('组字中的回车和 Esc 既不提交也不取消', () => {
    expect(textEntryKey({ key: 'Enter' })).toBe('submit')
    expect(textEntryKey({ key: 'Escape' })).toBe('cancel')
    expect(textEntryKey({ key: 'a' })).toBeNull()
    expect(textEntryKey({ key: 'Enter', nativeEvent: { isComposing: true } })).toBeNull()
    expect(textEntryKey({ key: 'Escape', nativeEvent: { keyCode: 229 } })).toBeNull()
  })
})
