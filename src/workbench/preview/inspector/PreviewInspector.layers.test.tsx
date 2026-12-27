// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { host, makeTimeline, makeVideoClip, mountStage, unmountStage } from '../testSupport/previewPlayback.test.utils'
import { useWorkbenchStore } from '../../workbenchStore'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { editTimeline } from '../../timeline/kernel/timelineKernel'
import PreviewInspector from './PreviewInspector'

// 选中不在主行上的一段：右边说它叠在上面还是垫在下面，给三样：盖多久、声音听谁的、大小。
const store = useWorkbenchStore.getState
const picked = () => store().timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === 'top')!
const title = () => host.querySelector('[data-testid="preview-inspector-object"] h3')!.textContent
const key = (name: string) => `timelinePreview.previewInspector.${name}`
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
function open(layer: number) {
  const { timeline } = loadTimeline(makeTimeline({ video: [
    makeVideoClip({ id: 'main', startFrame: 0, endFrame: 90, frameCount: 90 }),
    makeVideoClip({ id: 'top', startFrame: 90, endFrame: 150, frameCount: 64, offsetEndFrame: 4 }),
  ] }))
  useWorkbenchStore.setState({ timeline: editTimeline(timeline, [{ kind: 'move', clipId: 'top', startFrame: 10, layer }]).timeline, selectedTimelineClipIds: ['top'] })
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

it('标题说清在哪一边；主行上的还是原来那一套', () => {
  open(1)
  expect(title().startsWith(key('over'))).toBe(true)
  expect(host.querySelector(`[aria-label="${key('bars')}"]`)).toBeNull()
  act(() => store().setTimelineSelection(['main']))
  expect(title().startsWith(key('over'))).toBe(false)
  expect(host.querySelector('[data-clip-length]')).toBeNull()
  unmountStage()
  open(-1)
  expect(title().startsWith(key('under'))).toBe(true)
})

it('盖多久：加一点到素材头为止，再加不了并说清为什么；减回来是一步撤销', () => {
  open(1)
  act(() => button(key('longer')).click())
  act(() => button(key('longer')).click())
  expect(picked()).toMatchObject({ startFrame: 10, endFrame: 74, offsetEndFrame: 0 })
  expect(button('timelineEditor.agentPlan.why_source_end').disabled).toBe(true)
  act(() => button(key('shorter')).click())
  expect(picked().endFrame).toBe(71)
  act(() => store().undoTimeline())
  expect(picked().endFrame).toBe(74)
})

it('声音：只听下面那一镜，或两段都听；都听时才给它的音量', () => {
  open(1)
  const choice = (name: string) => [...host.querySelectorAll<HTMLElement>(`[aria-label="${key('sound')}"] button`)].find((entry) => entry.textContent?.startsWith(key(name)))!
  expect(choice('bothSounds').getAttribute('aria-checked')).toBe('true')
  expect(host.querySelector(`[aria-label="${key('volume')}"]`)).not.toBeNull()
  act(() => choice('onlyShot').click())
  expect(picked().audio?.muted).toBe(true)
  expect(host.querySelector(`[aria-label="${key('volume')}"]`)).toBeNull()
})
