// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../../design'
import i18n from '../../../i18n'
import type { Editor } from '@tiptap/react'
import { NomiEntryButton } from '../../../ui/app-shell/shell/ShellNomiEntry'
import { useNomiEntry } from '../../../ui/app-shell/shell/useNomiEntry'
import { collapseAgent } from '../../../ui/app-shell/shell/agentFormStore'
import { useResidentComposerContext } from '../resident/ResidentComposerContext'
import { createResidentCanvasDraft } from '../resident/residentContextSnapshot'
import { focusComposerEditor, useResidentComposerFocusRequest } from '../residentComposerFocus'
import { useGenerationCanvasReactFlowProjection } from '../../generationCanvas/reactFlow/useGenerationCanvasReactFlowProjection'
import { GenerationFlowHandleMenuScope } from '../../generationCanvas/reactFlow/generationFlowNodeContext'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useNodeExternalHighlightStore } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { classifyCanvasSelectionMode } from './agentPanelV4Logic'
import { AgentPanelV4Composer } from './AgentPanelV4Composer'
import { V4UserBubble } from './AgentPanelV4Message'
import type { V4ComposerReference } from './agentPanelV4Types'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
const draft = { id: 'canvas', subscribe: () => () => undefined, getSnapshot: () => 'Lighten this', write: () => undefined }
const node = (n: number): V4ComposerReference => ({
  id: `canvas-node:n${n}`, canvasNodeId: `n${n}`, kind: 'node', label: 'Shot', versionNo: n,
  cover: `nomi-local://asset/fixture/frame-${n}.png`, onRemove: vi.fn(),
})
const send = () => host.querySelector<HTMLButtonElement>('[data-v4-control="send"]')!
const chips = () => Array.from(document.querySelectorAll<HTMLElement>('[data-v4-chip="node"]'))
const enter = async (altKey = false) => act(async () => {
  host.querySelector('[data-v4-control="input"]')!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', altKey, bubbles: true, cancelable: true }),
  )
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await i18n.changeLanguage('zh-CN')
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

describe('canvas references in the resident assistant', () => {
  it('board:AnnotateToAgent/agent.selection-chip — removes the chosen namesake and preserves read-only history', async () => {
    const a = node(1)
    const b = node(2)
    const c = node(3)
    await act(async () => root.render(<TooltipProvider><AgentPanelV4Composer chips={[a, b, c]} /></TooltipProvider>))
    expect(send().disabled).toBe(true)
    expect(chips()).toHaveLength(3)
    expect(chips().every(el => el.classList.contains('size-7') && !el.textContent)).toBe(true)
    const second = chips()[1]!
    await act(async () => { second.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe('n2')
    expect(second.dataset.chipLit).toBe('true')
    await act(async () => { second.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
    expect(second.dataset.v4ChipId).toBe(b.id)
    expect(second.querySelector('img')?.getAttribute('src')).toBe(b.cover)
    expect(second.title).toContain('第 2 版')
    const remove = second.querySelector('button')!
    expect(remove.getAttribute('aria-label')).toContain('Shot')
    await act(async () => remove.click())
    expect(b.onRemove).toHaveBeenCalledTimes(1)
    expect(a.onRemove).not.toHaveBeenCalled()
    expect(c.onRemove).not.toHaveBeenCalled()
    await act(async () => { await i18n.changeLanguage('en') })
    await act(async () => root.render(<V4UserBubble text="Lighten this" darkMode chips={[a, { ...b, deleted: true }]} />))
    expect(chips()[0]?.textContent).toContain('Version 1')
    expect(chips()[1]?.textContent).toContain('Deleted')
    expect(chips()[1]?.querySelector('img')).toBeNull()
    expect(host.querySelector('[data-v4-chip] button, [data-v4-clear-canvas-selection]')).toBeNull()
  })

  it('opens the top-right toggle with the current selection and the caret in the composer', async () => {
    const { nodes, selectedNodeIds } = useGenerationCanvasStore.getState()
    const canvasDraft = createResidentCanvasDraft()
    function CanvasAssistant() {
      const entry = useNomiEntry('generation')
      const references = useResidentComposerContext('generation', [], key => key, vi.fn(), canvasDraft)
      const [editor, setEditor] = React.useState<Editor | null>(null)
      useResidentComposerFocusRequest(React.useCallback(() => focusComposerEditor(editor), [editor]))
      return <>
        <NomiEntryButton look={entry.look} pendingCount={entry.pendingCount} open={entry.open} label={entry.label} onClick={entry.toggle} />
        <div hidden={!entry.open}><AgentPanelV4Composer draft={draft} chips={references} onEditorReady={setEditor} /></div>
      </>
    }
    try {
      collapseAgent('generation')
      await act(async () => root.render(<TooltipProvider><CanvasAssistant /></TooltipProvider>))
      const toggle = host.querySelector<HTMLButtonElement>('[data-shell-nomi-entry]')!
      expect(toggle.getAttribute('aria-pressed')).toBe('false')
      const selection = ['n1', 'n2', 'n3']
      await act(async () => useGenerationCanvasStore.setState({
        nodes: selection.map((id, index) => ({
          id, kind: 'image', title: id, position: { x: 0, y: 0 },
          result: { id, type: 'image', url: node(index + 1).cover!, createdAt: 1 },
        })),
        selectedNodeIds: selection,
      }))
      const ids = () => chips().map(chip => chip.dataset.v4ChipId)
      const expected = selection.map(id => `canvas-node:${id}`)
      expect(ids()).toEqual(expected)
      toggle.focus()
      await act(async () => toggle.click())
      await act(async () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
      expect(toggle.getAttribute('aria-pressed')).toBe('true')
      expect(document.activeElement).toBe(host.querySelector('[data-v4-control="input"]'))
      expect(ids()).toEqual(expected)
      expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(selection)
    } finally {
      await act(async () => {
        collapseAgent('generation')
        useGenerationCanvasStore.setState({ nodes, selectedNodeIds })
      })
    }
  })

  it('lights the reference without replacing the selected flow node before a connection drag', async () => {
    const { selectedNodeIds } = useGenerationCanvasStore.getState()
    const selection = ['n1']
    const nodes = [{ id: 'n1', kind: 'image' as const, title: '1', position: { x: 0, y: 0 } }]
    const input = { nodes, selectedNodeIds: selection, edges: [], edgeNodeById: new Map(), selectedEdgeId: null, readOnly: false }
    const projected = vi.fn()
    function CanvasNode() {
      const { flowNodes } = useGenerationCanvasReactFlowProjection(input)
      projected(flowNodes[0])
      return <div data-hover-node-id="n1"><span className="react-flow__handle" /></div>
    }
    useGenerationCanvasStore.setState({ selectedNodeIds: selection })
    try {
      await act(async () => root.render(<TooltipProvider>
        <GenerationFlowHandleMenuScope open={vi.fn()}><CanvasNode /></GenerationFlowHandleMenuScope>
        <AgentPanelV4Composer chips={[node(1)]} />
      </TooltipProvider>))
      const original = projected.mock.lastCall![0]
      const handle = host.querySelector('.react-flow__handle')!
      await act(async () => { handle.dispatchEvent(new MouseEvent('pointermove', { bubbles: true })) })
      expect(chips()[0]!.dataset.chipLit).toBe('true')
      expect(projected.mock.lastCall![0]).toBe(original)
      await act(async () => { handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
      expect(chips()[0]!.dataset.chipLit).toBeUndefined()
      expect(projected.mock.lastCall![0]).toBe(original)
    } finally {
      await act(async () => useGenerationCanvasStore.setState({ selectedNodeIds }))
    }
  })

  it('tracks the selected card underneath the React Flow marquee without taking over drag events', async () => {
    const { selectedNodeIds } = useGenerationCanvasStore.getState()
    const refs = [node(1), node(2), node(3)]
    useGenerationCanvasStore.setState({ selectedNodeIds: ['n1', 'n2', 'n3'] })
    try {
      await act(async () => root.render(<TooltipProvider>
        <GenerationFlowHandleMenuScope open={vi.fn()}>
          <div data-hover-node-id="n2" />
          <div className="react-flow__nodesselection-rect" />
        </GenerationFlowHandleMenuScope>
        <AgentPanelV4Composer chips={refs} />
      </TooltipProvider>))
      const overlay = host.querySelector('.react-flow__nodesselection-rect')!
      const card = host.querySelector('[data-hover-node-id]')!
      const hit = vi.fn(() => [overlay, card])
      Object.defineProperty(document, 'elementsFromPoint', { value: hit, configurable: true })
      const move = (buttons: number) => act(async () => {
        overlay.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons }))
      })
      await move(1)
      expect(hit).not.toHaveBeenCalled()
      await move(0)
      expect(chips().map(el => el.dataset.chipLit)).toEqual([undefined, 'true', undefined])
      hit.mockReturnValue([overlay])
      await move(0)
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
    } finally {
      Reflect.deleteProperty(document, 'elementsFromPoint')
      useGenerationCanvasStore.setState({ selectedNodeIds })
    }
  })

  it('keeps a file-only draft without sending, confirming a price or stopping the run', async () => {
    const file: V4ComposerReference = { id: 'f', kind: 'file', label: 'brief.pdf', onRemove: vi.fn() }
    const submit = vi.fn(), stop = vi.fn(), confirm = vi.fn()
    const show = async (mode: 'reference' | 'running', text: string) => act(async () => {
      root.render(<TooltipProvider>
        <AgentPanelV4Composer draft={{ ...draft, getSnapshot: () => text }} mode={mode} chips={[file]}
          onSubmit={submit} onStop={stop} onEmptyEnter={confirm} />
      </TooltipProvider>)
    })
    await show('reference', '')
    await enter()
    await enter(true)
    await act(async () => send().click())
    expect(send().disabled).toBe(true)
    await show('running', '   ')
    expect(send().disabled).toBe(true)
    await act(async () => send().click())
    expect(submit).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
    expect(stop).not.toHaveBeenCalled()
    expect(file.onRemove).not.toHaveBeenCalled()
    await show('reference', 'Summarize this')
    expect(send().disabled).toBe(false)
    await enter()
    expect(submit).toHaveBeenCalledExactlyOnceWith('primary')
    expect(confirm).not.toHaveBeenCalled()
  })

  const blanks = () => Array.from({ length: 14 }, (_, i) => ({
    ...node(i + 1), label: i18n.t('agentPanelV4.canvasBlankCard'), cover: undefined, versionNo: undefined,
  }))

  it('keeps four covers visible and folds five covers or any mixed selection', () => {
    const covers = Array.from({ length: 5 }, (_, i) => node(i + 1))
    expect(classifyCanvasSelectionMode(covers.slice(0, 4))).toBe('thumbs')
    expect(classifyCanvasSelectionMode(covers)).toBe('stacked')
    expect(classifyCanvasSelectionMode([node(1), blanks()[1]!])).toBe('stacked')
    expect(classifyCanvasSelectionMode([blanks()[0]!])).toBe('single')
  })

  it('retains actual unnumbered canvas titles, including default and duplicate names', async () => {
    const items = ['图片', '图片', '封面', '镜 03', '空白卡'].map((label, i) => ({ ...blanks()[i]!, label }))
    await act(async () => root.render(<V4UserBubble text="Edit" chips={items} />))
    const summary = host.querySelector('[data-v4-chip-summary="node"]')!
    await act(async () => summary.querySelector('button')!.click())
    expect(chips().map(el => el.textContent)).toEqual(items.map(item => item.label))
    expect(document.querySelector('[data-v4-chip] button, [data-v4-clear-canvas-selection]')).toBeNull()
  })

  it.each([5, 14, 40])('previews the first three covers, opens all %i names and removes only the chosen card', async count => {
    const nodes = Array.from({ length: count }, (_, i) => ({
      ...node(i + 1), label: `镜 ${String(i + 1).padStart(2, '0')}`,
    }))
    await act(async () => root.render(<TooltipProvider><AgentPanelV4Composer draft={draft} chips={nodes} /></TooltipProvider>))
    expect(send().disabled).toBe(false)
    const pill = host.querySelector<HTMLButtonElement>('[data-v4-chip-summary="node"] [aria-expanded]')!
    expect(pill.textContent).toBe(i18n.t('agentPanelV4.canvasCards', { count }))
    expect(Array.from(pill.querySelectorAll('img'), img => img.getAttribute('src'))).toEqual(nodes.slice(0, 3).map(item => item.cover))
    expect(chips()).toHaveLength(0)
    await act(async () => pill.click())
    expect(pill.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('[role="dialog"]')?.contains(chips()[0]!)).toBe(true)
    expect(chips().map(el => el.textContent)).toEqual(nodes.map(item => item.label))
    expect(chips().map(el => el.querySelector('img')?.getAttribute('src'))).toEqual(nodes.map(item => item.cover))
    const last = chips().at(-1)!
    await act(async () => { last.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe(nodes.at(-1)!.canvasNodeId)
    await act(async () => last.querySelector('button')!.click())
    nodes.forEach((item, index) => expect(item.onRemove).toHaveBeenCalledTimes(index === count - 1 ? 1 : 0))
    await act(async () => pill.click())
    expect(chips()).toHaveLength(0)
    expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
  })

  it('folds blank cards, sends the full selection and clears only canvas references', async () => {
    const nodes = blanks()
    const file: V4ComposerReference = { id: 'f', kind: 'file', label: 'sample.png', onRemove: vi.fn() }
    const submit = vi.fn()
    const stop = vi.fn()
    const show = async (items: readonly V4ComposerReference[]) => act(async () => {
      root.render(<TooltipProvider>
        <AgentPanelV4Composer draft={draft} mode="running" chips={[file, ...items]} onSubmit={submit} onStop={stop} />
      </TooltipProvider>)
    })
    await show(nodes)
    expect(host.querySelector('[data-board="agent.selection-chip.over-limit"]')).toBeNull()
    expect(host.textContent).not.toMatch(/摘要|按需读取|只留前|Summaries of|on request|Keep first|图片/)
    expect(chips()).toHaveLength(0)
    const summary = host.querySelectorAll('[data-v4-chip-summary="node"]')
    expect(summary).toHaveLength(1)
    expect(summary[0]?.textContent).toContain(i18n.t('agentPanelV4.canvasCards', { count: nodes.length }))
    expect(host.querySelector('[data-v4-chip="file"]')?.textContent).toContain(file.label)
    expect(send().disabled).toBe(false)
    await enter()
    await enter(true)
    await act(async () => send().click())
    expect(submit).toHaveBeenCalledTimes(3)
    submit.mockClear()
    expect(stop).not.toHaveBeenCalled()
    const more = summary[0]!.querySelector<HTMLButtonElement>('[aria-expanded]')!
    await act(async () => more.click())
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(chips().map(el => el.textContent)).toEqual(nodes.map(item => item.label))
    nodes.forEach(item => expect(item.onRemove).not.toHaveBeenCalled())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-v4-clear-canvas-selection]')!.click())
    nodes.forEach(item => expect(item.onRemove).toHaveBeenCalledOnce())
    expect(file.onRemove).not.toHaveBeenCalled()
    await show(nodes)
    expect(send().disabled).toBe(false)
    await enter()
    expect(submit).toHaveBeenCalledExactlyOnceWith('primary')
  })

  it('allows removal of a deleted version and keeps stop available with no instruction', async () => {
    const item = { ...node(3), deleted: true as const }
    await act(async () => root.render(<TooltipProvider><AgentPanelV4Composer draft={draft} chips={[item]} /></TooltipProvider>))
    expect(chips()[0]?.textContent).toContain('已删除')
    expect(send().disabled).toBe(true)
    await act(async () => chips()[0]!.querySelector('button')!.click())
    expect(item.onRemove).toHaveBeenCalledOnce()
    const stop = vi.fn()
    await act(async () => root.render(<TooltipProvider><AgentPanelV4Composer mode="running" chips={[node(1)]} onStop={stop} /></TooltipProvider>))
    await act(async () => send().click())
    expect(stop).toHaveBeenCalledOnce()
  })
})
