#!/usr/bin/env node
// 新版换上线后要一会儿才铺到各处，铺到一半就去点会误报。这里等待抽样页面的引用与本地一致：
// 核对首页并抽 40 页和本地这一版逐页比，连着四轮都一样才算铺好。最多等 5 分钟，等不到退出码 1。
// 页面清单从标准输入来：(cd marketing && find . -name '*.html' ! -name 404.html) | node scripts/site/settled.mjs [网址，默认线上] [--once]
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse } from 'parse5'
import { routeFromOutputPath } from '../marketing/routes.mjs'

// 只读标签属性，脚本正文和注释里的 HTML 示例不是资源。保留外链脚本、锚点和视频的两个地址。
export function refs(html) {
  const result = []
  function visit(node) {
    if (['a', 'img', 'source', 'video', 'link', 'script'].includes(node.tagName)) {
      for (const name of ['href', 'src', 'poster']) {
        const attr = node.attrs.find((item) => item.name === name)
        if (attr) result.push([node.tagName, attr.value])
      }
    }
    const demo = node.attrs?.find((item) => item.name === 'data-live-demo')
    if (demo) result.push(['iframe', demo.value])
    for (const child of node.content?.childNodes ?? node.childNodes ?? []) visit(child)
  }
  visit(parse(html, { scriptingEnabled: false }))
  return result
}
export const print = (html) => refs(html).map((r) => r.join(' ')).filter((r) => !/cdn-cgi|mailto:/.test(r)).join('\n')
export const pageUrl = (file) => routeFromOutputPath(file.split(path.sep).join('/'))
export async function same(base, root, files) {
  const bad = await Promise.all(files.map(async (f) => { try { const r = await fetch(new URL(pageUrl(f), base), { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'nomi-site-click' } }); return r.ok && new URL(r.url).origin === new URL(base).origin && print(await r.text()) === print(fs.readFileSync(path.join(root, f), 'utf8')) ? '' : pageUrl(f) } catch { return pageUrl(f) } }))
  return bad.filter(Boolean)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2), base = a.find((x) => /^https?:/.test(x)) ?? 'https://nomiaqm.com', root = path.join(import.meta.dirname, '../../marketing')
  const all = fs.readFileSync(0, 'utf8').split('\n').map((f) => f.replace(/^\.\//, '')).filter(Boolean)
  if (!all.length) throw new Error('没有待核对页面')
  const start = Date.now()
  const goal = a.includes('--once') ? 1 : 4
  const home = all.filter((f) => ['index.html', 'en/index.html', 'ja/index.html'].includes(f))
  let ok = 0, bad = []
  while (ok < goal && Date.now() - start < 300_000) {
    const sample = [...all].sort(() => Math.random() - 0.5).slice(0, 40)
    bad = await same(base, root, [...new Set([...home, ...sample])])
    ok = bad.length ? 0 : ok + 1
    if (goal === 1) break
    if (ok < goal) await new Promise((r) => setTimeout(r, 5000))
  }
  if (ok !== goal) {
    console.error(`✖ 页面引用连续一致 ${ok}/${goal} 轮`, bad.slice(0, 4).join('、'))
    process.exitCode = 1
  } else {
    console.log(`页面引用连续一致 ${ok} 轮（等了 ${Math.round((Date.now() - start) / 1000)} 秒）`)
  }
}
