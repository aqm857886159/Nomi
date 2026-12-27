import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const log = vi.hoisted(() => ({ warn: vi.fn() }))
vi.mock('../../desktop/rendererLog', () => ({ logRendererWarn: log.warn }))

import {
  COMPOSER_FOCUS_FRAME_BUDGET,
  focusComposerEditor,
  requestResidentComposerFocus,
  residentComposerFocusStoreLifetime,
  useResidentComposerFocusRequest,
  useResidentComposerFocusStore,
} from './residentComposerFocus'

// 只挂 hook、不渲染 DOM 的 ReactDOM 宿主（同 composer/useComposerAttachments.behavior.test.tsx）；帧由测试一帧一帧推。
function browserContainer() {
  const document = { nodeType: 9, documentElement: { namespaceURI: 'http://www.w3.org/1999/xhtml' },
    addEventListener: () => undefined, removeEventListener: () => undefined,
    defaultView: null as unknown, activeElement: null as unknown }
  class HTMLElement {}
  class HTMLIFrameElement extends HTMLElement {}
  const window = { document, HTMLElement, HTMLIFrameElement, addEventListener: () => undefined,
    removeEventListener: () => undefined, localStorage: { getItem: () => null }, setInterval, clearInterval }
  document.defaultView = window
  const container = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: document, addEventListener: () => undefined, removeEventListener: () => undefined, firstChild: null } as unknown as globalThis.HTMLElement
  document.activeElement = container
  vi.stubGlobal('window', window); vi.stubGlobal('document', document); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  return container
}

const frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0
/** 推一帧：跑完这一帧之前排进来的回调（回调里再排的留到下一帧）。 */
async function frame(count = 1) {
  for (let index = 0; index < count; index += 1) {
    const due = [...frames.entries()]
    frames.clear()
    await act(async () => { for (const [, callback] of due) callback(0) })
  }
}

function Harness({ focus }: { focus: (() => boolean) | null }) {
  useResidentComposerFocusRequest(focus)
  return null
}

describe('常驻 Agent 输入框的聚焦请求：主人每帧试，焦点真的进了编辑器才算数', () => {
  let root: Root
  beforeEach(() => {
    frames.clear()
    log.warn.mockReset()
    useResidentComposerFocusStore.setState({ request: null })
    root = createRoot(browserContainer())
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { nextFrame += 1; frames.set(nextFrame, callback); return nextFrame })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  })
  afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals() })

  const mount = async (focus: (() => boolean) | null) => { await act(async () => root.render(<Harness focus={focus} />)) }
  const request = async () => { await act(async () => requestResidentComposerFocus()) }

  it('请求 → 下一帧主人落焦点 → 请求清掉，只调一次', async () => {
    const focus = vi.fn(() => true)
    await mount(focus)
    await request()
    expect(focus).not.toHaveBeenCalled()
    await frame()
    expect(focus).toHaveBeenCalledTimes(1)
    expect(useResidentComposerFocusStore.getState().request).toBeNull()
    await frame(3)
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('面板还在看不见的容器里（前几帧落空）→ 每帧再试，落上那一帧停', async () => {
    let visibleFrom = 4
    const focus = vi.fn(() => --visibleFrom <= 0)
    await mount(focus)
    await request()
    await frame(3)
    expect(focus).toHaveBeenCalledTimes(3)
    expect(useResidentComposerFocusStore.getState().request).not.toBeNull()
    await frame()
    expect(focus).toHaveBeenCalledTimes(4)
    expect(useResidentComposerFocusStore.getState().request).toBeNull()
    await frame(5)
    expect(focus).toHaveBeenCalledTimes(4)
    expect(log.warn).not.toHaveBeenCalled()
  })

  it(`试满 ${COMPOSER_FOCUS_FRAME_BUDGET} 帧还落不上：丢掉请求、记一条日志，之后不再抢焦点`, async () => {
    const focus = vi.fn(() => false)
    await mount(focus)
    await request()
    await frame(COMPOSER_FOCUS_FRAME_BUDGET - 1)
    expect(log.warn).not.toHaveBeenCalled()
    await frame()
    expect(focus).toHaveBeenCalledTimes(COMPOSER_FOCUS_FRAME_BUDGET)
    expect(useResidentComposerFocusStore.getState().request).toBeNull()
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(log.warn).toHaveBeenCalledWith('resident-composer-focus-expired', { attempts: COMPOSER_FOCUS_FRAME_BUDGET })
    await frame(10)
    expect(focus).toHaveBeenCalledTimes(COMPOSER_FOCUS_FRAME_BUDGET)
  })

  it('新请求顶掉旧请求：旧的那一轮停下，新的从头计帧', async () => {
    const focus = vi.fn(() => false)
    await mount(focus)
    await request()
    await frame(20)
    await request()
    await frame(COMPOSER_FOCUS_FRAME_BUDGET - 1)
    expect(log.warn).not.toHaveBeenCalled()
    expect(focus).toHaveBeenCalledTimes(20 + COMPOSER_FOCUS_FRAME_BUDGET - 1)
    await frame()
    expect(log.warn).toHaveBeenCalledTimes(1)
  })

  it('主人还没就绪（没有编辑器）时请求留着，就绪后再取', async () => {
    await mount(null)
    await request()
    await frame(COMPOSER_FOCUS_FRAME_BUDGET + 5)
    expect(useResidentComposerFocusStore.getState().request).not.toBeNull()
    expect(log.warn).not.toHaveBeenCalled()
    const focus = vi.fn(() => true)
    await mount(focus)
    await frame()
    expect(focus).toHaveBeenCalledTimes(1)
    expect(useResidentComposerFocusStore.getState().request).toBeNull()
  })

  it('切项目清掉还没取走的请求，那一轮不再试', async () => {
    const focus = vi.fn(() => false)
    await mount(focus)
    await request()
    await frame(2)
    await act(async () => residentComposerFocusStoreLifetime.releaseProject?.())
    expect(useResidentComposerFocusStore.getState().request).toBeNull()
    await frame(5)
    expect(focus).toHaveBeenCalledTimes(2)
    expect(log.warn).not.toHaveBeenCalled()
  })
})

