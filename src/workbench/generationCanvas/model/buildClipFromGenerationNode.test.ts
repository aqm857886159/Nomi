import { describe, it, expect } from 'vitest'
import {
  applyRegeneratedResultToClip,
  buildClipFromGenerationNode,
  generationTimelineIncoming,
  resolveTakeReplacementMedia,
} from './buildClipFromGenerationNode'
import type { GenerationCanvasNode, GenerationNodeResult } from './generationCanvasTypes'
import type { TimelineClip } from '../../timeline/timelineTypes'

function makeNode(result: Partial<GenerationNodeResult> | null): GenerationCanvasNode {
  return {
    id: 'node-1',
    kind: 'image',
    title: '开场镜头',
    position: { x: 0, y: 0 },
    status: 'idle',
    result: result
      ? { id: 'r1', type: 'image', createdAt: 1, ...result }
      : undefined,
  }
}

describe('buildClipFromGenerationNode URL 口径（本地 url 优先）', () => {
  it('只有 providerUrl（url/thumbnail 都空）也能成 clip——这是修复前会被静默丢的坑', () => {
    const clip = buildClipFromGenerationNode(makeNode({ providerUrl: 'https://cdn.example.com/a.png' }))
    expect(clip).not.toBeNull()
    expect(clip?.url).toBe('https://cdn.example.com/a.png')
  })

  it('url 优先于 providerUrl，避免时间轴播放 ComfyUI 私网源被 CSP 拦截', () => {
    const clip = buildClipFromGenerationNode(
      makeNode({ providerUrl: 'https://cdn.example.com/a.png', url: 'nomi-local://a.png' }),
    )
    expect(clip?.url).toBe('nomi-local://a.png')
  })

  it('无 providerUrl 时退回 url', () => {
    const clip = buildClipFromGenerationNode(makeNode({ url: 'nomi-local://a.png' }))
    expect(clip?.url).toBe('nomi-local://a.png')
  })

  it('三者皆空 → null（无可用产物不允许成 clip）', () => {
    expect(buildClipFromGenerationNode(makeNode({}))).toBeNull()
    expect(buildClipFromGenerationNode(makeNode(null))).toBeNull()
  })

  it('rejects a poster-only video even when its duration is recorded', () => {
    const node = makeNode({
      type: 'video',
      thumbnailUrl: 'nomi-local://poster.jpg',
      durationSeconds: 8,
    })
    expect(buildClipFromGenerationNode(node)).toBeNull()
  })

  it('retains a real provider video and its independent poster', () => {
    const node = makeNode({
      type: 'video',
      providerUrl: 'https://cdn.example.com/v.mp4',
      thumbnailUrl: 'nomi-local://poster.jpg',
    })
    expect(buildClipFromGenerationNode(node)).toMatchObject({
      type: 'video',
      url: 'https://cdn.example.com/v.mp4',
      thumbnailUrl: 'nomi-local://poster.jpg',
    })
  })
})

describe('buildClipFromGenerationNode 视频时长真相序（修「拖入视频一律 5 秒」）', () => {
  function videoNode(over: { result?: Partial<GenerationNodeResult>; meta?: Record<string, unknown> }): GenerationCanvasNode {
    return {
      id: 'node-v',
      kind: 'video',
      title: '一个视频',
      position: { x: 0, y: 0 },
      status: 'idle',
      result: { id: 'rv', type: 'video', url: 'nomi-local://v.mp4', createdAt: 1, ...over.result },
      ...(over.meta ? { meta: over.meta } : {}),
    }
  }

  it('无 result.durationSeconds 但有 meta.videoDuration → 用真实时长（不再钉死 5 秒）', () => {
    const clip = buildClipFromGenerationNode(videoNode({ meta: { videoDuration: 12 } }), { fps: 30 })
    expect(clip?.frameCount).toBe(360) // 12s * 30fps
  })

  it('result.durationSeconds 优先于 meta.videoDuration', () => {
    const clip = buildClipFromGenerationNode(videoNode({ result: { durationSeconds: 8 }, meta: { videoDuration: 12 } }), { fps: 30 })
    expect(clip?.frameCount).toBe(240) // 8s * 30fps
  })

  it('两者皆无 → 回退默认 5 秒', () => {
    const clip = buildClipFromGenerationNode(videoNode({}), { fps: 30 })
    expect(clip?.frameCount).toBe(150) // 5s * 30fps
  })

  it('keeps an unmeasured duration out of incoming drag metadata', () => {
    expect(generationTimelineIncoming(videoNode({}))).toEqual({ kind: 'video' })
  })

  it('reads measured audio duration from durationSec', () => {
    const audio = {
      ...makeNode({ type: 'audio', url: 'nomi-local://score.mp3' }),
      meta: { durationSec: 12.5 },
    }
    expect(generationTimelineIncoming(audio)).toEqual({ kind: 'audio', seconds: 12.5 })
    expect(buildClipFromGenerationNode(audio, { fps: 30 })?.frameCount).toBe(375)
  })
})

