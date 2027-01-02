// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../design/tooltip'
import { PREVIEW_TEXT_EDIT_EVENT, takePreviewTextEdit } from '../preview/previewExportRequest'
import { useWorkbenchStore } from '../workbenchStore'
import { loadTimeline } from './kernel/timelineSavedForm'
import { markTimelineIncomingAssets } from './timelineDragPayload'
import { carryOverTimeline, dropOnTimeline, leaveTimeline, type TimelineDrop } from './timelineDropIn'
import TimelinePanel from './TimelinePanel'
import type { TimelineClip } from './timelineTypes'

// 平时只有有东西的行；拎着素材进来，能放的那一行才亮出来，并且滚到看得见。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const scrolledTo = vi.fn()
let root: Root
let host: HTMLElement
const lanes = () => [...host.querySelectorAll<HTMLElement>('.workbench-timeline-track')].map((lane) => lane.dataset.trackType)
function drag(kind: 'enter' | 'leave', what: 'audio' | 'video') {
  const types: string[] = []
  markTimelineIncomingAssets({ setData: (type: string) => types.push(type) } as unknown as DataTransfer, [{ kind: what, durationSeconds: 4 }])
  const event = Object.assign(new Event(`drag${kind === 'enter' ? 'enter' : 'leave'}`, { bubbles: true, cancelable: true }), { clientX: 0, clientY: 0, dataTransfer: { types } })
  act(() => { host.querySelector('.workbench-timeline__tracks')!.dispatchEvent(event) })
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  Element.prototype.scrollIntoView = function (this: Element) { scrolledTo((this as HTMLElement).dataset.trackType) }
  scrolledTo.mockClear()
  const clip = { id: 'shot', type: 'video', sourceNodeId: 'node', label: '', url: 'nomi-local://a', startFrame: 0, endFrame: 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0 } as TimelineClip
  useWorkbenchStore.setState({ timeline: loadTimeline({ fps: 30, scale: 2, tracks: [{ id: 'videoTrack', type: 'video', clips: [clip] }] }).timeline })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => root.render(<MantineProvider env="test"><TooltipProvider><TimelinePanel regionLabel="Timeline" /></TooltipProvider></MantineProvider>))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  delete (Element.prototype as Partial<Element>).scrollIntoView
})

