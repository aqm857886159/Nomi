// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { LibraryPrompt } from '../api/promptLibraryApi'
import { PromptCard } from './PromptCard'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}))

function samplePrompt(overrides: Partial<LibraryPrompt> = {}): LibraryPrompt {
  return {
    id: 'curated-cold-brew-pour-cascade',
    title: '晨光手冲咖啡仪式',
    prompt: 'Pour-over coffee in warm morning light',
    mediaUrl: 'nomi-local://skill-preview/curated-cold-brew-pour-cascade/assets/cover.webp',
    mediaType: 'image',
    promptType: 'image',
    origin: 'public',
    source: '广告',
    sourceId: 'builtin-curated-effects',
    sourceUrl: 'https://example.com/ad',
    tags: ['广告'],
    ...overrides,
  }
}

describe('PromptCard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders image covers at natural aspect ratio without 4:3 crop in drawer host', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(<PromptCard prompt={samplePrompt()} size="drawer" onOpen={vi.fn()} />))
      const card = container.querySelector('[data-prompt-card="curated-cold-brew-pour-cascade"]')
      const cover = container.querySelector('[data-prompt-cover]')
      const img = container.querySelector<HTMLImageElement>('img[data-skill-media="image"]')
      expect(card?.getAttribute('data-board')).toBe('prompts-drawer.card')
      expect(cover?.className).not.toContain('aspect-[4/3]')
      expect(img).not.toBeNull()
      expect(img?.className).toContain('h-auto')
      expect(img?.className).toContain('w-full')
      expect(img?.className).not.toContain('object-cover')
      expect(img?.className).toContain('min-h-[84px]')

      act(() => {
        img!.dispatchEvent(new Event('load'))
      })
      expect(img?.className).not.toContain('min-h-[84px]')
    } finally {
      act(() => root.unmount())
    }
  })

  it('renders video covers with natural aspect ratio once the first frame loads', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(
        <PromptCard
          prompt={samplePrompt({
            id: 'curated-video-ad',
            mediaUrl: 'nomi-local://skill-preview/curated-video-ad/assets/cover.mp4',
            mediaType: 'video',
            promptType: 'video',
          })}
          size="drawer"
          onOpen={vi.fn()}
        />,
      ))
      const wrapper = container.querySelector('[data-skill-media="video"]')
      const video = container.querySelector<HTMLVideoElement>('video')
      expect(wrapper?.className).toContain('aspect-[4/3]')
      expect(video?.className).not.toContain('object-cover')

      act(() => {
        video!.dispatchEvent(new Event('loadeddata'))
      })
      expect(wrapper?.className).not.toContain('aspect-[4/3]')
      expect(video?.className).toContain('h-auto')
      expect(video?.className).toContain('w-full')
    } finally {
      act(() => root.unmount())
    }
  })

  it('keeps the bounded 4:3 cover box for text-only prompts without media', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      act(() => root.render(
        <PromptCard
          prompt={samplePrompt({ id: 'user-text-only', origin: 'user', mediaUrl: '' })}
          size="page"
          onOpen={vi.fn()}
        />,
      ))
      const cover = container.querySelector('[data-prompt-cover]')
      expect(cover?.className).toContain('aspect-[4/3]')
      expect(container.querySelector('[data-prompt-text-cover]')).not.toBeNull()
    } finally {
      act(() => root.unmount())
    }
  })
})
