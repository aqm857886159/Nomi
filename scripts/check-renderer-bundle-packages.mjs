#!/usr/bin/env node
// 渲染包里装了哪些 npm 包、各多少字节：按渲染进程生产构建的 sourcemap 数，和提交的清单
// docs/engineering/renderer-bundle-packages.json 逐包对照。
//
// 为什么有这道：#1931 把 budoux 接进渲染进程时，它的入口顺带拉进只给 node 用的 linkedom 链（约 350KB），
// 单测、门岗、开发服务器全绿；只有真构建后按 sourcemap 数才看得见（压缩产物里 grep 包名是 0 个）。
// 复盘：docs/engineering/direction-checks/2026-12-14-renderer-bundle-node-only-deps.md
//
// 判据（容差 10KB，按包源码字节数）：清单外的新包、清单里有但包里没了、单个包比清单多或少超过容差，都红；
// 报错点名包名、字节数和引入链（第一跳是我们自己的哪个文件）。清单只在 PR 里显式改：本机跑 `--write` 重写后提交，CI 只读不写。
//
// 用法：先构建（`pnpm run build` 或 `pnpm run build:renderer`；vite.config.ts 的 build.sourcemap = 'hidden'），再
//   node scripts/check-renderer-bundle-packages.mjs [--dist <目录>]     对照清单
//   node scripts/check-renderer-bundle-packages.mjs --write             按这次构建重写清单（CI 里拒绝）
//   node scripts/check-renderer-bundle-packages.mjs --why <包名>        这个包多少字节、从哪进来
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const TOLERANCE_BYTES = 10 * 1024
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const MANIFEST_PATH = path.join(ROOT, 'docs/engineering/renderer-bundle-packages.json')
const MANIFEST_COMMENT = [
  '渲染进程生产包里的 npm 包与各自的源码字节数（按 sourcemap 的 sourcesContent 数，同一份源码进了几个产物就算几次）。',
  '门岗 scripts/check-renderer-bundle-packages.mjs 在 CI 核心冒烟（empty 格）复用同一次构建对照：新包、少了的包、单包差超过 10KB 都红。',
  '只在 PR 里显式更新：本机构建后跑 `node scripts/check-renderer-bundle-packages.mjs --write`，在 PR 正文写清为什么要这个包 / 为什么变大；CI 不写。',
]

const NODE_MODULES = 'node_modules/'

/** sourcemap 里一条 source 属于哪个 npm 包（取最后一层 node_modules 之后的包名）；我们自己的文件、虚拟模块返回 null。 */
export function packageOfSource(source) {
  const normalized = source.replace(/\\/g, '/')
  const at = normalized.lastIndexOf(NODE_MODULES)
  if (at < 0) return null
  const [first, second] = normalized.slice(at + NODE_MODULES.length).split('/')
  if (!first || first.startsWith('.')) return null
  return first.startsWith('@') ? `${first}/${second}` : first
}

/** 给人看的路径：包里的文件从最后一层 node_modules 起；自己的文件相对仓库根（= 第一层 node_modules 所在目录）。 */
function displayPath(absolute, repoRoot) {
  const normalized = absolute.replace(/\\/g, '/')
  const at = normalized.lastIndexOf(NODE_MODULES)
  if (at >= 0) return normalized.slice(at)
  return repoRoot && normalized.startsWith(`${repoRoot}/`) ? normalized.slice(repoRoot.length + 1) : normalized
}

/**
 * 量一次构建：maps = [{ file: .map 的绝对路径, map: 解析后的 sourcemap }]。
 * 返回 packages（包名 → 源码字节，按 UTF-8 数）与 sources（每条 source 的包名、给人看的路径、源码），后者给 importChain 用。
 */
