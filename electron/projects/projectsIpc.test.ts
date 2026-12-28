import { EventEmitter } from 'node:events'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ handle: vi.fn(), guard: vi.fn(), log: vi.fn(), lstat: vi.fn() }))
vi.mock('node:fs/promises', async (original) => ({ ...await original<typeof import('node:fs/promises')>(), lstat: mocks.lstat }))
// Pre-fix runs must never create an actual operating-system subscription.
vi.mock('node:fs', async (original) => ({ ...await original<typeof import('node:fs')>(), watch: () => { throw new Error('unexpected directory subscription') } }))
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => path.resolve('synthetic-settings') }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('../ipcSenderGuard', () => ({ assertTrustedSender: mocks.guard }))
vi.mock('./repository', () => ({ projectDirById: vi.fn() }))
vi.mock('./projectCanvasWrite', () => ({ applyCanvasNodePatch: vi.fn() }))
vi.mock('../logging/logger', () => ({ logError: mocks.log }))
import { registerProjectsIpc } from './projectsIpc'
import { WORKSPACE_MANIFEST_BUSY_ERROR_NAME } from '../shared/contracts/workspaceBusy'

beforeEach(() => vi.clearAllMocks())
const metadata = (inode: bigint) => ({ dev: 1n, ino: inode, size: 12n, mtimeNs: 13n, ctimeNs: 14n })
const mainWindow = () => Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
const missing = Object.assign(new Error('missing'), { code: 'ENOENT' })
function listRoute() {
  const list = vi.fn(async () => ['original list'])
  registerProjectsIpc({
    registerSyncIpc: vi.fn(), listProjects: list, createProject: vi.fn(), readProject: vi.fn(),
    readProjectAsync: vi.fn(), saveProject: vi.fn(), deleteProject: vi.fn(), diagnoseProject: vi.fn(), recoverProject: vi.fn(),
  })
  const read = mocks.handle.mock.calls.find(([name]) => name === 'nomi:projects:list-async')![1]
  return { list, read }
}

describe('recent workspaces updates', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.lstat.mockReset().mockResolvedValue(metadata(1n))
  })
  afterEach(() => { vi.useRealTimers() })

  it('shares one file check across trusted readers and catches replacement at unchanged size and mtime', async () => {
    const a = mainWindow(), b = mainWindow()
    const { list, read } = listRoute()
    try {
      mocks.guard.mockImplementationOnce(() => { throw new Error('untrusted') })
      expect(() => read({ sender: a })).toThrow('untrusted')
      expect(mocks.lstat).not.toHaveBeenCalled()
      expect(list).not.toHaveBeenCalled()
      await read({ sender: a })
      await read({ sender: a })
      await read({ sender: b })
      expect(mocks.lstat).toHaveBeenCalledTimes(1)
      expect(mocks.lstat.mock.invocationCallOrder[0]).toBeLessThan(list.mock.invocationCallOrder[0]!)
      expect(a.listenerCount('destroyed')).toBe(1)
      await vi.advanceTimersByTimeAsync(1000)
      expect(a.send).not.toHaveBeenCalled()
      mocks.lstat.mockResolvedValue(metadata(2n))
      await vi.advanceTimersByTimeAsync(1000)
      expect(a.send.mock.calls).toEqual([['nomi:projects:changed']])
      expect(b.send.mock.calls).toEqual(a.send.mock.calls)
      expect(list).toHaveBeenCalledTimes(3)
      a.emit('destroyed')
      mocks.lstat.mockResolvedValue(metadata(3n))
      await vi.advanceTimersByTimeAsync(1000)
      expect(a.send).toHaveBeenCalledTimes(1)
      expect(b.send).toHaveBeenCalledTimes(2)
      for (const args of mocks.lstat.mock.calls) {
        expect(args).toEqual([path.resolve('synthetic-settings', 'recent-workspaces.json'), { bigint: true }])
      }
      b.emit('destroyed')
      expect(vi.getTimerCount()).toBe(0)
    } finally { a.emit('destroyed'); b.emit('destroyed') }
  })

  it('does not block a read, overlap a slow probe or notify a new window from a stale probe', async () => {
    const a = mainWindow(), b = mainWindow()
    const { read } = listRoute()
    let releaseA!: (value: unknown) => void, releaseB!: (value: unknown) => void
    mocks.lstat.mockReturnValueOnce(new Promise(resolve => { releaseA = resolve }))
      .mockReturnValueOnce(new Promise(resolve => { releaseB = resolve }))
    try {
      await expect(read({ sender: a })).resolves.toEqual(['original list'])
      await vi.advanceTimersByTimeAsync(2000)
      a.emit('destroyed')
      await expect(read({ sender: b })).resolves.toEqual(['original list'])
      expect(mocks.lstat).toHaveBeenCalledTimes(1)
      releaseA(metadata(99n))
      await vi.advanceTimersByTimeAsync(500)
      expect(a.send).not.toHaveBeenCalled()
      expect(b.send).not.toHaveBeenCalled()
      expect(mocks.lstat).toHaveBeenCalledTimes(2)
      // B read before its baseline arrived. Refresh once to close that gap, then stay quiet.
      releaseB(metadata(1n))
      await vi.advanceTimersByTimeAsync(1500)
      expect(b.send.mock.calls).toEqual([['nomi:projects:changed']])
    } finally { a.emit('destroyed'); b.emit('destroyed') }
    expect(vi.getTimerCount()).toBe(0)
  })

  it('distinguishes absence from a temporary probe error, including first creation and removal', async () => {
    const sender = mainWindow()
    const { read } = listRoute()
    mocks.lstat.mockRejectedValueOnce(missing)
    try {
      await expect(read({ sender })).resolves.toEqual(['original list'])
      await vi.advanceTimersByTimeAsync(1000)
      expect(sender.send).toHaveBeenCalledTimes(1)
      mocks.lstat.mockRejectedValueOnce(Object.assign(new Error('private directory'), { code: 'EPERM' }))
      await vi.advanceTimersByTimeAsync(1000)
      expect(sender.send).toHaveBeenCalledTimes(1)
      mocks.lstat.mockRejectedValue(missing)
      await vi.advanceTimersByTimeAsync(1000)
      expect(sender.send).toHaveBeenCalledTimes(2)
      expect(JSON.stringify(mocks.log.mock.calls)).not.toContain('private directory')
    } finally { sender.emit('destroyed') }
  })
})

