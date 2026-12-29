#!/usr/bin/env node
// 像用户一样把官网点一遍：每一页的每个链接、图片、视频都真的打开；每种页面挑一张，把能点的按钮逐个点一下。
// node scripts/site/click-site.mjs [网址，默认线上] [--links-only]   有一处打不开就退出码 1。上线走 go-live.sh，它会来叫这里。
// 只从页面出发找地址，不从源码猜；相对地址、锚点、站内绝对地址全按浏览器的规则算。
import path from 'node:path'
const a = process.argv.slice(2), base = new URL(a.find((x) => /^https?:/.test(x)) ?? 'https://nomiaqm.com')
const seen = new Map(), from = new Map(), ids = new Map(), hashes = [], queue = []
const push = (u, page) => { const k = u.pathname + u.search; if (!from.has(k)) { from.set(k, page); queue.push(k) } }
export const refs = (html) => [...html.replace(/<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->/g, '').matchAll(/<(a|img|source|video|link|script)\b[^>]*?\s(?:href|src|poster)="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&amp;/g, '&')])
async function visit(k) {
  for (let n = 0; ; n++) try {
    const page = !path.extname(k.split('?')[0]) || /\.(html|md)$/.test(k)
    const r = await fetch(new URL(k, base), { method: page ? 'GET' : 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'nomi-site-click' } })
    seen.set(k, r.status)
    if (!page || !r.ok || !/html/.test(r.headers.get('content-type') ?? '')) return
    const html = await r.text(), here = new URL(r.url); ids.set(here.pathname, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])))
    for (const [tag, v] of refs(html)) {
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
push(new URL('/', base), '首页'); for (const p of ['/en/', '/ja/']) push(new URL(p, base), '语言')
let busy = 0; await new Promise((done) => { const pump = () => { while (busy < 40 && queue.length) { busy++; visit(queue.shift()).finally(() => { busy--; pump() }) } if (!busy && !queue.length) done() }; pump() })
const bad = [...seen].filter(([, s]) => s !== 200).map(([k, s]) => `${s} ${k}　在 ${from.get(k)}`)
for (const [p, h, k] of hashes) if (ids.has(p) && !ids.get(p).has(h) && !/^(:~:|资料-)/.test(h)) bad.push(`锚点没有 ${p}#${h}　在 ${k}`)
const kinds = new Map(); for (const [k, s] of seen) if (s === 200 && ids.has(k)) { const q = k.split('/').filter(Boolean); const l = ['en', 'ja'].includes(q[0]) ? q.shift() : 'zh'; const id = `${l}/${q[0] ?? ''}/${q.length}`; if (!kinds.has(id)) kinds.set(id, k) }
let clicked = 0
if (!a.includes('--links-only')) {
  const { chromium } = await import('playwright'); const b = await chromium.launch(); const todo = [...kinds.values()]
  await Promise.all(Array.from({ length: 9 }, async () => { for (let k; (k = todo.pop()); ) for (const width of [1440, 390]) {
    const p = await b.newPage({ viewport: { width, height: 900 } }); const err = []
    p.on('pageerror', (e) => err.push(`脚本出错 ${e.message.slice(0, 80)}`)); p.on('response', (r) => { if (r.status() >= 400 && new URL(r.url()).host === base.host) err.push(`${r.status()} ${new URL(r.url()).pathname}`) })
    try {
      await p.goto(new URL(k, base).href, { waitUntil: 'load', timeout: 30000 }); const L = p.locator('main button:visible, main summary:visible, main [role=tab]:visible, main select:visible, [data-file]:visible, header button:visible'); const n = Math.min(await L.count(), 14)
      for (let i = 0; i < n; i++) { const e = L.nth(i); if (!(await e.isVisible().catch(() => false)) || !(await e.isEnabled().catch(() => false))) continue; await e.click({ timeout: 1500 }).then(() => clicked++, (x) => { if (/intercepts pointer/.test(x.message)) err.push(`按钮被挡住点不到：第 ${i + 1} 个`) }); await p.keyboard.press('Escape') }
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) err.push('页面能左右晃')
    } catch (e) { err.push(`打不开 ${e.message.slice(0, 60)}`) }
    for (const e of new Set(err)) bad.push(`${e}　在 ${k}（宽 ${width}）`); await p.close()
  } })); await b.close()
}
console.log(`点了 ${seen.size} 个地址、${clicked} 个按钮，${bad.length ? `✖ ${bad.length} 处不对` : '全部能打开'}`); for (const x of bad.slice(0, 25)) console.log('  ' + x)
process.exitCode = bad.length ? 1 : 0
