import { describe, expect, it } from 'vitest'
import type { DesktopExportJobStartPayload } from '../../desktop/bridge'
import { buildRenderManifestRequest } from './renderManifest'
import type { LocalTimeline } from './timelineMedia'
import type { TimelineClip, TimelineState, TimelineTrack } from '../timeline/timelineTypes'

/** 这里的片段地址都写成本机的，等于素材已经存好。 */
function makeTimeline(tracks: TimelineTrack[] = []): LocalTimeline {
  return {
    version: 1,
    fps: 30,
    scale: 1,
    playheadFrame: 0,
    tracks,
    textClips: [],
    clipNames: {},
  } as TimelineState & Pick<LocalTimeline, 'clipNames'> as LocalTimeline
}

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-1',
    type: 'video',
    sourceNodeId: 'asset-1',
    label: 'Clip 1',
    startFrame: 10,
    endFrame: 40,
    frameCount: 30,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    url: 'file:///project/media/clip.mp4',
    thumbnailUrl: 'file:///project/media/thumb.jpg',
    ...overrides,
  }
}

describe('buildRenderManifestRequest', () => {
  it('没先把素材存到本机的时间轴，搭得出清单、开始不了导出：编译就过不去（下一个导出入口漏了这步也一样）', () => {
    const options = { projectId: 'project-1', aspectRatio: '16:9', resolution: '1080p', quality: 'standard', preset: 'publish' } as const
    const notSaved: TimelineState = makeTimeline()
    const toLookAt = buildRenderManifestRequest({ ...options, timeline: notSaved })
    // @ts-expect-error 普通时间轴里可能还有网页链接：先过 saveTimelineMedia。
    const bypass: DesktopExportJobStartPayload = { projectId: 'project-1', manifest: toLookAt }
    const start: DesktopExportJobStartPayload = { projectId: 'project-1', manifest: buildRenderManifestRequest({ ...options, timeline: makeTimeline() }) }
    expect([bypass, start]).toHaveLength(2)
  })

  it('creates a 1080x1920 profile for 1080p 9:16 exports', () => {
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '9:16',
      resolution: '1080p',
      quality: 'standard',
      preset: 'publish',
    })

    expect(request.profile).toMatchObject({
      preset: 'publish',
      container: 'mp4',
      videoCodec: 'h264',
      audioCodec: 'none',
      audioMode: 'mute',
      width: 1080,
      height: 1920,
      fps: 30,
      pixelFormat: 'yuv420p',
      quality: 'standard',
    })
  })

  it('creates duration 0 and a validation warning for an empty timeline', () => {
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline(),
      aspectRatio: '16:9',
      resolution: '720p',
      quality: 'small',
      preset: 'share',
    })

    expect(request.timeline.durationFrames).toBe(0)
    expect(request.timeline.range).toEqual({ startFrame: 0, endFrame: 0 })
    expect(request.diagnostics.warnings).toContain('Timeline has no image or video clips to render.')
  })

  it('maps clip trim offsets to the source frame window [offsetStart, frameCount - offsetEnd]', () => {
    // 裁掉头 12、尾 20 帧的 100 帧素材 → 源窗口 [12, 80]（offset* 是裁帧数，不是源位置）。
    const clip = makeClip({ frameCount: 100, offsetStartFrame: 12, offsetEndFrame: 20 })
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [clip] }]),
      aspectRatio: '16:9',
      resolution: '1080p',
      quality: 'high',
      preset: 'edit',
    })

    expect(request.timeline.durationFrames).toBe(40)
    expect(request.timeline.tracks).toEqual([
      {
        id: 'videoTrack',
        kind: 'video',
        type: 'video',
        clips: [
          {
            id: 'clip-1',
            assetId: 'asset-1',
            startFrame: 10,
            endFrame: 40,
            sourceStartFrame: 12,
            sourceEndFrame: 80,
          },
        ],
      },
    ])
  })

  it('untrimmed clip yields a valid source window (sourceEnd = frameCount, not 0)', () => {
    // P2 根因回归：offsetEnd=0 此前被直接当 sourceEnd=0 → sourceEnd ≤ sourceStart → 导出拒收回退无声 WebM。
    const clip = makeClip({ frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0 })
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [clip] }]),
      aspectRatio: '16:9',
      resolution: '1080p',
      quality: 'high',
      preset: 'edit',
    })

    expect(request.timeline.tracks[0]?.clips[0]).toMatchObject({
      sourceStartFrame: 0,
      sourceEndFrame: 30,
    })
  })

  it('exposes diagnostics for thin timeline model limitations without fake tracks', () => {
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'imageTrack', type: 'visual', label: 'Images', clips: [makeClip({ type: 'image' })] }]),
      aspectRatio: '1:1',
      resolution: '1080p',
      quality: 'standard',
      preset: 'publish',
    })

    expect(request.diagnostics.warnings).toEqual(expect.arrayContaining([
      'Timeline model exposes image/video/audio clips and text overlays; effect and keyframe entities are not first-class timeline tracks yet.',
      'Renderer request omits effect/keyframe tracks instead of synthesizing unsupported timeline data.',
    ]))
    expect(request.timeline.tracks.map((track) => track.kind)).toEqual(['image'])
  })

  it('resolves each side of a transition against the export aspect before omitting identity transforms', () => {
    const sourceAspectRatio = 480 / 832
    const from = makeClip({ id: 'auto', sourceAspectRatio })
    const to = makeClip({ id: 'manual', sourceAspectRatio, startFrame: 40, endFrame: 70,
      framings: { every: { fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 } } })
    const timeline = makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [from, to] }])
    timeline.transitions = [{ fromClipId: from.id, toClipId: to.id, type: 'dissolve', durationFrames: 5 }]
    const render = (aspectRatio: '9:16' | '16:9') => buildRenderManifestRequest({
      projectId: 'project-1', timeline, aspectRatio, resolution: '1080p', quality: 'standard', preset: 'publish',
    }).timeline.tracks[0].clips
    const portrait = render('9:16')
    expect(portrait[0]).toMatchObject({ id: 'auto', transform: { fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 } })
    expect(portrait[1]).not.toHaveProperty('transform')
    expect(render('16:9')[0]).not.toHaveProperty('transform')
    expect(from).not.toHaveProperty('framings')
  })

  it('carries a non-default clip framing as transform and omits it for default framing', () => {
    const framedClip = makeClip({
      id: 'clip-framed',
      sourceNodeId: 'asset-framed',
      framings: { '16:9': { fit: 'cover', scale: 1.5, offsetX: 0.2, offsetY: -0.1 } },
    })
    const plainClip = makeClip({ id: 'clip-plain', sourceNodeId: 'asset-plain', startFrame: 40, endFrame: 70 })
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [framedClip, plainClip] }]),
      aspectRatio: '16:9',
      resolution: '1080p',
      quality: 'standard',
      preset: 'publish',
    })

    const clips = request.timeline.tracks[0]?.clips ?? []
    expect(clips[0]).toMatchObject({ id: 'clip-framed', transform: { fit: 'cover', scale: 1.5, offsetX: 0.2, offsetY: -0.1 } })
    expect(clips[1]).not.toHaveProperty('transform')
  })

  it('carries non-default clip audio processing and omits legacy defaults', () => {
    const processed = makeClip({
      id: 'clip-processed',
      sourceNodeId: 'asset-processed',
      audio: { gainDb: -6, muted: false, fadeInFrames: 6, fadeOutFrames: 9 },
    })
    const legacy = makeClip({ id: 'clip-legacy', sourceNodeId: 'asset-legacy', startFrame: 40, endFrame: 70 })
    const explicitDefaults = makeClip({
      id: 'clip-defaults',
      sourceNodeId: 'asset-defaults',
      startFrame: 70,
      endFrame: 100,
      audio: { gainDb: 0, muted: false, fadeInFrames: 0, fadeOutFrames: 0 },
    })
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [processed, legacy, explicitDefaults] }]),
      aspectRatio: '16:9',
      resolution: '1080p',
      quality: 'standard',
      preset: 'publish',
    })

    expect(request.timeline.tracks[0].clips[0].audio).toEqual({
      gainDb: -6,
      muted: false,
      fadeInFrames: 6,
      fadeOutFrames: 9,
    })
    expect(request.timeline.tracks[0].clips[1]).not.toHaveProperty('audio')
    expect(request.timeline.tracks[0].clips[2]).not.toHaveProperty('audio')
  })

  it('does not merge two clips from the same node when they carry different result urls', () => {
    // 同一节点产出两个不同 result(不同 url)都被放上时间轴 → 必须各自成 asset，
    // 否则 mergeAsset 按 sourceNodeId 合成一个、只留先到的 url，后镜头放成前画面。
    const firstResult = makeClip({
      id: 'clip-shotA-r1',
      sourceNodeId: 'node-shot',
      url: 'file:///project/media/result-1.mp4',
      startFrame: 0,
      endFrame: 30,
    })
    const secondResult = makeClip({
      id: 'clip-shotA-r2',
      sourceNodeId: 'node-shot',
      url: 'file:///project/media/result-2.mp4',
      startFrame: 30,
      endFrame: 60,
    })
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [firstResult, secondResult] }]),
      aspectRatio: '16:9',
      resolution: '1080p',
      quality: 'standard',
      preset: 'publish',
    })

    const assetIds = Object.keys(request.assets)
    expect(assetIds).toHaveLength(2)
    const urls = assetIds.map((id) => request.assets[id].url).sort()
    expect(urls).toEqual(['file:///project/media/result-1.mp4', 'file:///project/media/result-2.mp4'])

    // 每个 clip 的 assetId 必须各自指向自己 url 的 asset（导出契约：assetId→asset 一一对应）
    const clips = request.timeline.tracks[0]?.clips ?? []
    const clipA = clips.find((clip) => clip.id === 'clip-shotA-r1')!
    const clipB = clips.find((clip) => clip.id === 'clip-shotA-r2')!
    expect(clipA.assetId).not.toBe(clipB.assetId)
    expect(request.assets[clipA.assetId].url).toBe('file:///project/media/result-1.mp4')
    expect(request.assets[clipB.assetId].url).toBe('file:///project/media/result-2.mp4')
  })

  it('still merges two clips from the same node sharing one url into a single asset', () => {
    // 同节点同 url（如 split 出的两段、或同一图片放两处）应共用一个 asset，不重复声明。
    const head = makeClip({ id: 'clip-img-head', sourceNodeId: 'node-img', type: 'image', url: 'file:///project/media/still.png', startFrame: 0, endFrame: 30 })
    const tail = makeClip({ id: 'clip-img-tail', sourceNodeId: 'node-img', type: 'image', url: 'file:///project/media/still.png', startFrame: 30, endFrame: 60 })
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'imageTrack', type: 'visual', label: 'Images', clips: [head, tail] }]),
      aspectRatio: '16:9',
      resolution: '1080p',
      quality: 'standard',
      preset: 'publish',
    })

    expect(Object.keys(request.assets)).toHaveLength(1)
    const clips = request.timeline.tracks[0]?.clips ?? []
    expect(clips[0].assetId).toBe(clips[1].assetId)
  })

  it('passes on what each clip is called, next to the tracks and assets rather than inside them', () => {
    const clipNames = { 'clip-1': '0:00 处的「雨夜」' }
    const request = buildRenderManifestRequest({
      projectId: 'project-1', timeline: { ...makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [makeClip()] }]), clipNames },
      aspectRatio: '16:9', resolution: '1080p', quality: 'standard', preset: 'publish',
    })
    expect(request.clipNames).toBe(clipNames)
    expect(JSON.stringify([request.timeline, request.assets])).not.toContain('雨夜')
  })

  it('does not fake hasAudio but can carry it from future media probe clip metadata', () => {
    const silentClip = makeClip({ id: 'clip-silent', sourceNodeId: 'asset-silent' })
    const probedClip = makeClip({ id: 'clip-probed', sourceNodeId: 'asset-probed' }) as TimelineClip & { hasAudio: boolean }
    probedClip.hasAudio = true

    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [silentClip, probedClip] }]),
      aspectRatio: '4:5',
      resolution: '720p',
      quality: 'standard',
      preset: 'publish',
    })

    expect(request.profile).toMatchObject({ width: 720, height: 900 })
    expect(request.assets['asset-silent']).not.toHaveProperty('hasAudio')
    expect(request.assets['asset-probed']).toMatchObject({
      id: 'asset-probed',
      kind: 'video',
      url: 'file:///project/media/clip.mp4',
      hasAudio: true,
    })
  })

  it('carries authored visual transitions through the export manifest', () => {
    const first = makeClip({ id: 'clip-a', sourceNodeId: 'asset-a', startFrame: 0, endFrame: 30 })
    const second = makeClip({ id: 'clip-b', sourceNodeId: 'asset-b', startFrame: 30, endFrame: 60 })
    const request = buildRenderManifestRequest({
      projectId: 'project-1',
      timeline: {
        ...makeTimeline([{ id: 'videoTrack', type: 'visual', label: 'Video', clips: [first, second] }]),
        transitions: [{ fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 6 }],
      },
      aspectRatio: '16:9',
      resolution: '1080p',
      quality: 'standard',
      preset: 'publish',
    })

    expect(request.timeline.transitions).toEqual([
      { fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 6 },
    ])
  })
})
