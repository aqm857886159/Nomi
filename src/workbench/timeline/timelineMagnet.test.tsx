// @vitest-environment jsdom
// 磁铁开关说到做到：关掉以后拖片段、裁两头都不吸附；按住临时键（⌘ / Ctrl）反过来。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { TooltipProvider } from '../../design/tooltip'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import TimelineClip from './TimelineClip'
import { timelineTimecodePrecise } from './timelineTimecode'
import i18n from '../../i18n'

const store = () => useWorkbenchStore.getState()
const clipB = () => store().timeline.tracks.find((track) => track.id === 'videoTrack')!.clips.find((clip) => clip.id === 'b')!
let root: Root
let host: HTMLDivElement

function fire(target: EventTarget, type: string, init: MouseEventInit = {}): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  act(() => { target.dispatchEvent(event) })
}
const key = (type: 'keydown' | 'keyup', pressed: boolean) =>
  act(() => { window.dispatchEvent(new KeyboardEvent(type, { key: 'Control', ctrlKey: pressed, bubbles: true })) })

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, PointerEvent: MouseEvent })
  const timeline = createDefaultTimeline()
  timeline.scale = 1
  timeline.tracks.find((track) => track.id === 'videoTrack')!.clips = ['a', 'b'].map((id, index) => ({
    id, type: 'video', sourceNodeId: `node-${id}`, label: id,
    startFrame: index * 90, endFrame: index * 90 + 60, frameCount: 90, offsetStartFrame: 30, offsetEndFrame: 0,
  }))
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], timelinePlayheadFrame: 500, timelineSnapEnabled: false })
  document.body.innerHTML = '<div data-workspace-input-active="true"></div>'
  host = document.body.firstElementChild as HTMLDivElement
  root = createRoot(host)
  act(() => root.render(<TooltipProvider><TimelineClip clip={clipB()} role="main" /></TooltipProvider>))
})
afterEach(() => { act(() => root.unmount()) })

const body = () => host.querySelector<HTMLElement>('[data-clip-id="b"]')!
/** 按住片段往左拖到离前一段 3px 处。 */
const dragToThreePxFromNeighbour = (init: MouseEventInit = {}) => {
  fire(body(), 'pointerdown', { clientX: 200 })
  fire(window, 'pointermove', { clientX: 173, ...init })
}

describe('⌥ drag', () => {
  it('pressing or releasing ⌥ without moving the mouse swaps between copy and move at once', () => {
    const videos = () => store().timeline.tracks.find((track) => track.id === 'videoTrack')!.clips
    const alt = (type: 'keydown' | 'keyup') => act(() => { window.dispatchEvent(new KeyboardEvent(type, { key: 'Alt', altKey: type === 'keydown', bubbles: true })) })
    dragToThreePxFromNeighbour()
    alt('keydown')
    expect(videos()).toHaveLength(3)
    alt('keyup')
    expect([videos().length, clipB().startFrame]).toEqual([2, 63])
  })
})

describe('drag hint', () => {
  function Live() {
    const clip = useWorkbenchStore((state) => state.timeline.tracks.find((track) => track.id === 'videoTrack')!.clips.find((item) => item.id === 'b')!)
    return <TooltipProvider><TimelineClip clip={clip} role="main" /></TooltipProvider>
  }
  const hint = () => host.querySelector('[data-timeline-track-feedback]')?.textContent ?? null
  const start = (captions: number) => {
    const timeline = structuredClone(store().timeline)
    timeline.textClips = Array.from({ length: captions }, (_, index) => ({ id: `t${index}`, text: 'x', style: 'caption' as const, startFrame: 90 + index * 20, endFrame: 100 + index * 20 }))
    useWorkbenchStore.setState({ timeline })
    act(() => root.render(<Live />))
    fire(body(), 'pointerdown', { clientX: 200 })
    fire(window, 'pointermove', { clientX: 260 })
  }

  const moved = (frames: number) => `${frames < 0 ? '−' : '+'}${timelineTimecodePrecise(Math.abs(frames), 30)}`

  it('says where it lands, how far it moved and how many captions come along; ⌥ says copy; release clears it', () => {
    start(2)
    const placed = i18n.t('timelineEditor.track.placeAt', { timecode: timelineTimecodePrecise(clipB().startFrame, 30) }) + moved(clipB().startFrame - 90)
    expect(hint()).toBe(placed + i18n.t('timelineEditor.track.withCaptions', { count: 2 }))
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true, bubbles: true })) })
    // 复制只带选中的：副本身上没有字幕，就不写后半句。
    const copied = store().timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === 'b-copy')!.startFrame
    expect(hint()).toBe(i18n.t('timelineEditor.track.copyAt', { timecode: timelineTimecodePrecise(copied, 30) }) + moved(copied - 90))
    fire(window, 'pointerup', { clientX: 260 })
    expect(hint()).toBeNull()
  })

  it('leaves the caption half out when nothing rides along, and Esc clears it', () => {
    start(0)
    expect(hint()).toBe(i18n.t('timelineEditor.track.placeAt', { timecode: timelineTimecodePrecise(clipB().startFrame, 30) }) + moved(clipB().startFrame - 90))
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(hint()).toBeNull()
  })
})

describe('magnet switch', () => {
  it('off: a dragged clip stays where it was let go', () => {
    dragToThreePxFromNeighbour()
    fire(window, 'pointerup', { clientX: 173 })
    expect(clipB().startFrame).toBe(63)
  })

  it('off: a trimmed edge stays where it was let go', () => {
    fire(body().querySelector('.workbench-timeline-clip__handle')!, 'pointerdown', { clientX: 200 })
    fire(window, 'pointermove', { clientX: 173 })
    fire(window, 'pointerup', { clientX: 173 })
    expect(clipB().startFrame).toBe(63)
  })

  it('on: snaps to the neighbour', () => {
    useWorkbenchStore.setState({ timelineSnapEnabled: true })
    dragToThreePxFromNeighbour()
    expect(clipB().startFrame).toBe(60)
  })

  it('the temporary key inverts the switch the moment it goes down or up, mid-drag', () => {
    dragToThreePxFromNeighbour()
    key('keydown', true)
    expect(clipB().startFrame).toBe(60)
    key('keyup', false)
    expect(clipB().startFrame).toBe(63)
  })

  it('a key already held at press means add-to-selection, until it is released once', () => {
    fire(body(), 'pointerdown', { clientX: 200, ctrlKey: true })
    fire(window, 'pointermove', { clientX: 173, ctrlKey: true })
    expect(clipB().startFrame).toBe(63)
    key('keyup', false)
    key('keydown', true)
    expect(clipB().startFrame).toBe(60)
  })
})
