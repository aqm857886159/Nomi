import { describe, expect, it, vi } from 'vitest'
import { MODEL_TOOL_READ_TIMEOUT_MS_VALUE } from '../../../../electron/shared/agentCapabilities/verbDeclaration'
import type { DesktopAssetDto } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { createProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../../workbenchStore'
import { loadTimeline } from '../kernel/timelineSavedForm'
import { useSavedLinks } from '../timelinePlaybackUrl'
import { applyMediaToolCall, resolveCanvasAssetIdsOp, WAVEFORM_READ_TIMEOUT_MS, type MediaToolRuntime } from './mediaToolCall'

const videoAsset: DesktopAssetDto = {
  id: 'stable-video-id',
  name: 'Interview Closeup.mp4',
  userId: 'local',
  projectId: 'project-1',
  createdAt: '2026-08-27T00:00:00.000Z',
  updatedAt: '2026-08-28T00:00:00.000Z',
  data: {
    mediaType: 'video',
    contentType: 'video/mp4',
    size: 4096,
    url: 'nomi-local://project-1/assets/imported/interview.mp4',
    relativePath: 'assets/imported/interview.mp4',
    absolutePath: 'C:\\private\\interview.mp4',
  },
}

const audioAsset: DesktopAssetDto = {
  id: 'stable-audio-id',
  name: 'Room Tone.wav',
  userId: 'local',
  projectId: 'project-1',
  createdAt: '2026-08-26T00:00:00.000Z',
  updatedAt: '2026-08-26T00:00:00.000Z',
  data: {
    mediaType: 'audio',
    contentType: 'audio/wav',
    url: 'nomi-local://project-1/assets/imported/room-tone.wav',
    relativePath: 'assets/imported/room-tone.wav',
  },
}

function runtime(): MediaToolRuntime {
  const { timeline } = loadTimeline({
    tracks: [{
      id: 'videoTrack', type: 'video',
      clips: [{
        id: 'clip-video', type: 'video', sourceNodeId: 'asset:assets/imported/interview.mp4', label: 'Interview',
        startFrame: 30, endFrame: 90, frameCount: 120, offsetStartFrame: 20, offsetEndFrame: 40,
        url: 'nomi-local://project-1/assets/imported/interview.mp4',
      }],
    }],
  })
  return {
    listProjectAssets: vi.fn(async () => [videoAsset, audioAsset]),
    inspectAsset: vi.fn(async (asset) => asset.id === videoAsset.id
      ? { durationSeconds: 4, width: 1920, height: 1080, fps: 30, hasAudio: true }
      : { durationSeconds: 2, sampleRate: 48_000, channels: 2 }),
    readWaveform: vi.fn(async (_asset, range) => ({
      durationSeconds: 2,
      sampleRate: 48_000,
      channels: 2,
      startSeconds: range.startSeconds,
      endSeconds: range.endSeconds ?? 2,
      buckets: [{ startSeconds: 0, endSeconds: 1, peak: 0.8, rms: 0.25 }],
    })),
    readTimeline: () => timeline,
  }
}

const serialized = (value: unknown): string => JSON.stringify(value)

describe('project-scoped media Agent tools', () => {
  it('searches and retrieves stable ids without exposing local media locations', async () => {
    const deps = runtime()
    const search = await applyMediaToolCall('search_media', { projectId: 'project-1', query: 'interview', kinds: ['video'] }, deps) as Record<string, unknown>
    expect(search).toMatchObject({ total: 1, media: [expect.objectContaining({ id: 'stable-video-id', kind: 'video' })] })
    expect(serialized(search)).not.toContain('nomi-local://')
    expect(serialized(search)).not.toContain('relativePath')
    expect(serialized(search)).not.toContain('absolutePath')
    expect(serialized(search)).not.toContain('C:\\private')

    const single = await applyMediaToolCall('get_media', { assetId: 'stable-video-id', projectId: 'project-1' }, deps)
    expect(single).toMatchObject({ media: { id: 'stable-video-id', contentType: 'video/mp4', sizeBytes: 4096 } })
    expect(serialized(single)).not.toContain('nomi-local://')
  })

  it('returns honest technical inspection and labels semantic analysis as not performed', async () => {
    const result = await applyMediaToolCall('inspect_media', { assetId: 'stable-video-id', projectId: 'project-1' }, runtime())
    expect(result).toMatchObject({
      media: { id: 'stable-video-id' },
      technical: { durationSeconds: 4, width: 1920, height: 1080, fps: 30, hasAudio: true },
      semanticInspection: 'not_performed',
    })
  })

  it('validates source ranges and reports intersecting timeline usages', async () => {
    const result = await applyMediaToolCall('inspect_source_range', {
      projectId: 'project-1', assetId: 'stable-video-id', startFrame: 30, endFrame: 50,
    }, runtime())
    expect(result).toMatchObject({
      assetId: 'stable-video-id', valid: true, knownSourceFrames: 120,
      usages: [{ clipId: 'clip-video', sourceWindow: { startFrame: 20, endFrame: 80 } }],
      semanticInspection: 'not_performed',
    })
  })

  it('marks unmeasured video or audio source ranges as invalid instead of claiming valid', async () => {
    const deps = runtime()
    deps.inspectAsset = vi.fn(async () => ({ width: 1920, height: 1080 }))
    const unknownVideo = await applyMediaToolCall('inspect_source_range', {
      projectId: 'project-1', assetId: 'stable-video-id', startFrame: 0, endFrame: 150,
    }, deps)
    expect(unknownVideo).toMatchObject({ assetId: 'stable-video-id', valid: false })
    expect(unknownVideo).not.toHaveProperty('knownSourceFrames')

    const unknownAudio = await applyMediaToolCall('inspect_source_range', {
      projectId: 'project-1', assetId: 'stable-audio-id', startFrame: 0, endFrame: 300,
    }, deps)
    expect(unknownAudio).toMatchObject({ assetId: 'stable-audio-id', valid: false })
  })

  it('片段上写的还是网页链接，放的是存下来的这份：答得出用在哪（真运行时，不注入）', async () => {
    const webUrl = 'https://cdn.test/interview.mp4'
    const { timeline } = loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips: [{
      id: 'clip-web', type: 'video', sourceNodeId: 'gone', label: 'Interview', startFrame: 0, endFrame: 60, frameCount: 60,
      offsetStartFrame: 0, offsetEndFrame: 0, url: webUrl,
    }] }] })
    useWorkbenchStore.getState().setTimeline(timeline)
    useSavedLinks.setState({ local: new Map([[webUrl, { url: String(videoAsset.data.url) }]]) })
    vi.stubGlobal('window', { nomiDesktop: { assets: { list: async () => ({ items: [videoAsset], cursor: null }) } } })
    try {
      expect(await applyMediaToolCall('inspect_source_range', { assetId: videoAsset.id, projectId: 'project-1', startFrame: 0, endFrame: 30 }))
        .toMatchObject({ totalUsageCount: 1, usages: [{ clipId: 'clip-web' }] })
    } finally {
      useSavedLinks.setState({ local: new Map() })
      vi.unstubAllGlobals()
    }
  })

  it('returns bounded real waveform values through the decoder runtime', async () => {
    const deps = runtime()
    const result = await applyMediaToolCall('read_waveform', {
      projectId: 'project-1', assetId: 'stable-audio-id', startSeconds: 0, endSeconds: 1, buckets: 32,
    }, deps)
    expect(result).toMatchObject({
      assetId: 'stable-audio-id', sampleRate: 48_000, channels: 2,
      buckets: [{ peak: 0.8, rms: 0.25 }],
    })
    expect(deps.readWaveform).toHaveBeenCalledWith(expect.objectContaining({ id: 'stable-audio-id' }), {
      startSeconds: 0, endSeconds: 1, buckets: 32,
    }, expect.any(AbortSignal))
  })

  it('requires an explicit project and rejects cross-project records', async () => {
    await expect(applyMediaToolCall('search_media', {}, runtime())).rejects.toThrow('project_scope_required')
    await expect(applyMediaToolCall('get_media', { assetId: 'stable-video-id', projectId: 'project-2' }, runtime())).rejects.toThrow('media_not_found')
  })

  // 应用内那条路按打开的项目走，查不到别的项目；外部 Agent 会带着别的项目来。
  it('does not recognise a shot of the open project when another project is searched', async () => {
    const session = createProjectSessionTestHarness()
    await session.open('project-1')
    useGenerationCanvasStore.setState({ nodes: [{ id: 'node-d', kind: 'video', title: '备选', position: { x: 0, y: 0 } }] })
    const refused = (projectId: string) => applyMediaToolCall('get_media', { assetId: 'node-d', projectId }, runtime()).catch((error: Error) => error.message)
    const msg = await refused('project-1')
    expect(msg).toContain('node-d is canvas shot node-d "备选"')
    expect(msg).toContain('sourceId')
    expect(msg).toContain('references')
    expect(msg).not.toContain('It needs no lookup:')
    expect(await refused('project-2')).toContain('Nothing is called node-d')
    useGenerationCanvasStore.setState({ nodes: [] })
    session.dispose()
  })

  it('matches canvas node titles in search_media and resolves exact canvas version IDs within the open project', async () => {
    const session = createProjectSessionTestHarness()
    await session.open('project-1')
    const deps = runtime()
    const ownedVideo: DesktopAssetDto = {
      ...videoAsset, id: 'asset-owned', name: 'raw-take-01.mp4',
      data: { mediaType: 'video', contentType: 'video/mp4', ownerNodeId: 'node-d', url: 'nomi-local://project-1/assets/take-01.mp4' },
    }
    const oldVersionVideo: DesktopAssetDto = {
      ...videoAsset, id: 'asset-old-take', name: 'raw-take-00.mp4',
      data: { mediaType: 'video', contentType: 'video/mp4', ownerNodeId: 'node-d', url: 'nomi-local://project-1/assets/take-00.mp4' },
    }
    const linkedByRef: DesktopAssetDto = {
      ...audioAsset, id: 'asset-ref', name: 'generated-sfx.wav',
      data: { mediaType: 'audio', contentType: 'audio/wav', url: 'nomi-local://project-1/assets/sfx.wav' },
    }
    const otherProjectOwned: DesktopAssetDto = {
      ...videoAsset, id: 'asset-p2-owned', projectId: 'project-2', name: 'raw-other.mp4',
      data: { mediaType: 'video', contentType: 'video/mp4', ownerNodeId: 'node-d', url: 'nomi-local://project-2/assets/other.mp4' },
    }
    deps.listProjectAssets = vi.fn(async () => [oldVersionVideo, ownedVideo, linkedByRef, otherProjectOwned])
    useGenerationCanvasStore.setState({ nodes: [
      {
        id: 'node-d', kind: 'video', title: '雨夜开场', position: { x: 0, y: 0 },
        result: { id: 'node-d-r2', type: 'video', url: 'nomi-local://project-1/assets/take-01.mp4', createdAt: 2 },
        history: [{ id: 'node-d-r1', type: 'video', url: 'nomi-local://project-1/assets/take-00.mp4', createdAt: 1 }],
      },
      {
        id: 'node-s', kind: 'audio', title: '雨夜旁白', position: { x: 1, y: 0 },
        result: { id: 'node-s-r1', type: 'audio', assetId: 'asset-ref', createdAt: 1 },
      },
    ] })
    try {
      const byTitle = await applyMediaToolCall('search_media', { projectId: 'project-1', query: '雨夜开场' }, deps) as { media: { id: string }[] }
      expect(byTitle.media.map(({ id }) => id).sort()).toEqual(['asset-old-take', 'asset-owned'])
      const byRefTitle = await applyMediaToolCall('search_media', { projectId: 'project-1', query: '雨夜旁白', kinds: ['audio'] }, deps) as { media: { id: string }[] }
      expect(byRefTitle.media.map(({ id }) => id)).toEqual(['asset-ref'])
      const otherKind = await applyMediaToolCall('search_media', { projectId: 'project-1', query: '雨夜旁白', kinds: ['video'] }, deps) as { total: number }
      expect(otherKind.total).toBe(0)
      const otherProject = await applyMediaToolCall('search_media', { projectId: 'project-2', query: '雨夜开场' }, deps) as { total: number }
      expect(otherProject.total).toBe(0)
      await expect(applyMediaToolCall('get_media', { projectId: 'project-1', assetId: 'node-d-r1' }, deps))
        .resolves.toMatchObject({ media: { id: 'asset-old-take' } })
      await expect(applyMediaToolCall('get_media', { projectId: 'project-1', assetId: 'node-d:node-d-r2' }, deps))
        .resolves.toMatchObject({ media: { id: 'asset-owned' } })
    } finally {
      useGenerationCanvasStore.setState({ nodes: [] })
      session.dispose()
    }
  })

  it('resolves only the sent canvas image version on the addressed card, including after the asset read', async () => {
    const session = createProjectSessionTestHarness()
    await session.open('project-1')
    const picture = (id: string, assetId: string, versionNo: number) => ({
      id, type: 'image' as const, assetId, versionNo, createdAt: versionNo, url: 'nomi-local://project-1/assets/' + assetId + '.png',
    })
    const other = picture('r2', 'other', 2)
    const selected = picture('r2', 'selected', 2)
    const main = picture('r3', 'main', 3)
    const assets = [other, main, selected].map(entry => ({
      ...videoAsset, id: entry.assetId, data: { mediaType: 'image', contentType: 'image/png', url: entry.url },
    }))
    const first = { id: 'first', kind: 'image' as const, title: 'Same', position: { x: 0, y: 0 }, result: other, history: [other] }
    const second = { ...first, id: 'second', result: main, history: [main, selected] }
    const current = useGenerationCanvasStore.getState()
    const store = (history: typeof second.history) => useGenerationCanvasStore.setState({
      nodes: [first, { ...second, history }], selectedNodeIds: ['first'],
    })
    const payload = { projectId: 'project-1', ids: [], canvasSubjects: [
      { targetId: second.id, revision: '41', canvasResult: { resultId: selected.id, versionNo: 2 } },
    ] }
    const read = () => resolveCanvasAssetIdsOp(payload, { listProjectAssets: async () => assets })
    try {
      store(second.history)
      expect(await read()).toEqual({ resolved: { second: 'selected' }, unhosted: [] })
      const lookup = await resolveCanvasAssetIdsOp({ projectId: 'project-1', ids: ['r3'], includeCanvasSourceIds: true },
        { listProjectAssets: async () => assets })
      expect(lookup).toEqual({ resolved: { r3: 'main' }, unhosted: [], canvasSourceIds: { r3: 'second' } })
      expect(useGenerationCanvasStore.getState().nodes[1]).toEqual(second)
      expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['first'])
      store([main, { ...selected, assetId: 'missing' }])
      expect((await read()).resolved).toEqual({})
      store([main, { ...selected, versionNo: 4 }])
      expect((await read()).resolved).toEqual({})
      store([main, { ...selected, id: 'replacement' }])
      expect((await read()).resolved).toEqual({})
      store(second.history)
      const removed = await resolveCanvasAssetIdsOp(payload, { listProjectAssets: async () => {
        store([main])
        return assets
      } })
      expect(removed.resolved).toEqual({})
      expect(useGenerationCanvasStore.getState().nodes[1]?.result).toEqual(main)
    } finally {
      useGenerationCanvasStore.setState({ nodes: current.nodes, selectedNodeIds: current.selectedNodeIds })
      session.dispose()
    }
  })

  it('resolves canvas version IDs to library asset IDs and reports unhosted versions honestly', async () => {
    const session = createProjectSessionTestHarness()
    await session.open('project-1')
    const deps = runtime()
    const importedAsset: DesktopAssetDto = {
      ...videoAsset, id: 'asset-imported-1', name: 'ref.png',
      data: { mediaType: 'image', contentType: 'image/png', url: 'nomi-local://project-1/assets/ref.png' },
    }
    const stagingAsset: DesktopAssetDto = {
      ...videoAsset, id: 'asset-staging-1', name: 'staging.png',
      data: { mediaType: 'image', contentType: 'image/png', url: 'nomi-local://project-1/assets/staging.png' },
    }
    const trimAsset: DesktopAssetDto = {
      ...videoAsset, id: 'asset-trim-1', name: 'trim.mp4',
      data: { mediaType: 'video', contentType: 'video/mp4', url: 'nomi-local://project-1/assets/trim.mp4' },
    }
    const panoAsset: DesktopAssetDto = {
      ...videoAsset, id: 'asset-pano-1', name: 'pano.png',
      data: { mediaType: 'image', contentType: 'image/png', url: 'nomi-local://project-1/assets/pano.png' },
    }
    deps.listProjectAssets = vi.fn(async () => [importedAsset, stagingAsset, trimAsset, panoAsset])
    useGenerationCanvasStore.setState({ nodes: [
      {
        id: 'gen-v2-image-1', kind: 'image', title: '参考图', position: { x: 0, y: 0 },
        result: { id: 'asset-gen-v2-image-1-asset-imported-1', type: 'image', assetId: 'asset-imported-1', url: 'nomi-local://project-1/assets/ref.png', createdAt: 1 },
        history: [{ id: 'staging-shot-gen-v2-image-1-100', type: 'image', assetRefId: 'asset-staging-1', createdAt: 1 }],
      },
      {
        id: 'gen-v2-video-1', kind: 'video', title: '裁剪视频', position: { x: 1, y: 0 },
        result: { id: 'video-trim-200', type: 'video', url: 'nomi-local://project-1/assets/trim.mp4', createdAt: 2 },
        history: [{ id: 'panorama-asset-300', type: 'image', assetId: 'asset-pano-1', createdAt: 3 }],
      },
      {
        id: 'gen-v2-image-unhosted', kind: 'image', title: '未落库版本', position: { x: 2, y: 0 },
        result: { id: 'remote-result-400', type: 'image', url: 'https://example.com/temp.png', createdAt: 4 },
      },
    ] })
    try {
      const result = await resolveCanvasAssetIdsOp({
        projectId: 'project-1',
        ids: [
          'asset-gen-v2-image-1-asset-imported-1',
          'staging-shot-gen-v2-image-1-100',
          'video-trim-200',
          'gen-v2-video-1:panorama-asset-300',
          'remote-result-400',
          'gen-v2-image-1',
          'does-not-exist',
        ],
      }, deps)
      expect(result).toEqual({
        resolved: {
          'asset-gen-v2-image-1-asset-imported-1': 'asset-imported-1',
          'staging-shot-gen-v2-image-1-100': 'asset-staging-1',
          'video-trim-200': 'asset-trim-1',
          'gen-v2-video-1:panorama-asset-300': 'asset-pano-1',
        },
        unhosted: ['remote-result-400'],
      })
      const unhostedMsg = await applyMediaToolCall('get_media', { projectId: 'project-1', assetId: 'remote-result-400' }, deps).catch((error: Error) => error.message)
      expect(unhostedMsg).toContain('remote-result-400 is a version of canvas shot gen-v2-image-unhosted "未落库版本"')
      expect(unhostedMsg).toContain('no library asset')
      expect(unhostedMsg).toContain('sourceId')
    } finally {
      useGenerationCanvasStore.setState({ nodes: [] })
      session.dispose()
    }
  })

  // 2026-09-06 根因回归：素材库按 projectId 寻址，跟 GUI 打开哪个项目无关。只认显式 projectId
  // （lease 或动作起点签发的项目）——旧代码只读 GUI，外部宿主查不到自己刚建的项目的素材。
  it('addresses the media library by the verified lease project, not by what the GUI has open', async () => {
    await expect(applyMediaToolCall('search_media', { projectId: 'project-1' }, runtime()))
      .resolves.toMatchObject({ operation: 'search_media', total: 2 })
    await expect(applyMediaToolCall('get_media', { assetId: 'stable-video-id', projectId: 'project-1' }, runtime()))
      .resolves.toMatchObject({ operation: 'get_media', media: { id: 'stable-video-id' } })
  })
})

it('keeps the entire waveform deadline strictly inside the model read budget', () => {
  expect(WAVEFORM_READ_TIMEOUT_MS).toBeGreaterThan(0)
  expect(WAVEFORM_READ_TIMEOUT_MS).toBeLessThanOrEqual(26_000)
  expect(WAVEFORM_READ_TIMEOUT_MS).toBeLessThan(MODEL_TOOL_READ_TIMEOUT_MS_VALUE)
})
