// 新上架页：模型刚出、还没人写完整介绍时的那一页。记录与状态判定见 launches.mjs。
// 第一屏四行各答一件事：谁家的、能拍什么、多少钱（带取价日）、Nomi 里能不能用。
// 金额只出现在带 data-price-launch 的两节里（首屏、常见问题），由 check-site-pricing 对价目表。
import { contentByLocale } from '../content.mjs'
import { buildMetadata } from '../metadata.mjs'
import { MODEL_PRICING_BY_SLUG } from '../prices.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, renderDocument, renderFaqList, otherLocale } from '../shell.mjs'
import { copyFor, renderBreadcrumbs, renderDownloadBand, renderPromptBlock } from './common.mjs'
import { libraryPaths } from './data.mjs'
import { launchFacts, launchStatus, loadModelSince } from './launches.mjs'
import { modelCss } from './styles.mjs'
import { compareEntry, lessonEntry } from '../watch-pages.mjs'

const money = (value) => `$${value.toFixed(2)}`

function priceOf(slug, pricingMap) {
  const entry = pricingMap[slug]
  const rateOf = (row) => Number(row.apimart.slice(1))
  const output = entry.rows.find((row) => !row.id.endsWith('-ref-video'))
  const ref = entry.rows.find((row) => row.id.endsWith('-ref-video'))
  return { checkedAt: entry.checkedAt, page: entry.page, rate: rateOf(output), ref: ref ? rateOf(ref) : null }
}

/** 状态的三种说法，整页只从这里取。 */
const STATUS_JA = { available: 'Nomi で使えます', next: '接続済み。次のバージョンに入ります', none: 'Nomi では未対応' }

/** 模型库首页那张「刚上架」卡片。日文版没有详情页，和别的模型卡片一样指向英文页。 */
export function launchCard(launch, status, locale) {
  const meta = locale === 'ja' ? STATUS_JA[status.state] : statusText(status, locale === 'zh-CN')
  const body = locale === 'ja' ? `${launch.maker} の新しいモデル` : launch.maker
  return { title: launch.name, body, meta, href: libraryPaths.model(launch.slug), locale }
}

export function statusText({ state, since }, isZh) {
  if (state === 'available') {
    if (!since) return isZh ? 'Nomi 里能用' : 'Available in Nomi'
    return isZh ? `Nomi 里能用，从 ${since} 版起` : `Available in Nomi since version ${since}`
  }
  if (state === 'next') return isZh ? '已经接好，下一版带上' : 'Wired up, ships in the next Nomi release'
  return isZh ? '还没接上' : 'Not in Nomi yet'
}

function seconds(facts, isZh) {
  const { min, max } = facts.durationSeconds
  return isZh ? `${min}–${max} 秒` : `${min}–${max} s`
}

function references(facts, isZh) {
  const r = facts.references ?? {}
  const parts = [
    r.first_frame && r.last_frame ? (isZh ? '首尾帧' : 'start and end frame') : null,
    r.image_ref ? (isZh ? `${r.image_ref} 张参考图` : `${r.image_ref} reference images`) : null,
    r.video_ref ? (isZh ? `${r.video_ref} 段参考视频` : `${r.video_ref} reference videos`) : null,
    r.audio_ref ? (isZh ? `${r.audio_ref} 段参考音频` : `${r.audio_ref} reference audios`) : null,
  ].filter(Boolean)
  return parts.join(isZh ? '、' : ', ')
}

const specRows = (facts, isZh) => [
  [isZh ? '时长' : 'Duration', seconds(facts, isZh)],
  [isZh ? '清晰度' : 'Resolution', facts.resolutions.join(' / ')],
  [isZh ? '画幅' : 'Aspect ratios', facts.aspectRatios.filter((ratio) => ratio !== 'auto' && ratio !== 'adaptive').join(isZh ? '、' : ', ')],
  [isZh ? '能给的素材' : 'Inputs', references(facts, isZh)],
  [isZh ? '声音' : 'Sound', facts.audio ? (isZh ? '自带对白、音效和环境声' : 'Dialogue, effects and ambience') : (isZh ? '无声' : 'Silent')],
]

const section = (id, title, inner, attrs = '', links = '') => `<section class="block" aria-labelledby="${id}"${attrs}>
  <div class="wrap">
    <div class="section-head"><h2 id="${id}">${escapeText(title)}</h2>${links}</div>
    ${inner}
  </div>
</section>`

const table = (head, rows, kind = '') => `<div class="table-wrap launch-table${kind}"><table><thead><tr>${head.map((cell) => `<th scope="col">${escapeText(cell)}</th>`).join('')}</tr></thead><tbody>${rows
  .map(([first, ...rest]) => `<tr><th scope="row">${escapeText(first)}</th>${rest.map((cell) => `<td>${escapeText(cell)}</td>`).join('')}</tr>`)
  .join('')}</tbody></table></div>`

