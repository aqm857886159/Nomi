import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough, Readable } from 'node:stream'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { handleArtifactPreviewHttpRequest, startArtifactPreviewHttpServer } from './artifactPreviewHttpServer'

const roots: string[] = []
const closes: Array<() => Promise<void>> = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(closes.splice(0).map((close) => close()))
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function waitForStreamClosed(stream: { closed: boolean; once: (event: string, cb: () => void) => unknown }): Promise<void> {
  if (stream.closed) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for preview read stream to close')), 3_000)
    stream.once('close', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

function readFirstChunkThenFail(
  url: string,
  headers: Record<string, string>,
  onFirstChunk: () => void,
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; firstChunk: string; error: Error | null; aborted: boolean }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      let firstChunk = ''
      let triggered = false
      let settled = false
      let streamError: Error | null = null
      const finish = (aborted: boolean) => {
        if (settled) return
        settled = true
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          firstChunk,
          error: streamError,
          aborted,
        })
      }
      res.on('data', (chunk: Buffer) => {
        firstChunk += chunk.toString('utf8')
        if (!triggered) {
          triggered = true
          onFirstChunk()
        }
      })
      res.on('error', (err) => {
        streamError = err
        finish(true)
      })
      res.on('aborted', () => finish(true))
      res.on('close', () => finish(!res.complete))
      res.on('end', () => finish(!res.complete))
    })
    req.on('error', (err) => {
      if (req.destroyed) return
      reject(err)
    })
  })
}

