import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPendingRetryImports, hasRetainedLocalAssetImport, importLocalMediaFilesToGenerationCanvas, retryLocalAssetImport, restoreInterruptedLocalImports } from './assetImportAdapter'
import { throughDisk } from '../store/testSupport/canvasEventDisk'
import { normalizeStoreSnapshot } from '../store/canvasSnapshotNormalizer'
import { classifyUploadFiles } from '../../assets/uploadClassification'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { clearHistory as __resetGenerationCanvasHistoryForTests } from '../events/canvasPatchHistory'
import { recoverImportedWorkbenchLocalAssetFile, type WorkbenchAssetDto, type UploadWorkbenchAssetMeta } from '../../api/assetUploadApi'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator, withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { CanvasReadSurfaceBridge } from '../../../../electron/shared/surfacePortBinding'
import * as capacitySnapshot from '../../assets/storageCapacitySnapshot'
import { diskFootprintMultiplier, IMPORT_DISK_RESERVE_BYTES } from '../../../../electron/shared/contracts/mediaImportPolicy'
import { NODE_RENDER_SAFETY } from '../../../../electron/shared/canvas/canvasNodeLayout'
import { AssetImportError } from '../../../../electron/shared/contracts/assetImportResult'

function currentProject(): ProjectExecutionContext {
  return withProjectAction((context) => context, () => { throw new Error('no project open') })
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes }); return { promise, resolve } }
const asset = { id: 'asset-1', name: 'image', userId: 'local', createdAt: '', updatedAt: '', data: { url: 'nomi-local://asset/project-a/image.png' } }
const makeCoordinator = () => createProjectCanvasReadSurfaceCoordinator({
  createSurfaceInstanceId: () => 'window',
  getSurfaceBridge: () => ({
    suspend: async () => ({ suspension: {} }), release: async () => ({ released: true }),
    commitCanvasRead: async ({ projectId }: { projectId: string }) => ({ binding: { binding: {
      projectId, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1,
    } } }),
  } as unknown as CanvasReadSurfaceBridge),
})
let coordinator: ReturnType<typeof makeCoordinator>
let unregister: () => void
async function switchProject(projectId: string) {
  const epoch = coordinator.beginHydration()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  await epoch.commitCanvasRead(projectId)
}
afterEach(() => { unregister?.(); clearPendingRetryImports(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function makeImageFile(name = 'image.png', size = 1024): File {
  return new File([new Uint8Array(size)], name, {
    type: 'image/png',
    lastModified: 1,
  })
}

function makeVideoFile(name = 'clip.mp4', size = 4096): File {
  return new File([new Uint8Array(size)], name, {
    type: 'video/mp4',
    lastModified: 1,
  })
}

describe('importLocalMediaFilesToGenerationCanvas', () => {
  beforeEach(async () => {
    coordinator = makeCoordinator(); unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    await switchProject('project-a')
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
  })

  it.each(['capacity', 'dimensions'])('rejects a project switch during %s before creating or uploading a node', async (stage) => {
    const wait = deferred<null>()
    const dimension = vi.fn(async () => stage === 'dimensions' ? wait.promise : null)
    const capacity = vi.spyOn(capacitySnapshot, 'readStorageCapacitySnapshot').mockImplementation(async () => stage === 'capacity' ? wait.promise : null)
    const uploadFile = vi.fn(async () => asset)
    const pending = importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: dimension, uploadFile,
    })
    await vi.waitFor(() => expect(stage === 'capacity' ? capacity : dimension).toHaveBeenCalled())
    await switchProject('project-b')
    wait.resolve(null); expect(await pending).toMatchObject({ cancelled: true, created: [], failedCount: 0 })
    expect(uploadFile).not.toHaveBeenCalled(); expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })

  it.each(['upload', 'duration'])('permanently cancels %s completion across A → B → A', async (stage) => {
    const wait = deferred<null>()
    const uploadFile = vi.fn(async () => { if (stage === 'upload') await wait.promise; return asset })
    // 第一次是摆之前读本地文件（读不出），第二次才是存好以后那次。
    const duration = vi.fn(async () => { await wait.promise; return { durationSeconds: 3 } }).mockResolvedValueOnce({ durationSeconds: null as unknown as number })
    const recoverFile = vi.fn(async () => null)
    const pending = importLocalMediaFilesToGenerationCanvas([makeVideoFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, uploadFile, recoverFile, readVideoMetadata: duration,
    })
    await vi.waitFor(() => stage === 'upload' ? expect(uploadFile).toHaveBeenCalled() : expect(duration).toHaveBeenCalledTimes(2))
    const oldNode = useGenerationCanvasStore.getState().nodes[0]
    await switchProject('project-b'); expect(useGenerationCanvasStore.getState().nodes).toEqual([])
    await switchProject('project-a')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [oldNode], edges: [], selectedNodeIds: [], groups: [] })
    wait.resolve(null); expect(await pending).toMatchObject({ cancelled: true, created: [], failedCount: 0 })
    expect(recoverFile).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes[0].result).toBeUndefined()
  })

  it('handles a pending preparation rejection after project cancellation without leaking a rejection', async () => {
    let rejectDimensions!: (error: Error) => void
    const dimensions = new Promise<null>((_, reject) => { rejectDimensions = reject })
    const readImageDimensions = vi.fn(() => dimensions)
    const pending = importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(),
      readImageDimensions,
    })
    // 读尺寸排在并发闸后面：等它真的开始了再换项目，才是「进行中的那一个后来才报错」。
    await vi.waitFor(() => expect(readImageDimensions).toHaveBeenCalled())
    await switchProject('project-b')
    rejectDimensions(new Error('decoder cancelled'))
    await expect(pending).resolves.toMatchObject({ cancelled: true, created: [], failedCount: 0 })
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })

  it('keeps failed retries attached to the original project lifetime', async () => {
    await importLocalMediaFilesToGenerationCanvas([makeVideoFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, uploadFile: async () => { throw new Error('disk failed') }, recoverFile: async () => null,
    })
    const oldNode = useGenerationCanvasStore.getState().nodes[0]
    await switchProject('project-b'); await switchProject('project-a')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [oldNode], edges: [], selectedNodeIds: [], groups: [] })
    await expect(retryLocalAssetImport(oldNode.id)).resolves.toBe(false)
    expect(useGenerationCanvasStore.getState().nodes[0]).toEqual(oldNode)
  })

  it.each(['capability_cancelled', 'project_binding_stale'] as const)('does not recover or use a data URL for main-process %s', async (code) => {
    const recoverFile = vi.fn(async () => null)
    const failure = new AssetImportError({ code, reason: 'import-failed' })
    await expect(importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
      uploadFile: async () => { throw failure }, recoverFile,
    })).resolves.toMatchObject({ cancelled: true, created: [], failedCount: 0 })
    expect(recoverFile).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes[0].result).toBeUndefined()
  })

  it('never treats a rejected PNG as a stored data URL, even for a tiny file', async () => {
    const recoverFile = vi.fn(async () => null)
    const result = await importLocalMediaFilesToGenerationCanvas([makeImageFile('incomplete.png', 24)], {
      projectContext: currentProject(), basePosition: { x: 0, y: 0 }, capacity: null,
      createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
      uploadFile: async () => { throw new AssetImportError({ code: 'capability_execution_failed', reason: 'decode-failed' }) },
      recoverFile,
    })
    expect(result).toMatchObject({
      created: [], succeededNodeIds: [], failedCount: 0,
      rejected: [{ fileName: 'incomplete.png', rejection: { reason: 'decode-failed' } }],
    })
    expect(recoverFile).not.toHaveBeenCalled()
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes).toHaveLength(1)
    expect(nodes[0]).toMatchObject({ status: 'error', meta: { uploadStatus: 'failed', retryableImport: true } })
    expect(nodes[0]?.result?.url).toBeFalsy()
    expect(nodes[0]?.history ?? []).toHaveLength(0)
    expect(result.decodeNotice?.isValid()).toBe(true)
    useGenerationCanvasStore.getState().undo()
    expect(result.decodeNotice?.isValid()).toBe(false)
  })

  it('ends a retried copy when the decoder can finally report a damaged PNG', async () => {
    await importLocalMediaFilesToGenerationCanvas([makeImageFile('broken.png', 600 * 1024)], {
      projectContext: currentProject(), basePosition: { x: 0, y: 0 }, capacity: null,
      createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
      uploadFile: async () => { throw new Error('copy failed') }, recoverFile: async () => null,
    })
    const [node] = useGenerationCanvasStore.getState().nodes
    expect(node.meta?.retryableImport).toBe(true)
    const importNativeFile = async () => ({ ok: false, failure: { code: 'capability_execution_failed', reason: 'decode-failed' } })
    vi.stubGlobal('window', { nomiDesktop: { assets: { importNativeFile } } })
    await expect(retryLocalAssetImport(node.id)).resolves.toBe(false)
    const [settled] = useGenerationCanvasStore.getState().nodes
    expect(settled).toMatchObject({ id: node.id, status: 'error', meta: { uploadStatus: 'failed', retryableImport: true } })
    expect(settled.error).toContain('broken.png')
  })

  it('打不开的手机照片点名、不留空卡，好的照样进来，也不叠在一起', async () => {
    const photo = (name: string) => new File([new Uint8Array(8)], name, { type: 'image/heic', lastModified: 1 })
    const stored = { ...asset, data: { ...asset.data, width: 3024, height: 4032 } }
    const result = await importLocalMediaFilesToGenerationCanvas(['IMG_1.HEIC', 'IMG_2.HEIC', 'IMG_3.HEIC', 'IMG_4.HEIC', 'IMG_5.HEIC'].map(photo), {
      projectContext: currentProject(), basePosition: { x: 0, y: 0 }, capacity: null,
      createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null, recoverFile: async () => null,
      uploadFile: async (file) => {
        if (file.name === 'IMG_2.HEIC') throw new AssetImportError({ code: 'capability_execution_failed', reason: 'unreadable-photo' })
        return stored
      },
    })
    expect(result).toMatchObject({ failedCount: 0, rejected: [{ fileName: 'IMG_2.HEIC', rejection: { reason: 'unreadable-photo' } }] })
    const { nodes } = useGenerationCanvasStore.getState()
    expect(nodes.map((node) => node.title)).toEqual(['IMG_1.HEIC', 'IMG_3.HEIC', 'IMG_4.HEIC', 'IMG_5.HEIC'])
    expect(result.succeededNodeIds).toEqual(nodes.map((node) => node.id))
    const [first, , below] = nodes
    expect(below!.position.x).toBe(first!.position.x)
    expect(below!.position.y - first!.position.y).toBeGreaterThan(453 + NODE_RENDER_SAFETY)
  })

  it('does not publish receipt recovery after project replacement', async () => {
    const wait = deferred<null>()
    const recoverFile = vi.fn(() => wait.promise)
    const pending = importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
      uploadFile: async () => { throw new Error('disk failed') }, recoverFile,
    })
    await vi.waitFor(() => expect(recoverFile).toHaveBeenCalled())
    await switchProject('project-b')
    wait.resolve(null)
    expect(await pending).toMatchObject({ cancelled: true, created: [], failedCount: 0 })
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })

  it.each(['bytes', 'native'])('passes the original full binding through the actual %s importer', async (transport) => {
    const importFile = vi.fn(async (_request: unknown) => ({ ok: true, asset }))
    const importNativeFile = vi.fn(async (_file: File, _request: unknown) => transport === 'native' ? { ok: true, asset } : null)
    vi.stubGlobal('window', { nomiDesktop: { assets: { importFile, importNativeFile } } })
    await importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
    })
    const request = transport === 'native' ? importNativeFile.mock.calls[0][1] : importFile.mock.calls[0][0]
    expect(request).toMatchObject({ projectId: 'project-a', projectBinding: {
      projectId: 'project-a', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1,
    } })
    if (transport === 'native') expect(importFile).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes[0].result?.url).toBe(asset.data.url)
  })

  it('拖入锚点按真实卡面尺寸换算：竖图的可见卡面中心压在松手点（负坐标同样成立）', async () => {
    const cursor = { x: -500, y: -300 }
    await importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: cursor,
      anchor: { xRatio: 0.5, yRatio: 0.5 },
      exactPosition: true,
      capacity: null,
      createObjectUrl: () => 'blob:portrait',
      revokeObjectUrl: vi.fn(),
      readImageDimensions: async () => ({ width: 1080, height: 1920 }),
      uploadFile: async () => ({ id: 'asset-p', name: 'p', userId: 'local', createdAt: '', updatedAt: '', data: { url: 'nomi-local://asset/project-1/p.png' } }),
      recoverFile: async () => null,
    })
    const node = useGenerationCanvasStore.getState().nodes[0]
    const width = node.size?.width ?? 0
    const height = Number(node.meta?.previewHeight)
    expect(height).toBeGreaterThan(width)
    expect(node.position.x + width / 2).toBeCloseTo(cursor.x, 0)
    expect(node.position.y + height / 2).toBeCloseTo(cursor.y, 0)
  })

  it('does not persist a data URL before the local asset import finishes', async () => {
    let resolveUpload: ((asset: WorkbenchAssetDto) => void) | null = null
    const uploadFile = vi.fn(() => new Promise<WorkbenchAssetDto>((resolve) => {
      resolveUpload = resolve
    }))
    const promise = importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: { x: 10, y: 20 },
      createObjectUrl: () => 'blob:preview',
      revokeObjectUrl: vi.fn(),
      readImageDimensions: async () => ({ width: 100, height: 100 }),
      uploadFile,
      recoverFile: async () => null,
    })

    await vi.waitFor(() => {
      expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
      expect(uploadFile).toHaveBeenCalledTimes(1)
    })

    const uploadingNode = useGenerationCanvasStore.getState().nodes[0]
    expect(uploadingNode.result?.url).toBeUndefined()
    expect(uploadingNode.history).toEqual([])
    expect(uploadingNode.meta?.uploadStatus).toBe('uploading')

    resolveUpload!({
      id: 'asset-1',
      name: 'image',
      userId: 'local',
      createdAt: '',
      updatedAt: '',
      data: { url: 'nomi-local://asset/project-1/image.png' },
    })
    await promise

    const uploadedNode = useGenerationCanvasStore.getState().nodes[0]
    expect(uploadedNode.result?.url).toBe('nomi-local://asset/project-1/image.png')
    expect(uploadedNode.result?.url?.startsWith('data:')).toBe(false)
  })

  it('imports a video file as a video asset node and records real duration', async () => {
    const uploadFile = vi.fn(async () => ({
      id: 'asset-v',
      name: 'clip',
      userId: 'local',
      createdAt: '',
      updatedAt: '',
      data: { url: 'nomi-local://asset/project-1/clip.mp4' },
    }))
    await importLocalMediaFilesToGenerationCanvas([makeVideoFile()], { projectContext: currentProject(),
      basePosition: { x: 10, y: 20 },
      createObjectUrl: () => 'blob:preview',
      revokeObjectUrl: vi.fn(),
      readImageDimensions: async () => null,
      readVideoMetadata: async () => ({ durationSeconds: 12.5 }),
      uploadFile,
      recoverFile: async () => null,
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(node.result?.type).toBe('video')
    expect(node.result?.url).toBe('nomi-local://asset/project-1/clip.mp4')
    expect(node.meta?.videoDuration).toBe(12.5)
  })

  it('keeps a failed video import retryable instead of losing the source file', async () => {
    const uploadFile = vi.fn(async () => { throw new Error('copy failed') })
    const result = await importLocalMediaFilesToGenerationCanvas([makeVideoFile()], { projectContext: currentProject(),
      basePosition: { x: 10, y: 20 },
      uploadFile,
      recoverFile: async () => null,
      readVideoMetadata: async () => null,
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(result.failedCount).toBe(1)
    expect(node.status).toBe('error')
    expect(node.error).toContain('没导进来')
    expect(node.error).toContain('clip.mp4')
    expect(node.meta?.retryableImport).toBe(true)
  })
})

// 2026-10-09 对抗评审 B1（复审）：导入结果要说清**每个节点**成没成——上传失败（节点留成 error）的不许被当成「导入好了」去接线。
describe('importLocalMediaFilesToGenerationCanvas · per-node success', () => {
  beforeEach(async () => {
    coordinator = makeCoordinator(); unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    await switchProject('project-a')
    __resetGenerationCanvasHistoryForTests()
  })

  it('a failed upload stays an error card and is NOT in succeededNodeIds', async () => {
    const result = await importLocalMediaFilesToGenerationCanvas([makeVideoFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, uploadFile: async () => { throw new Error('disk failed') }, recoverFile: async () => null,
    })
    expect(result.created).toHaveLength(1)
    expect(result.failedCount).toBe(1)
    expect(result.succeededNodeIds).toEqual([])
    expect(useGenerationCanvasStore.getState().nodes[0].status).toBe('error')
  })

  it('a successful upload is reported as succeeded', async () => {
    const result = await importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
      basePosition: { x: 0, y: 0 }, capacity: null, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
      uploadFile: async () => asset, recoverFile: async () => null,
    })
    expect(result.succeededNodeIds).toEqual(result.created.map((item) => item.node.id))
    expect(result.failedCount).toBe(0)
  })

  it('keeps a small PNG on its original error card when no asset was written', async () => {
    vi.stubGlobal('FileReader', class {
      result = 'data:image/png;base64,eA=='
      onload?: () => void
      readAsDataURL() { this.onload?.() }
    })
    const selected = makeImageFile('原图.png')
    const nativeImport = vi.fn().mockResolvedValueOnce({
      ok: false, failure: { code: 'capability_execution_failed', reason: 'import-failed' },
    }).mockResolvedValueOnce({ ok: true, asset })
    vi.stubGlobal('window', { nomiDesktop: { assets: { importNativeFile: nativeImport } } })
    const result = await importLocalMediaFilesToGenerationCanvas([selected], {
      projectContext: currentProject(), basePosition: { x: 0, y: 0 }, capacity: null,
      createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
      recoverFile: async () => null,
    })
    expect(result).toMatchObject({ failedCount: 1, succeededNodeIds: [] })
    expect(nativeImport.mock.calls[0]?.[1]).toMatchObject({ fileName: selected.name })
    const card = useGenerationCanvasStore.getState().nodes[0]!
    expect(card).toMatchObject({ status: 'error', meta: { fileName: selected.name, retryableImport: true } })
    expect(card.result).toBeUndefined()
    expect(hasRetainedLocalAssetImport(card)).toBe(true)
    vi.spyOn(capacitySnapshot, 'readStorageCapacitySnapshot').mockResolvedValue(null)
    await expect(retryLocalAssetImport(card.id)).resolves.toBe(true)
    expect(nativeImport).toHaveBeenCalledTimes(2)
    expect(nativeImport.mock.calls[1]?.[0]).toBe(selected)
    expect(useGenerationCanvasStore.getState().nodes).toMatchObject([{ id: card.id, result: { url: asset.data.url } }])
  })
})

