// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { modalInputLayerCovers, onModalInputLayerOpened, openModalEscapeHandler, openModalInputLayer, useModalInputLayerCovers, useRegionCoveredByModalInputLayer, type ModalInputLayerHandle } from './modalInputLayer'

const opened: ModalInputLayerHandle[] = []
const open = (covers: Element | null = null): ModalInputLayerHandle => {
  const handle = openModalInputLayer(covers)
  opened.push(handle)
  return handle
}
afterEach(() => { opened.splice(0).forEach((handle) => handle.close()) })

const inside = {} as Element
const outside = {} as Element
const cell = { contains: (element: Element) => element === inside } as unknown as Element

describe('模态输入层：栈', () => {
  it('没有开着的层时谁都没被盖住', () => {
    expect(modalInputLayerCovers(inside)).toBe(false)
    expect(modalInputLayerCovers(outside)).toBe(false)
  })

  it('整窗的层盖住一切；关了就全恢复', () => {
    const layer = open()
    expect(modalInputLayerCovers(inside)).toBe(true)
    expect(modalInputLayerCovers(outside)).toBe(true)
    layer.close()
    expect(modalInputLayerCovers(inside)).toBe(false)
    expect(modalInputLayerCovers(outside)).toBe(false)
  })

  it('只盖一块的层只盖那一块', () => {
    const layer = open(cell)
    expect(modalInputLayerCovers(inside)).toBe(true)
    expect(modalInputLayerCovers(outside)).toBe(false)
    layer.close()
    expect(modalInputLayerCovers(inside)).toBe(false)
  })

  it('嵌套：关上面那层，下面那层还在；乱序关也一样', () => {
    const settings = open()
    const confirm = open()
    confirm.close()
    expect(modalInputLayerCovers(outside)).toBe(true)
    const second = open()
    settings.close()
    expect(modalInputLayerCovers(outside)).toBe(true)
    second.close()
    expect(modalInputLayerCovers(outside)).toBe(false)
  })

  it('重复关只摘自己，不多摘别的层', () => {
    const settings = open()
    const confirm = open()
    confirm.close()
    confirm.close()
    expect(modalInputLayerCovers(outside)).toBe(true)
    expect(settings.isTop()).toBe(true)
  })

  it('isTop 只有最上面那层为真；上层关了它又回到最上面；自己关了就不再是', () => {
    const lightbox = open(cell)
    expect(lightbox.isTop()).toBe(true)
    const confirm = open()
    expect(lightbox.isTop()).toBe(false)
    expect(confirm.isTop()).toBe(true)
    confirm.close()
    expect(lightbox.isTop()).toBe(true)
    lightbox.close()
    expect(lightbox.isTop()).toBe(false)
  })
})

describe('模态输入层：关掉它的那个事件派发完之前还算数', () => {
  // 一个 Esc：Mantine 在 window 捕获期关掉弹层，React 在微任务里提交，事件接着往下走到灯箱和画布的监听。
  const dispatching = (event: Event | undefined) => vi.stubGlobal('window', { event })
  afterEach(() => { vi.unstubAllGlobals() })

  it('同一个事件里还盖着，也还压在下面那层上面；事件一换就全恢复', () => {
    const esc = new Event('keydown')
    const lightbox = open(cell)
    const confirm = open()
    dispatching(esc)
    confirm.close()
    expect(modalInputLayerCovers(outside), '关它的这一下还没派发完').toBe(true)
    expect(lightbox.isTop(), '这一下不许再关灯箱').toBe(false)
    dispatching(new Event('keydown'))
    expect(modalInputLayerCovers(outside), '下一个键是新事件').toBe(false)
    expect(lightbox.isTop()).toBe(true)
  })

  it('派发结束后（window.event 归空）立刻恢复，不用等下一个事件', () => {
    const esc = new Event('keydown')
    const confirm = open()
    dispatching(esc)
    confirm.close()
    dispatching(undefined)
    expect(modalInputLayerCovers(outside)).toBe(false)
  })

  it('不在事件里关（比如异步回调）：当场摘掉；重复关不会把后来的事件记上去', () => {
    dispatching(undefined)
    const confirm = open()
    confirm.close()
    expect(modalInputLayerCovers(outside)).toBe(false)
    dispatching(new Event('keydown'))
    confirm.close()
    expect(modalInputLayerCovers(outside)).toBe(false)
  })

  it('同一个事件里关了又开新的：新层在最上面，旧层到点才摘', () => {
    const esc = new Event('keydown')
    dispatching(esc)
    const first = open()
    first.close()
    const second = open()
    expect(second.isTop()).toBe(true)
    second.close()
    dispatching(undefined)
    expect(modalInputLayerCovers(outside)).toBe(false)
  })
})

