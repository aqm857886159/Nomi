// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act, type JSX } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import { PreviewControlBar } from '../PreviewControlBar'
import PreviewInspector from './PreviewInspector'

// 喇叭里的配乐音量、属性里的滑块：从按下到松手只占一步撤销；按 Esc 或被系统打断等于没拖过。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const store = useWorkbenchStore.getState
const song = (id: string, startFrame: number, gainDb = 0) => ({
  id, type: 'audio', sourceNodeId: `node-${id}`, label: id, startFrame, endFrame: startFrame + 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
  ...(gainDb !== 0 ? { audio: { gainDb, muted: false, fadeInFrames: 0, fadeOutFrames: 0 } } : {}),
})
const setTracks = (tracks: Array<Record<string, unknown>>) => act(() => {
  useWorkbenchStore.setState({ timeline: loadTimeline({ tracks }).timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [] })
})
const slider = () => document.querySelector<HTMLElement>('[data-inspector-music-volume]')!
const thumb = () => slider().querySelector<HTMLElement>('[role="slider"]')!
const volumes = () => store().timeline.tracks.flatMap((track) => track.clips).map((clip) => clip.audio?.gainDb ?? 0)
const undoSteps = () => store().timelineHistory.entries.pastStates.length

const nothing = () => {}
/** 片子下面那排的喇叭，和右边那张卡里的属性。 */
function Editing(): JSX.Element {
  return <MantineProvider>
    <PreviewControlBar
      narrow={false} cornerTaken={false} clip={null} playing={false} isEmpty={false} totalTime="0:04.00"
      muted={false} volume={1} isFullscreen={false} onTogglePlayback={nothing} onStepFrame={nothing} onRewind={nothing}
      onMutedChange={nothing} onVolumeChange={nothing} onToggleFullscreen={nothing} onAddText={nothing}
    />
    <PreviewInspector />
  </MantineProvider>
}

let root: Root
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
  act(() => root.render(<Editing />))
  act(() => host.querySelector<HTMLElement>('[data-preview-volume]')!.click())
  // 整条 100 宽：一个像素正好 1%。
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 24 } as DOMRect)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const fire = (type: string, target: EventTarget, percent = 0) => act(() => {
  target.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: percent, clientY: 12 }), { pointerId: 1 }))
})
/** 滑杆一帧才报一次数。 */
const nextFrame = () => act(() => { frames.splice(0, frames.length).forEach((run) => run()) })
const track = () => slider().querySelector('.mantine-Slider-trackContainer')!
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

/** 界面上说百分比，存的是分贝：100% = 0，50% ≈ -6.02，10% = -20，0% = -60。 */
it('配乐音量拖过好几格、同时改两段，松手只留一步撤销，撤销一次全回去', async () => {
  const before = store().timeline
  drag([90, 50, 10])
  expect(volumes()).toEqual([-20, -20]) // 拖着就听得到
  await release()
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([0, 0])
  expect(store().timeline.tracks).toEqual(before.tracks)
})

it('还没有配乐：没有滑杆，直接说还没有', () => {
  expect(slider()).not.toBeNull()
  setTracks([])
  expect(slider()).toBeNull()
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(i18n.t('timelinePreview.noMusic'))
})

it('拖到一半按 Esc：音量回到按下之前，不留撤销', () => {
  drag([90, 50])
  expect(volumes()).toEqual([-6.02, -6.02])
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(volumes()).toEqual([0, 0])
  expect(undoSteps()).toBe(0)
})

it('松手前最后那一下晚一帧才到：不多出一步撤销', async () => {
  drag([90, 50])
  fire('mousemove', document, 40)
  await release()
  nextFrame()
  expect(volumes()).toEqual([-6.02, -6.02])
  expect(undoSteps()).toBe(1)
})

it('点一下轨道、一帧之内就松手：照样跳过去，算一步', async () => {
  fire('pointerdown', track(), 10)
  fire('mousedown', track(), 10)
  await release()
  nextFrame()
  expect(volumes()).toEqual([-20, -20])
  expect(undoSteps()).toBe(1)
})