function handler(saveProject: () => unknown) {
  registerProjectsIpc({ registerSyncIpc: vi.fn(), listProjects: vi.fn(), createProject: vi.fn(), readProject: vi.fn(), readProjectAsync: vi.fn(), saveProject, deleteProject: vi.fn(), diagnoseProject: vi.fn(), recoverProject: vi.fn() })
  return mocks.handle.mock.calls.find(([channel]) => channel === 'nomi:projects:save-async')![1]
}
it('desktop creation rejects untrusted senders and renderer paths before dispatch', async () => {
  const createProject = vi.fn(async () => ({ id: 'created' }))
  const registerSyncIpc = vi.fn()
  registerProjectsIpc({ registerSyncIpc, listProjects: vi.fn(), createProject, readProject: vi.fn(), readProjectAsync: vi.fn(), saveProject: vi.fn(), deleteProject: vi.fn(), diagnoseProject: vi.fn(), recoverProject: vi.fn() })
  expect(registerSyncIpc.mock.calls.some(([channel]) => channel === 'nomi:projects:create')).toBe(false)
  const create = mocks.handle.mock.calls.find(([channel]) => channel === 'nomi:projects:create')![1]
  mocks.guard.mockImplementationOnce(() => { throw new Error('untrusted sender') })
  await expect(create({}, {})).rejects.toThrow('untrusted sender')
  await expect(create({}, { rootPath: 'custom' })).rejects.toThrow('nomi:workspace:open-folder')
  expect(createProject).not.toHaveBeenCalled()
  await expect(create({}, { name: 'cut' })).resolves.toEqual({ id: 'created' })
  expect(createProject).toHaveBeenCalledExactlyOnceWith({ name: 'cut' })
})

const MATRIX = [
  ['EBUSY', Object.assign(new Error('private /Users/private/project'), { code: 'EBUSY', errno: -16, syscall: 'rename', path: '/Users/private/project' })],
  ['EPERM', Object.assign(new Error('private path'), { code: 'EPERM', errno: -1, syscall: 'open' })],
  ['ENOSPC', Object.assign(new Error('private path'), { code: 'ENOSPC', errno: -28, syscall: 'write' })],
  ['workspace-busy', Object.assign(new Error('private lock path'), { name: WORKSPACE_MANIFEST_BUSY_ERROR_NAME })],
  ['binding-stale', new Error('project_binding_stale')],
] as const
describe('save handler envelopes retain only closed structural facts', () => {
  it.each(MATRIX)('%s returns typed failure instead of throwing', async (code, error) => {
    const save = vi.fn(async () => { throw error })
    const result = await handler(save)({}, 'project', {})
    const kind = { EBUSY: 'in-use', EPERM: 'write-denied', ENOSPC: 'disk-full', 'workspace-busy': 'workspace-busy', 'binding-stale': 'binding-stale' }[code]
    expect(result).toEqual({ ok: false, error: 'project-save-failed', reason: {
      kind, code: code.startsWith('E') ? code : null, errno: 'errno' in error ? error.errno : null,
      syscall: 'syscall' in error ? error.syscall : null, stage: 'save-project',
    } })
    expect(mocks.guard).toHaveBeenCalledOnce()
    expect(JSON.stringify(result)).not.toContain('private')
    expect(mocks.log).toHaveBeenCalledWith('workspace', 'project-save-rejected', undefined, expect.objectContaining({ channel: 'nomi:projects:save-async', reason: kind }))
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain('private')
  })
  it.each(['EACCES', 'ENOENT'])('also preserves %s with the same errno reason table', async code => {
    const result = await handler(() => { throw Object.assign(new Error('private'), { code, errno: -13, syscall: 'open' }) })({}, 'project', {})
    expect(result.reason).toMatchObject({ code, kind: code === 'EACCES' ? 'write-denied' : 'not-found' })
  })
  it('awaits the save receipt before reporting success', async () => {
    let finish!: (value: unknown) => void
    const result = handler(() => new Promise(resolve => { finish = resolve }))({}, 'project', {})
    finish({ id: 'project', revision: 2 })
    await expect(result).resolves.toEqual({ ok: true, value: { id: 'project', revision: 2 } })
  })
  it('denies an untrusted caller without running the save, still returning an envelope', async () => {
    mocks.guard.mockImplementationOnce(() => { throw new Error('private sender URL') })
    const save = vi.fn()
    const result = await handler(save)({}, 'project', {})
    expect(result.reason).toMatchObject({ kind: 'unknown', stage: 'authorize' })
    expect(save).not.toHaveBeenCalled()
  })
  it('unknown error facts cannot expose paths through code, syscall, or message', async () => {
    const result = await handler(() => { throw { code: '/private/key', errno: Infinity, syscall: '/private/syscall', message: '/private/error' } })({}, 'project', {})
    expect(result.reason).toEqual({ kind: 'unknown', stage: 'save-project', code: null, errno: null, syscall: null })
  })
})
