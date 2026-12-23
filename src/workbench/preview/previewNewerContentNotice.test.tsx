// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import { newerTimeline } from '../timeline/kernel/timelineNewerFile.testkit'
import { createDefaultTimeline, saveTimeline } from '../timeline/kernel/timelineSavedForm'
import PreviewWorkspace from './PreviewWorkspace'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

// 只看提示条自己：舞台、时间轴面板、两侧栏各有各的测试。
vi.mock('../timeline/TimelinePanel', () => ({ default: () => null }))
vi.mock('./TimelinePreview', () => ({ default: () => null }))
vi.mock('./PreviewSourcePanel', () => ({ default: () => null }))
vi.mock('./inspector/PreviewInspector', () => ({ default: () => null }))
vi.mock('../AssistantPane', () => ({ AssistantPane: () => null }))
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}))

let host: HTMLDivElement
let root: Root
const notice = () => host.querySelector('[data-testid="timeline-newer-content"]')
const open = (timeline: unknown) => act(() => useWorkbenchStore.getState().setTimeline(timeline as never))

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<PreviewWorkspace active={false} />))
})
afterEach(() => {
  act(() => root.unmount())
  act(() => useWorkbenchStore.getState().setTimeline(undefined as never))
  host.remove()
  vi.unstubAllGlobals()
})

it('says once that a newer version put things here; closing it holds until the project is opened again', () => {
  open(saveTimeline(createDefaultTimeline(), null))
  expect(notice()).toBeNull()

  open(newerTimeline())
  expect(notice()?.textContent).toContain('timelinePreview.newerContent')

  act(() => (notice()!.querySelector('button') as HTMLButtonElement).click())
  expect(notice()).toBeNull()
  // 关掉以后照常剪，不会又冒出来。
  act(() => useWorkbenchStore.getState().nudgeTimelineClip('shot-4', 60))
  expect(notice()).toBeNull()

  open(newerTimeline())
  expect(notice()).not.toBeNull()
})

it('does not call a broken list "newer content": opening the project already says that one', () => {
  open({ ...saveTimeline(createDefaultTimeline(), null), tracks: { videoTrack: [] } })
  expect(useWorkbenchStore.getState().unreadTimelineContent?.malformed).toHaveLength(1)
  expect(notice()).toBeNull()
})
