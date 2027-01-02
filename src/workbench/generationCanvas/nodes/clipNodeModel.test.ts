import { describe, expect, it } from 'vitest'
import type { AssetRef } from '../../assets/assetTypes'
import { appendClipNodeSource, clipNodeSourceFromAsset, clipNodeTimeline, emptyClipNodeMeta, readClipNodeMeta } from './clipNodeModel'

const asset = (kind: 'image' | 'video', id: string): AssetRef => ({
  id,
  kind,
  name: id,
  renderUrl: `nomi-local://asset/${id}`,
  source: 'project',
  origin: { source: 'project', projectId: 'p', relativePath: id },
})

describe('clip node model', () => {
  it('uses main timeline default durations (3s image, 5s video fallback) while respecting probed duration', () => {
    expect(clipNodeSourceFromAsset(asset('image', 'image.png'))).toMatchObject({
      durationSeconds: 3,
      trimEnd: 3,
    })
    expect(clipNodeSourceFromAsset(asset('video', 'long.mp4'), 42.5)).toMatchObject({
      durationSeconds: 42.5,
      trimEnd: 42.5,
    })
    expect(clipNodeSourceFromAsset(asset('video', 'unknown.mp4'), null)).toMatchObject({
      durationSeconds: 5,
      trimEnd: 5,
    })
  })

  it('preserves existing durations stored in legacy projects without rewriting them', () => {
    const legacy = readClipNodeMeta({
      clip: {
        nodeRole: 'clip',
        sourceNodeIds: ['old-img', 'old-vid'],
        clips: [
          { id: 'old-img', type: 'image', label: 'old', url: 'nomi-local://asset/old.png', durationSeconds: 4, trimStart: 0, trimEnd: 4 },
          { id: 'old-vid', type: 'video', label: 'oldv', url: 'nomi-local://asset/old.mp4', durationSeconds: 6, trimStart: 0, trimEnd: 6 },
        ],
      },
    })
    expect(legacy.clips.map((c) => c.durationSeconds)).toEqual([4, 6])
    const timeline = clipNodeTimeline(legacy)
    expect(timeline.tracks[0]?.clips.map((c) => [c.startFrame, c.endFrame])).toEqual([[0, 120], [120, 300]])
  })

  it('turns the ordered sources into one sequential export timeline and preserves trim offsets', () => {
    const image = clipNodeSourceFromAsset(asset('image', 'a.png'))!
    const video = clipNodeSourceFromAsset(asset('video', 'b.mp4'))!
    const meta = appendClipNodeSource(appendClipNodeSource(emptyClipNodeMeta(), image), video)
    const timeline = clipNodeTimeline({ ...meta, clips: [image, { ...video, trimStart: 1, trimEnd: 4 }] })
    const clips = timeline.tracks[0]?.clips ?? []
    expect(clips).toHaveLength(2)
    expect(clips[0]).toMatchObject({ startFrame: 0, endFrame: 90, type: 'image' })
    expect(clips[1]).toMatchObject({ startFrame: 90, endFrame: 180, offsetStartFrame: 30, offsetEndFrame: 30 })
  })
})
