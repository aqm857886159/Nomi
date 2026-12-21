// @vitest-environment jsdom
// 行 / 卡片容器的点击判定：portal 里的菜单选项不算「点在这一行」，行的空白与内容仍算，行内真控件仍自己处理。
import React, { act } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isClickOnOwnSurface } from './ownSurfaceClick'

let host: HTMLDivElement
let root: Root
let selected = 0

function Row(): React.JSX.Element {
  return (
    <div data-testid="row" onClick={(event) => { if (isClickOnOwnSurface(event)) selected += 1 }}>
      <span data-testid="blank">空白</span>
      <button type="button" data-testid="btn">选模型</button>
      {createPortal(<div role="option" data-testid="option">选项</div>, document.body)}
    </div>
  )
}

beforeEach(() => {
  selected = 0
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  act(() => { root.render(<Row />) })
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const click = (testId: string): void => {
  const el = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!
  act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('isClickOnOwnSurface', () => {
  it('点行内空白仍选中这一行', () => {
    click('blank')
    click('row')
    expect(selected).toBe(2)
  })
  it('点 portal 里的菜单选项不选中背后那一行（React 合成事件会穿过 portal 冒泡）', () => {
    click('option')
    expect(selected).toBe(0)
  })
  it('点行内真按钮由按钮自己处理，不顺带选行', () => {
    click('btn')
    expect(selected).toBe(0)
  })
})
