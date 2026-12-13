import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderTimelineFrame } from '../../export/timelineWebmExport'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { createDefaultTimeline } from '../../../../electron/shared/timeline/timelineMath'
import { readTimelineSurface } from './timelineFrameRead'

vi.mock('../../export/timelineWebmExport', () => ({ renderTimelineFrame: vi.fn() }))
const render = vi.mocked(renderTimelineFrame)
const rendered = { width: 768, height: 432, image: { type: 'image', mimeType: 'image/jpeg', data: '/9j/2Q==' } } as const
const read = (projectId: string, frame = 1, signal = new AbortController().signal) =>
  readTimelineSurface({ input: { operation: 'preview_timeline', frame }, projectId, signal })

describe('project-bound composite preview', () => {
  beforeEach(() => {
    render.mockReset().mockResolvedValue(rendered)
    const timeline = createDefaultTimeline()
    timeline.tracks.find(t => t.type === 'video')!.clips.push({
      id: 'v', type: 'video', sourceNodeId: 'n', startFrame: 0, endFrame: 10, label: 'Video',
      frameCount: 10, offsetStartFrame: 0, offsetEndFrame: 0, url: 'https://example.com/video.mp4',
    })
    useWorkbenchStore.setState({ timeline, previewAspect: { source: 'manual', ratio: '16:9' } })
    useGenerationCanvasStore.setState({ nodes: [{
      id: 'n', kind: 'video', title: 'Video', position: { x: 0, y: 0 }, status: 'idle',
      result: { id: 'r', type: 'video', providerUrl: 'https://example.com/video.mp4',
        url: 'nomi-local://asset/project/assets/v.mp4', createdAt: 1 },
    }] })
  })

  it('uses playback URLs and reuses only the identical project, revision, ratio and frame', async () => {
    const epoch = new AbortController()
    await read('a', 1, epoch.signal)
    expect(render.mock.calls[0][0].tracks.flatMap(t => t.clips)[0].url).toBe('nomi-local://asset/project/assets/v.mp4')
    await read('a')
    expect(render).toHaveBeenCalledTimes(1)
    epoch.abort()
    await read('a')
    await read('b')
    await read('b', 2)
    useWorkbenchStore.setState({ previewAspect: { source: 'manual', ratio: '9:16' } })
    await expect(read('b', 2)).resolves.toMatchObject({ aspectRatio: '9:16' })
    useWorkbenchStore.setState(({ timeline }) => ({ timeline: { ...timeline, fps: 60 } }))
    await read('b', 2)
    expect(render).toHaveBeenCalledTimes(6)
  })

  it('drops a late result when the timeline changes or cancellation wins', async () => {
    const pending = read('stale')
    useWorkbenchStore.setState(({ timeline }) => ({ timeline: { ...timeline, fps: 60 } }))
    await expect(pending).rejects.toMatchObject({ code: 'capability_target_stale' })
    const abort = new AbortController()
    const cancelled = read('stale', 1, abort.signal)
    abort.abort()
    await expect(cancelled).rejects.toMatchObject({ code: 'capability_cancelled' })
    await read('stale')
    expect(render).toHaveBeenCalledTimes(3)
  })
})
