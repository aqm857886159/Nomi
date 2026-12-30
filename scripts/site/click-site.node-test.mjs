import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'

// 同一种毛病的五个样子：每种都得报出来。以前的检查只认 / 开头的，相对地址全漏。
const pages = {
  '/': '<a href="/a">好的</a><a href="guide/x.md">相对</a><a href="/no">绝对</a><a href="/a#nope">锚点</a><img src="gone.webp"><video src="/clips/none.mp4"></video>',
  '/a': '<h2 id="ok">在</h2><a href="./">回去</a><a href="#ok">锚点</a>',
}
const run = async (site, type = 'text/html') => {
  const server = http.createServer((q, r) => { const body = site[q.url.replace(/^\/(en|ja)\/$/, '/')]; r.writeHead(body ? 200 : 404, { 'content-type': type }); r.end(q.method === 'HEAD' ? '' : body) }).listen(0, '127.0.0.1')
  const requests = []
  server.on('request', (q) => requests.push(q.url))
  await new Promise((done) => server.once('listening', done))
  const child = spawn(process.execPath, ['scripts/site/click-site.mjs', `http://127.0.0.1:${server.address().port}`, '--links-only'])
  let out = ''; child.stdout.on('data', (d) => { out += d }); const code = await new Promise((done) => child.once('exit', done)); server.close()
  return { code, out, requests }
}

test('相对地址、绝对地址、锚点、图片、视频，哪种打不开都报红', async () => {
  const { code, out } = await run(pages)
  assert.equal(code, 1)
  for (const bad of ['/guide/x.md', '/no', '#nope', '/gone.webp', '/clips/none.mp4']) assert.match(out, new RegExp(bad))
})

test('全都打得开就放行', async () => assert.equal((await run({ '/': '<a href="../a">相对</a>', '/a': '<a href="/">回</a>' })).code, 0))

test('三个首页只返回 200 文本时，不能把空巡检当作通过', async () => {
  const { code, out } = await run({ '/': 'ok' }, 'text/plain')
  assert.equal(code, 1)
  assert.match(out, /首页未读到 HTML/)
})

test('封面和视频分开查，外部脚本只查一次，不访问行内示例和注释', async () => {
  const { code, out, requests } = await run({
    '/': [
      '<video poster="/ok.jpg" src="/gone.mp4" preload="none"></video>',
      '<video src="/ok.mp4" poster="/gone.jpg"></video>',
      '<script src="/gone.js"></script>',
      '<script>const sample = `<img src="/inline.png">`</script>',
      '<!-- <img src="/comment.png"> -->',
      '<a href="#missing">jump</a>',
    ].join(''),
    '/ok.jpg': 'poster',
    '/ok.mp4': 'video',
  })
  assert.equal(code, 1)
  assert.match(out, /#missing/)
  for (const url of ['/gone.mp4', '/gone.jpg', '/gone.js']) {
    assert.ok(out.includes('404 ' + url + ' '), out)
    assert.equal(requests.filter((v) => v === url).length, 1)
  }
  assert.ok(!requests.includes('/inline.png') && !requests.includes('/comment.png'))
})

test('单独跑也读代理设置：要走代理才连得上预览地址的电脑不会误报打不开', async () => {
  let asked = 0
  const refuse = (q, r) => { asked++; r.writeHead(502); r.end() }
  const proxy = http.createServer(refuse).on('connect', (q, socket) => { asked++; socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n') }).listen(0, '127.0.0.1')
  await new Promise((done) => proxy.once('listening', done))
  const url = `http://127.0.0.1:${proxy.address().port}`
  const env = { ...process.env, HTTP_PROXY: url, http_proxy: url }
  for (const name of ['NODE_USE_ENV_PROXY', 'NO_PROXY', 'no_proxy']) delete env[name]
  const child = spawn(process.execPath, ['scripts/site/click-site.mjs', 'http://preview.invalid', '--links-only'], { env })
  const code = await new Promise((done) => child.once('exit', done)); proxy.close()
  assert.equal(code, 1)
  assert.ok(asked > 0, '请求没有经过代理')
})
