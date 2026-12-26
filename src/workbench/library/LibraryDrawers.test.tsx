// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { PromptLibraryContent } from '../promptLibrary/PromptLibraryPanel'
import { SkillLibraryContent } from '../skillLibrary/SkillLibraryPanel'
import { CreationDocumentSwitcher } from '../creation/CreationDocumentSwitcher'
import { WorkflowLibraryContent } from './WorkflowLibraryContent'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string, args?: { name?: string }) => args?.name ?? key, i18n: { language: 'en' } }),
}))
vi.mock('../skillLibrary/SkillDetail', () => ({ SkillDetail: () => null }))
vi.mock('../promptLibrary/PromptPreviewOverlay', () => ({ PromptPreviewOverlay: () => null }))
vi.mock('../workbenchStore', () => ({
  useWorkbenchStore: (select: (state: unknown) => unknown) => select({
    workbenchDocuments: [{ id: 'd', title: 'Chapter '.repeat(30) }], storyboardDesignsByDocumentId: {},
  }),
}))
vi.mock('../promptLibrary/usePromptLibrary', () => ({ usePromptLibrary: () => ({ items: [] }) }))
vi.mock('../promptLibrary/useUserPrompts', () => ({
  useUserPrompts: () => ({ items: [{ id: 'p', origin: 'user', title: 'Sky', prompt: 'Blue', tags: [], source: 'mine', promptType: 'image' }] }),
}))
vi.mock('../skillLibrary/useWorkbenchSkills', () => ({
  useWorkbenchSkills: () => ({ items: [{ origin: 'user', name: 'Sky', neededProviders: [], directoryName: 'sky' }] }),
}))
vi.mock('./workflowLibrary', async (original) => ({
  ...await original<typeof import('./workflowLibrary')>(),
  readWorkflowLibrary: () => [{ id: 'w', name: 'Sky', tags: [], sourceProjectName: 'Project '.repeat(30), template: { nodes: [] } }],
}))

it.each([
  ['prompt', <PromptLibraryContent host="drawer" toolbarHost={null} />],
  ['skill', <SkillLibraryContent host="drawer" toolbarHost={null} />],
  ['workflow', <WorkflowLibraryContent projectId="a" />],
] as const)('restores %s results in one click', (kind, panel) => {
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    act(() => root.render(panel))
    const search = container.querySelector('input[type=search]') as HTMLInputElement
    if (kind === 'workflow') act(() => container.querySelectorAll<HTMLButtonElement>('[role=tab]')[2].click())
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'xyz404')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.textContent).toContain(`libraries.${kind}.noMatch`)
    const reset = [...container.querySelectorAll('button')].find(button => button.textContent === 'libraries.layout.resetFilters')
    expect(reset).toBeDefined()
    act(() => reset!.click())
    expect(search.value).toBe('')
    expect(container.textContent).not.toContain(`libraries.${kind}.noMatch`)
    if (kind === 'workflow') expect(container.querySelector('article span[title]')?.getAttribute('title')).toBe('Project '.repeat(30))
  } finally {
    act(() => root.unmount())
  }
})

it('exposes the full current document title on hover', () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  act(() => root.render(<CreationDocumentSwitcher />))
  expect(container.querySelector('[data-creation-document-switcher]')?.getAttribute('title')).toBe('Chapter '.repeat(30))
  act(() => root.unmount())
})

it('distinguishes a type mismatch in Mine from an empty prompt collection', () => {
  const container = document.createElement('div')
  const toolbar = document.createElement('div')
  const root = createRoot(container)
  try {
    act(() => root.render(<PromptLibraryContent host="page" toolbarHost={toolbar} />))
    act(() => container.querySelector<HTMLButtonElement>('[data-library-category="mine"]')!.click())
    act(() => toolbar.querySelectorAll<HTMLButtonElement>('[role=radio]')[2].click())
    expect(container.querySelector('[data-library-mine-empty]')).toBeNull()
    act(() => container.querySelector<HTMLButtonElement>('[data-library-no-match] button')!.click())
    expect(container.querySelector('[aria-current=true]')?.getAttribute('data-library-category')).toBe('all')
    expect(toolbar.querySelector('[aria-checked=true]')?.textContent).toBe('libraries.prompt.category.all')
  } finally {
    act(() => root.unmount())
  }
})
