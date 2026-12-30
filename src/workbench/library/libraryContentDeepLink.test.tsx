// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryPrompt } from '../api/promptLibraryApi'
import type { SkillListItemDto } from '../api/skillApi'
import {
  CONTENT_DEEP_LINK_EVENT,
  consumeContentDeepLink,
  getPendingContentDeepLink,
  requestContentDeepLink,
  resetContentDeepLinkForTest,
  setContentDeepLinkDeferred,
  useContentDeepLinkHost,
} from './libraryContentDeepLink'
import {
  clearUnsavedPromptComposerSession,
  readUnsavedPromptComposerRevision,
  readUnsavedPromptComposerSession,
  writeUnsavedPromptComposerSession,
} from '../promptLibrary/userPromptList'

const mockState = vi.hoisted(() => ({
  toasts: [] as Array<{ message: string; id?: string }>,
  skills: { items: [] as SkillListItemDto[], loaded: false, loading: false, error: null as string | null },
  prompts: { items: [] as LibraryPrompt[], loading: false, loaded: false, failed: false, error: null as string | null },
  userPrompts: { items: [] as LibraryPrompt[], loading: false, loaded: false, error: null as string | null },
}))

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string, args?: Record<string, unknown>) =>
      args?.slug ? `${key}:${String(args.slug)}` : key,
    i18n: { language: 'en' },
  }),
}))

vi.mock('../../utils/showInfoToast', () => ({
  showInfoToast: (message: string, id?: string) => {
    mockState.toasts.push({ message, id })
  },
}))

vi.mock('../skillLibrary/useWorkbenchSkills', () => ({
  useWorkbenchSkills: () => ({
    items: mockState.skills.items,
    loaded: mockState.skills.loaded,
    loading: mockState.skills.loading,
    error: mockState.skills.error,
    reload: vi.fn(),
    remove: vi.fn(() => ({ ok: true })),
    importPackage: vi.fn(() => ({ ok: true })),
    exportPackage: vi.fn(async () => null),
  }),
}))

vi.mock('../promptLibrary/usePromptLibrary', () => ({
  usePromptLibrary: () => ({
    items: mockState.prompts.items,
    loading: mockState.prompts.loading,
    loaded: mockState.prompts.loaded,
    failed: mockState.prompts.failed,
    error: mockState.prompts.error,
    reload: vi.fn(),
  }),
}))

vi.mock('../promptLibrary/useUserPrompts', () => ({
  useUserPrompts: () => ({
    items: mockState.userPrompts.items,
    loading: mockState.userPrompts.loading,
    loaded: mockState.userPrompts.loaded,
    error: mockState.userPrompts.error,
    reload: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    restore: vi.fn(),
  }),
}))

vi.mock('../skillLibrary/SkillDetail', () => ({
  SkillDetail: ({ entry, onClose }: { entry: { id: string; skill: { name: string } }; onClose: () => void }) => (
    <div data-skill-detail={entry.skill.name} data-skill-detail-id={entry.id}>
      <button type="button" data-close-skill-detail onClick={onClose}>close</button>
    </div>
  ),
}))

import { SkillLibraryContent } from '../skillLibrary/SkillLibraryPanel'
import { PromptLibraryContent } from '../promptLibrary/PromptLibraryPanel'

function HostHarness({
  onBeforeRoute,
  onCaseUnavailable,
}: {
  onBeforeRoute?: () => void
  onCaseUnavailable?: (slug: string) => void
}): null {
  useContentDeepLinkHost({ onBeforeRoute, onCaseUnavailable })
  return null
}

