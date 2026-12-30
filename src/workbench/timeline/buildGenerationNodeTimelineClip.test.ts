import { describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { buildGenerationNodeTimelineClip, measureClip } from './buildGenerationNodeTimelineClip'

const readAudioDurationSeconds = vi.hoisted(() => vi.fn<(url: string) => Promise<number | null>>())
const readVideoMetadata = vi.hoisted(() => vi.fn<() => Promise<{ durationSeconds: number | null; aspectRatio?: number } | null>>(async () => ({ durationSeconds: 7, aspectRatio: 9 / 16 })))
vi.mock('../../media/videoDurationProbe', () => ({
  readVideoMetadata,
  readImageAspectRatio: vi.fn(async () => null),
}))
vi.mock('../../media/audioDurationProbe', () => ({ readAudioDurationSeconds }))

function videoNode(overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id: 'node-1',
    kind: 'video',
    title: 'shot',
    position: { x: 0, y: 0 },
    result: { id: 'result-1', type: 'video', url: 'nomi-local://asset/project/video.mp4', createdAt: 1 },
    ...overrides,
  }
}

describe('buildGenerationNodeTimelineClip', () => {
  it('probes a generated video duration before inserting when result duration is missing', async () => {
    const clip = await buildGenerationNodeTimelineClip(videoNode(), { fps: 30, startFrame: 10 })

    expect(clip?.sourceAspectRatio).toBe(9 / 16)
    expect(clip?.frameCount).toBe(210)
    expect(clip?.startFrame).toBe(10)
    expect(clip?.endFrame).toBe(220)
  })

  it('prefers the current media file duration even when result duration is already available', async () => {
    const clip = await buildGenerationNodeTimelineClip(
      videoNode({ result: { id: 'result-1', type: 'video', url: 'nomi-local://asset/project/video.mp4', durationSeconds: 3, createdAt: 1 } }),
      { fps: 30, startFrame: 0 },
    )

    expect(clip?.frameCount).toBe(210)
    expect(clip?.endFrame).toBe(210)
  })

  it('prefers the current media file duration over a stale result duration', async () => {
    const clip = await buildGenerationNodeTimelineClip(
      videoNode({ result: { id: 'result-1', type: 'video', url: 'nomi-local://asset/project/video.mp4', durationSeconds: 5, createdAt: 1 } }),
      { fps: 30, startFrame: 0 },
    )

    expect(clip?.frameCount).toBe(210)
    expect(clip?.endFrame).toBe(210)
  })

  describe('music', () => {
    const music = (durationSeconds?: number) => videoNode({
      kind: 'audio',
      result: { id: 'result-1', type: 'audio', url: 'https://cdn.example.com/score.mp3', createdAt: 1, ...(durationSeconds ? { durationSeconds } : {}) },
    })

    it('lands at its real length while it is still being saved, not at a made-up one', async () => {
      readAudioDurationSeconds.mockResolvedValue(15)

      const clip = await buildGenerationNodeTimelineClip(music(), { fps: 30, startFrame: 60 })

      expect(clip).toMatchObject({ type: 'audio', startFrame: 60, endFrame: 510, frameCount: 450, offsetStartFrame: 0, offsetEndFrame: 0 })
      expect(readAudioDurationSeconds).toHaveBeenLastCalledWith('https://cdn.example.com/score.mp3')
    })

    it('keeps the saved length when the link can no longer be opened', async () => {
      readAudioDurationSeconds.mockResolvedValue(null)

      expect(await buildGenerationNodeTimelineClip(music(15), { fps: 30 })).toMatchObject({ type: 'audio', frameCount: 450, endFrame: 450 })
    })

    it('returns null instead of fabricating 5s or 10s when an unmeasured video or audio cannot be probed', async () => {
      readAudioDurationSeconds.mockResolvedValue(null)
      expect(await buildGenerationNodeTimelineClip(music(), { fps: 30 })).toBeNull()

      readVideoMetadata.mockResolvedValueOnce(null)
      expect(await buildGenerationNodeTimelineClip(videoNode(), { fps: 30 })).toBeNull()

      readVideoMetadata.mockResolvedValueOnce({ durationSeconds: null, aspectRatio: 9 / 16 })
      expect(await buildGenerationNodeTimelineClip(videoNode(), { fps: 30 })).toBeNull()

      readVideoMetadata.mockResolvedValueOnce({ durationSeconds: null, aspectRatio: 9 / 16 })
      const probe = {
        id: 'c1', type: 'video' as const, sourceNodeId: 'node-1', label: 'shot',
        startFrame: 0, endFrame: 150, frameCount: 150, offsetStartFrame: 0, offsetEndFrame: 0,
        url: 'nomi-local://asset/project/video.mp4',
      }
      expect(await measureClip(probe, 30)).toBeNull()

      const still = videoNode({
        kind: 'image',
        result: { id: 'img-1', type: 'image', url: 'nomi-local://asset/project/still.png', createdAt: 1 },
      })
      expect(await buildGenerationNodeTimelineClip(still, { fps: 30 })).toMatchObject({ type: 'image', frameCount: 90, endFrame: 90 })
    })

    it('preserves measured audio metadata when probing fails', async () => {
      readAudioDurationSeconds.mockResolvedValue(null)
      const source = { ...music(), meta: { durationSec: 12.5 } }
      expect(await buildGenerationNodeTimelineClip(source, { fps: 30 }))
        .toMatchObject({ type: 'audio', frameCount: 375, endFrame: 375 })
    })

    it('does not borrow the current video duration for a historical result', async () => {
      readVideoMetadata.mockResolvedValueOnce(null)
      const source = videoNode({
        meta: { videoDuration: 12 },
        history: [{
          id: 'older',
          type: 'video',
          url: 'nomi-local://asset/project/older.mp4',
          createdAt: 1,
        }],
      })
      expect(await buildGenerationNodeTimelineClip(source, {
        fps: 30,
        resultId: 'older',
      })).toBeNull()
    })
  })
})
