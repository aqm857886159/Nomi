import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { handleArtifactPreviewHttpRequest } from './artifactPreviewHttpServer'

const roots: string[] = []
const servers: http.Server[] = []

/** 生产里由本机 RPC server 接到请求后转给它；这里只起一个同样转发的壳。 */
async function serve(service: Parameters<typeof handleArtifactPreviewHttpRequest>[2]): Promise<string> {
  const server = http.createServer((req, res) => { void handleArtifactPreviewHttpRequest(req, res, service) })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/production-preview`
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))))
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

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
    const url = await serve(service as never)

    const valid = await fetch(`${url}?preview=valid`, { headers: { Range: 'bytes=2-4' } })
    expect(valid.status).toBe(206)
    expect(valid.headers.get('access-control-allow-origin')).toBe('*')
    expect(valid.headers.get('cache-control')).toBe('private, no-store')
    expect(await valid.text()).toBe('234')

    await expect(fetch(url).then((response) => response.status)).resolves.toBe(404)
    await expect(fetch(`${url}?preview=forged`).then((response) => response.status)).resolves.toBe(404)
  })
})