describe('libraryContentDeepLink', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }))
    Element.prototype.animate = (() => ({ finished: Promise.resolve(), cancel() {}, onfinish: null })) as unknown as typeof Element.prototype.animate
    resetContentDeepLinkForTest()
    clearUnsavedPromptComposerSession()
    mockState.toasts.length = 0
    mockState.skills = { items: [], loaded: false, loading: false, error: null }
    mockState.prompts = { items: [], loading: false, loaded: false, failed: false, error: null }
    mockState.userPrompts = { items: [], loading: false, loaded: false, error: null }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    document.body.innerHTML = ''
    resetContentDeepLinkForTest()
    clearUnsavedPromptComposerSession()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('captures nomi-content-deep-link events, keeps monotonic requestIds, and isolates case notices', () => {
    const onBeforeRoute = vi.fn()
    const onCaseUnavailable = vi.fn()
    act(() => root.render(<HostHarness onBeforeRoute={onBeforeRoute} onCaseUnavailable={onCaseUnavailable} />))

    act(() => {
      window.dispatchEvent(new CustomEvent(CONTENT_DEEP_LINK_EVENT, { detail: { kind: 'case', slug: 'ad-case-1' } }))
    })
    expect(onCaseUnavailable).toHaveBeenCalledWith('ad-case-1')
    expect(onBeforeRoute).not.toHaveBeenCalled()
    expect(getPendingContentDeepLink()).toBeNull()

    act(() => {
      window.dispatchEvent(new CustomEvent(CONTENT_DEEP_LINK_EVENT, { detail: { kind: 'skill', slug: 'story-pro' } }))
    })
    const first = getPendingContentDeepLink()
    expect(first).toEqual({ kind: 'skill', slug: 'story-pro', requestId: 1 })
    expect(onBeforeRoute).toHaveBeenCalledTimes(1)

    act(() => {
      window.dispatchEvent(new CustomEvent(CONTENT_DEEP_LINK_EVENT, { detail: { kind: 'skill', slug: 'story-pro' } }))
    })
    const second = getPendingContentDeepLink()
    expect(second).toEqual({ kind: 'skill', slug: 'story-pro', requestId: 2 })

    // Stale request A must not clear newer request B.
    consumeContentDeepLink(first!.requestId)
    expect(getPendingContentDeepLink()).toEqual(second)
    consumeContentDeepLink(second!.requestId)
    expect(getPendingContentDeepLink()).toBeNull()
  })

  it('waits for skills to load, bypasses active search filters, and opens exact skill detail', () => {
    requestContentDeepLink({ kind: 'skill', slug: 'ad-hook' })
    act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))

    // Still loading: must NOT prematurely toast not-found or consume request.
    expect(mockState.toasts).toEqual([])
    expect(getPendingContentDeepLink()?.slug).toBe('ad-hook')
    expect(container.querySelector('[data-skill-detail]')).toBeNull()

    // Apply a search filter that hides everything in the list.
    const search = container.querySelector('input[type=search]') as HTMLInputElement
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'zz-no-match')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // Resolve async skills load.
    mockState.skills = {
      items: [{ origin: 'builtin', name: 'ad-hook', directoryName: 'ad-hook', neededProviders: [] } as unknown as SkillListItemDto],
      loaded: true,
      loading: false,
      error: null,
    }
    act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))

    expect(getPendingContentDeepLink()).toBeNull()
    expect(container.querySelector('[data-skill-detail]')?.getAttribute('data-skill-detail')).toBe('ad-hook')
    expect(mockState.toasts).toEqual([])
  })

  it('distinguishes unknown skill slug from skill load error', () => {
    mockState.skills = { items: [], loaded: true, loading: false, error: null }
    requestContentDeepLink({ kind: 'skill', slug: 'missing-skill' })
    act(() => root.render(<SkillLibraryContent host="page" toolbarHost={null} />))
    expect(getPendingContentDeepLink()).toBeNull()
    expect(mockState.toasts).toEqual([
      { message: 'libraries.skill.deepLinkNotFound:missing-skill', id: 'skill-deep-link:missing-skill' },
    ])

    mockState.toasts.length = 0
    mockState.skills = { items: [], loaded: true, loading: false, error: 'disk offline' }
    requestContentDeepLink({ kind: 'skill', slug: 'broken-load' })
    act(() => root.render(<SkillLibraryContent host="page" toolbarHost={null} />))
    expect(getPendingContentDeepLink()).toBeNull()
    expect(mockState.toasts).toEqual([])
  })

  it('defers deep-link consumption during hydration and waits for in-flight skill reload', () => {
    mockState.skills = {
      items: [{ origin: 'builtin', name: 'ad-hook', directoryName: 'ad-hook', neededProviders: [] } as unknown as SkillListItemDto],
      loaded: true,
      loading: false,
      error: null,
    }
    setContentDeepLinkDeferred(true)
    requestContentDeepLink({ kind: 'skill', slug: 'ad-hook' })
    act(() => root.render(<SkillLibraryContent host="page" toolbarHost={null} />))
    expect(container.querySelector('[data-skill-detail]')).toBeNull()
    expect(getPendingContentDeepLink()).toBeNull()

    // Hydration finishes -> deferred request becomes visible and opens cleanly.
    act(() => { setContentDeepLinkDeferred(false) })
    expect(container.querySelector('[data-skill-detail]')?.getAttribute('data-skill-detail')).toBe('ad-hook')

    // In-flight skill reload does not falsely report newly imported skill as missing.
    mockState.skills = { items: [], loaded: true, loading: true, error: null }
    act(() => { requestContentDeepLink({ kind: 'skill', slug: 'fresh-import' }) })
    act(() => root.render(<SkillLibraryContent host="page" toolbarHost={null} />))
    expect(mockState.toasts).toEqual([])
    expect(getPendingContentDeepLink()?.slug).toBe('fresh-import')

    mockState.skills = {
      items: [{ origin: 'user', name: 'fresh-import', directoryName: 'fresh-import', neededProviders: [] } as unknown as SkillListItemDto],
      loaded: true,
      loading: false,
      error: null,
    }
    act(() => root.render(<SkillLibraryContent host="page" toolbarHost={null} />))
    expect(getPendingContentDeepLink()).toBeNull()
    expect(container.querySelector('[data-skill-detail]')?.getAttribute('data-skill-detail')).toBe('fresh-import')
    expect(mockState.toasts).toEqual([])
  })

  it.each(['drawer', 'page'] as const)('searches only built-ins while Mine is empty in the prompt %s', (host) => {
    // jsdom 没有布局，给原虚拟列表一个可见高度。
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(480)
    const ready: LibraryPrompt = {
      id: 'ready', title: 'Daybreak', prompt: 'Sunrise', promptType: 'image', mediaType: 'image',
      mediaUrl: '', sourceId: 'builtin-expressions', source: 'Sample', sourceUrl: '', origin: 'public', tags: [],
    }
    mockState.prompts.loaded = true
    mockState.prompts.items = [ready, { ...ready, id: 'external', sourceId: 'external' }]
    mockState.userPrompts.loaded = true
    const toolbar = document.createElement('div')
    const render = () => act(() => root.render(
      <MantineProvider><PromptLibraryContent host={host} toolbarHost={toolbar} /></MantineProvider>,
    ))
    const cards = () => Array.from(container.querySelectorAll('[data-prompt-card]'), (item) => item.getAttribute('data-prompt-card'))
    render()
    expect(cards()).toEqual(['ready', 'external'])
    if (host === 'page') {
      act(() => container.querySelector<HTMLButtonElement>('[data-library-category="mine"]')!.click())
    } else {
      act(() => container.querySelector<HTMLButtonElement>('[data-library-category-menu]')!.click())
      const mine = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
        .find((item) => item.textContent?.includes('libraries.layout.mine'))
      act(() => mine!.click())
    }
    expect(cards()).toEqual(['ready'])
    expect(container.querySelector('[data-library-mine-empty]')).toBeNull()
    const input = (host === 'page' ? toolbar : container).querySelector<HTMLInputElement>('input[type="search"]')!
    const search = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    search(ready.title)
    expect(cards()).toEqual(['ready'])
    search('zzznomatch404')
    expect(cards()).toEqual([])
    expect(container.querySelector('[data-library-no-match] button')).not.toBeNull()
    search('')
    expect(cards()).toEqual(['ready'])

    act(() => toolbar.querySelector<HTMLButtonElement>('[data-prompt-new]')!.click())
    expect(container.querySelector('textarea')).not.toBeNull()
    expect(cards()).toEqual([])
    const cancel = [...container.querySelectorAll('button')].find((item) => item.textContent === 'libraries.prompt.composer.cancel')
    act(() => cancel!.click())
    expect(cards()).toEqual(['ready'])

    mockState.userPrompts.items = [{ ...ready, origin: 'user', sourceId: 'user', id: 'personal', title: 'Night' }]
    render()
    expect(cards()).toEqual(['personal'])
    search(ready.title)
    expect(cards()).toEqual([])
    expect(container.querySelector('[data-library-no-match] button')).not.toBeNull()
  })

  it('keeps loading and failed Mine reads distinct from an empty prompt collection', () => {
    mockState.prompts.loaded = true
    mockState.prompts.items = [{
      id: 'ready', title: 'Daybreak', prompt: 'Sunrise', promptType: 'image', mediaType: 'image',
      mediaUrl: '', sourceId: 'builtin-expressions', source: 'Sample', sourceUrl: '', origin: 'public', tags: [],
    }]
    const render = () => act(() => root.render(<PromptLibraryContent host="page" toolbarHost={null} />))
    render()
    act(() => container.querySelector<HTMLButtonElement>('[data-library-category="mine"]')!.click())
    expect(container.querySelector('[data-library-loading]')).not.toBeNull()
    mockState.userPrompts.loaded = true
    mockState.userPrompts.error = ''
    render()
    expect(container.querySelector('[data-library-error] [data-library-retry]')).not.toBeNull()
    expect(container.querySelector('[data-library-no-match], [data-library-mine-empty]')).toBeNull()
  })

  it('preserves unsaved prompt composer draft across unmount and clears on cancel', async () => {
    mockState.prompts = { items: [], loading: false, loaded: true, failed: false, error: null }
    mockState.userPrompts = { items: [], loading: false, loaded: true, error: null }
    const toolbar = document.createElement('div')
    await act(async () => root.render(
      <MantineProvider>
        <PromptLibraryContent host="page" toolbarHost={toolbar} />
      </MantineProvider>,
    ))

    act(() => toolbar.querySelector<HTMLButtonElement>('[data-prompt-new]')!.click())
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    expect(textarea).not.toBeNull()
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Unsaved ad prompt draft')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // Clicking New again while already composing must keep the saved draft intact.
    act(() => toolbar.querySelector<HTMLButtonElement>('[data-prompt-new]')!.click())

    // Simulate switching away to Skills (unmounting PromptLibraryContent).
    await act(async () => root.render(<SkillLibraryContent host="page" toolbarHost={null} />))
    // Returning to Prompts restores the open composer and exact draft text.
    await act(async () => root.render(
      <MantineProvider>
        <PromptLibraryContent host="page" toolbarHost={toolbar} />
      </MantineProvider>,
    ))
    const restored = container.querySelector('textarea') as HTMLTextAreaElement
    expect(restored?.value).toBe('Unsaved ad prompt draft')

    // Explicit cancel clears the saved draft.
    const cancelBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'libraries.prompt.composer.cancel')
    expect(cancelBtn).toBeDefined()
    act(() => cancelBtn!.click())
    expect(container.querySelector('textarea')).toBeNull()

    // Stale save revision must not wipe a newer unsaved draft.
    const revA = writeUnsavedPromptComposerSession({ mode: 'create', title: '', prompt: 'Draft A', promptType: 'image' })
    expect(readUnsavedPromptComposerRevision()).toBe(revA)
    const revB = writeUnsavedPromptComposerSession({ mode: 'create', title: '', prompt: 'Draft B', promptType: 'image' })
    clearUnsavedPromptComposerSession(revA)
    expect(readUnsavedPromptComposerSession()?.prompt).toBe('Draft B')
    clearUnsavedPromptComposerSession(revB)
    expect(readUnsavedPromptComposerSession()).toBeNull()
  })

  it('waits for prompt sources, opens PromptPreviewOverlay without originRect, and supports rapid A -> B switching', async () => {
    const promptA = {
      id: 'ad-shot-a',
      title: 'Hook A',
      prompt: 'Product macro reveal',
      promptType: 'video',
      origin: 'builtin',
      tags: [],
    } as unknown as LibraryPrompt
    const promptB = {
      id: 'ad-shot-b',
      title: 'Hook B',
      prompt: 'Studio close-up',
      promptType: 'image',
      origin: 'user',
      tags: [],
    } as unknown as LibraryPrompt

    requestContentDeepLink({ kind: 'prompt', slug: 'ad-shot-a' })
    await act(async () => root.render(
      <MantineProvider>
        <PromptLibraryContent host="drawer" toolbarHost={null} />
      </MantineProvider>,
    ))

    // Neither source loaded yet -> stays pending without toast.
    expect(getPendingContentDeepLink()?.slug).toBe('ad-shot-a')
    expect(document.querySelector('[data-prompt-preview]')).toBeNull()
    expect(mockState.toasts).toEqual([])

    // Both sources finish loading.
    mockState.prompts = { items: [promptA], loading: false, loaded: true, failed: false, error: null }
    mockState.userPrompts = { items: [promptB], loading: false, loaded: true, error: null }
    await act(async () => root.render(
      <MantineProvider>
        <PromptLibraryContent host="drawer" toolbarHost={null} />
      </MantineProvider>,
    ))

    expect(getPendingContentDeepLink()).toBeNull()
    const previewA = document.querySelector<HTMLElement>('[data-prompt-preview]')
    expect(previewA?.getAttribute('data-prompt-preview')).toBe('ad-shot-a')
    expect(previewA?.style.transform).toBe('')

    // Rapid A -> B switch replaces preview cleanly.
    await act(async () => {
      requestContentDeepLink({ kind: 'prompt', slug: 'ad-shot-b' })
    })
    expect(getPendingContentDeepLink()).toBeNull()
    const previewB = document.querySelector<HTMLElement>('[data-prompt-preview]')
    expect(previewB?.getAttribute('data-prompt-preview')).toBe('ad-shot-b')

    // Unknown prompt slug when loaded without fetch failure shows single info toast.
    await act(async () => {
      requestContentDeepLink({ kind: 'prompt', slug: 'does-not-exist' })
    })
    expect(getPendingContentDeepLink()).toBeNull()
    expect(mockState.toasts).toEqual([
      { message: 'libraries.prompt.deepLinkNotFound:does-not-exist', id: 'prompt-deep-link:does-not-exist' },
    ])
  })
})
