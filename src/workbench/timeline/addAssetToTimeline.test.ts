import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetLibraryDragPayload } from '../assets/assetLibraryDrag'
import type { TimelineState } from './timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import {
  addAssetToTimeline,
  addAssetToTimelineEnd,
  assetRefFromDragPayload,
  buildAssetTimelineClip,
  findAssetAppendFrame,
  resolveAssetDrop,
  tryAddAssetFromDragData,
} from './addAssetToTimeline'

vi.mock('../../media/audioDurationProbe', () => ({ readAudioDurationSeconds: vi.fn() }))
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

const timeline: TimelineState = {
  version: 1,
  fps: 30,
  scale: 1,
  playheadFrame: 0,
  textClips: [],
  tracks: [
    { id: 'imageTrack', type: 'visual', label: 'image', clips: [] },
    {
      id: 'videoTrack',
      type: 'visual',
      label: 'video',
      clips: [{
        id: 'clip',
        type: 'video',
        sourceNodeId: 'node',
        label: 'clip',
        startFrame: 30,
        endFrame: 240,
        frameCount: 210,
        offsetStartFrame: 0,
        offsetEndFrame: 0,
      }],
    },
    { id: 'audioTrack', type: 'audio', label: 'audio', clips: [] },
  ],
}

describe('asset timeline actions', () => {
  it('delivers asynchronous media probe rejection to the supplied local feedback host', async () => {
    const error = new Error('Media probe failed')
    const probe = vi.mocked((await import('../../media/audioDurationProbe')).readAudioDurationSeconds).mockRejectedValue(error)
    const failure = new Promise<unknown>((resolve) => {
      expect(tryAddAssetFromDragData(JSON.stringify(payload('audio')), {
        fps: 30, startFrame: 0, targetTrackType: 'audio', onFailure: resolve,
      })).toMatchObject({ status: 'accept' })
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

  it('accepts only the matching target track and reports the expected track', () => {
    expect(resolveAssetDrop(payload('video'), 'video')).toMatchObject({ status: 'accept' })
    expect(resolveAssetDrop(payload('video'), 'image')).toEqual({
      status: 'reject',
      expectedTrack: 'video',
    })
  })

  it('copies a project asset from another project in before the timeline write (was: rejected, so it could not be dragged in)', async () => {
    copyProjectAsset.mockReset()
    copyProjectAsset.mockRejectedValue(new Error('Source project not found'))
    const foreign = { ...payload('video'), renderUrl: 'nomi-local://asset/project-b/assets/media.mp4', origin: { source: 'project' as const, projectId: 'project-b', relativePath: 'assets/media.mp4' } }
    const onFailure = vi.fn()
    const result = tryAddAssetFromDragData(JSON.stringify(foreign), { fps: 30, startFrame: 0, targetTrackType: 'video', onFailure })
    expect(result).toEqual({ status: 'accept', kind: 'video' })
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1))
    expect(copyProjectAsset).toHaveBeenCalledWith({ sourceProjectId: 'project-b', targetProjectId: 'project-a', relativePath: 'assets/media.mp4' })
    // 复制失败时给的是「没能复制到本项目」这句人话，不是别的项目的地址进了时间轴。
    expect(String((onFailure.mock.calls[0]?.[0] as Error)?.message)).toMatch(/copyIntoProjectFailed|复制|copied/)
  })

  it('finds the matching track end for click-to-append', () => {
    expect(findAssetAppendFrame(timeline, 'image')).toBe(0)
    expect(findAssetAppendFrame(timeline, 'video')).toBe(240)
    expect(findAssetAppendFrame(timeline, 'audio')).toBe(0)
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

  it('素材库点两次「加到末尾」：删掉一段，另一段还在', async () => {
    expect(await addAssetToTimelineEnd(asset, project)).toBe(true)
    expect(await addAssetToTimelineEnd(asset, project)).toBe(true)
    const [first, second] = clips()
    expect([first.startFrame, second.startFrame]).toEqual([0, 90])
    expect(second.id).not.toBe(first.id)
    useWorkbenchStore.getState().removeTimelineClips([second.id])
    expect(clips().map((clip) => clip.id)).toEqual([first.id])
  })

  it('放在开头、拖走、再放到开头：两段编号不同', async () => {
    const first = (await addAssetToTimeline(asset, { fps: 30, startFrame: 0 }, project))!
    useWorkbenchStore.getState().dragTimelineClipTo(first.id, 300)
    await addAssetToTimeline(asset, { fps: 30, startFrame: 0 }, project)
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
