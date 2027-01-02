import fs from 'node:fs'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { FileClipboard } from './clipboardFilePaths'
import type { CanvasReadSurfaceIpcCapture } from '../capabilityCore/canvasReadSurfaceIpc'
import { SurfacePortWireError } from '../shared/surfacePortBinding'

const mocks = vi.hoisted(() => ({ handlers: new Map<string, (event: IpcMainInvokeEvent, payload: unknown) => Promise<unknown>>(),
  importFile: vi.fn(), importRemote: vi.fn(), trusted: vi.fn(),
  readClipboard: vi.fn<FileClipboard['read']>() }))
vi.mock('electron', () => ({ clipboard: { read: mocks.readClipboard }, dialog: {}, ipcMain: {
  handle: (name: string, handler: (event: IpcMainInvokeEvent, payload: unknown) => Promise<unknown>) => mocks.handlers.set(name, handler),
} }))
vi.mock('../ipcSenderGuard', () => ({ assertTrustedSender: mocks.trusted, assertTrustedUiSender: mocks.trusted }))
vi.mock('./projectAssetStore', () => ({ copyProjectAsset: vi.fn() }))
vi.mock('./projectAssetRemoteImport', () => ({ importRemoteAsset: mocks.importRemote }))
vi.mock('./localFileImport', async importOriginal => ({
  ...await importOriginal<typeof import('./localFileImport')>(),
  importLocalFile: mocks.importFile,
}))
import { createProjectInteractionCapture } from './projectInteractionCapture'
import { registerAssetsIpc } from './assetsIpc'
import { MediaImportRejectedError } from './localFileImport'

beforeEach(() => { vi.clearAllMocks(); mocks.handlers.clear() })