describe('主人落焦点：焦点真的进了编辑器才算数（view.hasFocus()），不是「调过 focus 了」', () => {
  /** 假编辑器：commands.focus 像桌面上的 TipTap 一样不当场聚焦，view.focus() 在 lands 时才真落上。 */
  function fakeEditor({ focused = false, lands = true, destroyed = false, text = '' } = {}) {
    let hasFocus = focused
    const calls: string[] = []
    const editor = {
      isDestroyed: destroyed,
      view: { hasFocus: () => hasFocus, focus: () => { calls.push('view.focus'); if (lands) hasFocus = true } },
      commands: {
        focus: (position: 'end') => { calls.push(`commands.focus:${position}`); return true },
        setTextSelection: ({ from, to }: { from: number; to: number }) => { calls.push(`select:${text.slice(from - 1, to - 1)}`); return true },
      },
      // 一段字：外面一层段落（没有 text），里面那段从位置 1 起。
      state: { doc: { descendants: (visit: (node: { text?: string }, position: number) => boolean | void) => { if (visit({}, 0) !== false) visit({ text }, 1) } } },
    }
    return { editor, calls }
  }

  it('没有编辑器、编辑器已销毁：false，什么都不碰', () => {
    expect(focusComposerEditor(null)).toBe(false)
    const { editor, calls } = fakeEditor({ destroyed: true })
    expect(focusComposerEditor(editor)).toBe(false)
    expect(calls).toEqual([])
  })

  it('已经在框里：true，不动光标', () => {
    const { editor, calls } = fakeEditor({ focused: true })
    expect(focusComposerEditor(editor)).toBe(true)
    expect(calls).toEqual([])
  })

  it('落上了：true；先把插入点放到句末，再同步聚焦', () => {
    const { editor, calls } = fakeEditor()
    expect(focusComposerEditor(editor)).toBe(true)
    expect(calls).toEqual(['commands.focus:end', 'view.focus'])
  })

  it('点名了一个词：光标已经在框里也把它选上，打字就换掉', () => {
    const { editor, calls } = fakeEditor({ focused: true, text: '给牙膏拍一条 30 秒的广告' })
    expect(focusComposerEditor(editor, '牙膏')).toBe(true)
    expect(calls).toEqual(['select:牙膏', 'view.focus'])
  })

  it('点名的词框里没有：照旧放到句末', () => {
    const { editor, calls } = fakeEditor({ text: '给我拍一条广告' })
    expect(focusComposerEditor(editor, '牙膏')).toBe(true)
    expect(calls).toEqual(['commands.focus:end', 'view.focus'])
  })

  it('调了 focus 但没落上（面板还在看不见的容器里）：false，请求留到下一帧', () => {
    const { editor, calls } = fakeEditor({ lands: false })
    expect(focusComposerEditor(editor)).toBe(false)
    expect(calls).toEqual(['commands.focus:end', 'view.focus'])
  })
})
