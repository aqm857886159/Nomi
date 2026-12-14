import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import {
  SOURCEMAP_ENV,
  TOLERANCE_BYTES,
  assertMayWrite,
  compareWithManifest,
  importChain,
  measureBundle,
  packageOfSource,
  readBuildMaps,
} from './check-renderer-bundle-packages.mjs'

const SCRIPT = fileURLToPath(new URL('./check-renderer-bundle-packages.mjs', import.meta.url))
const dirs = []
afterEach(() => { for (const dir of dirs.splice(0)) cleanupTestTemp(dir) })
function fakeDist(files) {
  const root = makeTempDir('renderer-bundle-')
  dirs.push(root)
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
  }
  return root
}

// 夹具只存「包名 → 源码字节」（2026-12-14 #1931 修前那次生产构建按 sourcemap 实测，UTF-8 字节），源码按字节数现场补齐。
// 修前：budoux 入口经 module/dom.js 顶层 import linkedom，整条只给 node 用的链进了渲染包。
const LINKEDOM_CHAIN_BEFORE_FIX = {
  linkedom: 157037, cssomnom: 339531, 'css-select': 53706, domutils: 47566, htmlparser2: 47299,
  'css-what': 23700, 'dom-serializer': 15641, domhandler: 9626, 'nth-check': 7394, domelementtype: 2222, uhyphen: 149, boolbase: 98,
}
const BUDOUX_BYTES = 110141
const ENTITIES_AFTER_FIX = 70037 // entities 修前 215379：修后只剩 markdown 链用的那部分

const DIST = '/repo/dist/assets'
const pnpmPath = (pkg, file) => `../../node_modules/.pnpm/${pkg.replace('/', '+')}@1.0.0/node_modules/${pkg}/${file}`
const padTo = (head, bytes) => head + 'x'.repeat(Math.max(0, bytes - Buffer.byteLength(head)))

/** 拼一份像真构建的 sourcemap：我们自己的文件 + 各包一个源文件，内容里带真实的 import 语句（引入链靠它倒推）。 */
function buildMap({ withLinkedom }) {
  const files = [
    ['../../electron/shared/phraseBoundaries.mjs', "import { loadDefaultSimplifiedChineseParser } from 'budoux'\n"],
    ['../../src/workbench/common/NomiMarkdown.tsx', "import { Streamdown } from 'streamdown'\n"],
    [pnpmPath('streamdown', 'dist/index.js'), padTo("import { decode } from 'entities'\n", 20000)],
    [pnpmPath('entities', 'dist/esm/decode.js'), padTo('export const decode = 1\n', ENTITIES_AFTER_FIX)],
  ]
  if (withLinkedom) {
    files.push(
      [pnpmPath('budoux', 'module/dom.js'), padTo("import { DOMParser } from 'linkedom';\n", BUDOUX_BYTES)],
      [pnpmPath('linkedom', 'esm/index.js'), padTo("import { CSSStyleSheet } from 'cssomnom'\nimport { parseDocument } from 'htmlparser2'\nimport * as entities from 'entities'\n", LINKEDOM_CHAIN_BEFORE_FIX.linkedom)],
      [pnpmPath('htmlparser2', 'dist/esm/index.js'), padTo("import { DomHandler } from 'domhandler'\nimport * as DomUtils from 'domutils'\n", LINKEDOM_CHAIN_BEFORE_FIX.htmlparser2)],
      [pnpmPath('entities', 'dist/esm/escape.js'), padTo('export const escape = 1\n', 215379 - ENTITIES_AFTER_FIX)],
    )
    for (const [pkg, bytes] of Object.entries(LINKEDOM_CHAIN_BEFORE_FIX)) {
      if (!['linkedom', 'htmlparser2'].includes(pkg)) files.push([pnpmPath(pkg, 'index.js'), padTo('module.exports = {}\n', bytes)])
    }
  } else {
    files.push([pnpmPath('budoux', 'module/dom-browser.js'), padTo('export const parseFromString = (html) => new window.DOMParser().parseFromString(html, "text/html")\n', BUDOUX_BYTES)])
  }
  return [{ file: path.join(DIST, 'index-abc.js.map'), map: { version: 3, sources: files.map(([s]) => s), sourcesContent: files.map(([, c]) => c), mappings: '' } }]
}

// 修后的现状就是清单：budoux 在、linkedom 链不在。
const MANIFEST = { budoux: BUDOUX_BYTES, entities: ENTITIES_AFTER_FIX, streamdown: 20000 }

