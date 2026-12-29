// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SkillListItemDto } from '../api/skillApi'
import type { SkillGalleryEntry } from './skillGallery'
import { SkillLibraryContent } from './SkillLibraryPanel'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

const state = vi.hoisted(() => ({
  language: 'zh-CN',
  items: [] as SkillListItemDto[],
  exportPackage: vi.fn<(dirName: string) => Promise<null>>().mockResolvedValue(null),
}))

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: state.language },
  }),
}))

vi.mock('./useWorkbenchSkills', () => ({
  useWorkbenchSkills: () => ({
    items: state.items,
    loaded: true,
    loading: false,
    error: null,
    remove: vi.fn(),
    importPackage: vi.fn(),
    exportPackage: state.exportPackage,
  }),
}))

// jsdom 没有虚拟列表可见高度；保留真实 children（空态/提示）与视图卡片。
vi.mock('../library/LibrarySectionList', () => ({
  LibrarySectionList: ({
    views,
    keyOf,
    renderItem,
    children,
  }: {
    views: { items: SkillGalleryEntry[] }[]
    keyOf: (item: SkillGalleryEntry) => string
    renderItem: (item: SkillGalleryEntry) => React.ReactNode
    children?: React.ReactNode
  }) => (
    <div data-library-scroll>
      {children}
      {views.flatMap((view) => view.items).map((item) => (
        <div key={keyOf(item)}>{renderItem(item)}</div>
      ))}
    </div>
  ),
}))

vi.mock('./SkillDetail', () => ({
  SkillDetail: ({ entry, onClose, onExport }: { entry: SkillGalleryEntry; onClose: () => void; onExport: () => void }) => (
    <div data-skill-detail={entry.skill.name}>
      <span data-detail-title>{entry.title}</span>
      <span data-detail-desc>{entry.description}</span>
      <button type="button" data-detail-export onClick={onExport} />
      <button type="button" data-detail-close onClick={onClose} />
    </div>
  ),
}))

function builtinSkill(name: string, titleZh: string, titleEn: string, summaryZh: string, summaryEn: string): SkillListItemDto {
  return {
    origin: 'builtin',
    name,
    directoryName: name,
    label: titleZh,
    description: summaryZh,
    author: null,
    stageLabels: [],
    isPlaybook: false,
    manifestError: null,
    packageVersion: '1.0.0',
    contentHash: `hash-${name}`,
    neededProviders: ['video'],
    curation: {
      kind: 'skill',
      title: { 'zh-CN': titleZh, en: titleEn },
      summary: { 'zh-CN': summaryZh, en: summaryEn },
      creatorSummary: { 'zh-CN': summaryZh, en: summaryEn },
      group: { 'zh-CN': '导演', en: 'Directing' },
      appliesTo: ['video'],
      slots: [],
      license: 'MIT',
      source: { url: 'https://example.com/skill', revision: '1', author: 'test', changes: 'test', evidence: [] },
    },
  }
}

