// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { TooltipProvider } from '../../design/tooltip'
import { useWorkbenchStore } from '../workbenchStore'
import PreviewInspector from '../preview/inspector/PreviewInspector'
import { withTimelineView } from './kernel/timelineKernel'
import { loadTimeline } from './kernel/timelineSavedForm'
import TimelineTrack from './TimelineTrack'
import type { TimelineTransition } from './timelineTypes'
import { resolveTimelineTransitionFeedback } from './timelineVisualFeedback'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
const videoTrack = () => useWorkbenchStore.getState().timeline.tracks.find((track) => track.id === 'videoTrack')!
const saved = () => useWorkbenchStore.getState().timeline.transitions ?? []
const seams = () => [...host.querySelectorAll<HTMLButtonElement>('[data-timeline-seam]')]
const blade = () => host.querySelector<HTMLElement>('[data-timeline-dissolve]')
const pressed = (button: HTMLElement) => act(async () => button.click())
const steps = () => useWorkbenchStore.getState().timelineHistory.entries.pastStates.length
const seamInspector = () => host.querySelector<HTMLElement>('[data-seam-inspector="true"]')
const choice = (type: 'cut' | 'dissolve' | 'fade') =>
  host.querySelector<HTMLButtonElement>(`[data-seam-transition-option="${type}"]`)!

function expectEmptySeamInspector() {
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(seamInspector()).not.toBeNull()
  expect(choice('cut').getAttribute('aria-checked')).toBe('true')
  expect(choice('dissolve').getAttribute('aria-checked')).toBe('false')
  expect(choice('fade').getAttribute('aria-checked')).toBe('false')
  expect(seamInspector()!.querySelector('output')).toBeNull()
}

/** 点得到：没有让开指针，键盘也走得到。 */
const reachable = (button: HTMLElement) => !button.className.includes('pointer-events-none') && button.tabIndex === 0

/** 一条画面轨 + 右侧属性栏；画出来再从屏幕上读。 */
async function draw(ranges: ReadonlyArray<readonly [number, number]>, { scale = 2, transitions = [] as TimelineTransition[] } = {}) {
  const { timeline } = loadTimeline({
    version: 1, fps: 30, playheadFrame: 0, textClips: [], transitions,
    tracks: [{ id: 'video', type: 'video', label: '', clips: ranges.map(([startFrame, endFrame], index) => ({
      id: 'abcdef'[index], type: 'video', sourceNodeId: `node-${index}`, label: '', url: `nomi-local://${index}`,
      startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
    })) }],
  })
  act(() => useWorkbenchStore.setState({ timeline: withTimelineView(timeline, { scale }), selectedTimelineClipIds: [], selectedTimelineSeam: null }))
  await redraw()
}
async function redraw() {
  const track = videoTrack()
  const timeline = useWorkbenchStore.getState().timeline
  await act(async () => root.render(
    <MantineProvider><TooltipProvider>
      <TimelineTrack track={track} role="main" layer={0} transitionFeedback={resolveTimelineTransitionFeedback(timeline.tracks, timeline.transitions)} onFeedback={() => {}} />
      <PreviewInspector />
    </TooltipProvider></MantineProvider>,
  ))
}
const dissolve = (durationFrames?: number): TimelineTransition => ({ fromClipId: 'a', toClipId: 'b', type: 'dissolve', ...(durationFrames ? { durationFrames } : {}) })

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  Element.prototype.scrollIntoView = () => {}
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState())
})

describe('叠化画在后一段开头，占多长画多宽', () => {
  it.each([[15, 2, 30], [30, 2, 60], [15, 0.2, 6], [90, 0.05, 4]])('%i 帧、每帧 %d 像素 → 宽 %d', async (frames, scale, width) => {
    await draw([[0, 100], [100, 200]], { scale, transitions: [dissolve(frames)] })
    expect(blade()?.closest('[data-clip-id]')?.getAttribute('data-clip-id')).toBe('b')
    expect(Number.parseFloat(blade()!.style.width)).toBeCloseTo(width)
  })

  it('回看旧版时清掉接缝选区，点接缝不再打开右侧转场', async () => {
    const existing: TimelineTransition = { ...dissolve(12), fromClipId: 'b', toClipId: 'c' }
    await draw([[0, 100], [100, 200], [200, 300]], { transitions: [existing] })
    const original = saved()
    await pressed(seams().at(-1)!)
    await redraw()
    expectEmptySeamInspector()
    const { timeline } = useWorkbenchStore.getState()
    const before = steps()
    act(() => useWorkbenchStore.getState().viewTimelineVersion('past', timeline))
    await redraw()
    expect(seamInspector()).toBeNull()
    expect(seams().map((button) => button.dataset.timelineSeam)).toEqual(['transition'])
    await pressed(seams()[0])
    await redraw()
    expect(seamInspector()).toBeNull()
    act(() => useWorkbenchStore.getState().closeTimelineVersions())
    await redraw()
    expect(seamInspector()).toBeNull()
    expect(steps()).toBe(before)
    expect(saved()).toEqual(original)
  })

  it('直接切、没起作用的转场都不画斜线', async () => {
    await draw([[0, 100], [100, 200]], { transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'cut' }] })
    expect(blade()).toBeNull()
    await draw([[0, 100], [130, 200]], { transitions: [dissolve(15)] })
    expect(blade()).toBeNull()
  })

  it('有没有转场，轨道都一样高，片段都贴着顶', async () => {
    await draw([[0, 100], [100, 200]])
    const row = () => (host.querySelector('[data-testid="timeline-track"]')!.firstElementChild as HTMLElement).style.height
    const before = row()
    await draw([[0, 100], [100, 200]], { transitions: [dissolve(15)] })
    expect(row()).toBe(before)
    expect([...host.querySelectorAll<HTMLElement>('[data-clip-id]')].map((clip) => clip.style.top)).toEqual(['0px', '0px'])
  })
})