describe('左上角的「＋」', () => {
  it('有画面、声音、字幕、标题卡四项；点声音列音频素材，点字幕在播放头加字幕并请求预览改字', () => {
    act(() => { host.querySelector('[data-timeline-add]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    expect(items.map((item) => item.dataset.menuItem)).toEqual(['add-picture', 'add-sound', 'add-text', 'add-title'])
    act(() => items[1].click())
    expect(useWorkbenchStore.getState().previewAssetKinds).toEqual(['audio'])

    const requests: Array<{ id: string; draft?: string } | null> = []
    const onEdit = () => { requests.push(takePreviewTextEdit()) }
    window.addEventListener(PREVIEW_TEXT_EDIT_EVENT, onEdit)
    try {
      act(() => { useWorkbenchStore.setState({ timelinePlayheadFrame: 30 }) })
      act(() => { host.querySelector('[data-timeline-add]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
      const reopened = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      act(() => reopened[2].click())
      const added = useWorkbenchStore.getState().timeline.textClips
      expect(added).toHaveLength(1)
      expect(added[0]).toMatchObject({ style: 'caption', startFrame: 30 })
      expect(requests).toEqual([{ id: added[0].id, draft: '' }])
    } finally {
      window.removeEventListener(PREVIEW_TEXT_EDIT_EVENT, onEdit)
    }
  })
})

describe('时间轴有几行', () => {
  it('carries the highlighted row family through the drop even at the same pointer position', () => {
    const tracks = host.querySelector<HTMLElement>('.workbench-timeline__tracks')!
    const point = { clientX: 0, clientY: 0, metaKey: false, ctrlKey: false }
    const drops: TimelineDrop[] = []
    act(() => {
      try {
        drops.push(carryOverTimeline(tracks, point, { kind: 'video' }))
        drops.push(carryOverTimeline(tracks, point, { kind: 'audio' }))
      } finally {
        leaveTimeline()
      }
    })
    expect(drops).toMatchObject([{ rowKind: 'picture' }, { rowKind: 'sound' }])
    expect(useWorkbenchStore.getState().timelineLanding).toBeNull()
  })

  it('只有画面就只有画面一行，没有「加一条」那样的空行', () => {
    expect(lanes()).toEqual(['video'])
  })

  it('拎着配乐进来：配乐行亮出来并滚到看得见；拎出去就收回', () => {
    drag('enter', 'audio')
    expect(lanes()).toEqual(['video', 'audio'])
    expect(scrolledTo.mock.calls).toEqual([['audio']])
    drag('leave', 'audio')
    expect(lanes()).toEqual(['video'])
  })

  it('拎着镜头进来：画面行本来就在，不多出行、不乱滚', () => {
    drag('enter', 'video')
    expect(lanes()).toEqual(['video'])
    expect(scrolledTo).not.toHaveBeenCalled()
  })

  it('clears picture overlay rooms when switching to audio or starting a new drag over an in-flight drop', async () => {
    const tracks = host.querySelector<HTMLElement>('.workbench-timeline__tracks')!
    const above = { clientX: 0, clientY: -10, metaKey: false, ctrlKey: false }
    const onRow = { clientX: 0, clientY: 0, metaKey: false, ctrlKey: false }
    let settleFirst!: () => void
    const pending = new Promise<void>((resolve) => { settleFirst = resolve })
    try {
      act(() => { carryOverTimeline(tracks, above, { kind: 'video' }) })
      expect(useWorkbenchStore.getState().timelineLanding?.rooms).toEqual(['over'])

      act(() => { carryOverTimeline(tracks, onRow, { kind: 'audio' }) })
      expect(useWorkbenchStore.getState().timelineLanding?.rooms).toEqual([])

      act(() => { carryOverTimeline(tracks, above, { kind: 'video' }) })
      expect(useWorkbenchStore.getState().timelineLanding?.rooms).toEqual(['over'])

      act(() => { dropOnTimeline(pending) })
      expect(useWorkbenchStore.getState().timelineLanding?.rooms).toEqual(['over'])

      act(() => { carryOverTimeline(tracks, onRow, { kind: 'audio' }) })
      expect(useWorkbenchStore.getState().timelineLanding?.rooms).toEqual([])

      await act(async () => {
        settleFirst()
        await pending
      })
      expect(useWorkbenchStore.getState().timelineLanding?.rooms).toEqual([])
    } finally {
      settleFirst()
      act(() => { leaveTimeline() })
    }
    expect(useWorkbenchStore.getState().timelineLanding).toBeNull()
  })
})

it('只有定格才显示缩短动作，点一次合拢后一镜，撤销恢复停格', () => {
  const store = useWorkbenchStore.getState
  const action = () => host.querySelector<HTMLButtonElement>('[data-shorten-hold]')
  const video = () => store().timeline.tracks.find(track => track.id === 'videoTrack')!.clips
  const take = (durationSeconds: number) => act(() => store().setTimelineClipTake('shot', {
    id: 'take', type: 'video', url: 'nomi-local://new', durationSeconds, createdAt: 1,
  }))
  const next = { ...video()[0], id: 'next', sourceNodeId: 'other' }
  act(() => { store().commitTimelineBatch([{ kind: 'place', clips: [{ clip: next, startFrame: 90 }] }]) })
  // 差 2 帧（不到 0.1 秒）不出字也不出按钮；差 3 帧起出。
  take(88 / 30)
  expect(action()).toBeNull()
  take(87 / 30)
  expect(action()).not.toBeNull()
  take(1)
  expect(action()).not.toBeNull()
  act(() => action()!.click())
  expect(video()).toMatchObject([{ frameCount: 30, endFrame: 30, offsetEndFrame: 0 }, { startFrame: 30, endFrame: 120 }])
  expect(action()).toBeNull()
  act(() => store().undoTimeline())
  expect(video()).toMatchObject([{ frameCount: 30, endFrame: 90 }, { startFrame: 90, endFrame: 180 }])
  expect(action()).not.toBeNull()
})

describe('快捷键帮助的问号', () => {
  it('在输入框里打问号不弹帮助；焦点不在输入框时照旧弹', () => {
    const panel = host.querySelector('[data-shortcut-surface]')!
    const ask = (target: Element) => act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true, cancelable: true })) })
    // 不声明宿主在前台，时间轴什么键都不接，下面第一条就恒真。
    host.setAttribute('data-workspace-input-active', 'true')
    const words = panel.appendChild(document.createElement('textarea'))
    ask(words)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    ask(panel)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })
})
