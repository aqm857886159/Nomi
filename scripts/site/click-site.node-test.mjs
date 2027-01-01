import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { homepageClientJs } from '../marketing/client.mjs'
import { downloadUrls } from '../marketing/downloads.mjs'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'

// 同一种毛病的五个样子：每种都得报出来。以前的检查只认 / 开头的，相对地址全漏。
const pages = {
  '/': '<a href="/a">好的</a><a href="guide/x.md">相对</a><a href="/no">绝对</a><a href="/a#nope">锚点</a><img src="gone.webp"><video src="/clips/none.mp4"></video>',
  '/a': '<h2 id="ok">在</h2><a href="./">回去</a><a href="#ok">锚点</a>',
}
// 页面之外的两样默认是好的：安装包给得出第一个字节，线上站点地图里只有首页。每条测试只弄坏自己那一样。
const goodInstaller = (q, r) => { r.writeHead(206, { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-0/277063189' }); r.end('N') }
const noMoves = path.join(makeTempDir('click-moved-'), '_redirects'); fs.writeFileSync(noMoves, '') // 搬家表也默认是空的
const sitemap = (...paths) => paths.map((p) => `<url><loc>https://nomiaqm.com${p}</loc></url>`).join('')
const run = async (site, type = 'text/html', { installer = goodInstaller, live = sitemap('/'), moved = '' } = {}) => {
  const redirects = moved ? path.join(makeTempDir('click-moved-'), '_redirects') : noMoves; fs.writeFileSync(redirects, moved)
  const server = http.createServer((q, r) => {
    if (q.url.startsWith('/download/') || q.url.startsWith('/files/')) return installer(q, r)
    if (q.url === '/sitemap.xml') { r.writeHead(live ? 200 : 503); return r.end(live) }
    const body = site[q.url.replace(/^\/(en|ja)\/$/, '/')]
    if (body?.drop) return q.socket.destroy()
    if (body?.to) { r.writeHead(301, { location: body.to }); return r.end() }
    r.writeHead(body ? 200 : 404, { 'content-type': type }); r.end(q.method === 'HEAD' ? '' : body)
  }).listen(0, '127.0.0.1')
  const requests = []
  server.on('request', (q) => requests.push(q.url))
  await new Promise((done) => server.once('listening', done))
  const url = `http://127.0.0.1:${server.address().port}`
  const child = spawn(process.execPath, ['scripts/site/click-site.mjs', url, '--links-only', `--live=${url}`, `--redirects=${redirects}`, '--again=0.1,0.1'])
  let out = ''; child.stdout.on('data', (d) => { out += d }); const code = await new Promise((done) => child.once('exit', done)); server.close()
  return { code, out, requests }
}

test('相对地址、绝对地址、锚点、图片、视频，哪种打不开都报红', async () => {
  const { code, out } = await run(pages)
  assert.equal(code, 1)
  for (const bad of ['/guide/x.md', '/no', '#nope', '/gone.webp', '/clips/none.mp4']) assert.match(out, new RegExp(bad))
})

test('全都打得开就放行', async () => assert.equal((await run({ '/': '<a href="../a">相对</a>', '/a': '<a href="/">回</a>' })).code, 0))

test('断线一秒多再好，不算打不开；一直断，写出断线的原因', async () => {
  let first = 0
  const flaky = (until) => ({ get '/font.woff2'() { first ||= Date.now(); return Date.now() - first < until ? { drop: true } : 'ok' }, '/': '<img src="/font.woff2">' })
  assert.equal((await run(flaky(1500))).code, 0)
  first = 0
  assert.match((await run(flaky(Infinity))).out, /断线，隔开三轮都没连上：(ECONNRESET|UND_ERR_SOCKET|other side closed) \/font\.woff2/)
})

test('一断断好几秒，三次全落在里面：点完以后只重开断的那几个', async () => {
  let n = 0
  const site = { get '/font.woff2'() { return n++ < 5 ? { drop: true } : 'ok' }, '/': '<img src="/font.woff2"><img src="/b.png">', '/b.png': 'ok' }
  const { code, out, requests } = await run(site)
  assert.equal(code, 0, out)
  const times = (path) => requests.filter((one) => one === path).length
  assert.deepEqual(['/font.woff2', '/', '/en/', '/ja/', '/b.png', '/download/mac-arm64'].map(times), [6, 1, 1, 1, 1, 1])
})

// 真浏览器开页面也一样。先用取文件那一遍把地址点完，断的只是浏览器来开页面那几下。
const openPages = async (answer, extra = {}) => {
  const tries = [], opened = []
  const server = http.createServer((q, r) => {
    const { pathname } = new URL(q.url, 'http://127.0.0.1'), browser = /Mozilla/.test(q.headers['user-agent'] ?? '')
    if (pathname.startsWith('/download/')) return goodInstaller(q, r)
    if (pathname === '/sitemap.xml') return r.end(sitemap('/'))
    if (browser) opened.push(pathname)
    if (browser && pathname === '/a') { tries.push(Date.now()); if (answer(tries.length, q, r)) return }
    if (pathname === '/go/site-check') { r.writeHead(302, { location: '/features?from=site-check' }); return r.end() }
    r.writeHead(['/', '/en/', '/ja/', '/a', '/features', ...Object.keys(extra)].includes(pathname) ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
    r.end(extra[pathname] ?? buildMinimalPage(homepageClientJs(downloadUrls, { home: false })).replace('<main>', `<main>${['/a', ...Object.keys(extra).filter((to) => !to.startsWith('/hit/'))].map((to) => `<a href="${to}">去</a>`).join('')}`))
  }).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  const url = `http://127.0.0.1:${server.address().port}`
  const child = spawn(process.execPath, ['scripts/site/click-site.mjs', url, `--live=${url}`, `--redirects=${noMoves}`, '--again=0.1,0.1'])
  let out = ''; child.stdout.on('data', (d) => { out += d }); child.stderr.on('data', (d) => { out += d })
  const code = await new Promise((done) => child.once('exit', done)); server.close()
  return { code, out, tries, opened }
}

test('开页面：连断五次再好也过，只重开断的那一页；一直断报断线，不说成打不开；真回 404、500 当场算错，不重试', async () => {
  const back = await openPages((n, q) => n < 6 && q.socket.destroy())
  assert.equal(back.code, 0, back.out)
  assert.equal(back.opened.filter((one) => one === '/en/').length, 2, '电脑宽、手机宽各一次，没断的不重开')
  const never = await openPages((n, q) => q.socket.destroy())
  assert.equal(never.code, 1)
  assert.match(never.out, /断线，隔开三轮都没连上：ERR_\w+ 在 \/a（宽 1440）/)
  assert.doesNotMatch(never.out, /打不开/)
  for (const [status, body] of [[404, '没有'], [500, '']]) {
    const wrong = await openPages((n, q, r) => { r.writeHead(status, { 'content-type': 'text/html' }); r.end(body); return true })
    assert.equal(wrong.code, 1)
    assert.match(wrong.out, new RegExp(`${status} /a 在 /a（宽 1440）`))
    assert.doesNotMatch(wrong.out, /断线/)
    assert.equal(wrong.tries.length, 2, '电脑宽、手机宽各开一次，没有重试')
  }
})

// 2027-01-01 上线停在这儿：点卡片上的「复制」会去那张卡的页，脚本不等它换完就接着点、接着量，好页面报成坏的，后面的按钮也没点到。
test('按钮点了会去别的页：等那一页开完、回原页接着点，一个不漏；去的页打不开照样报；剪贴板和真浏览器一样写得进去', async () => {
  const jump = (to) => `<main>
    <button onclick="setTimeout(() => { location.href = '${to}' }, 20)">去那一页</button><button onclick="fetch('/hit/second')">第二个</button>
    <button onclick="setTimeout(() => { location.href = '${to}' }, 20)">再去一次</button><button onclick="fetch('/hit/fourth')">第四个</button>
    <button onclick="navigator.clipboard.writeText('x').then(() => fetch('/hit/copied'), () => { location.href = '${to}' })">复制</button>
    <button onclick="setTimeout(() => { location.href = '${to}' }, 20)">最后一个也去</button></main>`
  const hits = { '/hit/second': 'ok', '/hit/fourth': 'ok', '/hit/copied': 'ok' }
  const good = await openPages(() => false, { '/jump': jump('/landed'), '/landed': '<main><h1>到了</h1></main>', ...hits })
  assert.equal(good.code, 0, good.out)
  for (const hit of Object.keys(hits)) assert.equal(good.opened.filter((one) => one === hit).length, 2, `${hit} 电脑宽、手机宽各点一次`)
  const broken = await openPages(() => false, { '/jump': jump('/gone'), ...hits })
  assert.equal(broken.code, 1)
  assert.match(broken.out, /404 \/gone 在 \/jump（宽 1440）/)
})

test('按钮点不到就不放行：一直在动、点不下去的报红；前面点过才收起来、重开就点得到的不算；被前面的筛选收走的也重开点到，不悄悄跳过', async () => {
  const page = (script) => `<main><button onclick="document.querySelector('#bar').classList.add('gone')">往下翻</button><button id="bar" style="position:fixed;bottom:0">复制</button></main><style>.gone { bottom: -99px !important }</style><script>${script}</script>`
  const tucked = await openPages(() => false, { '/bar': page('') })
  assert.equal(tucked.code, 0, tucked.out)
  const filtered = await openPages(() => false, { '/list': '<main><button onclick="history.replaceState({ one: true }, \'\'); show()">只看一类</button><button id="other" onclick="fetch(\'/hit/other\')">复制</button></main><script>const show = () => { document.querySelector("#other").hidden = !!history.state?.one }; show()</script>', '/hit/other': 'ok' })
  assert.equal(filtered.code, 0, filtered.out)
  assert.equal(filtered.opened.filter((one) => one === '/hit/other').length, 2, '电脑宽、手机宽各点一次')
  const never = await openPages(() => false, { '/bar': page("document.querySelector('#bar').classList.add('gone')") })
  assert.equal(never.code, 1)
  assert.match(never.out, /按钮点不到：第 2 个（.*outside of the viewport.*） 在 \/bar（宽 1440）/)
})

const home = { '/': '<a href="https://nomiaqm.com/download/mac-arm64">下载</a>' }
test('三个平台的安装包都真取一个字节，跟着跳转走到底', async () => {
  const { code, out, requests } = await run(home, 'text/html', { installer: (q, r) => {
    if (q.url.startsWith('/files/')) { assert.equal(q.headers.range, 'bytes=0-0'); return goodInstaller(q, r) }
    r.writeHead(302, { location: q.url.replace('/download/', '/files/') }); r.end()
  } })
  assert.equal(code, 0, out)
  for (const target of ['windows-x64', 'mac-arm64', 'mac-x64']) assert.ok(requests.includes('/files/' + target), target)
})

for (const [name, says, broken] of [
  ['跳回自己的域名打转', /redirect count exceeded/, (q, r) => { r.writeHead(302, { location: q.url }); r.end() }],
  ['给的是网页', /给的是网页/, (q, r) => { r.writeHead(200, { 'content-type': 'text/html', 'content-length': 60e6 }); r.write('<') }],
  ['小得不像安装包', /只有 900 字节/, (q, r) => { r.writeHead(206, { 'content-range': 'bytes 0-0/900' }); r.end('N') }],
  ['头是对的，一个字节都不来', /一个字节都没有/, (q, r) => { r.writeHead(206, { 'content-range': 'bytes 0-0/277063189' }); r.end() }],
  ['取不到', /404/, (q, r) => { r.writeHead(404); r.end() }],
]) test(`一个平台的安装包${name}，就不放行`, async () => {
  const { code, out } = await run(home, 'text/html', { installer: (q, r) => (q.url.endsWith('mac-x64') ? broken(q, r) : goodInstaller(q, r)) })
  assert.equal(code, 1, out)
  assert.match(out, /1 处不对/)
  assert.match(out, says)
  assert.match(out, /\/download\/mac-x64/)
})

test('线上现在有的页，这一版少一页就不放行；搬了家有跳转算对', async () => {
  const live = sitemap('/', '/moved', '/skills/gone')
  const site = { '/': 'ok', '/moved': { to: '/new' }, '/new': 'ok' }
  const missing = await run(site, 'text/html', { live })
  assert.equal(missing.code, 1)
  assert.match(missing.out, /1 处不对/)
  assert.match(missing.out, /404 \/skills\/gone/)
  assert.equal((await run({ ...site, '/skills/gone': 'ok' }, 'text/html', { live })).code, 0)
})

test('搬过家的旧地址逐个打开：打不开、落到别的页都不放行，落在登记的那一页才算对', async () => {
  const site = { '/': 'ok', '/new': 'ok', '/other': 'ok', '/old': { to: '/new' }, '/astray': { to: '/other' } }
  assert.equal((await run(site, 'text/html', { moved: '# 说明\n/old   /new  301\n' })).code, 0)
  const { code, out } = await run(site, 'text/html', { moved: '/old /new 301\n/astray /new 301\n/lost /new 301\n' })
  assert.equal(code, 1)
  assert.match(out, /旧地址 \/astray 落到了 \/other，登记的是 \/new/)
  assert.match(out, /404 \/lost/)
})

test('读不到线上现在的站点地图，不能当作一页没少', async () => {
  const { code, out } = await run({ '/': 'ok' }, 'text/html', { live: '' })
  assert.equal(code, 1)
  assert.match(out, /读不到线上现在的站点地图/)
})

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

// 首页的在线演示就这么在线上缺过：框写在 data- 属性里，等人滚到那儿才由脚本去取，取不到页面照样好看，没人发现。
test('页面引用了没打包的文件就报红：演示框、按钮记着的片子、字幕、分享图，还有演示自己的脚本', async () => {
  const site = { '/': [
    '<figure data-live-demo="/assets/demo/site-demo.html?demo=list-view&amp;lang=en"></figure>',
    '<button data-src="/clips/one.mp4">播</button>',
    '<video><track src="/one.vtt"></video>',
    '<meta property="og:image" content="https://nomiaqm.com/share.jpg">',
    '<p data-note="看 /这里 不是地址" data-file="shot.png"></p>',
  ].join('') }
  const files = { '/clips/one.mp4': 'v', '/one.vtt': 'v', '/share.jpg': 'v' }
  const demo = { '/assets/demo/site-demo.html?demo=list-view&lang=en': '<script src="./app.js"></script>' }
  const none = await run(site)
  assert.equal(none.code, 1)
  assert.match(none.out, /4 处不对/)
  for (const k of ['/assets/demo/site-demo.html', '/clips/one.mp4', '/one.vtt', '/share.jpg']) assert.ok(none.out.includes('404 ' + k), none.out)
  const half = await run({ ...site, ...files, ...demo })
  assert.match(half.out, /1 处不对/)
  assert.match(half.out, /404 \/assets\/demo\/app\.js/)
  assert.equal((await run({ ...site, ...files, ...demo, '/assets/demo/app.js': 'v' })).code, 0)
})

test('单独跑也读代理设置：要走代理才连得上预览地址的电脑不会误报打不开', async () => {
  let asked = 0
  const refuse = (q, r) => { asked++; r.writeHead(502); r.end() }
  const proxy = http.createServer(refuse).on('connect', (q, socket) => { asked++; socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n') }).listen(0, '127.0.0.1')
  await new Promise((done) => proxy.once('listening', done))
  const url = `http://127.0.0.1:${proxy.address().port}`
  const env = { ...process.env, HTTP_PROXY: url, http_proxy: url }
  for (const name of ['NODE_USE_ENV_PROXY', 'NO_PROXY', 'no_proxy']) delete env[name]
  const child = spawn(process.execPath, ['scripts/site/click-site.mjs', 'http://preview.invalid', '--links-only', `--redirects=${noMoves}`], { env })
  const code = await new Promise((done) => child.once('exit', done)); proxy.close()
  assert.equal(code, 1)
  assert.ok(asked > 0, '请求没有经过代理')
})

function buildMinimalPage(clientJs) {
  return `<!doctype html><html><body>
    <main>
      <button type="button">ok</button>
      <a data-download-nomi href="#download-options">下载</a>
      <div id="download-options"></div>
    </main>
    <dialog id="download-dialog">
      <strong id="download-title" tabindex="-1">下载</strong>
      <details class="download-switch" open>
        <summary>换版本</summary>
        <div>
          <a data-direct-download href="${downloadUrls.windowsX64}">Win</a>
          <a data-direct-download href="${downloadUrls.macArm64}">Mac ARM</a>
          <a data-direct-download href="${downloadUrls.macX64}">Mac Intel</a>
        </div>
      </details>
    </dialog>
    <script>${clientJs}</script>
  </body></html>`
}

test('来路完整链路：/go/site-check → 登记页 → 地址栏干净 → 点下载带标记 → 重开首页不带标记；标记留在地址栏或表指外站必红', async () => {
  const startServer = (clientJs) => new Promise((resolve) => {
    const html = buildMinimalPage(clientJs)
    const server = http.createServer((q, r) => {
      const u = new URL(q.url, 'http://127.0.0.1')
      if (u.pathname === '/go/site-check') {
        r.writeHead(302, { location: '/features?from=site-check', 'cache-control': 'no-store' })
        return r.end()
      }
      if (u.pathname.startsWith('/download/')) return goodInstaller(q, r)
      if (u.pathname === '/sitemap.xml') { r.writeHead(200); return r.end(sitemap('/', '/features')) }
      if (['/', '/en/', '/ja/', '/features'].includes(u.pathname)) {
        r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        return r.end(q.method === 'HEAD' ? '' : html)
      }
      r.writeHead(404); r.end()
    }).listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }))
  })

  // 1. 正常完整链路（真实 Chromium 走完）
  const good = await startServer(homepageClientJs(downloadUrls, { home: false }))
  try {
    const child = spawn(process.execPath, ['scripts/site/click-site.mjs', good.url, `--live=${good.url}`, `--redirects=${noMoves}`])
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    const code = await new Promise((done) => child.once('exit', done))
    assert.equal(code, 0, out)
  } finally { good.server.close() }

  // 2. 坏样：标记留在地址栏（去掉 replaceState）→ 必红
  const leakyJs = homepageClientJs(downloadUrls, { home: false }).replace(/history\.replaceState\([^)]*\)/g, '')
  const leaky = await startServer(leakyJs)
  try {
    const child = spawn(process.execPath, ['scripts/site/click-site.mjs', leaky.url, `--live=${leaky.url}`, `--redirects=${noMoves}`])
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    const code = await new Promise((done) => child.once('exit', done))
    assert.equal(code, 1, out)
    assert.match(out, /来路标记留在地址栏/)
  } finally { leaky.server.close() }

  // 3. 坏样：登记表指向外站 → 必红
  const dir = makeTempDir('nomi-bad-sources-')
  try {
    const badSources = path.join(dir, 'sources.json')
    fs.writeFileSync(badSources, JSON.stringify([{ slug: 'evil-1', to: 'https://evil.example/phish', channel: 'x', date: '2026-12-31' }]))
    const s = await startServer(homepageClientJs(downloadUrls, { home: false }))
    try {
      const child = spawn(process.execPath, ['scripts/site/click-site.mjs', s.url, '--links-only', `--live=${s.url}`, `--redirects=${noMoves}`, `--sources=${badSources}`])
      let out = ''
      child.stdout.on('data', (d) => { out += d })
      const code = await new Promise((done) => child.once('exit', done))
      assert.equal(code, 1, out)
      assert.match(out, /跳去外站或非法路径/)
    } finally { s.server.close() }
  } finally { cleanupTestTemp(dir) }
})

test('搬家表里带斜杠的旧地址单独打开，打不开就报红', async () => {
  const site = { '/': '<a href="/a">好的</a>', '/a': 'ok', get '/old'() { return { to: '/a' } } }
  const { code, out } = await run(site, 'text/html', { moved: '/old /a 301\n/old/ /a 301\n' })
  assert.equal(code, 1)
  assert.match(out, /404 \/old\/ /)
})
