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
const song = (id: string, startFrame: number, gainDb = 0) => ({
  id, type: 'audio', sourceNodeId: `node-${id}`, label: id, startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
  ...(gainDb !== 0 ? { audio: { gainDb, muted: false, fadeInFrames: 0, fadeOutFrames: 0 } } : {}),
})
const setTracks = (tracks: Array<Record<string, unknown>>) => act(() => {
  useWorkbenchStore.setState({ timeline: loadTimeline({ tracks }).timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [], selectedTextClipId: '' })
})
const thumb = () => slider.querySelector<HTMLElement>('[role="slider"]')!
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
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [] })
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

it('整体音量按相对 dB 差值移动（0 / -6 拖到 -20 → -20 / -26），撤销一次还原', async () => {
  setTracks([{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0, 0), song('m2', 60, -6)] }])
  expect(thumb().getAttribute('aria-valuenow')).toBe('0')
  drag([-3, -9, -20])
  expect(volumes()).toEqual([-20, -26])
  await release()
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([0, -6])
})

it('锚点取最响一段，与片段排列顺序无关（-6 在前、0 在后仍显示 0 并等差平移）', async () => {
  setTracks([{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0, -6), song('m2', 60, 0)] }])
  expect(thumb().getAttribute('aria-valuenow')).toBe('0')
  drag([-3, -10])
  expect(volumes()).toEqual([-16, -10])
  await release()
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([-6, 0])
})

it('同一手势拖到 -60 触底后拉回 -10 可恢复相对差；在 -60 松手则提交触底值且单次撤销还原', async () => {
  setTracks([{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0, 0), song('m2', 60, -12), song('m3', 120, -24)] }])
  drag([-30, -60, -10])
  expect(volumes()).toEqual([-10, -22, -34])
  await release()
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([0, -12, -24])

  drag([-30, -60])
  expect(volumes()).toEqual([-60, -60, -60])
  await release()
  expect(undoSteps()).toBe(1)
  expect(volumes()).toEqual([-60, -60, -60])
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([0, -12, -24])
})

it('跨配乐 / 旁白 / 音效三类音频轨统一按相对 dB 差值平移', async () => {
  setTracks([
    { id: 'audioTrack', type: 'audio', label: 'BGM', audioRole: 'bgm', clips: [song('bgm-1', 0, -12)] },
    { id: 'audioTrack-2', type: 'audio', label: 'VO', audioRole: 'voiceover', clips: [song('vo-1', 0, -3)] },
    { id: 'audioTrack-3', type: 'audio', label: 'SFX', audioRole: 'sfx', clips: [song('sfx-1', 0, -9)] },
  ])
  expect(thumb().getAttribute('aria-valuenow')).toBe('-3')
  drag([-6, -13])
  expect(volumes()).toEqual([-22, -13, -19])
  await release()
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([-12, -3, -9])
})

it('最响段非 0 dB 时按 ArrowLeft，各段同步降 1 dB 且只记一步撤销', () => {
  setTracks([{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0, -6), song('m2', 60, -12)] }])
  expect(thumb().getAttribute('aria-valuenow')).toBe('-6')
  act(() => { thumb().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
  expect(volumes()).toEqual([-7, -13])
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([-6, -12])
})

it('非 0 dB 相对拖到一半按 Esc，回到按下前的各段原值且不留撤销', () => {
  setTracks([{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0, -6), song('m2', 60, -12)] }])
  drag([-10, -20])
  expect(volumes()).toEqual([-20, -26])
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(volumes()).toEqual([-6, -12])
  expect(undoSteps()).toBe(0)
})

it('defaults to all captions, switches to one on selection and batches changes in one undo step', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const textClips = ['caption', 'caption', 'title'].map((style, i) => ({
    style, id: 'line' + i, text: 'hello', startFrame: i * 30, endFrame: i * 30 + 30,
  }))
  act(() => useWorkbenchStore.setState({ timeline: loadTimeline({ textClips }).timeline }))
  const toggle = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  const tiles = () => document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]:has(canvas)')
  const presets = () => store().timeline.textClips.map(c => c.look?.preset)
  expect(tiles()).toHaveLength(5)
  expect(toggle().checked).toBe(true)
  act(() => tiles()[1].click())
  expect(presets()).toEqual(['punch-yellow-stroke', 'punch-yellow-stroke', undefined])
  expect(undoSteps()).toBe(1)
  act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: ['line1'] }))
  expect(toggle().checked).toBe(false)
  act(() => tiles()[2].click())
  expect(presets()).toEqual(['punch-yellow-stroke', 'variety-dark-box', undefined])
  act(() => toggle().click())
  act(() => tiles()[3].click())
  expect(presets()).toEqual(['soft-glow-nobg', 'soft-glow-nobg', undefined])
  expect(undoSteps()).toBe(3)
})

it('字幕能换字体：换字体不动样子，没换过样子的老字幕也不会因此换画法', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  Element.prototype.scrollIntoView = () => {}
  const textClips = [
    { id: 'old', style: 'caption', text: 'hello', startFrame: 0, endFrame: 30 },
    { id: 'styled', style: 'caption', text: 'hello', startFrame: 30, endFrame: 60, look: { preset: 'punch-yellow-stroke' } },
  ]
  act(() => useWorkbenchStore.setState({ timeline: loadTimeline({ textClips }).timeline }))
  const pickFont = (clipId: string, at: number) => {
    act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: [clipId] }))
    act(() => document.querySelector<HTMLElement>('[aria-label="字体"], [aria-label="Font"]')!.click())
    act(() => document.querySelectorAll<HTMLElement>('[role="option"]')[at].click())
    return store().timeline.textClips.find((clip) => clip.id === clipId)!
  }
  const styled = pickFont('styled', 1)
  expect(styled.fontFamily).toBeTruthy()
  expect(styled.look).toEqual({ preset: 'punch-yellow-stroke' })
  const old = pickFont('old', 1)
  expect(old.fontFamily).toBe(styled.fontFamily)
  expect(old).not.toHaveProperty('look')
})
