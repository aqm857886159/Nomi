// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  // 真的 t 每次都是同一个；这里要是每次给个新的，拿它做依赖的回调就都跟着变。
  const translation = { t: (key: string) => key }
  return {
    ...actual,
    useTranslation: () => translation,
  }
})

// 工具条里只有一根滑杆，时间轴别处没有：它画了几次，工具条就画了几次。
const slider = vi.hoisted(() => ({ drawn: 0 }))
vi.mock('../../design', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../design')>()),
  DesignSlider: () => { slider.drawn += 1; return null },
}))

import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultWorkbenchDocument } from '../workbenchTypes'
import { loadTimeline } from './kernel/timelineSavedForm'
import { createTimelineHistory } from '../history/historyMiddleware'
import { readCurrentWorkbenchProjectContent } from '../project/workbenchProjectContent'
import { createWorkbenchAdoptionPorts, readWorkbenchTimelineSnapshot } from '../adoption/adoptionStorePorts'
import { editTimeline, withTimelineView } from './kernel/timelineKernel'
import { executeTimelinePanelShortcutAction } from './timelineShortcuts'
import { executeTimelineReadTarget } from './agent/timelineCapabilityTarget'
import TimelinePanel from './TimelinePanel'
import { resolveActiveClipsAtFrame, shownFrameAt } from './timelineMath'
import type { TimelineClip } from './timelineTypes'

function makeClip(id: string, startFrame: number, endFrame: number): TimelineClip {
  return {
    id,
    type: 'image',
    sourceNodeId: `node-${id}`,
    label: id,
    url: '',
    startFrame,
    endFrame,
    frameCount: endFrame - startFrame,
  } as TimelineClip
}

