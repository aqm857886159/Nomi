// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { host, makeTimeline, makeVideoClip, mountStage, unmountStage } from '../testSupport/previewPlayback.test.utils'
import { useWorkbenchStore } from '../../workbenchStore'
import PreviewInspector from './PreviewInspector'

it.each(['9:16', '16:9'] as const)('clicking the automatic %s fit makes it an explicit choice', (aspect) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  try {
    const clip = makeVideoClip({ sourceAspectRatio: 480 / 832 })
    const timeline = makeTimeline({ video: [clip] })
    timeline.aspects = [aspect]
    useWorkbenchStore.setState({ timeline, selectedTimelineClipIds: [clip.id] })
    function Inspector() {
      const current = useWorkbenchStore(state => state.timeline)
      return <MantineProvider>
        <PreviewInspector timeline={current} collapsed={false} onExpand={() => {}} onCollapse={() => {}} />
      </MantineProvider>
    }
    mountStage(<Inspector />)
    const checked = host.querySelector<HTMLButtonElement>('[aria-label="timelinePreview.previewInspector.fit"] [aria-checked="true"]')!
    const fit = aspect === '9:16' ? 'cover' : 'contain'
    expect(checked.textContent).toBe('timelinePreview.' + fit)
    act(() => checked.click())
    const current = () => useWorkbenchStore.getState().timeline.tracks.flatMap(track => track.clips)[0]
    const other = aspect === '9:16' ? '16:9' : '9:16'
    expect(current().framings).toEqual({ [aspect]: { fit, scale: 1, offsetX: 0, offsetY: 0 } })
    act(() => useWorkbenchStore.getState().setCompositionAspect(other))
    expect(current().framings?.[other]?.fit).toBe(fit)
    expect(checked.getAttribute('aria-checked')).toBe('true')
  } finally {
    unmountStage()
    vi.unstubAllGlobals()
  }
})
