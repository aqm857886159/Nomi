// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { useKeyPress } from '@xyflow/react'

// 修饰键「松开被吞」的类级守卫（2026-10-10 用户报：点第二张卡变「已选 2 个 · 编组」、卡拖不动）。
// 对账原先由自写的 heldModifierReconciler 在 window 捕获阶段做；@xyflow/react 13 的 useKeyPress 自带同一件事
// （pointerdown / wheel / keydown 带着操作系统盖的修饰位，对不上就清掉记账），自写层同提交删除。
// 这里钉住「框架要一直替我们做」：矩阵里每个修饰键——按下被记成按着、松开丢失、下一次不带修饰位的输入——都必须回到未按着。
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const MODIFIER_MATRIX = [
  { key: 'Shift', flag: 'shiftKey' },
  { key: 'Meta', flag: 'metaKey' },
  { key: 'Control', flag: 'ctrlKey' },
  { key: 'Alt', flag: 'altKey' },
] as const

type Modifier = (typeof MODIFIER_MATRIX)[number]

let container: HTMLElement | null = null
let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  container = null
  root = null
})

function mountKeyPress(key: string): { pressed: () => boolean } {
  let latest = false
  function Probe(): null {
    latest = useKeyPress(key)
    return null
  }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(createElement(Probe)))
  return { pressed: () => latest }
}

function keyboard(type: 'keydown' | 'keyup', modifier: Modifier, held: boolean): KeyboardEvent {
  return new KeyboardEvent(type, { key: modifier.key, code: `${modifier.key}Left`, bubbles: true, cancelable: true, [modifier.flag]: held })
}

function pointerWithoutModifiers(type: 'pointerdown' | 'wheel'): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false })
}

describe('useKeyPress 对账丢失的修饰键松开（框架内核，替代已删的自写 reconciler）', () => {
  it.each(MODIFIER_MATRIX)('$key：松开丢失后，下一次不带修饰位的 pointerdown 把它清回未按着', (modifier) => {
    const probe = mountKeyPress(modifier.key)
    act(() => { document.dispatchEvent(keyboard('keydown', modifier, true)) })
    expect(probe.pressed()).toBe(true)
    // 没有 keyup（被系统截图层 / 输入法 / stopPropagation 的编辑区吞掉）。
    act(() => { document.body.dispatchEvent(pointerWithoutModifiers('pointerdown')) })
    expect(probe.pressed()).toBe(false)
  })

  it.each(MODIFIER_MATRIX)('$key：松开丢失后，wheel 同样对账', (modifier) => {
    const probe = mountKeyPress(modifier.key)
    act(() => { document.dispatchEvent(keyboard('keydown', modifier, true)) })
    expect(probe.pressed()).toBe(true)
    act(() => { document.body.dispatchEvent(pointerWithoutModifiers('wheel')) })
    expect(probe.pressed()).toBe(false)
  })

  it.each(MODIFIER_MATRIX)('$key：真按着时对账不动它（多选 / 框选 / 缩放照常）', (modifier) => {
    const probe = mountKeyPress(modifier.key)
    act(() => { document.dispatchEvent(keyboard('keydown', modifier, true)) })
    const held = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, [modifier.flag]: true })
    act(() => { document.body.dispatchEvent(held) })
    expect(probe.pressed()).toBe(true)
  })
})
