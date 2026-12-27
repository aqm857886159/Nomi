// 教程站（marketing-docs/，Astro Starlight）产物进官网的唯一接口：
//   · 哪些落盘文件属于教程站、站内链接怎么改成官网的干净地址、页面清单（marketing/data/docs-pages.json）怎么读写；
//   · sitePages()（pages.mjs）读这份清单，把教程页并进官网页面清单——sitemap、hreflang、孤儿清理、全部 check-site-* 门岗
//     从此对教程页和对其它页一视同仁。
// 构建本身（跑 astro、拷贝）在 scripts/build-marketing-docs.mjs；这里只放可单测的纯函数和读清单。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { counterpartOutputPath, localizedRoutes, routeFromOutputPath } from './routes.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const DOCS_MANIFEST = 'marketing/data/docs-pages.json'
export const DOCS_CONTENT_ROOT = 'marketing-docs/src/content/docs'
/** Astro 产物里整目录搬进 marketing/ 的静态资源（哈希文件名的脚本样式、Pagefind 搜索索引）。 */
export const DOCS_ASSET_DIRS = ['_astro', 'pagefind']

function walkRelativeFiles(directory, base = directory) {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    return entry.isDirectory() ? walkRelativeFiles(file, base) : [path.relative(base, file).split(path.sep).join('/')]
  })
}

/** 教程源文件（marketing-docs/src/content/docs/...mdx）→ 落盘相对 marketing/ 的 HTML 路径。 */
export function docsHtmlPathFromSource(sourceRelativePath) {
  const normalized = String(sourceRelativePath).replaceAll('\\', '/')
  if (!/\.(?:mdx|md)$/i.test(normalized)) return null
  const withoutExt = normalized.replace(/\.(?:mdx|md)$/i, '')
  const htmlPath = withoutExt.endsWith('/index')
    ? `${withoutExt.slice(0, -'/index'.length)}.html`
    : `${withoutExt}.html`
  return isDocsHtml(htmlPath) ? htmlPath : null
}

