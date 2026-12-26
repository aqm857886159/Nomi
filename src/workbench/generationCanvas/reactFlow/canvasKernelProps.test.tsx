// @vitest-environment jsdom
import { act, createElement } from 'react'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactFlow, type AriaLabelConfig, type Node } from '@xyflow/react'
import i18n from '../../../i18n'
import { resources } from '../../../i18n/resources'
import { applyNomiColorScheme } from '../../../theme/colorScheme'
import { reportCanvasKernelError, resetCanvasKernelErrorLogForTest, useCanvasKernelAriaLabels } from './canvasKernelProps'

// 登记 docs/engineering/framework-boundaries.json → xyflow-react → ReactFlowProps 的三格裁决，这里钉「主人真的接上了」：
// onError → 渲染层日志主人（真内核报的错一路进到桥）；ariaLabelConfig → 画布文案（zh / en 两轨）；
// forceColorMode 不传 → 内核跟着 <html data-theme> 走（上游样式表那条规则还在、主题主人仍写 data-theme）。
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let container: HTMLElement | null = null
let root: ReturnType<typeof createRoot> | null = null
const report = vi.fn()

beforeEach(() => {
  resetCanvasKernelErrorLogForTest()
  report.mockClear()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.assign(window, { nomiDesktop: { log: { report } } })
})

