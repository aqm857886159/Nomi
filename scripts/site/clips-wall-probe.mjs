#!/usr/bin/env node
// 作品墙量具（本机跑，不进 CI：要 playwright 和本机的成片目录）：
//   node scripts/site/clips-wall-probe.mjs [slug ...] [--shots <目录>]
// 起一个静态服务（官网 marketing/ + /clips/* 读 $NOMI_CLIPS_WORKDIR/out，支持 Range），用 Chromium 打开每个模型页的中英 × 1440 / 390，
// 量：首屏加载字节、同时在播的视频条数、第三方播放器数、横向溢出、每行贴两边、打开态放大倍数。任何一项超预算就退出码 1。
// 预算写在 docs/engineering/site-clips.md，这里是它的唯一实现。
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { CLIP_MAX_UPSCALE } from '../marketing/library/clips.mjs'
import { workdirOf } from './clips-source.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/** 首屏（加载完 + 2.5 秒）总字节预算与同时在播条数上限，按视口宽度。 */
export const BUDGETS = { 1440: { bytes: 3_000_000, playing: 4 }, 390: { bytes: 2_000_000, playing: 2 } }
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mp4': 'video/mp4', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' }

function serve(clipsOut) {
  return http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    let file = pathname.startsWith('/clips/') ? path.join(clipsOut, pathname.slice(7)) : path.join(root, 'marketing', pathname)
    if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file += '.html'
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end() }
    const size = fs.statSync(file).size
    const type = MIME[path.extname(file)] || 'application/octet-stream'
    const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/)
    if (range) {
      const start = Number(range[1])
      const end = range[2] ? Number(range[2]) : size - 1
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' })
      return fs.createReadStream(file, { start, end }).pipe(res)
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' })
    fs.createReadStream(file).pipe(res)
  })
}

const args = process.argv.slice(2)
const shotsAt = args.indexOf('--shots')
const shotsDir = shotsAt >= 0 ? args.splice(shotsAt, 2)[1] : null
const slugs = args.length ? args : ['minimax-h3']
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true })

