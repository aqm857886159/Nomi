// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { useWorkbenchStore } from '../../workbenchStore'
import DocumentListSidebar from '../DocumentListSidebar'
import StoryboardPlanEditor from './StoryboardPlanEditor'

// 用空白手工方案把 UI 文案和创作者内容分开，后者不应翻译。
it.each(['en', 'zh-CN'])('opens a blank plan from the document drawer in %s', locale => openPlan(locale))

it('selection space: three English shots and the selection toolbar have separate space', () => openPlan('en', true))

async function openPlan(locale: string, select = false) {
  const saved = useWorkbenchStore.getState()
  const priorLanguage = i18n.language
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  try {
    await i18n.changeLanguage(locale)
    const doc = { id: 'doc-341', version: 1 as const, title: 'Script', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }
    useWorkbenchStore.setState({ workbenchDocuments: [doc], activeDocumentId: doc.id, activeStoryboardId: null, storyboardDesignsByDocumentId: {} })
    await act(async () => { root.render(<MantineProvider env="test"><DocumentListSidebar /></MantineProvider>) })
    act(() => { container.querySelector<HTMLButtonElement>('[data-add-storyboard]')!.click() })
    expect(useWorkbenchStore.getState().workspaceMode).toBe('storyboard')
    await act(async () => { root.render(<MantineProvider env="test"><StoryboardPlanEditor /></MantineProvider>) })
    const panel = container.querySelector<HTMLElement>('[data-storyboard-editor]')!
    expect(panel.querySelectorAll('[data-storyboard-row]')).toHaveLength(2)
    const backLabel = i18n.t('storyboardEditor.backToCreation', { lng: locale })
    const back = [...panel.querySelectorAll<HTMLButtonElement>('[data-storyboard-plan-header] button')]
      .find(button => button.getAttribute('aria-label') === backLabel)
    expect(back?.title).toBe(backLabel)
    const labels = [...panel.querySelectorAll('[aria-label], [title], [placeholder], [data-placeholder]')].flatMap(el =>
      ['aria-label', 'title', 'placeholder', 'data-placeholder'].map(key => el.getAttribute(key)).filter(Boolean))
    expect(labels).toContain(i18n.t('storyboardEditor.titlePlaceholder', { lng: locale }))
    if (locale === 'en') expect([panel.textContent, ...labels].filter(label => /\p{Script=Han}/u.test(label ?? ''))).toEqual([])
    if (select) {
      // JSDOM lacks CSS.escape. The generated shot key is used inside a quoted attribute selector.
      vi.stubGlobal('CSS', { escape: (value: string) => value })
      await act(async () => { panel.querySelector<HTMLButtonElement>('[data-storyboard-add-shot]')!.click() })
      const scroll = panel.querySelector<HTMLElement>('[data-storyboard-scroll]')!
      const rows = scroll.querySelectorAll<HTMLElement>('[data-storyboard-row]')
      expect(rows).toHaveLength(3)
      for (const row of rows) {
        await act(async () => { row.querySelector<HTMLInputElement>('input[data-storyboard-select]')!.click() })
        const bar = panel.querySelector<HTMLElement>('[data-storyboard-selection-toolbar]')!
        expect(bar).toBeTruthy()
        expect(scroll.contains(bar)).toBe(false)
        expect(bar.className).not.toContain('sticky')
        const clear = [...bar.querySelectorAll('button')].find(button =>
          button.getAttribute('aria-label') === i18n.t('storyboardEditor.selection.clear', { lng: locale }))
        act(() => { clear!.click() })
        expect(panel.querySelector('[data-storyboard-selection-toolbar]')).toBeNull()
      }
    }
    act(() => { back!.click() })
    expect(useWorkbenchStore.getState().workspaceMode).toBe('creation')
    expect(useWorkbenchStore.getState().activeStoryboardId).toBeNull()
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    useWorkbenchStore.setState(saved, true)
    await i18n.changeLanguage(priorLanguage)
    vi.unstubAllGlobals()
  }
}
