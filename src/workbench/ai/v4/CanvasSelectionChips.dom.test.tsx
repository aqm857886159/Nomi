// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../../design'
import i18n from '../../../i18n'
import { useCanvasHoverHighlightStore } from '../../generationCanvas/store/canvasHoverHighlightStore'
import { classifyCanvasSelectionMode } from './CanvasSelectionChips'
import { AgentPanelV4Composer } from './AgentPanelV4Composer'
import { V4UserBubble } from './AgentPanelV4Message'
import type { V4ComposerReference } from './agentPanelV4Types'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
const draft = { id: 'canvas', subscribe: () => () => undefined, getSnapshot: () => 'Lighten this', write: () => undefined }
const node = (n: number): V4ComposerReference => ({
  id: `canvas-node:n${n}`, kind: 'node', label: 'Shot', versionNo: n,
  cover: `nomi-local://asset/fixture/frame-${n}.png`, onRemove: vi.fn(),
})
const send = () => host.querySelector<HTMLButtonElement>('[data-v4-control="send"]')!
const chips = () => Array.from(host.querySelectorAll<HTMLElement>('[data-v4-chip="node"]'))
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
    expect(useCanvasHoverHighlightStore.getState().hoveredNodeId).toBe('n2')
    expect(second.dataset.chipLit).toBe('true')
    await act(async () => { second.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    expect(useCanvasHoverHighlightStore.getState().hoveredNodeId).toBeNull()
    await act(async () => useCanvasHoverHighlightStore.getState().setHoveredNodeId('n1'))
    expect(chips().map(el => el.dataset.chipLit)).toEqual(['true', undefined, undefined])
    await act(async () => useCanvasHoverHighlightStore.getState().setHoveredNodeId(null))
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
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-expanded]')!.click())
    expect(chips()[0]?.textContent).toContain('Version 1')
    expect(chips()[1]?.textContent).toContain('Deleted')
    expect(chips()[1]?.querySelector('img')).toBeNull()
    expect(host.querySelector('[data-v4-chip] button, [data-v4-clear-canvas-selection]')).toBeNull()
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
    ...node(i + 1), label: '图片', cover: undefined, versionNo: undefined,
  }))

  it('keeps four covers visible and folds five covers or any mixed selection', () => {
    const covers = Array.from({ length: 5 }, (_, i) => node(i + 1))
    expect(classifyCanvasSelectionMode(covers.slice(0, 4))).toBe('thumbs')
    expect(classifyCanvasSelectionMode(covers)).toBe('stacked')
    expect(classifyCanvasSelectionMode([node(1), blanks()[1]!])).toBe('stacked')
    expect(classifyCanvasSelectionMode([blanks()[0]!])).toBe('single')
  })

  it('distinguishes a default blank card from a named draft across locales', async () => {
    const card = blanks()[0]!
    await act(async () => root.render(<V4UserBubble text="Edit" chips={[card]} />))
    expect(chips()[0]?.textContent).toBe(i18n.t('agentPanelV4.canvasBlankCards', { count: 1 }))
    await act(async () => { await i18n.changeLanguage('en') })
    expect(chips()[0]?.textContent).toBe(i18n.t('agentPanelV4.canvasBlankCards', { count: 1 }))
    await act(async () => root.render(<V4UserBubble text="Edit" chips={[{ ...card, label: 'Draft' }]} />))
    expect(chips()[0]?.textContent).toBe('Draft')
  })

  it.each(['node', 'clip'] as const)('folds 14 %s references in read-only history', async kind => {
    const items = blanks().map(item => ({ ...item, kind }))
    await act(async () => root.render(<V4UserBubble text="Edit" chips={items} />))
    const summary = host.querySelectorAll(`[data-v4-chip-summary="${kind}"]`)
    expect(summary).toHaveLength(1)
    expect(summary[0]?.textContent).toContain(kind === 'node' ? '已选 14 张空白卡' : '已选 14 段片段')
    expect(host.querySelectorAll('[data-v4-chip]')).toHaveLength(0)
    await act(async () => summary[0]!.querySelector('button')!.click())
    expect(host.querySelectorAll('[data-v4-chip]')).toHaveLength(14)
    expect(host.querySelector('[data-v4-clear-canvas-selection]')).toBeNull()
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
    expect(summary[0]?.textContent).toContain('已选 14 张空白卡')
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
    expect(chips().map(el => el.textContent)).toEqual(nodes.map((_, i) => `空白卡 #${i + 1}`))
    nodes.forEach(item => expect(item.onRemove).not.toHaveBeenCalled())
    await act(async () => host.querySelector<HTMLButtonElement>('[data-v4-clear-canvas-selection]')!.click())
    nodes.forEach(item => expect(item.onRemove).toHaveBeenCalledOnce())
    expect(file.onRemove).not.toHaveBeenCalled()
    await show(nodes.slice(0, 12))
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
