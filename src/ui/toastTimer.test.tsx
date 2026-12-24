// @vitest-environment jsdom
// 同一个 id 换了新话，停留时间要从头数。计时器在 Mantine 的通知容器里，所以这里挂真容器、用假时钟。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { Notifications, notifications, notificationsStore } from '@mantine/notifications'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from './toast'

const push = (input: Parameters<ReturnType<typeof useToastStore.getState>['push']>[0]) =>
  act(() => { useToastStore.getState().push(input) })
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
const shown = () => notificationsStore.getState().notifications.map((item) => item.id)

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as never
  vi.useFakeTimers()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<MantineProvider><Notifications /></MantineProvider>))
})

afterEach(() => {
  act(() => { notifications.clean(); root.unmount() })
  host.remove()
  vi.useRealTimers()
})

// info 默认停 3000 毫秒。
const first = { id: 'n', reason: 'connect', message: '第一句' }

describe('同一个 id 上的提示从什么时候开始数', () => {
  it('换了原因：新话从头停满', () => {
    push(first)
    wait(2500)
    push({ id: 'n', reason: 'already', message: '这张已经连上了' })
    wait(2500)
    expect(shown()).toEqual(['n'])
    wait(600)
    expect(shown()).toEqual([])
  })

  it('同一原因又发生一次：从头停满，连着几次都算', () => {
    push(first)
    for (let index = 0; index < 3; index += 1) {
      wait(2500)
      push(first)
      expect(shown()).toEqual(['n'])
    }
    wait(2900)
    expect(shown()).toEqual(['n'])
    wait(200)
    expect(shown()).toEqual([])
  })

  it('同一次事件被重新宣布：不重来（重来过一次之后也一样）', () => {
    push({ ...first, occurrence: 'a' })
    wait(1000)
    push({ ...first, occurrence: 'b' })
    wait(2000)
    push({ ...first, occurrence: 'b' })
    wait(900)
    expect(shown()).toEqual(['n'])
    wait(200)
    expect(shown()).toEqual([])
  })

  it('鼠标停在上面时又来一次：不走；移开后从头数', () => {
    push(first)
    const node = document.getElementById('n')!
    const matches = node.matches.bind(node)
    let hovering = true
    vi.spyOn(node, 'matches').mockImplementation((selector) => (selector === ':hover' ? hovering : matches(selector)))
    act(() => { node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    push(first)
    wait(10_000)
    expect(shown()).toEqual(['n'])
    hovering = false
    act(() => { node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })) })
    wait(2900)
    expect(shown()).toEqual(['n'])
    wait(200)
    expect(shown()).toEqual([])
  })

  it('重复的失败照旧常驻', () => {
    push({ id: 'n', reason: 'failed', message: '失败', type: 'error' })
    push({ id: 'n', reason: 'failed', message: '失败', type: 'error' })
    wait(60_000)
    expect(shown()).toEqual(['n'])
  })
})
