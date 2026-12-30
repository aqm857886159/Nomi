// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { TooltipProvider } from '../../design/tooltip'
import { useWorkbenchStore } from '../workbenchStore'
import { ClipTransitionFields } from '../preview/inspector/ClipTransitionFields'
import { withTimelineView } from './kernel/timelineKernel'
import { loadTimeline } from './kernel/timelineSavedForm'
import { openTimelineTransitionPicker } from './openTransitionPicker'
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
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const choice = (type: 'dissolve' | 'fade') => [...dialog()!.querySelectorAll('button')]
  .find((button) => button.textContent === i18n.t(`timelineEditor.transition.types.${type}`))!
const inspectEdge = (edge: 'in' | 'out') => host.querySelector<HTMLButtonElement>(`[data-inspector-transition="${edge}"]`)!
function expectEmptyPicker() {
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  expect(choice('dissolve').getAttribute('aria-pressed')).toBe('false')
  expect(choice('fade').getAttribute('aria-pressed')).toBe('false')
  expect(dialog()!.querySelector('output')).toBeNull()
  for (const key of ['durationShorter', 'durationLonger'] as const) {
    expect(dialog()!.querySelector(`[aria-label="${i18n.t(`timelineEditor.transition.${key}`)}"]`)).toBeNull()
  }
  expect(dialog()!.textContent).not.toContain(i18n.t('timelineEditor.transition.remove'))
}

/** 点得到：没有让开指针，键盘也走得到。 */
const reachable = (button: HTMLElement) => !button.className.includes('pointer-events-none') && button.tabIndex === 0