const server = serve(path.join(workdirOf(), 'out'))
await new Promise((resolve) => server.listen(0, resolve))
const base = `http://localhost:${server.address().port}`
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
const failures = []
const rows = []
for (const slug of slugs) {
  for (const [locale, prefix] of [['zh', ''], ['en', '/en']]) {
    for (const width of [1440, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } })
      const page = await ctx.newPage()
      let bytes = 0
      // 用 CDP 的实收字节：视频是流式、常被浏览器中途取消，按响应体算会漏
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('Network.enable')
      cdp.on('Network.dataReceived', (e) => { bytes += e.encodedDataLength || e.dataLength })
      await page.goto(`${base}${prefix}/models/${slug}`, { waitUntil: 'networkidle' })
      await page.waitForTimeout(2500)
      const m = await page.evaluate(() => {
        const tiles = [...document.querySelectorAll('[data-clip]')]
        // 首屏铺满视口，下面的作品在版心内。每行都对它自己的容器检查两边，不跨区比较。
        const rowsByTop = new Map()
        let pairMiss = 0
        for (const t of tiles) {
          // 图文行由片子和说明共同铺满。横片靠左，窄竖片在左栏居中，说明靠右。
          const pair = t.closest('figure.pair')
          const b = (pair ?? t).getBoundingClientRect()
          const frame = pair?.parentElement ?? t.closest('[data-wall]')
          if (pair) {
            const film = t.getBoundingClientRect()
            const words = pair.querySelector('figcaption')?.getBoundingClientRect()
            const stacked = words && words.top >= film.bottom - 1
            const column = stacked ? b.width : words?.width
            if (!words || Math.abs(words.right - b.right) > 1 || film.left < b.left - 1
              || (!stacked && film.right > words.left + 1)
              || Math.abs(film.left + film.width / 2 - (b.left + column / 2)) > 1) pairMiss++
          }
          const key = Math.round(b.top + scrollY)
          rowsByTop.set(key, [...(rowsByTop.get(key) ?? []), { box: b, frame }])
        }
        const boxes = [...rowsByTop.values()].flat()
        const edgeMiss = [...rowsByTop.values()].filter((row) => {
          const { frame } = row[0]
          if (!frame) return Boolean(document.querySelector('[data-wall]'))
          const wall = frame.getBoundingClientRect()
          // 图文行直接放在 .wrap 里，内容的两边要扣除版心留白。
          const style = getComputedStyle(frame)
          const left = wall.left + parseFloat(style.paddingLeft)
          const right = wall.right - parseFloat(style.paddingRight)
          // 同一面墙里的竖片可能横跨两行，按这一行实际占到的左右边检查。
          const line = row[0].box.top + 1
          const across = boxes.filter((item) => item.frame === row[0].frame && item.box.top <= line && item.box.bottom > line)
          return row.some((tile) => tile.frame !== row[0].frame)
            || Math.abs(Math.min(...across.map((item) => item.box.left)) - left) > 1
            || Math.abs(Math.max(...across.map((item) => item.box.right)) - right) > 1
        }).length
        // 手机首屏的导航压进视频下沿，检查两个控件有没有遮住实际文字。
        const controls = [...document.querySelectorAll('.cg-hero [data-listen], .cg-hero .cg-motion')]
        const crumbs = document.querySelector('.cg-hero .crumbs')
        const coversCrumbs = crumbs && controls.some((button) => {
          const box = button.getBoundingClientRect()
          const text = document.createRange()
          text.selectNodeContents(crumbs)
          return [...text.getClientRects()].some((r) =>
            r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top)
        })
        return {
          tiles: tiles.length,
          coversCrumbs,
          pairMiss,
          rows: [...rowsByTop.values()].map((r) => r.length),
          edgeMiss,
          playing: [...document.querySelectorAll('[data-clip] video, [data-demo] video')].filter((v) => !v.paused).length,
          thirdParty: document.querySelectorAll('iframe,lite-youtube,blockquote.twitter-tweet').length,
          overflowX: document.documentElement.scrollWidth > innerWidth,
        }
      })
      const loadBytes = bytes // 点开之前：只算首屏加载，不含打开态才加载的带声音成片
      let upscale = null
      if (m.tiles > 0) {
        await page.locator('[data-clip]').first().click()
        await page.waitForTimeout(1200)
        upscale = await page.evaluate(() => { const v = document.querySelector('[data-dialog-video]'); return v.videoWidth ? v.getBoundingClientRect().width / v.videoWidth : null })
        const playingBehind = await page.evaluate(() => [...document.querySelectorAll('[data-clip] video')].filter((v) => !v.paused).length)
        if (playingBehind > 0) failures.push(`${slug} ${locale} ${width}: 打开态背后还有 ${playingBehind} 条在播`)
        if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${slug}-${locale}-${width}-open.png`) })
        await page.keyboard.press('Escape')
      }
      if (shotsDir) await page.screenshot({ path: path.join(shotsDir, `${slug}-${locale}-${width}.png`) })
      const budget = BUDGETS[width]
      const tag = `${slug} ${locale} ${width}`
      if (m.tiles > 0) {
        if (loadBytes > budget.bytes) failures.push(`${tag}: 首屏加载 ${(loadBytes / 1e6).toFixed(2)}MB 超过预算 ${(budget.bytes / 1e6).toFixed(0)}MB`)
        if (m.playing > budget.playing) failures.push(`${tag}: 同时在播 ${m.playing} 条超过上限 ${budget.playing}`)
        if (upscale && upscale > CLIP_MAX_UPSCALE + 0.01) failures.push(`${tag}: 打开态放大 ${upscale.toFixed(2)} 倍超过 ${CLIP_MAX_UPSCALE}`)
        if (m.edgeMiss) failures.push(`${tag}: ${m.edgeMiss} 行没有贴两边`)
        if (m.pairMiss) failures.push(`${tag}: ${m.pairMiss} 处图文行的画面和说明未对齐`)
      }
      if (m.thirdParty) failures.push(`${tag}: 有 ${m.thirdParty} 个第三方播放器`)
      if (m.coversCrumbs) failures.push(`${tag}: 视频控件遮住了面包屑导航`)
      if (m.overflowX) failures.push(`${tag}: 横向溢出`)
      rows.push(`${tag}: ${m.tiles} 条 行 ${m.rows.join('+') || '-'} 字节 ${(loadBytes / 1e6).toFixed(2)}MB 在播 ${m.playing} 放大 ${upscale ? upscale.toFixed(2) : '-'}`)
      await ctx.close()
    }
  }
}
await browser.close()
server.close()
console.log(rows.join('\n'))
if (failures.length) {
  console.error(`✖ 作品墙量具超预算：\n${failures.map((f) => `  - ${f}`).join('\n')}`)
  process.exitCode = 1
} else console.log('✅ 作品墙量具通过')
