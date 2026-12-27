// @vitest-environment jsdom
// 小箭头里是两项；没有去剪映能力（旧 preload / 非 Mac）就没有箭头。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 名单此刻停了哪几样；改它就像主进程刚取到新名单一样，界面当场跟上。 */
let paused: string[] = []
let announce = () => {}
const pause = (names: string[]) => { paused = names; announce() }

function installBridge(exports: Record<string, unknown>): void {
  Object.assign(window, { nomiDesktop: { platform: 'darwin', exports, pausedFeatures: {
    snapshot: async () => paused, onChanged: (callback: () => void) => { announce = callback; return () => {} },
  } } })
}
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string, values?: object) => (values ? `${key}${JSON.stringify(values)}` : key), i18n: { language: 'en' } }),
}))

vi.mock('../../../workbench/project/projectCanvasReadSurface', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../workbench/project/projectCanvasReadSurface')>(),
  isProjectOpen: () => true,
}))

vi.mock('../../../workbench/preview/previewExportRequest', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../workbench/preview/previewExportRequest')>(),
  requestPreviewExport: vi.fn(),
}))

// 取数那一步要一个真项目；这里只看焦点，给它一份空清单。
vi.mock('../../../workbench/export/exportApi', () => ({
  prepareTimelineRenderPlan: async () => ({ timeline: {}, manifest: { profile: { width: 1920, height: 1080 } } }),
  isExportCancelledError: () => false,
  readExportFailure: () => ({ sentence: null }),
}))
vi.mock('../../../workbench/export/textOverlayPng', () => ({ layoutTextOverlays: () => [] }))

