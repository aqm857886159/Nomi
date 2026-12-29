// @vitest-environment jsdom
import React, { act } from 'react'
import { MantineProvider } from '@mantine/core'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
import { enTimelinePreview, zhTimelinePreview } from '../../../i18n/locales/timelinePreview'
import { createDefaultTimeline } from '../../../workbench/timeline/kernel/timelineSavedForm'
import type { TimelineState } from '../../../workbench/timeline/timelineTypes'
import { TimelineMediaError } from '../../../workbench/export/timelineMedia'
import i18n from '../../../i18n'
import {
  getPreviewExportState,
  requestPreviewExportCancel,
  PREVIEW_EXPORT_IDLE,
  publishPreviewExportState,
  registerPreviewExportCancelHandler,
  resetPreviewExportState,
} from '../../../workbench/preview/previewExportRequest'
import { useTaskCenterOverlayStore } from '../../../workbench/taskCenter/taskCenterOverlayStore'
import TimelinePreview from '../../../workbench/preview/TimelinePreview'
import { ShellTopBar } from './ShellTopBar'

let currentLocale: 'en' | 'zh-CN' = 'en'
let useRealTranslations = false

function lookupPreviewCopy(key: string, options?: Record<string, unknown>): string {
  if (!useRealTranslations) return key
  const translate = i18n.getFixedT(currentLocale) as (key: string, options?: Record<string, unknown>) => string
  return key.startsWith('timelinePreview.') ? translate(key, options) : key
}

vi.mock('react-i18next', async importOriginal => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => lookupPreviewCopy(key, options),
    i18n: { language: currentLocale },
  }),
}))
vi.mock('../../../workbench/taskCenter/TaskCenterButton', () => ({ TaskCenterButton: () => null }))
vi.mock('../../../workbench/preview/EditingLayoutMenu', () => ({ default: () => null }))

const exportTimelineToMp4Mock = vi.fn()
const reportPreviewExportSuccessMock = vi.fn()
const reportPreviewExportFailureMock = vi.fn()

vi.mock('../../../workbench/export/exportApi', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../workbench/export/exportApi')>()
  return {
    ...actual,
    exportTimelineToMp4: (...args: unknown[]) => exportTimelineToMp4Mock(...args),
  }
})

vi.mock('../../../workbench/preview/previewExportFeedback', () => ({
  reportPreviewExportSuccess: (...args: unknown[]) => reportPreviewExportSuccessMock(...args),
  reportPreviewExportFailure: (...args: unknown[]) => reportPreviewExportFailureMock(...args),
}))

const openProject = vi.hoisted(() => ({ id: 'proj-ux-b1' }))
vi.mock('../../../workbench/project/projectCanvasReadSurface', () => ({
  isProjectOpen: (projectId: string) => projectId === openProject.id,
  withProjectAction: (fn: (project: { binding: { projectId: string } }) => unknown) => fn({ binding: { projectId: 'proj-ux-b1' } }),
}))

const state = vi.hoisted(() => ({
  timeline: { version: 1, fps: 30, scale: 1, playheadFrame: 0, tracks: [], textClips: [] } as TimelineState,
  storyboardDesignsByDocumentId: {},
  selectedTimelineClipIds: [] as string[],
  timelinePlaying: false,
  addTimelineTextClip: () => 'txt-1',
  updateTimelineTextClip: () => undefined,
  updateTimelineTextClipTransform: () => undefined,
  setTimelineClipFraming: () => undefined,
  setTimelineSelection: () => undefined,
  setTimelinePlaying: () => undefined,
  setTimelinePlayhead: () => undefined,
  timelinePlayheadFrame: 0,
  setCompositionResolution: vi.fn(),
  setCompositionQuality: vi.fn(),
}))
vi.mock('../../../workbench/workbenchStore', () => ({
  useWorkbenchStore: Object.assign((select: (snapshot: typeof state) => unknown) => select(state), {
    getState: () => state,
    subscribe: () => () => {},
  }),
}))

/** 顶栏那颗只打开小卡，真正开始的是卡里的黑钮。 */
const startButton = () => document.querySelector<HTMLButtonElement>('[data-export-start]')
async function clickAndExport(button: HTMLButtonElement) {
  await act(async () => button.click())
  await act(async () => startButton()!.click())
}

function exportMarkup() {
  const container = document.createElement('div')
  const root = createRoot(container)
  act(() => {
    root.render(<MantineProvider><ShellTopBar workspaceMode="preview" /></MantineProvider>)
  })
  const html = container.innerHTML
  const button = container.querySelector('[data-shell-export]')?.outerHTML
  act(() => {
    root.unmount()
  })
  return { html, button }
}

