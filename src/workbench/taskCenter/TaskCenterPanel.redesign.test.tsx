// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { notifications, notificationsStore } from '@mantine/notifications'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { TaskCenterPanel } from './TaskCenterPanel'
import { useProductionRunStore } from '../production/productionRunStore'
import { productionRunApi } from '../production/productionRunApi'
import type { ProductionRun } from '../../../electron/shared/contracts/productionRunTypes'
import { reportPreviewExportSuccess } from '../preview/previewExportFeedback'
import { publishPreviewExportState, registerPreviewExportCancelHandler, requestPreviewExportCancel, resetPreviewExportState } from '../preview/previewExportRequest'
import { useTaskCenterOverlayStore } from './taskCenterOverlayStore'
import type { ExportJobSnapshot } from '../../../electron/shared/contracts/exportJobManager'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}
if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
}

const SHOT_06_VENDOR_ERROR =
  '[vendor-error:{"provider":"apimart","code":"1301","status":400,"message":"内容安全审核拒绝：画面描述含违规敏感元素"}] 内容安全审核拒绝：画面描述含违规敏感元素'

async function renderPanel(exportJobs: ExportJobSnapshot[] = []): Promise<{ cleanup: () => Promise<void> }> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <MantineProvider env="test">
        <TaskCenterPanel
          projectId="proj-1"
          opened
          onClose={vi.fn()}
          productionRuns={[]}
          exportJobs={exportJobs}
        />
      </MantineProvider>,
    )
  })
  return {
    cleanup: async () => {
      await act(async () => {
        root.unmount()
      })
      host.remove()
    },
  }
}