describe('buildClipFromGenerationNode 图片停留时长（分镜 v5：meta.imageDurationSec 生效）', () => {
  it('分镜图片镜带 meta.imageDurationSec → 落轨按停留时长（不再钉死 3 秒）', () => {
    const node = { ...makeNode({ url: 'nomi-local://a.png' }), meta: { imageDurationSec: 7 } }
    const clip = buildClipFromGenerationNode(node, { fps: 30 })
    expect(clip?.frameCount).toBe(210) // 7s * 30fps
  })

  it('无标记（画布手建图片节点）回落 DEFAULT_IMAGE_SECONDS=3 单源默认', () => {
    const clip = buildClipFromGenerationNode(makeNode({ url: 'nomi-local://a.png' }), { fps: 30 })
    expect(clip?.frameCount).toBe(90) // 3s * 30fps
  })

  it('非法标记（0/负数/非数字）视同无标记', () => {
    const node = { ...makeNode({ url: 'nomi-local://a.png' }), meta: { imageDurationSec: 0 } }
    expect(buildClipFromGenerationNode(node, { fps: 30 })?.frameCount).toBe(90)
  })
})

describe('片段是什么、多长，看产物自己（配乐默认就建在「镜头」分类）', () => {
  it.each([
    ['audio', 'shots', 'audio', 450], ['audio', 'audio', 'audio', 450],
    ['video', 'shots', 'video', 450], ['video', 'audio', 'video', 450],
    ['image', 'shots', 'image', 90], ['image', 'audio', 'image', 90],
  ] as const)('%s 产物放在「%s」分类 → %s 片段，%i 帧', (type, categoryId, clipType, frames) => {
    const node = { ...makeNode({ type, url: `nomi-local://a.${type}`, durationSeconds: 15 }), categoryId }
    expect(buildClipFromGenerationNode(node, { fps: 30 })).toMatchObject({ type: clipType, frameCount: frames })
  })
})

function videoClip(over: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-1',
    type: 'video',
    sourceNodeId: 'node-1',
    label: '镜头',
    startFrame: 10,
    endFrame: 160,
    frameCount: 150,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    ...over,
  }
}
function result(over: Partial<GenerationNodeResult>): GenerationNodeResult {
  return { id: 'r2', type: 'video', createdAt: 2, ...over }
}

describe('applyRegeneratedResultToClip 备好新产物（位置和露出多长归内核）', () => {
  const apply = (clip: TimelineClip, nextResult: GenerationNodeResult, fps = 30) =>
    applyRegeneratedResultToClip(clip, nextResult, fps, resolveTakeReplacementMedia(nextResult))

  it('image clip 只换 URL，时长/位置/offset 不动，同步剥离旧比例并按新版比例更新', () => {
    const clip = videoClip({ type: 'image', frameCount: 90, endFrame: 100, startFrame: 10, sourceAspectRatio: 16 / 9 })
    const next = apply(clip, result({ type: 'image', providerUrl: 'https://cdn/x.png' }), 30)
    expect(next.url).toBe('https://cdn/x.png')
    expect(next.frameCount).toBe(90)
    expect(next.startFrame).toBe(10)
    expect(next.endFrame).toBe(100)
    expect(next.sourceAspectRatio).toBeUndefined()
    const withRatio = applyRegeneratedResultToClip(clip, result({ type: 'image', providerUrl: 'https://cdn/y.png' }), 30, {
      sourceAspectRatio: 9 / 16,
      durationSeconds: undefined,
    })
    expect(withRatio.sourceAspectRatio).toBe(9 / 16)
  })

  it.each([['变短', 3, 90], ['变长', 8, 240]])('video %s：素材总长按新产物算，位置和入点不碰', (_name, durationSeconds, frameCount) => {
    const clip = videoClip({ offsetStartFrame: 30 })
    expect(apply(clip, result({ providerUrl: 'https://cdn/v.mp4', durationSeconds }), 30)).toEqual({ ...clip, url: 'https://cdn/v.mp4', frameCount })
  })

  it('配乐重新生成成 9 秒 → 素材总长 9 秒，不是默认的 5 秒（轴上露出多长见 timelineFollow.test.ts）', () => {
    const song = videoClip({ type: 'audio', frameCount: 450, endFrame: 460 })
    expect(apply(song, result({ type: 'audio', url: 'nomi-local://b.mp3', durationSeconds: 9 }), 30))
      .toEqual({ ...song, url: 'nomi-local://b.mp3', frameCount: 270 })
  })

  it('无可用产物 → 原样返回', () => {
    const clip = videoClip()
    expect(apply(clip, result({}), 30)).toBe(clip)
  })

  it('图片段（拿图占位的那一镜）后来出了视频 → 留着原来那张图', () => {
    const clip = videoClip({ type: 'image', url: 'nomi-local://still.jpg', thumbnailUrl: 'nomi-local://still.jpg' })
    expect(apply(clip, result({ type: 'video', url: 'nomi-local://new.mp4', durationSeconds: 8 }), 30)).toBe(clip)
  })

  it('视频段来了一张图 → 留着原来的视频，长短也不变', () => {
    const clip = videoClip({ url: 'nomi-local://old.mp4' })
    expect(apply(clip, result({ type: 'image', url: 'nomi-local://new.jpg' }), 30)).toBe(clip)
  })
})