/** 第一屏右边（手机上在下面）的成片；出页的前提就是它在（launches.mjs hasClip）。 */
function sampleFigure({ sample }, locale) {
  return `<figure class="launch-clip"><video class="launch-video" controls playsinline preload="metadata" src="${escapeAttr(sample.clip.src)}" poster="${escapeAttr(sample.clip.poster)}"></video><figcaption>${escapeText(sample.title[locale])}</figcaption></figure>`
}

// 结果只有三种说法；没全做到的，后面跟半句是什么样。
const RESULT_WORDS = { yes: { 'zh-CN': '做到了', en: 'Done' }, half: { 'zh-CN': '一半', en: 'Half' }, no: { 'zh-CN': '没做到', en: 'Not done' } }
const resultText = ({ verdict, note }, locale) => [RESULT_WORDS[verdict][locale], note?.[locale]].filter(Boolean).join(locale === 'zh-CN' ? '：' : ': ')

function resultSection({ sample }, locale) {
  const isZh = locale === 'zh-CN'
  return section('sample', isZh ? '这一条照做了多少' : 'How much of the brief it followed', table(isZh ? ['要它做的', '结果'] : ['Asked', 'Result'], sample.asked.map((item) => [item[locale], resultText(item.result, locale)])))
}

/** 首帧图 + 当时发出去的提示词原文（两种语言页都放原文，不翻译、不改字）。 */
function recipeSection({ sample }, locale) {
  if (!sample.prompt) return ''
  const isZh = locale === 'zh-CN'
  const { frame } = sample
  return section('recipe', isZh ? '这条怎么拍的' : 'How this clip was made', `<div class="pair launch-recipe"><figure class="launch-clip"><img src="${escapeAttr(frame.src)}" alt="${escapeAttr(frame.caption[locale])}" width="${frame.width}" height="${frame.height}" loading="lazy"><figcaption>${escapeText(frame.caption[locale])}</figcaption></figure>${renderPromptBlock(sample.prompt, 'launch-prompt', locale)}</div>`)
}

// 素材只多不少时说成一句话；从和到都相同的两项合着说。
function moreInputsLine(facts, previous, isZh) {
  const names = { image_ref: ['参考图', '张', 'reference images'], video_ref: ['参考视频', '段', 'reference videos'], audio_ref: ['参考音频', '段', 'reference audios'] }
  const now = facts.references ?? {}
  const old = previous.facts.references ?? {}
  if (Boolean(now.first_frame && now.last_frame) !== Boolean(old.first_frame && old.last_frame)) return null
  const changed = Object.keys(names).filter((key) => now[key] !== old[key])
  if (!changed.length || changed.some((key) => !(old[key] > 0 && now[key] > old[key]))) return null
  const groups = new Map()
  for (const key of changed) groups.set(`${old[key]}:${now[key]}`, [...(groups.get(`${old[key]}:${now[key]}`) ?? []), key])
  return [...groups.values()].map((keys) => {
    const [from, to] = [old[keys[0]], now[keys[0]]]
    const label = keys.map((key) => names[key][isZh ? 0 : 2]).join(isZh ? '和' : ' and ')
    const each = keys.length > 1
    if (!isZh) return `${label} from ${from} to ${to}${each ? ' each' : ''}`
    const unit = names[keys[0]][1]
    return `${label}${each ? '各' : ''}从 ${from} ${unit}到 ${to} ${unit}`
  }).join(isZh ? '，' : ', ')
}

function compareSection(launch, data, facts, price, pricingMap, locale) {
  const isZh = locale === 'zh-CN'
  const previous = data.models.find((model) => model.slug === launch.previous)
  if (!previous) return ''
  const before = specRows(previous.facts, isZh)
  const both = specRows(facts, isZh)
    .map(([label, value], index) => [label, value, before[index][1]])
    .filter(([, value, old]) => value && old)
  if (pricingMap[previous.slug]?.rows?.length) {
    const old = priceOf(previous.slug, pricingMap)
    both.push([isZh ? '每秒单价' : 'Price per second', money(price.rate), money(old.rate)])
  }
  // 只列不一样的；一样的合成一句话。
  const differs = both.filter(([, value, old]) => value !== old)
  const same = both.filter(([, value, old]) => value === old).map(([label]) => (isZh ? label : label.toLowerCase()))
  const inputs = differs.length === 1 && differs[0][0] === (isZh ? '能给的素材' : 'Inputs') ? moreInputsLine(facts, previous, isZh) : null
  const sameLine = same.length ? `<p>${escapeText(isZh ? `${same.join('、')}和上一代一样。` : `Unchanged from ${previous.label}: ${same.join(', ')}.`)}</p>` : ''
  const changed = differs.length ? table([isZh ? '项目' : 'Spec', launch.name, previous.label], differs) : ''
  const sentence = inputs && `<p>${escapeText(isZh
    ? `能给的素材多了，${inputs}；${same.map((label) => label.replace('每秒', '')).join('、')}都一样。`
    : `It takes more input: ${inputs}. Unchanged: ${same.join(', ')}.`)}</p>`
  return section('compare', isZh ? `和上一代 ${previous.label} 差在哪` : `How it differs from ${previous.label}`, sentence || `${changed}${sameLine}`)
}

