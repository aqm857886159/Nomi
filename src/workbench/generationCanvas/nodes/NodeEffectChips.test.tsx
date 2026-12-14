import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const popoverCalls: Array<{ side?: string; align?: string; gap?: number; hasBoundaryRect: boolean }> = []

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'zh-CN' } }),
}))
vi.mock('../../../design/AnchoredPopover', () => ({
  AnchoredPopover: (props: { side?: string; align?: string; gap?: number; boundaryRect?: unknown; children: React.ReactNode }) => {
    popoverCalls.push({ side: props.side, align: props.align, gap: props.gap, hasBoundaryRect: typeof props.boundaryRect === 'function' })
    return React.createElement('div', { 'data-mock-popover': 'true' }, props.children)
  },
}))
vi.mock('../../promptLibrary/usePromptLibrary', () => ({
  usePromptLibrary: () => ({ items: [], loading: false, error: null, reload: vi.fn() }),
}))
vi.mock('../../promptLibrary/useUserPrompts', () => ({
  useUserPrompts: () => ({ items: [], loading: false, error: null, reload: vi.fn() }),
}))

import { LibraryPicker } from '../../library/LibraryPicker'
import { useNodeEffectChips } from './NodeEffectChips'
import { SkillMedia } from '../../skillLibrary/SkillMedia'
import { TooltipProvider } from '../../../design'

describe('NodeEffectChips & LibraryPicker (R256-09)', () => {
  it('opens prompt presets popover with side=top, align=end, and workspace boundaryRect', () => {
    popoverCalls.length = 0
    vi.spyOn(React, 'useState').mockImplementationOnce(() => [true, vi.fn()]).mockImplementationOnce(() => ['', vi.fn()])
    function Harness() {
      return useNodeEffectChips({ enabled: true, empty: true, kind: 'image', onSelect: vi.fn() }).more
    }
    renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(Harness)))
    vi.restoreAllMocks()
    expect(popoverCalls).toEqual([{ side: 'top', align: 'end', gap: 8, hasBoundaryRect: true }])
  })

  it('requests bounded thumbnail width for small LibraryPicker rows on nomi-local skill previews', () => {
    const html = renderToStaticMarkup(React.createElement(LibraryPicker, {
      rows: [{
        id: 'effect-character-three-view',
        name: '人物三视图',
        desc: 'test',
        section: '内置',
        cover: 'nomi-local://skill-preview/effect-character-three-view',
        preview: { url: 'nomi-local://skill-preview/effect-character-three-view', type: 'image' },
      }],
      categories: ['全部'],
      searchLabel: '搜索',
    }))
    expect(html).toContain('nomi-local://skill-preview/effect-character-three-view?w=112')
  })

  it('leaves large SkillMedia previews unresized when thumbnailWidth is omitted', () => {
    const html = renderToStaticMarkup(React.createElement(SkillMedia, {
      cover: 'nomi-local://skill-preview/effect-character-three-view',
      preview: { url: 'nomi-local://skill-preview/effect-character-three-view', type: 'image' },
    }))
    expect(html).toContain('src="nomi-local://skill-preview/effect-character-three-view"')
    expect(html).not.toContain('?w=')
  })
})
