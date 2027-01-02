// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { enComfyuiWorkflowPage, zhComfyuiWorkflowPage } from '../../../i18n/locales/comfyuiWorkflowPage'
import { bindConfirmDialogHost, type DialogRequest } from '../../../design/confirmDialogStore'
import { fitOffset, fitZoom, workflowTopologyKey } from '../comfyuiGraphGeometry'
import {
  assignRole, clearRole, fieldChoicesForNode, roleChoicesForNode, toggleField,
  type WorkflowAnalysis, type WorkflowBinding,
} from '../comfyuiWorkflowBinding'
import { buildWorkflowGraphView, type GraphInput, type GraphView } from '../comfyuiWorkflowGraphView'
import { ComfyuiWorkflowSettingsPage } from './ComfyuiWorkflowSettingsPage'
import { useWorkflowCatalog, type WorkflowDraft } from './useWorkflowCatalog'
import { WorkflowGraphCanvas } from './WorkflowGraphCanvas'

const analyzeComfyWorkflow = vi.fn()
vi.mock('./useWorkflowCatalog', () => ({ useWorkflowCatalog: vi.fn() }))

const prompt = { nodeId: '110', classType: 'CLIPTextEncodeSDXL', inputKey: 'text_g', value: 'sky' }
const width = { ...prompt, inputKey: 'width', value: 1024 }
const analysis: WorkflowAnalysis = {
  textInputs: [prompt], numericInputs: [width], widgetInputs: [width, prompt], imageInputs: [],
  outputNodes: [{ nodeId: '300', classType: 'SaveImage', kind: 'image' }],
  suggested: { promptNodeId: '110', promptInputKey: prompt.inputKey, outputNodeId: '300' },
}

function graphOf(count: number): GraphInput {
  const graph: GraphInput = {
    110: { class_type: prompt.classType, inputs: { text_g: prompt.value, width: width.value } },
    200: { class_type: 'Sampler', inputs: { positive: ['110', 0] } },
    300: { class_type: 'SaveImage', inputs: { images: ['200', 0] } },
  }
  for (let i = 3; i < count; i++) graph[400 + i] = { class_type: 'Source' }
  return graph
}

const small = graphOf(3)
const large = graphOf(65)
const baseView = buildWorkflowGraphView(small, {})

function BindingEditor({ graph }: { graph: GraphInput }) {
  const [binding, setBinding] = React.useState<WorkflowBinding>({})
  return (
    <WorkflowGraphCanvas
      workflowKey="local/a"
      view={buildWorkflowGraphView(graph, binding)}
      roleChoicesFor={(id) => roleChoicesForNode(analysis, binding, id)}
      fieldChoicesFor={(id) => fieldChoicesForNode(analysis, binding, id)}
      onPickRole={(nodeId, choice) => setBinding((current) => assignRole(current, choice.role, { nodeId, ...choice }))}
      onClearRole={(role) => setBinding((current) => clearRole(current, role))}
      onToggleField={(candidate) => setBinding((current) => toggleField(current, candidate))}
    />
  )
}

let root: Root
const frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0
const requestFrame = vi.fn((callback: FrameRequestCallback) => {
  frames.set(++nextFrame, callback)
  return nextFrame
})
const cancelFrame = vi.fn((id: number) => { frames.delete(id) })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  })))
  vi.stubGlobal('requestAnimationFrame', requestFrame)
  vi.stubGlobal('cancelAnimationFrame', cancelFrame)
  vi.stubGlobal('nomiDesktop', { modelCatalog: { analyzeComfyWorkflow } })
  analyzeComfyWorkflow.mockReturnValue({ ok: true, analysis })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  frames.clear()
  nextFrame = 0
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function render(content: React.ReactNode) {
  act(() => root.render(<MantineProvider env="test">{content}</MantineProvider>))
}

function element<T extends HTMLElement = HTMLElement>(selector: string, parent: ParentNode = document): T {
  const found = parent.querySelector<T>(selector)
  expect(found, selector).not.toBeNull()
  return found!
}

