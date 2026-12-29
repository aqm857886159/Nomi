// @vitest-environment jsdom
// F6-B 二分：创作页浮窗拖头部不动。真 react-rnd + 真 react-reverse-portal + 真 ShellAgentHost。
import React, { act } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../design', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const Pass = ({ children }: { children?: unknown }) => children ?? null
  return { ...actual, Tooltip: Pass, TooltipTrigger: Pass, TooltipContent: () => null, TooltipProvider: Pass, NomiAgentFigure: () => null }
})
import { ShellAgentHost } from './ShellAgentHost'
import { AgentPanelHeaderSlotContext } from './agentPanelHeaderSlot'
import { EDGE_GAP, FLOAT_MIN, chooseAgentPlacement, useAgentFormStore } from './agentFormStore'
import { useGenerationViewStore } from '../../../workbench/generation/list/generationViewStore'
import { BOTTOM_DOCK_ATTR } from '../../../workbench/generation/workspaceBottomDocks'

class StubResizeObserver { observe() {} unobserve() {} disconnect() {} }
;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = StubResizeObserver

function Agent(): React.ReactElement {
  const slot = React.useContext(AgentPanelHeaderSlotContext)
  return (
    <div data-v4-panel>
      <div data-testid="header" className={slot?.dragHandleClassName}>header</div>
      <div data-testid="body">body</div>
    </div>
  )
}

function mouse(target: Element | Document, type: string, x: number, y: number): void {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
}

async function dragHeader(surface: "creation" | "generation", withLayerTarget: boolean, grab: "header" | "body" = "header"): Promise<boolean> {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1200 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 800 })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const layer = document.createElement('div')
  document.body.appendChild(layer)
  const root = createRoot(container)
  useAgentFormStore.setState((s) => ({ bySurface: { ...s.bySurface, [surface]: { ...s.bySurface[surface], float: null } } }))
  const Harness = (): React.ReactElement => {
    const [dock] = React.useState<HTMLDivElement | null>(null)
    const [lt, setLt] = React.useState<HTMLDivElement | null>(null)
    React.useLayoutEffect(() => { setLt(withLayerTarget ? (layer as HTMLDivElement) : null) }, [])
    return <ShellAgentHost surface={surface} dockTarget={dock} layerTarget={withLayerTarget ? lt : undefined} agent={<Agent />} />
  }
  flushSync(() => root.render(<Harness />))
  flushSync(() => chooseAgentPlacement(surface, 'float'))
  await new Promise((r) => setTimeout(r, 50))
  const el = document.querySelector(`[data-testid="${grab}"]`)
  if (!el) throw new Error('no header: ' + document.body.innerHTML.slice(0, 400))
  mouse(el, 'mousedown', 400, 300)
  const started = document.body.classList.contains('react-draggable-transparent-selection')
  mouse(document, 'mouseup', 400, 300)
  root.unmount()
  container.remove(); layer.remove()
  return started
}

describe('F6-B 浮窗：按住头部起拖，两页走同一路径', () => {
  for (const [surface, layer] of [['creation', false], ['generation', true]] as const) {
    it(`${surface}${layer ? '（工作区给浮层位）' : '（外壳自己那一层）'}：头部按下 → react-rnd 起拖`, async () => {
      expect(await dragHeader(surface, layer)).toBe(true)
    })
  }
  it('正文按下不起拖', async () => {
    expect(await dragHeader('creation', false, 'body')).toBe(false)
  })
})