/** 一条画面轨，每段写「从哪一帧到哪一帧」；画出来再从屏幕上读。 */
async function draw(ranges: ReadonlyArray<readonly [number, number]>, { scale = 2, transitions = [] as TimelineTransition[], inspect = -1 } = {}) {
  const { timeline } = loadTimeline({
    version: 1, fps: 30, playheadFrame: 0, textClips: [], transitions,
    tracks: [{ id: 'video', type: 'video', label: '', clips: ranges.map(([startFrame, endFrame], index) => ({
      id: 'abcdef'[index], type: 'video', sourceNodeId: `node-${index}`, label: '', url: `nomi-local://${index}`,
      startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
    })) }],
  })
  act(() => useWorkbenchStore.setState({ timeline: withTimelineView(timeline, { scale }) }))
  await redraw(inspect)
}
async function redraw(inspect = -1) {
  const track = videoTrack()
  const timeline = useWorkbenchStore.getState().timeline
  const row = <TimelineTrack track={track} role="main" layer={0} transitionFeedback={resolveTimelineTransitionFeedback(timeline.tracks, timeline.transitions)} onFeedback={() => {}} />
  await act(async () => root.render(
    <MantineProvider><TooltipProvider>
      {inspect >= 0 ? <section hidden data-workspace-input-active="false">{row}</section> : null}
      <section data-workspace-input-active="true">{row}</section>
      {inspect >= 0 ? <ClipTransitionFields clip={track.clips[inspect]} timeline={timeline} /> : null}
    </TooltipProvider></MantineProvider>,
  ))
}
const dissolve = (durationFrames?: number): TimelineTransition => ({ fromClipId: 'a', toClipId: 'b', type: 'dissolve', ...(durationFrames ? { durationFrames } : {}) })

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  vi.stubGlobal('CSS', { escape: (value: string) => value })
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

  it('回看旧版时关掉已开的选择器，接缝和属性栏均不再打开', async () => {
    const existing: TimelineTransition = { ...dissolve(12), fromClipId: 'b', toClipId: 'c' }
    await draw([[0, 100], [100, 200], [200, 300]], { inspect: 0, transitions: [existing] })
    const original = saved()
    await pressed(seams().at(-1)!)
    expectEmptyPicker()
    const { timeline } = useWorkbenchStore.getState()
    const before = steps()
    act(() => useWorkbenchStore.setState({ timelineVersionsOpen: { viewed: { id: 'past', timeline, from: 0 } } }))
    expect(dialog()).toBeNull()
    // 回看时空接缝的加号已隐藏，仍可见的是已存的转场标记。
    expect(seams().map(button => button.dataset.timelineSeam)).toEqual(['transition', 'transition'])
    await pressed(inspectEdge('out'))
    expect(dialog()).toBeNull()
    await pressed(seams().at(-1)!)
    expect(dialog()).toBeNull()
    act(() => useWorkbenchStore.setState({ timelineVersionsOpen: null }))
    expect(dialog()).toBeNull()
    expect(steps()).toBe(before)
    expect(saved()).toEqual(original)
  })

  it('硬切、没起作用的转场都不画斜线', async () => {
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

describe('接缝正中的方块', () => {
  it('挨着的两段才有「+」，隔着空档没有', async () => {
    await draw([[0, 100], [100, 200], [230, 330]])
    expect(seams().map((seam) => [seam.dataset.timelineSeam, seam.style.left, seam.getAttribute('aria-label')])).toEqual([['add', '200px', i18n.t('timelinePreview.previewInspector.addTransition')]])
  })

  it.each([
    ['两段都长', [[0, 100], [100, 200]], 15],
    ['有一段短，最多占它一半', [[0, 100], [100, 118]], 9],
  ] as const)('点接缝只打开，明确选择才留一步：%s', async (_name, ranges, frames) => {
    await draw(ranges, { scale: 3 })
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(17))
    const { timeline, timelinePlayheadFrame } = useWorkbenchStore.getState()
    const before = steps()
    await pressed(seams()[0])
    expectEmptyPicker()
    expect(saved()).toEqual([])
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(dialog()).toBeNull()
    expect(useWorkbenchStore.getState().timeline).toBe(timeline)
    expect(useWorkbenchStore.getState().timelinePlayheadFrame).toBe(timelinePlayheadFrame)
    expect(steps()).toBe(before)
    await pressed(seams()[0])
    await pressed(choice('dissolve'))
    expect(steps()).toBe(before + 1)
    expect(saved()).toEqual([{ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: frames }])
    await redraw()
    expect(seams().map((seam) => seam.dataset.timelineSeam)).toEqual(['transition'])
    expect(blade()).not.toBeNull()
    expect(dialog()!.querySelector('output')).not.toBeNull()
    act(() => { useWorkbenchStore.getState().undoTimeline() })
    expect(saved()).toEqual([])
    expect(steps()).toBe(before)
  })

  it('有转场的那颗说清是什么、多长，点开就能改', async () => {
    await draw([[0, 100], [100, 200]], { transitions: [dissolve(15)] })
    expect(seams()[0].getAttribute('aria-label')).toBe('叠化 0:00.50')
    await pressed(seams()[0])
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('0:00.50')
    await act(async () => { await i18n.changeLanguage('en') })
    await redraw()
    expect(seams()[0].getAttribute('aria-label')).toBe('Dissolve 0:00.50')
  })

  it('36 宽的段两头都有转场，两颗都点得到；再窄一点就让给点选，右键和属性栏照样打得开', async () => {
    const both: TimelineTransition[] = [dissolve(5), { ...dissolve(5), fromClipId: 'b', toClipId: 'c' }]
    await draw([[0, 100], [100, 137], [137, 237]], { scale: 1, transitions: both })
    expect(seams().map(reachable)).toEqual([true, true])
    await draw([[0, 100], [100, 136], [136, 236]], { scale: 1, transitions: both })
    expect(seams().map(reachable)).toEqual([false, false])
    await act(async () => { openTimelineTransitionPicker('a', 'b') })
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('窄段之间没有「+」', async () => {
    await draw([[0, 100], [100, 136]], { scale: 1 })
    expect(seams()).toEqual([])
  })

  it('没起作用的一直亮着，说清为什么，再窄也点得到', async () => {
    await draw([[0, 20], [40, 60]], { scale: 1, transitions: [dissolve(5)] })
    const [seam] = seams()
    expect(seam.getAttribute('aria-label')).toBe(`${i18n.t('timelineEditor.transition.types.dissolve')} 0:00.17\n${i18n.t('timelineEditor.transition.reasons.not_contiguous')}`)
    expect(seam.className).not.toContain('opacity-0')
    expect(reachable(seam)).toBe(true)
  })

  it('选中的一段两头都让给把手，隔壁那条缝照旧；没起作用的一直点得到', async () => {
    const late: TimelineTransition = { ...dissolve(5), fromClipId: 'c', toClipId: 'd' }
    await draw([[0, 100], [100, 200], [200, 300], [330, 430]], { transitions: [dissolve(15), late] })
    const takesPointer = () => Object.fromEntries(seams().map((seam) => [seam.style.left, !seam.className.includes('pointer-events-none')]))
    expect(takesPointer()).toEqual({ '200px': true, '400px': true, '600px': true })
    act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: ['a'] }))
    expect(takesPointer()).toEqual({ '200px': false, '400px': true, '600px': true })
    act(() => useWorkbenchStore.setState({ selectedTimelineClipIds: ['c'] }))
    expect(takesPointer()).toEqual({ '200px': true, '400px': false, '600px': true })
    expect(seams().every(({ tabIndex }) => tabIndex === 0)).toBe(true)
  })

  it('拿着剪刀时让开，不挡在正中切', async () => {
    await draw([[0, 100], [100, 200], [200, 300]], { transitions: [dissolve(15)] })
    expect(seams()).toHaveLength(2)
    act(() => useWorkbenchStore.setState({ timelineSplitMode: true }))
    expect(seams().map((seam) => [seam.dataset.timelineSeam, reachable(seam)])).toEqual([['transition', false]])
  })
})

