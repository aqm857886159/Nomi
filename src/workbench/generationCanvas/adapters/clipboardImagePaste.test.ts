import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator, withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { CanvasReadSurfaceBridge } from '../../../../electron/shared/surfacePortBinding'
import * as assetUploadApi from '../../api/assetUploadApi'
import i18n from '../../../i18n'
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'
import { retryLocalAssetImport } from './assetImportAdapter'
import {
  extractClipboardMediaFiles,
  extractClipboardMediaUrl,
  pasteClipboardMediaToGenerationCanvas,
} from './clipboardImagePaste'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'

function currentProject(): ProjectExecutionContext {
  return withProjectAction((context) => context, () => { throw new Error('no project open') })
}

function mediaFile(name: string, type: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type, lastModified: 1 })
}

function imageFile(name = 'clip.png'): File {
  return mediaFile(name, 'image/png')
}

function videoFile(name = 'clip.mp4'): File {
  return mediaFile(name, 'video/mp4')
}

function fakeClipboardData(input: {
  files?: File[]
  items?: Array<{ kind: string; type: string; getAsFile: () => File | null }>
  html?: string
  plain?: string
  uriList?: string
}): DataTransfer {
  return {
    files: input.files || [],
    items: input.items || [],
    getData: (type: string) => {
      if (type === 'text/html') return input.html || ''
      if (type === 'text/plain') return input.plain || ''
      if (type === 'text/uri-list') return input.uriList || ''
      return ''
    },
  } as unknown as DataTransfer
}

function uploadResult(url: string, contentType?: string) {
  return {
    id: 'asset-1',
    name: 'asset',
    userId: 'local',
    createdAt: '',
    updatedAt: '',
    data: { url, ...(contentType ? { contentType } : {}) },
  }
}

