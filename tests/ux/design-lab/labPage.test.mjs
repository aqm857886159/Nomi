// 「一个状态一个浏览上下文」这条不变量的回归测试（2026-09-06）。
//
// 立项根因：走查原来为整趟只建一个 context / 一个 page，然后在这一个 page 上逐态 goto。
// design-lab.html 在 vite dev 下是**未打包**的应用入口，每次加载都要拉一整张模块图；
// 同一个上下文累积到第 34 次加载就再也启动不起来。实测（同一个 URL 连导 60 次）：
//   复用单 page  → 34/60，第 34 次 waitForFunction 恒超时；
//   每次新 context → 60/60，共 28.5s。
// 那一刻服务器对 node fetch 照答 200、浏览器进程健在、同一浏览器里新建 context 立刻成功——
// 所以坏掉的既不是服务器也不是浏览器，是那个被复用了太多次的上下文。
//
// 这里不起真浏览器：要钉住的不是「Chromium 能撑几次」，而是**我们这一侧的生命周期契约**——
// 每次取页面都新建上下文、用完必关、回调抛错也得关。拿假 browser 断言这三件事，
// 比起真跑 34 次快而且不看机器脸色。
import { describe, expect, it } from 'vitest'
import { watchUnservedRuntimeUrls, withFreshLabPage } from './labPage.mjs'
import { readLabStates } from './labStates.mjs'
import { AUTO_BUNDLE_STATE_THRESHOLD, shouldBundleLabWalk } from './walkScreen.mjs'

function fakeBrowser() {
  const contexts = []
  return {
    contexts,
    async newContext(options) {
      const context = {
        options,
        closed: false,
        pages: [],
        async newPage() {
          const page = { id: `${contexts.length - 1}:${context.pages.length}` }
          context.pages.push(page)
          return page
        },
        async close() { context.closed = true },
      }
      contexts.push(context)
      return context
    },
  }
}

describe('走查取页面的生命周期', () => {
  it('每次调用都新建一个上下文，不跨调用复用', async () => {
    const browser = fakeBrowser()
    const first = await withFreshLabPage(browser, { viewport: { width: 10, height: 10 } }, async (page) => page)
    const second = await withFreshLabPage(browser, { viewport: { width: 10, height: 10 } }, async (page) => page)
    expect(browser.contexts).toHaveLength(2)
    expect(first).not.toBe(second)
    expect(browser.contexts.map((c) => c.pages.length)).toEqual([1, 1])
  })

  it('回调正常结束就关掉上下文，并把回调的返回值透传出来', async () => {
    const browser = fakeBrowser()
    const value = await withFreshLabPage(browser, {}, async () => '截好了')
    expect(value).toBe('截好了')
    expect(browser.contexts[0].closed).toBe(true)
  })

  it('回调抛错也必须关掉上下文，错照样往外抛', async () => {
    const browser = fakeBrowser()
    await expect(withFreshLabPage(browser, {}, async () => { throw new Error('这一态挂了') }))
      .rejects.toThrow('这一态挂了')
    expect(browser.contexts[0].closed).toBe(true)
  })

  it('取景参数原样交给 newContext（视口/缩放/配色不能在这一层被改写）', async () => {
    const browser = fakeBrowser()
    const options = { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, colorScheme: 'light' }
    await withFreshLabPage(browser, options, async () => {})
    expect(browser.contexts[0].options).toEqual(options)
  })
})

describe('走查主体不许留跨状态的页面', () => {
  it('walkScreen 只经由 withFreshLabPage 取页面', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const url = await import('node:url')
    const here = path.dirname(url.fileURLToPath(import.meta.url))
    const source = fs.readFileSync(path.join(here, 'walkScreen.mjs'), 'utf8')
      .replace(/^\s*\/\/.*$/gm, '')
    // 直接 newPage/newContext 就意味着又出现了一条不受生命周期约束的取页面路径。
    expect(source).not.toMatch(/\.newPage\(/)
    expect(source).not.toMatch(/\.newContext\(/)
    expect(source).toMatch(/withFreshLabPage/)
  })
})

describe('多状态走查默认走打包托管', () => {
  it('阈值为 16：单态 / 小屏不增加构建开销，多状态屏自动走打包托管', () => {
    expect(AUTO_BUNDLE_STATE_THRESHOLD).toBe(16)
    expect(shouldBundleLabWalk(1)).toBe(false)
    expect(shouldBundleLabWalk(15)).toBe(false)
    expect(shouldBundleLabWalk(16)).toBe(true)
    expect(shouldBundleLabWalk(79)).toBe(true)
  })

  it('显式传 bundle 开关时尊重调用方覆盖', () => {
    expect(shouldBundleLabWalk(1, true)).toBe(true)
    expect(shouldBundleLabWalk(79, false)).toBe(false)
  })

  it('walkDesignLabScreen 把状态数交给 shouldBundleLabWalk 再启动实验室服务器', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const url = await import('node:url')
    const here = path.dirname(url.fileURLToPath(import.meta.url))
    const source = fs.readFileSync(path.join(here, 'walkScreen.mjs'), 'utf8')
      .replace(/^\s*\/\/.*$/gm, '')
    expect(source).toMatch(/startWalkLabServer\([\s\S]*?shouldBundleLabWalk\(/)
  })

  it('走打包托管的 design-lab 走查不许在浏览器里动态 import Vite 开发期 /src/ 模块', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const url = await import('node:url')
    const uxDir = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)))
    const offenders = []
    for (const entry of fs.readdirSync(uxDir).filter((name) => name.startsWith('design-lab-') && name.endsWith('.walk.mjs')).sort()) {
      const code = fs.readFileSync(path.join(uxDir, entry), 'utf8').replace(/^\s*\/\/.*$/gm, '')
      if (!code.includes('walkDesignLabScreen')) continue
      const screenMatch = code.match(/screen:\s*['"]([^'"]+)['"]/)
      if (!screenMatch) continue
      const bundleMatch = code.match(/\bbundle:\s*(true|false)\b/)
      const explicitBundle = bundleMatch ? bundleMatch[1] === 'true' : undefined
      if (!shouldBundleLabWalk(readLabStates(screenMatch[1]).length, explicitBundle)) continue
      if (/import\s*\(\s*['"`]\/src\//.test(code)) offenders.push(entry)
    }
    expect(offenders).toEqual([])
  })
})

describe('请求守卫：没人送的 nomi-local://runtime/', () => {
  const fakePage = () => {
    const handlers = {}
    return { handlers, on: (event, handler) => { handlers[event] = handler } }
  }
  const request = (url) => ({ url: () => url })

  it('请求一发出就记下，同一地址只记一次；别的地址不记', () => {
    const page = fakePage()
    const urls = watchUnservedRuntimeUrls(page)
    page.handlers.request(request('nomi-local://runtime/first-film/still-1.jpg'))
    page.handlers.requestfailed(request('nomi-local://runtime/first-film/still-1.jpg'))
    page.handlers.request(request('http://127.0.0.1:5197/assets/a.js'))
    page.handlers.request(request('nomi-local://asset/lab/preview.mp4'))
    expect(urls).toEqual(['nomi-local://runtime/first-film/still-1.jpg'])
  })
})