/** 按钮正在显示的那一句（其余是撑宽度的占位）。 */
const shownText = (button: Element) => button.querySelector('[data-shell-export-text]')?.textContent

describe('MP4 export card, task progress and explicit cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentLocale = 'en'
    useRealTranslations = false
    state.timeline = createDefaultTimeline()
    resetPreviewExportState()
  })

  afterEach(() => {
    resetPreviewExportState()
  })

  it('uses the original top-bar name once and never saves a placeholder on Escape or blank blur', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const target = { id: openProject.id, createdAt: 1, updatedAt: 1, name: 'draft', revision: 1, nativeDirectoryInstance: 'e'.repeat(64) }
    const rename = vi.fn<import('../../../workbench/project/useProjectRenameInput').RenameProject>().mockResolvedValue(null)
    const render = (project: typeof target) => act(() => root.render(
      <MantineProvider>
        <ShellTopBar workspaceMode="preview" projectId={project.id} projectName={project.name}
          renameTarget={project} onRenameProject={rename} />
      </MantineProvider>,
    ))
    function edit(value: string) {
      act(() => { host.querySelector('[data-shell-project-menu]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
      const input = host.querySelector<HTMLInputElement>('[data-shell-left-cluster] input')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      return input
    }
    try {
      render(target)
      const cancelled = edit('discard')
      act(() => { cancelled.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); cancelled.blur() })
      const blank = edit('  ')
      act(() => blank.blur())
      const unchanged = edit(' draft ')
      act(() => unchanged.blur())
      expect(rename).not.toHaveBeenCalled()
      const input = edit(' final ')
      render({ ...target, name: 'review', revision: 2 })
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        input.blur()
      })
      expect(rename).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(target), 'final')
    } finally {
      act(() => root.unmount())
      host.remove()
    }
  })

  it('disables native click on an empty timeline', () => {
    const { button } = exportMarkup()
    expect(button).toContain('disabled=""')
    expect(button).toContain('aria-label="timelinePreview.exportMp4"')
  })

  it('enables export for text-only content with positive duration', () => {
    state.timeline.textClips.push({ id: 'title', text: 'Title', style: 'title', startFrame: 0, endFrame: 30 })
    const { button } = exportMarkup()
    expect(button).toContain('aria-label="timelinePreview.exportMp4"')
    expect(button).not.toContain(' disabled=""')
  })

  it('keeps the resolution off the idle pill: text and aria-label are both the plain export name in zh-CN and en', () => {
    useRealTranslations = true
    state.timeline.textClips.push({ id: 'title', text: 'Title', style: 'title', startFrame: 0, endFrame: 30 })

    currentLocale = 'zh-CN'
    expect(exportMarkup().button).toContain('aria-label="导出 MP4"')
    expect(exportMarkup().button).toContain('data-shell-export-text="true">导出 MP4<')

    state.timeline.resolution = '720p'
    expect(exportMarkup().button).toContain('aria-label="导出 MP4"')
    expect(exportMarkup().button).toContain('data-shell-export-text="true">导出 MP4<')

    currentLocale = 'en'
    state.timeline.resolution = '1080p'
    expect(exportMarkup().button).toContain('aria-label="Export MP4"')
    expect(exportMarkup().button).toContain('data-shell-export-text="true">Export MP4<')
  })

  it('opens Tasks without putting percentages or a cancel action on the busy button', () => {
    useRealTranslations = true
    state.timeline.textClips.push({ id: 'title', text: 'Title', style: 'title', startFrame: 0, endFrame: 30 })

    currentLocale = 'zh-CN'
    publishPreviewExportState({ status: 'converting', progress: 0.42 })
    const zhBusy = exportMarkup()
    expect(zhBusy.html.match(/data-shell-export="true"/g)).toHaveLength(1)
    expect(zhBusy.button).not.toContain('disabled=""')
    expect(zhBusy.button).toContain(`data-shell-export-text="true">${zhTimelinePreview.exporting}<`)
    expect(zhBusy.button).not.toContain('animate-spin')
    expect(zhBusy.button).not.toContain('%')
    expect(zhBusy.button).toContain(`aria-label="${zhTimelinePreview.exportBusyReason}"`)

    currentLocale = 'en'
    const enBusy = exportMarkup()
    expect(enBusy.button).not.toContain('disabled=""')
    expect(enBusy.button).toContain(`data-shell-export-text="true">${enTimelinePreview.exporting}<`)
    expect(enBusy.button).toContain(`aria-label="${enTimelinePreview.exportBusyReason}"`)
    expect(enBusy.button).not.toContain('%')

    publishPreviewExportState({ status: 'converting', progress: 0.42, cancelling: true })
    const cancellingMarkup = exportMarkup()
    expect(cancellingMarkup.button).toContain('disabled=""')
    expect(cancellingMarkup.button).toContain(`data-shell-export-text="true">${enTimelinePreview.exportCancelling}<`)
  })

  it('requests the task panel, cancels only on explicit action, and allows re-export after cleanup', async () => {
    useRealTranslations = true
    currentLocale = 'zh-CN'
    state.timeline.textClips.push({ id: 'title', text: 'Title', style: 'title', startFrame: 0, endFrame: 30 })

    let exportRun = 0
    let settleCancelFromMain!: () => void
    exportTimelineToMp4Mock.mockImplementation((options: {
      signal?: AbortSignal
      onProgress?: (p: { status: 'preparing' | 'converting' | 'done'; ratio: number }) => void
    }) => {
      exportRun += 1
      if (exportRun === 1) {
        options.onProgress?.({ status: 'converting', ratio: 0.42 })
        return new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => {
            settleCancelFromMain = () => {
              const cancelledError = new Error('Export cancelled')
              cancelledError.name = 'ExportCancelledError'
              reject(cancelledError)
            }
          }, { once: true })
        })
      }
      options.onProgress?.({ status: 'done', ratio: 1 })
      return Promise.resolve({
        absolutePath: '/out/final.mp4',
        relativePath: 'exports/final.mp4',
        size: 512,
      })
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    try {
      await act(async () => {
        root.render(
          <MantineProvider>
            <ShellTopBar workspaceMode="preview" />
            <TimelinePreview
              aspectRatio="16:9"
              fps={30}
              playheadFrame={0}
              timeline={state.timeline}
            />
          </MantineProvider>,
        )
      })

      const getBtn = () => container.querySelector<HTMLButtonElement>('[data-shell-export]')!
      expect(shownText(getBtn())).toBe(zhTimelinePreview.exportMp4)
      expect(getBtn().disabled).toBe(false)

      // Opening and dismissing the card is not an export.
      await act(async () => getBtn().click())
      expect(getBtn().getAttribute('aria-expanded')).toBe('true')
      expect(exportTimelineToMp4Mock).not.toHaveBeenCalled()
      await act(async () => getBtn().click())
      expect(startButton()).toBeNull()
      expect(exportTimelineToMp4Mock).not.toHaveBeenCalled()
      await act(async () => getBtn().click())
      await act(async () => startButton()!.click())
      expect(document.querySelector('[data-export-card]')).toBeNull()
      expect(exportTimelineToMp4Mock).toHaveBeenCalledTimes(1)
      expect(getBtn().getAttribute('data-export-busy')).toBe('true')
      expect(getBtn().disabled).toBe(false)
      expect(shownText(getBtn())).toBe(zhTimelinePreview.exporting)
      const signal = exportTimelineToMp4Mock.mock.calls[0][0].signal
      const before = useTaskCenterOverlayStore.getState().openRequestSeq
      const extraCancelSpy = vi.fn()
      const unsubExtra = registerPreviewExportCancelHandler(extraCancelSpy)
      await act(async () => {
        getBtn().click()
      })
      expect(useTaskCenterOverlayStore.getState().openRequestSeq).toBe(before + 1)
      expect(extraCancelSpy).not.toHaveBeenCalled()
      expect(signal.aborted).toBe(false)
      expect(startButton()).toBeNull()
      await act(async () => {
        requestPreviewExportCancel(signal)
        requestPreviewExportCancel(signal)
      })
      unsubExtra()
      expect(extraCancelSpy).toHaveBeenCalledTimes(1)
      expect(exportTimelineToMp4Mock).toHaveBeenCalledTimes(1)
      expect(getBtn().disabled).toBe(true)
      expect(shownText(getBtn())).toBe(zhTimelinePreview.exportCancelling)

      // Second click while cancelling is blocked by disabled
      await act(async () => {
        getBtn().click()
      })
      expect(exportTimelineToMp4Mock).toHaveBeenCalledTimes(1)

      // 3. Main process finishes cleanup -> settles back to PREVIEW_EXPORT_IDLE with zero error banner/toast
      await act(async () => {
        settleCancelFromMain()
      })
      expect(getBtn().getAttribute('data-export-busy')).toBe('false')
      expect(getBtn().disabled).toBe(false)
      expect(shownText(getBtn())).toBe(zhTimelinePreview.exportMp4)
      expect(container.querySelector('[data-preview-export-error]')).toBeNull()
      expect(reportPreviewExportFailureMock).not.toHaveBeenCalled()
      expect(reportPreviewExportSuccessMock).not.toHaveBeenCalled()

      // 4. Click again to start second export -> succeeds cleanly!
      await clickAndExport(getBtn())
      expect(exportTimelineToMp4Mock).toHaveBeenCalledTimes(2)
      expect(getBtn().getAttribute('data-export-busy')).toBe('false')
      expect(reportPreviewExportSuccessMock).toHaveBeenCalledTimes(1)
      expect(reportPreviewExportFailureMock).not.toHaveBeenCalled()
      expect(PREVIEW_EXPORT_IDLE.status).toBe('idle')
    } finally {
      await act(async () => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('keeps the failure on screen while the timeline is the same, and drops it once the timeline changes or export is clicked again', async () => {
    const title = { id: 'title', text: 'Title', style: 'title' as const, startFrame: 0, endFrame: 30 }
    state.timeline = { ...state.timeline, textClips: [title] }
    reportPreviewExportFailureMock.mockImplementation(({ present }: { present: () => void }) => present())
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const show = (timeline: TimelineState) => act(async () => {
      state.timeline = timeline
      root.render(<MantineProvider><ShellTopBar workspaceMode="preview" /><TimelinePreview aspectRatio="16:9" fps={30} playheadFrame={0} timeline={timeline} /></MantineProvider>)
    })
    const clickExport = () => clickAndExport(container.querySelector<HTMLButtonElement>('[data-shell-export]')!)
    const said = () => container.querySelector('[data-preview-export-error]')?.textContent
    const refusal = new TimelineMediaError('「雨夜」的视频链接已失效')
    /** 点了导出，途中 `meanwhile`，然后失败。 */
    const failsAfter = async (thrown: string, meanwhile: () => unknown) => {
      let fail!: (error: Error) => void
      exportTimelineToMp4Mock.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject }))
      await clickExport()
      await meanwhile()
      await act(async () => fail(new Error(`Error invoking remote method 'nomi:exports:wait': ${thrown}`)))
    }
    const longer = (endFrame: number) => ({ ...state.timeline, textClips: [{ ...title, endFrame }] })
    const unreadable = '视频没有导出：0:12 处的「雨夜」读不出来'

    try {
      await show(state.timeline)
      exportTimelineToMp4Mock.mockRejectedValueOnce(refusal)
      await clickExport()
      expect(said()).toBe(refusal.message)
      // 播放、横滚、几段在后台存到了本机：时间轴内容没变，创作者可能还没看见。
      await show({ ...state.timeline, playheadFrame: 12, scale: 2, tracks: structuredClone(state.timeline.tracks) })
      expect(said()).toBe(refusal.message)
      await show({ ...state.timeline, textClips: [{ ...title, endFrame: 45 }] })
      expect(said()).toBeUndefined()

      exportTimelineToMp4Mock.mockRejectedValueOnce(refusal)
      await clickExport()
      expect(said()).toBe(refusal.message)
      // 途中没动过时间轴：点名。动过：那一段可能已经删了，不点名，但这句话要看得见；再改一次才收。
      await failsAfter(`ExportClipError: ${unreadable}`, () => undefined)
      expect(said()).toBe(unreadable)
      await failsAfter(`ExportClipError: ${unreadable}`, () => show(longer(60)))
      expect(said()).toBe(i18n.t('runtime.export.timelineChanged'))
      await show(longer(75))
      expect(said()).toBeUndefined()
      // 磁盘满和哪一段无关：改没改过都照说。
      await failsAfter('ExportFailedError: 磁盘空间不够', () => show(longer(90)))
      expect(said()).toBe('磁盘空间不够')
      // 途中切去别的项目：眼前是另一部片子，这一部没人改过，照点名。
      await failsAfter(`ExportClipError: ${unreadable}`, () => { openProject.id = 'another'; state.timeline = createDefaultTimeline() })
      expect(reportPreviewExportFailureMock.mock.lastCall![0]).toMatchObject({ message: unreadable })

      // 回到这一部：那句话还在；再点一次导出才收。
      openProject.id = 'proj-ux-b1'
      await show(longer(90))
      expect(said()).toBe(unreadable)
      exportTimelineToMp4Mock.mockReturnValueOnce(new Promise(() => {}))
      await clickExport()
      expect(said()).toBeUndefined()
    } finally {
      openProject.id = 'proj-ux-b1'
      await act(async () => root.unmount())
      container.remove()
    }
  })

  describe('一次导几条', () => {
    const container = document.createElement('div')
    let root: ReturnType<typeof createRoot>
    const button = () => container.querySelector<HTMLButtonElement>('[data-shell-export]')!
    const row = (aspect: string) => document.querySelector<HTMLInputElement>(`[data-export-aspect="${aspect}"] input`)!
    const asked = () => exportTimelineToMp4Mock.mock.calls.map(([options]) => [options.aspectRatio, options.outputName])
    const done = (name: string) => ({ absolutePath: `/out/${name}.mp4`, relativePath: `exports/${name}.mp4`, size: 1 })

    beforeEach(async () => {
      useRealTranslations = true
      currentLocale = 'zh-CN'
      reportPreviewExportFailureMock.mockImplementation(({ present }: { present: () => void }) => present())
      state.timeline = { ...state.timeline, aspects: ['9:16', '16:9'], textClips: [{ id: 'title', text: 'Title', style: 'title', startFrame: 0, endFrame: 30 }] }
      document.body.appendChild(container)
      root = createRoot(container)
      await act(async () => root.render(<MantineProvider><ShellTopBar workspaceMode="preview" /><TimelinePreview aspectRatio="9:16" fps={30} playheadFrame={0} timeline={state.timeline} /></MantineProvider>))
    })
    afterEach(async () => {
      await act(async () => root.unmount())
      container.remove()
    })

    it('留着的几种默认都勾上，一条导完再导下一条，文件名带画幅', async () => {
      const finish: Array<() => void> = []
      exportTimelineToMp4Mock.mockImplementation((options) => new Promise((resolve) => { options.onProgress({ status: 'converting', ratio: 0.5 }); finish.push(() => { options.onProgress({ status: 'done', ratio: 1 }); resolve(done(options.outputName)) }) }))
      await act(async () => button().click())
      expect(startButton()!.textContent).toBe('导出 2 条 MP4')
      expect(document.activeElement).toBe(startButton())
      await act(async () => startButton()!.click())
      expect(asked()).toEqual([['9:16', 'nomi-export-9x16']])
      expect(shownText(button())).toBe(zhTimelinePreview.exporting)
      expect(getPreviewExportState()).toMatchObject({ part: { index: 1, count: 2 }, progress: 0.25 })
      await act(async () => finish[0]())
      expect(asked()).toEqual([['9:16', 'nomi-export-9x16'], ['16:9', 'nomi-export-16x9']])
      expect(shownText(button())).toBe(zhTimelinePreview.exporting)
      expect(getPreviewExportState()).toMatchObject({ part: { index: 2, count: 2 }, progress: 0.75 })
      await act(async () => finish[1]())
      expect(reportPreviewExportSuccessMock.mock.calls.map(([result]) => result.relativePath)).toEqual(['exports/nomi-export-9x16.mp4', 'exports/nomi-export-16x9.mp4'])
      expect(button().getAttribute('data-export-busy')).toBe('false')
    })

    it('点掉一种只导剩下那条；全点掉就不能导', async () => {
      exportTimelineToMp4Mock.mockResolvedValue(done('one'))
      await act(async () => button().click())
      await act(async () => row('9:16').click())
      expect(startButton()!.textContent).toBe(i18n.t('timelinePreview.exportMp4'))
      await act(async () => row('16:9').click())
      expect(startButton()!.disabled).toBe(true)
      await act(async () => row('16:9').click())
      await act(async () => startButton()!.click())
      expect(asked()).toEqual([['16:9', 'nomi-export-16x9']])
    })

    it('第一条没导出来，第二条照样导；说清是哪一条', async () => {
      exportTimelineToMp4Mock.mockRejectedValueOnce(new TimelineMediaError('「雨夜」的视频链接已失效')).mockResolvedValueOnce(done('wide'))
      await clickAndExport(button())
      expect(asked()).toHaveLength(2)
      expect(reportPreviewExportSuccessMock).toHaveBeenCalledTimes(1)
      expect(container.querySelector('[data-preview-export-error]')!.textContent).toBe('竖版 9:16 没导出来：「雨夜」的视频链接已失效')
    })

    it('取消以后剩下的不再开始', async () => {
      exportTimelineToMp4Mock.mockImplementation((options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('Export cancelled'), { name: 'ExportCancelledError' })))
      }))
      await clickAndExport(button())
      await act(async () => button().click())
      expect(button().getAttribute('data-export-busy')).toBe('true')
      await act(async () => requestPreviewExportCancel(exportTimelineToMp4Mock.mock.calls[0][0].signal))
      expect(exportTimelineToMp4Mock).toHaveBeenCalledTimes(1)
      expect(button().getAttribute('data-export-busy')).toBe('false')
      expect(reportPreviewExportFailureMock).not.toHaveBeenCalled()
    })
  })
})