import { TooltipProvider } from '../../../design'
import { useJianyingHandoff } from '../../../workbench/export/jianying/jianyingHandoff'
import { publishPreviewExportState, requestPreviewExport, resetPreviewExportState } from '../../../workbench/preview/previewExportRequest'
import { createDefaultTimeline } from '../../../workbench/timeline/kernel/timelineSavedForm'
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

  it('while going on to Jianying is paused: the item stays, greyed, with the one sentence; MP4 still works; it comes back by itself', async () => {
    const sendToJianying = vi.fn()
    await mount({ sendToJianying })
    const open = async () => {
      await act(async () => {
        document.querySelector('[data-shell-export-more]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      return (id: string) => document.querySelector(`[data-menu-item="${id}"]`)!
    }
    await act(async () => pause(['jianying']))
    const item = await open()
    expect(item('jianying').textContent).toContain('common.featurePaused')
    expect(item('jianying').getAttribute('aria-disabled')).toBe('true')
    expect(item('mp4').getAttribute('aria-disabled')).toBeNull()
    await act(async () => { item('jianying').dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(sendToJianying).not.toHaveBeenCalled()

    await act(async () => pause([]))
    expect(item('jianying').getAttribute('aria-disabled')).toBeNull()
    expect(item('jianying').textContent).toContain('timelinePreview.jianying.oneWay')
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

  it('holds the same widest labels whatever it is busy with, showing only the current one', async () => {
    await mount()
    const sizers = () => [...document.querySelectorAll('[data-shell-export-sizer]')].map((el) => el.textContent)
    const shown = () => document.querySelector('[data-shell-export-text]')?.textContent
    const idle = sizers()
    expect(idle).toEqual(['timelinePreview.exportMp4', 'timelinePreview.jianying.cancel', 'timelinePreview.exportCancelling', 'timelinePreview.exporting{"percent":100}'])
    expect(shown()).toBe('timelinePreview.exportMp4')
    await act(async () => { publishPreviewExportState({ status: 'sending', progress: 0 }) })
    expect(sizers()).toEqual(idle)
    expect(shown()).toBe('timelinePreview.jianying.cancel')
    expect(document.querySelector('[data-shell-export]')?.getAttribute('aria-label')).toBe('timelinePreview.jianying.sending')
    await act(async () => { resetPreviewExportState() })
  })

  describe.each([['wide', false], ['crowded', true]] as const)('keyboard focus, %s bar', (_name, compact) => {
    let finish: (value: unknown) => void = () => {}
    const cancelJianying = vi.fn()
    const openJianying = vi.fn()
    const send = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    const main = () => document.querySelector<HTMLButtonElement>('[data-shell-export]')
    const trigger = () => (compact ? main() : document.querySelector<HTMLButtonElement>('[data-shell-export-more]'))
    const item = () => document.querySelector<HTMLElement>('[data-menu-item="jianying"]')

    // jsdom 不把按键变成按钮点击；照浏览器的样子补上（被拦下默认动作就不点）。
    const press = (key: string) => act(async () => {
      const target = document.activeElement as HTMLElement
      const passed = target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      if (passed && (key === 'Enter' || key === ' ') && target instanceof HTMLButtonElement) target.click()
      await settle()
    })
    const sendByKeyboard = async () => {
      await act(async () => { trigger()?.focus() })
      await press('Enter')
      await act(async () => { item()?.focus() })
      await press('Enter')
    }
    const finishWith = (value: unknown) => act(async () => { finish(value); await settle() })
    const done = { ok: true, draftName: 'd', differences: [] }
    const cancelled = { ok: false, code: 'cancelled' }

    beforeEach(async () => {
      vi.clearAllMocks()
      useJianyingHandoff.setState({ result: null })
      resetPreviewExportState()
      await mount({ sendToJianying: send, cancelJianying, openJianying }, compact)
    })

    it('stays on the same trigger while sending; Enter on it cancels when crowded', async () => {
      const before = trigger()
      await sendByKeyboard()
      expect(send).toHaveBeenCalledTimes(1)
      expect(trigger()?.getAttribute(compact ? 'aria-haspopup' : 'aria-disabled')).toBe(compact ? 'false' : 'true')
      expect(trigger()).toBe(before)
      expect(document.activeElement).toBe(before)
      await press('Enter')
      expect(document.querySelector('[data-menu-item]')).toBeNull()
      expect(cancelJianying).toHaveBeenCalledTimes(compact ? 1 : 0)
      await finishWith(cancelled)
      expect(trigger()).toBe(before)
      expect(document.activeElement).toBe(before)
    })

    it('does not pull the keyboard back once the creator has moved on', async () => {
      await sendByKeyboard()
      await act(async () => { (document.activeElement as HTMLElement).blur() })
      await press(' ')
      await press(' ')
      await finishWith(cancelled)
      await press(' ')
      await press(' ')
      expect(document.activeElement).toBe(document.body)
      expect(requestPreviewExport).not.toHaveBeenCalled()
      expect(cancelJianying).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('leaves focus alone when the receipt appears', async () => {
      await sendByKeyboard()
      await act(async () => { (document.activeElement as HTMLElement).blur() })
      await finishWith(done)
      expect(document.querySelector('[data-jianying-receipt]')).not.toBeNull()
      expect(document.activeElement).toBe(document.body)
      await press(' ')
      expect(openJianying).not.toHaveBeenCalled()
      expect(requestPreviewExport).not.toHaveBeenCalled()
    })

    it('closes an open menu when an export starts, and does not reopen it', async () => {
      await act(async () => { trigger()?.focus() })
      await press('Enter')
      expect(item()).not.toBeNull()
      await act(async () => { publishPreviewExportState({ status: 'sending', progress: 0 }); await settle() })
      expect(item()).toBeNull()
      await act(async () => { resetPreviewExportState(); await settle() })
      expect(item()).toBeNull()
    })

    const closers = {
      escape: () => press('Escape'),
      outside: () => act(async () => {
        document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        await settle()
      }),
      cross: () => act(async () => {
        ;[...document.querySelectorAll<HTMLElement>('[data-jianying-receipt] button')]
          .find((button) => button.textContent === 'timelinePreview.jianying.close')?.click()
        await settle()
      }),
    }
    it.each(Object.keys(closers) as (keyof typeof closers)[])('closes by %s without moving focus it never took', async (way) => {
      await sendByKeyboard()
      await act(async () => { (document.activeElement as HTMLElement).blur() })
      await finishWith(done)
      expect(document.querySelector('[data-jianying-receipt] [role="status"]')?.textContent).toContain('jianying.done')
      await closers[way]()
      expect(document.querySelector('[data-jianying-receipt]')).toBeNull()
      expect(document.activeElement).toBe(document.body)
    })

    it('returns to the trigger when the receipt closes', async () => {
      await sendByKeyboard()
      await finishWith(done)
      // 一直等在按钮上的人，回执接过焦点。
      // 焦点是浮层挂好之后才挪过去的：等它到了再看，机器忙时固定等一会儿不够。
      await vi.waitFor(() => expect(document.querySelector('[data-jianying-receipt]')?.parentElement?.contains(document.activeElement)).toBe(true))
      await press('Escape')
      expect(document.querySelector('[data-jianying-receipt]')).toBeNull()
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger()))
    })

    it('does not take focus for a mouse send after a keyboard one', async () => {
      await sendByKeyboard()
      await finishWith(cancelled)
      await act(async () => { (document.activeElement as HTMLElement).blur() })
      await act(async () => {
        trigger()?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        await settle()
      })
      await act(async () => {
        item()?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
        item()?.click()
        await settle()
      })
      expect(send).toHaveBeenCalledTimes(2)
      expect(document.activeElement).toBe(document.body)
      await finishWith(cancelled)
      expect(document.activeElement).toBe(document.body)
    })
  })

  it('shows no arrow without the capability', async () => {
    await mount({})
    expect(document.querySelector('[data-shell-export]')).not.toBeNull()
    expect(document.querySelector('[data-shell-export-more]')).toBeNull()
  })
})

describe('JianyingReceipt', () => {
  it('keeps same-named clips apart by time and places unnamed ones by time', async () => {
    await mount()
    const timeline = createDefaultTimeline()
    const base = { type: 'audio' as const, sourceNodeId: '', label: '雨声', frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0, url: 'nomi-local://asset/p/a.mp3' }
    timeline.tracks.find((track) => track.type === 'audio')!.clips = [
      { ...base, id: 'a', startFrame: 0, endFrame: 30 },
      { ...base, id: 'b', startFrame: 360, endFrame: 390 },
      { ...base, id: 'c', label: '', url: '', startFrame: 720, endFrame: 750 },
    ]
    await act(async () => {
      useWorkbenchStore.setState({ timeline })
      useJianyingHandoff.setState({ result: { ok: true, draftName: 'd', differences: [{ code: 'audioShort', clipIds: ['a', 'b'] }, { code: 'sourceShort', clipIds: ['c'] }], projectId: 'p' } })
    })
    const line = (code: string) => document.querySelector(`[data-jianying-difference="${code}"]`)?.textContent ?? ''
    expect(line('audioShort')).toMatch(/雨声 0:00.*雨声 0:12/)
    expect(line('sourceShort')).toContain('runtime.export.media.at{\\"time\\":\\"0:24\\"}')
    await act(async () => { useJianyingHandoff.setState({ result: null }) })
  })


  it('names two short shots and counts the rest, however many there are', async () => {
    document.body.appendChild(host)
    root = createRoot(host)
    const clipIds = Array.from({ length: 40 }, (_, index) => `c${index}`)
    await act(async () => {
      root?.render(
        <JianyingReceipt
          result={{ ok: true, draftName: 'd', differences: [{ code: 'framing', clipIds }] }}
          clipName={(id) => ({ name: `${id} a very long shot name indeed` })}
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