function howSection(launch, status, locale, keyUrl) {
  const isZh = locale === 'zh-CN'
  if (status.state !== 'available') return ''
  const steps = isZh
    ? ['下载 Nomi 并打开一个项目。', '在模型设置里填你的 APIMart Key。', `在画布的视频节点里选 ${launch.name}，写提示词，看过预估价再点生成。`]
    : ['Download Nomi and open a project.', 'Add your APIMart key in model settings.', `Pick ${launch.name} on a video node, write the prompt, check the estimate, then generate.`]
  return section('how', isZh ? '三步用起来' : 'Three steps', `<ol>${steps.map((step) => `<li>${escapeText(step)}</li>`).join('')}</ol>
    <div class="actions"><a class="button" href="${escapeAttr(keyUrl)}" ${externalAttrs}>${isZh ? '去 APIMart 拿 Key' : 'Get an APIMart key'}</a></div>`)
}

export function launchFaqs(launch, status, facts, price, locale) {
  const isZh = locale === 'zh-CN'
  const name = launch.name
  const inNomi = {
    none: isZh ? `还不能。现在能下载的 Nomi 里没有 ${name}。` : `Not yet. The Nomi you can download today does not include ${name}.`,
    next: isZh ? `现在下载的版本里还没有。接入已经做完，下一版带上。` : `Not in the version you can download today. The integration is done and ships in the next release.`,
    available: isZh ? `能。${statusText(status, true)}，填自己的 APIMart Key 就能用。` : `Yes. ${statusText(status, false)}; bring your own APIMart key.`,
  }[status.state]
  const ref = price.ref === null ? '' : isZh ? `带参考视频时，参考视频另按每秒 ${money(price.ref)} 计。` : ` Reference video is billed separately at ${money(price.ref)} per second.`
  return isZh
    ? [
        { q: `${name} 在哪里能用？`, a: `APIMart 已经上架，有接口文档和公开价，用它的 API Key 调用。${inNomi}` },
        { q: `${name} 多少钱？`, a: `APIMart 公开价每秒 ${money(price.rate)}（${price.checkedAt} 查）。${ref}` },
        { q: `Nomi 里现在能用 ${name} 吗？`, a: inNomi },
        { q: `${name} 能拍多长、多清楚？`, a: `单条 ${seconds(facts, true)}，${facts.resolutions.join(' / ')}${facts.audio ? '，带声音' : ''}。` },
      ]
    : [
        { q: `Where can I use ${name}?`, a: `APIMart lists it with API docs and a public price; call it with an APIMart API key. ${inNomi}` },
        { q: `How much does ${name} cost?`, a: `APIMart's public price is ${money(price.rate)} per second (checked ${price.checkedAt}).${ref}` },
        { q: `Can I use ${name} in Nomi today?`, a: inNomi },
        { q: `How long and how sharp is ${name}?`, a: `${seconds(facts, false)} per clip at ${facts.resolutions.join(' / ')}${facts.audio ? ', with sound' : ''}.` },
      ]
}