// V-1133c（真 Electron 实测）：素材选择器上传 + 接线按一次 Ctrl+Z 只撤了连线、导入的素材卡还在——
// 导入自己的建卡 / 落盘结果各起了撤销点，接线那次的压屏障盖不住它们。undoTxn = 整次导入一个撤销点。
describe('importLocalMediaFilesToGenerationCanvas · undoTxn (one undo step for the whole import)', () => {
  beforeEach(async () => {
    coordinator = makeCoordinator(); unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    await switchProject('project-a')
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  })
  const run = (undoTxn?: string) => importLocalMediaFilesToGenerationCanvas([makeImageFile()], { projectContext: currentProject(),
    basePosition: { x: 0, y: 0 }, capacity: null, createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
    uploadFile: async () => asset, recoverFile: async () => null, ...(undoTxn ? { undoTxn } : {}),
  })

  it('with undoTxn: one undo removes the imported card entirely', async () => {
    const result = await run('upload-input-test')
    expect(result.succeededNodeIds).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })
})

describe('拖多少进多少（2026-12-24）', () => {
  beforeEach(async () => {
    coordinator = makeCoordinator(); unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    await switchProject('project-a')
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  })
  const many = (count: number) => Array.from({ length: count }, (_, index) => makeImageFile(`image-${index}.png`))
  const run = (files: File[], uploadFile: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) =>
    importLocalMediaFilesToGenerationCanvas(files, {
      projectContext: currentProject(), basePosition: { x: 0, y: 0 }, capacity: null,
      createObjectUrl: () => 'blob:test', revokeObjectUrl: vi.fn(), readImageDimensions: async () => null,
      uploadFile: uploadFile as never, ...extra,
    })

  const state = () => useGenerationCanvasStore.getState()
  const receipt = (file: File, index: number, identity: Record<string, unknown>) => {
    const contentHash = index.toString(16).padStart(64, '0')
    const relativePath = 'assets/imported/sha256/' + contentHash + '/' + file.name
    return {
      ...asset, projectId: 'project-a', id: 'receipt-' + index, name: file.name,
      data: { ...identity, kind: 'upload', originalName: file.name, size: file.size, contentType: file.type,
        contentHash, relativePath, url: 'nomi-local://asset/project-a/' + relativePath },
    }
  }
  const fromDisk = (items: WorkbenchAssetDto[], invalid: string[] = []) => ({
    list: vi.fn(async () => ({ items, cursor: null })), missingFiles: vi.fn(async () => invalid),
  })

  it('shared v1 receipts reject duplicate targets, conflicting siblings and stale originals', async () => {
    const original = receipt(makeImageFile('one.png'), 1, {})
    const { contentHash, url, size } = original.data
    const shared = { nodeId: 'saved', contentHash, url }
    const claim = { nodeId: 'late', kind: 'image' as const, receiptId: original.id,
      sourceBytes: size, fileName: 'late.png', sharedOriginal: shared }
    const sibling = { ...claim, nodeId: 'other' }
    const used = new Set([original.id, url])
    const read = (claims: typeof claim[], invalid: string[] = []) =>
      recoverImportedWorkbenchLocalAssetFile('project-a', claims, used, currentProject().assertCurrent, fromDisk([original], invalid))
    expect(await read([claim, claim])).toEqual(new Map())
    expect(await read([claim, { ...sibling, sharedOriginal: { ...shared, nodeId: 'different' } }])).toEqual(new Map())
    expect(await read([claim, sibling], [url])).toEqual(new Map())
  })

  it('retains the exact selected file after a disk refusal and retries it once on the same card', async () => {
    const selected = makeImageFile('fixture.png')
    const refusal = new AssetImportError({ code: 'capability_execution_failed', reason: 'no-disk-space' })
    await run([selected], vi.fn().mockRejectedValueOnce(refusal))
    const failed = state().nodes[0]!
    expect(failed.status).toBe('error')
    expect(hasRetainedLocalAssetImport(failed)).toBe(true)
    const importNativeFile = vi.fn(async () => ({ ok: true, asset }))
    vi.stubGlobal('window', { nomiDesktop: { assets: { importNativeFile } } })
    vi.spyOn(capacitySnapshot, 'readStorageCapacitySnapshot').mockResolvedValue(null)
    expect(importNativeFile).not.toHaveBeenCalled()
    const results = await Promise.all([retryLocalAssetImport(failed.id), retryLocalAssetImport(failed.id)])
    expect(results).toEqual([true, false])
    expect(importNativeFile).toHaveBeenCalledExactlyOnceWith(selected, expect.objectContaining({ ownerNodeId: failed.id }))
    expect(state().nodes).toHaveLength(1)
    expect(state().nodes[0]).toMatchObject({ id: failed.id, position: failed.position, status: 'success' })
    expect(hasRetainedLocalAssetImport(state().nodes[0]!)).toBe(false)
  })

  it('45 张卡重开，只接回自己的三份落盘回执，快照和事件尾巴都要收口，正常重开不查不改', async () => {
    const files = [...many(28), ...Array.from({ length: 14 }, (_, n) => makeVideoFile('v' + n + '.mp4')),
      makeImageFile('a.png'), makeImageFile('b.png'), makeVideoFile('last.mp4')]
    const sound = new File([new Uint8Array(128)], 'music.wav', { type: 'audio/wav' })
    const mixed = classifyUploadFiles([...files, sound], 'canvas')
    expect(mixed.libraryFiles).toEqual([sound])
    const gate = deferred<null>()
    const rows: WorkbenchAssetDto[] = []
    const pending = run(mixed.canvasFiles, vi.fn(async (file: File, _label: string, meta: UploadWorkbenchAssetMeta) => {
      const index = files.indexOf(file)
      rows[index] = receipt(file, index, { ownerNodeId: meta.ownerNodeId, importAttemptId: meta.importAttemptId })
      if (index >= 42) await gate.promise
      return rows[index]!
    }), { readVideoMetadata: async () => ({ durationSeconds: 2 }) })
    await vi.waitFor(() => {
      expect(state().nodes.filter((n) => n.status === 'success')).toHaveLength(42)
      expect(rows.filter(Boolean)).toHaveLength(45)
    })
    const saved = structuredClone(state().nodes)
    expect(normalizeStoreSnapshot({ nodes: saved }).nodes.filter((n) => n.meta?.uploadStatus === 'uploading')).toHaveLength(3)
    gate.resolve(null)
    await pending
    const assets = fromDisk(rows)
    const reopen = () => restoreInterruptedLocalImports('project-a', currentProject().assertCurrent, assets)
    const rowsAfterCompletion = state().nodes
    state().restoreSnapshot({ nodes: saved, edges: [], groups: [], selectedNodeIds: [] }, 'project-a')
    expect(state().nodes.slice(42).map(node => [node.status, node.meta?.uploadStatus])).toEqual(Array(3).fill(['error', 'failed']))
    state().restoreSnapshot({ nodes: rowsAfterCompletion, edges: [], groups: [], selectedNodeIds: [] }, 'project-a')
    await reopen()
    expect(state().nodes.filter((n) => n.status === 'success')).toHaveLength(45)
    expect(assets.list).not.toHaveBeenCalled()
    state().restoreSnapshot({ nodes: saved.slice(0, 44), edges: [], groups: [], selectedNodeIds: [] }, 'project-a')
    state().applyEventTail(throughDisk([{ type: 'canvas.node.added', payload: { node: { ...saved[44]!, categoryId: 'shots' } } }]))
    const before = state().persistRevision
    await reopen()
    expect(state().nodes.map((n) => [n.id, n.status, n.result?.url])).toEqual(saved.map((n, i) => [n.id, 'success', rows[i]!.data.url]))
    expect(state().nodes.filter((n) => n.meta?.uploadStatus === 'uploading')).toHaveLength(0)
    expect(assets.list).toHaveBeenCalledTimes(1)
    expect(assets.missingFiles).toHaveBeenCalledWith({
      urls: rows.slice(42).map((row) => row.data.url), verifyUploadContent: { projectId: 'project-a' },
    })
    expect([state().persistRevision, state().canUndo]).toEqual([before, false])
  })

  it('坏图与中断共用原卡换文件，孤立同名、重名、旧轮次、损坏和无效选择都不占位成功', async () => {
    const bad = makeImageFile('bad.png')
    const recoverFile = vi.fn(async () => asset)
    const mixed = await run([bad, makeVideoFile()], vi.fn(async (file: File) => {
      if (file === bad) throw new AssetImportError({ code: 'capability_execution_failed', reason: 'decode-failed' })
      return asset
    }), { recoverFile, readVideoMetadata: async () => ({ durationSeconds: 1 }) })
    expect(recoverFile).not.toHaveBeenCalled()
    expect(mixed.rejected).toEqual([{ fileName: 'bad.png', rejection: { reason: 'decode-failed' } }])
    expect(state().nodes).toHaveLength(2)
    expect(mixed.succeededNodeIds).toEqual([state().nodes[1]!.id])
    const failed = state().nodes[0]!
    expect(failed).toMatchObject({ status: 'error', meta: { uploadStatus: 'failed', retryableImport: true } })
    expect(failed.result?.url).toBeFalsy()
    const uploading = { source: 'local-drop', uploadStatus: 'uploading', fileName: bad.name }
    const exact = { ownerNodeId: failed.id, importAttemptId: 'this-drop' }
    const candidate = receipt(bad, 1, exact)
    for (const { meta, assets } of [
      { meta: uploading, assets: fromDisk([receipt(bad, 1, {})]) },
      { meta: { ...uploading, serverAssetId: candidate.id }, assets: fromDisk([receipt(bad, 1, {})]) },
      { meta: uploading, assets: fromDisk([receipt(bad, 1, {}), receipt(bad, 2, {})]) },
      { meta: { ...uploading, importAttemptId: 'new-drop' }, assets: fromDisk([candidate]) },
      { meta: { ...uploading, importAttemptId: 'this-drop' }, assets: fromDisk([candidate, receipt(bad, 2, exact)]) },
      { meta: { ...uploading, importAttemptId: 'this-drop' }, assets: fromDisk([candidate], [candidate.data.url]) },
    ]) {
      state().restoreSnapshot({ nodes: [{ ...failed, status: 'idle', error: undefined, meta }], edges: [], groups: [], selectedNodeIds: [] }, 'project-a')
      await restoreInterruptedLocalImports('project-a', currentProject().assertCurrent, assets)
      expect(state().nodes[0]).toMatchObject({ id: failed.id, status: 'error', error: failed.error, meta: { retryableImport: true, uploadStatus: 'failed' } })
      expect(state().nodes[0]!.result?.url).toBeFalsy()
    }
    vi.spyOn(capacitySnapshot, 'readStorageCapacitySnapshot').mockResolvedValue(null)
    const context = currentProject()
    const uploadFile = vi.fn(async () => asset)
    const before = state().nodes[0]
    expect(await retryLocalAssetImport(failed.id, { context, file: new File(['x'], 'notes.txt'), uploadFile })).toBe(false)
    expect(uploadFile).not.toHaveBeenCalled()
    expect(state().nodes[0]).toBe(before)
    expect(await retryLocalAssetImport(failed.id, { context, file: makeImageFile('new.png'), uploadFile })).toBe(true)
    expect(state().nodes).toHaveLength(1)
    expect(state().nodes[0]).toMatchObject({ id: failed.id, status: 'success', position: failed.position, result: { url: asset.data.url } })
    state().undo()
    expect(state().nodes[0]).toMatchObject({ id: failed.id, status: 'error', meta: { retryableImport: true } })
    expect(state().nodes[0]!.error).toBe(failed.error)
    expect(state().nodes[0]!.result?.url).toBeFalsy()
    state().redo()
    expect(state().nodes[0]).toMatchObject({ id: failed.id, status: 'success' })
    expect(state().nodes[0]!.error).toBeUndefined()
    expect(state().nodes[0]!.result?.url).toBe(asset.data.url)
  })

  it('45 个素材进 45 张卡，读尺寸和存文件都不超过 4 路并发，卡片在第一个文件存好之前就全部占位', async () => {
    const gate = deferred<null>()
    let active = 0; let peak = 0; let readActive = 0; let readPeak = 0
    const uploadFile = vi.fn(async () => { active += 1; peak = Math.max(peak, active); await gate.promise; active -= 1; return asset })
    const readImageDimensions = async () => { readActive += 1; readPeak = Math.max(readPeak, readActive); await Promise.resolve(); readActive -= 1; return null }
    const pending = run(many(45), uploadFile, { readImageDimensions })
    await vi.waitFor(() => expect(useGenerationCanvasStore.getState().nodes).toHaveLength(45))
    await vi.waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(4))
    gate.resolve(null)
    const result = await pending
    expect(result.succeededNodeIds).toHaveLength(45)
    expect(useGenerationCanvasStore.getState().nodes.filter((node) => node.status === 'success')).toHaveLength(45)
    expect(peak).toBe(4)
    expect(readPeak).toBeLessThanOrEqual(4)
  })

  it('一批占位同时带尺寸与进度，回执乱序也保留文件顺序，失败只影响原卡', async () => {
    const files = [...many(5), makeVideoFile()]
    const gate = deferred<null>()
    const snapshots: number[] = []
    const stop = useGenerationCanvasStore.subscribe((state, previous) => {
      if (state.nodes.length !== previous.nodes.length) snapshots.push(state.nodes.length)
    })
    try {
      const firstWave = deferred<null>()
      const pending = run(files, vi.fn(async (file: File) => {
        if (file === files[0]) await gate.promise
        if (file === files[5]) { firstWave.resolve(null); return null }
        return { ...asset, id: file.name }
      }), { readImageDimensions: async () => ({ width: 640, height: 360 }) })
      await Promise.race([firstWave.promise, pending])
      const current = useGenerationCanvasStore.getState().nodes
      expect(current[0].meta).toMatchObject({ fileName: files[0].name, uploadStatus: 'uploading' })
      expect(current[0].size?.width).toBeGreaterThan(0)
      gate.resolve(null)
      const result = await pending
      const nodes = useGenerationCanvasStore.getState().nodes
      expect(nodes.map(node => node.title)).toEqual(files.map(file => file.name))
      expect(result.succeededNodeIds).toEqual(nodes.slice(0, 5).map(node => node.id))
      expect(nodes.slice(0, 5).map(node => node.result?.assetId)).toEqual(files.slice(0, 5).map(file => file.name))
      expect(nodes[5]).toMatchObject({ status: 'error', meta: { retryableImport: true } })
      expect(result.failedCount).toBe(1)
      expect(snapshots).toEqual([files.length])
    } finally {
      gate.resolve(null)
      stop()
    }
  })

  it('整次导入是一步撤销（拖入 / 导入钮不传事务也一样），重做全回来', async () => {
    await run(many(12), vi.fn(async () => asset))
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(12)
    useGenerationCanvasStore.getState().undo()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
    useGenerationCanvasStore.getState().redo()
    expect(useGenerationCanvasStore.getState().nodes.filter((node) => node.status === 'success')).toHaveLength(12)
  })

  it('进来的这一批整批选中（不等上传完）；单张照旧；撤销后选中也清掉', async () => {
    const gate = deferred<null>()
    const pending = run(many(17), vi.fn(async () => { await gate.promise; return asset }))
    const selected = () => useGenerationCanvasStore.getState().selectedNodeIds
    await vi.waitFor(() => expect(useGenerationCanvasStore.getState().nodes).toHaveLength(17))
    await vi.waitFor(() => expect(selected()).toHaveLength(17))
    gate.resolve(null)
    expect((await pending).succeededNodeIds).toHaveLength(17)
    expect(selected()).toHaveLength(17)
    useGenerationCanvasStore.getState().undo()
    expect(selected()).toEqual([])
    await run(many(1), vi.fn(async () => asset))
    expect(selected()).toEqual(useGenerationCanvasStore.getState().nodes.map((node) => node.id))
  })

  it('一批文件合起来装不下磁盘时，装不下的那几个照拒', async () => {
    const result = await run(many(3), vi.fn(async () => asset), { capacity: { freeBytes: IMPORT_DISK_RESERVE_BYTES + 1024 * 2 * diskFootprintMultiplier('image') } })
    expect(result.succeededNodeIds).toHaveLength(2)
    expect(result.rejected.map((skip) => skip.rejection.reason)).toEqual(['no-disk-space'])
  })

  it('导入中途切项目：排队里的文件不再开始', async () => {
    const gate = deferred<null>()
    const uploadFile = vi.fn(async () => { await gate.promise; return asset })
    const pending = run(many(45), uploadFile)
    await vi.waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(4))
    await switchProject('project-b')
    gate.resolve(null)
    expect(await pending).toMatchObject({ cancelled: true })
    expect(uploadFile).toHaveBeenCalledTimes(4)
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })
})
