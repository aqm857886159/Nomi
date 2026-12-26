// @vitest-environment jsdom
// 按在时间轴 / 预览画面里，外面的焦点（按钮、输入框）要放开；别处一律不碰。jsdom 的点按本来就不移焦点，等同于被 preventDefault 吃掉的那一下。
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  installShortcutSurfaceTracker,
  keyboardHoldsControl,
  RELEASES_OUTSIDE_FOCUS_ATTRIBUTE,
  pressedInEditingArea,
  resetShortcutSurfaceForTest,
  SHORTCUT_SURFACE_ATTRIBUTE,
  shortcutSurfaceMayHandle,
} from './shortcutSurface'

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T
const press = (id: string) => byId(id).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))

beforeAll(() => installShortcutSurfaceTracker(window))
afterEach(() => { resetShortcutSurfaceForTest(); document.body.innerHTML = '' })

function mount(): void {
  document.body.innerHTML = `
    <div data-workspace-input-active="true">
      <button id="outside">导出</button>
      <input id="field" />
      <div id="script" contenteditable="true" tabindex="0">稿</div>
      <div id="elsewhere">别处</div>
      <div ${RELEASES_OUTSIDE_FOCUS_ATTRIBUTE}><div id="picture">画面</div><textarea id="overlay"></textarea></div>
      <section ${SHORTCUT_SURFACE_ATTRIBUTE}="timeline"><div id="clip">片段</div><input id="caption" /><button id="inside">分割</button></section>
      <div ${SHORTCUT_SURFACE_ATTRIBUTE}="canvas"><div id="node">节点</div></div>
    </div>`
}

describe('picking a menu item does not count as leaving', () => {
  it.each([['clip', true], ['elsewhere', false]] as const)('after pressing %s then a menu item, the editing area is %s', (spot, inside) => {
    mount()
    document.body.insertAdjacentHTML('beforeend', '<div role="menu"><div id="item" role="menuitem">删除</div></div>')
    const surface = document.querySelector(`[${SHORTCUT_SURFACE_ATTRIBUTE}="timeline"]`)
    press(spot)
    press('item')
    expect(pressedInEditingArea(surface)).toBe(inside)
  })
})

describe('a press still counts after the pressed element is removed', () => {
  it.each(['clip', 'picture'])('%s removed (deleted / cut) keeps the keys on the timeline', (spot) => {
    mount()
    const surface = document.querySelector(`[${SHORTCUT_SURFACE_ATTRIBUTE}="timeline"]`)
    press(spot)
    byId(spot).remove()
    expect(pressedInEditingArea(surface)).toBe(true)
  })
})

describe('outside focus is released when the pointer moves to the timeline or the preview picture', () => {
  it.each(['clip', 'picture'].flatMap((spot) => ['outside', 'field', 'script'].map((id) => [id, spot])))('releases %s on pointerdown in %s', (id, spot) => {
    mount()
    byId(id).focus()
    press(spot)
    expect(document.activeElement).toBe(document.body)
  })

  // 属性栏里改到一半的数靠 blur 落盘：必须在片段自己的按下处理（换选区）之前。
  it('releases before the pressed element handles the press', () => {
    mount()
    byId('field').focus()
    let during: Element | null = null
    byId('clip').addEventListener('pointerdown', () => { during = document.activeElement })
    press('clip')
    expect(during).toBe(document.body)
  })

  it.each([['caption', 'clip'], ['overlay', 'picture']])('leaves %s, which lives in the pressed area, focused', (id, spot) => {
    mount()
    byId(id).focus()
    press(spot)
    expect(document.activeElement).toBe(byId(id))
  })

  it.each(['field', 'script'])('leaves %s focused when the press is elsewhere', (id) => {
    mount()
    byId(id).focus()
    press('node')
    press('elsewhere')
    expect(document.activeElement).toBe(byId(id))
  })

  it('leaves buttons inside the timeline alone', () => {
    mount()
    byId('inside').focus()
    press('clip')
    expect(document.activeElement).toBe(byId('inside'))
  })

  it.each(['node', 'elsewhere'])('does nothing for a pointerdown on %s', (spot) => {
    mount()
    byId('outside').focus()
    press(spot)
    expect(document.activeElement).toBe(byId('outside'))
  })

  it('does not change who owns shortcuts when the preview picture is pressed', () => {
    mount()
    const timeline = document.querySelector(`[${SHORTCUT_SURFACE_ATTRIBUTE}="timeline"]`)
    const canvas = document.querySelector(`[${SHORTCUT_SURFACE_ATTRIBUTE}="canvas"]`)
    for (const last of [null, 'clip', 'node']) {
      resetShortcutSurfaceForTest()
      if (last) press(last)
      const before = [shortcutSurfaceMayHandle(timeline), shortcutSurfaceMayHandle(canvas)]
      press('picture')
      expect([shortcutSurfaceMayHandle(timeline), shortcutSurfaceMayHandle(canvas)]).toEqual(before)
    }
  })
})

describe('space stays on a button only when the keyboard walked there', () => {
  afterEach(() => { vi.restoreAllMocks() })

  // jsdom 不算 :focus-visible；这里替浏览器回答「焦点落下那一刻」的结果（真机由走查验）。
  const focusAs = (isVisible: () => boolean) => {
    mount()
    const button = byId('inside')
    const matches = button.matches.bind(button)
    vi.spyOn(button, 'matches').mockImplementation((selector) => selector === ':focus-visible' ? isVisible() : matches(selector))
    button.focus()
    return button
  }

  it('keeps space on a button reached by Tab', () => {
    expect(keyboardHoldsControl(focusAs(() => true))).toBe(true)
  })

  it('gives space to playback after a mouse click, even once later key presses make it focus-visible', () => {
    let visible = false
    const button = focusAs(() => visible)
    visible = true
    expect(button.matches(':focus-visible')).toBe(true)
    expect(keyboardHoldsControl(button)).toBe(false)
  })

  it('gives space to playback once the mouse is used again', () => {
    const button = focusAs(() => true)
    press('clip')
    expect(keyboardHoldsControl(button)).toBe(false)
  })
})
