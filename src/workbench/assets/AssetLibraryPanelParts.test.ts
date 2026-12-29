// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { isAssetGridActivationKey } from './assetLibraryUsage'
import { AssetGridCell } from './AssetLibraryPanelParts'
import { TooltipProvider } from '../../design'
import i18n from '../../i18n'
import { buildNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { assetCaption, assetShotNames } from './assetShotNames'
import { assetPixelRatio, canvasNodeToAssetRefs, mediaGridIsPortrait, type AssetRef } from './assetTypes'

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
  it('puts a measured duration beside the filename only in compact editing cells', () => {
    const file: AssetRef = {
      id: 'clip', name: 'take 01.mp4', kind: 'video', durationSeconds: 4.25,
      renderUrl: 'nomi-local://asset/p/assets/take.mp4', thumbUrl: 'nomi-local://asset/p/assets/take.preview.jpg',
      source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'assets/take.mp4' },
    }
    const markup = (asset: AssetRef, compact = true, showDuration = true) => renderToStaticMarkup(
      React.createElement(TooltipProvider, null, React.createElement(AssetGridCell, { asset, compact, showDuration })),
    )
    const row = markup(file)
    expect(row).toContain('take 01.mp4')
    expect(row).toContain('<bdi title="take 01.mp4"')
    expect(row).toContain('title="0:04.25"')
    expect(row).toContain('>0:04</time>')
    expect(markup({ ...file, kind: 'audio', durationSeconds: 0.25 })).toContain('>0:00.25</time>')
    expect(markup(file, true, false)).not.toContain('<time')
    expect(markup(file, false)).not.toContain('<time')
    expect(markup({ ...file, kind: 'image' })).not.toContain('<time')
    for (const durationSeconds of [undefined, 0, -1, NaN, Infinity]) {
      expect(markup({ ...file, durationSeconds })).not.toContain('<time')
    }
  })

  it('shows one filename line and renders the image uncropped inside the shared uniform frame', () => {
    const asset: AssetRef = {
      id: 'portrait',
      kind: 'image',
      name: 'portrait-2x3.png',
      renderUrl: 'https://example.test/portrait.png',
      source: 'project',
      dimensions: { width: 2, height: 3 },
      origin: { source: 'project', projectId: 'p', relativePath: 'portrait-2x3.png' },
    }
    const landscapeGrid = renderToStaticMarkup(
      React.createElement(TooltipProvider, null,
        React.createElement(AssetGridCell, { asset, compact: true, draggable: false })),
    )
    expect(landscapeGrid).toContain('portrait-2x3.png')
    expect(landscapeGrid).toContain('aspect-ratio:16 / 9')
    expect(landscapeGrid).toContain('object-contain')
    const portraitGrid = renderToStaticMarkup(
      React.createElement(TooltipProvider, null,
        React.createElement(AssetGridCell, { asset, compact: true, gridPortrait: true, draggable: false })),
    )
    expect(portraitGrid).toContain('aspect-ratio:9 / 16')
  })

  it('picks 9:16 only when real pixel ratios are majority portrait; ties and missing dimensions use 16:9', () => {
    expect(mediaGridIsPortrait([16 / 9, 16 / 9, 9 / 16])).toBe(false)
    expect(mediaGridIsPortrait([9 / 16, 9 / 16, 16 / 9])).toBe(true)
    expect(mediaGridIsPortrait([16 / 9, 9 / 16])).toBe(false)
    expect(mediaGridIsPortrait([undefined, null, 1])).toBe(false)
    expect(assetPixelRatio({ dimensions: { width: 480, height: 270 } })).toBe(480 / 270)
    expect(assetPixelRatio({})).toBeUndefined()
  })
})

