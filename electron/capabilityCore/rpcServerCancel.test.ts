import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const importLocalFileMock = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'documents' ? mockedDocumentsRoot : mockedUserDataRoot),
    getAppPath: () => process.cwd(),
  },
  nativeImage: {
    createFromPath: () => { throw new Error('no nativeImage') },
    createFromBuffer: () => { throw new Error('no nativeImage') },
  },
}))

vi.mock('../assets/localFileImport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../assets/localFileImport')>()
  return {
    ...actual,
    importLocalFile: importLocalFileMock,
  }
})

import { startRpcServer, type RpcServerHandle } from './rpcServer'
import { ensureToken } from './security'
import { dispatch, type DispatchContext } from './dispatcher'
import { dispatchAndEnrich } from './mcpResultEnrichLive'
import { MCP_REQUEST_SIGNAL } from './mcpProtocol'
import { createProductionRunService } from '../productionRun/productionRunService'

const tempRoots: string[] = []
let mockedDocumentsRoot = ''
let mockedUserDataRoot = ''
let server: RpcServerHandle | null = null
let token = ''

function makeTempDir(name = 'nomi-rpc-cancel-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name))
  tempRoots.push(dir)
  return dir
}

beforeEach(async () => {
  vi.stubEnv('NOMI_CAPABILITY_DIR', makeTempDir('nomi-rpc-cancel-cap-'))
  vi.stubEnv('NOMI_PROJECTS_DIR', undefined)
  mockedDocumentsRoot = makeTempDir('nomi-rpc-cancel-docs-')
  mockedUserDataRoot = makeTempDir('nomi-rpc-cancel-user-')
  importLocalFileMock.mockReset()
  token = ensureToken()
  server = await startRpcServer({
    runTask: async () => ({ id: 't', status: 'succeeded', assets: [] }),
  })
})

afterEach(async () => {
  if (server) {
    await server.close()
    server = null
  }
  while (tempRoots.length) {
    fs.rmSync(tempRoots.pop()!, { recursive: true, force: true })
  }
  vi.unstubAllEnvs()
})

