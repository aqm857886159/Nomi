// @vitest-environment jsdom
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { V4ModelPopover, type V4ModelRow } from './AgentPanelV4Composer'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('Option M1 model popover interactions', () => {
  let host: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    host?.remove()
    host = null
  })

  it('switches tabs, filters via inline search, clears query on first Escape before closing, and fires reasoning/model callbacks', () => {
    const pickedChat: string[] = []
    const pickedReasoning: string[] = []
    const pickedImage: string[] = []
    const parentEscapes = vi.fn()
    const chatOptions = Array.from({ length: 10 }, (_, i) => ({
      value: `v/model-${i}`,
      label: i === 7 ? 'Kimi K3' : `GPT Model ${i}`,
      description: i === 7 ? 'Moonshot' : 'APIMart',
    }))
    const rows: V4ModelRow[] = [
      {
        kind: 'chat',
        slot: 'agentPanelV4.modelChat',
        group: 'agent',
        name: 'GPT Model 0',
        selectedValue: 'v/model-0',
        options: chatOptions,
        onChange: (value) => pickedChat.push(value),
      },
      {
        kind: 'reasoning',
        slot: 'agentPanelV4.modelReasoning',
        group: 'agent',
        board: 'agent.model-menu.reasoning-row',
        name: '中',
        heading: '越高想得越久',
        selectedValue: 'medium',
        options: [
          { value: 'low', label: '低' },
          { value: 'medium', label: '中' },
          { value: 'high', label: '高' },
        ],
        onChange: (value) => pickedReasoning.push(value),
      },
      {
        kind: 'image',
        slot: 'agentPanelV4.imageDefault',
        group: 'generation',
        name: '自动选',
        selectedValue: '',
        options: [
          { value: '', label: '自动选', description: '当前自动：Nano Banana 2' },
          { value: 'm0', label: 'GPT Image 2', description: '文生图/改图 · 最高 4K' },
        ],
        onChange: (value) => pickedImage.push(value),
      },
    ]

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root!.render(
        <div onKeyDown={(event) => { if (event.key === 'Escape') parentEscapes() }}>
          <V4ModelPopover rows={rows} />
        </div>,
      )
    })

    // 1. Inline reasoning pill works with one click (no nested dropdown).
    const highPill = host.querySelector<HTMLButtonElement>('[data-v4-thinking-option="high"]')!
    expect(highPill).toBeTruthy()
    act(() => { highPill.click() })
    expect(pickedReasoning).toEqual(['high'])

    // 2. Inline search appears (>8 models) and filters rows.
    const searchInput = host.querySelector<HTMLInputElement>('[data-v4-model-search="true"] input')!
    expect(searchInput).toBeTruthy()
    const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setNativeValue.call(searchInput, 'kimi')
      searchInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const visibleOptions = [...host.querySelectorAll('[role="option"]')]
    expect(visibleOptions).toHaveLength(1)
    expect(visibleOptions[0]?.textContent).toContain('Kimi K3')

    // 3. Clicking filtered model invokes onChange.
    act(() => { (visibleOptions[0] as HTMLButtonElement).click() })
    expect(pickedChat).toEqual(['v/model-7'])

    // 4. Escape when search is non-empty clears query and stops propagation; second Escape bubbles to close.
    act(() => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(searchInput.value).toBe('')
    expect(parentEscapes).not.toHaveBeenCalled()

    act(() => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(parentEscapes).toHaveBeenCalledTimes(1)

    // 5. Switch to 图片默认 tab: reasoning row hides, Auto is pinned first, clicking GPT Image 2 invokes callback.
    const imageTab = host.querySelector<HTMLButtonElement>('[role="tab"][data-v4-model-tab="image"]')!
    act(() => { imageTab.click() })
    expect(host.querySelector('[data-board="agent.model-menu.reasoning-row"]')).toBeNull()
    expect(host.querySelector('[data-v4-model-auto="true"]')?.getAttribute('aria-selected')).toBe('true')
    const gptImageOption = host.querySelector<HTMLButtonElement>('[data-v4-model-option="m0"]')!
    act(() => { gptImageOption.click() })
    expect(pickedImage).toEqual(['m0'])
  })
})
