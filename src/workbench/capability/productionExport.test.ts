import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopBridge } from '../../desktop/bridge'
import { exportTimelineToMp4 } from '../export/exportApi'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { loadTimeline, type KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../workbenchStore'
import { handleCapabilityApply } from './capabilityApplyHandler'

const projectId = 'export-project'
const fps = 24
const clip = (id: string, startFrame: number, endFrame: number, type = 'video') => ({
  id, type, sourceNodeId: id, label: id, url: `nomi-local://asset/${projectId}/assets/${id}.${type === 'video' ? 'mp4' : 'png'}`,
  startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
})

describe('production.export', () => {
  const before = useWorkbenchStore.getState().timeline
  let session: ReturnType<typeof createProjectSessionTestHarness>
  beforeEach(async () => {
    session = createProjectSessionTestHarness()
    await session.open(projectId)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    session.dispose()
    useWorkbenchStore.setState({ timeline: before })
  })

  async function expectSameExport(timeline: KernelTimeline) {
    useWorkbenchStore.setState({ timeline })
    const startJob = vi.fn<DesktopBridge['exports']['startJob']>().mockResolvedValue({ jobId: 'manual' })
    const waitForResult = vi.fn().mockResolvedValue({ relativePath: 'exports/manual.mp4', size: 42 })
    vi.stubGlobal('window', { nomiDesktop: { exports: { startJob, waitForResult } } })
    await exportTimelineToMp4({ projectId, aspectRatio: '16:9', timeline, generationNodes: [] })
    expect(startJob).toHaveBeenCalledTimes(1)
    const { manifest } = startJob.mock.calls[0][0]
    for (const payload of [{ projectId, runId: 'run-1' }, { projectId }]) {
      await expect(handleCapabilityApply('production.export', payload)).resolves.toEqual({
        manifest: { ...manifest, createdAt: expect.any(String) },
      })
    }
    return manifest
  }

  it.each([[15, 4], [60, 12]])('exports %i seconds and %i clips without subtitles or transitions', async (seconds, count) => {
    const frames = seconds * fps / count
    const clips = Array.from({ length: count }, (_, i) => clip(`shot-${i}`, i * frames, (i + 1) * frames))
    const manifest = await expectSameExport(loadTimeline({ fps, tracks: [{ id: 'videoTrack', type: 'video', clips }] }).timeline)
    expect(manifest.timeline.durationFrames).toBe(seconds * fps)
    expect(manifest.timeline.tracks[0].clips).toHaveLength(count)
    expect(manifest.timeline.transitions).toBeUndefined()
    expect(manifest.textOverlays).toEqual([])
    expect(manifest.diagnostics.warnings).toContain('Timeline has no subtitles.')
  })

  it('distinguishes a subtitle from a title card in the receipt', async () => {
    const text = { id: 'text', text: 'Hello', startFrame: 0, endFrame: 24 }
    const tracks = [{ id: 'videoTrack', type: 'video', clips: [clip('shot', 0, 48)] }]
    const withText = (style: string) => expectSameExport(loadTimeline({ fps, tracks, textClips: [{ ...text, style }] }).timeline)
    expect((await withText('caption')).diagnostics.warnings).not.toContain('Timeline has no subtitles.')
    expect((await withText('title')).diagnostics.warnings).toContain('Timeline has no subtitles.')
  })

  it('keeps both trims of one shot, the gap between them and a simultaneous picture on another track', async () => {
    const shot = clip('shot', 0, 96)
    const manifest = await expectSameExport(loadTimeline({ fps, tracks: [
      { id: 'videoTrack', type: 'video', clips: [
        { ...shot, id: 'first', endFrame: 48, offsetEndFrame: 48 },
        { ...shot, id: 'second', startFrame: 72, endFrame: 120, offsetStartFrame: 48 },
      ] },
      { id: 'imageTrack', type: 'image', clips: [clip('image', 0, 24, 'image')] },
    ] }).timeline)
    expect(manifest.timeline.tracks).toMatchObject([
      { id: 'imageTrack', clips: [{ id: 'image', startFrame: 0, endFrame: 24 }] },
      { id: 'videoTrack', clips: [
        { id: 'first', assetId: 'shot', startFrame: 0, endFrame: 48, sourceStartFrame: 0, sourceEndFrame: 48 },
        { id: 'second', assetId: 'shot', startFrame: 72, endFrame: 120, sourceStartFrame: 48, sourceEndFrame: 96 },
      ] },
    ])
  })
})
