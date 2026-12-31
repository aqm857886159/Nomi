#!/usr/bin/env node
// 生成各种语言的 README：段落的先后和样子只有这一份，字在 words/，会变的数在 facts.mjs，安装包名读官网下载按钮用的那一份。
//
//   node scripts/readme/build.mjs           写回 README*.md、docs/readme/*.md 和下载按钮的图
//
// 手改了生成出来的文件，tests/ux/marketing-home.static.mjs 会红：它拿这里再算一遍，逐字比。
// 首屏从上到下：封面 → 一句话说它是什么 → 下载 → 一张产品图怎么变成一条片子、花多少 → 几条片子。
// 往下每一节只答一个问题：怎么做的 → 谁在赞助 → 还能做什么 → 花多少 → 怎么装 → 常被问到的 → 去哪找人 → 团队 → 改代码 → 许可证。
// 哪一块说不出自己答的是哪个问题，就删掉。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { shared } from '../marketing/contentShared.mjs'
import { downloadUrls, installers, SITE } from '../marketing/downloads.mjs'
import { facts, root } from './facts.mjs'
import { readmeWords } from './words/index.mjs'

const PICTURES = 'docs/assets/readme'
const REPO = 'https://github.com/aqm857886159/Nomi'
const COLUMN = 838
const clip = (name) => `https://nomiaqm.com/clips/${name}.mp4`
// 格子是从这几条片子后半段的成片里剪的几秒循环，片名和时长压在图上（每条正好 90 秒，格子上写着 1:30）。
// 挑法：头一帧和后面每一段都看得见产品，读者哪一刻看过来都认得出拍的是什么。
// 香水放最后：封面演的就是它，不挨着。
const FILMS = ['tempo', 'apex', 'roast', 'ember']
/** README 会链到的全部片子。文件在官网的存储里，仓里没有，链接检查靠这张单子认。 */
export const filmIds = ['en', 'zh'].flatMap((pictures) => ['nomi-promo', ...FILMS.map((slug) => `film-${slug}`)].map((name) => `${name}-${pictures}`))

const buttonPicture = (lang, system) => `${PICTURES}/${lang}/download-${system}.svg`