describe('SkillLibraryContent', () => {
  afterEach(() => {
    state.language = 'zh-CN'
    state.items = []
    state.exportPackage.mockClear()
    document.body.innerHTML = ''
  })

  it('reveals ready-made built-in skills under a compact hint when Mine is empty in drawer host, while keeping search no-match intact', () => {
    state.items = [
      builtinSkill('camera-previs-guide', '运镜', 'Camera moves', '定好机位和镜头走法', 'Plan camera moves'),
      builtinSkill('director-3dbox', '先看站位', 'Block it first', '摆出人物站位和机位', 'Block characters first'),
    ]
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))
      const menuBtn = container.querySelector<HTMLButtonElement>('[data-library-category-menu]')
      expect(menuBtn).not.toBeNull()
      act(() => menuBtn!.click())
      const mineItem = [...document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
        .find((el) => el.textContent?.includes('libraries.layout.mine'))
      expect(mineItem).toBeDefined()
      act(() => mineItem!.click())

      const hint = container.querySelector('[data-library-mine-empty][data-board="skills-drawer.mine-empty-hint"]')
      expect(hint).not.toBeNull()
      expect(hint?.textContent).toBe('libraries.skill.mineEmptyInline')
      const cards = container.querySelectorAll('[data-skill-card][data-board="skills-drawer.card"]')
      expect(cards).toHaveLength(2)

      const search = container.querySelector<HTMLInputElement>('input[type="search"]')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'zzznomatch404')
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(container.querySelector('[data-board="skills-drawer.mine-empty-hint"]')).toBeNull()
      expect(container.querySelectorAll('[data-skill-card]')).toHaveLength(0)
      expect(container.textContent).toContain('libraries.skill.noMatch')
      const reset = [...container.querySelectorAll('button')]
        .find((btn) => btn.textContent === 'libraries.layout.resetFilters')
      expect(reset).toBeDefined()
    } finally {
      act(() => root.unmount())
    }
  })

  it('keeps the full empty state without revealing built-ins when Mine is empty in page host', () => {
    state.items = [
      builtinSkill('camera-previs-guide', '运镜', 'Camera moves', '定好机位和镜头走法', 'Plan camera moves'),
    ]
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(<SkillLibraryContent host="page" toolbarHost={null} />))
      const mineTab = container.querySelector<HTMLButtonElement>('[data-library-category="mine"]')
      expect(mineTab).not.toBeNull()
      act(() => mineTab!.click())

      expect(container.querySelector('[data-library-mine-empty]')).not.toBeNull()
      expect(container.querySelector('[data-board="skills-drawer.mine-empty-hint"]')).toBeNull()
      expect(container.textContent).toContain('libraries.skill.noMine')
      expect(container.querySelectorAll('[data-skill-card]')).toHaveLength(0)
    } finally {
      act(() => root.unmount())
    }
  })

  it('opens and exports the matching import when two skill packages declare the same name', async () => {
    const first: SkillListItemDto = {
      ...builtinSkill('garden-demo', 'Garden', 'Garden', 'Summer', 'Summer'),
      origin: 'user', curation: undefined,
    }
    const next = { ...first, directoryName: 'garden-demo-2', description: 'Winter', contentHash: 'winter' }
    state.items = [first, next]
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))
      const search = container.querySelector<HTMLInputElement>('input[type="search"]')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Winter')
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const cards = container.querySelectorAll<HTMLButtonElement>('[data-skill-card="skill:garden-demo"]')
      expect(cards).toHaveLength(1)
      act(() => cards[0].click())
      await act(async () => { container.querySelector<HTMLButtonElement>('[data-detail-export]')!.click() })
      expect(state.exportPackage.mock.calls).toEqual([[next.directoryName]])
      expect(container.querySelector('[data-detail-desc]')?.textContent).toBe(next.description)

      state.items = [first]
      act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))
      expect(container.querySelector('[data-skill-detail]')).toBeNull()
    } finally {
      act(() => root.unmount())
    }
  })

  it('resolves open SkillDetail live from current items when language or catalog refreshes', () => {
    state.language = 'zh-CN'
    state.items = [
      builtinSkill('camera-previs-guide', '运镜', 'Camera moves', '定好机位和镜头走法', 'Plan camera moves'),
    ]
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))
      const card = container.querySelector<HTMLButtonElement>('[data-skill-card="skill:camera-previs-guide"]')
      expect(card).not.toBeNull()
      act(() => card!.click())

      expect(container.querySelector('[data-detail-title]')?.textContent).toBe('运镜')
      expect(container.querySelector('[data-detail-desc]')?.textContent).toBe('定好机位和镜头走法')

      state.language = 'en'
      act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))
      expect(container.querySelector('[data-detail-title]')?.textContent).toBe('Camera moves')
      expect(container.querySelector('[data-detail-desc]')?.textContent).toBe('Plan camera moves')

      state.items = [
        builtinSkill('camera-previs-guide', '运镜', 'Camera craft', '定好机位和镜头走法', 'Plan camera craft'),
      ]
      act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))
      expect(container.querySelector('[data-detail-title]')?.textContent).toBe('Camera craft')
      expect(container.querySelector('[data-detail-desc]')?.textContent).toBe('Plan camera craft')
    } finally {
      act(() => root.unmount())
    }
  })
})
