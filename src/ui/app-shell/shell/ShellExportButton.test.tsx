// @vitest-environment jsdom
// 小箭头里是两项；没有去剪映能力（旧 preload / 非 Mac）就没有箭头。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

function installBridge(exports: Record<string, unknown>): void {
  Object.assign(window, { nomiDesktop: { platform: 'darwin', exports } })
}
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string, values?: object) => (values ? `${key}${JSON.stringify(values)}` : key), i18n: { language: 'en' } }),
}))

vi.mock('../../../workbench/project/projectCanvasReadSurface', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../workbench/project/projectCanvasReadSurface')>(),
  isProjectOpen: () => true,
}))

// 取数那一步要一个真项目；这里只看焦点，给它一份空清单。
vi.mock('../../../workbench/export/exportApi', () => ({
  createTimelineRenderPlan: () => ({ timeline: {}, manifest: { profile: { width: 1920, height: 1080 } } }),
}))
vi.mock('../../../workbench/export/textOverlayPng', () => ({ layoutTextOverlays: () => [] }))

import { TooltipProvider } from '../../../design'
import { createDefaultTimeline } from '../../../workbench/timeline/timelineMath'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { JianyingReceipt } from './JianyingReceipt'
import { ShellExportButton } from './ShellExportButton'

const host = document.createElement('div')
let root: ReturnType<typeof createRoot> | null = null

async function mount(exports: Record<string, unknown> = { sendToJianying: vi.fn() }, compact = false): Promise<void> {
  installBridge(exports)
  const timeline = createDefaultTimeline()
  timeline.textClips = [{ id: 't', text: 'x', style: 'caption', startFrame: 0, endFrame: 30 }]
  useWorkbenchStore.setState({ timeline })
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<TooltipProvider><ShellExportButton compact={compact} projectName="p" /></TooltipProvider>)
  })
}

afterEach(async () => {
  await act(async () => { root?.unmount() })
  document.body.innerHTML = ''
  Reflect.deleteProperty(window, 'nomiDesktop')
})

describe('ShellExportButton', () => {
  it('offers MP4 and Jianying from the arrow', async () => {
    await mount()
    const arrow = document.querySelector<HTMLButtonElement>('[data-shell-export-more]')
    expect(arrow).not.toBeNull()
    await act(async () => {
      arrow?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect([...document.querySelectorAll('[data-menu-item]')].map((item) => item.getAttribute('data-menu-item'))).toEqual(['mp4', 'jianying'])
  })

  it('folds into one menu button when the bar is crowded', async () => {
    await mount({ sendToJianying: vi.fn() }, true)
    expect(document.querySelector('[data-shell-export-more]')).toBeNull()
    const button = document.querySelector<HTMLButtonElement>('[data-shell-export]')
    expect(button?.getAttribute('aria-label')).toBe('timelinePreview.exportMenu')
    expect(button?.getAttribute('aria-haspopup')).toBe('menu')
    await act(async () => {
      button?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect([...document.querySelectorAll('[data-menu-item]')].map((item) => item.getAttribute('data-menu-item'))).toEqual(['mp4', 'jianying'])
  })

  it('keeps the crowded button a plain export where there is no menu', async () => {
    await mount({}, true)
    const button = document.querySelector<HTMLButtonElement>('[data-shell-export]')
    expect(button?.getAttribute('aria-label')).toBe('timelinePreview.exportMp4')
    expect(button?.getAttribute('aria-haspopup')).toBeNull()
  })

  it('keeps the keyboard on the export button while sending and after the receipt closes', async () => {
    for (const compact of [false, true]) {
      let finish: (value: unknown) => void = () => {}
      await mount({ sendToJianying: vi.fn(() => new Promise((resolve) => { finish = resolve })) }, compact)
      const main = () => document.querySelector<HTMLButtonElement>('[data-shell-export]')
      const press = (key: string) => act(async () => {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      const trigger = compact ? main() : document.querySelector<HTMLButtonElement>('[data-shell-export-more]')
      await act(async () => { trigger?.focus() })
      await press('Enter')
      await act(async () => { document.querySelector<HTMLElement>('[data-menu-item="jianying"]')?.focus() })
      await press('Enter')
      expect(document.activeElement).toBe(main())
      await act(async () => {
        finish({ ok: true, draftName: 'd', differences: [] })
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(document.querySelector('[data-jianying-receipt]')).not.toBeNull()
      await press('Escape')
      expect(document.querySelector('[data-jianying-receipt]')).toBeNull()
      expect(document.activeElement).toBe(main())

      // 键盘取消：进行中结束后按钮换了外壳，焦点还在导出按钮上。
      const again = async () => {
        await act(async () => { (compact ? main() : document.querySelector<HTMLButtonElement>('[data-shell-export-more]'))?.focus() })
        await press('Enter')
        await act(async () => { document.querySelector<HTMLElement>('[data-menu-item="jianying"]')?.focus() })
      }
      await again()
      await press('Enter')
      await act(async () => {
        finish({ ok: false, code: 'cancelled' })
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(document.activeElement).toBe(main())

      // 紧接着鼠标点：不沿用上一次的键盘判定。
      await again()
      await act(async () => {
        const item = document.querySelector<HTMLElement>('[data-menu-item="jianying"]')
        item?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
        item?.click()
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(main()?.getAttribute('aria-label')).toBe('timelinePreview.jianying.sending')
      expect(document.activeElement).not.toBe(main())
      await act(async () => {
        finish({ ok: false, code: 'cancelled' })
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      await act(async () => { root?.unmount() })
      document.body.innerHTML = ''
    }
  })

  it('shows no arrow without the capability', async () => {
    await mount({})
    expect(document.querySelector('[data-shell-export]')).not.toBeNull()
    expect(document.querySelector('[data-shell-export-more]')).toBeNull()
  })
})

describe('JianyingReceipt', () => {
  it('names two short shots and counts the rest, however many there are', async () => {
    document.body.appendChild(host)
    root = createRoot(host)
    const clipIds = Array.from({ length: 40 }, (_, index) => `c${index}`)
    await act(async () => {
      root?.render(
        <JianyingReceipt
          result={{ ok: true, draftName: 'd', differences: [{ code: 'framing', clipIds }] }}
          clipName={(id) => `${id} a very long shot name indeed`}
          onOpen={vi.fn()}
          onClose={vi.fn()}
        />,
      )
    })
    const line = document.querySelector('[data-jianying-difference="framing"]')?.textContent ?? ''
    expect(line).toContain('shotsTotal')
    expect(line).toContain('\\"total\\":40')
    expect(line).toContain('c0 a very …')
    expect(line).not.toContain('c2 ')
  })
})
