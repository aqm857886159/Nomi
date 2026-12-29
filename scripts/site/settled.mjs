#!/usr/bin/env node
// 新版换上线后要一会儿才铺到各处，铺到一半就去点会误报。这里等到线上真的都是这一版：
// 随手抽 40 页和本地这一版逐页比，连着四轮都一样才算铺好。最多等 5 分钟，等不到退出码 1。
// 页面清单从标准输入来：(cd marketing && find . -name '*.html' ! -name 404.html) | node scripts/site/settled.mjs [网址，默认线上] [--once]
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
// 只从页面里找地址，不从源码猜
export const refs = (html) => [...html.replace(/<script\b[\s\S]*?<\/script>|<!--[\s\S]*?-->/g, '').matchAll(/<(a|img|source|video|link|script)\b[^>]*?\s(?:href|src|poster)="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&amp;/g, '&')])
export const print = (html) => refs(html).map((r) => r.join(' ')).filter((r) => !/cdn-cgi|mailto:/.test(r)).join('\n')
export const pageUrl = (file) => '/' + file.split(path.sep).join('/').replace(/\.html$/, '').replace(/(^|\/)index$/, '$1').replace(/(.)\/$/, '$1')
export async function same(base, root, files) {
  const bad = await Promise.all(files.map(async (f) => { try { const r = await fetch(new URL(pageUrl(f), base), { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'nomi-site-click' } }); return r.ok && print(await r.text()) === print(fs.readFileSync(path.join(root, f), 'utf8')) ? '' : pageUrl(f) } catch { return pageUrl(f) } }))
  return bad.filter(Boolean)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2), base = a.find((x) => /^https?:/.test(x)) ?? 'https://nomiaqm.com', root = path.join(import.meta.dirname, '../../marketing')
  const all = fs.readFileSync(0, 'utf8').split('\n').map((f) => f.replace(/^\.\//, '')).filter(Boolean), start = Date.now(); let ok = 0, bad = []
  while (ok < 4 && Date.now() - start < 300_000) { bad = await same(base, root, [...all].sort(() => Math.random() - 0.5).slice(0, 40)); ok = bad.length ? 0 : ok + 1; if (a.includes('--once')) break; if (ok < 4) await new Promise((r) => setTimeout(r, 5000)) }
  console.log(bad.length ? `✖ 还有 ${bad.length} 页不是这一版：${bad.slice(0, 4).join('、')}` : `线上都是这一版了（等了 ${Math.round((Date.now() - start) / 1000)} 秒）`); process.exit(bad.length ? 1 : 0)
}