describe('渲染包 npm 包清单门岗', () => {
  it('旧案：修前构建（budoux 入口带进 linkedom 链）判红，点名每个新包、字节数和第一跳', () => {
    const violations = compareWithManifest(measureBundle(buildMap({ withLinkedom: true })), MANIFEST)
    expect(violations.map((v) => v.pkg).sort()).toEqual([...Object.keys(LINKEDOM_CHAIN_BEFORE_FIX), 'entities'].sort())
    const linkedom = violations.find((v) => v.pkg === 'linkedom')
    expect(linkedom.kind).toBe('new')
    expect(linkedom.message).toContain('157037 字节')
    expect(linkedom.message).toContain('第一跳 electron/shared/phraseBoundaries.mjs')
    expect(linkedom.message).toContain('node_modules/budoux/module/dom.js → linkedom')
    // entities 本来就在（markdown 链），这次是被 linkedom 链撑大 145KB：按「变大」报，不按新包报。
    expect(violations.find((v) => v.pkg === 'entities').kind).toBe('grew')
  })

  it('正例：修后构建（budoux 换成 dom-browser.js，linkedom 链不在）判绿', () => {
    expect(compareWithManifest(measureBundle(buildMap({ withLinkedom: false })), MANIFEST)).toEqual([])
  })

  it('误伤检查：单个包小于容差的波动判绿，超过容差判红（两个方向都算）', () => {
    const measured = measureBundle(buildMap({ withLinkedom: false }))
    const shifted = (delta) => ({ ...MANIFEST, budoux: BUDOUX_BYTES - delta })
    expect(compareWithManifest(measured, shifted(TOLERANCE_BYTES - 1))).toEqual([])
    expect(compareWithManifest(measured, shifted(-(TOLERANCE_BYTES - 1)))).toEqual([])
    expect(compareWithManifest(measured, shifted(TOLERANCE_BYTES + 1)).map((v) => [v.pkg, v.kind])).toEqual([['budoux', 'grew']])
    expect(compareWithManifest(measured, shifted(-(TOLERANCE_BYTES + 1))).map((v) => [v.pkg, v.kind])).toEqual([['budoux', 'shrank']])
  })

  it('清单里有、包里已经没了的包判红（清单不许留过期行）', () => {
    const violations = compareWithManifest(measureBundle(buildMap({ withLinkedom: false })), { ...MANIFEST, linkedom: 157037 })
    expect(violations.map((v) => [v.pkg, v.kind])).toEqual([['linkedom', 'gone']])
  })

  it('包名按最后一层 node_modules 取（pnpm 的 .pnpm 目录、带 scope 的包），自己的文件与虚拟模块不算包', () => {
    expect(packageOfSource('/r/node_modules/.pnpm/linkedom@0.18.15/node_modules/linkedom/esm/index.js')).toBe('linkedom')
    expect(packageOfSource('/r/node_modules/.pnpm/@tiptap+pm@3.0.0/node_modules/@tiptap/pm/dist/view.js')).toBe('@tiptap/pm')
    expect(packageOfSource('C:\\r\\node_modules\\zod\\index.js')).toBe('zod')
    expect(packageOfSource('/r/electron/shared/phraseBoundaries.mjs')).toBeNull()
    expect(packageOfSource('\u0000commonjsHelpers.js')).toBeNull()
  })

  it('引入链：直接被我们的文件引入时，第一跳就是那个文件', () => {
    const { sources } = measureBundle(buildMap({ withLinkedom: false }))
    expect(importChain('budoux', sources)).toEqual(['electron/shared/phraseBoundaries.mjs', 'budoux'])
    expect(importChain('entities', sources)).toEqual(['src/workbench/common/NomiMarkdown.tsx', 'node_modules/streamdown/dist/index.js', 'entities'])
  })

  it('CI 里不许重写清单', () => {
    expect(() => assertMayWrite({ CI: 'true' })).toThrow(/CI 里不重写清单/)
    expect(() => assertMayWrite({})).not.toThrow()
  })

  it('构建没开 sourcemap（打包构建的默认）：响亮地红、点名开关，不跳过也不当成 0 个包判绿', () => {
    const dist = fakeDist({ 'assets/index.js': 'console.log(1)', 'assets/vendor.js': 'console.log(2)' })
    expect(() => readBuildMaps(dist)).toThrow(new RegExp(`这次构建没开 ${SOURCEMAP_ENV}`))
    const cli = spawnSync(process.execPath, [SCRIPT, '--dist', dist], { encoding: 'utf8' })
    expect(cli.status).toBe(1)
    expect(cli.stderr).toMatch(new RegExp(`这次构建没开 ${SOURCEMAP_ENV}.*${SOURCEMAP_ENV}=1 pnpm run build`))
    expect(cli.stdout).not.toMatch(/一致/)
  })

  it('只有部分 .js 带 map 也红（少数的包会被漏掉）；全部带 map 才读', () => {
    const map = JSON.stringify({ version: 3, sources: [], sourcesContent: [], mappings: '' })
    expect(() => readBuildMaps(fakeDist({ 'a.js': '', 'a.js.map': map, 'b.js': '' }))).toThrow(/1 个 \.js 没有对应的 \.js\.map（例如 b\.js）/)
    expect(readBuildMaps(fakeDist({ 'a.js': '', 'a.js.map': map }))).toHaveLength(1)
  })

  it('构建没带 sourcesContent 直接报错，不当成「没有包」放行', () => {
    expect(() => measureBundle([{ file: '/repo/dist/assets/a.js.map', map: { version: 3, sources: ['../../node_modules/x/i.js'], mappings: '' } }])).toThrow(/sourcesContent/)
  })
})
