// @vitest-environment jsdom
/**
 * 画布那一格「点不点得动」只由 GenerationWorkspace 一处算（2026-12-17 夜跑单步档红的根）。
 *
 * 创作者要的：列表里点开大图、不关、直接点顶栏切回画布，画布照样能点；大图盖在画布上时，下面点不到、Tab 进不去，关掉就恢复。
 * 旧做法是大图自己在打开时记下画布格每个孩子的 inert、关闭时原样写回：从列表开、在画布关，它把「列表开着时画布该不可交互」
 * 那一刻的 true 写回了已经回到前台的画布，画布看得见、整块点不动。
 *
 * jsdom 没实现 `inert` 的 IDL 属性（只有内容属性），这里按 HTML 规范补上反射（Chromium 行为），否则旧写法在测试里写的是个普通字段，
 * 复现不出真窗里的样子。focus 被 inert 挡住这件事 jsdom 也不做，所以焦点那条记的是「调 focus 的那一刻目标还在不在 inert 里」。
 */
import React, { act } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import GenerationWorkspace from './GenerationWorkspace'
import { GenerationPageLayer } from './pageLayer'
import { useGenerationViewStore } from './list/generationViewStore'
import NodeMediaPreviewDialog from '../generationCanvas/nodes/NodeMediaPreviewDialog'
import { useModalInputLayer } from '../../design/modalInputLayer'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
// 列表块换成一个会摆大图的替身：大图组件本身是真的（它 portal 进画布格、登记模态层）。时间轴面板不参与。
const listSlot = vi.hoisted(() => ({ render: (): React.ReactNode => null }))
vi.mock('../../ui/chunkBoundary', () => ({
  lazyWithChunkBoundary: (label: string) => (label === 'i18n:generationList.aria' ? () => listSlot.render() : () => null),
}))
vi.mock('../ai/pointer/NodePointerReturnDock', async () => {
  const ReactModule = await import('react')
  return { NodePointerReturnDock: () => ReactModule.createElement('button', { type: 'button', 'data-testid': 'return-dock' }, 'back') }
})

beforeAll(() => {
  if (!('inert' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'inert', {
      configurable: true,
      get(this: HTMLElement) { return this.hasAttribute('inert') },
      set(this: HTMLElement, value: unknown) { this.toggleAttribute('inert', Boolean(value)) },
    })
  }
})

function PreviewOpener({ initiallyOpen = false }: { initiallyOpen?: boolean }): React.JSX.Element {
  const [open, setOpen] = React.useState(initiallyOpen)
  return (
    <>
      <button type="button" data-testid="opener" onClick={() => setOpen(true)}>open</button>
      {open ? <NodeMediaPreviewDialog mediaType="image" url="nomi-local://shot.png" title="shot" onClose={() => setOpen(false)} /> : null}
    </>
  )
}

/** 分镜裁切、截图框选的样子：只登记「盖住画布格」、portal 进格里，自己不碰焦点。 */
function CellCover({ onClose }: { onClose: () => void }): React.JSX.Element | null {
  const viewport = document.querySelector<HTMLElement>('.workbench-generation__canvas')
  useModalInputLayer(Boolean(viewport), viewport, { priority: 9000 })
  return viewport ? createPortal(<button type="button" data-testid="cover-close" onClick={onClose}>done</button>, viewport) : null
}

function CoverOpener(): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  return (
    <>
      <button type="button" data-testid="cover-opener" onClick={() => setOpen(true)}>cut</button>
      {open ? <CellCover onClose={() => setOpen(false)} /> : null}
    </>
  )
}

