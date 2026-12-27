import { describe, expect, it } from 'vitest'
import type { TimelineClip } from '../timelineTypes'
import { readTimeline } from './timelineReading'
import { loadTimeline, type SavedTimeline } from './timelineSavedForm'

const clip = (id: string, type: TimelineClip['type'], startFrame: number, extra: Partial<TimelineClip> = {}): TimelineClip => ({
  id, type, sourceNodeId: 'node-1', label: id, startFrame, endFrame: startFrame + 30, frameCount: 90, offsetStartFrame: 20, offsetEndFrame: 40,
  url: `nomi-local://asset/p/${id}`, ...extra,
})

const load = (saved: Partial<SavedTimeline> & { tracks: unknown[] }) => loadTimeline({ fps: 24, ...saved }).timeline

describe('readTimeline — the one read-only entry for exporters', () => {
  const timeline = load({
    aspect: '9:16', aspectAuthority: 'explicit', resolution: '1080p', quality: 'standard',
    tracks: [
      { id: 'imageTrack', type: 'image', clips: [clip('still', 'image', 0, { frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0 })] },
      { id: 'videoTrack', type: 'video', clips: [clip('take-1', 'video', 0), clip('take-2', 'video', 30), clip('imported', 'video', 60, { sourceNodeId: 'asset:assets/video/a.mp4', audio: { gainDb: -6, muted: false } })] },
      { id: 'audioTrack', type: 'audio', clips: [clip('music', 'audio', 0, { sourceNodeId: 'asset:assets/audio/m.mp3', audio: { gainDb: 0, muted: true } })] },
    ],
  })
  const reading = readTimeline(timeline, { aspectRatio: '9:16' })

  it('says how big, how fast and how long the film is', () => {
    expect(reading).toMatchObject({ fps: 24, width: 1080, height: 1920, durationFrames: 90 })
  })

  it('lists the picture layers bottom first, so the video covers the still', () => {
    expect(reading.tracks.map((track) => [track.id, track.type])).toEqual([['imageTrack', 'image'], ['videoTrack', 'video'], ['audioTrack', 'audio']])
  })

  it('gives each clip its place, source window, speed and volume', () => {
    expect(reading.tracks[1].clips[2]).toMatchObject({
      startFrame: 60, endFrame: 90, sourceStartFrame: 20, sourceEndFrame: 50, speed: 1, audio: { gainDb: -6, muted: false, fadeInFrames: 0, fadeOutFrames: 0 },
    })
    expect(reading.tracks[2].clips[0].audio.muted).toBe(true)
  })

  it('resolves every clip to an asset with a file address, a source and a full length; two takes of one node stay two files', () => {
    const [first, second, imported] = reading.tracks[1].clips.map((item) => reading.assets[item.assetId])
    expect(first).toEqual({ id: 'node-1#2', type: 'video', url: 'nomi-local://asset/p/take-1', source: { kind: 'canvas-node', nodeId: 'node-1' }, totalFrames: 90 })
    expect(second.url).toBe('nomi-local://asset/p/take-2')
    expect(imported.source).toEqual({ kind: 'asset', assetId: 'assets/video/a.mp4' })
    expect(reading.assets[reading.tracks[0].clips[0].assetId].totalFrames).toBeNull()
  })

  it('keeps one file used as sound and, by an old mistake, as a picture apart, so the broken one can be named', () => {
    const url = 'nomi-local://asset/p/music.m4a'
    const { tracks, assets } = readTimeline(load({ tracks: [
      { id: 'imageTrack', type: 'image', clips: [clip('stray', 'image', 96, { url })] },
      { id: 'audioTrack', type: 'audio', clips: [clip('music', 'audio', 0, { url }), clip('music-again', 'audio', 30, { url })] },
    ] }), { aspectRatio: '16:9' })
    expect(tracks.flatMap((track) => track.clips.map((item) => assets[item.assetId].type))).toEqual(['image', 'audio', 'audio'])
    expect(Object.keys(assets)).toHaveLength(2)
  })

  it('reads without touching the timeline', () => {
    const before = JSON.stringify(timeline)
    readTimeline(timeline, { aspectRatio: '9:16' })
    expect(JSON.stringify(timeline)).toBe(before)
  })
})
