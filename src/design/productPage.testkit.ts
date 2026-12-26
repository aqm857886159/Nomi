import { createRequire } from 'node:module'
import type { Page } from 'playwright'

// 浏览器单测挂产品代码，打包和开页都只走这里。页面开在 http://localhost/，和产品窗口一样是安全环境：
// 空白页（page.setContent / about:blank）里没有 crypto.randomUUID，localStorage 一碰就抛，产品代码一加载就崩，崩的不是产品的毛病。
// 浏览器由测试文件自己 import playwright 来起：推送前那步靠这句认出要起浏览器的单测，所以这里只拿类型。

const PAGE_URL = 'http://localhost/'
const LOADERS = {
  '.css': 'empty', '.md': 'text',
  ...Object.fromEntries(['.svg', '.png', '.jpg', '.webp', '.woff2', '.glb', '.hdr', '.wasm', '.mp4'].map((extension) => [extension, 'dataurl'])),
}

/** 把一段会 import 产品代码的入口打成一个能直接跑的脚本。 */
export async function bundleProduct(contents: string, { nodeEnv = 'development', plugins = [] }: { nodeEnv?: 'development' | 'production'; plugins?: unknown[] } = {}): Promise<string> {
  const require = createRequire(import.meta.url)
  const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
  const result = await build({
    stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'error',
    loader: LOADERS, plugins,
    define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv), 'import.meta.url': JSON.stringify(PAGE_URL), 'import.meta.env': '{"DEV":false,"PROD":true,"MODE":"test"}', global: 'globalThis' },
  })
  return result.outputFiles[0].text
}

/** 在安全环境的页面里依次放进样式和脚本。脚本一启动就抛的错直接从这里抛出来，不用等到找不到元素才超时。 */
export async function openProductPage(page: Page, { scripts, styles = [], colorScheme }: {
  scripts: readonly string[]
  styles?: readonly string[]
  colorScheme?: 'light' | 'dark'
}): Promise<void> {
  const root = colorScheme ? `<html data-mantine-color-scheme="${colorScheme}">` : '<html>'
  await page.route(PAGE_URL, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>${root}<body><main id="root"></main></body></html>` }))
  await page.goto(PAGE_URL)
  for (const content of styles) await page.addStyleTag({ content })
  for (const script of scripts) await page.evaluate(script)
}
