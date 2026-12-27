// @vitest-environment jsdom
// F6-B 二分：创作页浮窗拖头部不动。真 react-rnd + 真 react-reverse-portal + 真 ShellAgentHost。
import React from 'react'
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
import { chooseAgentPlacement, useAgentFormStore } from './agentFormStore'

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