/** 落盘路径（如 marketing/docs.html 或 marketing/en/docs/start/first-project.html）→ 对应教程源文件路径。 */
export function docsSourceFileForOutput(relativePath, root = repoRoot) {
  const stripped = String(relativePath).replace(/^marketing\//, '').replace(/\.html$/, '')
  for (const candidate of [
    `${DOCS_CONTENT_ROOT}/${stripped}.mdx`,
    `${DOCS_CONTENT_ROOT}/${stripped}.md`,
    `${DOCS_CONTENT_ROOT}/${stripped}/index.mdx`,
    `${DOCS_CONTENT_ROOT}/${stripped}/index.md`,
  ]) {
    if (fs.existsSync(path.join(root, candidate))) return candidate
  }
  return null
}

/** 从已入库的教程源码直接推导页面清单（无需先跑 Astro 即可得到与 docs-pages.json 同构的清单）。 */
export function docsManifestFromSources(root = repoRoot) {
  const htmlPaths = walkRelativeFiles(path.join(root, DOCS_CONTENT_ROOT))
    .map(docsHtmlPathFromSource)
    .filter(Boolean)
  if (htmlPaths.length === 0) return []
  return manifestFromHtmlPaths(htmlPaths)
}

/** 只发布已有译文的教程页，不搬 Starlight 自动补出的默认语言副本。 */
export function isDocsHtml(relativePath) {
  if (!/^(?:(?:en|ja)\/)?docs(?:\.html$|\/.+\.html$)/.test(relativePath)) return false
  const route = routeFromOutputPath('marketing/' + relativePath)
  return Object.values(localizedRoutes(route)).includes(route)
}

/**
 * Starlight 在 file 格式下把站内链接写成 `/docs/x.html`，官网门岗要干净地址（无 .html）。
 * 只改以 `/` 开头的 href（站内链接）；外链和页内锚点不动。`/x.html#a` 保留锚点。
 */
export function cleanInternalLinks(html) {
  return html.replace(/(\shref=")(\/[^"#?]*?)\.html((?:[#?][^"]*)?")/g, (_, open, pathname, rest) => {
    const clean = pathname === '/index' ? '/' : pathname === '/en/index' ? '/en/' : pathname
    return `${open}${clean}${rest}`
  })
}

/** 清单：[{ zh: 'marketing/docs.html', en: 'marketing/en/docs.html' }, …]，中文路径排序。每个中文页必须有英文对页。 */
export function manifestFromHtmlPaths(marketingRelativePaths) {
  const zh = marketingRelativePaths.filter((file) => !file.startsWith('en/') && !file.startsWith('ja/')).sort()
  const english = new Set(marketingRelativePaths.filter((file) => file.startsWith('en/')))
  const japanese = new Set(marketingRelativePaths.filter((file) => file.startsWith('ja/')))
  const missing = []
  const pages = zh.map((file) => {
    const pair = counterpartOutputPath(`marketing/${file}`)
    if (!english.has(pair.slice('marketing/'.length))) missing.push(pair)
    const ja = japanese.delete('ja/' + file) ? { ja: 'marketing/ja/' + file } : {}
    return { ...ja, zh: `marketing/${file}`, en: pair }
  })
  if (japanese.size) throw new Error('日文教程缺少原文：' + [...japanese].join(', '))
  const unpaired = [...english].filter((file) => !zh.includes(file.slice('en/'.length)))
  if (missing.length || unpaired.length) {
    throw new Error(`教程页中英必须成对。缺英文：${missing.join('、') || '无'}；缺中文：${unpaired.join('、') || '无'}`)
  }
  return pages
}

export const formatManifest = (pages) => `${JSON.stringify({
  _comment: '教程站页面清单（由 scripts/build-marketing-docs.mjs 生成，勿手改）。sitePages() 读它，把教程页并进官网页面清单。',
  pages,
}, null, 2)}\n`

export function readDocsManifest(root = repoRoot) {
  const file = path.join(root, DOCS_MANIFEST)
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')).pages
  return docsManifestFromSources(root)
}

/**
 * 并进 sitePages() 的教程页条目。内容不是生成器渲染的，而是 Astro 已经落盘的 HTML，
 * 所以 `prebuilt: true`：生成器只拿它算 sitemap 和孤儿清理，不重写它（重写的责任在 build-marketing-docs.mjs）。
 */
export function docsPages(root = repoRoot) {
  return readDocsManifest(root).map((output) => ({
    prebuilt: true,
    output: { 'zh-CN': output.zh, en: output.en, ...(output.ja ? { ja: output.ja } : {}) },
    render: (locale) => {
      const relativeOutput = locale === 'zh-CN' ? output.zh : output[locale]
      const target = path.join(root, relativeOutput)
      if (fs.existsSync(target)) return fs.readFileSync(target, 'utf8')
      throw new Error(`教程页 ${path.relative(root, target)} 不在磁盘上：先跑 pnpm run build:docs`)
    },
  }))
}

/**
 * 比对「重建出来的页面」和「入库的页面」时，抹掉打包器自己算的哈希：`_astro/<名>.<8 位哈希>.css|js` 的文件名哈希，
 * 以及 Astro 组件样式作用域类 `astro-<8 位哈希>`。它们是构建工具的内部产物，会随平台 / 依赖布局变化（2026-10-12 CI 在
 * Linux 上重建，文件名哈希和入库的对不上），不是页面内容。页面文字、结构、链接、元数据仍然逐字比对；
 * 入库产物自己内部引用得上（文件在不在）由 check-site-links 守。
 */
export function normalizeBundlerHashes(html) {
  return html
    .replace(/(\/_astro\/[^"'\s]*?)\.[A-Za-z0-9_-]{8}\.(css|js)/g, '$1.HASH.$2')
    .replace(/astro-[a-z0-9]{8}/g, 'astro-HASH')
}

/**
 * `_astro/` 下打包产物的「逻辑名」：抹掉文件名里的 8 位哈希（`common.KRJgqbup.css` → `common.HASH.css`）。
 * 同一份源码在 Windows 和 Linux 上打出的样式文件内容（于是哈希）可以不同（CI 上 common 样式的哈希与本机不同，
 * 且 d7f8d4780 挡掉根目录 postcss 之后依旧不同），所以门岗核「这个逻辑文件在不在」，不核哈希名；
 * 入库页面引用的哈希名在不在磁盘上，由 missingAstroReferences 守。
 */
export const logicalAssetName = (relativePath) => relativePath
  .replace(/\.[A-Za-z0-9_-]{8}\.(css|js)$/, '.HASH.$1')
  // Pagefind 的索引与元数据：文件名里的哈希同样随平台变（CI 报过 index/en_235b578 与本机 en_cdcf5a8 不同）。
  // 片段 fragment/ 的名字是内容哈希，两边一致，仍逐字核。
  .replace(/^(pagefind\/index\/[a-z-]+)_[0-9a-f]+(\.pf_index)$/, '$1_HASH$2')
  .replace(/^(pagefind\/pagefind\.[a-z-]+)_[0-9a-f]+(\.pf_meta)$/, '$1_HASH$2')

/** 教程页直接引用的脚本样式，以及打包脚本静态或按需加载的相对模块，都得在本次发布包内。 */
export function missingAstroReferences(htmlByPath, astroFilesOnDisk, scriptsByPath = new Map()) {
  const present = new Set(astroFilesOnDisk)
  const missing = []
  for (const [page, html] of htmlByPath) {
    for (const match of html.matchAll(/\/_astro\/([^"'\s?#]+)/g)) {
      if (!present.has(match[1])) missing.push(`${page} → _astro/${match[1]}`)
    }
  }
  for (const [script, contents] of scriptsByPath) {
    for (const match of contents.matchAll(/\b(?:from|import)\s*\(?\s*["'`](\.\.?\/[^"'`\s?#]+\.js)["'`]/g)) {
      const file = path.posix.join(path.posix.dirname(script), match[1])
      if (!present.has(file)) missing.push(`_astro/${script} → _astro/${file}`)
    }
  }
  return missing
}

/** 对照本次 Pagefind 的语言清单检查运行时、元数据、语言索引及搜索结果片段。 */
export function missingPagefindReferences(entryJsonText, pagefindFilesOnDisk) {
  const present = new Set(pagefindFilesOnDisk)
  const languages = Object.entries(JSON.parse(entryJsonText).languages ?? {})
  if (!languages.length) return ['pagefind-entry.json 缺少搜索语言']
  const required = new Set(['pagefind.js', 'pagefind-worker.js'])
  for (const [name, language] of languages) {
    required.add(`pagefind.${language.hash}.pf_meta`)
    required.add(`wasm.${language.wasm || 'unknown'}.pagefind`)
    for (const [dir, ext] of [['index', '.pf_index'], ['fragment', '.pf_fragment']]) {
      const prefix = `${dir}/${name}_`
      if (!pagefindFilesOnDisk.some((file) => file.startsWith(prefix) && file.endsWith(ext))) required.add(`${prefix}*${ext}`)
    }
  }
  return [...required].filter((file) => !present.has(file)).map((file) => `pagefind-entry.json → pagefind/${file}`)
}