describe('interactive asset IPC publication authority', () => {
  const binding = { projectId: 'a', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 }
  // 导入经中立的在途请求登记：sender 要有窗口的样子（生产里 event.sender 永远是 WebContents）。
  const sender = { id: 1, isDestroyed: () => false, once: () => undefined, removeListener: () => undefined }
  const event = { sender, senderFrame: {} } as unknown as IpcMainInvokeEvent

  it('自动另存已经写入后临时读不到配置，窗口仍收到这次提交的实际开关和目录', async () => {
    const dir = makeTempDir('nomi-auto-save-reply-')
    const settings = path.join(dir, 'settings')
    const file = path.join(settings, 'download-prefs.json')
    vi.stubEnv('NOMI_SETTINGS_DIR', settings)
    const original = fs.readFileSync
    const lock = vi.spyOn(fs, 'readFileSync').mockImplementation((...args) => {
      if (args[0] === file && fs.existsSync(file)) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      return original(...args)
    })
    try {
      registerAssetsIpc(() => undefined)
      const save = mocks.handlers.get('nomi:settings:auto-save-set')!
      const [reply] = await Promise.allSettled([save(event, { enabled: true, dir: ` ${dir} ` })])
      expect(JSON.parse(original(file, 'utf8'))).toMatchObject({ autoSaveEnabled: true, autoSaveDir: dir })
      const expected = { enabled: true, dir, folderMissing: false }
      expect(reply).toEqual({ status: 'fulfilled', value: expected })
      await expect(mocks.handlers.get('nomi:settings:auto-save-get')!(event, undefined)).rejects.toThrow('download_prefs_unreadable')
      lock.mockImplementation(original)
      await expect(mocks.handlers.get('nomi:settings:auto-save-get')!(event, undefined)).resolves.toEqual(expected)
    } finally {
      lock.mockRestore()
      vi.unstubAllEnvs()
      cleanupTestTemp(dir)
    }
  })

  it('checks the main window before reading file paths and returns the async clipboard result', async () => {
    registerAssetsIpc(createProjectInteractionCapture({} as CanvasReadSurfaceIpcCapture, () => undefined))
    const paste = () => mocks.handlers.get('nomi:clipboard:read-file-paths')!(event, undefined)
    mocks.trusted.mockImplementationOnce(() => { throw new Error('untrusted') })
    await expect(async () => paste()).rejects.toThrow('untrusted')
    expect(mocks.readClipboard).not.toHaveBeenCalled()
    const getType = vi.fn(async () => new Blob(['file:///fixtures/a.png\r\nfile:///fixtures/b%20c.png']))
    mocks.readClipboard.mockResolvedValueOnce([{ types: ['text/uri-list'], getType }])
    await expect(paste()).resolves.toEqual(['/fixtures/a.png', '/fixtures/b c.png'])
    expect(mocks.readClipboard).toHaveBeenCalledTimes(1)
    expect(getType).toHaveBeenCalledExactlyOnceWith('text/uri-list')
    mocks.readClipboard.mockResolvedValueOnce([])
    await expect(paste()).resolves.toEqual([])
    mocks.readClipboard.mockRejectedValueOnce(new Error('access denied'))
    await expect(paste()).rejects.toThrow('access denied')
  })

  it('mention admission: keeps the typed rejection when the file grew after indexing', async () => {
    registerAssetsIpc(createProjectInteractionCapture({} as CanvasReadSurfaceIpcCapture, () => undefined))
    mocks.importRemote.mockRejectedValueOnce(new MediaImportRejectedError({
      reason: 'over-hard-cap', fileBytes: 31, capBytes: 30, because: 'fixture',
    }, 'long.wav'))
    const payload = { projectId: 'a', url: 'nomi-local://asset/a/long.wav', surface: 'agent-composer' }
    await expect(mocks.handlers.get('nomi:assets:import-remote-url')!(event, payload)).resolves.toEqual({
      ok: false, failure: { code: 'capability_execution_failed', reason: 'over-hard-cap' },
    })
  })

  it.each(['nomi:assets:import-file', 'nomi:assets:import-native-file'])('preserves real admission reasons in the wire reply: %s', async channel => {
    registerAssetsIpc(createProjectInteractionCapture({} as CanvasReadSurfaceIpcCapture, () => undefined))
    mocks.importFile.mockRejectedValue(new MediaImportRejectedError({
      reason: 'no-disk-space', fileBytes: 16, freeBytes: 0, neededBytes: 16,
    }, 'note.txt'))
    await expect(mocks.handlers.get(channel)!(event, { projectId: 'a' })).resolves.toEqual({
      ok: false,
      failure: { code: 'capability_execution_failed', reason: 'no-disk-space',
        diskSpace: { fileBytes: 16, freeBytes: 0, neededBytes: 16 } },
    })
  })

  it.each(['nomi:assets:import-file', 'nomi:assets:import-native-file'])('captures the trusted session before any await and rejects revoked publication: %s', async channel => {
    const session = Object.freeze({})
    let current = true
    const capture = { openProjectSession: vi.fn(() => { if (!current) throw new Error('too late'); return session }),
      assertProjectSession: vi.fn((sender, supplied) => {
        expect(sender).toBe(event); expect(supplied).toBe(session)
        if (!current) throw new SurfacePortWireError('project_binding_stale')
      }),
    }
    registerAssetsIpc(createProjectInteractionCapture(capture as unknown as CanvasReadSurfaceIpcCapture, () => undefined))
    mocks.importFile.mockImplementation(async (_payload, options) => { options.assertCurrent(); return { id: 'must-not-publish' } })
    const pending = mocks.handlers.get(channel)!(event, { projectId: 'a', projectBinding: binding, bytes: new Uint8Array([1]), sourcePath: '/native' })
    expect(capture.openProjectSession).toHaveBeenCalledWith(event, binding)
    current = false
    await expect(pending).resolves.toMatchObject({ ok: false, failure: { code: 'project_binding_stale' } })
  })

  it.each(['nomi:assets:import-file', 'nomi:assets:import-native-file'])('checks the session again after publication while finishing the preview: %s', async channel => {
    const session = Object.freeze({})
    let current = true
    const capture = {
      openProjectSession: () => session,
      assertProjectSession: () => { if (!current) throw new SurfacePortWireError('project_binding_stale') },
    }
    registerAssetsIpc(createProjectInteractionCapture(capture as unknown as CanvasReadSurfaceIpcCapture, () => undefined))
    mocks.importFile.mockImplementationOnce(async (_payload, options) => {
      options.assertCurrent()
      const stored = { id: 'published-in-a' }
      // 预览可以放弃，但此时原片已经落到 A。切到 B 后不能把 A 的回执给 B。
      await Promise.resolve()
      current = false
      return stored
    })
    await expect(mocks.handlers.get(channel)!(event, {
      projectId: 'a', projectBinding: binding, requestId: 'published', bytes: new Uint8Array([1]), sourcePath: '/native',
    })).resolves.toMatchObject({ ok: false, failure: { code: 'project_binding_stale' } })
  })

  it('registers before loading the importer and stops only the named import of the sending window', async () => {
    registerAssetsIpc(() => undefined)
    const cancel = mocks.handlers.get('nomi:assets:cancel-import')!
    expect(cancel).toBeTypeOf('function')
    const native = mocks.handlers.get('nomi:assets:import-native-file')!
    const bytes = mocks.handlers.get('nomi:assets:import-file')!
    const other = { ...event, sender: { ...sender, id: 2 } } as unknown as IpcMainInvokeEvent
    const cancelled = { ok: false, failure: { code: 'capability_cancelled' } }
    const first = native(event, { projectId: 'a', requestId: 'early' })
    const stopped = cancel(event, { requestId: 'early' })
    expect(await stopped).toBe(true)
    await expect(first).resolves.toMatchObject(cancelled)
    expect(mocks.importFile).not.toHaveBeenCalled()

    let release!: () => void
    const finish = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<AbortSignal>(resolve => {
      mocks.importFile.mockImplementationOnce(async (_payload, { signal }) => {
        resolve(signal)
        await finish
        signal.throwIfAborted()
        return { id: 'unexpected' }
      })
    })
    const pending = bytes(event, { projectId: 'a', bytes: new Uint8Array([1]), requestId: 'live' })
    const signal = await started
    try {
      mocks.trusted.mockImplementationOnce(() => { throw new Error('untrusted') })
      await expect(async () => cancel(event, { requestId: 'live' })).rejects.toThrow('untrusted')
      expect(await cancel(other, { requestId: 'live' })).toBe(false)
      expect(await cancel(event, { requestId: 'early' })).toBe(false)
      expect(await cancel(event, {})).toBe(false)
      expect(signal.aborted).toBe(false)
      expect(await cancel(event, { requestId: 'live' })).toBe(true)
      expect(signal.aborted).toBe(true)
    } finally { release() }
    await expect(pending).resolves.toMatchObject(cancelled)
    expect(await cancel(event, { requestId: 'live' })).toBe(false)
  })

  it('does not turn explicit project file IO into a current-window-only operation', async () => {
    const capture = { openProjectSession: vi.fn(), assertProjectSession: vi.fn() }
    registerAssetsIpc(createProjectInteractionCapture(capture as unknown as CanvasReadSurfaceIpcCapture, () => undefined))
    mocks.importFile.mockResolvedValue({ id: 'explicit-project-file' })
    await expect(mocks.handlers.get('nomi:assets:import-file')!(event, { projectId: 'a' }))
      .resolves.toEqual({ ok: true, asset: { id: 'explicit-project-file' } })
    expect(capture.openProjectSession).not.toHaveBeenCalled()
  })

  it('binds remote downloads to the trusted session before downloading', async () => {
    const session = Object.freeze({})
    let current = true
    const capture = { openProjectSession: vi.fn(() => session), assertProjectSession: vi.fn(() => {
      if (!current) throw new SurfacePortWireError('project_binding_stale')
    }) }
    registerAssetsIpc(createProjectInteractionCapture(capture as unknown as CanvasReadSurfaceIpcCapture, () => undefined))
    mocks.importRemote.mockImplementation(async (_payload, options) => {
      await Promise.resolve()
      options.assertCurrent()
      return { id: 'must-not-publish' }
    })
    const pending = mocks.handlers.get('nomi:assets:import-remote-url')!(event, { projectId: 'a', projectBinding: binding })
    expect(capture.openProjectSession).toHaveBeenCalledWith(event, binding)
    current = false
    await expect(pending).resolves.toMatchObject({ ok: false, failure: { code: 'project_binding_stale' } })
  })

  it('a child window imports only into its parent window\'s project and loses that authority with the parent session', async () => {
    let parentCurrent = true
    const parent = { binding, surfaceBinding: {} as never, assertCurrent: vi.fn(() => {
      if (!parentCurrent) throw new SurfacePortWireError('project_binding_stale')
    }) }
    const capture = { openProjectSession: vi.fn(), assertProjectSession: vi.fn() }
    registerAssetsIpc(createProjectInteractionCapture(capture as unknown as CanvasReadSurfaceIpcCapture, () => parent))
    mocks.importFile.mockImplementation(async (_payload, options) => { options.assertCurrent(); return { id: 'into-parent-project' } })
    const importFile = mocks.handlers.get('nomi:assets:import-file')!

    await expect(importFile(event, { projectId: 'b', bytes: new Uint8Array([1]) }))
      .resolves.toMatchObject({ ok: false, failure: { code: 'project_binding_stale' } })
    expect(mocks.importFile).not.toHaveBeenCalled()

    await expect(importFile(event, { projectId: 'a', bytes: new Uint8Array([1]) }))
      .resolves.toEqual({ ok: true, asset: { id: 'into-parent-project' } })
    expect(capture.openProjectSession).not.toHaveBeenCalled()

    parentCurrent = false
    await expect(importFile(event, { projectId: 'a', bytes: new Uint8Array([1]) }))
      .resolves.toMatchObject({ ok: false, failure: { code: 'project_binding_stale' } })
  })

  it('refuses a child window import when the parent window has no project session', async () => {
    const refuse = () => { throw Object.assign(new Error('project_identity_unavailable'), { code: 'project_identity_unavailable' }) }
    registerAssetsIpc(createProjectInteractionCapture({} as CanvasReadSurfaceIpcCapture, refuse))
    await expect(mocks.handlers.get('nomi:assets:import-file')!(event, { projectId: 'a', bytes: new Uint8Array([1]) }))
      .resolves.toMatchObject({ ok: false })
    expect(mocks.importFile).not.toHaveBeenCalled()
  })
})
