// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { isAssetGridActivationKey } from './assetLibraryUsage'
import { AssetGridCell } from './AssetLibraryPanelParts'
import { TooltipProvider } from '../../design'
import type { AssetRef } from './assetTypes'

vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({
    t: (key: string, values?: { name?: string }) => values?.name ? `${key}:${values.name}` : key,
  }),
}))

describe('AssetGridCell keyboard contract', () => {
  it('activates on Enter or Space and ignores navigation keys', () => {
    expect(isAssetGridActivationKey('Enter')).toBe(true)
    expect(isAssetGridActivationKey(' ')).toBe(true)
    expect(isAssetGridActivationKey('ArrowDown')).toBe(false)
  })
})

describe('AssetGridCell compact presentation', () => {
  it('shows one filename line and uses known intrinsic ratio for the media frame', () => {
    const asset: AssetRef = {
      id: 'portrait',
      kind: 'image',
      name: 'portrait-2x3.png',
      renderUrl: 'https://example.test/portrait.png',
      source: 'project',
      dimensions: { width: 2, height: 3 },
      origin: { source: 'project', projectId: 'p', relativePath: 'portrait-2x3.png' },
    }
    const html = renderToStaticMarkup(
      React.createElement(TooltipProvider, null,
        React.createElement(AssetGridCell, { asset, compact: true, draggable: false })),
    )
    expect(html).toContain('portrait-2x3.png')
    expect(html).toContain('aspect-ratio:0.6666666666666666')
  })
})

describe('AssetGridCell selection tick', () => {
  const asset: AssetRef = {
    id: 'hero',
    kind: 'image',
    name: 'hero.png',
    renderUrl: 'nomi-local://asset/p/assets/hero.png',
    source: 'project',
    origin: { source: 'project', projectId: 'p', relativePath: 'assets/hero.png' },
  }
  const render = (props: Partial<React.ComponentProps<typeof AssetGridCell>>) => renderToStaticMarkup(
    React.createElement(TooltipProvider, null, React.createElement(AssetGridCell, { asset, compact: true, selectable: true, ...props })),
  )

  it.each([true, false])('keeps Enter and Space on the selection toggle (compact=%s)', (compact) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.createElement('div')
    const root = createRoot(host)
    const onSelect = vi.fn()
    const onToggleSelect = vi.fn()
    try {
      act(() => root.render(React.createElement(TooltipProvider, null,
        React.createElement(AssetGridCell, { asset, compact, selectable: true, onSelect, onToggleSelect }))))
      const toggle = host.querySelector<HTMLButtonElement>('[data-asset-select-toggle]')!
      for (const key of ['Enter', ' ']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        expect(toggle.dispatchEvent(event)).toBe(true)
      }
      toggle.click()
      expect(onToggleSelect).toHaveBeenCalledWith(asset)
      expect(onSelect).not.toHaveBeenCalled()
      host.querySelector('[role="button"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(onSelect).toHaveBeenCalledOnce()
    } finally {
      act(() => root.unmount())
      vi.unstubAllGlobals()
    }
  })

  it('有多选开关时，对勾是一颗可按的按钮（aria-pressed 反映是否选中）', () => {
    const html = render({ selected: true, onToggleSelect: () => undefined })
    expect(html).toContain('data-asset-select-toggle="hero.png"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('assetLibrary.toggleSelectNamed:hero.png')
  })

  it('没有多选开关时，对勾只是状态标记', () => {
    const html = render({ selected: true })
    expect(html).not.toContain('data-asset-select-toggle')
  })
})

describe('素材卡片的镜名和媒体标识', () => {
  it.each([true, false])('compact=%s 时显示镜名和版本，视频只保留播放三角', compact => {
    const asset: AssetRef = {
      id: 'movie', kind: 'video', name: 'video-123.mp4', source: 'project',
      renderUrl: 'nomi-local://asset/p/assets/generated/video-123.mp4', thumbUrl: 'poster.jpg',
      origin: { source: 'project', projectId: 'p', relativePath: 'assets/generated/video-123.mp4' },
    }
    const title = 'Shot 04 · A long shot title that will not fit in a narrow drawer'
    const caption = { title, version: 'Version 3', full: `${title} · Version 3` }
    const html = renderToStaticMarkup(React.createElement(TooltipProvider, null,
      React.createElement(AssetGridCell, { asset, compact, caption, onSelect: () => undefined })))
    expect(html).toContain(`aria-label="${caption.full}"`)
    expect(html).toContain('>Version 3</span>')
    expect(html).not.toContain('assetLibrary.video')
    expect(html.match(/<svg\b/g)).toHaveLength(1)
  })
})