export function renderLaunchPage(locale, runtimeFacts, data, launch, { modelSince = loadModelSince(), pricingMap = MODEL_PRICING_BY_SLUG } = {}) {
  const isZh = locale === 'zh-CN'
  const { slug, name } = launch
  const facts = launchFacts(launch, data)
  const price = priceOf(slug, pricingMap)
  const status = launchStatus(slug, data, modelSince)
  const path = localizedPath(locale, libraryPaths.model(slug))
  const copy = copyFor(locale)
  const crumbs = [
    { name: copy.crumbHome, path: '/' },
    { name: copy.models.name, path: libraryPaths.models },
    { name, path: libraryPaths.model(slug) },
  ]
  // 中文标题分两截，窄屏只在这里换行，不把「在哪用、多少钱」劈开；英文按词换行就够。
  const titleParts = isZh ? [name, '在哪用、多少钱'] : [`${name}: price and where to use it`]
  const title = titleParts.join(' ')
  const answers = [
    [isZh ? '谁家的' : 'Made by', launch.maker],
    [isZh ? '能拍什么' : 'What it makes', [seconds(facts, isZh), facts.resolutions.join(' / '), facts.audio ? (isZh ? '带声音' : 'with sound') : null].filter(Boolean).join(isZh ? '，' : ', ')],
    [isZh ? '多少钱' : 'Price', isZh
      ? `每秒 ${money(price.rate)}（APIMart，${price.checkedAt} 查）`
      : `${money(price.rate)} per second (APIMart, checked ${price.checkedAt})`],
    [isZh ? 'Nomi 里' : 'In Nomi', statusText(status, isZh)],
  ]
  const actions = [
    status.state === 'available' ? `<a class="button primary" data-download-nomi href="#download-options">${isZh ? '免费下载 Nomi' : 'Download Nomi free'}</a>` : null,
    launch.sample.prompt ? `<a class="button${status.state === 'available' ? '' : ' primary'}" href="#recipe">${isZh ? '看提示词' : 'See the prompt'}</a>` : null,
    `<a class="button" href="${escapeAttr(launch.sources[0].url)}"${externalAttrs}>${isZh ? '看接口文档' : 'Read the API docs'}</a>`,
  ].filter(Boolean)
  const faqs = launchFaqs(launch, status, facts, price, locale)
  const hero = `<section class="page-hero launch-hero" data-price-launch data-price-model="${slug}" data-checked="${price.checkedAt}" data-launch-state="${status.state}">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <div class="pair">
    <div>
    <h1>${titleParts.map((part) => `<span>${escapeText(part)}</span>`).join(' ')}</h1>
    <dl class="spec-rows">${answers.map(([label, value]) => `<div><dt>${escapeText(label)}</dt><dd>${escapeText(value)}</dd></div>`).join('')}</dl>
    <div class="actions">${actions.join('')}</div>
    </div>
    ${sampleFigure(launch, locale)}
    </div>
  </div>
</section>`
  const entryLinks = `<span class="launch-links">${[lessonEntry(locale), compareEntry(locale)]
    .filter(Boolean)
    .map((link) => `<a class="text-link" href="${escapeAttr(localizedPath(locale, link.path))}">${escapeText(link.label)} →</a>`)
    .join('')}</span>`
  const sources = launch.sources
    .map((source) => `<a href="${escapeAttr(source.url)}" ${externalAttrs}>${escapeText(source.title[locale])}</a>`)
  const main = [
    hero,
    recipeSection(launch, locale),
    resultSection(launch, locale),
    section('specs', isZh ? '参数' : 'Specs', table(isZh ? ['项目', name] : ['Spec', name], [...specRows(facts, isZh).filter(([, value]) => value), [isZh ? '查于' : 'Checked', launch.checkedAt]]), '', entryLinks),
    compareSection(launch, data, facts, price, pricingMap, locale),
    howSection(launch, status, locale, price.page),
    section('faq', isZh ? '常见问题' : 'FAQ', renderFaqList(faqs), ` data-price-launch data-price-model="${slug}" data-checked="${price.checkedAt}"`),
    `<section class="block fine-print" id="sources"><div class="wrap"><p class="attribution">${isZh ? '出处：' : 'Sources: '}${sources.join(' · ')}</p></div></section>`,
    status.state === 'available' ? renderDownloadBand(locale) : '',
  ].filter(Boolean).join('\n')

  const canonical = `${runtimeFacts.siteUrl}${path}`
  const description = isZh
    ? `${launch.maker} 的 ${name}：${seconds(facts, true)}、${facts.resolutions.join(' / ')}${facts.audio ? '、带声音' : ''}。APIMart 每秒 ${money(price.rate)}（${price.checkedAt} 查）。Nomi ${statusText(status, true).replace(/^Nomi /, '')}。`
    : `${name} by ${launch.maker}: ${seconds(facts, false)}, ${facts.resolutions.join(' / ')}. APIMart ${money(price.rate)}/s (checked ${price.checkedAt}). ${statusText(status, false)}.`
  const content = contentByLocale[locale]
  const metadata = buildMetadata(locale, {
    path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: { title: isZh ? `${title}：APIMart 每秒 ${money(price.rate)}｜Nomi` : `${name}: ${money(price.rate)}/s on APIMart, where to use it | Nomi`, description, imageAlt: name },
    alternates: { 'zh-CN': libraryPaths.model(slug), en: localizedPath('en', libraryPaths.model(slug)) },
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [
      { '@type': 'TechArticle', '@id': `${canonical}#article`, headline: title, inLanguage: content.htmlLang, dateModified: launch.checkedAt, mainEntityOfPage: { '@id': canonical }, about: { '@type': 'Thing', name }, author: { '@id': `${runtimeFacts.siteUrl}/#organization` }, citation: launch.sources.map((source) => source.url) },
      { '@type': 'FAQPage', '@id': `${canonical}#faq`, mainEntity: faqs.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })) },
    ],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: modelCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.model(slug)) })
}
