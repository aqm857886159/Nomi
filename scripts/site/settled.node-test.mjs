import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { makeTempDir } from '../_test-temp.mjs'
import { pageUrl, same } from './settled.mjs'

test('铺到一半认得出来：新页还没有、旧页还是旧的，都算没铺好；全是这一版才算好', async () => {
  const root = makeTempDir('nomi-settled-'), page = (to) => `<a href="${to}">x</a>`
  fs.mkdirSync(path.join(root, 'files')); fs.writeFileSync(path.join(root, 'index.html'), page('/new')); fs.writeFileSync(path.join(root, 'files/a.html'), page('/b'))
  let live = { '/': page('/old') }
  const server = http.createServer((q, r) => { const body = live[q.url]; r.writeHead(body ? 200 : 404); r.end(body ?? '') }).listen(0, '127.0.0.1')
  await new Promise((ok) => server.once('listening', ok))
  const base = `http://127.0.0.1:${server.address().port}`, files = ['index.html', 'files/a.html']
  try {
    assert.equal(pageUrl('en/index.html'), '/en/')
    assert.deepEqual(files.map(pageUrl), ['/', '/files/a'])
    assert.deepEqual(await same(base, root, files), ['/', '/files/a'])
    live = { '/': page('/new') }; assert.deepEqual(await same(base, root, files), ['/files/a'])
    live = { '/': page('/new'), '/files/a': page('/b') }; assert.deepEqual(await same(base, root, files), [])

    const media = (video, script) => `<video poster="/same.jpg" src="${video}"></video><script src="${script}"></script>`
    fs.writeFileSync(path.join(root, 'index.html'), media('/new.mp4', '/new.js'))
    live['/'] = media('/old.mp4', '/new.js')
    assert.deepEqual(await same(base, root, files), ['/'])
    live['/'] = media('/new.mp4', '/old.js')
    assert.deepEqual(await same(base, root, files), ['/'])
    live['/'] = media('/new.mp4', '/new.js')
    assert.deepEqual(await same(base, root, files), [])
  } finally { server.close(); fs.rmSync(root, { recursive: true, force: true }) }
})

test('没有任何页面可比较不能报已铺好', () => {
  const run = spawnSync(process.execPath, ['scripts/site/settled.mjs', '--once', 'http://127.0.0.1'], { input: '', encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.match(run.stderr, /没有待核对页面/)
})