describe('production artifact preview HTTP server', () => {
  it('serves a valid handle to an external host with CORS/range support and fails closed otherwise', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-preview-http-'))
    roots.push(root)
    const filePath = path.join(root, 'clip.mp4')
    fs.writeFileSync(filePath, '0123456789')
    const service = {
      resolveArtifactPreview(token: string) {
        if (token !== 'valid') throw new Error('invalid')
        return { filePath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
      },
    }
    const server = await startArtifactPreviewHttpServer(service as never)
    closes.push(server.close)

    const full = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=valid`)
    expect(full.status).toBe(200)
    expect(full.headers.get('content-length')).toBe('10')
    expect(await full.text()).toBe('0123456789')

    const valid = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=valid`, { headers: { Range: 'bytes=2-4' } })
    expect(valid.status).toBe(206)
    expect(valid.headers.get('content-range')).toBe('bytes 2-4/10')
    expect(valid.headers.get('content-length')).toBe('3')
    expect(valid.headers.get('access-control-allow-origin')).toBe('*')
    expect(valid.headers.get('cache-control')).toBe('private, no-store')
    expect(await valid.text()).toBe('234')

    const headFull = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=valid`, { method: 'HEAD' })
    expect(headFull.status).toBe(200)
    expect(headFull.headers.get('content-length')).toBe('10')
    expect(await headFull.text()).toBe('')

    const headRange = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=valid`, {
      method: 'HEAD',
      headers: { Range: 'bytes=2-4' },
    })
    expect(headRange.status).toBe(206)
    expect(headRange.headers.get('content-range')).toBe('bytes 2-4/10')
    expect(headRange.headers.get('content-length')).toBe('3')
    expect(await headRange.text()).toBe('')

    const badRange = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=valid`, {
      headers: { Range: 'bytes=99-120' },
    })
    expect(badRange.status).toBe(416)
    expect(badRange.headers.get('content-range')).toBe('bytes */10')

    await expect(fetch(`http://127.0.0.1:${server.port}/production-preview`).then((response) => response.status)).resolves.toBe(404)
    await expect(fetch(`http://127.0.0.1:${server.port}/production-preview?preview=forged`).then((response) => response.status)).resolves.toBe(404)
    await expect(fetch(`http://127.0.0.1:${server.port}/production-preview?preview=valid`, { method: 'POST' }).then((response) => response.status)).resolves.toBe(404)
  })

  it('serves a canvas-asset preview token via the same endpoint when production resolution declines (交付④)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-preview-http-asset-'))
    roots.push(root)
    const filePath = path.join(root, 'gen.png')
    fs.writeFileSync(filePath, 'ABCDE')
    const service = {
      // production 解析对 asset token 抛（kind 不符）。
      resolveArtifactPreview(token: string) {
        if (token === 'asset-tok') throw new Error('Preview token kind mismatch')
        throw new Error('invalid')
      },
      // 同一 server 增设 asset 解析器（真实由 App 层用 resolveProjectRelativePath 注入）。
      resolveAssetPreview(token: string) {
        if (token !== 'asset-tok') throw new Error('invalid')
        return { filePath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
      },
    }
    const server = await startArtifactPreviewHttpServer(service as never)
    closes.push(server.close)

    const res = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=asset-tok`)
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(await res.text()).toBe('ABCDE')

    // 两个解析器都拒的 token → 404（fail-closed）。
    await expect(fetch(`http://127.0.0.1:${server.port}/production-preview?preview=nope`).then((r) => r.status)).resolves.toBe(404)
  })

  it.each([
    { label: 'full GET', headers: {} as Record<string, string>, expectedStatus: 200, firstChunk: '0123' },
    { label: 'Range GET', headers: { Range: 'bytes=0-9' }, expectedStatus: 206, firstChunk: '0123' },
  ])('terminates cleanly on mid-stream read error during $label without leaking errors or breaking concurrent/subsequent previews', async ({ headers, expectedStatus, firstChunk }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-preview-midstream-'))
    roots.push(root)
    const brokenPath = path.join(root, 'broken.mp4')
    const healthyPath = path.join(root, 'healthy.mp4')
    fs.writeFileSync(brokenPath, '0123456789')
    fs.writeFileSync(healthyPath, 'ABCDEFGHIJ')

    const failingStream = new PassThrough()
    const concurrentStream = new PassThrough()
    const realCreateReadStream = fs.createReadStream
    let concurrentRequestStarted!: () => void
    const concurrentStartedPromise = new Promise<void>((resolve) => {
      concurrentRequestStarted = resolve
    })

    vi.spyOn(fs, 'createReadStream').mockImplementation(((file: fs.PathLike, options?: Parameters<typeof fs.createReadStream>[1]) => {
      if (String(file) === brokenPath) {
        queueMicrotask(() => failingStream.write(firstChunk))
        return failingStream as unknown as fs.ReadStream
      }
      if (String(file) === healthyPath && !concurrentStream.writableEnded) {
        concurrentRequestStarted()
        queueMicrotask(() => concurrentStream.write('ABCDE'))
        return concurrentStream as unknown as fs.ReadStream
      }
      return realCreateReadStream(file, options)
    }) as typeof fs.createReadStream)

    const service = {
      resolveArtifactPreview(token: string) {
        if (token === 'broken') return { filePath: brokenPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        if (token === 'healthy') return { filePath: healthyPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        throw new Error('invalid')
      },
    }
    const server = await startArtifactPreviewHttpServer(service as never)
    closes.push(server.close)

    const uncaught: unknown[] = []
    const unhandled: unknown[] = []
    const onUncaught = (err: unknown) => uncaught.push(err)
    const onUnhandled = (err: unknown) => unhandled.push(err)
    process.on('uncaughtException', onUncaught)
    process.on('unhandledRejection', onUnhandled)

    try {
      const concurrentFetch = fetch(`http://127.0.0.1:${server.port}/production-preview?preview=healthy`)
      await concurrentStartedPromise

      const brokenResult = await readFirstChunkThenFail(
        `http://127.0.0.1:${server.port}/production-preview?preview=broken`,
        headers,
        () => {
          failingStream.destroy(new Error('EIO: simulated mid-stream disk read failure'))
        },
      )

      expect(brokenResult.statusCode).toBe(expectedStatus)
      expect(brokenResult.firstChunk).toBe(firstChunk)
      expect(brokenResult.aborted).toBe(true)
      await waitForStreamClosed(failingStream)
      expect(failingStream.destroyed).toBe(true)
      expect(failingStream.closed).toBe(true)

      // Finish the concurrent healthy transfer after the broken stream failed.
      concurrentStream.end('FGHIJ')
      const concurrentRes = await concurrentFetch
      expect(concurrentRes.status).toBe(200)
      expect(await concurrentRes.text()).toBe('ABCDEFGHIJ')

      // A brand-new subsequent preview request on the same server stays healthy.
      const subsequentRes = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=healthy`, {
        headers: { Range: 'bytes=2-6' },
      })
      expect(subsequentRes.status).toBe(206)
      expect(await subsequentRes.text()).toBe('CDEFG')

      expect(uncaught).toEqual([])
      expect(unhandled).toEqual([])
    } finally {
      process.off('uncaughtException', onUncaught)
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it.each([
    { label: 'full GET', headers: {} as Record<string, string>, expectedStatus: 200 },
    { label: 'Range GET', headers: { Range: 'bytes=0-9' }, expectedStatus: 206 },
  ])('destroys read stream and releases resources when client aborts mid-stream during $label', async ({ headers, expectedStatus }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-preview-abort-'))
    roots.push(root)
    const slowPath = path.join(root, 'slow.mp4')
    const healthyPath = path.join(root, 'healthy.mp4')
    fs.writeFileSync(slowPath, '0123456789')
    fs.writeFileSync(healthyPath, 'WXYZ')

    const slowStream = new PassThrough()
    const realCreateReadStream = fs.createReadStream
    vi.spyOn(fs, 'createReadStream').mockImplementation(((file: fs.PathLike, options?: Parameters<typeof fs.createReadStream>[1]) => {
      if (String(file) === slowPath) {
        queueMicrotask(() => slowStream.write('0123'))
        return slowStream as unknown as fs.ReadStream
      }
      return realCreateReadStream(file, options)
    }) as typeof fs.createReadStream)

    const service = {
      resolveArtifactPreview(token: string) {
        if (token === 'slow') return { filePath: slowPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        if (token === 'healthy') return { filePath: healthyPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        throw new Error('invalid')
      },
    }
    const server = await startArtifactPreviewHttpServer(service as never)
    closes.push(server.close)

    await new Promise<void>((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${server.port}/production-preview?preview=slow`, { headers }, (res) => {
        expect(res.statusCode).toBe(expectedStatus)
        res.once('data', () => {
          req.destroy()
          resolve()
        })
      })
      req.on('error', (err) => {
        if (req.destroyed) return
        reject(err)
      })
    })

    await waitForStreamClosed(slowStream)
    expect(slowStream.destroyed).toBe(true)
    expect(slowStream.closed).toBe(true)

    const nextRes = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=healthy`)
    expect(nextRes.status).toBe(200)
    expect(await nextRes.text()).toBe('WXYZ')
  })

  it('returns 404 without double headers if the file becomes unreadable before headers are sent', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-preview-open-fail-'))
    roots.push(root)
    const vanishedPath = path.join(root, 'vanished.mp4')
    fs.writeFileSync(vanishedPath, '0123456789')

    const realCreateReadStream = fs.createReadStream
    const missingRealPath = path.join(root, 'does-not-exist-at-open.mp4')
    vi.spyOn(fs, 'createReadStream').mockImplementationOnce(((_file, options) =>
      realCreateReadStream(missingRealPath, options)) as typeof fs.createReadStream)

    const service = {
      resolveArtifactPreview(token: string) {
        if (token === 'vanished') return { filePath: vanishedPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        throw new Error('invalid')
      },
    }
    const server = await startArtifactPreviewHttpServer(service as never)
    closes.push(server.close)

    const res = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=vanished`)
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('Production preview not found')
  })

  it.each([
    { label: 'full GET', headers: {} as Record<string, string> },
    { label: 'Range GET', headers: { Range: 'bytes=0-4' } },
  ])('absorbs delayed async open rejection after premature client disconnect during $label without uncaught errors', async ({ headers }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-preview-open-race-'))
    roots.push(root)
    const targetPath = path.join(root, 'race.mp4')
    const healthyPath = path.join(root, 'healthy.mp4')
    fs.writeFileSync(targetPath, '0123456789')
    fs.writeFileSync(healthyPath, 'HEALTHY')

    let markStreamCreated!: () => void
    const streamCreated = new Promise<void>((resolve) => {
      markStreamCreated = resolve
    })
    const pendingStream = new Readable({
      read() {},
      destroy(_err, cb) {
        // Simulate an in-flight async fs.open failing with ENOENT after the client has disconnected.
        setTimeout(() => {
          cb(Object.assign(new Error('ENOENT: delayed open failure after client disconnect'), { code: 'ENOENT' }))
        }, 20)
      },
    }) as unknown as fs.ReadStream
    Object.defineProperty(pendingStream, 'pending', { value: true, configurable: true })

    const realCreateReadStream = fs.createReadStream
    vi.spyOn(fs, 'createReadStream').mockImplementation(((file: fs.PathLike, options?: Parameters<typeof fs.createReadStream>[1]) => {
      if (String(file) === targetPath) {
        markStreamCreated()
        return pendingStream
      }
      return realCreateReadStream(file, options)
    }) as typeof fs.createReadStream)

    const service = {
      resolveArtifactPreview(token: string) {
        if (token === 'race') return { filePath: targetPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        if (token === 'healthy') return { filePath: healthyPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        throw new Error('invalid')
      },
    }
    const server = await startArtifactPreviewHttpServer(service as never)
    closes.push(server.close)

    const uncaught: unknown[] = []
    const unhandled: unknown[] = []
    const onUncaught = (err: unknown) => uncaught.push(err)
    const onUnhandled = (err: unknown) => unhandled.push(err)
    process.on('uncaughtException', onUncaught)
    process.on('unhandledRejection', onUnhandled)

    try {
      const req = http.get(`http://127.0.0.1:${server.port}/production-preview?preview=race`, { headers })
      req.on('error', () => {
        // Expected on client-side req.destroy()
      })
      await streamCreated
      req.destroy()

      await waitForStreamClosed(pendingStream)
      expect(pendingStream.destroyed).toBe(true)
      expect(pendingStream.closed).toBe(true)

      const healthyRes = await fetch(`http://127.0.0.1:${server.port}/production-preview?preview=healthy`)
      expect(healthyRes.status).toBe(200)
      expect(await healthyRes.text()).toBe('HEALTHY')

      expect(uncaught).toEqual([])
      expect(unhandled).toEqual([])
    } finally {
      process.off('uncaughtException', onUncaught)
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it.each([
    { label: 'full GET', headers: {} as Record<string, string>, expectedStatus: 200 },
    { label: 'Range GET', headers: { Range: 'bytes=0-9' }, expectedStatus: 206 },
  ])('never double-writes response headers on mid-stream error during $label and preserves 404/empty-file semantics', async ({ headers, expectedStatus }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-preview-headers-'))
    roots.push(root)
    const filePath = path.join(root, 'clip.mp4')
    const emptyPath = path.join(root, 'empty.mp4')
    const missingPath = path.join(root, 'missing.mp4')
    fs.writeFileSync(filePath, '0123456789')
    fs.writeFileSync(emptyPath, '')

    const service = {
      resolveArtifactPreview(token: string) {
        if (token === 'clip') return { filePath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        if (token === 'empty') return { filePath: emptyPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        if (token === 'missing') return { filePath: missingPath, expiresAt: new Date(Date.now() + 60_000).toISOString() }
        throw new Error('invalid')
      },
    }

    const failingStream = new PassThrough()
    const realCreateReadStream = fs.createReadStream
    vi.spyOn(fs, 'createReadStream').mockImplementation(((file: fs.PathLike, options?: Parameters<typeof fs.createReadStream>[1]) => {
      if (String(file) === filePath) return failingStream as unknown as fs.ReadStream
      return realCreateReadStream(file, options)
    }) as typeof fs.createReadStream)

    const writeHeadCalls: number[] = []
    let handledPromise!: Promise<boolean>
    const rawServer = http.createServer((req, res) => {
      const origWriteHead = res.writeHead.bind(res)
      res.writeHead = ((statusCode: number, ...rest: unknown[]) => {
        writeHeadCalls.push(statusCode)
        return (origWriteHead as (...args: unknown[]) => http.ServerResponse)(statusCode, ...rest)
      }) as typeof res.writeHead
      handledPromise = handleArtifactPreviewHttpRequest(req, res, service as never)
      void handledPromise
    })
    await new Promise<void>((resolve) => rawServer.listen(0, '127.0.0.1', resolve))
    closes.push(() => new Promise<void>((resolve) => {
      rawServer.close(() => resolve())
      rawServer.closeAllConnections()
    }))
    const { port } = rawServer.address() as { port: number }

    queueMicrotask(() => failingStream.write('0123'))
    const result = await readFirstChunkThenFail(
      `http://127.0.0.1:${port}/production-preview?preview=clip`,
      headers,
      () => failingStream.destroy(new Error('EIO: disk failure after headers')),
    )
    expect(result.statusCode).toBe(expectedStatus)
    expect(result.aborted).toBe(true)
    await expect(handledPromise).resolves.toBe(true)
    await waitForStreamClosed(failingStream)
    expect(failingStream.closed).toBe(true)
    expect(writeHeadCalls).toEqual([expectedStatus])

    const emptyRes = await fetch(`http://127.0.0.1:${port}/production-preview?preview=empty`)
    expect(emptyRes.status).toBe(200)
    expect(emptyRes.headers.get('content-length')).toBe('0')
    expect(await emptyRes.text()).toBe('')

    const emptyRangeRes = await fetch(`http://127.0.0.1:${port}/production-preview?preview=empty`, {
      headers: { Range: 'bytes=0-0' },
    })
    expect(emptyRangeRes.status).toBe(416)
    expect(emptyRangeRes.headers.get('content-range')).toBe('bytes */0')

    const missingRes = await fetch(`http://127.0.0.1:${port}/production-preview?preview=missing`)
    expect(missingRes.status).toBe(404)
  })
})
