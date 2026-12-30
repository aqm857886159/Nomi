// @vitest-environment jsdom
// NomiOverflowRow 的 pushToEnd（2026-12-06 协调拍板 A）：「贴行尾」只住在设计系统这一个组件里——
// 被标记的那一项前面放一块 flex-1 占位（不登记给测量器）；那一项收进「⋯」后占位还在，「⋯」接着贴行尾。
// 不传 pushToEnd 的调用方（WorkbenchEditor 工具条）渲染结果不变：不多出占位元素。
// jsdom 没有排版，这里把宽度桩成固定数，让 Fluent 的测量器真的收起一项，再看 DOM 结构。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from './tooltip'
import { NomiOverflowRow, type NomiOverflowRowGroup } from './NomiOverflowRow'

const ITEM_WIDTH = 50
const MENU_WIDTH = 24
const ROW_WIDTH = 90

const restore: Array<() => void> = []
function stubWidth(prop: 'offsetWidth' | 'clientWidth', of: (el: HTMLElement) => number): void {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop)
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get(this: HTMLElement) { return of(this) } })
  restore.push(() => { if (original) Object.defineProperty(HTMLElement.prototype, prop, original) })
}

let resized: Map<Element, () => void>
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const g = globalThis as { ResizeObserver?: unknown }
  resized = new Map()
  g.ResizeObserver = class {
    constructor(private run: () => void) {}
    observe(el: Element): void { resized.set(el, this.run) }
    unobserve(): void {}
    disconnect(): void {}
  }
  restore.push(() => { delete g.ResizeObserver })
  stubWidth('offsetWidth', (el) => (el.hasAttribute('data-overflow-item') ? ITEM_WIDTH : el.hasAttribute('data-overflow-menu') ? MENU_WIDTH : 0))
  stubWidth('clientWidth', (el) => (el.hasAttribute('data-nomi-overflow-row') ? ROW_WIDTH : 0))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  while (restore.length) restore.pop()?.()
})

const groups = (pushToEnd: boolean): NomiOverflowRowGroup[] => [{
  id: 'g',
  items: [
    { id: 'copy', node: <button type="button">first</button>, menuItem: { label: 'first', onSelect: () => {} } },
    { id: 'technical', ...(pushToEnd ? { pushToEnd: true } : {}), node: <button type="button">trailing</button>, menuItem: { label: 'trailing', onSelect: () => {} } },
  ],
}]

it('给了先后的一排：数小的先收，不管它站在哪', async () => {
  const [group] = groups(false)
  const [copy, technical] = group!.items
  await act(async () => root.render(<TooltipProvider><NomiOverflowRow groups={[{ id: 'g', items: [copy!, { ...technical!, priority: 1 }] }]} overflowLabel="更多" /></TooltipProvider>))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
  expect([...host.querySelectorAll('[data-overflow-item]')].map((item) => item.hasAttribute('data-overflowing'))).toEqual([true, false])
})

it('这一排没变宽、按钮里的字变长了，也会重新量一次', async () => {
  const [copy] = groups(false)[0]!.items
  await act(async () => root.render(<TooltipProvider><NomiOverflowRow groups={[{ id: 'g', items: [copy!] }]} overflowLabel="更多" /></TooltipProvider>))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
  const item = host.querySelector('[data-overflow-item]')!
  expect(item.hasAttribute('data-overflowing')).toBe(false)
  stubWidth('offsetWidth', (el) => (el === item ? ROW_WIDTH + 1 : 0))
  await act(async () => { resized.get(item)!(); await new Promise((resolve) => setTimeout(resolve, 50)) })
  expect(item.hasAttribute('data-overflowing')).toBe(true)
})

async function render(pushToEnd: boolean): Promise<HTMLElement> {
  await act(async () => {
    root.render(<TooltipProvider><NomiOverflowRow groups={groups(pushToEnd)} overflowLabel="更多" /></TooltipProvider>)
  })
  // 测量器在微任务 / rAF 里收起；多等两轮让它落定。
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
  return host.querySelector<HTMLElement>('[data-nomi-overflow-row]')!
}

describe('NomiOverflowRow pushToEnd', () => {
  it('反例：pushToEnd 那一项收进「⋯」后，占位还在，「⋯」仍贴行尾（占位之后没有别的可见项）', async () => {
    const row = await render(true)
    const technical = row.querySelector('[data-overflow-item=technical]')!
    expect(technical.hasAttribute('data-overflowing'), '宽度桩下贴行尾那一项应被收起').toBe(true)
    const spacer = row.querySelector('[data-overflow-push-end]')
    expect(spacer).not.toBeNull()
    expect(spacer!.className).toContain('flex-1')
    const children = [...row.children]
    const menu = row.querySelector('[data-overflow-menu]')!
    expect(children.indexOf(menu)).toBeGreaterThan(children.indexOf(spacer!))
    const between = children.slice(children.indexOf(spacer!) + 1, children.indexOf(menu))
    expect(between.every((el) => el.hasAttribute('data-overflowing'))).toBe(true)
  })

  it('正例：不传 pushToEnd 时不多出占位，子元素只有各项与「⋯」', async () => {
    const row = await render(false)
    expect(row.querySelector('[data-overflow-push-end]')).toBeNull()
    for (const child of row.children) {
      expect(child.hasAttribute('data-overflow-item') || child.hasAttribute('data-overflow-menu')).toBe(true)
    }
  })
})

it('only mounts the menu when all commands are menu-only', async () => {
  await act(async () => {
    root.render(
      <TooltipProvider>
        <NomiOverflowRow overflowItems={[{ id: 'copy', label: 'Copy', onSelect: () => undefined }]} overflowLabel="Options" />
      </TooltipProvider>,
    )
  })
  const row = host.querySelector('[data-nomi-overflow-row]')!
  expect(row.querySelector('[data-overflow-trigger]')).not.toBeNull()
  expect(row.querySelector('[data-overflow-item]')).toBeNull()
  expect(resized.has(row)).toBe(false)
})
