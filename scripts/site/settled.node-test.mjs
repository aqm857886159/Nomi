import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pageUrl, same } from './settled.mjs'

test('铺到一半认得出来：新页还没有、旧页还是旧的，都算没铺好；全是这一版才算好', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-settled-')), page = (to) => `<a href="${to}">x</a>`
  fs.mkdirSync(path.join(root, 'files')); fs.writeFileSync(path.join(root, 'index.html'), page('/new')); fs.writeFileSync(path.join(root, 'files/a.html'), page('/b'))
  let live = { '/': page('/old') }
  const server = http.createServer((q, r) => { const body = live[q.url]; r.writeHead(body ? 200 : 404); r.end(body ?? '') }).listen(0, '127.0.0.1')
  await new Promise((ok) => server.once('listening', ok))
  const base = `http://127.0.0.1:${server.address().port}`, files = ['index.html', 'files/a.html']
  try {
    assert.deepEqual(files.map(pageUrl), ['/', '/files/a'])
    assert.deepEqual(await same(base, root, files), ['/', '/files/a'])
    live = { '/': page('/new') }; assert.deepEqual(await same(base, root, files), ['/files/a'])
    live = { '/': page('/new'), '/files/a': page('/b') }; assert.deepEqual(await same(base, root, files), [])
  } finally { server.close(); fs.rmSync(root, { recursive: true, force: true }) }
})