describe('capabilityCore/rpcServer cancellation propagation (G5)', () => {
  it('propagates HTTP AbortSignal through dispatchAndEnrich and asset.import while preserving normal requests', async () => {
    const createdRes = await fetch(`http://127.0.0.1:${server!.port}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ method: 'project.create', params: { name: 'cancel-probe' } }),
    })
    expect(createdRes.status).toBe(200)
    const createdBody = (await createdRes.json()) as { ok: boolean; result: { id: string } }
    expect(createdBody.ok).toBe(true)
    const projectId = createdBody.result.id

    const mediaFile = path.join(makeTempDir('nomi-rpc-asset-'), 'frame.png')
    fs.writeFileSync(mediaFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

    // Normal uncancelled import still passes and receives a non-aborted AbortSignal.
    importLocalFileMock.mockResolvedValueOnce({
      id: 'asset-ok',
      name: 'frame.png',
      data: {
        url: 'nomi-local://asset-ok',
        contentType: 'image/png',
        size: 8,
        contentHash: 'h'.repeat(64),
      },
    })
    const okRes = await fetch(`http://127.0.0.1:${server!.port}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ method: 'asset.import', params: { projectId, path: mediaFile } }),
    })
    expect(okRes.status).toBe(200)
    expect(importLocalFileMock).toHaveBeenCalledTimes(1)
    const firstSignal = (importLocalFileMock.mock.calls[0]?.[1] as { signal?: AbortSignal } | undefined)?.signal
    expect(firstSignal).toBeInstanceOf(AbortSignal)
    expect(firstSignal?.aborted).toBe(false)

    // Aborted HTTP request forwards AbortSignal and triggers abort downstream.
    let markStarted!: () => void
    let markAborted!: () => void
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const downstreamAborted = new Promise<void>((resolve) => { markAborted = resolve })
    importLocalFileMock.mockImplementationOnce((_input: unknown, opts?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      markStarted()
      if (!opts?.signal) {
        reject(new Error('missing signal'))
        return
      }
      if (opts.signal.aborted) {
        markAborted()
        reject(Object.assign(new Error('capability_cancelled'), { code: 'capability_cancelled' }))
        return
      }
      opts.signal.addEventListener('abort', () => {
        markAborted()
        reject(Object.assign(new Error('capability_cancelled'), { code: 'capability_cancelled' }))
      }, { once: true })
    }))

    const controller = new AbortController()
    const abortedReq = fetch(`http://127.0.0.1:${server!.port}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ method: 'asset.import', params: { projectId, path: mediaFile } }),
      signal: controller.signal,
    })
    await started
    controller.abort()
    await expect(abortedReq).rejects.toMatchObject({ name: 'AbortError' })
    await downstreamAborted
  })

  it('rejects pre-aborted or mid-dispatch aborted calls at dispatchAndEnrich and dispatch boundaries', async () => {
    const preAborted = new AbortController()
    preAborted.abort()
    const neverCalled = vi.fn(async () => ({ ok: true }))
    await expect(
      dispatchAndEnrich('project.list', {}, { signal: preAborted.signal } as unknown as DispatchContext, neverCalled),
    ).rejects.toMatchObject({ message: 'Request cancelled', httpStatus: 499, code: 'capability_cancelled' })
    expect(neverCalled).not.toHaveBeenCalled()

    const midAbort = new AbortController()
    await expect(
      dispatchAndEnrich(
        'project.list',
        {},
        { signal: midAbort.signal } as unknown as DispatchContext,
        async (_m, _p, ctx) => {
          expect(ctx.signal).toBe(midAbort.signal)
          midAbort.abort()
          return { projects: [] }
        },
      ),
    ).rejects.toMatchObject({ code: 'capability_cancelled' })

    await expect(
      dispatch('ping', {}, { signal: preAborted.signal } as unknown as DispatchContext),
    ).rejects.toMatchObject({ code: 'capability_cancelled' })

    await expect(
      dispatch('ping', {}, {} as unknown as DispatchContext),
    ).resolves.toEqual({ ok: true })
  })

  it('interrupts an in-flight production.events poll before the next read, including symbol-only requests', async () => {
    const controller = new AbortController()
    const params = { projectId: 'p1', runId: 'r1', waitMs: 25_000 }
    Object.defineProperty(params, MCP_REQUEST_SIGNAL, { value: controller.signal })
    const repository = { read: () => params, readEvents: vi.fn(() => []) }
    const productionRuns = createProductionRunService({ repository: repository as never })
    const ctx: DispatchContext = { productionRuns, runTask: vi.fn(), makeGateway: vi.fn(), admitCanvasNodes: null }
    vi.useFakeTimers()
    try {
      const pending = dispatch('production.events', params, ctx)
      await vi.advanceTimersByTimeAsync(0)
      expect(repository.readEvents).toHaveBeenCalledOnce()
      controller.abort()
      const outcome = pending.catch(error => error)
      await vi.advanceTimersByTimeAsync(0)
      expect(await Promise.race([outcome, 'still waiting'])).toMatchObject({ code: 'capability_cancelled' })
      expect(repository.readEvents).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
      await expect(dispatch('ping', params, ctx)).rejects.toMatchObject({ httpStatus: 499 })
      await expect(dispatch('ping', params, { ...ctx, signal: new AbortController().signal })).resolves.toEqual({ ok: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it('skips generation when cancellation arrives during lease verification', async () => {
    const controller = new AbortController()
    const generationContext = vi.fn()
    const verifyLease = vi.fn(async () => {
      controller.abort()
      return { projectId: 'p1' }
    })
    const ctx = { signal: controller.signal, generationContext, projectSession: { authority: { verifyLease } } }
    await expect(dispatch('nomi_get_generation_context', { leaseHandle: 'lease' }, ctx as unknown as DispatchContext))
      .rejects.toMatchObject({ code: 'capability_cancelled' })
    expect(verifyLease).toHaveBeenCalledOnce()
    expect(generationContext).not.toHaveBeenCalled()
  })

  it('advances the cursor when a new event arrives during a live wait', async () => {
    const signal = new AbortController().signal
    const repository = {
      read: () => ({ projectId: 'p1', runId: 'r1' }),
      readEvents: vi.fn().mockReturnValueOnce([]).mockReturnValueOnce([{ cursor: 5, type: 'internal.noise' }]),
    }
    const sleep = vi.fn(async () => {})
    const service = createProductionRunService({ repository: repository as never, sleep })
    await expect(service.readEvents('p1', 'r1', 4, 25_000, signal)).resolves.toEqual({ events: [], nextCursor: 5 })
    expect(sleep).toHaveBeenCalledExactlyOnceWith(250)
    expect(repository.readEvents).toHaveBeenCalledTimes(2)
  })
})