it('按 Esc 之后手还按着继续挪：不再改；松手后方向键照常用', async () => {
  drag([90, 50])
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  fire('mousemove', document, 20)
  nextFrame()
  expect(volumes()).toEqual([0, 0])
  await release()
  nextFrame()
  act(() => { thumb().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
  expect(volumes()).toEqual([-0.09, -0.09])
})

it('几段一起调：最响那段到哪，别的降一样多；和片段排列顺序无关，撤销一次还原', async () => {
  for (const [first, second] of [[0, -6], [-6, 0]]) {
    setTracks([{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0, first), song('m2', 60, second)] }])
    expect(thumb().getAttribute('aria-valuenow')).toBe('100')
    drag([90, 50, 10])
    expect(volumes()).toEqual([first - 20, second - 20])
    await release()
    expect(undoSteps()).toBe(1)
    act(() => { store().undoTimeline() })
    expect(volumes()).toEqual([first, second])
  }
})

it('同一手势拖到 0 触底后拉回可恢复相对差；在 0 松手则提交触底值且单次撤销还原', async () => {
  setTracks([{ id: 'audioTrack', type: 'audio', clips: [song('m1', 0, 0), song('m2', 60, -12), song('m3', 120, -24)] }])
  drag([50, 0, 10])
  expect(volumes()).toEqual([-20, -32, -44])
  await release()
  act(() => { store().undoTimeline() })
  drag([50, 0])
  expect(volumes()).toEqual([-60, -60, -60])
  await release()
  expect(undoSteps()).toBe(1)
  expect(volumes()).toEqual([-60, -60, -60])
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([0, -12, -24])
})

it('配乐、旁白、音效三类音频轨一起平移', async () => {
  setTracks([
    { id: 'audioTrack', type: 'audio', label: 'BGM', audioRole: 'bgm', clips: [song('bgm-1', 0, -12)] },
    { id: 'audioTrack-2', type: 'audio', label: 'VO', audioRole: 'voiceover', clips: [song('vo-1', 0, -3)] },
    { id: 'audioTrack-3', type: 'audio', label: 'SFX', audioRole: 'sfx', clips: [song('sfx-1', 0, -9)] },
  ])
  expect(thumb().getAttribute('aria-valuenow')).toBe('71')
  drag([50, 10])
  expect(volumes()).toEqual([-29, -20, -26])
  await release()
  expect(undoSteps()).toBe(1)
  act(() => { store().undoTimeline() })
  expect(volumes()).toEqual([-12, -3, -9])
})

it('打一个数：几段跟着一起动，一步撤销', () => {
  const typed = slider().parentElement!.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!
  act(() => { typed.focus(); typed.value = '10'; typed.blur() })
  expect(volumes()).toEqual([-20, -20])
  expect(undoSteps()).toBe(1)
})

/** 选中一镜：大小只改正在看的这种画幅；拖一次一步撤销，「原样」按钮放回去。 */
it('一镜的大小：拖一次一步撤销，放回去也是一步', async () => {
  const clip = { id: 'shot', type: 'video', sourceNodeId: 'node-shot', label: 'shot', startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }
  setTracks([{ id: 'videoTrack', type: 'visual', clips: [clip] }])
  act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: ['shot'] }))
  const size = () => document.querySelector<HTMLElement>('[data-inspector-fields] .mantine-Slider-trackContainer')!
  const framing = () => Object.values(store().timeline.tracks.flatMap((track) => track.clips)[0].framings ?? {})[0]
  fire('pointerdown', size(), 20); fire('mousedown', size(), 20); nextFrame(); fire('mousemove', document, 60); nextFrame()
  await release()
  expect(framing()).toMatchObject({ scale: 2.5 })
  expect(undoSteps()).toBe(1)
  act(() => document.querySelector<HTMLElement>('[data-inspector-fields] [aria-label="回到原样"]')!.click())
  expect(framing()).toMatchObject({ scale: 1, offsetX: 0, offsetY: 0 })
  expect(undoSteps()).toBe(2)
})

const captions = (textClips: Array<Record<string, unknown>>) => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  act(() => useWorkbenchStore.setState({ timeline: loadTimeline({ textClips }).timeline }))
}
const pick = (clipId: string) => act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: [clipId] }))

it('字幕花样：只改这一句；拨上「所有字幕」再改就全改，一次一步撤销；标题不跟着变', () => {
  captions(['caption', 'caption', 'title'].map((style, i) => ({ style, id: 'line' + i, text: 'hello', startFrame: i * 30, endFrame: i * 30 + 30 })))
  const toggle = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  const tiles = () => document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]:has(canvas)')
  const presets = () => store().timeline.textClips.map(c => c.look?.preset)
  pick('line1')
  expect(tiles()).toHaveLength(5)
  expect(toggle().checked).toBe(false)
  act(() => tiles()[2].click())
  expect(presets()).toEqual([undefined, 'variety-dark-box', undefined])
  act(() => toggle().click())
  act(() => tiles()[3].click())
  expect(presets()).toEqual(['soft-glow-nobg', 'soft-glow-nobg', undefined])
  expect(undoSteps()).toBe(2)
  // 换一句选着：不会带着上一句的「所有字幕」去改全部。
  pick('line0')
  expect(toggle().checked).toBe(false)
  pick('line2')
  expect(tiles()).toHaveLength(0)
})