describe('TaskCenterPanel Option 2A redesign', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    useGenerationQueueStore.setState({ entries: [], batches: {} })
  })

  afterEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    useGenerationQueueStore.setState({ entries: [], batches: {} })
  })

  it.each(['zh-CN', 'en'])('shows preparation before a job exists, with a separate scoped cancel button (%s)', async (locale) => {
    await i18n.changeLanguage(locale)
    const controller = new AbortController()
    const run = { projectId: 'proj-1', signal: controller.signal }
    const cancel = vi.fn(() => controller.abort())
    const unsubscribe = registerPreviewExportCancelHandler(cancel)
    const { cleanup } = await renderPanel()
    try {
      act(() => publishPreviewExportState({ status: 'preparing', progress: 0.25, part: { index: 1, count: 2 }, run }))
      const row = document.querySelector<HTMLElement>('[data-preview-export]')!
      expect(row.querySelector('[data-task-progress-percent]')?.textContent).toContain('25%')
      expect(row.textContent).toContain(i18n.t('timelinePreview.exportingPart', { index: 1, count: 2 }))
      const button = row.querySelector<HTMLButtonElement>('[data-task-action="cancel_preview_export"]')!
      expect(button.textContent).toBe(i18n.t('taskCenter.row.cancel'))
      act(() => { row.click(); requestPreviewExportCancel(new AbortController().signal) })
      expect(cancel).not.toHaveBeenCalled()
      act(() => { button.click(); button.click() })
      expect(cancel).toHaveBeenCalledTimes(1)
      act(() => publishPreviewExportState({ status: 'preparing', progress: 0, run: { projectId: 'another', signal: new AbortController().signal } }))
      expect(document.querySelector('[data-preview-export]')).toBeNull()
    } finally {
      unsubscribe()
      await cleanup()
      resetPreviewExportState()
    }
  })

  const relativeOutputPath = 'exports/final.mp4'
  const grade = { contentDecoded: true, width: 90, height: 160, durationSeconds: 4, audio: 'none', audioExpected: false, black: 'some' } as const
  const selfCheck = { ...grade, blackRanges: [{ startSeconds: 1, endSeconds: 2 }, { startSeconds: 3, endSeconds: 3.96 }] }
  const reportFilm = (projectId: string, relativePath: string) =>
    reportPreviewExportSuccess({ projectId, relativePath, selfCheck, actionLabel: i18n.t('timelinePreview.showExportedFile'), page: null })
  const notices = () => {
    const { notifications: shown, queue } = notificationsStore.getState()
    return [...shown, ...queue].map(item => item.id)
  }
  const receipt = { verified: true, status: 'succeeded', jobId: 'finished', relativeOutputPath, selfCheck }
  const job = {
    id: 'finished', projectId: 'proj-1', status: 'succeeded', result: { relativeOutputPath, selfCheck },
  } as unknown as ExportJobSnapshot
  const openFilm = () => act(async () => {
    const button = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === i18n.t('taskCenter.exportJob.revealOutput'))
    expect(button).toBeDefined()
    button!.click()
  })

  it('plays the verified file, seeks to the measured section and keeps the folder separate', async () => {
    const session = createProjectSessionTestHarness()
    await session.open('proj-1')
    const showInFolder = vi.fn().mockResolvedValue({ ok: true })
    const verify = vi.fn().mockResolvedValue(receipt)
    vi.stubGlobal('nomiDesktop', { exports: { verify, showInFolder } })
    const p = await renderPanel([job])
    try {
      reportFilm('proj-1', relativeOutputPath)
      reportFilm('proj-2', relativeOutputPath)
      reportFilm('proj-1', 'exports/other.mp4')
      expect(notices()).toEqual(['export:proj-1:exports/final.mp4', 'export:proj-2:exports/final.mp4', 'export:proj-1:exports/other.mp4'])
      expect(verify).not.toHaveBeenCalled()
      expect(document.body.textContent).toContain(i18n.t('timelinePreview.exportCheck.blackRange', { from: 1, to: 2 }))
      await openFilm()
      expect(notices()).toEqual(['export:proj-2:exports/final.mp4', 'export:proj-1:exports/other.mp4'])
      expect(showInFolder).not.toHaveBeenCalled()
      expect(verify).toHaveBeenCalledWith('finished')
      const video = document.querySelector<HTMLVideoElement>('[data-asset-preview-dialog] video')!
      expect(video.getAttribute('src')).toBe('nomi-local://asset/proj-1/exports/final.mp4')
      const marks = document.querySelectorAll<HTMLButtonElement>('[data-export-markers] button')
      expect(marks).toHaveLength(2)
      act(() => marks[1]!.click())
      expect(video.currentTime).toBe(3)
      act(() => document.querySelector<HTMLButtonElement>('[data-asset-preview-dialog] button')!.click())
      await act(async () => { document.querySelector<HTMLButtonElement>('[data-task-action="reveal_export_output"]')!.click() })
      expect(showInFolder).toHaveBeenCalledTimes(1)
      expect(showInFolder).toHaveBeenCalledWith({ projectId: 'proj-1', relativePath: relativeOutputPath })
      verify.mockResolvedValueOnce({ ...receipt, selfCheck: grade })
      await openFilm()
      expect(document.querySelector('[data-asset-preview-dialog] video')).toBeTruthy()
      expect(document.querySelector('[data-export-markers]')).toBeNull()
      act(() => document.querySelector<HTMLButtonElement>('[data-asset-preview-dialog] button')!.click())
      verify.mockResolvedValueOnce({ ...receipt, selfCheck: grade, pictureGaps: [{ startSeconds: 2, endSeconds: 4 }] })
      await openFilm()
      const gap = document.querySelector<HTMLButtonElement>('[data-export-markers] button')!
      expect(gap.textContent).toBe(i18n.t('timelinePreview.exportCheck.pictureGap', { from: 2, to: 4 }))
      act(() => gap.click())
      expect(document.querySelector<HTMLVideoElement>('[data-asset-preview-dialog] video')!.currentTime).toBe(2)
    } finally {
      notifications.clean()
      await p.cleanup()
      session.dispose()
      vi.unstubAllGlobals()
    }
  })

  it('rejects a replaced output and a late receipt after leaving and reopening the same project', async () => {
    const session = createProjectSessionTestHarness()
    await session.open('proj-1')
    let resolve!: (value: unknown) => void
    const pending = new Promise(done => { resolve = done })
    const verify = vi.fn().mockResolvedValueOnce({ ...receipt, verified: false })
      .mockResolvedValueOnce({ ...receipt, relativeOutputPath: 'exports/other.mp4' })
      .mockReturnValueOnce(pending)
    const showInFolder = vi.fn()
    vi.stubGlobal('nomiDesktop', { exports: { verify, showInFolder } })
    const p = await renderPanel([job])
    try {
      reportFilm('proj-1', relativeOutputPath)
      await openFilm()
      expect(document.querySelector('[data-asset-preview-dialog]')).toBeNull()
      await openFilm()
      expect(document.querySelector('[data-asset-preview-dialog]')).toBeNull()
      await openFilm()
      await act(async () => {
        await session.open('proj-2')
        await session.open('proj-1')
        resolve(receipt)
      })
      expect(verify).toHaveBeenCalledTimes(3)
      expect(notices()).toContain('export:proj-1:exports/final.mp4')
      expect(document.querySelector('[data-asset-preview-dialog]')).toBeNull()
      expect(showInFolder).not.toHaveBeenCalled()
    } finally {
      notifications.clean()
      await p.cleanup()
      session.dispose()
      vi.unstubAllGlobals()
    }
  })

  it('uses the pushed group immediately and only loads the open detail once per newer revision', async () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    const initial = {
      runId: 'run-1', projectId: 'proj-1', revision: 1, status: 'running', stageId: 'generate',
      playbook: { name: 'brand.promo', version: '1' }, origin: { host: 'nomi' },
      jobs: [], gates: [], stages: [], artifacts: [], budget: {}, updatedAt: new Date().toISOString(),
    } as unknown as ProductionRun
    const completed = { ...initial, status: 'completed' as const, revision: 2 }
    let finish!: (run: ProductionRun) => void
    const read = vi.spyOn(productionRunApi, 'read').mockReturnValue(new Promise(resolve => { finish = resolve }))
    const render = (run: ProductionRun) => act(async () => {
      root.render(<MantineProvider env="test">
        <TaskCenterPanel projectId="proj-1" opened onClose={vi.fn()} productionRuns={[run]} exportJobs={[]} />
      </MantineProvider>)
    })
    try {
      await render(initial)
      await act(async () => { useProductionRunStore.setState({ projectId: 'proj-1', run: initial }) })
      expect(read).not.toHaveBeenCalled()
      await render(completed)
      expect(document.querySelector('[data-task-id="production-run:run-1"]')?.getAttribute('data-task-group')).toBe('done')
      await render(completed)
      expect(read).toHaveBeenCalledExactlyOnceWith('proj-1', 'run-1')
      await act(async () => { finish(completed) })
      expect(document.querySelector('[data-production-task-card]')?.closest('[data-task-group]')?.getAttribute('data-task-group')).toBe('done')
    } finally {
      await act(async () => { root.unmount() })
      read.mockRestore()
      useProductionRunStore.getState().reset()
    }
  })

  it('uses 380px width, 44px header with inline counts + segmented filter, de-nests standalone rows, and hides single-retry duplicate header button', async () => {
    const now = Date.now()
    const failedNode = {
      ...createGenerationNode({ id: 'shot-06', kind: 'image', title: 'Shot 06' }),
      status: 'error' as const,
      error: SHOT_06_VENDOR_ERROR,
      meta: { modelKey: 'gpt-image-2' },
    }
    const doneNodes = [1, 2, 3].map((idx) => ({
      ...createGenerationNode({ id: `shot-0${idx}`, kind: 'image', title: `Shot 0${idx}` }),
      status: 'success' as const,
      result: {
        id: `res-${idx}`,
        type: 'image' as const,
        url: `https://fixture.invalid/${idx}.png`,
        model: 'gpt-image-2',
        createdAt: now - idx * 60_000,
      },
      meta: { modelKey: 'gpt-image-2' },
    }))
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [failedNode, ...doneNodes],
      edges: [],
      groups: [],
      selectedNodeIds: [],
    })
    useGenerationQueueStore.setState({
      batches: {
        b1: { id: 'b1', projectId: 'proj-1', createdAt: now - 120_000, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 1 },
        b2: { id: 'b2', projectId: 'proj-1', createdAt: now - 120_000, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0 },
        b3: { id: 'b3', projectId: 'proj-1', createdAt: now - 120_000, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0 },
        b4: { id: 'b4', projectId: 'proj-1', createdAt: now - 120_000, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0 },
      },
      entries: [
        { id: 'e-fail', batchId: 'b1', nodeId: 'shot-06', waveIndex: 0, state: 'error', error: SHOT_06_VENDOR_ERROR, enqueuedAt: now - 90_000, startedAt: now - 89_000, endedAt: now - 85_000 },
        { id: 'e-1', batchId: 'b2', nodeId: 'shot-01', waveIndex: 0, state: 'success', enqueuedAt: now - 90_000, startedAt: now - 89_000, endedAt: now - 60_000 },
        { id: 'e-2', batchId: 'b3', nodeId: 'shot-02', waveIndex: 0, state: 'success', enqueuedAt: now - 90_000, startedAt: now - 89_000, endedAt: now - 120_000 },
        { id: 'e-3', batchId: 'b4', nodeId: 'shot-03', waveIndex: 0, state: 'success', enqueuedAt: now - 90_000, startedAt: now - 89_000, endedAt: now - 180_000 },
      ],
    })

    const { cleanup } = await renderPanel()
    try {
      const panel = document.querySelector<HTMLElement>('[data-nomi-right-panel="tasks"]')!
      expect(panel).not.toBeNull()
      expect(panel.style.width).toContain('380px')

      const header = panel.firstElementChild as HTMLElement
      expect(header.className).toContain('h-11')
      expect(panel.querySelector('[data-task-header-summary]')?.textContent).toBe('1 失败 · 3 完成')

      // De-nested standalone list: no collapsible 单独生成 toggle, direct 需要处理 + hairline + 已完成 (3)
      expect(panel.querySelector('[data-task-standalone-toggle]')).toBeNull()
      expect(panel.querySelector('[data-task-standalone-needs-attention="true"]')).not.toBeNull()
      expect(panel.querySelector('[data-task-standalone-divider="true"]')).not.toBeNull()
      const completedHeader = panel.querySelector('[data-task-standalone-completed="true"]')?.textContent
      expect(completedHeader).toContain('已完成 (3)')

      // Zero duplicate Retry buttons when retryableFailedCount === 1
      expect(panel.querySelector('[data-task-standalone-retry-failed]')).toBeNull()
      expect(panel.querySelector('[data-task-batch-retry-failed]')).toBeNull()

      // Balanced rows (min-h-[52px], items-center, h-8 w-11 thumbnail, right-aligned metadata)
      const failRow = panel.querySelector('[data-task-node-id="shot-06"]')!
      expect(failRow.className).toContain('min-h-[52px]')
      expect(failRow.querySelector('[data-task-thumbnail="shot-06"]')?.className).toContain('h-8 w-11')
      expect(failRow.textContent).not.toContain('[vendor-error:')
      expect(failRow.querySelector('[data-generation-message]')?.textContent).toBe(
        i18n.t('generationCommon.observability.error.contentPolicy.requestReason'),
      )

      const doneRow = panel.querySelector('[data-task-node-id="shot-01"]')!
      expect(doneRow.querySelector('[data-task-model-name]')?.textContent).toBe('gpt-image-2')
      expect(doneRow.querySelector('[data-task-relative-time]')?.textContent).toBeTruthy()

      // Segmented filter: clicking 失败 1 filters to failed rows only
      const radios = [...panel.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
      expect(radios.map((r) => r.textContent?.trim())).toEqual(['全部', '失败 1'])
      await act(async () => {
        radios[1]!.click()
      })
      expect(panel.querySelectorAll('[data-task-id]').length).toBe(1)
      expect(panel.querySelector('[data-task-node-id="shot-06"]')).not.toBeNull()
      const run = { projectId: 'proj-1', signal: new AbortController().signal }
      act(() => {
        publishPreviewExportState({ status: 'preparing', progress: 0, run })
        useTaskCenterOverlayStore.setState(({ openRequestSeq }) => ({ openRequestSeq: openRequestSeq + 1 }))
      })
      expect(panel.querySelector('[data-preview-export]')).not.toBeNull()
      expect(panel.querySelector('[data-task-node-id="shot-06"]')).not.toBeNull()
    } finally {
      act(() => resetPreviewExportState())
      await cleanup()
    }
  })

  it('shows batch 全部重试 only when retryableFailedCount >= 2', async () => {
    const now = Date.now()
    const n1 = { ...createGenerationNode({ id: 's1', kind: 'image', title: 'Shot 1' }), status: 'error' as const, error: 'HTTP 500 upstream' }
    const n2 = { ...createGenerationNode({ id: 's2', kind: 'image', title: 'Shot 2' }), status: 'error' as const, error: 'HTTP 500 upstream' }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [n1, n2], edges: [], groups: [], selectedNodeIds: [] })
    useGenerationQueueStore.setState({
      batches: { b1: { id: 'b1', projectId: 'proj-1', createdAt: now, total: 2, cancelRequested: false, paused: false, consecutiveFailures: 2 } },
      entries: [
        { id: 'b1:s1', batchId: 'b1', nodeId: 's1', waveIndex: 0, state: 'error', error: 'HTTP 500 upstream', enqueuedAt: now },
        { id: 'b1:s2', batchId: 'b1', nodeId: 's2', waveIndex: 0, state: 'error', error: 'HTTP 500 upstream', enqueuedAt: now },
      ],
    })

    const { cleanup } = await renderPanel()
    try {
      const panel = document.querySelector<HTMLElement>('[data-nomi-right-panel="tasks"]')!
      expect(panel.querySelector('[data-task-batch-retry-failed="b1"]')?.textContent).toBe(
        i18n.t('taskCenter.batch.retryFailed'),
      )
    } finally {
      await cleanup()
    }
  })

  it('orders attention tasks before running production runs (D1-A)', async () => {
    const now = Date.now()
    const deer = { ...createGenerationNode({ id: 'deer', kind: 'image', title: '小鹿' }), status: 'recoverable' as const }
    const doneShot = {
      ...createGenerationNode({ id: 'shop', kind: 'image', title: '相机店内景' }),
      status: 'success' as const,
      result: { id: 'res-shop', type: 'image' as const, url: 'https://fixture.invalid/shop.png', createdAt: now },
    }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [deer, doneShot], edges: [], groups: [], selectedNodeIds: [] })
    useGenerationQueueStore.setState({
      batches: {
        b1: { id: 'b1', projectId: 'proj-1', createdAt: now, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 1 },
        b2: { id: 'b2', projectId: 'proj-1', createdAt: now, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0 },
      },
      entries: [
        { id: 'b1:deer', batchId: 'b1', nodeId: 'deer', waveIndex: 0, state: 'error', enqueuedAt: now, startedAt: now, endedAt: now },
        { id: 'b2:shop', batchId: 'b2', nodeId: 'shop', waveIndex: 0, state: 'success', enqueuedAt: now, startedAt: now, endedAt: now },
      ],
    })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <TaskCenterPanel
            projectId="proj-1"
            opened
            onClose={vi.fn()}
            productionRuns={[{
              runId: 'run-stale',
              projectId: 'proj-1',
              status: 'running',
              activeStage: 'generate',
              stageOrder: ['generate'],
              stages: [],
              jobs: [],
              playbook: { id: 'pb-1', name: 'Story' },
              authoring: { title: '制作任务' },
              executionMode: 'committed',
              budget: { authorized: 3, reserved: 2, actual: 1, currency: 'credits' },
              createdAt: new Date(now).toISOString(),
              updatedAt: new Date(now).toISOString(),
            } as never]}
            exportJobs={[]}
          />
        </MantineProvider>,
      )
    })
    try {
      const panel = document.querySelector<HTMLElement>('[data-nomi-right-panel="tasks"]')!
      const sections = [...panel.querySelectorAll('[data-task-section]')].map((el) => el.getAttribute('data-task-section'))
      expect(sections).toEqual(['attention', 'running', 'done'])
    } finally {
      await act(async () => { root.unmount() })
      host.remove()
    }
  })
})
