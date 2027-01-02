import { expect, it, vi } from 'vitest'
import { IMPORT_DISK_RESERVE_BYTES } from '../../../electron/shared/contracts/mediaImportPolicy'
import { PROVIDER_MEDIA_BYTE_CAP } from '../../../electron/shared/assets/providerMediaRetrievalBudget'
import { AssetImportError } from '../../../electron/shared/contracts/assetImportResult'
import { importFilesToLibrary, type LibrarySettlement } from './importAudioToLibrary'

const { writeFile, capacity } = vi.hoisted(() => ({ writeFile: vi.fn(), capacity: vi.fn() }))
vi.mock('../api/assetUploadApi', async importOriginal => ({
  ...await importOriginal<typeof import('../api/assetUploadApi')>(),
  importWorkbenchLocalAssetFile: writeFile,
}))
vi.mock('../generationCanvas/components/canvasFeedback', () => ({ reportCanvasFeedback: vi.fn() }))
vi.mock('./storageCapacitySnapshot', () => ({ readStorageCapacitySnapshot: capacity }))
vi.mock('../../desktop/rendererLog', () => ({ logRendererError: vi.fn() }))

const context = () => ({
  signal: new AbortController().signal,
  assertCurrent: vi.fn(),
  binding: { projectId: 'cut', immutableProjectUuid: '795aa327-02bc-465a-81c9-6b1afacde5d3', projectGeneration: 1 },
})
const image = (n: number) => new File(['bytes'], n + '.png', { type: 'image/png' })
const receipt = (n: number) => ({
  id: `asset-${n}`, projectId: 'cut', data: { relativePath: `project/${n}.png`, url: `nomi-local://asset/cut/project/${n}.png` },
})

it('asks for the original large file when preload returns null and imports the small neighbor', async () => {
  const api = await vi.importActual<typeof import('../api/assetUploadApi')>('../api/assetUploadApi')
  writeFile.mockReset().mockImplementation(api.importWorkbenchLocalAssetFile)
  const large = new File(['x'], 'clip.mp4', { type: 'video/mp4' })
  Object.defineProperty(large, 'size', { value: PROVIDER_MEDIA_BYTE_CAP + 1 })
  const read = vi.spyOn(large, 'arrayBuffer')
  const small = image(2)
  const rows: LibrarySettlement[] = []
  const assets = {
    importNativeFile: vi.fn(async () => null),
    importFile: vi.fn(async () => ({ ok: true, asset: receipt(2) })),
    cancelImport: vi.fn(async () => true),
  }
  vi.stubGlobal('window', { nomiDesktop: { assets } })
  try {
    const result = await importFilesToLibrary([large, small], context(), {
      names: new Map([[large, 'day/clip.mp4']]), onSettled: row => rows.push(row),
    })
    expect(assets.importNativeFile).toHaveBeenCalledWith(large, expect.objectContaining({ fileName: large.name }))
    expect(read).not.toHaveBeenCalled()
    expect(assets.importFile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ fileName: small.name }))
    expect(result).toMatchObject({ uploadedCount: 1, failedCount: 1 })
    expect(rows).toHaveLength(2)
    expect(rows).toContainEqual({ name: 'day/clip.mp4', reason: 'reselect-local-file' })
    expect(rows).toContainEqual({ index: 1, asset: receipt(2) })
  } finally {
    vi.unstubAllGlobals()
    writeFile.mockReset()
  }
})

it('counts each input once, keeps namesakes and original positions when writes race', async () => {
  const left = image(1)
  const right = image(1)
  const corrupt = image(2)
  const other = new File([], '3.xyz')
  const rows: LibrarySettlement[] = []
  let finish!: (value: ReturnType<typeof receipt>) => void
  const first = new Promise<ReturnType<typeof receipt>>(resolve => { finish = resolve })
  const inputs = [left, right, left, corrupt, other]
  let settled!: () => void
  const others = new Promise<void>(resolve => { settled = resolve })
  const project = context()
  const stop = new AbortController()
  writeFile.mockReset().mockReturnValueOnce(first).mockResolvedValueOnce(receipt(2))
    .mockRejectedValueOnce(new AssetImportError({ code: 'capability_execution_failed', reason: 'decode-failed' }))
  const run = importFilesToLibrary(inputs, project, {
    signal: stop.signal, names: new Map([[left, 'A/1.png'], [right, 'B/1.png'], [corrupt, 'B/2.png']]),
    onSettled: item => {
      rows.push(item)
      if (rows.length === inputs.length - 1) settled()
    },
  })
  try {
    // 只有第一笔还被挂起。其余回执都到后检查，避免把第二笔完成等同于第三笔已开始。
    await Promise.race([others, run])
    expect(rows).toContainEqual({ index: 1, asset: receipt(2) })
    expect(writeFile).toHaveBeenCalledTimes(3)
    expect(writeFile.mock.calls[0]?.[2]).toMatchObject({ projectBinding: project.binding, signal: stop.signal })
  } finally {
    finish(receipt(1))
  }
  expect(await run).toMatchObject({ uploadedCount: 2, skippedDuplicateCount: 1, failedCount: 1 })
  expect(rows).toContainEqual({ index: 0, asset: receipt(1) })
  expect(rows).toContainEqual({ name: 'A/1.png', reason: 'duplicate' })
  expect(rows).toContainEqual({ name: 'B/2.png', reason: 'decode-failed' })
  expect(rows).toContainEqual({ name: '3.xyz', reason: 'unsupported-kind' })
  expect(rows).toHaveLength(5)
})

