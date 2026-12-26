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
it.each(['en', 'zh-CN'])('opens a blank plan from the document drawer in %s', async locale => {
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
    const doc = { id: 'doc-341', title: 'Script', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }
    useWorkbenchStore.setState({ workbenchDocuments: [doc], activeDocumentId: doc.id, activeStoryboardId: null, storyboardDesignsByDocumentId: {} })
    await act(async () => { root.render(<MantineProvider env="test"><DocumentListSidebar /></MantineProvider>) })
    act(() => { container.querySelector<HTMLButtonElement>('[data-add-storyboard]')!.click() })
    expect(useWorkbenchStore.getState().workspaceMode).toBe('storyboard')
    await act(async () => { root.render(<MantineProvider env="test"><StoryboardPlanEditor /></MantineProvider>) })
    const panel = container.querySelector<HTMLElement>('[data-storyboard-editor]')!
    expect(panel.querySelectorAll('[data-storyboard-row]')).toHaveLength(2)
    expect(panel.textContent).toContain(locale === 'en' ? 'To Docs' : '返回文稿')
    const labels = [...panel.querySelectorAll('[aria-label], [title], [placeholder], [data-placeholder]')].flatMap(el =>
      ['aria-label', 'title', 'placeholder', 'data-placeholder'].map(key => el.getAttribute(key)).filter(Boolean))
    expect(labels).toContain(locale === 'en' ? 'Name this plan' : '给方案起个名字')
    if (locale === 'en') expect([panel.textContent, ...labels].filter(label => /\p{Script=Han}/u.test(label ?? ''))).toEqual([])
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    useWorkbenchStore.setState(saved, true)
    await i18n.changeLanguage(priorLanguage)
    vi.unstubAllGlobals()
  }
})