describe('Editing project asset preview', () => {
  const asset: AssetRef = {
    id: 'image-2', kind: 'image', name: '2.png', source: 'project',
    renderUrl: 'nomi-local://asset/p/assets/2.png',
    origin: { source: 'project', projectId: 'p', relativePath: 'assets/2.png' },
  }

  it('adds once with a separate button and leaves the draggable card for preview', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const onAddToTimeline = vi.fn()
    const onSelect = vi.fn()
    const onDragStartAsset = vi.fn()
    const props = { asset, compact: true, onSelect, onDragStartAsset, onAddToTimeline }
    try {
      act(() => root.render(React.createElement(TooltipProvider, null,
        React.createElement(AssetGridCell, props))))
      const card = host.querySelector<HTMLElement>('[role="button"][draggable="true"]')!
      const add = host.querySelector<HTMLButtonElement>('button[data-add-to-timeline]')
      expect(card.getAttribute('aria-haspopup')).toBe('dialog')
      expect(add).not.toBeNull()
      expect(add!.type).toBe('button')
      expect(add!.textContent?.trim()).toBe('')
      expect(add!.className).toContain('size-6')
      expect(add!.className).toContain('rounded-full')
      expect(add!.className).toContain('bg-nomi-paper/90')
      expect(add!.className).toContain('[&>svg]:size-[13px]')
      expect(add!.className).toContain('opacity-0')
      expect(add!.className).toContain('group-hover/tile:opacity-100')
      expect(add!.className).toContain('group-focus-within/tile:opacity-100')
      expect(add!.className).toContain('top-[5px]')
      expect(add!.className).toContain('right-[5px]')
      expect(add!.getAttribute('aria-label')).toBe('timelineEditor.addNamed:2.png')
      expect(add!.closest('[role="button"],[draggable="true"]')).toBeNull()
      expect(add!.tabIndex).toBe(0)
      expect(add!.draggable).toBe(false)
      act(() => add!.focus())
      expect(document.activeElement).toBe(add)
      // jsdom does not synthesize native button clicks. The keys must reach the browser unconsumed.
      for (const key of ['Enter', ' ']) {
        expect(add!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))).toBe(true)
      }
      act(() => {
        add!.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
        add!.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }))
      })
      expect(onAddToTimeline).toHaveBeenCalledOnce()
      expect(onAddToTimeline).toHaveBeenCalledWith(asset)
      expect(onSelect).not.toHaveBeenCalled()
      expect(onDragStartAsset).not.toHaveBeenCalled()

      act(() => {
        card.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true }))
        card.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true }))
        card.dispatchEvent(new MouseEvent('dblclick', { detail: 2, bubbles: true }))
        card.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }))
      })
      expect(onSelect.mock.calls.map(([, event]) => event.detail)).toEqual([1, 2])
      expect(onDragStartAsset).toHaveBeenCalledWith(asset, expect.anything())
      expect(onAddToTimeline).toHaveBeenCalledOnce()
    } finally {
      act(() => root.unmount())
      host.remove()
      vi.unstubAllGlobals()
    }
  })

  it('keeps the existing project selection double-click separate from the editing control', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const host = document.createElement('div')
    const root = createRoot(host)
    const onPreview = vi.fn()
    try {
      act(() => root.render(React.createElement(TooltipProvider, null,
        React.createElement(AssetGridCell, { asset, compact: true, selectable: true, onSelect: vi.fn(), onPreview }))))
      expect(host.querySelector('button[aria-haspopup="dialog"]')).toBeNull()
      host.querySelector('[role="button"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      expect(onPreview).toHaveBeenCalledWith(asset)
      expect(onPreview).toHaveBeenCalledOnce()
    } finally {
      act(() => root.unmount())
      vi.unstubAllGlobals()
    }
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
  it.each(['en', 'zh-CN'])('剪辑竖格的镜号不挤占镜名，悬停和操作仍用全称 (%s)', lng => {
    const node: GenerationCanvasNode = {
      id: 'n', kind: 'video', categoryId: 'shots', shotIndex: 2, title: lng === 'en' ? 'Entry' : '入场',
      position: { x: 0, y: 0 },
      result: { type: 'video', id: 'r', createdAt: 1, durationSeconds: 3.5, url: buildNomiLocalAssetUrl('p', 'assets/generated/entry.mp4') },
    }
    const asset = canvasNodeToAssetRefs(node)[0]
    const caption = assetCaption(asset, assetShotNames('p', [node], new Map(), []), (key, values) => i18n.t(key, { ...values, lng }))
    const render = (editing: boolean) => {
      const html = renderToStaticMarkup(React.createElement(TooltipProvider, null,
        React.createElement(AssetGridCell, {
          asset, caption, compact: true, gridPortrait: true, showDuration: editing,
          onSelect: vi.fn(), onAddToTimeline: editing ? vi.fn() : undefined,
        })))
      return new DOMParser().parseFromString(html, 'text/html')
    }
    const cell = render(true)
    expect(cell.querySelector('[data-media-caption] bdi')?.textContent).toBe(node.title)
    expect(cell.querySelector('[data-media-frame] b')?.textContent).toBe('02')
    expect(cell.querySelector('bdi')?.title).toBe(caption.title)
    expect(cell.querySelector('[aria-haspopup="dialog"]')?.getAttribute('aria-label')).toContain(caption.full)
    expect(cell.querySelector('[data-add-to-timeline]')?.getAttribute('aria-label')).toContain(caption.full)
    expect(cell.querySelector('time')?.title).toBe('0:03.50')
    const other = render(false)
    expect(other.querySelector('bdi')?.textContent).toBe(caption.title)
    expect(other.querySelector('[data-media-frame] b')).toBeNull()
  })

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

  it('横向视频放在统一素材格里时：画面居中不裁、时长常驻右下角、「+」是右上角 24px 浅圆', () => {
    const landscape: AssetRef = {
      id: 'wide-video',
      kind: 'video',
      name: 'street.mp4',
      durationSeconds: 7.25,
      dimensions: { width: 1280, height: 720 },
      renderUrl: 'nomi-local://asset/p/assets/street.mp4',
      thumbUrl: 'nomi-local://asset/p/assets/street.jpg',
      source: 'project',
      origin: { source: 'project', projectId: 'p', relativePath: 'assets/street.mp4' },
    }
    const html = renderToStaticMarkup(React.createElement(TooltipProvider, null,
      React.createElement(AssetGridCell, { asset: landscape, compact: true, showDuration: true, onSelect: () => undefined, onAddToTimeline: () => undefined })))
    expect(html).toContain('data-media-frame="true"')
    expect(html).toContain('aspect-ratio:16 / 9')
    expect(html).toContain('object-contain')
    expect(html).toContain('data-media-duration="true"')
    const duration = new DOMParser().parseFromString(html, 'text/html').querySelector('time')
    expect(duration?.title).toBe('0:07.25')
    expect(duration?.classList.contains('pointer-events-auto')).toBe(true)
    expect(html).toContain('bottom-[5px] right-[5px]')
    expect(html).toContain('size-6 rounded-full bg-nomi-paper/90')
    expect(html).toContain('right-[5px] top-[5px]')
  })
})