describe('接缝按钮与右侧转场视图', () => {
  it('挨着的两段才有空接缝按钮，隔着空档没有', async () => {
    await draw([[0, 100], [100, 200], [230, 330]])
    expect(seams().map((seam) => [seam.dataset.timelineSeam, seam.style.left, seam.getAttribute('aria-label')])).toEqual([['add', '200px', i18n.t('timelineEditor.transition.pickerTitle')]])
  })

  it.each([
    ['两段都长', [[0, 100], [100, 200]], 15],
    ['有一段短，最多占它一半', [[0, 100], [100, 118]], 9],
  ] as const)('点空接缝只打开右侧、选了才留一步撤销，选直接切移除：%s', async (_name, ranges, frames) => {
    await draw(ranges, { scale: 3 })
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(17))
    const { timeline, timelinePlayheadFrame } = useWorkbenchStore.getState()
    const before = steps()
    await pressed(seams()[0])
    await redraw()
    expectEmptySeamInspector()
    expect(saved()).toEqual([])
    expect(useWorkbenchStore.getState().timeline).toBe(timeline)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(timelinePlayheadFrame)
    expect(steps()).toBe(before)

    await pressed(choice('dissolve'))
    await redraw()
    expect(steps()).toBe(before + 1)
    expect(saved()).toEqual([{ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: frames }])
    expect(seams().map((seam) => seam.dataset.timelineSeam)).toEqual(['transition'])
    expect(blade()).not.toBeNull()
    expect(seamInspector()!.querySelector('output')).not.toBeNull()

    await pressed(choice('cut'))
    await redraw()
    expect(saved()).toEqual([])
    expect(steps()).toBe(before + 2)

    act(() => { useWorkbenchStore.getState().undoTimeline(); useWorkbenchStore.getState().undoTimeline() })
    expect(saved()).toEqual([])
    expect(steps()).toBe(before)
  })

  it('有转场的那颗说清是什么、多长，点开在右边改时长和闪黑', async () => {
    await draw([[0, 100], [100, 200]], { transitions: [dissolve(15)] })
    expect(seams()[0].getAttribute('aria-label')).toBe('叠化 0:00.50')
    await pressed(seams()[0])
    await redraw()
    expect(seamInspector()!.querySelector('output')?.textContent).toContain('0.50')
    await pressed(choice('fade'))
    await redraw()
    expect(saved()[0].type).toBe('fade')
    await act(async () => { await i18n.changeLanguage('en') })
    await redraw()
    expect(seams()[0].getAttribute('aria-label')).toBe('Fade to black 0:00.50')
  })

  it('48 宽以上的段两头都有接缝按钮；更窄时隐藏空接缝，已有转场仍可经 selectTimelineSeam 在右边改', async () => {
    const both: TimelineTransition[] = [dissolve(5), { ...dissolve(5), fromClipId: 'b', toClipId: 'c' }]
    await draw([[0, 100], [100, 149], [149, 249]], { scale: 1, transitions: both })
    expect(seams().map(reachable)).toEqual([true, true])
    await draw([[0, 100], [100, 148], [148, 248]], { scale: 1, transitions: both })
    expect(seams().map(reachable)).toEqual([false, false])
    act(() => { useWorkbenchStore.getState().selectTimelineSeam({ fromClipId: 'a', toClipId: 'b' }) })
    await redraw()
    expect(seamInspector()).not.toBeNull()
  })

  it('窄段之间没有空接缝按钮', async () => {
    await draw([[0, 100], [100, 148]], { scale: 1 })
    expect(seams()).toEqual([])
  })

  it('没起作用的一直亮着，说清为什么，再窄也点得到，且在右边能删掉', async () => {
    await draw([[0, 20], [40, 60]], { scale: 1, transitions: [dissolve(5)] })
    const [seam] = seams()
    expect(seam.getAttribute('aria-label')).toBe(`${i18n.t('timelineEditor.transition.types.dissolve')} 0:00.17\n${i18n.t('timelineEditor.transition.reasons.not_contiguous')}`)
    expect(reachable(seam)).toBe(true)
    await pressed(seam)
    await redraw()
    expect(seamInspector()!.textContent).toContain(i18n.t('timelineEditor.transition.reasons.not_contiguous'))
    await pressed(host.querySelector<HTMLButtonElement>('[data-seam-remove-invalid="true"]')!)
    await redraw()
    expect(saved()).toEqual([])
    expect(seamInspector()).toBeNull()
  })

  it('选中邻片时接缝仍在下半截可点击，不与正中裁剪把手互挡', async () => {
    const late: TimelineTransition = { ...dissolve(5), fromClipId: 'c', toClipId: 'd' }
    await draw([[0, 100], [100, 200], [200, 300], [330, 430]], { transitions: [dissolve(15), late] })
    act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: ['a'] }))
    await redraw()
    expect(seams().every(reachable)).toBe(true)
  })

  it('拿着剪刀时接缝按钮让开，不挡在正中切', async () => {
    await draw([[0, 100], [100, 200], [200, 300]], { transitions: [dissolve(15)] })
    expect(seams()).toHaveLength(2)
    act(() => useWorkbenchStore.setState({ timelineSplitMode: true }))
    await redraw()
    expect(seams().map((seam) => [seam.dataset.timelineSeam, reachable(seam)])).toEqual([['transition', false]])
  })
})