function flushFit() {
  const viewport = element('[role="application"]')
  const box = {
    width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}),
  }
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(box)
  expect(frames.size).toBeGreaterThan(0)
  act(() => {
    const queued = Array.from(frames.values())
    frames.clear()
    for (const callback of queued) callback(0)
  })
  // Fit must read the current layout even when the callback was created for an earlier graph.
  const { style } = element('[role="application"] > div')
  const content = { width: parseFloat(style.width), height: parseFloat(style.height) }
  const zoom = fitZoom(content, box)
  const { x, y } = fitOffset(content, box, zoom)
  expect(style.transform).toBe(`translate(${x}px, ${y}px) scale(${zoom})`)
  requestFrame.mockClear()
}

function click(target: HTMLElement) {
  act(() => {
    target.focus()
    target.click()
  })
}

const mode = () => element('[data-workflow-graph]').dataset.workflowGraph
const transform = () => element('[role="application"] > div').style.transform
const node = () => element('button[data-node-id="110"]')
const menu = () => document.querySelector<HTMLElement>('[role="menu"]')
const badge = () => i18n.t('comfyuiWorkflowPage.graph.exposedBadge', { count: 1 })

function openMenu() {
  click(node())
  const opened = element('[role="menu"]')
  expect(document.activeElement).toBe(opened)
  return opened
}

function expectFocusedMenu(opened: HTMLElement) {
  expect(menu()).toBe(opened)
  expect(document.activeElement).not.toBe(document.body)
  expect(opened.contains(document.activeElement)).toBe(true)
}

function showGraph() {
  expect(mode()).toBe('list')
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-workflow-graph] button'))
  const toggle = buttons.find((b) => b.textContent === i18n.t('comfyuiWorkflowPage.graph.showGraph'))
  expect(toggle).toBeInstanceOf(HTMLButtonElement)
  click(toggle!)
  expect(mode()).toBe('graph')
}

function zoomIn() {
  const fitted = transform()
  click(element('button[aria-label="' + i18n.t('comfyuiWorkflowPage.graph.zoomIn') + '"]'))
  expect(transform()).not.toBe(fitted)
  return transform()
}

describe('WorkflowGraphCanvas binding edits', () => {
  it.each([3, 65])('keeps graph zoom and menu focus across edits with %i nodes', (count) => {
    render(<BindingEditor graph={count > 60 ? large : small} />)
    if (count > 60) showGraph()
    flushFit()
    const zoomed = zoomIn()
    const opened = openMenu()
    const checkEdit = (selector: string, checked: boolean) => {
      const item = element(selector, opened)
      expect(item.getAttribute('aria-checked')).toBe(String(!checked))
      click(item)
      expectFocusedMenu(opened)
      expect(element(selector, opened).getAttribute('aria-checked')).toBe(String(checked))
      expect(mode()).toBe('graph')
      expect(requestFrame).not.toHaveBeenCalled()
      expect(transform()).toBe(zoomed)
    }
    checkEdit('[role="menuitemcheckbox"]', true)
    expect(node().textContent).toContain(badge())
    checkEdit('[role="menuitemradio"]', true)
    expect(node().textContent).toContain(i18n.t('comfyuiWorkflowPage.roles.prompt'))
    checkEdit('[role="menuitemradio"]', false)
    expect(node().textContent).not.toContain(i18n.t('comfyuiWorkflowPage.roles.prompt'))
  })

  it('keeps the list menu focused while exposing a field on a large graph', () => {
    render(<BindingEditor graph={large} />)
    expect(mode()).toBe('list')
    const opened = openMenu()
    click(element('[role="menuitemcheckbox"]', opened))
    expectFocusedMenu(opened)
    expect(element('[role="menuitemcheckbox"]', opened).getAttribute('aria-checked')).toBe('true')
    expect(node().textContent).toContain(badge())
    expect(mode()).toBe('list')
    expect(requestFrame).not.toHaveBeenCalled()
  })
})

function renderView(view: GraphView, workflowKey = 'local/a') {
  render(
    <WorkflowGraphCanvas
      view={view}
      workflowKey={workflowKey}
      roleChoicesFor={(id) => roleChoicesForNode(analysis, {}, id)}
      fieldChoicesFor={(id) => fieldChoicesForNode(analysis, {}, id)}
      onPickRole={vi.fn()}
      onClearRole={vi.fn()}
      onToggleField={vi.fn()}
    />,
  )
}

