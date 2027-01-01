#!/usr/bin/env node
// 像用户一样把官网点一遍：每一页的每个链接、图片、视频，还有写在别的属性里的站内文件，都真的打开；每种页面挑一张，把能点的按钮逐个点一下。
// node scripts/site/click-site.mjs [网址，默认线上] [--links-only]   有一处打不开就退出码 1。上线走 go-live.sh，它会来叫这里。
// 只从页面出发找地址，不从源码猜；相对地址、锚点、站内绝对地址全按浏览器的规则算。
// 另外三样页面上看不出来，单独查：三个平台的安装包真取一个字节；线上现在有的页，这一版一页不能少；搬过家的旧地址，逐个打开，得落在登记的那一页。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { downloadUrls } from '../marketing/downloads.mjs'
import { refs } from './settled.mjs'
// 单独跑也读代理设置，和 go-live.sh 是同一个开关。Node 只在启动时认它，所以带上它再启动一次自己。
if (!process.env.NODE_USE_ENV_PROXY) process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } }).status ?? 1)
const a = process.argv.slice(2), base = new URL(a.find((x) => /^https?:/.test(x)) ?? 'https://nomiaqm.com')
const live = a.find((x) => x.startsWith('--live='))?.slice(7) ?? 'https://nomiaqm.com' // 测试用，换掉「线上」
const sourcesFile = a.find((x) => x.startsWith('--sources='))?.slice(10) ?? new URL('../../marketing/content/sources.json', import.meta.url)
const redirectsFile = a.find((x) => x.startsWith('--redirects='))?.slice(12) ?? new URL('../../marketing/_redirects', import.meta.url) // 测试用，换掉搬家表
const moved = fs.readFileSync(redirectsFile, 'utf8').split('\n').filter((line) => line.startsWith('/')).map((line) => line.split(/\s+/)), landed = new Map()
const SOURCE_TAG_RE = /^[A-Za-z0-9-]{1,40}$/
const isInternalSourceTarget = (to) => {
  if (typeof to !== 'string' || !to.startsWith('/') || to.startsWith('//') || /[\\\r\n\0]/.test(to)) return false
  if (to.split(/[?#]/)[0].split('/').includes('..')) return false
  try { return new URL(to, 'https://nomiaqm.com').origin === 'https://nomiaqm.com' } catch { return false }
}
const loadSources = () => {
  try {
    const rows = JSON.parse(fs.readFileSync(sourcesFile, 'utf8'))
    if (!Array.isArray(rows)) return { valid: [], errors: ['sources.json 必须是数组'] }
    const valid = [], errors = [], slugs = new Set()
    for (const [i, row] of rows.entries()) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) { errors.push(`sources.json 第 ${i + 1} 行不是对象`); continue }
      const { slug, to, channel, date } = row
      if (typeof slug !== 'string' || !SOURCE_TAG_RE.test(slug)) errors.push(`sources.json 第 ${i + 1} 行标记不合法：${slug}`)
      else if (slugs.has(slug)) errors.push(`sources.json 第 ${i + 1} 行标记重复：${slug}`)
      else slugs.add(slug)
      if (!isInternalSourceTarget(to)) errors.push(`sources.json 第 ${i + 1} 行跳去外站或非法路径：${to}`)
      if (typeof channel !== 'string' || !channel.trim()) errors.push(`sources.json 第 ${i + 1} 行缺少 channel`)
      if (typeof date !== 'string' || !date.trim()) errors.push(`sources.json 第 ${i + 1} 行缺少 date`)
      if (typeof slug === 'string' && SOURCE_TAG_RE.test(slug) && isInternalSourceTarget(to)) valid.push(row)
    }
    return { valid, errors }
  } catch (e) { return { valid: [], errors: [`读不到 sources.json：${e.message}`] } }
}
const installers = new Set(Object.values(downloadUrls).map((url) => new URL(url).pathname)), headers = { 'user-agent': 'nomi-site-click' }
const seen = new Map(), from = new Map(), ids = new Map(), hashes = [], queue = [], long = new Map()
const push = (u, page) => { const k = u.pathname + u.search; if (!from.has(k)) { from.set(k, page); queue.push(k) } }
// 联网只走 online 这一处：线断了（取不到、net::ERR_*、超时）隔 1 秒、3 秒再试。对方答了话就不是断线（404、500、原地打转），再试也一样，当场算错。
// 一断可能断好几秒，三次全落在里面，所以三次都断的先不算错：attempt 收起来，全部点完以后 again 等 20 秒一个一个重开，还断的再等一分钟来最后一轮。
const pause = (n) => new Promise((done) => setTimeout(done, 1000 * 3 ** n)), lost = (e) => e.message.startsWith('断线'), reason = (e) => lost(e) ? e.message : e.cause?.code ?? e.cause?.message ?? e.message
const cut = (e) => { const why = e.name === 'TimeoutError' ? '超时' : e.cause ? reason(e) : /net::(ERR_\w+)/.exec(e.message)?.[1] ?? ''; return /redirect count exceeded|ERR_TOO_MANY_REDIRECTS|ERR_HTTP_RESPONSE_CODE_FAILURE/.test(why) ? '' : why }
async function online(go) {
  for (let n = 0; ; n++) try { return await go() } catch (e) {
    const why = cut(e); if (!why) throw e
    if (n > 1) throw new Error(`断线，隔开三轮都没连上：${why}`, { cause: e })
    await pause(n)
  }
}
const waits = (a.find((x) => x.startsWith('--again='))?.slice(8) ?? '20,60').split(',').map(Number) // 测试用，换掉等几秒
// 联网的一件事：断线的先收着，别的错当场记。
const broken = [], attempt = (run, fail) => run().catch((e) => { if (lost(e)) broken.push({ run, fail, e }); else fail(reason(e)) })
async function again() {
  for (const wait of waits) {
    const list = broken.splice(0); if (!list.length) return
    console.log(`断线 ${list.length} 处，等 ${wait} 秒一个一个重开`); await new Promise((done) => setTimeout(done, wait * 1000))
    for (let row = 0; list.length;) {
      const { run, fail } = list.shift(), before = broken.length
      await attempt(run, fail); row = broken.length > before ? row + 1 : 0
      if (row === 5) broken.push(...list.splice(0)) // 连着 5 个都没连上就是网还没好，这一轮不往下耗，剩下的留给下一轮
    }
    await crawl()
  }
  for (const { fail, e } of broken.splice(0)) fail(reason(e))
}
// 开一页。前一次断在半路时记下的错不算数，只看真开成的那一次。
const open = (p, to, err = []) => online(() => { err.length = 0; return p.goto(new URL(to, base).href, { waitUntil: 'load', timeout: 30000 }) })
const visit = (k) => online(async () => {
  const page = /^(|\.html|\.md)$/.test(path.extname(k.split('?')[0]))
  const r = await fetch(new URL(k, base), { method: page ? 'GET' : 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(20000), headers })
  if (page && new URL(r.url).origin !== base.origin) return void seen.set(k, '页面跳到站外')
  seen.set(k, r.status); landed.set(k, new URL(r.url).pathname)
  if (!page || !r.ok || !/html/.test(r.headers.get('content-type') ?? '')) return
  const html = await r.text(), here = new URL(r.url); long.set(k, html.length); ids.set(here.pathname, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])))
  for (const [tag, v] of refs(html)) {
    if (/^(mailto|tel|data|javascript|nomi):/.test(v)) continue
    let u; try { u = new URL(v, here) } catch { seen.set(v, '地址写坏了'); from.set(v, k); continue }
    if (u.host === 'nomiaqm.com') u = new URL(u.pathname + u.search + u.hash, base) // 预览地址上也查写死的正式地址
    if (u.host !== base.host || u.pathname.startsWith('/cdn-cgi/')) continue
    if (u.pathname.startsWith('/download/')) { installers.add(u.pathname); continue }
    if (tag === 'a' && u.hash.length > 1) hashes.push([u.pathname, decodeURIComponent(u.hash.slice(1)), k])
    push(u, k)
  }
})
// 安装包：跟着跳转走到底，真取第一个字节。跳到 GitHub 也算对；原地打转、给网页、小得不像安装包，都算坏。
const installer = (k) => online(async () => {
  const r = await fetch(new URL(k, base), { signal: AbortSignal.timeout(30000), headers: { ...headers, range: 'bytes=0-0' } })
  const reader = r.body.getReader(), { value } = await reader.read(); await reader.cancel()
  const size = Number(r.status === 206 ? r.headers.get('content-range')?.split('/')[1] : r.headers.get('content-length'))
  const wrong = !r.ok ? r.status : /html/.test(r.headers.get('content-type') ?? '') ? '给的是网页' : !value?.length ? '一个字节都没有' : !(size > 50e6) ? `只有 ${size} 字节` : 200
  seen.set(k, wrong)
})
// 线上现在有哪些页。只从新页面出发找，少掉的页没有人指着它，看不见。
let had = [], noMap = ''
const livePages = () => online(async () => {
  const r = await fetch(new URL('/sitemap.xml', live), { signal: AbortSignal.timeout(20000), headers })
  if (!r.ok) throw new Error(r.status)
  had = [...(await r.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
  for (const p of had) push(new URL(p, base), '线上现在的站点地图，这一版少了它')
})
// 悬着不动、自己又没有底色的块，滚到哪儿底下还露着别人的字，就是字压字。在页面里跑。
async function textOnText() {
  const solid = (e) => { const c = getComputedStyle(e).backgroundColor.match(/[\d.]+/g) ?? []; return c.length === 3 || Number(c[3]) > 0.8 }
  const words = (e) => [...e.querySelectorAll('*')].concat(e).filter((x) => [...x.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && x.checkVisibility())
  const hung = [...document.querySelectorAll('body *')].filter((e) => /sticky|fixed/.test(getComputedStyle(e).position) && !solid(e) && e.checkVisibility()); if (!hung.length) return ''
  const all = words(document.querySelector('main') ?? document.body), H = document.documentElement.scrollHeight
  for (let i = 1; i <= 12; i++) {
    scrollTo({ top: (Math.min(H, 9000) * i) / 12, behavior: 'instant' }); await new Promise((r) => requestAnimationFrame(r))
    // 只算真看得见的那一块：自己能滚的框里，露不出来的部分不算
    const box = (e) => { let { left, top, right, bottom } = e.getBoundingClientRect(); for (let q = e.parentElement; q && q !== document.body; q = q.parentElement) if (getComputedStyle(q).overflowY !== 'visible') { const c = q.getBoundingClientRect(); left = Math.max(left, c.left); right = Math.min(right, c.right); top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom) } return { left, top, right, bottom } }
    const seen = (r) => r.bottom > 80 && r.top < innerHeight && r.bottom - r.top > 6 && r.right - r.left > 6, shown = (list) => list.map((e) => [e, box(e)]).filter(([, r]) => seen(r)), under = shown(all)
    for (const h of hung) for (const [m, q] of shown(words(h))) for (const [o, r] of under) if (!h.contains(o) && !o.contains(h) && Math.min(q.right, r.right) - Math.max(q.left, r.left) > 12 && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 8) return `「${m.innerText.trim().slice(0, 16)}」和「${o.innerText.trim().slice(0, 16)}」`
  }
  return ''
}
const homes = ['/', '/en/', '/ja/']
for (const p of homes) push(new URL(p, base), '首页')
for (const [was] of moved) push(new URL(was, base), '搬家表 marketing/_redirects')
let busy = 0; const crawl = () => new Promise((done) => { const pump = () => { while (busy < 20 && queue.length) { busy++; const k = queue.shift(); attempt(() => visit(k), (why) => seen.set(k, why)).finally(() => { busy--; pump() }) } if (!busy && !queue.length) done() }; pump() })
await crawl()
await attempt(livePages, (why) => { noMap = `（${why}）` })
await crawl()
await Promise.all([...installers].map((k) => { from.set(k, '下载按钮'); return attempt(() => installer(k), (why) => seen.set(k, why)) }))
await again()
const bad = [...seen].filter(([, s]) => s !== 200).map(([k, s]) => `${s} ${k} 在 ${from.get(k)}`)
for (const [was, to] of moved) if (seen.get(was) === 200 && landed.get(was) !== to) bad.push(`旧地址 ${was} 落到了 ${landed.get(was)}，登记的是 ${to}`)
const sources = loadSources()
for (const e of sources.errors) bad.push(e)
for (const p of homes) if (!ids.has(p)) bad.push('首页未读到 HTML ' + p)
if (!had.length) bad.push(`读不到线上现在的站点地图${noMap}，没法确认有没有少页`)
for (const [p, h, k] of hashes) if (ids.has(p) && !ids.get(p).has(h) && !/^(:~:|资料-)/.test(h)) bad.push(`锚点没有 ${p}#${h} 在 ${k}`)
const kinds = new Map(); for (const [k, s] of seen) if (s === 200 && ids.has(k)) { const q = k.split('/').filter(Boolean); const l = ['en', 'ja'].includes(q[0]) ? q.shift() : 'zh'; const id = `${l}/${q[0] ?? ''}/${q.length}`; if (!kinds.has(id)) kinds.set(id, new Set([k])); const L = kinds.get(id), top = [...L].at(-1); if (long.get(k) > long.get(top)) { if (L.size > 1) L.delete(top); L.add(k) } } // 每种挑两张：头一张和最长的那张
let clicked = 0
if (!a.includes('--links-only')) {
  const { chromium } = await import('playwright'); const b = await chromium.launch(); const todo = [...new Set([...kinds.values()].flatMap((x) => [...x]))]
  const clickPage = async (k, width) => {
    // 剪贴板放开，和真浏览器一样：无界面浏览器默认不让写，点「复制」就走不到真人走的那条路。
    const p = await b.newPage({ viewport: { width, height: 900 }, permissions: ['clipboard-write'] }); const err = []
    p.on('pageerror', (e) => err.push(`脚本出错 ${e.message.slice(0, 80)}`)); p.on('response', (r) => { if (r.status() >= 400 && new URL(r.url()).host === base.host) err.push(`${r.status()} ${new URL(r.url()).pathname}`) })
    // 有的按钮点了会去别的页，而且晚一拍才走。每点一下等页面停稳；走了就等那一页开完（打不开上面会记下），再回原页，不在半路上接着点、接着量。
    let left = false; p.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === p.mainFrame()) left = true })
    // 先离开再进来：直接重开同一个地址算刷新，提示词页会记着上次选的筛选。
    const start = async () => { const kept = [...err]; await p.goto('about:blank'); await open(p, k, err); err.push(...kept); await p.evaluate(() => { window.nomiClickHere = true }); left = false }
    const settle = async () => {
      await p.evaluate(() => new Promise((done) => setTimeout(done, 50))).catch(() => {})
      if (!left) return false
      await p.waitForFunction(() => !window.nomiClickHere && document.readyState === 'complete', null, { timeout: 5000 }).catch(() => {}); await start() // 认的是「已经不是原来那一页」：刚要走的时候，原来那页早就是开完的样子
      return true
    }
    const ready = async (e) => await e.isVisible().catch(() => false) && await e.isEnabled().catch(() => false)
    const click = (e) => e.click({ timeout: 1500 }).then(() => { clicked++; return '' }, (x) => stripVTControlCharacters(x.message).replace(/\s+/g, ' '))
    try {
      await start()
      if (new URL(p.url()).origin !== base.origin) throw new Error('页面跳到站外')
      const L = p.locator('main button:visible, main summary:visible, main [role=tab]:visible, main select:visible, [data-file]:visible, header button:visible'); const n = Math.min(await L.count(), 14)
      for (let i = 0; i < n; i++) {
        const e = L.nth(i); if (!(await ready(e))) { await start(); if (!(await ready(e))) continue } // 被前面点的筛选、展开收走了：重开再点；重开还是灰的，本来就不让点
        let why = await click(e); await p.keyboard.press('Escape').catch(() => {}); const moved = await settle()
        // 前面点过的会把它收起来（手机底部那条复制，滚过原文就收）。重开这一页、头一下就点它，还点不到就是真人也点不到。
        if (why && (moved || !/intercepts pointer/.test(why))) { if (!moved) await start(); why = await click(e); await settle() }
        if (why) err.push(/intercepts pointer/.test(why) ? `按钮被挡住点不到：第 ${i + 1} 个` : `按钮点不到：第 ${i + 1} 个（${why.slice(-80)}）`)
      }
      for (let round = 1; ; round++) try {
        const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), lap = await p.evaluate(textOnText)
        if (wide) err.push('页面能左右晃')
        if (lap) err.push(`滚动时字压着字：${lap}`)
        break
      } catch (e) { if (round > 2 || !(await settle())) throw e } // 量到一半页面换了：回来重量
    } catch (e) { if (lost(e)) throw e; err.push(`打不开 ${e.message.slice(0, 60)}`) } finally { await p.close() }
    for (const e of new Set(err)) bad.push(`${e} 在 ${k}（宽 ${width}）`)
  }
  await Promise.all(Array.from({ length: 9 }, async () => { for (let k; (k = todo.pop()); ) for (const width of [1440, 390]) await attempt(() => clickPage(k, width), (why) => bad.push(`${why} 在 ${k}（宽 ${width}）`)) }))
  // 来路整条路：/go/<标记> → 落在登记页 → 地址栏干净 → 点下载带标记 → 关标签页重开首页不带标记。
  const sampleSource = sources.valid[0]
  if (sampleSource) {
    const expected = new URL(sampleSource.to, base)
    const normPath = (pathname) => pathname.replace(/\/+$/, '') || '/'
    await attempt(async () => {
      const ctx1 = await b.newContext({ viewport: { width: 1440, height: 900 } })
      const p1 = await ctx1.newPage()
      let clickedDownload = ''
      await p1.route('**/download/**', (route) => {
        clickedDownload = route.request().url()
        return route.abort()
      })
      try {
        await open(p1, `/go/${sampleSource.slug}`)
        const landed = new URL(p1.url())
        if (landed.origin !== base.origin || normPath(landed.pathname) !== normPath(expected.pathname)) {
          bad.push(`来路 /go/${sampleSource.slug} 没落到登记页 ${expected.pathname}（实际 ${landed.pathname}）`)
        }
        if (landed.searchParams.has('from') || landed.search !== expected.search) {
          bad.push(`来路标记留在地址栏：${landed.pathname}${landed.search}`)
        }
        await p1.waitForTimeout(100)
        const btn = p1.locator('[data-download-nomi]').first()
        await btn.click({ timeout: 3000 })
        await p1.waitForTimeout(150)
        if (!clickedDownload) {
          const direct = p1.locator('#download-dialog a[data-direct-download]').first()
          if (await direct.isVisible().catch(() => false)) {
            await direct.click({ timeout: 3000 })
            await p1.waitForTimeout(150)
          }
        }
        const suffix = `/${sampleSource.slug}`
        if (!clickedDownload || !new URL(clickedDownload).pathname.endsWith(suffix)) {
          bad.push(`来路 /go/${sampleSource.slug} 点下载没带标记（实际 ${clickedDownload || '未触发'}）`)
        }
      } finally {
        await ctx1.close()
      }
    }, (why) => bad.push(`来路完整链路失败：${why.slice(0, 80)}`))
    await attempt(async () => {
      const ctx2 = await b.newContext({ viewport: { width: 1440, height: 900 } })
      const p2 = await ctx2.newPage()
      try {
        await open(p2, '/')
        await p2.waitForTimeout(100)
        const hrefs = await p2.evaluate(() => [
          ...document.querySelectorAll('[data-download-nomi], [data-direct-download]'),
        ].map((el) => el.getAttribute('href') || el.href || ''))
        if (hrefs.some((h) => h.includes(`/${sampleSource.slug}`))) {
          bad.push(`关标签页重开首页后下载地址仍带着标记 ${sampleSource.slug}`)
        }
      } finally {
        await ctx2.close()
      }
    }, (why) => bad.push(`重开首页检查失败：${why.slice(0, 80)}`))
  }
  await again()
  await b.close()
  if (!clicked) bad.push('未实际点通任何按钮')
}
console.log(`点了 ${seen.size} 个地址（${moved.length} 个是搬过家的旧地址）、${clicked} 个按钮，${bad.length ? `✖ ${bad.length} 处不对` : '全部能打开'}`); for (const x of bad.slice(0, 25)) console.log('  ' + x)
process.exitCode = bad.length ? 1 : 0