export function measureBundle(maps) {
  const packages = new Map()
  const sources = []
  let repoRoot = null
  for (const { file, map } of maps) {
    if (!Array.isArray(map.sourcesContent)) throw new Error(`${file} 没有 sourcesContent：门岗按源码字节数，构建要带完整 sourcemap`)
    map.sources.forEach((source, index) => {
      const absolute = path.resolve(path.dirname(file), map.sourceRoot ?? '', source).replace(/\\/g, '/')
      const pkg = packageOfSource(absolute)
      const content = map.sourcesContent[index] ?? ''
      if (pkg) {
        packages.set(pkg, (packages.get(pkg) ?? 0) + Buffer.byteLength(content, 'utf8'))
        const first = absolute.indexOf(`/${NODE_MODULES}`)
        if (repoRoot === null && first >= 0) repoRoot = absolute.slice(0, first)
      }
      sources.push({ pkg, absolute, content })
    })
  }
  return {
    packages: new Map([...packages].sort(([a], [b]) => a.localeCompare(b))),
    sources: sources.map(({ pkg, absolute, content }) => ({ pkg, path: displayPath(absolute, repoRoot), content })),
  }
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const importsPackage = (content, pkg) =>
  new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\bimport\\s+|\\brequire\\s*\\(\\s*)(['"])${escapeRegExp(pkg)}(?:/[^'"]*)?\\1`).test(content)

/**
 * 这个包是从哪条链进来的：[我们自己的文件, 中间包里的文件…, 包名]。第一跳就是数组第一项。
 * 按产物里各源码的 import / require 语句倒推；找不到（例如被别的包内联改写）就只返回包名。
 */
export function importChain(pkg, sources, seen = new Set([pkg])) {
  const importers = sources.filter((source) => source.pkg !== pkg && importsPackage(source.content, pkg))
  const own = importers.filter((source) => source.pkg === null).map((source) => source.path).sort()
  if (own.length) return [own[0], pkg]
  for (const importer of [...importers].sort((a, b) => a.path.localeCompare(b.path))) {
    if (seen.has(importer.pkg)) continue
    const upstream = importChain(importer.pkg, sources, new Set([...seen, importer.pkg]))
    return [...upstream.slice(0, -1), importer.path, pkg]
  }
  return [pkg]
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)}KB`
const describeChain = (chain) => (chain.length > 1 ? `第一跳 ${chain[0]}（${chain.join(' → ')}）` : '没在产物里找到引入它的 import 语句')

/** 对照清单：返回违例（空数组 = 一致）。每条带 pkg、kind、给人看的 message。 */
export function compareWithManifest(measured, manifestPackages, tolerance = TOLERANCE_BYTES) {
  const violations = []
  for (const [pkg, bytes] of measured.packages) {
    const listed = manifestPackages[pkg]
    if (listed === undefined) {
      violations.push({ pkg, kind: 'new', message: `新包 ${pkg}：${bytes} 字节（${kb(bytes)}），清单里没有；${describeChain(importChain(pkg, measured.sources))}` })
    } else if (Math.abs(bytes - listed) > tolerance) {
      const kind = bytes > listed ? 'grew' : 'shrank'
      const delta = bytes - listed
      violations.push({
        pkg, kind,
        message: `${pkg} ${kind === 'grew' ? '变大' : '变小'}：清单 ${listed} 字节 → 实测 ${bytes} 字节（${delta > 0 ? '+' : ''}${kb(delta)}，容差 ${kb(tolerance)}）；${describeChain(importChain(pkg, measured.sources))}`,
      })
    }
  }
  for (const pkg of Object.keys(manifestPackages)) {
    if (!measured.packages.has(pkg)) violations.push({ pkg, kind: 'gone', message: `${pkg} 已不在渲染包里，清单还列着 ${manifestPackages[pkg]} 字节：删掉这一行` })
  }
  return violations
}

/** 生成 sourcemap 的开关：只有门岗读的那次构建设它（CI 核心冒烟 empty 格）；打包构建一律不开（macOS runner 堆约 2GB，开了会 OOM）。 */
export const SOURCEMAP_ENV = 'NOMI_BUNDLE_SOURCEMAP'
const REBUILD_HINT = `用 ${SOURCEMAP_ENV}=1 pnpm run build 重新构建再跑`

export function readBuildMaps(distDir) {
  if (!fs.existsSync(distDir)) throw new Error(`没有构建产物 ${distDir}：${REBUILD_HINT}`)
  const names = fs.readdirSync(distDir, { recursive: true }).map(String).sort()
  const scripts = names.filter((name) => name.endsWith('.js'))
  const mapNames = new Set(names.filter((name) => name.endsWith('.js.map')))
  // 没有 map 就数不出包：响亮地红，不跳过、不当成 0 个包判绿。
  if (!mapNames.size) throw new Error(`这次构建没开 ${SOURCEMAP_ENV}：${distDir} 里有 ${scripts.length} 个 .js、0 个 .js.map，数不了渲染包里的 npm 包。${REBUILD_HINT}`)
  const unmapped = scripts.filter((name) => !mapNames.has(`${name}.map`))
  if (unmapped.length) throw new Error(`${distDir} 里有 ${unmapped.length} 个 .js 没有对应的 .js.map（例如 ${unmapped.slice(0, 3).join('、')}），少数的包会被漏掉。${REBUILD_HINT}`)
  return [...mapNames].map((name) => {
    const file = path.join(distDir, name)
    return { file, map: JSON.parse(fs.readFileSync(file, 'utf8')) }
  })
}

export function manifestFor(measured) {
  return { _comment: MANIFEST_COMMENT, packages: Object.fromEntries(measured.packages) }
}

/** CI 只读不写：清单的每次变化都要出现在 PR 的 diff 里。 */
export function assertMayWrite(env) {
  if (env.CI) throw new Error('CI 里不重写清单：本机构建后跑 --write，把清单的变化连同理由一起提交到 PR')
}

function main(argv) {
  const option = (name) => {
    const at = argv.indexOf(name)
    return at >= 0 ? argv[at + 1] : undefined
  }
  const distDir = path.resolve(option('--dist') ?? path.join(ROOT, 'dist'))
  const measured = measureBundle(readBuildMaps(distDir))
  const why = option('--why')
  if (why) {
    const bytes = measured.packages.get(why)
    console.log(bytes === undefined ? `${why} 不在渲染包里` : `${why}：${bytes} 字节（${kb(bytes)}）；${describeChain(importChain(why, measured.sources))}`)
    return 0
  }
  if (argv.includes('--write')) {
    assertMayWrite(process.env)
    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifestFor(measured), null, 2)}\n`)
    console.log(`已按 ${path.relative(ROOT, distDir) || distDir} 重写清单：${measured.packages.size} 个包。提交前在 PR 正文写清每处变化的理由。`)
    return 0
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
  const violations = compareWithManifest(measured, manifest.packages)
  const total = [...measured.packages.values()].reduce((sum, bytes) => sum + bytes, 0)
  if (!violations.length) {
    console.log(`渲染包 npm 包与清单一致：${measured.packages.size} 个包，源码合计 ${kb(total)}（容差 ${kb(TOLERANCE_BYTES)}）`)
    return 0
  }
  console.error(`渲染包里的 npm 包和清单 ${path.relative(ROOT, MANIFEST_PATH)} 对不上（${violations.length} 处）：`)
  for (const violation of violations) console.error(`  - ${violation.message}`)
  console.error('确实要这个包 / 这次变化：本机构建后跑 `node scripts/check-renderer-bundle-packages.mjs --write`，把清单连同理由提交到 PR；'
    + '不该进渲染包的（只给 node 用的依赖、被包入口顺带拉进来的）：改引入方式，别改清单。')
  return 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
