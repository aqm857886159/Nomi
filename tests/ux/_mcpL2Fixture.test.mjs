import http from 'node:http'
import { Readable } from 'node:stream'
import fs from 'node:fs'
import { beforeAll, expect, it, vi } from 'vitest'
import { startFakeApimartServer } from './_mcpL2Fixture.mjs'

let emitRequest
// Run the actual HTTP listener in memory so unit tests need neither a port nor an Electron session.
function request(url, body) {
  const req = Readable.from(body ? [JSON.stringify(body)] : [])
  req.url = new URL(url, 'http://fixture').pathname
  req.method = body ? 'POST' : 'GET'
  return new Promise(resolve => emitRequest(req, {
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(bytes) { resolve(new Response(bytes, this)) },
  }))
}
beforeAll(async () => {
  vi.spyOn(http.Server.prototype, 'listen').mockImplementation(function (_port, _host, ready) {
    emitRequest = this.emit.bind(this, 'request')
    this.address = () => ({ port: 1234 })
    ready()
    return this
  })
  const write = fs.writeFileSync
  vi.spyOn(fs, 'writeFileSync').mockImplementation((path, ...args) => {
    if (!String(path).endsWith('reference.png')) return write(path, ...args)
  })
  try {
    await startFakeApimartServer()
  } finally {
    vi.restoreAllMocks()
  }
})

async function generate(body, kind = 'images') {
  const submit = await request(`/v1/${kind}/generations`, body)
  const [{ task_id: id }] = (await submit.json()).data
  return (await (await request('/v1/tasks/' + id)).json()).data
}

it.each([
  [{ size: '16:9' }, 32, 18],
  [{ size: '9:16' }, 18, 32],
  [{ size: '1920x1080' }, 32, 18],
  [{ size: '4:3' }, 24, 18],
  [{ size: '4:5' }, 16, 20],
  [{ size: '21:9' }, 42, 18],
  [{ size: '3:2' }, 24, 16],
  [{ size: '2:3' }, 16, 24],
  [{ size: 'auto', aspect_ratio: '3:4' }, 18, 24],
  [{ aspect_ratio: '1:1' }, 16, 16],
  [{}, 16, 16],
])('serves the requested image aspect for %j', async (body, width, height) => {
  const [url] = (await generate(body)).result.images[0].url
  const response = await request(url)
  expect(response.headers.get('content-type')).toBe('image/png')
  const bytes = Buffer.from(await response.arrayBuffer())
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([width, height])
  expect(new URL(url).pathname).toBe(Object.keys(body).length ? `/fixture/image-${width}x${height}.png` : '/fixture/image.png')
})

it('keeps split layers, videos, posters and failures independent of image size', async () => {
  const size = '16:9'
  const layers = await generate({ size, layer_decomposition: true })
  expect(layers.result.images[0].url.map(url => new URL(url).pathname))
    .toEqual(['/fixture/layer-0.png', '/fixture/layer-1.png', '/fixture/layer-2.png'])
  const video = (await generate({ size }, 'videos')).result.videos[0]
  expect(new URL(video.url[0]).pathname).toBe('/fixture/video.mp4')
  expect(new URL(video.thumbnail_url).pathname).toBe('/fixture/poster.png')
  expect(await generate({ size, prompt: '[fail-content-policy]' })).toMatchObject({
    status: 'failed', error: { code: 'content_policy_violation' },
  })
  expect(await generate({ size, prompt: '[fail-upstream]' })).toMatchObject({ status: 'failed', cost: 0 })
})