it('字幕能换字体：换字体不动样子，没换过样子的老字幕也不会因此换画法；拨上「所有字幕」就都换', () => {
  captions([
    { id: 'old', style: 'caption', text: 'hello', startFrame: 0, endFrame: 30 },
    { id: 'styled', style: 'caption', text: 'hello', startFrame: 30, endFrame: 60, look: { preset: 'punch-yellow-stroke' } },
  ])
  const fonts = () => document.querySelectorAll<HTMLElement>('[data-text-font]')
  const pickFont = (clipId: string, at: number) => {
    pick(clipId)
    act(() => fonts()[at].click())
    return store().timeline.textClips.find((clip) => clip.id === clipId)!
  }
  const styled = pickFont('styled', 1)
  expect(styled.fontFamily).toBeTruthy()
  expect(styled.look).toEqual({ preset: 'punch-yellow-stroke' })
  const old = pickFont('old', 1)
  expect(old.fontFamily).toBe(styled.fontFamily)
  expect(old).not.toHaveProperty('look')
  act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
  act(() => fonts()[2].click())
  expect(new Set(store().timeline.textClips.map((clip) => clip.fontFamily))).toEqual(new Set([fonts()[2].dataset.textFont]))
})

it('这句写什么：回车算改好，按 Esc 不要刚打的，转去选别的也算改好', () => {
  captions([{ id: 'a', style: 'caption', text: '第一句', startFrame: 0, endFrame: 30 }, { id: 'b', style: 'caption', text: '第二句', startFrame: 30, endFrame: 60 }])
  const words = () => document.querySelector<HTMLTextAreaElement>('[data-inspector-words]')!
  const type = (text: string) => act(() => {
    words().focus()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(words(), text)
    words().dispatchEvent(new Event('input', { bubbles: true }))
  })
  const key = (name: string) => act(() => { words().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })) })
  const texts = () => store().timeline.textClips.map((clip) => clip.text)
  act(() => document.querySelector<HTMLElement>('[data-preview-volume]')!.click()) // 先收起喇叭小条：Esc 归最上面那层
  pick('a')
  type('改过的'); key('Escape')
  expect(texts()).toEqual(['第一句', '第二句'])
  expect(words().value).toBe('第一句')
  type('改过的'); key('Enter')
  expect(texts()).toEqual(['改过的', '第二句'])
  type('又改了'); pick('b')
  expect(texts()).toEqual(['又改了', '第二句'])
  expect(words().value).toBe('第二句')
})

it('clip size uses canonical slider bounds and clamps typed percentages', () => {
  const clip = {
    id: 'shot', type: 'video', sourceNodeId: 'node-shot', label: 'shot',
    startFrame: 0, endFrame: 60, frameCount: 60,
    offsetStartFrame: 0, offsetEndFrame: 0,
  }
  setTracks([{ id: 'videoTrack', type: 'visual', clips: [clip] }])
  pick('shot')
  const fields = () => document.querySelector<HTMLElement>('[data-inspector-fields]')!
  const size = fields().querySelector<HTMLElement>('[role="slider"]')!
  expect(size.getAttribute('aria-valuemin')).toBe('0.25')
  expect(size.getAttribute('aria-valuemax')).toBe('4')

  const commit = (value: string) => {
    const input = fields().querySelector<HTMLInputElement>('input[inputmode="numeric"]')!
    act(() => {
      input.focus()
      input.value = value
      input.blur()
    })
    const shot = store().timeline.tracks.flatMap((track) => track.clips)[0]
    return Object.values(shot.framings ?? {})[0]?.scale
  }

  expect(commit('1')).toBe(0.25)
  expect(commit('999')).toBe(4)
  expect(commit('125')).toBe(1.25)
})

it.each(['caption', 'title'])('%s uses the full overlay scale range', (style) => {
  captions([{ id: 'line', style, text: 'hello', startFrame: 0, endFrame: 30 }])
  pick('line')
  const size = document.querySelector<HTMLElement>('[data-inspector-fields] [role="slider"]')!
  expect(size.getAttribute('aria-valuemin')).toBe('0.2')
  expect(size.getAttribute('aria-valuemax')).toBe('5')
})
