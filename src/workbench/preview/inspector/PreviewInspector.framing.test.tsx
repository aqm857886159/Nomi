// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { host, makeTimeline, makeVideoClip, mountStage, unmountStage } from '../testSupport/previewPlayback.test.utils'
import { useWorkbenchStore } from '../../workbenchStore'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../../timeline/timelineTypes'
import PreviewInspector from './PreviewInspector'

const store = useWorkbenchStore.getState
const bars = () => host.querySelector('[aria-label="timelinePreview.previewInspector.bars"]')
const checked = () => bars()!.querySelector('[aria-checked="true"]')!
const button = (value: 'On' | 'Off') => [...bars()!.querySelectorAll<HTMLButtonElement>('button')].find((entry) => entry.textContent === `timelinePreview.previewInspector.bars${value}`)!
const clips = () => store().timeline.tracks.flatMap((track) => track.clips)
function open(shots: TimelineClip[], aspect: '9:16' | '16:9', image: TimelineClip[] = []) {
  const { timeline } = loadTimeline({ ...makeTimeline({ video: shots, image }), aspect })
  useWorkbenchStore.setState({ timeline, selectedTimelineClipIds: [shots[0].id] })
  mountStage(<MantineProvider><PreviewInspector /></MantineProvider>)
}
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  unmountStage()
  vi.unstubAllGlobals()
})

it.each([['9:16', 2 / 3], ['16:9', 480 / 832]] as const)('%s：点一下自动选的那个，就成了他自己选的；再加一种画幅，这种的一格不动', (aspect, sourceAspectRatio) => {
  open([makeVideoClip({ sourceAspectRatio })], aspect)
  expect(checked()).toBe(button('On'))
  act(() => (checked() as HTMLElement).click())
  const mine = { [aspect]: { fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 } }
  expect(clips()[0].framings).toEqual(mine)
  act(() => store().setCompositionAspect(aspect === '9:16' ? '16:9' : '9:16'))
  expect(clips()[0].framings).toEqual(mine)
})

it('在横版里去掉黑边，竖版那份一格不变；切回去还是原来那样', () => {
  open([makeVideoClip({ sourceAspectRatio: 2 / 3 })], '9:16')
  act(() => store().setCompositionAspect('16:9'))
  expect(checked()).toBe(button('On'))
  act(() => button('Off').click())
  expect(clips()[0].framings).toEqual({ '16:9': expect.objectContaining({ fit: 'cover' }) })
  act(() => store().viewCompositionAspect('9:16'))
  expect(checked()).toBe(button('On'))
})

it('画面和片子一个形状：没有黑边可说，这一行不出', () => {
  open([makeVideoClip({ sourceAspectRatio: 9 / 16 })], '9:16')
  expect(bars()).toBeNull()
  act(() => store().setCompositionAspect('16:9'))
  expect(bars()).not.toBeNull()
})

it('只差一点点的自动铺满，不出；他以前选过留着黑边的，照样能去掉', () => {
  open([makeVideoClip({ sourceAspectRatio: 480 / 832 })], '9:16')
  expect(bars()).toBeNull()
  act(() => store().setTimelineClipFraming([clips()[0].id], { fit: 'contain' }))
  expect(checked()).toBe(button('On'))
})

it('「几镜都这样」：全片一步改完、一步撤回；已经都一样时按不动；叠在上面的图不算镜头', () => {
  const overlay = makeVideoClip({ id: 'over', type: 'image', url: 'nomi-local://over.png', sourceAspectRatio: 9 / 16 })
  open([makeVideoClip({ id: 'a', sourceAspectRatio: 9 / 16 }), makeVideoClip({ id: 'b', startFrame: 300, endFrame: 600, sourceAspectRatio: 9 / 16 })], '16:9', [overlay])
  const fits = () => ['a', 'b', 'over'].map((id) => clips().find((clip) => clip.id === id)!.framings?.['16:9']?.fit)
  const all = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((entry) => entry.textContent?.includes('barsAll'))!
  expect(all().textContent).toContain('"count":2')
  expect(all().disabled).toBe(true)
  act(() => button('Off').click())
  expect(all().disabled).toBe(false)
  const steps = store().timelineHistory.entries.pastStates.length
  act(() => all().click())
  expect(fits()).toEqual(['cover', 'cover', undefined])
  expect(store().timelineHistory.entries.pastStates.length).toBe(steps + 1)
  act(() => { store().undoTimeline() })
  expect(fits()).toEqual(['cover', undefined, undefined])
})

it('手选铺满超过自动裁切上限时，仍可选择留黑边', () => {
  open([makeVideoClip({
    sourceAspectRatio: (16 / 9) * 0.9699,
    framings: {
      '16:9': { fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 },
    },
  })], '16:9')
  expect(bars()).not.toBeNull()
})
