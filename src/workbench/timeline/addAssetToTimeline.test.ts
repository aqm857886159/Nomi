import { beforeEach, describe, expect, it, vi } from 'vitest'
import { serializeAssetLibraryDrag, type AssetLibraryDragPayload } from '../assets/assetLibraryDrag'
import { assetToDragPayload } from '../assets/assetLibraryUsage'
import { canvasNodeToAssetRefs } from '../assets/assetTypes'
import { adoptGenerationNode } from '../adoption/adoptGenerationNode'
import { resetAdoptionRegistry } from '../adoption/adoptionProposalRegistry'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { createTimelineHistory } from '../history/historyMiddleware'
import { useWorkbenchStore } from '../workbenchStore'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { createDefaultTimeline, loadTimeline } from './kernel/timelineSavedForm'
import {
  addAssetToTimelineEnd,
  assetPlacementFailureText,
  assetRefFromDragPayload,
  buildAssetTimelineClip,
  dropAssetsOnTimeline,
} from './addAssetToTimeline'

vi.mock('../../media/audioDurationProbe', () => ({ readAudioDurationSeconds: vi.fn() }))
vi.mock('../../media/videoDurationProbe', () => ({
  readVideoMetadata: vi.fn(async () => ({ durationSeconds: 2, aspectRatio: 16 / 9 })),
  readImageAspectRatio: vi.fn(async () => 16 / 9),
}))
// 复制通道（宿主桥替身）：别的项目的素材落时间轴前先复制进 project-a。
const copyProjectAsset = vi.fn()
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ assets: { copyProjectAsset } }) }))
// 拖放签发的是此刻打开的项目 project-a（替身）。
vi.mock('../project/projectCanvasReadSurface', () => {
  const project = { binding: { projectId: 'project-a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 }, signal: new AbortController().signal, assertCurrent: () => undefined }
  return { withProjectAction: (run: (issued: typeof project) => unknown) => run(project), isProjectExecutionContextCurrent: () => true }
})

function payload(kind: AssetLibraryDragPayload['kind']): AssetLibraryDragPayload {
  const extension = kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'mp3'
  return {
    kind,
    name: `media.${extension}`,
    renderUrl: `nomi-local://asset/project-a/assets/media.${extension}`,
    origin: {
      source: 'project',
      projectId: 'project-a',
      relativePath: `assets/media.${extension}`,
    },
  }
}

describe('asset timeline actions', () => {
  it('drops all five checked assets head-to-tail in check order as one undoable step', async () => {
    const store = useWorkbenchStore.getState
    const timeline = createDefaultTimeline()
    useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory() })
    const probe = vi.mocked((await import('../../media/audioDurationProbe')).readAudioDurationSeconds)
    const items = ['e', 'b', 'a', 'd', 'c'].map((name) => ({
      ...payload('audio'),
      name,
      renderUrl: `nomi-local://asset/project-a/assets/${name}.mp3`,
      origin: { source: 'project' as const, projectId: 'project-a', relativePath: `assets/${name}.mp3` },
    }))
    let finishFirst!: (seconds: number) => void
    probe.mockReset()
      .mockReturnValueOnce(new Promise<number>((resolve) => { finishFirst = resolve }))
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(2)
    const onFailure = vi.fn()
    expect(dropAssetsOnTimeline(JSON.stringify(items), { startFrame: 10, layer: 0 }, onFailure)).not.toBeNull()
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(5))
    expect(store().timeline).toBe(timeline)
    finishFirst(1)
    await vi.waitFor(() => expect(store().timelineHistory.entries.pastStates).toHaveLength(1))
    const clips = store().timeline.tracks.flatMap((track) => track.clips)
    expect(clips.map((item) => [item.label, item.startFrame, item.endFrame])).toEqual([
      ['e', 10, 40],
      ['b', 40, 100],
      ['a', 100, 130],
      ['d', 130, 220],
      ['c', 220, 280],
    ])
    expect(onFailure).not.toHaveBeenCalled()
    store().undoTimeline()
    expect(store().timeline.tracks).toEqual(timeline.tracks)
  })

  it('returns null instead of fabricating 5s or 10s when video or audio duration probe returns empty or aspect-only', async () => {
    const emptyProbes = { readVideoMetadata: vi.fn(async () => null), readAudioDuration: vi.fn(async () => null) }
    const aspectOnlyProbes = { readVideoMetadata: vi.fn(async () => ({ durationSeconds: null, aspectRatio: 16 / 9 })), readAudioDuration: vi.fn(async () => null) }

    expect(await buildAssetTimelineClip(assetRefFromDragPayload(payload('audio'))!, { fps: 30, startFrame: 0 }, emptyProbes)).toBeNull()
    expect(await buildAssetTimelineClip(assetRefFromDragPayload(payload('video'))!, { fps: 30, startFrame: 0 }, emptyProbes)).toBeNull()
    expect(await buildAssetTimelineClip(assetRefFromDragPayload(payload('video'))!, { fps: 30, startFrame: 0 }, aspectOnlyProbes)).toBeNull()
    const still = await buildAssetTimelineClip(assetRefFromDragPayload(payload('image'))!, { fps: 30, startFrame: 0 }, emptyProbes)
    expect(still?.frameCount).toBe(90)
  })

  it('rejects poster-only video before probing or materializing a clip', async () => {
    const poster = {
      ...payload('video'),
      renderUrl: 'nomi-local://poster.jpg',
      durationSeconds: 8,
    }
    expect(assetRefFromDragPayload(poster)).toBeNull()

    const asset = assetRefFromDragPayload(payload('video'))!
    const probes = {
      readVideoMetadata: vi.fn(async () => ({ durationSeconds: 8, aspectRatio: undefined })),
      readAudioDuration: vi.fn(async () => null),
    }
    expect(await buildAssetTimelineClip(
      { ...asset, renderUrl: poster.renderUrl, durationSeconds: 8 },
      { fps: 30, startFrame: 0 },
      probes,
    )).toBeNull()
    expect(probes.readVideoMetadata).not.toHaveBeenCalled()
  })

  it.each(['video', 'audio'] as const)(
    'does not assign fallback seconds to an unmeasured %s payload',
    async (kind) => {
      const asset = assetRefFromDragPayload(payload(kind))!
      expect(asset.durationSeconds).toBeUndefined()
      expect(assetToDragPayload(asset).durationSeconds).toBeUndefined()
      expect(await buildAssetTimelineClip(asset, { fps: 30, startFrame: 0 }, {
        readVideoMetadata: async () => null,
        readAudioDuration: async () => null,
      })).toBeNull()
    },
  )

  it('preserves known canvas duration on Asset Library drag when probe fails, while still rejecting truly unknown video', async () => {
    const store = useWorkbenchStore.getState
    const timeline = createDefaultTimeline()
    useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory() })
    const readVideo = vi.mocked((await import('../../media/videoDurationProbe')).readVideoMetadata)
    readVideo.mockReset().mockResolvedValue(null)

    const knownNode = {
      id: 'node-known-video',
      kind: 'video',
      title: 'Known 10s',
      status: 'success',
      position: { x: 0, y: 0 },
      result: { id: 'res-known', type: 'video', url: 'nomi-local://asset/project-a/known.mp4', durationSeconds: 10, createdAt: 1 },
    } as GenerationCanvasNode
    const [knownAsset] = canvasNodeToAssetRefs(knownNode)
    const knownPayload = assetToDragPayload(knownAsset)
    expect(knownPayload.durationSeconds).toBe(10)

    const onKnownFailure = vi.fn()
    void dropAssetsOnTimeline(serializeAssetLibraryDrag([knownPayload]), { startFrame: 0, layer: 0 }, onKnownFailure)
    await vi.waitFor(() => expect(store().timeline.tracks.flatMap((track) => track.clips)).toHaveLength(1))
    expect(onKnownFailure).not.toHaveBeenCalled()
    expect(store().timeline.tracks.flatMap((track) => track.clips)[0]).toMatchObject({
      startFrame: 0,
      endFrame: 300,
      frameCount: 300,
    })

    // Rejecting probe also falls back when known canvas duration is valid.
    readVideo.mockReset().mockRejectedValue(new Error('probe unavailable'))
    const clipFromRejectedProbe = await buildAssetTimelineClip(assetRefFromDragPayload(knownPayload)!, { fps: 30, startFrame: 0 })
    expect(clipFromRejectedProbe?.frameCount).toBe(300)

    // Truly unknown video (no durationSeconds) is still rejected when probe returns null.
    readVideo.mockReset().mockResolvedValue(null)
    const unknownNode = {
      id: 'node-unknown-video',
      kind: 'video',
      title: 'Unknown',
      status: 'success',
      position: { x: 0, y: 0 },
      result: { id: 'res-unknown', type: 'video', url: 'nomi-local://asset/project-a/unknown.mp4', createdAt: 1 },
    } as GenerationCanvasNode
    const [unknownAsset] = canvasNodeToAssetRefs(unknownNode)
    const unknownPayload = assetToDragPayload(unknownAsset)
    expect(unknownPayload.durationSeconds).toBeUndefined()

    const onUnknownFailure = vi.fn()
    void dropAssetsOnTimeline(serializeAssetLibraryDrag([unknownPayload]), { startFrame: 300, layer: 0 }, onUnknownFailure)
    await vi.waitFor(() => expect(onUnknownFailure).toHaveBeenCalledTimes(1))
    expect(store().timeline.tracks.flatMap((track) => track.clips)).toHaveLength(1)
    readVideo.mockReset().mockResolvedValue({ durationSeconds: 2, aspectRatio: 16 / 9 })
  })

  it('delivers asynchronous media probe rejection to the supplied local feedback host', async () => {
    const error = new Error('Media probe failed')
    const probe = vi.mocked((await import('../../media/audioDurationProbe')).readAudioDurationSeconds).mockRejectedValue(error)
    const failure = new Promise<unknown>((resolve) => {
      void dropAssetsOnTimeline(JSON.stringify(payload('audio')), { startFrame: 0, layer: 0 }, resolve)
    })
    await expect(failure).resolves.toBe(error)
    probe.mockRestore()
  })

  it.each(['image', 'video', 'audio'] as const)('normalizes a %s drag payload to AssetRef', (kind) => {
    const asset = assetRefFromDragPayload(payload(kind))
    expect(asset).toMatchObject({
      id: `assets/media.${kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'mp3'}`,
      kind,
      source: 'project',
      origin: { source: 'project', projectId: 'project-a' },
    })
  })

  it('回看旧版时明示加入和拖放都不复制外部素材，时间轴也不写', async () => {
    copyProjectAsset.mockReset()
    copyProjectAsset.mockRejectedValue(new Error('must not copy while looking back'))
    const foreign = { ...payload('video'), renderUrl: 'nomi-local://asset/project-b/assets/media.mp4', origin: { source: 'project' as const, projectId: 'project-b', relativePath: 'assets/media.mp4' } }
    const { timeline, timelineVersionsOpen } = useWorkbenchStore.getState()
    useWorkbenchStore.setState({ timelineVersionsOpen: { viewed: { id: 'past', timeline, from: 0 } } })
    try {
      const project = withProjectAction((issued) => issued)!
      expect(await addAssetToTimelineEnd(assetRefFromDragPayload(foreign)!, project)).toBe(false)
      await dropAssetsOnTimeline(JSON.stringify(foreign), { startFrame: 0, layer: 0 }, vi.fn())
      expect(copyProjectAsset).not.toHaveBeenCalled()
      expect(useWorkbenchStore.getState().timeline).toBe(timeline)
    } finally {
      useWorkbenchStore.setState({ timelineVersionsOpen })
    }
  })
  it('copies a project asset from another project in before the timeline write (was: rejected, so it could not be dragged in)', async () => {
    copyProjectAsset.mockReset()
    copyProjectAsset.mockRejectedValue(new Error('Source project not found'))
    const foreign = { ...payload('video'), renderUrl: 'nomi-local://asset/project-b/assets/media.mp4', origin: { source: 'project' as const, projectId: 'project-b', relativePath: 'assets/media.mp4' } }
    const onFailure = vi.fn()
    void dropAssetsOnTimeline(JSON.stringify(foreign), { startFrame: 0, layer: 0 }, onFailure)
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1))
    expect(copyProjectAsset).toHaveBeenCalledWith({ sourceProjectId: 'project-b', targetProjectId: 'project-a', relativePath: 'assets/media.mp4' })
    const timeline = useWorkbenchStore.getState().timeline
    const report = vi.fn()
    const project = withProjectAction((issued) => issued)!
    expect(await addAssetToTimelineEnd(assetRefFromDragPayload(foreign)!, project, report)).toBe(false)
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/copyIntoProjectFailed|复制|copied/))
    expect(assetPlacementFailureText(onFailure.mock.calls[0][0])).toBe(report.mock.calls[0][0])
    expect(useWorkbenchStore.getState().timeline).toBe(timeline)
    // 复制失败时给的是「没能复制到本项目」这句人话，不是别的项目的地址进了时间轴。
    expect(String((onFailure.mock.calls[0]?.[0] as Error)?.message)).toMatch(/copyIntoProjectFailed|复制|copied/)
  })

  it('probes only the relevant duration source before building a clip', async () => {
    const readVideoMetadata = vi.fn(async () => ({ durationSeconds: 8, aspectRatio: 9 / 16 }))
    const readAudioDuration = vi.fn(async () => 12)
    const probes = { readVideoMetadata, readAudioDuration }

    const image = await buildAssetTimelineClip(assetRefFromDragPayload(payload('image'))!, {
      fps: 30,
      startFrame: 0,
    }, probes)
    const video = await buildAssetTimelineClip(assetRefFromDragPayload(payload('video'))!, {
      fps: 30,
      startFrame: 30,
    }, probes)
    const audio = await buildAssetTimelineClip(assetRefFromDragPayload(payload('audio'))!, {
      fps: 30,
      startFrame: 60,
    }, probes)

    expect(image?.frameCount).toBe(90)
    expect(video?.frameCount).toBe(240)
    expect(video?.sourceAspectRatio).toBe(9 / 16)
    expect(audio?.frameCount).toBe(360)
    expect(readVideoMetadata).toHaveBeenCalledTimes(1)
    expect(readAudioDuration).toHaveBeenCalledTimes(1)
  })

  it('does not materialize 3D assets as timeline clips', async () => {
    const asset = {
      id: 'mesh',
      kind: 'model3d',
      name: 'mesh.glb',
      renderUrl: 'nomi-local://asset/project-a/assets/mesh.glb',
      source: 'project',
      origin: { source: 'project', projectId: 'project-a', relativePath: 'assets/mesh.glb' },
    } as const

    expect(await buildAssetTimelineClip(asset, { fps: 30, startFrame: 0 })).toBeNull()
  })
})