afterEach(async () => {
  act(() => root?.unmount())
  container?.remove()
  container = null
  root = null
  Reflect.deleteProperty(window, 'nomiDesktop')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

function mount(element: React.ReactElement): HTMLElement {
  container = document.createElement('div')
  container.style.width = '800px'
  container.style.height = '600px'
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(element))
  return container
}

const KERNEL_ERROR_EVENT = 'canvas-kernel-error'

function kernelErrorEntries(): Array<{ level: string; event: string; fields?: Record<string, unknown> }> {
  return report.mock.calls.map(([entry]) => entry).filter((entry) => entry.event === KERNEL_ERROR_EVENT)
}

describe('onError → 渲染层日志主人', () => {
  it('真内核报的错（缺节点类型 error003）进到桥上的 log.report，码与原文走标量字段', () => {
    const nodes: Node[] = [{ id: 'n1', type: 'no-such-type', position: { x: 0, y: 0 }, data: {} }]
    mount(createElement(ReactFlow, { nodes, edges: [], onError: reportCanvasKernelError }))
    // jsdom 里容器量不出尺寸，内核另报一条 004（容器宽高为 0）——同样进日志，这里只认 003 那条。
    const missingType = kernelErrorEntries().find((entry) => entry.fields?.kernelCode === '003')
    expect(missingType).toMatchObject({ level: 'warn', event: KERNEL_ERROR_EVENT })
    expect(String(missingType?.fields?.detail)).toContain('no-such-type')
  })

  it('同一条报错只记一次（有些报错跟着每帧重渲走），不同的码照记', () => {
    reportCanvasKernelError('008', 'Couldn\'t create edge for source handle id: "a"')
    reportCanvasKernelError('008', 'Couldn\'t create edge for source handle id: "a"')
    reportCanvasKernelError('008', 'Couldn\'t create edge for source handle id: "b"')
    reportCanvasKernelError('004', 'The React Flow parent container needs a width and a height to render the graph.')
    expect(kernelErrorEntries().map((entry) => entry.fields?.kernelCode)).toEqual(['008', '008', '004'])
  })

  it('反证：不接 onError 时内核报错进不了日志（正式版默认只在 development 打 console）', () => {
    const nodes: Node[] = [{ id: 'n1', type: 'no-such-type', position: { x: 0, y: 0 }, data: {} }]
    mount(createElement(ReactFlow, { nodes, edges: [] }))
    expect(kernelErrorEntries()).toHaveLength(0)
  })
})

/** 词典里的值（按语言取，不抄文案）。 */
function dict(language: 'zh-CN' | 'en', key: typeof NODE_DESCRIPTION_KEY | typeof EDGE_DESCRIPTION_KEY): string {
  return resources[language].translation.generationCommon.canvas.aria.kernel[key]
}
const NODE_DESCRIPTION_KEY = 'nodeDescription'
const EDGE_DESCRIPTION_KEY = 'edgeDescription'
/** 内核缺省英文（@xyflow/system defaultAriaLabelConfig），换掉了就不该再出现。 */
const KERNEL_DEFAULT_NODE_DESCRIPTION = 'Press enter or space to select a node. You can then use the arrow keys to move the node around. Press delete to remove it and escape to cancel.'

function captureAriaLabels(): () => AriaLabelConfig {
  let latest: AriaLabelConfig | null = null
  function Probe(): null {
    latest = useCanvasKernelAriaLabels()
    return null
  }
  mount(createElement(Probe))
  return () => latest!
}

describe('ariaLabelConfig → 画布文案，跟界面语言走', () => {
  it('zh：节点读屏说明与移动播报是中文', async () => {
    await i18n.changeLanguage('zh-CN')
    const labels = captureAriaLabels()
    expect(labels()['node.a11yDescription.default']).toBe(dict('zh-CN', NODE_DESCRIPTION_KEY))
    expect(labels()['node.a11yDescription.default']).not.toBe(dict('en', NODE_DESCRIPTION_KEY))
    expect(labels()['node.a11yDescription.ariaLiveMessage']({ direction: 'left', x: 10, y: 20 }))
      .toBe('选中的节点已向左移动，新位置 x：10，y：20')
  })

  it('en：切到英文后同一张表换成英文（不是内核默认的 "Press enter or space…"）', async () => {
    await i18n.changeLanguage('zh-CN')
    const labels = captureAriaLabels()
    await act(async () => { await i18n.changeLanguage('en') })
    expect(labels()['edge.a11yDescription.default']).toBe(dict('en', EDGE_DESCRIPTION_KEY))
    expect(labels()['edge.a11yDescription.default']).not.toBe(dict('zh-CN', EDGE_DESCRIPTION_KEY))
    expect(labels()['node.a11yDescription.ariaLiveMessage']({ direction: 'up', x: 1, y: 2 }))
      .toBe('Moved selected node up. New position, x: 1, y: 2')
  })

  it('真内核把文案写进读屏说明节点（zh）', async () => {
    await i18n.changeLanguage('zh-CN')
    function Canvas(): React.ReactElement {
      const ariaLabelConfig = useCanvasKernelAriaLabels()
      return createElement(ReactFlow, { id: 'kernel-aria', nodes: [], edges: [], ariaLabelConfig })
    }
    const host = mount(createElement(Canvas))
    const description = host.querySelector('#react-flow__node-desc-kernel-aria')?.textContent
    expect(description).toBe(dict('zh-CN', NODE_DESCRIPTION_KEY))
    expect(description).not.toBe(KERNEL_DEFAULT_NODE_DESCRIPTION)
  })
})

describe('光暗：不传 forceColorMode，内核跟着主题主人写的 <html data-theme> 走', () => {
  it('上游样式表仍按 [data-theme] 给 .react-flow 定 color-scheme，主题主人仍写 data-theme', () => {
    const css = readFileSync(createRequire(import.meta.url).resolve('@xyflow/react/dist/style.css'), 'utf8')
    expect(css).toMatch(/\[data-theme='dark'\] \.react-flow,[^{]*\{\s*color-scheme: dark;/)
    expect(css).toMatch(/\[data-theme='light'\] \.react-flow,[^{]*\{\s*color-scheme: light;/)
    applyNomiColorScheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    applyNomiColorScheme('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('不传颜色模式时内核根节点不带 light / dark 类（否则会盖过 data-theme）', () => {
    const host = mount(createElement(ReactFlow, { nodes: [], edges: [] }))
    const flow = host.querySelector('.react-flow')
    expect(flow).not.toBeNull()
    expect(flow!.classList.contains('light')).toBe(false)
    expect(flow!.classList.contains('dark')).toBe(false)
  })
})
