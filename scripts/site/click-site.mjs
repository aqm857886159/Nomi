#!/usr/bin/env node
// 像用户一样把官网点一遍：每一页的每个链接、图片、视频都真的打开；每种页面挑一张，把能点的按钮逐个点一下。
// node scripts/site/click-site.mjs [网址，默认线上] [--links-only]   有一处打不开就退出码 1。上线走 go-live.sh，它会来叫这里。
// 只从页面出发找地址，不从源码猜；相对地址、锚点、站内绝对地址全按浏览器的规则算。
import path from 'node:path'
import { LIVE_DEMO_ENTRY } from '../check-site-live-demos.mjs'
import { refs } from './settled.mjs'
const a = process.argv.slice(2), base = new URL(a.find((x) => /^https?:/.test(x)) ?? 'https://nomiaqm.com')
const seen = new Map(), from = new Map(), ids = new Map(), hashes = [], queue = [], long = new Map()
const push = (u, page) => { const k = u.pathname + u.search; if (!from.has(k)) { from.set(k, page); queue.push(k) } }
async function visit(k) {
  for (let n = 0; ; n++) try {
    const url = new URL(k, base)
    const page = !path.extname(url.pathname) || /\.(html|md)$/.test(url.pathname)
    const r = await fetch(url, { method: page ? 'GET' : 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'nomi-site-click' } })
    if (page && new URL(r.url).origin !== base.origin) return void seen.set(k, '页面跳到站外')
    seen.set(k, r.status)
    if (!page || !r.ok) return
    const demo = url.pathname === LIVE_DEMO_ENTRY
    if (!/html/.test(r.headers.get('content-type') ?? '')) {
      if (demo) seen.set(k, '演示未返回 HTML')
      return
    }
    const html = await r.text(), here = new URL(r.url); long.set(k, html.length); ids.set(here.pathname, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])))
    const links = refs(html)
    if (demo && (!ids.get(here.pathname).has('site-demo-root') || !links.some(([tag]) => tag === 'script'))) return void seen.set(k, '演示入口缺少挂载点或脚本')
    for (const [tag, v] of links) {
      if (/^(mailto|tel|data|javascript|nomi):/.test(v)) continue
      let u; try { u = new URL(v, here) } catch { seen.set(v, '地址写坏了'); from.set(v, k); continue }
      if (u.host === 'nomiaqm.com') u = new URL(u.pathname + u.search + u.hash, base) // 预览地址上也查写死的正式地址
      if (u.host !== base.host || u.pathname.startsWith('/cdn-cgi/') || u.pathname.startsWith('/download/')) continue
      if (tag === 'a' && u.hash.length > 1) hashes.push([u.pathname, decodeURIComponent(u.hash.slice(1)), k])
      push(u, k)
    }
    return
  } catch (e) { if (n > 1) return void seen.set(k, e.name) }
}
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
let busy = 0; await new Promise((done) => { const pump = () => { while (busy < 40 && queue.length) { busy++; visit(queue.shift()).finally(() => { busy--; pump() }) } if (!busy && !queue.length) done() }; pump() })
const bad = [...seen].filter(([, s]) => s !== 200).map(([k, s]) => `${s} ${k} 在 ${from.get(k)}`)
for (const p of homes) if (!ids.has(p)) bad.push('首页未读到 HTML ' + p)
for (const [p, h, k] of hashes) if (ids.has(p) && !ids.get(p).has(h) && !/^(:~:|资料-)/.test(h)) bad.push(`锚点没有 ${p}#${h} 在 ${k}`)
const kinds = new Map(); for (const [k, s] of seen) if (s === 200 && ids.has(k)) { const q = k.split('/').filter(Boolean); const l = ['en', 'ja'].includes(q[0]) ? q.shift() : 'zh'; const id = `${l}/${q[0] ?? ''}/${q.length}`; if (!kinds.has(id)) kinds.set(id, new Set([k])); const L = kinds.get(id), top = [...L].at(-1); if (long.get(k) > long.get(top)) { if (L.size > 1) L.delete(top); L.add(k) } } // 每种挑两张：头一张和最长的那张
let clicked = 0
if (!a.includes('--links-only')) {
  const { chromium } = await import('playwright'); const b = await chromium.launch(); const todo = [...new Set([...kinds.values()].flatMap((x) => [...x]))]
  await Promise.all(Array.from({ length: 9 }, async () => { for (let k; (k = todo.pop()); ) for (const width of [1440, 390]) {
    const p = await b.newPage({ viewport: { width, height: 900 } }); const err = []
    p.on('pageerror', (e) => err.push(`脚本出错 ${e.message.slice(0, 80)}`)); p.on('response', (r) => { if (r.status() >= 400 && new URL(r.url()).host === base.host) err.push(`${r.status()} ${new URL(r.url()).pathname}`) })
    try {
      await p.goto(new URL(k, base).href, { waitUntil: 'load', timeout: 30000 })
      if (new URL(p.url()).origin !== base.origin) throw new Error('页面跳到站外')
      const L = p.locator('main button:visible, main summary:visible, main [role=tab]:visible, main select:visible, [data-file]:visible, header button:visible'); const n = Math.min(await L.count(), 14)
      for (let i = 0; i < n; i++) { const e = L.nth(i); if (!(await e.isVisible().catch(() => false)) || !(await e.isEnabled().catch(() => false))) continue; await e.click({ timeout: 1500 }).then(() => clicked++, (x) => { if (/intercepts pointer/.test(x.message)) err.push(`按钮被挡住点不到：第 ${i + 1} 个`) }); await p.keyboard.press('Escape') }
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) err.push('页面能左右晃')
      const lap = await p.evaluate(textOnText); if (lap) err.push(`滚动时字压着字：${lap}`)
    } catch (e) { err.push(`打不开 ${e.message.slice(0, 60)}`) }
    for (const e of new Set(err)) bad.push(`${e} 在 ${k}（宽 ${width}）`); await p.close()
  } })); await b.close()
  if (!clicked) bad.push('未实际点通任何按钮')
}
console.log(`点了 ${seen.size} 个地址、${clicked} 个按钮，${bad.length ? `✖ ${bad.length} 处不对` : '全部能打开'}`); for (const x of bad.slice(0, 25)) console.log('  ' + x)
process.exitCode = bad.length ? 1 : 0