describe('同一份素材放两次：每段各有自己的编号', () => {
  const asset = assetRefFromDragPayload(payload('audio'))!
  const project = withProjectAction((issued) => issued)!
  const clips = () => useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips)

  beforeEach(async () => {
    vi.mocked((await import('../../media/audioDurationProbe')).readAudioDurationSeconds).mockResolvedValue(3)
    useWorkbenchStore.setState({ timeline: createDefaultTimeline(), selectedTimelineClipIds: [] })
  })

  it('明示加入和拖放共用采纳，不直接写轨，一步可撤销', async () => {
    useWorkbenchStore.setState({ timelineHistory: createTimelineHistory() })
    const write = vi.spyOn(useWorkbenchStore.getState(), 'addTimelineClipAtFrame')
    try {
      expect(await addAssetToTimelineEnd(asset, project)).toBe(true)
      expect(clips()).toHaveLength(1)
      expect(write).not.toHaveBeenCalled()
      useWorkbenchStore.getState().undoTimeline()
      expect(clips()).toHaveLength(0)
    } finally {
      write.mockRestore()
    }
  })

  it('素材库点两次「加到末尾」：删掉一段，另一段还在', async () => {
    expect(await addAssetToTimelineEnd(asset, project)).toBe(true)
    expect(await addAssetToTimelineEnd(asset, project)).toBe(true)
    const [first, second] = clips()
    expect([first.startFrame, second.startFrame]).toEqual([0, 90])
    expect(second.id).not.toBe(first.id)
    useWorkbenchStore.getState().removeTimelineClips([second.id], false)
    expect(clips().map((clip) => clip.id)).toEqual([first.id])
  })

  it('放在开头、拖走、再放到开头：两段编号不同', async () => {
    const dropAtStart = async () => {
      const clip = (await buildAssetTimelineClip(asset, { fps: 30, startFrame: 0 }))!
      useWorkbenchStore.getState().addTimelineClipAtFrame(clip, 0)
      return clip
    }
    const first = await dropAtStart()
    useWorkbenchStore.getState().dragTimelineClipTo(first.id, 300)
    await dropAtStart()
    expect(clips().map((clip) => clip.startFrame)).toEqual([0, 300])
    expect(new Set(clips().map((clip) => clip.id)).size).toBe(2)
  })

  it('老项目里已有的片段：编号原样保留，再加同一份素材也不撞', async () => {
    const legacyId = `clip-asset:${asset.id}-audio-0`
    const built = (await buildAssetTimelineClip(asset, { fps: 30, startFrame: 0 }))!
    useWorkbenchStore.getState().addTimelineClipAtFrame({ ...built, id: legacyId }, 0)
    expect(await addAssetToTimelineEnd(asset, project)).toBe(true)
    expect(clips()[0].id).toBe(legacyId)
    expect(clips()[1].id).not.toBe(legacyId)
  })
})