describe('clipboardImagePaste', () => {
  let coordinator: ReturnType<typeof createProjectCanvasReadSurfaceCoordinator>
  let unregister: () => void
  async function switchProject(projectId: string) {
    const epoch = coordinator.beginHydration()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    await epoch.commitCanvasRead(projectId)
  }
  afterEach(() => { unregister?.(); vi.restoreAllMocks() })
  beforeEach(async () => {
    coordinator = createProjectCanvasReadSurfaceCoordinator({
      createSurfaceInstanceId: () => 'clipboard-window',
      getSurfaceBridge: () => ({
        suspend: async () => ({ suspension: {} }), release: async () => ({ released: true }),
        commitCanvasRead: async ({ projectId }: { projectId: string }) => ({ binding: { binding: {
          projectId, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1,
        } } }),
      } as unknown as CanvasReadSurfaceBridge),
    })
    unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    await switchProject('project-a')
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
  })

  it('cancels data URL conversion without recapturing the replacement project or using an external fallback', async () => {
    const uploadFile = vi.fn(async () => uploadResult('nomi-local://asset/project-a/clip.png'))
    const pending = pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ plain: 'data:image/png;base64,eA==' }), basePosition: { x: 0, y: 0 },
      importOptions: { capacity: null, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null, uploadFile },
    })
    await switchProject('project-b')
    expect(await pending).toMatchObject({ handled: true, importedCount: 0, failedCount: 0, usedExternalUrl: false })
    expect(uploadFile).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })

  it('cancels a remote clipboard completion without fetching fallback media or updating the replacement project', async () => {
    let finish!: () => void
    const wait = new Promise<void>(resolve => { finish = resolve })
    const fetchMedia = vi.fn<typeof fetch>()
    const pending = pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ plain: 'https://example.com/clip.png' }), basePosition: { x: 0, y: 0 }, fetchMedia,
      importRemoteUrl: async () => { await wait; throw new Error('host failed') },
    })
    await switchProject('project-b')
    finish()
    expect(await pending).toMatchObject({ handled: true, importedCount: 0, failedCount: 0 })
    expect(fetchMedia).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })

  it('passes the originating binding and assertion to the remote importer', async () => {
    const remote = vi.spyOn(assetUploadApi, 'importWorkbenchRemoteAssetUrl').mockResolvedValue(uploadResult('nomi-local://asset/project-a/clip.png'))
    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ plain: 'https://example.com/clip.png' }), basePosition: { x: 0, y: 0 },
    })
    expect(result.importedCount).toBe(1)
    expect(remote).toHaveBeenCalledWith('https://example.com/clip.png', 'clip.png', expect.objectContaining({
      projectBinding: coordinator.getCurrentBinding()?.binding, assertCurrent: expect.any(Function),
    }))
  })

  it('extracts image and video files from clipboard files and items without duplicates', () => {
    const file = imageFile()
    const video = videoFile()
    const data = fakeClipboardData({
      files: [file, video],
      items: [
        { kind: 'file', type: 'image/png', getAsFile: () => file },
        { kind: 'file', type: 'video/mp4', getAsFile: () => video },
        { kind: 'file', type: 'text/plain', getAsFile: () => null },
      ],
    })

    expect(extractClipboardMediaFiles(data)).toEqual([file, video])
  })

  it('extracts image urls from html before falling back to plain text', () => {
    const data = fakeClipboardData({
      html: '<div><img alt="x" src="https://cdn.example.com/render?id=1&amp;w=640"></div>',
      plain: 'https://example.com/page',
    })

    expect(extractClipboardMediaUrl(data)).toMatchObject({
      url: 'https://cdn.example.com/render?id=1&w=640',
      kind: 'image',
      trustAsMedia: true,
      source: 'html',
    })
  })

  it('ignores relative html image urls that cannot be resolved outside the source page', () => {
    const data = fakeClipboardData({ html: '<img src="/relative/image.png">' })

    expect(extractClipboardMediaUrl(data)).toBeNull()
  })

  it('imports a local clipboard image file through the existing local asset pipeline', async () => {
    const uploadFile = vi.fn(async () => uploadResult('nomi-local://asset/project/clip.png'))
    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ files: [imageFile('clip.png')] }),
      basePosition: { x: 80, y: 120 },
      categoryId: 'shots',
      importOptions: {
        createObjectUrl: () => 'blob:preview',
        revokeObjectUrl: vi.fn(),
        readImageDimensions: async () => ({ width: 320, height: 180 }),
        uploadFile,
        recoverFile: async () => null,
      },
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(result.handled).toBe(true)
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(node.position).toEqual({ x: 80, y: 120 })
    expect(node.result?.url).toBe('nomi-local://asset/project/clip.png')
  })

  it('imports a local clipboard video file through the existing local asset pipeline', async () => {
    const uploadFile = vi.fn(async () => uploadResult('nomi-local://asset/project/clip.mp4', 'video/mp4'))
    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ files: [videoFile('clip.mp4')] }),
      basePosition: { x: 96, y: 144 },
      categoryId: 'shots',
      importOptions: {
        uploadFile,
        recoverFile: async () => null,
        readVideoMetadata: async () => ({ durationSeconds: 4.25 }),
      },
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(result.handled).toBe(true)
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(node.position).toEqual({ x: 96, y: 144 })
    expect(node.result).toMatchObject({
      type: 'video',
      url: 'nomi-local://asset/project/clip.mp4',
    })
    expect(node.meta).toMatchObject({ videoDuration: 4.25 })
  })

  it('places multiple pasted media files in a grid starting at the paste position', async () => {
    const uploadFile = vi.fn(async (file: File) => uploadResult(`nomi-local://asset/project/${file.name}`, file.type))
    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({
        files: [imageFile('a.png'), imageFile('b.png'), imageFile('c.png')],
      }),
      basePosition: { x: 100, y: 200 },
      categoryId: 'shots',
      importOptions: {
        createObjectUrl: () => 'blob:preview',
        revokeObjectUrl: vi.fn(),
        readImageDimensions: async () => ({ width: 320, height: 180 }),
        uploadFile,
        recoverFile: async () => null,
      },
    })

    const positions = useGenerationCanvasStore.getState().nodes.map((node) => node.position)
    expect(result.importedCount).toBe(3)
    expect(positions[0]).toEqual({ x: 100, y: 200 })
    expect(positions[1]?.x).toBeGreaterThan(positions[0]!.x)
    expect(positions[1]?.y).toBe(positions[0]!.y)
    expect(positions[2]?.x).toBe(positions[0]!.x)
    expect(positions[2]?.y).toBeGreaterThan(positions[0]!.y)
    // 粘贴一批和拖入一批一样：进来的整批选中，抓一张就能一起挪。
    const state = useGenerationCanvasStore.getState()
    expect(state.selectedNodeIds).toEqual(state.nodes.map((node) => node.id))
    expect(state.selectedNodeIds).toHaveLength(3)
  })

  it('extracts video urls from html video and source tags', () => {
    const videoData = fakeClipboardData({ html: '<video src="https://cdn.example.com/movie.mp4"></video>' })
    const sourceData = fakeClipboardData({
      html: '<video><source src="https://cdn.example.com/movie.webm" type="video/webm"></video>',
    })

    expect(extractClipboardMediaUrl(videoData)).toMatchObject({
      url: 'https://cdn.example.com/movie.mp4',
      kind: 'video',
      trustAsMedia: true,
      source: 'html',
    })
    expect(extractClipboardMediaUrl(sourceData)).toMatchObject({
      url: 'https://cdn.example.com/movie.webm',
      kind: 'video',
      trustAsMedia: true,
      source: 'html',
    })
  })

  it('extracts direct video urls from plain text', () => {
    const data = fakeClipboardData({ plain: 'https://cdn.example.com/movie.mp4' })

    expect(extractClipboardMediaUrl(data)).toMatchObject({
      url: 'https://cdn.example.com/movie.mp4',
      kind: 'video',
      trustAsMedia: true,
      source: 'plain',
    })
  })

  it('downloads a pasted web image url and imports it as a local asset when possible', async () => {
    const uploadFile = vi.fn(async (_file: File) => uploadResult('nomi-local://asset/project/web.webp'))
    const fetchMedia = vi.fn(async () => new Response(new Blob([new Uint8Array([1])], { type: 'image/webp' }), {
      status: 200,
      headers: { 'content-type': 'image/webp' },
    }))

    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ html: '<img src="https://cdn.example.com/web.webp">' }),
      basePosition: { x: 12, y: 16 },
      categoryId: 'shots',
      fetchMedia,
      importOptions: {
        createObjectUrl: () => 'blob:preview',
        revokeObjectUrl: vi.fn(),
        readImageDimensions: async () => ({ width: 512, height: 512 }),
        uploadFile,
        recoverFile: async () => null,
      },
    })

    expect(result.handled).toBe(true)
    expect(result.usedExternalUrl).toBe(false)
    expect(fetchMedia).toHaveBeenCalledWith('https://cdn.example.com/web.webp')
    expect(uploadFile.mock.calls[0][0]).toMatchObject({ name: 'web.webp', type: 'image/webp' })
    expect(useGenerationCanvasStore.getState().nodes[0].result?.url).toBe('nomi-local://asset/project/web.webp')
  })

  it('uses the desktop remote asset importer for pasted web image urls before renderer fetch', async () => {
    const fetchMedia = vi.fn()
    const importRemoteUrl = vi.fn(async () => uploadResult('nomi-local://asset/project/remote.png'))

    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ plain: 'https://cdn.example.com/remote.png' }),
      basePosition: { x: 20, y: 30 },
      categoryId: 'shots',
      fetchMedia,
      importRemoteUrl,
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(result.handled).toBe(true)
    expect(result.usedExternalUrl).toBe(false)
    expect(importRemoteUrl).toHaveBeenCalledWith('https://cdn.example.com/remote.png', 'remote.png')
    expect(fetchMedia).not.toHaveBeenCalled()
    expect(node.result).toMatchObject({
      type: 'image',
      url: 'nomi-local://asset/project/remote.png',
      providerUrl: 'https://cdn.example.com/remote.png',
    })
  })

  it('uses the desktop remote asset importer for pasted web video urls before renderer fetch', async () => {
    const fetchMedia = vi.fn()
    const importRemoteUrl = vi.fn(async () => uploadResult('nomi-local://asset/project/movie.mp4', 'video/mp4'))

    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ html: '<video src="https://cdn.example.com/movie.mp4"></video>' }),
      basePosition: { x: 40, y: 56 },
      categoryId: 'shots',
      fetchMedia,
      importRemoteUrl,
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(result.handled).toBe(true)
    expect(result.usedExternalUrl).toBe(false)
    expect(importRemoteUrl).toHaveBeenCalledWith('https://cdn.example.com/movie.mp4', 'movie.mp4')
    expect(fetchMedia).not.toHaveBeenCalled()
    expect(node.result).toMatchObject({
      type: 'video',
      url: 'nomi-local://asset/project/movie.mp4',
      providerUrl: 'https://cdn.example.com/movie.mp4',
    })
  })

  it('puts a pasted URL failure on the card and retries the original URL once', async () => {
    const errors = [
      ['no-disk-space', 'assetLibrary.importFreeProjectDiskThenRetry'],
      ['project-not-writable', 'assetLibrary.importProjectNotWritable'],
      ['source-unreadable', 'assetLibrary.importSourceUnreadable'],
      ['media-write-failed', 'assetLibrary.importWriteFailed'],
      ['unsupported-kind', 'generationCommon.clipboard.webPageIsNotMedia'],
    ] as const
    for (const [reason, key] of errors) {
      useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
      const fetchMedia = vi.fn()
      const importRemoteUrl = vi.fn()
        .mockRejectedValueOnce(new AssetImportError({ code: 'capability_execution_failed', reason }))
        .mockResolvedValueOnce(uploadResult('nomi-local://asset/project-a/picture.png', 'image/png'))
      const result = await pasteClipboardMediaToGenerationCanvas({
        projectContext: currentProject(),
        clipboardData: fakeClipboardData({ plain: 'https://cdn.example.com/picture.png' }),
        basePosition: { x: 12, y: 16 }, fetchMedia, importRemoteUrl,
      })
      expect(result).toMatchObject({ importedCount: 0, failedCount: 1 })
      const card = useGenerationCanvasStore.getState().nodes[0]!
      expect(card.error, reason).toContain(`NOMI_ERR::local-processing::`)
      expect(card.error).toContain(i18n.t(key))
      expect(card.error).not.toContain(reason)
      expect(fetchMedia).not.toHaveBeenCalled()
      const retries = await Promise.all([retryLocalAssetImport(card.id), retryLocalAssetImport(card.id)])
      expect(retries).toEqual([true, false])
      expect(importRemoteUrl).toHaveBeenCalledTimes(2)
      expect(useGenerationCanvasStore.getState().nodes).toMatchObject([{ id: card.id, status: 'success' }])
    }

    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    const uploadFile = vi.fn()
    const response = new Response('<html><title>Example</title></html>', { headers: { 'Content-Type': 'text/html' } })
    const page = await pasteClipboardMediaToGenerationCanvas({
      projectContext: currentProject(),
      clipboardData: fakeClipboardData({ html: '<img src="https://cdn.example.com/login.png">' }),
      basePosition: { x: 12, y: 16 }, fetchMedia: vi.fn(async () => response), importRemoteUrl: vi.fn(async () => null),
      importOptions: { uploadFile },
    })
    expect(page).toMatchObject({ importedCount: 0, failedCount: 1 })
    expect(useGenerationCanvasStore.getState().nodes[0]?.error).toContain(i18n.t('generationCommon.clipboard.webPageIsNotMedia'))
    expect(uploadFile).not.toHaveBeenCalled()
  })

  it('keeps a failed image node when trusted web image download is blocked', async () => {
    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ html: '<img src="https://cdn.example.com/protected-image">' }),
      basePosition: { x: 12, y: 16 },
      categoryId: 'shots',
      fetchMedia: vi.fn(async () => {
        throw new Error('blocked')
      }),
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(result.handled).toBe(true)
    expect(result.failedCount).toBe(1)
    expect(result.usedExternalUrl).toBe(false)
    expect(node).toMatchObject({
      position: { x: 12, y: 16 },
      status: 'error',
      error: expect.stringContaining(i18n.t('generationCommon.clipboard.webMediaDownloadFailed')),
      meta: {
        source: 'clipboard-url',
        sourceUrl: 'https://cdn.example.com/protected-image',
        uploadStatus: 'failed',
      },
    })
    expect(node.result).toBeUndefined()
  })

  it('keeps a failed video node when trusted web video download is blocked', async () => {
    const result = await pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ html: '<video src="https://cdn.example.com/protected-video"></video>' }),
      basePosition: { x: 18, y: 24 },
      categoryId: 'shots',
      fetchMedia: vi.fn(async () => {
        throw new Error('blocked')
      }),
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(result.handled).toBe(true)
    expect(result.failedCount).toBe(1)
    expect(result.usedExternalUrl).toBe(false)
    expect(node).toMatchObject({
      position: { x: 18, y: 24 },
      status: 'error',
      error: expect.stringContaining(i18n.t('generationCommon.clipboard.webMediaDownloadFailed')),
      meta: {
        source: 'clipboard-url',
        sourceUrl: 'https://cdn.example.com/protected-video',
        uploadStatus: 'failed',
      },
    })
    expect(node.result).toBeUndefined()
  })

  it('creates a running placeholder node before a remote image download finishes', async () => {
    // 用 ref 容器而不是 let：TS 的控制流分析看不见 Promise executor 里的赋值，
    // 会把 let 收窄回 null，导致下面的调用点报「不可调用」。属性赋值不受收窄影响。
    const importLatch: { resolve: ((asset: ReturnType<typeof uploadResult>) => void) | null } = { resolve: null }
    const importRemoteUrl = vi.fn(() => new Promise<ReturnType<typeof uploadResult>>((resolve) => {
      importLatch.resolve = resolve
    }))
    const promise = pasteClipboardMediaToGenerationCanvas({ projectContext: currentProject(),
      clipboardData: fakeClipboardData({ plain: 'https://cdn.example.com/pending.png' }),
      basePosition: { x: 220, y: 260 },
      categoryId: 'shots',
      importRemoteUrl,
    })

    await vi.waitFor(() => {
      expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    })

    const pendingNode = useGenerationCanvasStore.getState().nodes[0]
    expect(pendingNode).toMatchObject({
      position: { x: 220, y: 260 },
      status: 'running',
      progress: {
        report: { phase: 'clipboard-import', message: '下载中' },
      },
      meta: {
        source: 'clipboard-url',
        sourceUrl: 'https://cdn.example.com/pending.png',
        uploadStatus: 'uploading',
      },
    })
    expect(pendingNode.result).toBeUndefined()

    importLatch.resolve?.(uploadResult('nomi-local://asset/project/pending.png', 'image/png'))
    const result = await promise
    const doneNode = useGenerationCanvasStore.getState().nodes[0]
    expect(result.importedCount).toBe(1)
    expect(doneNode).toMatchObject({
      status: 'success',
      progress: undefined,
      result: {
        type: 'image',
        url: 'nomi-local://asset/project/pending.png',
        providerUrl: 'https://cdn.example.com/pending.png',
      },
    })
  })
})
