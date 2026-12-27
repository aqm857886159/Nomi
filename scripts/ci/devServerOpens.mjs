// 开发服务器起得来吗：真浏览器打开首页和设计实验室，两页都要真的画出来，页面不许抛错。
// 为什么要它（2026-12-27）：首页多用了一个依赖、没写进 vite.config.ts 的预打包名单，首页和实验室页都打不开，
// 生产构建照样过；要等走查、画布、弹层普查三处真浏览器检查一起红了，才知道是同一个根。这里十几秒就说出来。
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import { createServer } from 'vite'

const PAGES = [
  // 装载失败时外壳会摆一块写着重新加载的牌子（data-chunk-boundary），那里也有按钮，所以两样一起看。
  { name: '首页', url: '/', opened: () => document.querySelector('#root button, [data-chunk-boundary]') },
  { name: '设计实验室', url: '/design-lab.html', opened: () => window.__designLabStates?.length && document.querySelector('#design-lab-root')?.childElementCount },
]
/** 冷启动要现编两千来个模块，云端十几秒；到点还没画出来就是没起来。 */
const OPEN_BUDGET_MS = 60_000

const server = await createServer({
  root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
await server.listen()
const browser = await chromium.launch()
try {
  for (const { name, url, opened } of PAGES) {
    const started = Date.now()
    const page = await browser.newPage()
    const thrown = []
    const said = []
    page.on('pageerror', (error) => thrown.push(error.message))
    page.on('console', (message) => { if (message.type() === 'error') said.push(message.text().replace(/^(?:%\w\s*)+/, '')) })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}${url}`, { timeout: OPEN_BUDGET_MS })
    // 模块装不上会先抛错、页面一直空着：抛了就不用等满。
    const drawn = page.waitForFunction(opened, null, { timeout: OPEN_BUDGET_MS }).then(() => page.locator('[data-chunk-boundary]').count()).then((broken) => broken === 0, () => false)
    const ok = await Promise.race([drawn, page.waitForEvent('pageerror', { timeout: 0 }).then(() => false, () => false)])
    if (ok && thrown.length === 0) console.log(`${name}打得开（${((Date.now() - started) / 1000).toFixed(1)} 秒）`)
    else {
      process.exitCode = 1
      const why = [...new Set([...thrown, ...said])].slice(0, 5).join('\n') || `${OPEN_BUDGET_MS / 1000} 秒没画出来`
      console.log(`::error title=开发服务器打不开${name}::${`${why}\n多半是新用的依赖没写进 vite.config.ts 的 optimizeDeps.include`.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`)
    }
    await page.close()
  }
} finally {
  await browser.close()
  await server.close()
}