// 按钮是一张 svg：GitHub 会把样式全部去掉，只有图能画成按钮。深色底加一圈灰边，亮色、暗色页面上都看得出来。
const BUTTON = { height: 42, font: 15, icon: 15, gap: 7, padding: 15 }
function buttonSvg(label) {
  const { height, font, icon, gap, padding } = BUTTON
  const textWidth = [...label].reduce((sum, char) => sum + font * (/[⺀-鿿가-힯＀-￯]/.test(char) ? 1 : char === ' ' ? 0.28 : 0.57), 0)
  const width = Math.round(padding * 2 + icon + gap + textWidth)
  const x = padding
  const y = height / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="${height / 2 - 0.75}" fill="#1a1816" stroke="#77716a" stroke-width="1.5"/>
  <path d="M${x + icon / 2} ${y - 7}v9.5m-4-4 4 4 4-4M${x + 1.5} ${y + 7}h${icon - 3}" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="${x + icon + gap}" y="${y + font * 0.35}" fill="#fff" font-size="${font}" font-weight="600" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans', Helvetica, Arial, sans-serif" textLength="${Math.round(textWidth)}" lengthAdjust="spacingAndGlyphs">${label}</text>
</svg>
`
}

const anchor = (heading) => `#${heading.toLowerCase().replaceAll(' ', '-')}`
/** 一张图两份：手机上换成裁好的那一份，字才看得清。 */
const picture = (words, name, alt) => `<picture>
  <source media="(max-width: 600px)" srcset="${PICTURES}/${words.pictures}/${name}-phone.webp">
  <img src="${PICTURES}/${words.pictures}/${name}.webp" alt="${alt}" width="${COLUMN}">
</picture>`
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n')
const list = (items) => items.map((item) => `- ${item}`).join('\n')
/** 一步里还分几小步的，写成一个数组：头一句是这一步，后面是小步。 */
const steps = (items, indent = '') => items.map((item, index) => {
  const [step, ...smaller] = [item].flat()
  return [`${indent}${index + 1}. ${step}`, ...(smaller.length ? [steps(smaller, `${indent}   `)] : [])].join('\n')
}).join('\n')

function firstScreen(lang, words) {
  const promo = clip(`nomi-promo-${words.pictures}`)
  const languages = Object.values(readmeWords).filter((other) => other !== words).map(({ file, language }) => `<a href="${file}">${language}</a>`)
  const button = (system, url) => `<a href="${url}"><img src="${buttonPicture(lang, system)}" alt="${words.download[system]}" height="${BUTTON.height}"></a>`
  const film = (slug) => `  <a href="${clip(`film-${slug}-${words.pictures}`)}"><img src="${PICTURES}/${words.pictures}/film-${slug}.webp" alt="${words.films[slug]}" width="416"></a>`
  return `<p align="center"><a href="${promo}">${picture(words, 'cover', words.coverAlt)}</a></p>

<h1 align="center">${words.title}</h1>

<p align="center">${words.lede}</p>

<p align="center">
  ${button('mac', downloadUrls.macArm64)}
  ${button('windows', downloadUrls.windowsX64)}
</p>

<p align="center"><sub><a href="${promo}">${words.links.film}</a> · <a href="${downloadUrls.macX64}">${words.links.intel}</a> · <a href="${anchor(words.headings.guide)}">${words.links.guide}</a></sub></p>

<p align="center"><sub>${languages.join(' · ')}</sub></p>

<p align="center"><a href="${words.site}/docs/guides/consistent-product-character">${picture(words, 'ad', words.adAlt)}</a></p>

<p align="center">${words.adPrice(facts)}</p>

<p align="center">
${FILMS.map(film).join('\n')}
</p>`
}

/** 长页中间的一行导航：点得到的就是下面这几节，名字和标题写在一起，漏不了。 */
// 先后跟着正文走，字才看 words/。
const navigation = ({ headings, nav }) => `<p align="center">${Object.keys(SECTIONS).filter((section) => nav[section]).map((section) => `<a href="${anchor(headings[section])}">${nav[section]}</a>`).join(' · ')}</p>`

function made(words) {
  const { note, said, opening, canvas, canvasAlt, edit, editAlt, yours } = words.made
  return `${note(facts)}

${said}

${opening(facts).map((line) => `> ${line}`).join('\n>\n')}

${canvas}

<p>${picture(words, 'made-canvas', canvasAlt)}</p>

${edit(facts)}

<p>${picture(words, 'made-edit', editAlt)}</p>

${yours(words.site)}`
}

const can = ({ can: { head, rows, models, more }, site }) => `${table(head, rows(site))}

${models(site)}

${more(site)}`

const cost = ({ cost: { free, example, head, photo, shots, total, sum, chat, after, consent, disclosure, more }, site }) => `${free}

${example}

${table(head, [[photo[0], photo[1], facts.photo], [shots(facts)[0], shots(facts)[1], facts.film], [`**${total}**`, '', `**${sum(facts)}**`]])}

${chat(facts)}

${after(facts)}

${consent}

> ${disclosure}

${more(site)}`

function install({ install: words, headings, site }) {
  const fold = (summary, body) => `<details>
<summary><b>${summary}</b></summary>

${body}
</details>`
  const command = '```bash\nxattr -dr com.apple.quarantine "/Applications/Nomi.app"\n```'
  return `${words.latest(site)}

${table(words.head, Object.entries(words.rows).map(([target, [system, build]]) => [system, build, `[${installers[target].file}](${downloadUrls[target]})`]))}

${words.platforms}

### ${headings.guide}

${words.unsigned}

${fold(words.mac.title, `${words.mac.before}

${command}

${words.mac.after}`)}

${fold(words.windows.title, words.windows.body)}

${words.slow}

### ${headings.after}

${steps(words.after(facts))}

${words.more(site)}`
}

// 三格的图标、大小和链接只有这一份；字是赞助商各自的原话，改之前要先问过他们。
const SPONSORS = [
  { url: 'https://www.runninghub.ai/call-api?source=github', logo: ['runninghub-logo-light.png', 'runninghub-logo-dark.png'], width: 96 },
  { url: 'https://metaso.cn/minimax-h3/?s=Nomi', logo: ['metaso-logo-light.png', 'metaso-logo-dark.png'], width: 108 },
  { url: 'https://gway.dev/sign-up?aff=8j8f', logo: ['gway-logo.png'], width: 96 },
]
const sponsors = ({ sponsors: { lede, cells } }) => `${lede}

<table>
${SPONSORS.map(({ url, logo: [light, dark], width }, index) => {
  const [name, cell] = cells[index]
  const logo = `<img src="docs/media/sponsors/${light}" alt="${name}" width="${width}" />`
  const themed = dark ? `<picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/${dark}" />${logo}</picture>` : logo
  return `<tr>
<td width="128" align="center"><a href="${url}">${themed}</a></td>
<td>${cell}</td>
</tr>`
}).join('\n')}
</table>`

// 放维护者那张码，不放群码：群码一周就失效，放了就得每周换。
const community = ({ community: { before, qrAlt, after } }) => `${before}

