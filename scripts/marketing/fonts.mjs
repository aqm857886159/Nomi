// 官网的字体全部放在自己网站上，不向别人的服务器要字。这里是唯一的家：用哪几款、怎么切、每页带哪几份。
//   Inter      正文里的拉丁字母和数字。全站一份。中文日文的正文用电脑自带的黑体，不下载。
//   Fraunces   标题和字标里的拉丁字母。
//   思源宋      标题里的汉字和假名（中文、英文页用 SC，日文页用 JP）。大字 600，小一号的标题 700，两份。
//              字库里没有的符号（→ ★ 表情）用电脑自带的。
// 切字：标题那两款每页现切，只带这一页标题里出现过的字，一份几 KB 到二十来 KB。用 subset-font（HarfBuzz），不自己写。
//   文件名里的一串由「字体版本 + 切法 + 这一页的字」算出来：改了标题就是新文件名，不会吃到旧缓存；两页的字一样就是同一份。
// 字体原文件和许可证在 npm 包里（SIL OFL 1.1，可商用、可切、可随网页发），不进仓；切好的字和许可证一起写进 marketing/assets/fonts/（不进仓）。
//   四份许可证和字体里的版权行都读过：没有保留名，切完不用改名。思源宋的包漏了 Adobe 那行版权，发出去时补上。换款先看这两样。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseFragment } from 'parse5'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { titleSelectors } from '../lib/siteStyleRules.mjs'
import { withoutBreakMarks } from './html-scan.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const FONT_DIR = 'marketing/assets/fonts'
/** Inter、Fraunces 软件里也用，从根依赖拿；思源宋和切字工具只有官网用，装在 marketing-docs/（build-marketing-docs.mjs 先装好）。 */
const fromApp = createRequire(path.join(root, 'package.json'))
const fromSite = createRequire(path.join(root, 'marketing-docs/package.json'))

const FACES = {
  inter: { family: 'Inter', weight: '400 600', from: fromApp, pkg: '@fontsource-variable/inter', file: 'inter-latin-wght-normal', axes: { wght: { min: 400, max: 600, default: 400 } } },
  // 中文标题是 700，旁边的字母停在 600：Fraunces 700 比思源宋 700 黑一截。
  fraunces: { family: 'Fraunces', weight: '400 600', from: fromApp, pkg: '@fontsource-variable/fraunces', file: 'fraunces-latin-opsz-normal', axes: { wght: { min: 400, max: 600, default: 400 } } },
  'serif-sc-600': { family: 'Noto Serif SC', weight: '600', from: fromSite, pkg: '@fontsource/noto-serif-sc', file: 'noto-serif-sc-chinese-simplified-600-normal' },
  'serif-sc-700': { family: 'Noto Serif SC', weight: '700', from: fromSite, pkg: '@fontsource/noto-serif-sc', file: 'noto-serif-sc-chinese-simplified-700-normal' },
  'serif-jp-600': { family: 'Noto Serif JP', weight: '600', from: fromSite, pkg: '@fontsource/noto-serif-jp', file: 'noto-serif-jp-japanese-600-normal' },
  'serif-jp-700': { family: 'Noto Serif JP', weight: '700', from: fromSite, pkg: '@fontsource/noto-serif-jp', file: 'noto-serif-jp-japanese-700-normal' },
}
const packageDir = ({ from, pkg }) => path.dirname(from.resolve(`${pkg}/package.json`))
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const installed = (face) => readJson(path.join(packageDir(face), 'package.json')).version
/** 渲染页面只要版本号（给字体文件起名）：思源宋的在 marketing-docs/package.json 里写死，没装包的机器也能渲染；切字时才要包。 */
const pinned = readJson(path.join(root, 'marketing-docs/package.json')).dependencies
const versions = new Map()
const versionOf = (face) => {
  if (!versions.has(face.pkg)) versions.set(face.pkg, pinned[face.pkg] ?? installed(face))
  return versions.get(face.pkg)
}