it('never starts the rest of a large queue after stop, keeps committed receipts', async () => {
  const stop = new AbortController()
  const complete: LibrarySettlement[] = []
  writeFile.mockReset().mockImplementationOnce(async () => {
    stop.abort()
    return receipt(1)
  })
  const pending = importFilesToLibrary(Array.from({ length: 40 }, (_, i) => image(i)), context(), {
    signal: stop.signal, onSettled: row => complete.push(row),
  })
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(writeFile).toHaveBeenCalledTimes(1)
  expect(complete).toEqual([{ index: 0, asset: receipt(1) }])
})

it('does not copy or transcode before confirmation and budgets accepted originals once', async () => {
  const huge = image(7)
  Object.defineProperty(huge, 'size', { value: 5 * 1024 ** 3 })
  const confirm = vi.fn(async () => false)
  writeFile.mockReset()
  await expect(importFilesToLibrary([huge, huge, new File([], 'text.xyz')], context(), {
    confirmCopy: confirm,
  })).rejects.toMatchObject({ name: 'AbortError' })
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    originalBytes: huge.size, claimedBytes: huge.size, count: 1, noRoom: 0, freeBytes: null,
  })
  expect(writeFile).not.toHaveBeenCalled()
})

it('asks once before a large video conversion, even if its original fits below the prompt size', async () => {
  const clip = new File(['x'], 'action.mp4', { type: 'video/mp4' })
  Object.defineProperty(clip, 'size', { value: 600 * 1024 ** 2 })
  const freeBytes = IMPORT_DISK_RESERVE_BYTES + 2 * clip.size
  capacity.mockResolvedValueOnce({ freeBytes })
  const confirmCopy = vi.fn(async () => false)
  writeFile.mockReset()
  await expect(importFilesToLibrary([clip], context(), { confirmCopy })).rejects.toMatchObject({ name: 'AbortError' })
  expect(confirmCopy).toHaveBeenCalledExactlyOnceWith({
    originalBytes: clip.size, claimedBytes: 2 * clip.size, count: 1, noRoom: 0, freeBytes,
  })
  expect(writeFile).not.toHaveBeenCalled()
})

it('previews only what fits and never offers to copy an empty batch when space runs out', async () => {
  const first = image(1)
  const second = image(2)
  const freeBytes = IMPORT_DISK_RESERVE_BYTES + first.size
  const confirmCopy = vi.fn(async () => false)
  const rows: LibrarySettlement[] = []
  const onSettled = (row: LibrarySettlement) => rows.push(row)
  writeFile.mockReset()
  capacity.mockResolvedValueOnce({ freeBytes })
  await expect(importFilesToLibrary([first, first, second, new File([], 'skip.xyz')], context(), {
    confirmCopy, onSettled,
  })).rejects.toMatchObject({ name: 'AbortError' })
  expect(confirmCopy).toHaveBeenCalledExactlyOnceWith({
    originalBytes: first.size, claimedBytes: first.size, count: 1, noRoom: 1, freeBytes,
  })
  expect(rows).toContainEqual({ name: second.name, reason: 'no-disk-space' })
  expect(writeFile).not.toHaveBeenCalled()

  rows.length = 0
  capacity.mockResolvedValueOnce({ freeBytes: IMPORT_DISK_RESERVE_BYTES })
  const empty = await importFilesToLibrary([first], context(), { confirmCopy, onSettled })
  expect(empty.uploadedCount).toBe(0)
  expect(rows).toEqual([{ name: first.name, reason: 'no-disk-space' }])
  expect(confirmCopy).toHaveBeenCalledTimes(1)
  expect(writeFile).not.toHaveBeenCalled()

  capacity.mockResolvedValueOnce({ freeBytes })
  confirmCopy.mockResolvedValueOnce(true)
  writeFile.mockResolvedValueOnce(receipt(1))
  const partial = await importFilesToLibrary([first, second], context(), { confirmCopy })
  expect(partial.uploadedCount).toBe(1)
  expect(partial.rejected).toMatchObject([{ fileName: second.name, rejection: { reason: 'no-disk-space' } }])
  expect(confirmCopy).toHaveBeenCalledTimes(2)
  expect(writeFile).toHaveBeenCalledExactlyOnceWith(first, first.name, expect.anything())
})