describe('playheadFrame decoupling from state.timeline', () => {
  beforeEach(() => {
    const { timeline } = loadTimeline({ fps: 30, scale: 2, tracks: [{ id: 'imageTrack', type: 'image', clips: [makeClip('c1', 0, 180)] }] })
    useWorkbenchStore.setState({
      timeline,
      timelinePlayheadFrame: 0,
      timelinePlayheadSeekEpoch: 0,
      persistedTimelineScale: timeline.scale,
      timelinePlaying: false,
      persistRevision: 0,
      timelineHistory: createTimelineHistory(),
      unreadTimelineContent: null,
      detachedTimelineClips: {},
      timelineFit: { auto: true, viewportWidth: 0 },
      selectedTimelineClipIds: [],
    })
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('rests on the film end: the picture is the last frame, and a cut there leaves no one-frame sliver', () => {
    const store = useWorkbenchStore.getState
    const panel = { fit: vi.fn(), zoom: vi.fn(), toggleSnap: vi.fn(), showsCaptions: true }
    store().setTimeline({ fps: 30, playheadFrame: 0, scale: 2, tracks: [{ id: 'imageTrack', type: 'image', clips: [makeClip('a', 0, 30)] }] })
    executeTimelinePanelShortcutAction({ type: 'jump', to: 'end' }, panel)
    const { timeline, timelinePlayheadFrame } = store()
    expect(timelinePlayheadFrame).toBe(30)
    expect(resolveActiveClipsAtFrame(timeline, shownFrameAt(timeline, timelinePlayheadFrame)).map(clip => clip.id)).toEqual(['a'])
    executeTimelinePanelShortcutAction({ type: 'split-at-playhead' }, panel)
    expect(store().timeline.tracks.flatMap(track => track.clips).map(({ startFrame, endFrame }) => [startFrame, endFrame])).toEqual([[0, 30]])
  })

  it('bounds an old saved position, End and stepping without changing the film or losing a real gap', () => {
    const store = useWorkbenchStore.getState
    const saved = {
      fps: 30, playheadFrame: 1800, scale: 2,
      tracks: [{ id: 'imageTrack', type: 'image', clips: [makeClip('a', 0, 30), makeClip('b', 60, 1711)] }],
    }
    store().setTimeline(saved)
    expect(store().timelinePlayheadFrame).toBe(1711)
    store().setTimelinePlayhead(0)
    store().restoreProjectWorkbenchState({ workbenchDocument: createDefaultWorkbenchDocument(), timeline: saved })
    const { timeline, timelinePlayheadSeekEpoch } = store()
    expect(timeline.playheadFrame).toBe(1711)
    expect(store().timelinePlayheadFrame).toBe(1711)
    expect(readCurrentWorkbenchProjectContent().timeline.playheadFrame).toBe(1711)
    expect(saved.playheadFrame).toBe(1800)
    expect(store().persistRevision).toBe(0)
    expect(withTimelineView(timeline, { playheadFrame: 1810 })).toBe(timeline)
    const panel = { fit: vi.fn(), zoom: vi.fn(), toggleSnap: vi.fn(), showsCaptions: true }
    executeTimelinePanelShortcutAction({ type: 'step', frames: 1 }, panel)
    expect(store().timelinePlayheadSeekEpoch).toBe(timelinePlayheadSeekEpoch)
    store().setTimelinePlayhead(45)
    expect(readWorkbenchTimelineSnapshot().playheadFrame).toBe(45)
    executeTimelinePanelShortcutAction({ type: 'jump', to: 'end' }, panel)
    expect(store().timelinePlayheadFrame).toBe(1711)
    expect(store().timeline).toBe(timeline)
    store().setTimelinePlayhead(12)
    store().setTimelineZoom(3)
    expect(store().timelinePlayheadFrame).toBe(12)
    expect(readCurrentWorkbenchProjectContent().timeline.playheadFrame).toBe(12)
  })

  it('does not scan the same timeline on each clock tick and discards the bound after a cut', () => {
    const store = useWorkbenchStore.getState
    const clip = store().timeline.tracks.flatMap(track => track.clips)[0]
    const readEnd = vi.fn(() => 180)
    Object.defineProperty(clip, 'endFrame', { configurable: true, enumerable: true, get: readEnd })
    store().setTimelinePlayhead(1)
    readEnd.mockClear()
    for (let frame = 2; frame <= 181; frame++) store().setTimelinePlayhead(frame, 'playback')
    expect(readEnd).not.toHaveBeenCalled()
    expect(store().timelinePlayheadFrame).toBe(180)
    store().resizeTimelineClip(clip.id, 'right', -30)
    expect(store().timelinePlayheadFrame).toBe(150)
  })

  it('leaves the playhead alone while trimming, bounds it on release and tracks cancel, undo and redo', () => {
    const store = useWorkbenchStore.getState
    store().setTimelinePlayhead(170)
    const token = store().captureTimelineUndo()
    store().resizeTimelineClip('c1', 'right', -60)
    expect(store().timelinePlayheadFrame).toBe(170)
    const epoch = store().timelinePlayheadSeekEpoch
    store().cancelTimelineGesture(token)
    expect(store().timelinePlayheadFrame).toBe(170)
    expect(store().timelinePlayheadSeekEpoch).toBe(epoch)
    const release = store().captureTimelineUndo()
    store().resizeTimelineClip('c1', 'right', -60)
    store().commitTimelineGesture(release)
    expect(store().timelinePlayheadFrame).toBe(120)
    expect(store().timelinePlayheadSeekEpoch).toBe(epoch + 1)
    expect(readCurrentWorkbenchProjectContent().timeline.playheadFrame).toBe(120)
    store().undoTimeline()
    expect(store().timelinePlayheadFrame).toBe(170)
    store().redoTimeline()
    expect(store().timelinePlayheadFrame).toBe(120)
    store().reconcileTimelineForDeletedNodes(['node-c1'])
    expect(store().timelinePlayheadFrame).toBe(0)
  })

  it('publishes the bounded position with a plan even without a receipt jump and restores the pre-edit frame', () => {
    const store = useWorkbenchStore.getState
    const ports = createWorkbenchAdoptionPorts()
    const base = store().timeline
    store().setTimelinePlayhead(175)
    const next = editTimeline(base, [{ kind: 'remove', clipIds: ['c1'], ripple: false }])
    expect(next.ok).toBe(true)
    ports.commitTimeline(next.timeline, base)
    expect(store().timelinePlayheadFrame).toBe(0)
    expect(ports.restoreTimeline(base)).toBe(true)
    expect(store().timeline).toBe(base)
    expect(store().timelinePlayheadFrame).toBe(175)
    ports.commitTimeline(next.timeline, base)
    store().undoTimeline()
    expect(store().timelinePlayheadFrame).toBe(175)
  })

  it('updates timelinePlayheadFrame across 60fps ticks without changing state.timeline identity while syncing persistence, read_timeline, and undo', () => {
    const initialTimeline = useWorkbenchStore.getState().timeline
    const initialPersistRevision = useWorkbenchStore.getState().persistRevision
    let timelineSubscribersFired = 0
    const unsub = useWorkbenchStore.subscribe(
      (state) => state.timeline,
      () => { timelineSubscribersFired += 1 },
    )

    for (let frame = 1; frame <= 60; frame += 1) {
      useWorkbenchStore.getState().setTimelinePlayhead(frame, 'playback')
    }

    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(60)
    expect(useWorkbenchStore.getState().timelinePlayheadSeekEpoch).toBe(0)
    expect(useWorkbenchStore.getState().timeline).toBe(initialTimeline)
    expect(useWorkbenchStore.getState().persistRevision).toBe(initialPersistRevision)
    expect(timelineSubscribersFired).toBe(0)

    // Explicit seek bumps timelinePlayheadSeekEpoch while still preserving state.timeline identity.
    useWorkbenchStore.getState().setTimelinePlayhead(75)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(75)
    expect(useWorkbenchStore.getState().timelinePlayheadSeekEpoch).toBe(1)
    expect(useWorkbenchStore.getState().timeline).toBe(initialTimeline)
    useWorkbenchStore.getState().setTimelinePlayhead(60)

    // Persistence payload, snapshot reader, and Agent read_timeline all see live frame 60.
    expect(readCurrentWorkbenchProjectContent().timeline.playheadFrame).toBe(60)
    expect(readWorkbenchTimelineSnapshot().playheadFrame).toBe(60)
    expect(executeTimelineReadTarget({ operation: 'read_timeline' }).playheadFrame).toBe(60)

    // Undo / redo keeps playhead synchronized with captured timeline state.
    useWorkbenchStore.getState().captureTimelineUndo()
    useWorkbenchStore.getState().splitTimelineClip('c1', 60)
    useWorkbenchStore.getState().setTimelinePlayhead(120)
    useWorkbenchStore.getState().undoTimeline()
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(60)
    unsub()
  })

  it('does not re-render TimelinePanel or state.timeline subscribers when scrubbing 60 frames, while moving the playhead overlay', () => {
    let timelineSubRenders = 0
    function TimelineObserver(): null {
      useWorkbenchStore((state) => state.timeline)
      timelineSubRenders += 1
      return null
    }

    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        <MantineProvider env="test">
          <TimelineObserver />
          <TimelinePanel regionLabel="Timeline" />
        </MantineProvider>,
      )
    })

    const initialTimelineRenders = timelineSubRenders
    host.dataset.workspaceInputActive = 'true'
    const playheadEl = host.querySelector('.workbench-timeline__playhead') as HTMLElement | null
    expect(playheadEl?.style.transform).toBe('translateX(0px)')

    act(() => {
      for (let frame = 1; frame <= 60; frame += 1) {
        useWorkbenchStore.getState().setTimelinePlayhead(frame)
      }
    })

    expect(timelineSubRenders).toBe(initialTimelineRenders)
    expect(playheadEl?.style.transform).toBe('translateX(120px)')

    const ruler = host.querySelector('.workbench-timeline__ruler-content')!
    const pointer = (type: string, clientX: number) => act(() => {
      ruler.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX }))
    })
    pointer('pointerdown', 500)
    expect(playheadEl?.style.transform).toBe('translateX(360px)')
    pointer('pointermove', 160)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(80)
    pointer('pointermove', 360)
    pointer('pointerup', 360)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(180)
    expect(timelineSubRenders).toBe(initialTimelineRenders)

    act(() => {
      root.unmount()
    })
  })

  it('指针扫过标尺：预告线跟着走，工具条一次也不重画', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(<MantineProvider env="test"><TimelinePanel regionLabel="Timeline" onCollapse={() => {}} /></MantineProvider>))
    const ruler = host.querySelector('.workbench-timeline__ruler-content')!
    const sweep = (clientX: number) => act(() => { ruler.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX })) })
    const ghost = () => host.querySelector<HTMLElement>('.workbench-timeline__ghost-playhead')?.style.transform

    const before = slider.drawn
    expect(before).toBeGreaterThan(0)
    const seen = [40, 80, 120].map((clientX) => { sweep(clientX); return ghost() })
    expect(new Set(seen).size).toBe(3)
    sweep(500)
    expect(ghost()).toBe('translateX(360px)')
    expect(slider.drawn).toBe(before)
    act(() => root.unmount())
  })
})
