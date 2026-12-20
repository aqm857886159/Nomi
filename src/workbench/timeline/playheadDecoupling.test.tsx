// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  }
})

import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from './timelineMath'
import { createTimelineHistory } from '../history/historyMiddleware'
import { readCurrentWorkbenchProjectContent } from '../project/workbenchProjectContent'
import { readWorkbenchTimelineSnapshot } from '../adoption/adoptionStorePorts'
import { executeTimelineReadTarget } from './agent/timelineCapabilityTarget'
import TimelinePanel from './TimelinePanel'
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
    const timeline = {
      ...createDefaultTimeline(),
      fps: 30,
      scale: 2,
      playheadFrame: 0,
      tracks: [
        { id: 'track-image', type: 'image' as const, label: 'Image', clips: [makeClip('c1', 0, 180)] },
      ],
    }
    useWorkbenchStore.setState({
      timeline,
      timelinePlayheadFrame: 0,
      timelinePlayheadSeekEpoch: 0,
      persistedTimelineScale: timeline.scale,
      timelinePlaying: false,
      persistRevision: 0,
      timelineHistory: createTimelineHistory(),
      selectedTimelineClipIds: [],
      selectedTextClipId: '',
    })
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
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
          <TimelinePanel regionLabel="Timeline" actionLabelPrefix="Timeline" />
        </MantineProvider>,
      )
    })

    const initialTimelineRenders = timelineSubRenders
    const playheadEl = host.querySelector('.workbench-timeline__playhead') as HTMLElement | null
    expect(playheadEl?.style.transform).toBe('translateX(0px)')

    act(() => {
      for (let frame = 1; frame <= 60; frame += 1) {
        useWorkbenchStore.getState().setTimelinePlayhead(frame)
      }
    })

    expect(timelineSubRenders).toBe(initialTimelineRenders)
    expect(playheadEl?.style.transform).toBe('translateX(120px)')

    act(() => {
      root.unmount()
    })
  })
})