<p align="center">
  <img src="${SITE}${shared.authorQr}" alt="${qrAlt}" width="200" />
</p>

${after}`

const developers = ({ developers: { needs, checks, mcp }, site }) => `${needs}

\`\`\`bash
git clone ${REPO}.git
cd Nomi
corepack enable
pnpm install
pnpm dev
\`\`\`

${checks}

${mcp(site)}`

const SECTIONS = {
  made, sponsors, can, cost, download: install,
  questions: ({ questions }) => list(questions.map(([question, answer]) => `**${question}** ${answer}`)),
  community,
  teams: ({ teams }) => teams,
  developers,
  license: ({ license }) => license,
  author: ({ author }) => author,
}

const readme = (lang, words) => [
  `<!-- generated by scripts/readme/build.mjs; edit the words in scripts/readme/words/${lang}.mjs -->\n${firstScreen(lang, words)}`,
  navigation(words),
  ...Object.entries(SECTIONS).filter(([section]) => words.headings[section]).map(([section, render]) => `## ${words.headings[section]}\n\n${render(words)}`),
].join('\n\n')

/** 字里的仓内地址都从仓库根写起；写进 docs/readme/ 的那几份，在这里换成从它自己那一层找得到的写法。 */
const fromOwnFolder = (text, file) => text.replace(/((?:src|srcset|href)="|\]\()(?![a-z]+:|#)([^")\s]+)/g, (_, open, target) => `${open}${path.posix.relative(path.posix.dirname(file), target)}`)

const PICTURE_LIMIT = 3_000_000
/** 图没写替代文字、或者大得手机上半天出不来，都不让写出去。 */
function assertPictures(text, file, written) {
  for (const [tag] of text.matchAll(/<img [^>]*>/g)) if (!/ alt="[^"]+"/.test(tag)) throw new Error(`${file} 有一张图没写替代文字：${tag}`)
  for (const [, target] of text.matchAll(/(?:src|srcset)="(?!https?:)([^"]+)"/g)) {
    const from = path.posix.join(path.posix.dirname(file), target)
    if (written.has(from)) continue
    const { size } = fs.statSync(path.join(root, from))
    if (size >= PICTURE_LIMIT) throw new Error(`${file} 用的 ${target} 有 ${size} 字节，要小于 ${PICTURE_LIMIT}`)
  }
}

/** 每种语言要写出来的文件：README 本身和两颗下载按钮。 */
export function readmeOutputs(lang) {
  const words = readmeWords[lang]
  const text = `${fromOwnFolder(readme(lang, words), words.file)}\n`
  const buttons = new Map(Object.entries(words.download).map(([system, label]) => [buttonPicture(lang, system), buttonSvg(label)]))
  assertPictures(text, words.file, buttons)
  return buttons.set(words.file, text)
}

/** 每种语言都写回去。价目表刷新完（scripts/refresh-price-snapshot.mjs）也跑这一下，README 里的价钱就不会落后。 */
export function writeReadmes() {
  for (const lang of Object.keys(readmeWords)) {
    for (const [file, content] of readmeOutputs(lang)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      fs.writeFileSync(path.join(root, file), content)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) writeReadmes()