describe('画布格的 inert 只有 GenerationWorkspace 一个写入方', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  const q = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector)
  const inert = (element: Element | null) => Boolean(element?.closest('[inert]'))
  const dialog = () => q('.workbench-generation__canvas > [role="dialog"]')

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    useGenerationViewStore.setState({ view: 'canvas' })
    listSlot.render = () => null
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
  })

  it('旧案：列表里开着大图直接切回画布，画布能点', () => {
    const canvas = (
      <>
        <button type="button" data-testid="canvas-button">node</button>
        <GenerationPageLayer><button type="button" data-testid="page-layer-button">director</button></GenerationPageLayer>
      </>
    )
    act(() => root.render(<GenerationWorkspace canvas={canvas} active />))
    listSlot.render = () => <PreviewOpener initiallyOpen />
    act(() => useGenerationViewStore.getState().setView('list'))
    expect(dialog(), '列表里大图开着').not.toBeNull()
    expect(inert(q('[data-testid="canvas-button"]')), '列表开着时画布不可交互').toBe(true)

    act(() => useGenerationViewStore.getState().setView('canvas'))
    expect(dialog(), '列表卸载，大图跟着关').toBeNull()
    expect(inert(q('[data-testid="canvas-button"]')), '回到画布：节点能点').toBe(false)
    expect(inert(q('[data-testid="page-layer-button"]')), '回到画布：页内层能点').toBe(false)
    expect(inert(q('[data-testid="return-dock"]')), '回到画布：回到对话能点').toBe(false)
  })

  it.each([
    ['Esc', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['关闭按钮', () => q<HTMLButtonElement>('.workbench-generation__canvas > [role="dialog"] button')!.click()],
  ])('原用途：大图盖着画布时画布格里的东西都不可交互，按%s关掉就恢复、焦点回到原处', async (_label, close) => {
    const canvas = (
      <>
        {/* 真画布在这一格里声明自己是画布面：大图的 Esc 要先确认画布宿主在前台。 */}
        <div data-shortcut-surface="canvas"><PreviewOpener /></div>
        <GenerationPageLayer><button type="button" data-testid="page-layer-button">director</button></GenerationPageLayer>
      </>
    )
    act(() => root.render(<GenerationWorkspace canvas={canvas} active />))
    const opener = q<HTMLButtonElement>('[data-testid="opener"]')!
    opener.focus()
    act(() => opener.click())
    expect(dialog(), '大图开着').not.toBeNull()
    expect(inert(dialog()), '大图自己不能被盖住').toBe(false)
    for (const selector of ['[data-testid="opener"]', '[data-testid="page-layer-button"]', '[data-testid="return-dock"]', '[data-generation-agent-layer]']) {
      expect(inert(q(selector)), `${selector} 被大图盖着`).toBe(true)
    }

    const inertWhenFocused: boolean[] = []
    const realFocus = HTMLElement.prototype.focus
    const spy = vi.spyOn(opener, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      inertWhenFocused.push(inert(this))
      realFocus.call(this, options)
    })
    await act(async () => { close() })
    await act(async () => { await Promise.resolve() })
    spy.mockRestore()

    expect(dialog(), '大图关了').toBeNull()
    for (const selector of ['[data-testid="opener"]', '[data-testid="page-layer-button"]', '[data-testid="return-dock"]', '[data-generation-agent-layer]']) {
      expect(inert(q(selector)), `${selector} 恢复可交互`).toBe(false)
    }
    expect(inertWhenFocused, '焦点还回去的那一刻原处已经能接焦点').toEqual([false])
    expect(document.activeElement).toBe(opener)
  })

  it.each([
    ['焦点被 inert 挤掉（落到 body）：关掉后还给打开它的按钮', false],
    ['层开着时创作者把焦点挪到了格外：关掉后不抢回来', true],
  ])('原用途：自己不管焦点、只登记盖住画布格的层——%s', async (_label, focusMovedOutside) => {
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    act(() => root.render(<GenerationWorkspace canvas={<CoverOpener />} active />))
    const opener = q<HTMLButtonElement>('[data-testid="cover-opener"]')!
    opener.focus()
    act(() => opener.click())
    expect(inert(opener), '层开着：画布格里的东西不可交互').toBe(true)
    expect(inert(q('[data-testid="cover-close"]')), '层自己能点').toBe(false)
    // 真窗里获得焦点的元素一变 inert 就失焦、焦点落到 body；jsdom 不做这一步，这里照真窗补上。
    opener.blur()
    if (focusMovedOutside) outside.focus()

    await act(async () => { q<HTMLButtonElement>('[data-testid="cover-close"]')!.click() })
    await act(async () => { await Promise.resolve() })
    expect(q('[data-testid="cover-close"]'), '层关了').toBeNull()
    expect(inert(opener), '层关了：画布恢复可交互').toBe(false)
    expect(document.activeElement, focusMovedOutside ? '焦点留在创作者挪去的地方' : '焦点回到打开它的元素')
      .toBe(focusMovedOutside ? outside : opener)
    outside.remove()
  })
})
