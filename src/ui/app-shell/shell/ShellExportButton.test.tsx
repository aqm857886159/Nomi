// @vitest-environment jsdom
// 只有一颗「导出 MP4」，点开是那张卡；没有去剪映能力（旧 preload / 不支持的平台）卡里就没有那一行。
import { MantineProvider } from '@mantine/core'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** 名单此刻停了哪几样；改它就像主进程刚取到新名单一样，界面当场跟上。 */
let paused: string[] = []
let announce = () => {}
const pause = (names: string[]) => { paused = names; announce() }

function installBridge(exports: Record<string, unknown>, platform: string): void {
  Object.assign(window, { nomiDesktop: { platform, exports, pausedFeatures: {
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

// 取数那一步要一个真项目；这里只看焦点和送的是哪种画幅，给它一份空清单。
const planned = vi.hoisted(() => vi.fn())
vi.mock('../../../workbench/export/exportApi', () => ({
  prepareTimelineRenderPlan: async (options: { aspectRatio: string }) => {
    planned(options.aspectRatio)
    return { timeline: {}, manifest: { profile: { width: 1920, height: 1080 } } }
  },
  isExportCancelledError: () => false,
  readExportFailure: () => ({ sentence: null }),
}))
vi.mock('../../../workbench/export/textOverlayPng', () => ({ layoutTextOverlays: () => [] }))

import { TooltipProvider } from '../../../design'
import { useJianyingHandoff } from '../../../workbench/export/jianying/jianyingHandoff'
import { publishPreviewExportState, requestPreviewExport, resetPreviewExportState } from '../../../workbench/preview/previewExportRequest'
import { createDefaultTimeline, loadTimeline } from '../../../workbench/timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { JianyingReceipt } from './JianyingReceipt'
import { ShellExportButton } from './ShellExportButton'

const host = document.createElement('div')
let root: ReturnType<typeof createRoot> | null = null

async function mount(exports: Record<string, unknown> = { sendToJianying: vi.fn() }, compact = false, platform = 'darwin'): Promise<void> {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  installBridge(exports, platform)
  const timeline = createDefaultTimeline()
  timeline.textClips = [{ id: 't', text: 'x', style: 'caption', startFrame: 0, endFrame: 30 }]
  useWorkbenchStore.setState({ timeline })
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<MantineProvider><TooltipProvider><ShellExportButton compact={compact} projectName="p" /></TooltipProvider></MantineProvider>)
  })
}

afterEach(async () => {
  paused = []
  announce()
  await act(async () => { root?.unmount() })
  document.body.innerHTML = ''
  Reflect.deleteProperty(window, 'nomiDesktop')
})

describe('ShellExportButton', () => {
  it.each([['darwin', false], ['darwin', true], ['win32', false], ['win32', true]] as const)('opens the one card from the one button, %s compact=%s', async (platform, compact) => {
    await mount({ sendToJianying: vi.fn() }, compact, platform)
    const buttons = document.querySelectorAll<HTMLButtonElement>('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].getAttribute('aria-label')).toBe('timelinePreview.exportMp4')
    expect(buttons[0].getAttribute('aria-haspopup')).toBe('dialog')
    await act(async () => { buttons[0].click() })
    expect(document.querySelector('[data-export-card] [data-export-start]')).not.toBeNull()
    const jianying = document.querySelector('[data-export-card] [data-export-jianying]')
    expect(jianying?.textContent).toBe('timelinePreview.jianying.continue')
    // 改了回不来，得在点之前就说，不等送完。
    expect(jianying?.nextElementSibling?.textContent).toBe('timelinePreview.jianying.oneWay')
  })

  it.each(['darwin', 'win32'])('on %s while going on to Jianying is paused: the item stays, greyed, with the one sentence; MP4 still works; it comes back by itself', async (platform) => {
    const sendToJianying = vi.fn()
    await mount({ sendToJianying }, false, platform)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-shell-export]')?.click() })
    await act(async () => { pause(['jianying']) })
    const jianying = () => document.querySelector<HTMLButtonElement>('[data-export-card] [data-export-jianying]')!
    const mp4 = () => document.querySelector<HTMLButtonElement>('[data-export-card] [data-export-start]')!
    expect(jianying().disabled).toBe(true)
    expect(jianying().nextElementSibling?.textContent).toBe('common.featurePaused')
    expect(mp4().disabled).toBe(false)
    await act(async () => { jianying().click() })
    expect(sendToJianying).not.toHaveBeenCalled()

    await act(async () => { pause([]) })
    expect(jianying().disabled).toBe(false)
    expect(jianying().nextElementSibling?.textContent).toBe('timelinePreview.jianying.oneWay')
  })

  it('says which aspect goes to Jianying when the film keeps several, whatever is ticked for MP4', async () => {
    await mount({ sendToJianying: vi.fn(async () => ({ ok: false, code: 'cancelled' })) })
    await act(async () => {
      useWorkbenchStore.setState({ timeline: loadTimeline({ version: 1, fps: 30, tracks: [], textClips: [{ id: 't', text: 'x', style: 'caption', startFrame: 0, endFrame: 30 }], aspect: '16:9', otherAspects: ['9:16'], viewAspect: '9:16' }).timeline })
      document.querySelector<HTMLButtonElement>('[data-shell-export]')?.click()
    })
    await act(async () => { document.querySelector<HTMLInputElement>('[data-export-aspect="9:16"] input')?.click() })
    const jianying = document.querySelector<HTMLButtonElement>('[data-export-jianying]')
    expect(jianying?.textContent).toBe('timelinePreview.jianying.continue · timelinePreview.aspect.tall{"ratio":"9:16"}')
    await act(async () => { jianying?.click() })
    expect(planned.mock.lastCall).toEqual(['9:16'])
    await act(async () => { useJianyingHandoff.setState({ result: null }); resetPreviewExportState() })
  })

  it.each(['darwin', 'win32', 'linux'])('keeps Jianying off the card where it cannot be reached on %s', async (platform) => {
    await mount(platform === 'linux' ? { sendToJianying: vi.fn() } : {}, false, platform)
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-shell-export]')?.click() })
    const card = document.querySelector('[data-export-card]')
    expect(card?.querySelector('[data-export-start]')).not.toBeNull()
    expect(card?.textContent).not.toContain('jianying')
  })

  it('keeps the Windows export card closed on an empty timeline', async () => {
    const send = vi.fn()
    await mount({ sendToJianying: send }, false, 'win32')
    await act(async () => { useWorkbenchStore.setState({ timeline: createDefaultTimeline() }) })
    const trigger = document.querySelector<HTMLButtonElement>('[data-shell-export]')
    expect(trigger?.disabled).toBe(true)
    await act(async () => { trigger?.click() })
    expect(document.querySelector('[data-export-card]')).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })

  it('holds the same widest labels whatever it is busy with, showing only the current one', async () => {
    await mount()
    const sizers = () => [...document.querySelectorAll('[data-shell-export-sizer]')].map((el) => el.textContent)
    const shown = () => document.querySelector('[data-shell-export-text]')?.textContent
    const idle = sizers()
    expect(idle).toEqual(['timelinePreview.exportMp4', 'timelinePreview.jianying.cancel', 'timelinePreview.exportCancelling', 'timelinePreview.exporting'])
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
    const item = () => document.querySelector<HTMLElement>('[data-export-jianying]')

    // jsdom 不把按键变成按钮点击；照浏览器的样子补上（被拦下默认动作就不点）。
    const press = (key: string) => act(async () => {
      const target = document.activeElement as HTMLElement
      const passed = target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      if (passed && (key === 'Enter' || key === ' ') && target instanceof HTMLButtonElement) target.click()
      await settle()
    })
    const sendByKeyboard = async () => {
      await act(async () => { main()?.focus() })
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

    it('stays on the same button while sending; Enter on it cancels', async () => {
      const before = main()
      await sendByKeyboard()
      expect(send).toHaveBeenCalledTimes(1)
      expect(main()?.getAttribute('aria-haspopup')).toBeNull()
      expect(main()).toBe(before)
      expect(document.activeElement).toBe(before)
      await press('Enter')
      expect(document.querySelector('[data-export-card]')).toBeNull()
      expect(cancelJianying).toHaveBeenCalledTimes(1)
      await finishWith(cancelled)
      expect(main()).toBe(before)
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

    it('closes an open card when an export starts, and does not reopen it', async () => {
      await act(async () => { main()?.focus() })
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
      await vi.waitFor(() => expect(document.activeElement).toBe(main()))
    })

    it('does not take focus for a mouse send after a keyboard one', async () => {
      await sendByKeyboard()
      await finishWith(cancelled)
      await act(async () => { (document.activeElement as HTMLElement).blur() })
      await act(async () => {
        main()?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
        main()?.click()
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