/** 网页字没到之前先顶着的本机字，按真字的字宽和上下沿缩放（本机量过），换上时不跳行。 */
const FALLBACKS = `@font-face { font-family: "Inter Fallback"; src: local("Arial"), local("Liberation Sans"); size-adjust: 105.9%; ascent-override: 91.5%; descent-override: 22.8%; line-gap-override: 0%; }
@font-face { font-family: "Fraunces Fallback"; src: local("Georgia"), local("Liberation Serif"); size-adjust: 100%; ascent-override: 97.8%; descent-override: 25.5%; line-gap-override: 0%; }`

/** 日文字集（JIS）：日文页上抄来的中文原文，简体字不在里面，那几个字用 SC 那份画。 */
const JIS = new Set()
for (let lead = 0x81; lead < 0xf0; lead += 1) for (let trail = 0x40; trail < 0xfd; trail += 1) JIS.add(new TextDecoder('shift_jis').decode(Uint8Array.of(lead, trail)))
const isJapanese = (char) => char <= '\u30ff' || JIS.has(char)
const isWide = (char) => char.codePointAt(0) > 0x2e7f || /[\u2190-\u2bff]/.test(char)

const SELECTORS = titleSelectors()
/** 一页里用标题那款字写的字，大字和小一号的标题分开。哪些地方用这款字，只认 tokens.css 里的选择器：那边加一种标题，这里自己就收到。
 *  没开脚本时才露出来的那一块（noscript）也收。不断行的空格就是空格；零宽连接符（typeset.mjs 放的）不画。 */
export function titleLetters(html) {
  const big = new Set()
  const title = new Set()
  const walk = (node, set) => {
    if (node.nodeName === 'script' || node.nodeName === 'style') return
    if (node.nodeName === '#text' && set) for (const char of withoutBreakMarks(node.value)) set.add(char)
    const classes = node.attrs?.find(({ name }) => name === 'class')?.value.split(/\s+/) ?? []
    const is = (name) => name.startsWith('.') ? classes.includes(name.slice(1)) : node.nodeName === name
    const used = SELECTORS.find(({ name, not }) => is(name) && !is(not))
    for (const child of node.childNodes ?? []) walk(child, used ? (used.big ? big : title) : set)
  }
  walk(parseFragment(html, { scriptingEnabled: false }), null)
  return { big, title }
}

const line = (set) => [...set].filter((char) => char === ' ' || char.trim()).sort().join('')
const cut = (name, text) => {
  const face = FACES[name]
  const hash = createHash('sha256').update([face.pkg, versionOf(face), JSON.stringify(face.axes ?? null), text].join('\n')).digest('hex').slice(0, 12)
  return { name, text, file: `${name}-${hash}.woff2` }
}

/** 这一页要带哪几份字。语言认 <html lang>。 */
export function pageFonts(html) {
  const lang = /<html\b[^>]*\slang="([a-z]+)/i.exec(html)?.[1]
  if (!lang) throw new Error('pageFonts: 页面没写 <html lang>')
  const { big, title } = titleLetters(html)
  const latin = new Set([...big, ...title].filter((char) => !isWide(char)))
  const wide = [['600', big], ['700', title]].flatMap(([weight, set]) => {
    const chars = [...set].filter(isWide)
    const japanese = lang === 'ja' ? chars.filter(isJapanese) : []
    return [[`serif-jp-${weight}`, line(japanese)], [`serif-sc-${weight}`, line(chars.filter((char) => !japanese.includes(char)))]]
  })
  return [cut('inter', null), ...[['fraunces', line(latin)], ...wide].filter(([, text]) => text).map(([name, text]) => cut(name, text))]
}

const faceRules = (fonts, url) => `<style data-fonts>
${fonts.map((font) => `@font-face { font-family: "${FACES[font.name].family}"; font-weight: ${FACES[font.name].weight}; font-display: swap; src: url("${url(font)}") format("woff2"); }`).join('\n')}
${FALLBACKS}
</style>`

