// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'
import { AgentPanelV4Composer } from './AgentPanelV4Composer'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let editorMountCount = 0

vi.mock('../../assets/PromptEditor', () => ({
  default: function MockPromptEditor({
    owner,
    onFocus,
    onBlur,
  }: {
    owner: NomiEditorOwner<string>
    onFocus?: () => void
    onBlur?: () => void
  }) {
    React.useEffect(() => { editorMountCount += 1 }, [])
    const value = React.useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot)
    return (
      <div
        data-prompt-box="true"
        data-v4-control="input"
        contentEditable
        suppressContentEditableWarning
        tabIndex={0}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        {value}
      </div>
    )
  },
}))

function createDraftOwner(initial = ''): NomiEditorOwner<string> & { set(next: string): void } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    id: 'mascot-test',
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => value,
    write: (next) => {
      value = next
      listeners.forEach((listener) => listener())
    },
    set(next: string) {
      value = next
      listeners.forEach((listener) => listener())
    },
  }
}

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  editorMountCount = 0
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('剪辑页输入框里的小人', () => {
  it('点进去让开、写字一直让着、空着离开才回来，期间不重建输入框', () => {
    const draft = createDraftOwner('')
    act(() => {
      root.render(
        <AgentPanelV4Composer
          draft={draft}
          card={{
            placeholder: 'Tell Nomi',
            face: <span data-test-mascot="true" />,
          }}
        />,
      )
    })

    const input = () => host.querySelector<HTMLElement>('[data-v4-control="input"]')!
    const mascot = () => host.querySelector('[data-v4-composer-face="true"]')
    const row = () => input().parentElement!

    // 1. 平时空着没点进去：小人在左边。
    expect(mascot()).not.toBeNull()
    expect(row().className).toContain('pl-2')
    expect(editorMountCount).toBe(1)

    // 2. 点进输入框：小人让开，字从最左边写起。
    act(() => { input().focus() })
    expect(mascot()).toBeNull()
    expect(row().className).toContain('pl-4')
    expect(editorMountCount).toBe(1)

    // 3. 写了字：小人一直让着，布局不再变化。
    act(() => { draft.set('结尾剪掉 1 秒') })
    expect(mascot()).toBeNull()
    expect(row().className).toContain('pl-4')
    expect(editorMountCount).toBe(1)

    // 4. 带着字离开输入框：小人仍然让着，不让字跳一下。
    act(() => { input().blur() })
    expect(mascot()).toBeNull()
    expect(row().className).toContain('pl-4')
    expect(editorMountCount).toBe(1)

    // 5. 再点进去删空：仍在框里，小人不回来。
    act(() => { input().focus() })
    act(() => { draft.set('') })
    expect(mascot()).toBeNull()
    expect(editorMountCount).toBe(1)

    // 6. 空着离开：小人回来。
    act(() => { input().blur() })
    expect(mascot()).not.toBeNull()
    expect(row().className).toContain('pl-2')
    expect(editorMountCount).toBe(1)
  })
})
