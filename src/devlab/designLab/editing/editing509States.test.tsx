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
  it('素材库停上去样张一次只高亮一格：右上角 24px 浅圆「+」，右下角时长不动', () => {
    renderLabState(EDITING_LIBRARY_ADD_STATES, 'editing-asset-cell-hover')

    const revealed = host.querySelectorAll('[data-reveal-add="true"]')
    expect(revealed).toHaveLength(1)

    const hoveredCell = revealed[0] as HTMLElement
    const addButton = hoveredCell.querySelector<HTMLButtonElement>('button[data-add-to-timeline]')
    expect(addButton).not.toBeNull()
    expect(addButton!.className).toContain('size-6')
    expect(addButton!.className).toContain('top-[5px]')
    expect(addButton!.className).toContain('right-[5px]')
    expect(addButton!.className).toContain('bg-nomi-paper/90')

    const duration = hoveredCell.querySelector<HTMLElement>('[data-media-duration="true"]')
    expect(duration).not.toBeNull()
    expect(duration!.className).toContain('bottom-[5px]')
    expect(duration!.className).toContain('right-[5px]')
    expect(duration!.className).not.toContain('opacity-0')
  })

  it('全横、全竖、横竖混着三格样张按多数真实长宽统一格子，并排名字行结构一致', () => {
    renderLabState(EDITING_LIBRARY_ADD_STATES, 'editing-library-all-landscape')
    expect([...host.querySelectorAll<HTMLElement>('[data-media-frame="true"]')].every((frame) => frame.dataset.mediaAspect === '16:9')).toBe(true)
    expect(host.querySelectorAll('[data-reveal-add="true"]')).toHaveLength(2)

    renderLabState(EDITING_LIBRARY_ADD_STATES, 'editing-library-all-portrait')
    expect([...host.querySelectorAll<HTMLElement>('[data-media-frame="true"]')].every((frame) => frame.dataset.mediaAspect === '9:16')).toBe(true)
    expect(host.querySelectorAll('[data-reveal-add="true"]')).toHaveLength(2)

    renderLabState(EDITING_LIBRARY_ADD_STATES, 'editing-library-mixed')
    expect([...host.querySelectorAll<HTMLElement>('[data-media-frame="true"]')].every((frame) => frame.dataset.mediaAspect === '16:9')).toBe(true)
    expect([...host.querySelectorAll<HTMLImageElement>('[data-media-frame="true"] img')].every((img) => img.className.includes('object-contain'))).toBe(true)
    expect(host.querySelectorAll('[data-reveal-add="true"]')).toHaveLength(2)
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
    const setDraft = (next: string) => {
      value = next
      listeners.forEach((listener) => listener())
    }
    const draft: NomiEditorOwner<string> = {
      id: 'live-editing-composer',
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      getSnapshot: () => value,
      write: (next) => setDraft(next),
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
    act(() => { setDraft('把') })
    expect(placeholder()).toBeUndefined()

    // 删空且仍聚焦：提示语回来，小人继续让着。
    act(() => { setDraft('') })
    expect(placeholder()).toBe(askFilm)
    expect(host.querySelector('[data-v4-composer-face="true"]')).toBeNull()

    // 空着离开：小人回来，提示语仍在。
    act(() => { input().blur() })
    expect(host.querySelector('[data-v4-composer-face="true"]')).not.toBeNull()
    expect(placeholder()).toBe(askFilm)
  })
})
