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
let slider: HTMLElement
let frames: Array<() => void>
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  frames = []
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => {} })
  const { timeline } = loadTimeline({ tracks: [{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0), song('m2', 60)] }] })
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], selectedTextClipId: '' })
  const host = document.body.appendChild(document.createElement('div'))
  host.setAttribute('data-workspace-input-active', 'true')
  root = createRoot(host)
  act(() => root.render(<Inspector />))
  slider = host.querySelector<HTMLElement>('[data-inspector-music-volume]')!
  // 整条 60 宽：一个像素正好 1 分贝，最右是 0。
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 60, height: 24 } as DOMRect)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const fire = (type: string, target: EventTarget, gainDb = 0) => act(() => {
  target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: gainDb + 60, clientY: 12 }), { pointerId: 1 }))
})
/** 滑杆一帧才报一次数。 */
const nextFrame = () => act(() => { frames.splice(0, frames.length).forEach((run) => run()) })
const track = () => slider.querySelector('.mantine-Slider-trackContainer')!
function drag(values: number[]): void {
  fire('pointerdown', track(), values[0])
  fire('mousedown', track(), values[0])
  nextFrame()
  for (const value of values.slice(1)) { fire('mousemove', document, value); nextFrame() }
}
/** 滑杆松手后过一拍才说「松手了」。 */
const release = async () => {
  fire('pointerup', window)
  fire('mouseup', document)
  await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0) }))
}

it('配乐音量拖过好几格、同时改两段，松手只留一步撤销，撤销一次全回去', async () => {
  const before = store().timeline
  drag([-3, -9, -20])
  expect(volumes()).toEqual([-20, -20]) // 拖着就听得到
  await release()
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([0, 0])
  expect(store().timeline.tracks).toEqual(before.tracks)
})

it('还没有配乐：滑杆灰着，按了拖了都不留撤销', async () => {
  expect(slider.dataset.disabled).toBeUndefined()
  act(() => { useWorkbenchStore.setState({ timeline: loadTimeline({ tracks: [] }).timeline }) })
  const before = undoSteps()
  expect(slider.dataset.disabled).toBe('true')
  drag([-3, -9])
  await release()
  expect(undoSteps()).toBe(before)
})

it('拖到一半按 Esc：音量回到按下之前，不留撤销', () => {
  drag([-3, -9])
  expect(volumes()).toEqual([-9, -9])
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(volumes()).toEqual([0, 0])
  expect(undoSteps()).toBe(0)
})

it('松手前最后那一下晚一帧才到：不多出一步撤销', async () => {
  drag([-3, -9])
  fire('mousemove', document, -12)
  await release()
  nextFrame()
  expect(volumes()).toEqual([-9, -9])
  expect(undoSteps()).toBe(1)
})

it('点一下轨道、一帧之内就松手：照样跳过去，算一步', async () => {
  fire('pointerdown', track(), -20)
  fire('mousedown', track(), -20)
  await release()
  nextFrame()
  expect(volumes()).toEqual([-20, -20])
  expect(undoSteps()).toBe(1)
})

it('按 Esc 之后手还按着继续挪：不再改；松手后方向键照常用', async () => {
  drag([-3, -9])
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  fire('mousemove', document, -30)
  nextFrame()
  expect(volumes()).toEqual([0, 0])
  await release()
  nextFrame()
  act(() => { slider.querySelector('[role="slider"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
  expect(volumes()).toEqual([-1, -1])
})
