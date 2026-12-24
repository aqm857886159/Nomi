import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { TimelineClip, TimelineState } from './timelineTypes'
import { playableClip, resolveTimelinePlaybackUrls } from './timelinePlaybackUrl'

function clip(url: string): TimelineClip {
  return {
    id: 'clip-1',
    type: 'video',
    sourceNodeId: 'node-1',
    label: '镜头',
    startFrame: 0,
    endFrame: 30,
    frameCount: 30,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    url,
  }
}

function node(): GenerationCanvasNode {
  return {
    id: 'node-1',
    kind: 'video',
    title: '镜头',
    position: { x: 0, y: 0 },
    status: 'idle',
    result: {
      id: 'result-1',
      type: 'video',
      url: 'nomi-local://asset/project/assets/generated/video.mp4',
      providerUrl: 'http://192.168.10.2:8188/view?filename=ComfyUI_00025_.mp4&subfolder=video&type=output',
      createdAt: 1,
    },
  }
}

const nothingSaved = new Map<string, { url: string }>()

describe('playableClip', () => {
  it('存好的那份：来源节点没了也换；节点另有结果时先认节点', () => {
    const web = 'https://cdn.example.com/other.mp4'
    const saved = new Map([[web, { url: 'nomi-local://asset/project/assets/generated/other.mp4' }], [node().result!.providerUrl!, { url: 'nomi-local://asset/project/assets/generated/older.mp4' }]])
    expect(playableClip(clip(web), [], saved).url).toBe(saved.get(web)?.url)
    expect(playableClip(clip(node().result!.providerUrl!), [node()], saved).url).toBe(node().result!.url)
  })

  it('小图跟着文件一起换：旧的网页封面不留；没搬家还是原来那段', () => {
    const web = 'https://cdn.example.com/other.mp4'
    const old = { ...clip(web), thumbnailUrl: 'https://cdn.example.com/cover.jpg' }
    const moved = { url: 'nomi-local://asset/project/assets/generated/other.mp4', thumbnailUrl: 'nomi-local://asset/project/assets/generated/other.preview.jpg' }
    expect(playableClip(old, [], new Map([[web, moved]]))).toMatchObject(moved)
    expect(playableClip(old, [], new Map([[web, { url: moved.url }]])).thumbnailUrl).toBeUndefined()
    const landed = { ...node(), result: { ...node().result!, thumbnailUrl: moved.thumbnailUrl } }
    expect(playableClip({ ...clip(landed.result.providerUrl!), thumbnailUrl: old.thumbnailUrl }, [landed], nothingSaved).thumbnailUrl).toBe(moved.thumbnailUrl)
    expect(playableClip(old, [], nothingSaved)).toBe(old)
  })

  it('rewrites an old providerUrl timeline clip back to the local persisted asset', () => {
    expect(playableClip(clip(node().result!.providerUrl!), [node()], nothingSaved).url).toBe(
      'nomi-local://asset/project/assets/generated/video.mp4',
    )
  })

  it('keeps the clip url when it does not match the source node result', () => {
    expect(playableClip(clip('https://cdn.example.com/other.mp4'), [node()], nothingSaved).url).toBe(
      'https://cdn.example.com/other.mp4',
    )
  })
})

describe('resolveTimelinePlaybackUrls', () => {
  it('returns an export-safe timeline without mutating the original clip url', () => {
    const providerUrl = node().result!.providerUrl!
    const timeline: TimelineState = {
      version: 1,
      fps: 30,
      scale: 1,
      playheadFrame: 0,
      tracks: [{ id: 'video', type: 'visual', label: 'Video', clips: [clip(providerUrl)] }],
      textClips: [],
    }

    const resolved = resolveTimelinePlaybackUrls(timeline, [node()], nothingSaved)

    expect(resolved.tracks[0]?.clips[0]?.url).toBe('nomi-local://asset/project/assets/generated/video.mp4')
    expect(timeline.tracks[0]?.clips[0]?.url).toBe(providerUrl)
  })
})