/** 放进 <head> 的那一段：先预加载，再声明。字没到之前先显示本机字（swap），不留白。 */
export function fontTags(html) {
  const fonts = pageFonts(html)
  const url = ({ file }) => `/${FONT_DIR.replace('marketing/', '')}/${file}`
  return `${fonts.map((font) => `<link rel="preload" as="font" type="font/woff2" href="${url(font)}" crossorigin />`).join('\n')}
${faceRules(fonts, url)}`
}

/** 离开网站的画（分享图）：字直接写进页面里。 */
export async function inlineFonts(html) {
  const dir = makeTempDir('nomi-card-fonts-')
  try {
    await writeFonts(new Map(pageFonts(html).map((font) => [font.file, font])), dir)
    return html.replace('</head>', () => `${faceRules(pageFonts(html), ({ file }) => `data:font/woff2;base64,${fs.readFileSync(path.join(dir, file)).toString('base64')}`)}\n</head>`)
  } finally {
    cleanupTestTemp(dir)
  }
}

/** 这些页面一共要哪些字体文件。哪一页的 <head> 没带上自己该带的字，直接停。 */
export function neededFonts(pages) {
  const needed = new Map()
  for (const html of pages) for (const font of pageFonts(html)) {
    if (!html.includes(font.file)) throw new Error(`这一页没带自己标题要用的字（${font.name}），<head> 里要放 fontTags()：${/<title>([^<]*)/.exec(html)?.[1]}`)
    needed.set(font.file, font)
  }
  return needed
}

const licenseFiles = () => new Map(Object.values(FACES).map((face) => [`OFL-${face.family.replaceAll(' ', '-')}.txt`, fs.readFileSync(path.join(packageDir(face), 'LICENSE'), 'utf8').replace(/^Google Inc\.\n/, '(c) 2017-2024 Adobe (http://www.adobe.com/). Noto Serif, Google Inc.\n')]))

/** 盘上的字体和页面要的对不对得上：缺哪份、多哪份。 */
export function fontProblems(needed, dir = path.join(root, FONT_DIR)) {
  const want = new Set([...needed.keys(), ...licenseFiles().keys()])
  const have = fs.existsSync(dir) ? fs.readdirSync(dir) : []
  return [...[...want].filter((file) => !have.includes(file)).map((file) => `${FONT_DIR}/${file}（页面要用，盘上没有）`), ...have.filter((file) => !want.has(file)).map((file) => `${FONT_DIR}/${file}（没有页面用了）`)]
}

/** 切出页面要的那些，已有的不重切，没有页面用的删掉。先按全站的字切出一份小的，再从它切每一页，快三倍。 */
export async function writeFonts(needed, dir = path.join(root, FONT_DIR)) {
  const subsetFont = fromSite('subset-font')
  fs.mkdirSync(dir, { recursive: true })
  const missing = [...needed.values()].filter(({ file }) => !fs.existsSync(path.join(dir, file)))
  for (const name of new Set(missing.map((font) => font.name))) {
    const face = FACES[name]
    if (installed(face) !== versionOf(face)) throw new Error(`${face.pkg} 装的是 ${installed(face)}，marketing-docs/package.json 写的是 ${versionOf(face)}；重装 marketing-docs 的依赖，版本号要写死，不带 ^`)
    const mine = missing.filter((font) => font.name === name)
    const source = fs.readFileSync(path.join(packageDir(face), 'files', `${face.file}.woff2`))
    if (mine[0].text === null) {
      for (const { file } of mine) fs.writeFileSync(path.join(dir, file), await subsetFont(source, undefined, { keepAllGlyphs: true, targetFormat: 'woff2', variationAxes: face.axes }))
      continue
    }
    const shared = await subsetFont(source, line(new Set(mine.map(({ text }) => text).join(''))), { targetFormat: 'sfnt', variationAxes: face.axes })
    for (const { file, text } of mine) fs.writeFileSync(path.join(dir, file), await subsetFont(shared, text, { targetFormat: 'woff2' }))
  }
  const licenses = licenseFiles()
  for (const [file, text] of licenses) fs.writeFileSync(path.join(dir, file), text)
  for (const file of fs.readdirSync(dir)) if (!needed.has(file) && !licenses.has(file)) fs.rmSync(path.join(dir, file))
  return missing.length
}
