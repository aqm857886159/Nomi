import type { AssetLocalizationEvent } from '../../../electron/shared/assets/assetLocalizationEvent'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { importWorkbenchLocalAssetFile, importWorkbenchRemoteAssetUrl } from './assetUploadApi'
import { reportCanvasFeedback } from '../generationCanvas/components/canvasFeedback'
import { desktopT } from '../../../electron/desktopStrings'
import { PROVIDER_MEDIA_BYTE_CAP } from '../../../electron/shared/assets/providerMediaRetrievalBudget'

vi.mock('../generationCanvas/components/canvasFeedback', () => ({ reportCanvasFeedback: vi.fn() }))

/** 上传的项目绑定由动作起点签发后显式传入；这里给一个仍然有效的签发替身。 */
const issued = (projectId: string, assertCurrent: () => void = () => undefined) => ({
  projectBinding: { projectId, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
  assertCurrent,
})
const receipt = (id: string, name: string) => ({
  id, projectId: 'p', data: { relativePath: `assets/${name}`, url: `nomi-local://asset/p/assets/${name}` },
})

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window')
})

describe('local asset upload transport', () => {
  it('mention admission: sends the agent surface only on assistant URL imports', async () => {
    const importRemoteUrl = vi.fn(async () => ({ ok: true, asset: receipt('stored', 'short.wav') }))
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets: { importRemoteUrl } } } })
    const url = 'nomi-local://asset/p/short.wav'
    await importWorkbenchRemoteAssetUrl(url, 'short.wav', { ...issued('p'), surface: 'agent-composer' })
    await importWorkbenchRemoteAssetUrl(url, 'short.wav', issued('p'))
    expect(importRemoteUrl).toHaveBeenNthCalledWith(1, expect.objectContaining({ surface: 'agent-composer', url }))
    expect(importRemoteUrl).toHaveBeenNthCalledWith(2, expect.not.objectContaining({ surface: 'agent-composer' }))
  })

  it('agent file boundary: both native-file and byte imports keep the assistant surface, ordinary imports do not', async () => {
    const importNativeFile = vi.fn(async () => null)
    const importFile = vi.fn(async () => ({ ok: true, asset: receipt('brief', 'brief.txt') }))
    const assets = { importNativeFile, importFile }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets } } })
    const file = new File(['outline'], 'brief.txt')
    await importWorkbenchLocalAssetFile(file, file.name, { ...issued('p'), surface: 'agent-composer' })
    expect(importNativeFile).toHaveBeenCalledWith(file, expect.objectContaining({ surface: 'agent-composer' }))
    expect(importFile).toHaveBeenCalledWith(expect.objectContaining({ surface: 'agent-composer', bytes: expect.any(ArrayBuffer) }))
    await importWorkbenchLocalAssetFile(file, file.name, issued('p'))
    expect(importNativeFile).toHaveBeenNthCalledWith(2, file, expect.not.objectContaining({ surface: 'agent-composer' }))
    expect(importFile).toHaveBeenNthCalledWith(2, expect.not.objectContaining({ surface: 'agent-composer' }))
  })

  it.each([['zh-CN', 'importFile'], ['en', 'importNativeFile']] as const)('shows the %s playback warning from %s while returning the imported asset', async (locale, method) => {
    const warning = desktopT('assets.partialVideo', { name: 'shot.mp4' }, locale)
    const asset = { id: 'shot', data: { url: 'nomi-local://asset/p/shot.mp4' }, warning }
    const importFile = vi.fn(async () => ({ ok: true, asset }))
    const assets = { [method]: importFile }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets } } })
    const result = await importWorkbenchLocalAssetFile(new File(['x'], 'shot.mp4'), 'shot.mp4', { ...issued('p'), ownerNodeId: 'node', importAttemptId: 'attempt-1' })
    expect(importFile.mock.calls[0]?.at(-1)).toMatchObject({ ownerNodeId: 'node', importAttemptId: 'attempt-1' })
    expect(result).toBe(asset)
    expect(reportCanvasFeedback).toHaveBeenCalledWith(warning, 'warning', expect.objectContaining({ projectId: 'p', nodeIds: ['node'] }))
  })

  it('carries remote import identity and preserves cancellation from the main session', async () => {
    const binding = { projectId: 'original', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
    const importRemoteUrl = vi.fn(async () => ({ ok: false, failure: { code: 'project_binding_stale', reason: 'import-failed' } }))
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets: { importRemoteUrl } } } })
    await expect(importWorkbenchRemoteAssetUrl('https://example.com/image.png', 'image.png', { projectBinding: binding, assertCurrent: () => undefined }))
      .rejects.toMatchObject({ code: 'project_binding_stale' })
    expect(importRemoteUrl).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'original', projectBinding: binding }))
  })

  it('keeps a structured storage rejection across the IPC result envelope', async () => {
    const failure = { code: 'capability_execution_failed', reason: 'no-disk-space' }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets: {
      importFile: vi.fn(async () => JSON.parse(JSON.stringify({ ok: false, failure }))),
    } } } })
    await expect(importWorkbenchLocalAssetFile(new File(['x'], 'note.txt'), 'note.txt', issued('original'))).rejects.toMatchObject(failure)
  })

  it('routes an unowned native preview only to the active request, then disconnects', async () => {
    const progress = vi.fn()
    const off = vi.fn()
    let event: ((payload: AssetLocalizationEvent) => void) | undefined
    const controller = new AbortController()
    const assets = {
      cancelImport: vi.fn(async () => true),
      onLocalizationStarted: (callback: (payload: AssetLocalizationEvent) => void) => {
        event = callback
        return off
      },
      importNativeFile: vi.fn(async (_file: File, input: { requestId: string }) => {
        const facts = {
          projectId: 'p', nodeId: '', requestId: input.requestId, phase: 'preparing', totalBytes: 22,
          previewUrl: 'data:image/jpeg;base64,AA==', durationSeconds: 11,
        } as const
        event?.({ ...facts, requestId: 'different' })
        event?.({ ...facts, projectId: 'other' })
        event?.({ ...facts, nodeId: 'canvas' })
        event?.(facts)
        return { ok: true, asset: receipt('item', 'item.mov') }
      }),
    }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets } } })
    await importWorkbenchLocalAssetFile(new File(['a'], 'item.mov'), 'item.mov', {
      ...issued('p'), signal: controller.signal, onProgress: progress,
    })
    expect(progress).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      phase: 'preparing', durationSeconds: 11, previewUrl: 'data:image/jpeg;base64,AA==',
    }))
    expect(off).toHaveBeenCalledOnce()
    event?.(progress.mock.calls[0]![0])
    expect(progress).toHaveBeenCalledTimes(1)
  })

  it('addresses each attempt separately and removes the old abort listener when the same file is picked again', async () => {
    const first = new AbortController()
    const second = new AbortController()
    const file = new File(['sample'], 'clip.mov')
    const cancelImport = vi.fn(async () => true)
    const importNativeFile = vi.fn()
      .mockResolvedValueOnce({ ok: true, asset: receipt('complete', 'clip.mov') })
      .mockResolvedValueOnce({ ok: false, failure: { code: 'capability_cancelled', reason: 'import-failed' } })
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets: { importNativeFile, cancelImport } } } })
    const pick = (signal: AbortSignal) => importWorkbenchLocalAssetFile(file, file.name, { ...issued('p'), signal })
    await expect(pick(first.signal)).resolves.toMatchObject({ id: 'complete' })
    const pending = pick(second.signal)
    first.abort()
    expect(cancelImport).not.toHaveBeenCalled()
    second.abort()
    await expect(pending).rejects.toMatchObject({ code: 'capability_cancelled' })
    const [original, retry] = importNativeFile.mock.calls.map(([, payload]) => payload)
    expect(original.requestId).toEqual(expect.any(String))
    expect(retry.requestId).toEqual(expect.any(String))
    expect(retry.requestId).not.toEqual(original.requestId)
    expect(retry).not.toHaveProperty('signal')
    expect(cancelImport).toHaveBeenCalledExactlyOnceWith({ requestId: retry.requestId })
  })

  it('cancels the active screenshot byte request, not the completed native file probe', async () => {
    const controller = new AbortController()
    const cancelImport = vi.fn(async () => true)
    const importNativeFile = vi.fn().mockResolvedValue(null)
    const importFile = vi.fn().mockImplementation(async () => {
      controller.abort()
      return { ok: false, failure: { code: 'capability_cancelled', reason: 'import-failed' } }
    })
    const assets = { importNativeFile, importFile, cancelImport }
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets } } })
    const file = new File(['png'], 'screenshot.png', { type: 'image/png' })
    const result = importWorkbenchLocalAssetFile(file, file.name, { ...issued('p'), signal: controller.signal })
    await expect(result).rejects.toMatchObject({ code: 'capability_cancelled' })
    const { requestId } = importFile.mock.calls[0][0]
    expect(requestId).toEqual(expect.any(String))
    expect(requestId).not.toEqual(importNativeFile.mock.calls[0][1].requestId)
    expect(cancelImport).toHaveBeenCalledExactlyOnceWith({ requestId })
  })

  it('starts no byte import if stopped before dispatch or while preparing the file', async () => {
    const controller = new AbortController()
    const importFile = vi.fn()
    const cancelImport = vi.fn(async () => true)
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets: { importFile, cancelImport } } } })
    const file = new File(['sample'], 'clip.mov')
    const prepare = vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
      controller.abort()
      return new ArrayBuffer(1)
    })
    const pick = () => importWorkbenchLocalAssetFile(file, file.name, { ...issued('p'), signal: controller.signal })
    await expect(pick()).rejects.toMatchObject({ name: 'AbortError' })
    await expect(pick()).rejects.toMatchObject({ name: 'AbortError' })
    expect(prepare).toHaveBeenCalledOnce()
    expect(importFile).not.toHaveBeenCalled()
    expect(cancelImport).not.toHaveBeenCalled()
  })

  it('rechecks cancellation after asynchronous byte preparation before any disk request', async () => {
    let current = true
    const importFile = vi.fn()
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets: { importFile } } } })
    const file = { name: 'artifact.txt', type: 'text/plain', arrayBuffer: async () => {
      current = false
      return new ArrayBuffer(4)
    } } as unknown as File
    await expect(importWorkbenchLocalAssetFile(file, file.name, issued('original', () => {
      if (!current) throw new Error('project_binding_stale')
    }))).rejects.toThrow('project_binding_stale')
    expect(importFile).not.toHaveBeenCalled()
  })

  it('does not buffer a large file without the native method, but still accepts the exact budget', async () => {
    const stored = receipt('within-budget', 'exact.mp4')
    const importFile = vi.fn(async () => ({ ok: true, asset: stored }))
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { nomiDesktop: { assets: { importFile } } } })
    const pick = (file: File) => importWorkbenchLocalAssetFile(file, file.name, issued('p'))
    const large = new File(['x'], 'large.mp4', { type: 'video/mp4' })
    Object.defineProperty(large, 'size', { value: PROVIDER_MEDIA_BYTE_CAP + 1 })
    const read = vi.spyOn(large, 'arrayBuffer')
    await expect(pick(large)).rejects.toMatchObject({ code: 'capability_execution_failed', reason: 'import-failed' })
    expect(read).not.toHaveBeenCalled()
    expect(importFile).not.toHaveBeenCalled()

    const exact = new File(['x'], 'exact.mp4', { type: 'video/mp4' })
    Object.defineProperty(exact, 'size', { value: PROVIDER_MEDIA_BYTE_CAP })
    await expect(pick(exact)).resolves.toEqual(stored)
    expect(importFile).toHaveBeenCalledOnce()
  })

  it('uses the Electron native-file bridge before reading bytes into renderer memory', async () => {
    const imported = {
      id: 'asset-1', name: 'large-video.mp4', data: { url: 'nomi-local://asset/project-1/large-video.mp4' },
      createdAt: '', updatedAt: '', userId: 'local', projectId: 'project-1',
    }
    const importNativeFile = vi.fn(async () => ({ ok: true, asset: imported }))
    const importFile = vi.fn(async () => ({ ok: true, asset: imported }))
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { nomiDesktop: { assets: { importNativeFile, importFile } } },
    })
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(4))
    const file = { name: 'large-video.mp4', type: 'video/mp4', size: PROVIDER_MEDIA_BYTE_CAP + 1, arrayBuffer } as unknown as File

    const result = await importWorkbenchLocalAssetFile(file, file.name, issued('project-1'))

    expect(result).toEqual(imported)
    expect(importNativeFile).toHaveBeenCalledWith(file, {
      projectId: 'project-1',
      projectBinding: issued('project-1').projectBinding,
      fileName: 'large-video.mp4',
      contentType: 'video/mp4',
      kind: 'upload',
      ownerNodeId: null,
    })
    expect(arrayBuffer).not.toHaveBeenCalled()
    expect(importFile).not.toHaveBeenCalled()
  })
})