describe('属性栏的转场和接缝说同一件事', () => {
  const rows = () => [...host.querySelectorAll<HTMLButtonElement>('[data-inspector-transition]')].map((row) => [row.disabled, row.title])
  it('挨着能加；隔着空档加不了，写明原因', async () => {
    await draw([[0, 100], [100, 200], [230, 330]], { inspect: 1 })
    expect(rows()).toEqual([[false, i18n.t('timelinePreview.previewInspector.addTransition')], [true, i18n.t('timelineEditor.transition.reasons.not_contiguous')]])
  })

  it.each(['in', 'out'] as const)('窄片 %s 直接从属性打开，外点无改动，选淡入淡出可再删', async (edge) => {
    const index = edge === 'in' ? 1 : 0
    await draw([[0, 100], [100, 118]], { inspect: index, scale: 1 })
    expect(seams()).toHaveLength(0)
    const before = steps()
    const { timeline } = useWorkbenchStore.getState()
    await pressed(inspectEdge(edge))
    expectEmptyPicker()
    expect(inspectEdge(edge).getAttribute('aria-expanded')).toBe('true')
    await act(async () => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })) })
    expect(dialog()).toBeNull()
    expect(useWorkbenchStore.getState().timeline).toBe(timeline)
    expect(steps()).toBe(before)
    await pressed(inspectEdge(edge))
    await pressed(choice('fade'))
    expect(saved()).toEqual([{ ...dissolve(9), type: 'fade' }])
    expect(steps()).toBe(before + 1)
    await redraw(index)
    expect(choice('fade').getAttribute('aria-pressed')).toBe('true')
    await pressed(dialog()!.querySelector<HTMLButtonElement>(`[aria-label="${i18n.t('timelineEditor.transition.close')}"]`)!)
    await pressed(inspectEdge(edge))
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(inspectEdge(edge).getAttribute('aria-expanded')).toBe('true')
    expect(seams().every((button) => button.getAttribute('aria-expanded') === 'false')).toBe(true)
    await pressed([...dialog()!.querySelectorAll('button')].find((button) => button.textContent === i18n.t('timelineEditor.transition.remove'))!)
    expect(saved()).toEqual([])
    expect(steps()).toBe(before + 2)
    expect(dialog()).toBeNull()
  })

  it('两个时间轴同时存在时，右键入口只打开前台接缝，失效转场仍可删', async () => {
    await draw([[0, 80], [90, 160]], { inspect: 0, transitions: [dissolve(6)] })
    const before = steps()
    expect(seams()).toHaveLength(2)
    await act(async () => { openTimelineTransitionPicker('a', 'b') })
    expect(seams().map((button) => button.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
    expect(dialog()!.textContent).toContain(i18n.t('timelineEditor.transition.reasons.not_contiguous'))
    expect(dialog()!.querySelector('button[aria-pressed], output')).toBeNull()
    expect(saved()).toEqual([dissolve(6)])
    expect(steps()).toBe(before)
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    await pressed([...dialog()!.querySelectorAll('button')].find((button) => button.textContent === i18n.t('timelineEditor.transition.remove'))!)
    expect(saved()).toEqual([])
    expect(steps()).toBe(before + 1)
    expect(dialog()).toBeNull()
  })

  it('没有外侧按下事件，从接缝换到右栏也只开一个选择器', async () => {
    await draw([[0, 100], [100, 200]], { inspect: 0 })
    const before = steps()
    const [background, active] = seams()
    await pressed(active)
    expectEmptyPicker()
    expect(active.getAttribute('aria-expanded')).toBe('true')
    await pressed(inspectEdge('out'))
    expectEmptyPicker()
    expect(inspectEdge('out').getAttribute('aria-expanded')).toBe('true')
    expect([background, active].map((button) => button.getAttribute('aria-expanded'))).toEqual(['false', 'false'])
    expect(saved()).toEqual([])
    expect(steps()).toBe(before)
  })

  it('相同两段中间出现空隙，不能继续从旧选择器写入', async () => {
    await draw([[0, 100], [100, 118]], { inspect: 0 })
    await pressed(inspectEdge('out'))
    expectEmptyPicker()
    await draw([[0, 100], [101, 119]], { inspect: 0 })
    expect(inspectEdge('out').disabled).toBe(true)
    expect(dialog()).toBeNull()
    await draw([[0, 100], [100, 118]], { inspect: 0 })
    expect(dialog()).toBeNull()
    expect(saved()).toEqual([])
  })
})