describe('WorkflowGraphCanvas reset identity', () => {
  it('keeps the same menu for reordered nodes, edges and new display metadata', () => {
    renderView(baseView)
    flushFit()
    const zoomed = zoomIn()
    const opened = openMenu()
    const updated = buildWorkflowGraphView(small, toggleField(analysis.suggested, width))
    updated.nodes = updated.nodes.map((n) => ({ ...n, title: 'alt', classType: 'Custom' })).reverse()
    updated.edges.reverse()
    expect(workflowTopologyKey(updated)).toBe(workflowTopologyKey(baseView))
    renderView(updated)
    expectFocusedMenu(opened)
    expect(requestFrame).not.toHaveBeenCalled()
    expect(transform()).toBe(zoomed)
  })

  it('closes the menu and fits on a workflow switch with identical topology', () => {
    renderView(baseView)
    flushFit()
    const fitted = transform()
    zoomIn()
    openMenu()
    renderView(baseView, 'local/b')
    expect(menu()).toBeNull()
    expect(mode()).toBe('graph')
    expect(requestFrame).toHaveBeenCalledOnce()
    flushFit()
    expect(transform()).toBe(fitted)
  })

  const [first, ...rest] = baseView.nodes
  const [edge, ...others] = baseView.edges
  it.each<[string, Partial<GraphView>]>([
    ['add node', { nodes: [...baseView.nodes, { ...first, nodeId: '400', row: 1 }] }],
    ['remove node', { nodes: baseView.nodes.slice(0, -1) }],
    ['move column', { nodes: [{ ...first, column: 1 }, ...rest] }],
    ['move row', { nodes: [{ ...first, row: 1 }, ...rest] }],
    ['add edge', { edges: [...baseView.edges, { from: '110', to: '300' }] }],
    ['remove edge', { edges: others }],
    ['redirect edge', { edges: [{ ...edge, to: '300' }, ...others] }],
    ['column count', { columnCount: baseView.columnCount + 1 }],
    ['row count', { rowCount: baseView.rowCount + 1 }],
  ])('closes the menu and refits on topology change (%s)', (_, change) => {
    renderView(baseView)
    flushFit()
    const zoomed = zoomIn()
    openMenu()
    const next = { ...baseView, ...change }
    expect(workflowTopologyKey(next)).not.toBe(workflowTopologyKey(baseView))
    renderView(next)
    expect(menu()).toBeNull()
    expect(node().getAttribute('aria-expanded')).toBe('false')
    expect(mode()).toBe('graph')
    expect(requestFrame).toHaveBeenCalledOnce()
    flushFit()
    expect(transform()).not.toBe(zoomed)
  })

  it('restores the default mode across the 60-node threshold and on large workflow switches', () => {
    const sixty = buildWorkflowGraphView(graphOf(60), {})
    const sixtyOne = buildWorkflowGraphView(graphOf(61), {})
    renderView(sixty)
    expect(mode()).toBe('graph')
    flushFit()
    openMenu()
    renderView(sixtyOne)
    expect(menu()).toBeNull()
    expect(mode()).toBe('list')
    expect(frames.size).toBe(0)
    showGraph()
    flushFit()
    openMenu()
    renderView(sixtyOne, 'local/b')
    expect(menu()).toBeNull()
    expect(mode()).toBe('list')
    expect(frames.size).toBe(0)
    openMenu()
    requestFrame.mockClear()
    renderView(sixty, 'local/b')
    expect(menu()).toBeNull()
    expect(mode()).toBe('graph')
    expect(requestFrame).toHaveBeenCalledOnce()
    flushFit()
  })
})

const draft: WorkflowDraft = { text: JSON.stringify(small), binding: analysis.suggested }
function renderCatalog(
  ready: boolean,
  current: WorkflowDraft | null = draft,
  callbacks: Pick<React.ComponentProps<typeof ComfyuiWorkflowSettingsPage>, 'onVerificationRequested' | 'workflowResume'> & { onClose?: () => void } = {},
) {
  vi.mocked(useWorkflowCatalog).mockReturnValue({
    ready, loadError: null, reachable: true, refresh: vi.fn(),
    backends: [{ vendorKey: 'remote', name: 'remote', baseUrl: '', workflowCount: 1, reachable: true, removable: false }],
    workflows: ['a', 'b'].map((modelKey) => ({
      modelKey, labelZh: modelKey, fieldCount: 1, missing: null, missingFileNames: [], offline: false, builtin: false,
    })),
    draftOf: () => current,
    labelOf: (key) => key,
    vendorOf: () => 'comfyui-local',
    reconcileOf: () => null,
  })
  render(<ComfyuiWorkflowSettingsPage vendorKey="comfyui-local" initialModelKey="a" onClose={vi.fn()} onChanged={vi.fn()} {...callbacks} />)
}