describe('模态输入层：打开通知', () => {
  it('打开时通知一次，带盖住的范围；通知时这一层已经生效；退订后不再通知', () => {
    const seen: Array<{ covers: Element | null; covered: boolean }> = []
    const off = onModalInputLayerOpened((covers) => { seen.push({ covers, covered: modalInputLayerCovers(inside) }) })
    open(cell)
    open()
    expect(seen).toEqual([{ covers: cell, covered: true }, { covers: null, covered: true }])
    off()
    open()
    expect(seen).toHaveLength(2)
  })

  it('关闭不发打开通知', () => {
    const listener = vi.fn()
    const layer = open()
    const off = onModalInputLayerOpened(listener)
    layer.close()
    off()
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('模态输入层：响应式覆盖判定', () => {
  const probe = (hook: (el: Element | null) => boolean, el: Element | null) =>
    renderToStaticMarkup(React.createElement(() => React.createElement('i', null, String(hook(el)))))

  it('useModalInputLayerCovers 认整窗层和区域层，target 为 null 仍响应整窗层；useRegionCoveredByModalInputLayer 不认整窗层', () => {
    const region = open(cell)
    expect(probe(useModalInputLayerCovers, inside)).toContain('true')
    expect(probe(useModalInputLayerCovers, outside)).toContain('false')
    expect(probe(useModalInputLayerCovers, null)).toContain('false')
    expect(probe(useRegionCoveredByModalInputLayer, inside)).toContain('true')
    region.close()
    const whole = open(null)
    expect(probe(useModalInputLayerCovers, null)).toContain('true')
    expect(probe(useModalInputLayerCovers, outside)).toContain('true')
    expect(probe(useRegionCoveredByModalInputLayer, inside)).toContain('false')
    whole.close()
    expect(probe(useModalInputLayerCovers, null)).toContain('false')
  })

  it('非模态 Escape 层（blocksInput=false）不触发 useModalInputLayerCovers', () => {
    const nonModal = openModalEscapeHandler({ onEscape: () => {} })
    expect(probe(useModalInputLayerCovers, null)).toContain('false')
    expect(probe(useModalInputLayerCovers, inside)).toContain('false')
    nonModal.close()
  })
})

describe('模态输入层：从焦点元素派发', () => {
  let dialog: HTMLElement
  beforeEach(() => {
    dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
  })
  afterEach(() => { dialog.remove() })

  function press(target: Element, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }

  it('灯箱先开、宫格后挂载，ArrowRight 翻页，第一次 Esc 只关灯箱，第二次才收宫格', () => {
    const step = vi.fn()
    const collapse = vi.fn()
    const lightbox = openModalInputLayer(cell, { onArrow: step, onEscape: () => lightbox.close() })
    const grid = openModalEscapeHandler({ onEscape: collapse })
    opened.push(lightbox, grid)
    expect(lightbox.isTop()).toBe(true)
    expect(grid.isTop()).toBe(false)
    const arrow = press(dialog, 'ArrowRight')
    expect(step).toHaveBeenCalledExactlyOnceWith(1, arrow)
    expect(arrow.defaultPrevented).toBe(true)
    press(dialog, 'Escape')
    expect(collapse).not.toHaveBeenCalled()
    expect(grid.isTop()).toBe(true)
    press(document.body, 'Escape')
    expect(collapse).toHaveBeenCalledOnce()
  })

  it('焦点宿主在冒泡时取消并截断 Escape / 方向键，模态先收到，背后的宿主不动', () => {
    const button = dialog.appendChild(document.createElement('button'))
    button.focus()
    const host = vi.fn((event: KeyboardEvent) => { event.preventDefault(); event.stopPropagation() })
    button.addEventListener('keydown', host)
    const onEscape = vi.fn()
    const onArrow = vi.fn()
    opened.push(openModalInputLayer(null, { onEscape, onArrow }))
    const arrow = press(document.activeElement!, 'ArrowRight')
    const esc = press(document.activeElement!, 'Escape')
    expect(onArrow).toHaveBeenCalledExactlyOnceWith(1, arrow)
    expect(onEscape).toHaveBeenCalledExactlyOnceWith(esc)
    expect(host).not.toHaveBeenCalled()
    expect(esc.defaultPrevented).toBe(true)
  })

  it('失活的画布层让给可接键的模态，不能将捕获期按键发给非模态', () => {
    const close = vi.fn()
    const collapse = vi.fn()
    const active = openModalInputLayer(null, { onEscape: close })
    const inactive = openModalInputLayer(cell, { canHandle: () => false, onEscape: vi.fn() })
    opened.push(active, inactive, openModalEscapeHandler({ onEscape: collapse }))
    expect(active.isTop()).toBe(true)
    press(dialog, 'Escape')
    expect(close).toHaveBeenCalledOnce()
    active.close()
    expect(press(dialog, 'Escape').defaultPrevented).toBe(false)
    expect(collapse).not.toHaveBeenCalled()
  })

  it('视频快进、IME、模态里的文本编辑和下拉菜单保留自己的按键', () => {
    const onEscape = vi.fn()
    const onArrow = vi.fn()
    opened.push(openModalInputLayer(null, { onEscape, onArrow }))
    const received = vi.fn()
    dialog.addEventListener('keydown', received)
    function expectNative(target: Element, key: string, init?: KeyboardEventInit) {
      const event = press(target, key, init)
      expect(event.defaultPrevented, target.outerHTML).toBe(false)
      expect(received).toHaveBeenLastCalledWith(event)
    }
    expectNative(dialog.appendChild(document.createElement('video')), 'ArrowRight')
    for (const key of ['ArrowLeft', 'Escape']) {
      expectNative(dialog, key, { isComposing: true })
      expectNative(dialog, key, { keyCode: 229 })
      for (const control of [
        '<input>', '<textarea></textarea>', '<select></select>', '<div contenteditable="true"><span></span></div>',
        '<div role="menu"><button></button></div>', '<div role="listbox"><div role="option"></div></div>',
        '<button role="combobox"></button>', '<button aria-haspopup="menu" aria-expanded="true"></button>',
        '<button data-mantine-stop-propagation="true"></button>',
      ]) {
        dialog.innerHTML = control
        const target = dialog.firstElementChild!
        expectNative(target.firstElementChild ?? target, key)
      }
    }
    expect(onEscape).not.toHaveBeenCalled()
    expect(onArrow).not.toHaveBeenCalled()
  })

  it('设置让编辑器先处理 Escape，上层模态关掉后才恢复冒泡派发', () => {
    const onEscapeBubble = vi.fn()
    const input = dialog.appendChild(document.createElement('input'))
    opened.push(openModalInputLayer(null, { onEscapeBubble }))
    input.addEventListener('keydown', (event) => event.preventDefault(), { once: true })
    press(input, 'Escape')
    expect(onEscapeBubble).not.toHaveBeenCalled()
    const upper = openModalInputLayer()
    opened.push(upper)
    press(dialog, 'Escape')
    expect(onEscapeBubble).not.toHaveBeenCalled()
    upper.close()
    const event = press(input, 'Escape')
    expect(onEscapeBubble).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('上层模态失活（canHandle=false）时，onEscapeBubble 仍只在冒泡期执行', () => {
    const order: string[] = []
    const input = dialog.appendChild(document.createElement('input'))
    opened.push(openModalInputLayer(null, {
      onEscapeBubble: () => { order.push('bubble') },
    }))
    opened.push(openModalInputLayer(null, { canHandle: () => false }))
    input.addEventListener('keydown', (event) => {
      order.push('control')
      event.preventDefault()
    }, { once: true })
    press(input, 'Escape')
    expect(order).toEqual(['control'])
  })

  it('高 priority 模态先打开时仍居栈顶，避免与视觉 zIndex 倒挂死锁', () => {
    const high = openModalInputLayer(null, { priority: 9100 })
    const low = openModalInputLayer(null, { priority: 9000 })
    opened.push(high, low)
    expect(high.isTop()).toBe(true)
    expect(low.isTop()).toBe(false)
    high.close()
    expect(low.isTop()).toBe(true)
  })

  it('SettingsDialog(9000) 打开 ComfyuiWorkflowSettingsPage(9100) 后，Escape 先关工作流页再回设置页', () => {
    const onSettingsEscape = vi.fn()
    const onWorkflowEscape = vi.fn()
    const settings = openModalInputLayer(null, { priority: 9000, onEscapeBubble: onSettingsEscape })
    const workflow = openModalInputLayer(null, { priority: 9100, onEscape: onWorkflowEscape })
    opened.push(settings, workflow)
    press(dialog, 'Escape')
    expect(onWorkflowEscape).toHaveBeenCalledOnce()
    expect(onSettingsEscape).not.toHaveBeenCalled()
    workflow.close()
    press(dialog, 'Escape')
    expect(onSettingsEscape).toHaveBeenCalledOnce()
  })

  it('onEscapeCapture 在原生 document 捕获期先于目标卸载运行', () => {
    const order: string[] = []
    const inner = dialog.appendChild(document.createElement('button'))
    opened.push(openModalInputLayer(null, {
      onEscapeCapture: (event) => { order.push(`capture:${(event.target as Element).isConnected}`) },
      onEscapeBubble: () => { order.push('bubble') },
    }))
    inner.addEventListener('keydown', () => {
      order.push('target-remove')
      inner.remove()
    }, { once: true })
    press(inner, 'Escape')
    expect(order).toEqual(['capture:true', 'target-remove', 'bubble'])
  })

  it('非模态仍然等控件处理完，不能抢走控件已经消费的 Esc', () => {
    const onEscape = vi.fn()
    opened.push(openModalEscapeHandler({ onEscape }))
    dialog.addEventListener('keydown', (event) => event.preventDefault())
    press(dialog, 'Escape')
    expect(onEscape).not.toHaveBeenCalled()
  })

  it('aria-haspopup="dialog" 的触发按钮展开时仍把 Esc 交给模态宿主（如浏览器「素材网站」浮层）', () => {
    const onEscape = vi.fn()
    opened.push(openModalInputLayer(dialog, { onEscape }))
    dialog.innerHTML = '<button aria-haspopup="dialog" aria-expanded="true"></button>'
    const trigger = dialog.firstElementChild!
    const event = press(trigger, 'Escape')
    expect(onEscape).toHaveBeenCalledOnce()
    expect(event.defaultPrevented).toBe(true)
  })
})

describe('模态输入层：唯一 document keydown 派发（Escape / Arrow）', () => {
  function dispatchKey(key: string, init: KeyboardEventInit & { defaultPrevented?: boolean } = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    if (init.defaultPrevented) event.preventDefault()
    vi.spyOn(event, 'preventDefault')
    vi.spyOn(event, 'stopPropagation')
    document.body.dispatchEvent(event)
    return event
  }

  const openWith = (covers: Element | null, handlers?: Parameters<typeof openModalInputLayer>[1]): ModalInputLayerHandle => {
    const handle = openModalInputLayer(covers, handlers)
    opened.push(handle)
    return handle
  }

  afterEach(() => { vi.restoreAllMocks() })

  it('单层模态：只挂捕获+冒泡一对 document keydown，按 Escape 调 onEscape 并 preventDefault + stopPropagation', () => {
    const onEscape = vi.fn()
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    const layer = openWith(null, { onEscape })
    const registered = add.mock.calls.filter(([type]) => type === 'keydown')
    expect(registered).toHaveLength(2)
    expect(registered.map((call) => call[2])).toEqual([true, false])

    const event = dispatchKey('Escape')
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(event.stopPropagation).toHaveBeenCalledTimes(1)

    layer.close()
    for (const call of registered) expect(remove).toHaveBeenCalledWith(...call)
  })

  it('多层叠放：一次 Escape 只派给栈顶层；顶层关闭后下一次 Escape 才归下层', () => {
    const add = vi.spyOn(document, 'addEventListener')
    const lowerEscape = vi.fn()
    const topEscape = vi.fn()
    openWith(cell, { onEscape: lowerEscape })
    const top = openWith(null, { onEscape: topEscape })
    // 多层仍只有一对捕获+冒泡全局监听
    expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(2)

    dispatchKey('Escape')
    expect(topEscape).toHaveBeenCalledTimes(1)
    expect(lowerEscape).not.toHaveBeenCalled()

    top.close()
    dispatchKey('Escape')
    expect(lowerEscape).toHaveBeenCalledTimes(1)
  })

  it('栈顶层没登记 onEscape（如 DesignModal）：不把 Escape 漏给下层，也不调用 preventDefault', () => {
    const lowerEscape = vi.fn()
    openWith(cell, { onEscape: lowerEscape })
    const modal = openWith(null)

    const event = dispatchKey('Escape')
    expect(lowerEscape).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()

    // 同一事件里顶层在捕获期关闭，仍不许漏给下层
    window.addEventListener('keydown', modal.close, { once: true, capture: true })
    dispatchKey('Escape')
    expect(lowerEscape).not.toHaveBeenCalled()
    dispatchKey('Escape')
    expect(lowerEscape).toHaveBeenCalledOnce()
  })

  it('isComposing 或已 defaultPrevented 的事件不派发', () => {
    const onEscape = vi.fn()
    const onArrow = vi.fn()
    openWith(null, { onEscape, onArrow })

    dispatchKey('Escape', { isComposing: true })
    dispatchKey('Escape', { defaultPrevented: true })
    dispatchKey('ArrowRight', { defaultPrevented: true })
    expect(onEscape).not.toHaveBeenCalled()
    expect(onArrow).not.toHaveBeenCalled()
  })

  it('canHandle 返回 false 时不吞 Escape 或方向键（如切到预览页后的画布灯箱）', () => {
    const onEscape = vi.fn()
    const onArrow = vi.fn()
    openWith(cell, { canHandle: () => false, onEscape, onArrow })

    const esc = dispatchKey('Escape')
    const arrow = dispatchKey('ArrowRight')
    expect(onEscape).not.toHaveBeenCalled()
    expect(onArrow).not.toHaveBeenCalled()
    expect(esc.preventDefault).not.toHaveBeenCalled()
    expect(esc.stopPropagation).not.toHaveBeenCalled()
    expect(arrow.preventDefault).not.toHaveBeenCalled()
  })

  it('方向键只派给栈顶层，全部关闭后不吞键', () => {
    const lowerArrow = vi.fn()
    const topArrow = vi.fn()
    openWith(cell, { onArrow: lowerArrow })
    const top = openWith(null, { onArrow: topArrow })

    const left = dispatchKey('ArrowLeft')
    expect(topArrow).toHaveBeenLastCalledWith(-1, left)
    expect(left.preventDefault).toHaveBeenCalledTimes(1)
    expect(lowerArrow).not.toHaveBeenCalled()

    top.close()
    const right = dispatchKey('ArrowRight')
    expect(lowerArrow).toHaveBeenCalledWith(1, right)

    opened.splice(0).forEach((handle) => handle.close())
    const afterClose = dispatchKey('Escape')
    expect(afterClose.preventDefault).not.toHaveBeenCalled()
  })

  it('非模态 openModalEscapeHandler：不盖住工作区、不触发打开手势打断，但与模态共用栈顶 Escape 派发且 canHandle 收到 event', () => {
    const openedEvents: Array<Element | null> = []
    const off = onModalInputLayerOpened((covers) => openedEvents.push(covers))
    const panelEscape = vi.fn()
    const modalEscape = vi.fn()
    const seenEvents: Array<KeyboardEvent | undefined> = []

    const panel = openModalEscapeHandler({
      canHandle: (event) => {
        seenEvents.push(event)
        return true
      },
      onEscape: panelEscape,
    })
    opened.push(panel)

    try {
      expect(modalInputLayerCovers(inside)).toBe(false)
      expect(modalInputLayerCovers(outside)).toBe(false)
      expect(openedEvents).toEqual([])

      const modal = openWith(cell, { onEscape: modalEscape })
      expect(modalInputLayerCovers(inside)).toBe(true)
      expect(openedEvents).toEqual([cell])

      const firstEsc = dispatchKey('Escape')
      expect(modalEscape).toHaveBeenCalledTimes(1)
      expect(panelEscape).not.toHaveBeenCalled()
      expect(firstEsc.preventDefault).toHaveBeenCalledTimes(1)
      expect(firstEsc.stopPropagation).toHaveBeenCalledTimes(1)

      modal.close()
      const secondEsc = dispatchKey('Escape')
      expect(panelEscape).toHaveBeenCalledTimes(1)
      expect(seenEvents).toEqual([secondEsc])
      expect(secondEsc.preventDefault).toHaveBeenCalledTimes(1)
      expect(secondEsc.stopPropagation).toHaveBeenCalledTimes(1)
    } finally {
      off()
    }
  })
})
