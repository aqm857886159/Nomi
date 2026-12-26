import { createRequire } from 'node:module'
import path from 'node:path'
import type { Page } from 'playwright'

// 浏览器单测挂产品代码，打包和开页都只走这里。页面开在 http://localhost/，和产品窗口一样是安全环境：
// 空白页（page.setContent / about:blank）里没有 crypto.randomUUID，localStorage 一碰就抛，产品代码一加载就崩，崩的不是产品的毛病。
// 浏览器由测试文件自己 import playwright 来起：推送前那步靠这句认出要起浏览器的单测，所以这里只拿类型。
// 产品包按 import() 分块，用到才装，和产品窗口一样。整包塞进页面时，每开一页要解析 30 MB（1.4 秒），一百多条的那份光装包就要两分半。

const PAGE_URL = 'http://localhost/'
const BUNDLE_URL = `${PAGE_URL}product/`
const OUT_DIR = path.resolve('/product')
const LOADERS = {
  '.css': 'empty', '.md': 'text',
  ...Object.fromEntries(['.svg', '.png', '.jpg', '.webp', '.woff2', '.glb', '.hdr', '.wasm', '.mp4'].map((extension) => [extension, 'dataurl'])),
}

/** 打好的产品包：地址 → 脚本。entry 是要先跑的那个。 */
export type ProductBundle = { readonly entry: string; readonly files: ReadonlyMap<string, string> }

/** 把一段会 import 产品代码的入口打成一包，交给 openProductPage 的 scripts。 */
export async function bundleProduct(contents: string, { nodeEnv = 'development', plugins = [] }: { nodeEnv?: 'development' | 'production'; plugins?: unknown[] } = {}): Promise<ProductBundle> {
  const require = createRequire(import.meta.url)
  const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
  const result: { outputFiles: { path: string; text: string }[] } = await build({
    stdin: { contents, resolveDir: process.cwd(), sourcefile: 'entry.tsx', loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'esm', splitting: true, outdir: OUT_DIR, entryNames: 'entry', jsx: 'automatic', logLevel: 'error',
    loader: LOADERS, plugins,
    define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv), 'import.meta.url': JSON.stringify(PAGE_URL), 'import.meta.env': '{"DEV":false,"PROD":true,"MODE":"test"}', global: 'globalThis' },
  })
  const urlOf = (file: string) => new URL(path.relative(OUT_DIR, file).split(path.sep).join('/'), BUNDLE_URL).href
  return { entry: urlOf(path.join(OUT_DIR, 'entry.js')), files: new Map(result.outputFiles.map((file) => [urlOf(file.path), file.text])) }
}

/** 在安全环境的页面里依次放进样式和脚本。脚本一启动就抛的错直接从这里抛出来，不用等到找不到元素才超时。 */
export async function openProductPage(page: Page, { scripts, styles = [], colorScheme }: {
  scripts: readonly (string | ProductBundle)[]
  styles?: readonly string[]
  colorScheme?: 'light' | 'dark'
}): Promise<void> {
  const root = colorScheme ? `<html data-mantine-color-scheme="${colorScheme}">` : '<html>'
  await page.route(PAGE_URL, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>${root}<body><main id="root"></main></body></html>` }))
  await page.goto(PAGE_URL)
  for (const content of styles) await page.addStyleTag({ content })
  for (const script of scripts) {
    if (typeof script === 'string') { await page.evaluate(script); continue }
    await page.route(`${BUNDLE_URL}**`, (route) => {
      const body = script.files.get(route.request().url())
      return body === undefined ? route.fallback() : route.fulfill({ contentType: 'text/javascript; charset=utf-8', body })
    })
    await page.evaluate(`import(${JSON.stringify(script.entry)}).then(() => undefined)`)
  }
}