const unsaved = () => element('main').textContent?.includes(i18n.t('comfyuiWorkflowPage.header.unsaved'))
const preview = () => element<HTMLTextAreaElement>('[data-workflow-preview] textarea')

describe('ComfyuiWorkflowSettingsPage catalog refresh', () => {
  it.each([false, true])('protects dirty fields and menu focus (stored binding changed = %s)', (changed) => {
    renderCatalog(true)
    flushFit()
    const opened = openMenu()
    click(element('[role="menuitemcheckbox"]', opened))
    const checkDraft = () => {
      expectFocusedMenu(opened)
      expect(unsaved()).toBe(true)
      expect(node().textContent).toContain(badge())
      expect(element('[role="menuitemcheckbox"]', opened).getAttribute('aria-checked')).toBe('true')
    }
    checkDraft()
    renderCatalog(false, null)
    checkDraft()
    renderCatalog(true, { ...draft, binding: changed ? {} : { ...draft.binding } })
    checkDraft()
    expect(analyzeComfyWorkflow).toHaveBeenCalledOnce()
  })

  it('keeps a clean preview and open menu on refresh, then resets on sidebar selection', () => {
    renderCatalog(true)
    flushFit()
    act(() => {
      const input = preview()
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'sunset')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(preview().value).toBe('sunset')
    expect(unsaved()).toBe(false)
    const opened = openMenu()
    renderCatalog(false, null)
    expectFocusedMenu(opened)
    renderCatalog(true, { ...draft, binding: { ...draft.binding } })
    expectFocusedMenu(opened)
    expect(unsaved()).toBe(false)
    expect(preview().value).toBe('sunset')
    expect(analyzeComfyWorkflow).toHaveBeenCalledOnce()

    const other = element('[data-workflow-key="b"]')
    click(other)
    expect(other.getAttribute('aria-current')).toBe('true')
    expect(menu()).toBeNull()
    expect(preview().value).toBe('')
    expect(analyzeComfyWorkflow).toHaveBeenCalledTimes(2)
  })

  it('hydrates changed saved bindings when clean and retries after a missing draft', () => {
    renderCatalog(true)
    expect(preview().value).toBe('')
    renderCatalog(false)
    renderCatalog(true, { ...draft, binding: {} })
    expect(document.querySelector('[data-workflow-preview] textarea')).toBeNull()
    expect(analyzeComfyWorkflow).toHaveBeenCalledTimes(2)
    renderCatalog(false)
    renderCatalog(true, null)
    expect(document.querySelector('[data-workflow-preview]')).toBeNull()
    renderCatalog(false)
    renderCatalog(true, { ...draft, binding: {} })
    expect(node().getAttribute('aria-expanded')).toBe('false')
    expect(analyzeComfyWorkflow).toHaveBeenCalledTimes(3)
  })

  it.each(['unsupported', 'invalid'])('invalidates the loaded draft after %s analysis', (failure) => {
    renderCatalog(true)
    flushFit()
    const opened = openMenu()
    click(element('[role="menuitemcheckbox"]', opened))
    expect(unsaved()).toBe(true)
    renderCatalog(false)
    analyzeComfyWorkflow.mockReturnValueOnce(failure === 'unsupported' ? undefined : { ok: false, error: failure })
    renderCatalog(true, { ...draft, text: JSON.stringify(graphOf(4)) })
    expect(document.querySelector('[data-workflow-preview]')).toBeNull()
    expect(element('main [role="alert"]').textContent).toBeTruthy()
    renderCatalog(false)
    renderCatalog(true)
    expect(preview().value).toBe('')
    expect(unsaved()).toBe(false)
    expect(analyzeComfyWorkflow).toHaveBeenCalledTimes(3)
  })
})

const draftName = () => element<HTMLInputElement>('main input[aria-label]')
function rename(value: string) {
  act(() => {
    const input = draftName()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ComfyuiWorkflowSettingsPage unsaved edits', () => {
  const dialogs: DialogRequest[] = []
  beforeEach(() => {
    dialogs.length = 0
    bindConfirmDialogHost((request) => dialogs.push(request))
  })
  afterEach(() => { bindConfirmDialogHost(null) })

  it('asks once before switching, keeps both edits on cancel and drops them only on discard', async () => {
    renderCatalog(true)
    flushFit()
    rename('draft')
    click(element('[role="menuitemcheckbox"]', openMenu()))
    click(element('[data-workflow-key="a"]'))
    expect(dialogs).toHaveLength(0)
    const other = element('[data-workflow-key="b"]')
    click(other)
    click(other)
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0]).toMatchObject({
      confirmLabel: i18n.t('settings.unsaved.scopeDiscardConfirm'),
      message: i18n.t('settings.unsaved.scopeDiscardMessage', { scope: 'draft' }), danger: true,
    })
    await act(async () => dialogs[0].resolve(false))
    expect(draftName().value).toBe('draft')
    expect(node().textContent).toContain(badge())
    expect(unsaved()).toBe(true)
    click(other)
    await act(async () => dialogs[1].resolve(true))
    expect(other.getAttribute('aria-current')).toBe('true')
    expect(draftName().value).toBe('b')
    expect(node().textContent).not.toContain(badge())
    expect(unsaved()).toBe(false)
  })

  it('keeps only the top-right close button in the header (no duplicate left back button)', () => {
    renderCatalog(true, draft)
    const headerButtons = [...document.querySelectorAll('header button')]
    expect(headerButtons).toHaveLength(1)
    expect(headerButtons[0]?.getAttribute('aria-label')).toBe(i18n.t('comfyuiWorkflowPage.close'))
    expect(headerButtons[0]?.getAttribute('title')).toBe(i18n.t('comfyuiWorkflowPage.close'))
    expect('back' in zhComfyuiWorkflowPage).toBe(false)
    expect('back' in enComfyuiWorkflowPage).toBe(false)
    const oldBackLabel = i18n.t('modelSetup.integrationSelfCheckBack')
    for (const rel of [
      'tests/ux/_comfyWorkflowMacGestures.mjs',
      'tests/ux/_comfyWorkflowZoom.mjs',
      'src/devlab/designLab/primitivesSurfaces/__snapshots__/ps-42-comfy-dialog.snap',
    ]) {
      const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8')
      expect(content, `${rel} 不应再点已删除的旧返回按钮`).not.toContain(oldBackLabel)
    }
    expect(
      fs.readFileSync(path.join(process.cwd(), 'src/devlab/designLab/primitivesSurfaces/__snapshots__/ps-42-comfy-dialog.snap'), 'utf8'),
    ).not.toContain('arrow-left')
  })

  it.each(['close', 'escape', 'backend'])('guards %s until discard', async (action) => {
    const onClose = vi.fn()
    renderCatalog(true, draft, { onClose })
    rename('draft')
    const leave = () => {
      if (action === 'escape') {
        act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
      } else if (action === 'backend') {
        click(element('[data-backend-key="remote"] button'))
      } else {
        click(element('header button[aria-label]'))
      }
    }
    leave()
    expect(dialogs).toHaveLength(1)
    await act(async () => dialogs[0].resolve(false))
    expect(onClose).not.toHaveBeenCalled()
    expect(draftName().value).toBe('draft')
    leave()
    await act(async () => dialogs[1].resolve(true))
    if (action === 'backend') {
      expect(vi.mocked(useWorkflowCatalog)).toHaveBeenLastCalledWith('remote', 0)
      expect(unsaved()).toBe(false)
    } else {
      expect(onClose).toHaveBeenCalledOnce()
    }
  })

  const prepared = { id: 'film-b', revision: 5, kind: 'comfyui-workflow', stage: 'ready_to_certify', ownerClientId: 'nomi' }
  const current = { target: 'verification', requestId: 'req-b', sessionId: prepared.id, revision: prepared.revision, ownerClientId: 'nomi' }
  const queued = [{ ...current, requestId: 'req-a', sessionId: 'film-a' }, { ...current, requestId: 'older', revision: 3 }, current]

  it.each([false, true])('only resumes the draft explicitly returned to this editor (switch=%s)', async switched => {
    const prepare = vi.fn(async (_input: Record<string, unknown>) => prepared)
    vi.stubGlobal('nomiDesktop', { modelCatalog: { analyzeComfyWorkflow }, onboarding: {
      integrationSessionPrepareComfy: prepare, integrationHandoffList: async () => queued,
    } })
    const resume = { sessionId: 'returned-a', revision: 3 }
    renderCatalog(true, draft, { workflowResume: { ...resume, name: 'edited a', binding: toggleField(analysis.suggested, width) } })
    expect(draftName().value).toBe('edited a')
    expect(node().textContent).toContain(badge())
    expect(unsaved()).toBe(false)
    if (switched) {
      click(element('[data-workflow-key="b"]'))
      expect(draftName().value).toBe('b')
      expect(node().textContent).not.toContain(badge())
    }
    rename('revision')
    await act(async () => click(element('[data-workflow-save]')))
    expect(prepare).toHaveBeenCalledOnce()
    expect(prepare.mock.calls[0][0].resume).toEqual(switched ? undefined : resume)
  })

  it('keeps the actual submission backend and queue request after switching inside the workflow editor', async () => {
    const prepare = vi.fn(async () => prepared)
    vi.stubGlobal('nomiDesktop', { modelCatalog: { analyzeComfyWorkflow }, onboarding: {
      integrationSessionPrepareComfy: prepare, integrationHandoffList: async () => queued,
    } })
    const requested = vi.fn()
    renderCatalog(true, draft, { onVerificationRequested: requested })
    click(element('[data-backend-key="remote"] button'))
    click(element('[data-workflow-key="b"]'))
    rename('film')
    await act(async () => click(element('[data-workflow-save]')))
    expect(prepare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ vendorKey: 'remote', modelKey: 'b' }))
    expect(requested).toHaveBeenCalledExactlyOnceWith({ vendorKey: 'remote', modelKey: 'b', handoff: current })
  })

  it.each(['retired', 'running', 'invalid'])('keeps the draft open when verification is %s', async (state) => {
    const receipt = state === 'running' ? { ...prepared, stage: 'certifying' } : state === 'invalid' ? {} : prepared
    vi.stubGlobal('nomiDesktop', { modelCatalog: { analyzeComfyWorkflow }, onboarding: {
      integrationSessionPrepareComfy: async () => receipt, integrationHandoffList: async () => queued.slice(0, 2),
    } })
    const onClose = vi.fn()
    const onVerificationRequested = vi.fn()
    renderCatalog(true, draft, { onClose, onVerificationRequested })
    rename('film')
    await act(async () => click(element('[data-workflow-save]')))
    expect(onClose).not.toHaveBeenCalled()
    expect(onVerificationRequested).not.toHaveBeenCalled()
    expect(unsaved()).toBe(true)
    expect(draftName().value).toBe('film')
    const reason = state === 'running' ? i18n.t('modelSetup.integrationWorkflowRunning') : i18n.t('modelSetup.integrationUnavailable')
    expect(element('main [role="alert"]').textContent).toContain(reason)
  })

  it.each(['unchanged', 'rename', 'field', 'revisit'])('only hands off the draft that started saving (%s)', async (change) => {
    let finish!: () => void
    const prepare = vi.fn(() => new Promise<typeof prepared>((resolve) => { finish = () => resolve(prepared) }))
    vi.stubGlobal('nomiDesktop', { modelCatalog: { analyzeComfyWorkflow }, onboarding: {
      integrationSessionPrepareComfy: prepare, integrationHandoffList: async () => queued,
    } })
    const onClose = vi.fn()
    const onVerificationRequested = vi.fn()
    renderCatalog(true, draft, { onClose, onVerificationRequested })
    flushFit()
    rename('first')
    click(element('[data-workflow-save]'))
    expect(prepare).toHaveBeenCalledOnce()
    expect(element<HTMLButtonElement>('[data-workflow-test-run]').disabled).toBe(true)
    if (change === 'rename') rename('second')
    if (change === 'field') click(element('[role="menuitemcheckbox"]', openMenu()))
    if (change === 'revisit') {
      click(element('[data-workflow-key="b"]'))
      expect(dialogs).toHaveLength(1)
      await act(async () => dialogs[0].resolve(true))
      click(element('[data-workflow-key="a"]'))
      rename('first')
    }
    await act(async () => finish())
    expect(unsaved()).toBe(change !== 'unchanged')
    expect(onClose).toHaveBeenCalledTimes(change === 'unchanged' ? 1 : 0)
    expect(onVerificationRequested.mock.calls).toEqual(change === 'unchanged' ? [[{ vendorKey: 'comfyui-local', modelKey: 'a', handoff: current }]] : [])
    expect(draftName().value).toBe(change === 'rename' ? 'second' : 'first')
  })
})
