// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { AgentPanelV4Composer } from '../../../workbench/ai/v4/AgentPanelV4Composer'
import type { NomiEditorOwner } from '../../../workbench/common/useNomiRichTextEditor'
import { V4_FLOW_STATES } from '../v4/states/03-flow'
import { EDITING_LIBRARY_ADD_STATES } from './states/06-editing-library-add'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLDivElement

beforeEach(() => {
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

function renderLabState(states: readonly { id: string; render: () => React.ReactElement }[], id: string) {
  const state = states.find((entry) => entry.id === id)
  if (!state) throw new Error(`missing lab state: ${id}`)
  act(() => { root.render(<MantineProvider>{state.render()}</MantineProvider>) })
}

describe('#509 样张真组件回归', () => {
  it('素材库停上去样张一次只高亮一格，且横向视频的「+」贴着视频画面右下角而不是被撑高的网格底边', () => {
    renderLabState(EDITING_LIBRARY_ADD_STATES, 'editing-asset-cell-hover')

    const revealed = host.querySelectorAll('[data-reveal-add="true"]')
    expect(revealed).toHaveLength(1)

    const hoveredCell = revealed[0] as HTMLElement
    expect(hoveredCell.className).toContain('self-start')
    const anchor = hoveredCell.querySelector<HTMLElement>('[data-asset-add-anchor="true"]')
    expect(anchor).not.toBeNull()
    expect(anchor!.className).toContain('top-px')
    // 横向视频 1280x720 的画面比例挂在贴角锚点上，不跟外层格子高度走。
    expect(anchor!.style.aspectRatio).toBe(String(1280 / 720))

    const addButton = anchor!.querySelector<HTMLButtonElement>('button[data-add-to-timeline]')
    expect(addButton).not.toBeNull()
    expect(addButton!.className).toContain('bottom-[6px]')
    expect(addButton!.className).toContain('right-[6px]')
    expect(addButton!.className).not.toContain('bottom-[30px]')
  })

  it('剪辑页输入框平时和点进去都显示提示语，点进去小人让开、写字后提示语消失', () => {
    const askFilm = i18n.t('timelinePreview.rightCard.askFilm')

    renderLabState(V4_FLOW_STATES, 'editing-composer-idle')
    expect(host.querySelector('[data-v4-composer-face="true"]')).not.toBeNull()
    const idleEmpty = host.querySelector<HTMLElement>('.ProseMirror .is-editor-empty[data-placeholder]')
    expect(idleEmpty?.getAttribute('data-placeholder')).toBe(askFilm)

    renderLabState(V4_FLOW_STATES, 'editing-composer-focused')
    expect(host.querySelector('[data-v4-composer-face="true"]')).toBeNull()
    const focusedRow = host.querySelector<HTMLElement>('[data-v4-composer-face-hidden="true"]')
    expect(focusedRow?.className).toContain('pl-4')
    const focusedEmpty = host.querySelector<HTMLElement>('.ProseMirror .is-editor-empty[data-placeholder]')
    expect(focusedEmpty?.getAttribute('data-placeholder')).toBe(askFilm)

    renderLabState(V4_FLOW_STATES, 'editing-composer-typing')
    expect(host.querySelector('[data-v4-composer-face="true"]')).toBeNull()
    expect(host.querySelector('.ProseMirror .is-editor-empty')).toBeNull()

    renderLabState(V4_FLOW_STATES, 'editing-receipt-done')
    expect(host.querySelector<HTMLElement>('.ProseMirror .is-editor-empty[data-placeholder]')?.getAttribute('data-placeholder')).toBe(askFilm)
  })

  it('真输入框点进去后提示语从最左边起，打第一个字才消失，清空离开才回来', () => {
    const askFilm = i18n.t('timelinePreview.rightCard.askFilm')
    let value = ''
    const listeners = new Set<() => void>()
    const draft: NomiEditorOwner<string> = {
      id: 'live-editing-composer',
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      getSnapshot: () => value,
      write: (next) => {
        value = next
        listeners.forEach((listener) => listener())
      },
    }
    act(() => {
      root.render(
        <MantineProvider>
          <AgentPanelV4Composer
            draft={draft}
            card={{ placeholder: askFilm, face: <span data-test-mascot="true" /> }}
          />
        </MantineProvider>,
      )
    })

    const input = () => host.querySelector<HTMLElement>('[data-v4-control="input"]')!
    const placeholder = () => host.querySelector<HTMLElement>('.ProseMirror .is-editor-empty[data-placeholder]')?.getAttribute('data-placeholder')

    // 平时：小人在左，提示语在右边。
    expect(host.querySelector('[data-v4-composer-face="true"]')).not.toBeNull()
    expect(placeholder()).toBe(askFilm)

    // 点进去：小人让开，提示语仍显示并从最左边起。
    act(() => { input().focus() })
    expect(host.querySelector('[data-v4-composer-face="true"]')).toBeNull()
    expect(host.querySelector<HTMLElement>('[data-v4-composer-face-hidden="true"]')?.className).toContain('pl-4')
    expect(placeholder()).toBe(askFilm)

    // 打第一个字：提示语消失。
    act(() => { draft.write('把') })
    expect(placeholder()).toBeUndefined()

    // 删空且仍聚焦：提示语回来，小人继续让着。
    act(() => { draft.write('') })
    expect(placeholder()).toBe(askFilm)
    expect(host.querySelector('[data-v4-composer-face="true"]')).toBeNull()

    // 空着离开：小人回来，提示语仍在。
    act(() => { input().blur() })
    expect(host.querySelector('[data-v4-composer-face="true"]')).not.toBeNull()
    expect(placeholder()).toBe(askFilm)
  })
})
