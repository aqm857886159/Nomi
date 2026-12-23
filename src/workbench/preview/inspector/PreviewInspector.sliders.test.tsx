// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '../../../i18n'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import PreviewInspector from './PreviewInspector'

// 属性栏的滑块：从按下到松手只占一步撤销；按 Esc 或被系统打断等于没拖过。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const store = useWorkbenchStore.getState
const song = (id: string, startFrame: number) => ({
  id, type: 'audio', sourceNodeId: `node-${id}`, label: id, startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
})
const volumes = () => store().timeline.tracks.flatMap((track) => track.clips).map((clip) => clip.audio?.gainDb ?? 0)
const undoSteps = () => store().timelineHistory.entries.pastStates.length

function Inspector(): JSX.Element {
  const timeline = useWorkbenchStore((state) => state.timeline)
  return <MantineProvider><PreviewInspector timeline={timeline} collapsed={false} onExpand={() => {}} onCollapse={() => {}} /></MantineProvider>
}

let root: Root
let slider: HTMLInputElement
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const { timeline } = loadTimeline({ tracks: [{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0), song('m2', 60)] }] })
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], selectedTextClipId: '' })
  const host = document.body.appendChild(document.createElement('div'))
  host.setAttribute('data-workspace-input-active', 'true')
  root = createRoot(host)
  act(() => root.render(<Inspector />))
  slider = host.querySelector<HTMLInputElement>('[data-inspector-music-volume]')!
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const pointer = (type: string, target: EventTarget) => act(() => {
  target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: 0 }), { pointerId: 1 }))
})
function drag(values: number[]): void {
  pointer('pointerdown', slider)
  for (const value of values) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, String(value))
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
}

it('配乐音量拖过好几格、同时改两段，松手只留一步撤销，撤销一次全回去', () => {
  const before = store().timeline
  drag([-3, -9, -20])
  expect(volumes()).toEqual([-20, -20]) // 拖着就听得到
  pointer('pointerup', window)
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([0, 0])
  expect(store().timeline.tracks).toEqual(before.tracks)
})

it('拖到一半按 Esc：音量回到按下之前，不留撤销', () => {
  drag([-3, -9])
  expect(volumes()).toEqual([-9, -9])
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(volumes()).toEqual([0, 0])
  expect(undoSteps()).toBe(0)
})
