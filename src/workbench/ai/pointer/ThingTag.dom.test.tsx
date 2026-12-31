// @vitest-environment jsdom
// 助手的回话里一样东西一枚标签；复制出去、铅笔改要点这些只有字的地方，只看得到它的名字，看不到地址。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { V4AssistantMessage } from '../v4/AgentPanelV4Message'
import { V4Tidied } from '../v4/AgentPanelV4Context'

const SAID = '[镜 03](nomi:canvas/gen-3) 的杯子和 [镜 05](nomi:clip/clip-5) 接不上，在 [0:09](nomi:time/9) 看得出来。'
const PLAIN = '镜 03 的杯子和 镜 05 接不上，在 0:09 看得出来。'
const labels = { copy: '复制', retry: '重来', continue: '继续', stopped: '已停止' }

let host: HTMLElement
let root: Root
beforeAll(async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await i18n.changeLanguage('zh-CN')
})
beforeEach(() => {
  useGenerationCanvasStore.setState({ nodes: [], isReady: true })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})
const show = (node: React.ReactNode) => act(async () => { root.render(node) })
const click = (selector: string) => act(async () => { host.querySelector<HTMLElement>(selector)!.click() })

describe('画不出标签的地方只留名字', () => {
  it('复制出去的是「镜 03」，不带地址', async () => {
    const onCopy = vi.fn()
    await show(<V4AssistantMessage text={SAID} status="complete" labels={labels} onCopy={onCopy} />)
    expect(host.querySelectorAll('[data-thing-tag]')).toHaveLength(3)
    expect(host.textContent).not.toContain('nomi:')
    await click(`[aria-label="${labels.copy}"]`)
    expect(onCopy).toHaveBeenCalledWith(PLAIN)
  })

  it('整理出的要点点开铅笔，框里是「镜 03」', async () => {
    await show(<V4Tidied text={SAID} source={SAID} onSave={async () => true} />)
    await click('[data-v4-control="notes-edit"]')
    expect(host.querySelector<HTMLTextAreaElement>('[data-v4-control="notes-input"]')!.value).toBe(PLAIN)
  })
})

it('还在写、链接只写出一半，停在哪个字都看不到地址', async () => {
  const half = '看 [镜 03](nomi:canvas/gen-3)'
  for (const status of ['streaming', 'interrupted'] as const) {
    for (let end = half.indexOf('['); end < half.length; end += 1) {
      await show(<V4AssistantMessage key={`${status}-${end}`} text={half.slice(0, end)} status={status} labels={labels} />)
      expect(host.textContent, half.slice(0, end)).not.toMatch(/nomi|canvas|\]\(/)
    }
  }
})

it('助手说到、画布上没有的：只说不在画布上，不断言被删了；用户指过的没了才写已删除', async () => {
  await show(<V4AssistantMessage text="[镜 03](nomi:canvas/shot-3)" status="complete" labels={labels} />)
  const tag = () => host.querySelector<HTMLElement>('[data-thing-tag]')!
  expect(tag().textContent).toBe('镜 03不在画布上')
  expect(tag().querySelector('.line-through')).toBeNull()
  expect(tag().querySelector('button')!.disabled).toBe(true)
  await show(<V4AssistantMessage text="[镜 03](nomi:canvas/gen-3?n=1)" status="complete" labels={labels} />)
  expect(tag().textContent).toContain('已删除')
})

it.each([['竖的', 900, 1600], ['很宽的', 2100, 900]])('停上去的大图是整张、一点不裁，框才落在他圈的地方：%s', async (_name, naturalWidth, naturalHeight) => {
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(naturalWidth)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(naturalHeight)
  vi.useFakeTimers()
  try {
    useGenerationCanvasStore.setState({
      nodes: [{ id: 'gen-3', kind: 'image', title: '镜 03', prompt: '', position: { x: 0, y: 0 }, status: 'success', result: { id: 'v1', type: 'image', url: 'nomi-local://asset/p/v1.png', createdAt: 1 } }] as never,
    })
    await show(<V4AssistantMessage text="看 [镜 03](nomi:canvas/gen-3?v=v1&box=0.5,0.1,0.2,0.2)" status="complete" labels={labels} />)
    await act(async () => { host.querySelector('[data-thing-tag]')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })) })
    await act(async () => { vi.advanceTimersByTime(400) })
    const picture = document.querySelector<HTMLImageElement>('[data-thing-big] img')!
    const frame = picture.parentElement!
    expect([picture.style.left, picture.style.top].map(parseFloat)).toEqual([0, 0])
    expect(parseFloat(picture.style.width)).toBeCloseTo(parseFloat(frame.style.width))
    expect(parseFloat(picture.style.height)).toBeCloseTo(parseFloat(frame.style.height))
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})