describe('单个加到末尾：画面接在最后一个画面后面，不叠在别的画面上', () => {
  type Medium = 'image' | 'video' | 'audio'
  const project = withProjectAction((issued) => issued)!
  const urlOf = { image: 'data:image/svg+xml,new', video: 'nomi-local://new.mp4', audio: 'nomi-local://new.mp3' }
  const node = (type: Medium) => ({
    id: `new-${type}`, kind: type, title: 'new', status: 'success', position: { x: 0, y: 0 }, ...(type === 'audio' ? { categoryId: 'audio' } : {}),
    result: { id: `r-${type}`, type, url: urlOf[type], durationSeconds: 2, createdAt: 1 },
  }) as GenerationCanvasNode
  const entrances: Array<[string, (type: Medium) => Promise<unknown>]> = [
    ['素材库点加入', (type) => addAssetToTimelineEnd(assetRefFromDragPayload(payload(type))!, project)],
    ['画布节点「加入时间轴」', (type) => adoptGenerationNode(node(type))],
  ]
  const old = (type: Medium, startFrame: number, endFrame: number) => ({ id: `old-${type}`, type, sourceNodeId: `n-${type}`, label: type, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0 })
  const open = (clips: ReturnType<typeof old>[]) => useWorkbenchStore.setState({ selectedTimelineClipIds: [], timeline: loadTimeline({
    tracks: (['image', 'video', 'audio'] as const).map((type) => ({ id: `${type}Track`, type, clips: clips.filter((clip) => clip.type === type) })),
  }).timeline })
  const startOfNew = () => useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).find((clip) => !clip.id.startsWith('old-'))?.startFrame

  beforeEach(async () => {
    resetAdoptionRegistry()
    vi.mocked((await import('../../media/audioDurationProbe')).readAudioDurationSeconds).mockResolvedValue(2)
  })

  const films: Array<[string, Medium, ReturnType<typeof old>[], number]> = [
    ['全是视频，加图片', 'image', [old('video', 0, 240)], 240],
    ['片尾是图片，加视频', 'video', [old('video', 0, 60), old('image', 60, 150)], 150],
    ['声音比画面长，加图片', 'image', [old('video', 0, 240), old('audio', 0, 900)], 240],
    ['画面比声音长，加声音', 'audio', [old('video', 0, 240), old('audio', 0, 60)], 60],
  ]

  describe.each(entrances)('%s', (_name, add) => {
    it.each(films)('%s', async (_film, type, before, wanted) => {
      open(before)
      await add(type)
      expect(startOfNew()).toBe(wanted)
    })
  })
})