it('画布默认浮窗让开同列工具条，列表和手动摆放仍用完整的浮层位', () => {
  const workspace = document.createElement('div')
  workspace.className = 'workbench-generation'
  const layer = document.createElement('div')
  const toolbar = document.createElement('div')
  toolbar.setAttribute(BOTTOM_DOCK_ATTR, 'true')
  workspace.append(layer, toolbar)
  document.body.appendChild(workspace)
  const container = document.createElement('div')
  const root = createRoot(container)
  const stage = new DOMRect(60, 44, 644, 540)
  const bar = new DOMRect(367, 528, 273, 40)
  Object.defineProperties(layer, { clientWidth: { value: stage.width }, clientHeight: { value: stage.height } })
  layer.getBoundingClientRect = () => stage
  toolbar.getBoundingClientRect = () => bar
  const forms = useAgentFormStore.getState()
  const view = useGenerationViewStore.getState()
  const panel = () => layer.querySelector('[data-agent-float]')!.parentElement!
  try {
    useAgentFormStore.setState(useAgentFormStore.getInitialState(), true)
    view.setView('canvas')
    chooseAgentPlacement('generation', 'float')
    flushSync(() => root.render(<ShellAgentHost surface="generation" dockTarget={null} layerTarget={layer} agent={<Agent />} />))
    const height = Number.parseFloat(panel().style.height)
    expect(height).toBeGreaterThanOrEqual(FLOAT_MIN.height)
    expect(height).toBe(bar.top - stage.top - 2 * EDGE_GAP)
    expect(useAgentFormStore.getState().bySurface.generation.float).toBeNull()

    flushSync(() => view.setView('list'))
    expect(Number.parseFloat(panel().style.height)).toBeGreaterThan(height)
    toolbar.getBoundingClientRect = () => new DOMRect(stage.left, bar.top, 120, bar.height)
    flushSync(() => view.setView('canvas'))
    expect(Number.parseFloat(panel().style.height)).toBeGreaterThan(height)
    flushSync(() => view.setView('list'))
    toolbar.getBoundingClientRect = () => bar
    flushSync(() => view.setView('canvas'))
    expect(Number.parseFloat(panel().style.height)).toBe(height)
    const manual = { x: 100, y: 52, width: 355, height: 480 }
    flushSync(() => forms.setFloatRect('generation', manual))
    expect(panel().style.height).toBe('480px')
    expect(panel().style.width).toBe('355px')
    expect(panel().style.transform).toContain('translate(100px,52px)')
  } finally {
    root.unmount()
    workspace.remove()
    useAgentFormStore.setState(forms, true)
    useGenerationViewStore.setState(view, true)
  }
})

it('900px 窄窗里角落列下的停靠块变高时，默认浮窗直接重量并让位，不靠外层尺寸变化触发', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const PreviousResizeObserver = globalThis.ResizeObserver
  const previousRaf = window.requestAnimationFrame
  const previousCancelRaf = window.cancelAnimationFrame
  const observed = new Map<Element, Set<() => void>>()
  class TrackingResizeObserver {
    private readonly callback: () => void
    constructor(callback: () => void) { this.callback = callback }
    observe(target: Element) {
      let set = observed.get(target)
      if (!set) { set = new Set(); observed.set(target, set) }
      set.add(this.callback)
    }
    unobserve(target: Element) { observed.get(target)?.delete(this.callback) }
    disconnect() {
      for (const set of observed.values()) set.delete(this.callback)
    }
  }
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = TrackingResizeObserver
  window.requestAnimationFrame = (callback) => { callback(0); return 1 }
  window.cancelAnimationFrame = () => {}

  const workspace = document.createElement('div')
  workspace.className = 'workbench-generation'
  const layer = document.createElement('div')
  const corner = document.createElement('div')
  corner.setAttribute('data-generation-corner-column', '')
  const miniPreview = document.createElement('div')
  miniPreview.setAttribute(BOTTOM_DOCK_ATTR, 'true')
  corner.append(miniPreview)
  workspace.append(layer, corner)
  document.body.appendChild(workspace)
  const container = document.createElement('div')
  const root = createRoot(container)
  // 900px 窗口 → 舞台宽 832px，默认浮窗宽 384 贴右（x=432..816），与右下迷你预览同列。
  const stage = new DOMRect(60, 44, 832, 620)
  let previewRect = new DOMRect(632, 600, 248, 28)
  Object.defineProperties(layer, { clientWidth: { value: stage.width }, clientHeight: { value: stage.height } })
  layer.getBoundingClientRect = () => stage
  miniPreview.getBoundingClientRect = () => previewRect
  const forms = useAgentFormStore.getState()
  const view = useGenerationViewStore.getState()
  const panel = () => layer.querySelector('[data-agent-float]')!.parentElement!
  try {
    useAgentFormStore.setState(useAgentFormStore.getInitialState(), true)
    view.setView('canvas')
    chooseAgentPlacement('generation', 'float')
    await act(() => { root.render(<ShellAgentHost surface="generation" dockTarget={null} layerTarget={layer} agent={<Agent />} />) })
    expect(Number.parseFloat(panel().style.height)).toBe(500)
    // 迷你预览从 28px 胶囊展开到 172px 实时窗（外层 workspace/layer 宽高不变）。
    previewRect = new DOMRect(632, 456, 248, 172)
    expect(observed.get(miniPreview)?.size ?? 0).toBeGreaterThan(0)
    await act(() => {
      for (const callback of observed.get(miniPreview) ?? []) callback()
    })
    expect(Number.parseFloat(panel().style.height)).toBe(previewRect.top - stage.top - 2 * EDGE_GAP)
  } finally {
    await act(() => { root.unmount() })
    workspace.remove()
    useAgentFormStore.setState(forms, true)
    useGenerationViewStore.setState(view, true)
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = PreviousResizeObserver
    window.requestAnimationFrame = previousRaf
    window.cancelAnimationFrame = previousCancelRaf
    vi.unstubAllGlobals()
  }
})
