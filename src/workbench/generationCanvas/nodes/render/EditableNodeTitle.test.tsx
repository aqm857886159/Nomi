// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { EditableNodeTitle } from './EditableNodeTitle'

const updateNode = vi.fn()
vi.mock('../../reactFlow/generationFlowNodeContext', () => ({ useCanvasNodeActions: () => ({ updateNode }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

describe('卡片改名', () => {
  it('输入法选字的回车不提交，选完再按回车才提交', () => {
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    act(() => root.render(<EditableNodeTitle nodeId="n1" value="旧名" />))
    act(() => { host.querySelector<HTMLElement>('*')!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const input = host.querySelector('input')!
    const enter = (init: KeyboardEventInit) => act(() => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init })) })
    enter({ isComposing: true })
    expect(host.querySelector('input')).not.toBeNull()
    enter({})
    expect(host.querySelector('input')).toBeNull()
    act(() => root.unmount())
    host.remove()
  })
})
