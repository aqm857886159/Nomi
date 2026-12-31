// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../../design'
import i18n from '../../../i18n'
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
    await act(async () => root.render(<TooltipProvider><AgentPanelV4Composer chips={[a, b]} /></TooltipProvider>))
    expect(send().disabled).toBe(true)
    const second = chips()[1]!
    expect(second.dataset.v4ChipId).toBe(b.id)
    expect(second.querySelector('img')?.getAttribute('src')).toBe(b.cover)
    expect(second.textContent).toContain('第 2 版')
    const remove = second.querySelector('button')!
    expect(remove.getAttribute('aria-label')).toContain('Shot')
    await act(async () => remove.click())
    expect(b.onRemove).toHaveBeenCalledTimes(1)
    expect(a.onRemove).not.toHaveBeenCalled()
    await act(async () => { await i18n.changeLanguage('en') })
    await act(async () => root.render(<V4UserBubble text="Lighten this" darkMode chips={[a, { ...b, deleted: true }]} />))
    expect(chips()[0]?.textContent).toContain('Version 1')
    expect(chips()[1]?.textContent).toContain('Deleted')
    expect(chips()[1]?.querySelector('img')).toBeNull()
    expect(host.querySelector('button')).toBeNull()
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

  it('board:AnnotateToAgent/agent.selection-chip.over-limit — folds only nodes, allows keys and click, trims on request', async () => {
    const nodes = Array.from({ length: 15 }, (_, i) => node(i + 1))
    const file: V4ComposerReference = { id: 'f', kind: 'file', label: 'sample.png', onRemove: vi.fn() }
    const submit = vi.fn()
    const stop = vi.fn()
    const show = async (items: readonly V4ComposerReference[]) => act(async () => {
      root.render(<TooltipProvider>
        <AgentPanelV4Composer draft={draft} mode="running" chips={[file, ...items]} onSubmit={submit} onStop={stop} />
      </TooltipProvider>)
    })
    await show(nodes)
    expect(chips().map(el => el.dataset.v4ChipId)).toEqual(nodes.slice(0, 3).map(item => item.id))
    expect(host.querySelector('[data-v4-chip="file"]')?.textContent).toContain(file.label)
    expect(send().disabled).toBe(false)
    expect(host.textContent).toContain('已选 15 个 · 先发送前 12 个的摘要')
    await enter()
    await enter(true)
    await act(async () => send().click())
    expect(submit).toHaveBeenCalledTimes(3)
    submit.mockClear()
    expect(stop).not.toHaveBeenCalled()
    const more = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '还有 12 个')!
    await act(async () => more.click())
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(chips()).toHaveLength(15)
    nodes.forEach(item => expect(item.onRemove).not.toHaveBeenCalled())
    const trim = host.querySelector<HTMLButtonElement>('[data-board="agent.selection-chip.over-limit"] button')!
    expect(trim.textContent).toBe('只留前 12 个')
    await act(async () => trim.click())
    nodes.forEach((item, i) => expect(item.onRemove).toHaveBeenCalledTimes(i < 12 ? 0 : 1))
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
