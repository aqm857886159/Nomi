// 新上架页：模型刚出、还没人写完整介绍时的那一页。记录与状态判定见 launches.mjs。
// 段的次序和摆法照 Higgsfield 的新模型页（首屏、几种风格、新在哪、数字、整段提示词、实测、和上一代差在哪、接助手、三步、常见问题、收尾）；
// 它的用户评价和套餐两段不放。金额只出现在带 data-price-launch 的节里（数字、对比、常见问题），由 check-site-pricing 对价目表。
import { contentByLocale } from '../content.mjs'
import { buildMetadata } from '../metadata.mjs'
import { MODEL_PRICING_BY_SLUG } from '../prices.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, renderDocument, renderFaqList, otherLocale } from '../shell.mjs'
import { copyFor, renderBreadcrumbs, renderDownloadBand, renderPromptBlock } from './common.mjs'
import { libraryPaths, publicModels } from './data.mjs'
import { launchFacts, launchStatus, loadModelSince } from './launches.mjs'
import { renderFilmFrame, renderReelControls } from '../films.mjs'
import { siteFilmSrc } from '../site-films-manifest.mjs'
import { modelCss } from './styles.mjs'
import { modelName } from './models-pages.mjs'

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
  const media = { src: launch.sample.clip.poster, alt: launch.sample.title[locale] ?? launch.sample.title.en }
  return { title: launch.name, body, meta, media, href: libraryPaths.model(launch.slug), locale: locale === 'ja' ? 'en' : locale }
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

// 照骨架：每一段的标题都居中。
const section = (seg, id, title, inner, attrs = '') => `<section class="block centered" data-seg="${seg}" aria-labelledby="${id}"${attrs}>
  <div class="wrap">
    <h2 id="${id}">${escapeText(title)}</h2>
    ${inner}
  </div>
</section>`

const table = (head, rows, kind = '') => `<div class="table-wrap launch-table${kind}"><table><thead><tr>${head.map((cell) => `<th scope="col">${escapeText(cell)}</th>`).join('')}</tr></thead><tbody>${rows
  .map(([first, ...rest]) => `<tr><th scope="row">${escapeText(first)}</th>${rest.map((cell) => `<td>${escapeText(cell)}</td>`).join('')}</tr>`)
  .join('')}</tbody></table></div>`

/** 我们自己拍的成片；出页的前提就是它在（launches.mjs hasClip）。 */
function sampleFigure({ sample }, locale) {
  return `<figure class="launch-clip"><video class="launch-video" controls playsinline preload="metadata" src="${escapeAttr(sample.clip.src)}" poster="${escapeAttr(sample.clip.poster)}"></video><figcaption>${escapeText(sample.title[locale])}</figcaption></figure>`
}

const shotOf = (launch, key) => launch.shots.find((shot) => shot.key === key)

/**
 * 一条片。页面上的片子只放我们用这个模型拍的。还没拍出来的（没有 clip）出一张静帧或一个写明要拍什么的框，
 * 两种都带 data-launch-pending：scripts/site/no-pending.mjs 见到它就不许上线。
 */
function shotFigure(shot, locale) {
  const isZh = locale === 'zh-CN'
  const wide = shot.ratio === '21:9' ? ' is-wide' : ''
  if (shot.clip) {
    const frame = renderFilmFrame({ poster: { src: shot.clip.poster, width: 1280, height: 720 }, alt: shot.what[locale], loopSrc: siteFilmSrc(`${shot.clip.id}-loop`), filmSrc: siteFilmSrc(shot.clip.id), ariaLabel: isZh ? '看整片（有声）' : 'Watch with sound', locale })
    return `<figure class="launch-film${wide}">${frame}</figure>`
  }
  if (shot.still) {
    const frame = renderFilmFrame({ poster: { src: shot.still, width: 1280, height: shot.ratio === '21:9' ? 549 : 720 }, alt: shot.what[locale], locale })
    return `<figure class="launch-film${wide}" data-launch-pending="still">${frame}<figcaption>${isZh ? '静帧，片子待拍' : 'Still frame, film to be shot'}</figcaption></figure>`
  }
  const spec = isZh ? `待拍 · ${shot.seconds} 秒 · ${shot.ratio}` : `To be shot · ${shot.seconds} s · ${shot.ratio}`
  return `<figure class="launch-film${wide}" data-launch-pending="empty"><div class="film-frame launch-slot" data-launch-placeholder><p><strong>${escapeText(shot.what[locale])}</strong><br>${escapeText(spec)}</p></div></figure>`
}

const radios = (name, items) => items.map(({ label, thumb }, i) => `<input type="radio" name="${name}" id="${name}-${i + 1}"${i === 0 ? ' checked' : ''}><label class="${thumb ? 'launch-thumb' : 'chip'}" for="${name}-${i + 1}">${thumb ? `<img src="${escapeAttr(thumb)}" alt="${escapeAttr(label)}" title="${escapeAttr(label)}" width="160" height="90" loading="lazy">` : escapeText(label)}</label>`).join('')

/** 几条片来回切：单选按钮，不靠脚本；藏起来的片子不会自己播。 */
function switcher(name, items, kind = '') {
  return `<div class="launch-show${kind}"><div class="launch-tabs">${radios(name, items)}</div>${items.map(({ html }) => `<div class="launch-panel">${html}</div>`).join('')}</div>`
}

const thumbOf = (shot) => shot.clip?.poster ?? shot.still

/** 做出来的片和整段提示词：一格大片、下面缩略图切换，和上面用的是同一批。已经拍好的那条只放在「我们实测」。 */
function gallerySection(launch, locale) {
  const isZh = locale === 'zh-CN'
  const items = (launch.gallery ?? []).map((key) => shotOf(launch, key)).map((shot) => {
    // 参考图要什么只在中文页列（给拍片的人看的中文清单）；英文页占位框里已经写了张数。
    const refs = isZh && shot.refs.length ? `<p class="body">${escapeText(`${shot.refs[0]?.startsWith('首帧') ? '' : '参考图：'}${shot.refs.join('；')}`)}</p>` : ''
    return { label: shot.label[locale], thumb: thumbOf(shot), html: `${shotFigure(shot, locale)}<div class="launch-recipe">${refs}${renderPromptBlock(shot.prompt[locale], `launch-prompt-${shot.key}`, locale)}</div>` }
  })
  if (!items.length) return ''
  return section(5, 'recipe', isZh ? '做出来的片和整段提示词' : 'Clips and their full prompts', switcher('made', items, ' launch-gallery'))
}

// 结果只有三种说法；没全做到的，后面跟半句是什么样。
const RESULT_WORDS = { yes: { 'zh-CN': '做到了', en: 'Done' }, half: { 'zh-CN': '一半', en: 'Half' }, no: { 'zh-CN': '没做到', en: 'Not done' } }
const resultText = ({ verdict, note }, locale) => [RESULT_WORDS[verdict][locale], note?.[locale]].filter(Boolean).join(locale === 'zh-CN' ? '：' : ': ')

function resultSection({ sample }, locale) {
  const isZh = locale === 'zh-CN'
  const rows = table(isZh ? ['要它做的', '结果'] : ['Asked', 'Result'], sample.asked.map((item) => [item[locale], resultText(item.result, locale)]))
  const { frame } = sample
  const intro = isZh ? '同一张首帧拍了两次，下面是第 2 次，逐条对照提示词。' : 'We ran one first frame twice; this is take 2, checked against the prompt line by line.'
  // 发出去的首帧（小图）和整段提示词放在一起。
  const source = sample.prompt ? `<div class="launch-source"><figure class="launch-clip"><img src="${escapeAttr(frame.src)}" alt="${escapeAttr(frame.caption[locale])}" width="${frame.width}" height="${frame.height}" loading="lazy"><figcaption>${escapeText(frame.caption[locale])}</figcaption></figure>${renderPromptBlock(sample.prompt, 'launch-prompt', locale)}</div>` : ''
  return section(6, 'sample', isZh ? '我们实测：照做了多少' : 'Our test: how much of the brief it followed', `<p class="lede">${escapeText(intro)}</p><div class="pair launch-test"><div class="words">${rows}</div>${sampleFigure({ sample }, locale)}</div>${source}`)
}

const INPUT_KEYS = [['image_ref', '参考图', 'Reference images'], ['video_ref', '参考视频', 'Reference videos'], ['audio_ref', '参考音频', 'Reference audios']]

/** 和上一代：参考数量、价钱、权重能不能下载三样一定列；其余一样的合成一句话。 */
function compareSection(launch, data, facts, price, pricingMap, locale, attrs) {
  const isZh = locale === 'zh-CN'
  const previous = data.models.find((model) => model.slug === launch.previous)
  if (!previous) return ''
  const rows = INPUT_KEYS.map(([key, zh, en]) => [isZh ? zh : en, String(facts.references?.[key] ?? 0), String(previous.facts.references?.[key] ?? 0)])
  if (pricingMap[previous.slug]?.rows?.length) rows.push([isZh ? `APIMart 每秒参考价（${price.checkedAt} 查）` : `APIMart reference price per second (checked ${price.checkedAt})`, money(price.rate), money(priceOf(previous.slug, pricingMap).rate)])
  if (launch.weights) rows.push([isZh ? '下载权重' : 'Weights', launch.weights.current[locale], launch.weights.previous[locale]])
  const inputs = isZh ? '能给的素材' : 'Inputs'
  const before = specRows(previous.facts, isZh)
  const same = specRows(facts, isZh).filter(([label, value], index) => label !== inputs && value === before[index][1]).map(([label]) => (isZh ? label : label.toLowerCase()))
  const sameLine = same.length ? `<p>${escapeText(isZh ? `${same.join('、')}和上一代一样。` : `Unchanged from ${previous.label}: ${same.join(', ')}.`)}</p>` : ''
  const source = launch.weights ? `<p class="attribution"><a href="${escapeAttr(launch.weights.source.url)}" ${externalAttrs}>${escapeText(launch.weights.source.title[locale])}</a></p>` : ''
  const intro = launch.compareIntro ? `<p class="lede">${escapeText(launch.compareIntro[locale])}</p>` : ''
  return section(7, 'compare', isZh ? `和上一代 ${previous.label} 差在哪` : `How it differs from ${previous.label}`, `${intro}${table([isZh ? '项目' : 'Spec', launch.name, previous.label], rows)}${sameLine}${source}`, attrs)
}

/** 能拍成什么样：当前这条在中间（片上一个小标题一句话），两侧压暗露出相邻的两条、撑满屏宽；类别、暂停和声音在同一行。 */
function showcaseSection(launch, locale) {
  const isZh = locale === 'zh-CN'
  const shots = (launch.showcase ?? []).map((key) => shotOf(launch, key))
  if (!shots.length) return ''
  const labels = shots.map((shot) => shot.label[locale])
  const intro = isZh ? `${labels.join('、')}，这 ${shots.length} 类各一条。` : `${labels.join(', ')}: one of each.`
  const slides = shots.map((shot) => `<div class="reel-slide" data-reel-slide>${shotFigure(shot, locale)}<div class="reel-words"><h3>${escapeText(shot.label[locale])}</h3><p>${escapeText(shot.what[locale])}</p></div></div>`).join('')
  const controls = renderReelControls(locale, shots.some((shot) => shot.clip))
  // 片子带不套 .wrap：两侧的相邻片要露到屏幕边。
  return `<section class="block centered" data-seg="2" aria-labelledby="show">
  <div class="wrap">
    <h2 id="show">${escapeText(isZh ? '能拍成什么样' : 'What it can look like')}</h2>
    <p class="lede">${escapeText(intro)}</p>
  </div>
  <div class="launch-reel" data-reel data-count="${shots.length}"><div class="reel-track">${slides}</div><div class="launch-tabs">${radios('show', shots.map((shot) => ({ label: shot.label[locale] })))}${controls}</div></div>
</section>`
}

/** 新在哪：字占三分之一，片子占三分之二；画幅那一块能在两种画幅之间切。 */
function featureSections(launch, locale) {
  const isZh = locale === 'zh-CN'
  const blocks = (launch.features ?? []).map((feature) => {
    const shot = shotOf(launch, feature.shot)
    // 照骨架：画幅切换是同一条片子，窄的那个画幅取中间看，不另拍一条。
    const { crop } = feature
    const picks = crop ? `<div class="launch-tabs">${radios(`ratio-${feature.shot}`, [crop.ratio, shot.ratio].map((label) => ({ label })))}</div><p class="body">${escapeText(crop.note[locale])}</p>` : ''
    return `<div class="pair wide-media${crop ? ' launch-ratio' : ''}">
    <div class="words"><h3>${escapeText(feature.title[locale])}</h3><p class="body">${escapeText(feature.text[locale])}</p>${picks}<div class="actions"><a class="button" href="#recipe">${isZh ? '看提示词' : 'See the prompts'}</a></div></div>
    <div class="launch-media">${shotFigure(shot, locale)}</div>
  </div>`
  }).join('')
  if (!blocks) return ''
  const intro = launch.featureIntro ? `<p class="lede">${escapeText(launch.featureIntro[locale])}</p>` : ''
  return section(3, 'new', isZh ? '新在哪' : "What's new", `${intro}${blocks}`)
}

function connectSection(launch, locale) {
  const isZh = locale === 'zh-CN'
  const { connect } = launch
  if (!connect) return ''
  const title = isZh ? '让 Claude Code、Codex 替你动手' : 'Let Claude Code or Codex do the work'
  const text = isZh
    ? 'Claude Code、Claude Desktop、Codex、Cursor 都能接上 Nomi。接上以后你说一句话，它在 Nomi 里建项目、拆镜头、用你配好的模型出图出片；花钱的那一步仍然要你点头。'
    : 'Claude Code, Claude Desktop, Codex and Cursor can connect to Nomi. Tell them what you want and they create the project, break it into shots and generate with your models. Anything that costs money still waits for your approval.'
  return section(8, 'connect', title, `<p class="lede">${escapeText(text)}</p><figure class="launch-clip launch-shot launch-wide"><img src="${escapeAttr(connect.src[locale])}" alt="${escapeAttr(title)}" width="${connect.width}" height="${connect.height}" loading="lazy"></figure>`)
}

function stepsSection(launch, status, locale, priceUrl) {
  const isZh = locale === 'zh-CN'
  if (!launch.steps) return ''
  const cards = launch.steps.map((step, i) => {
    // 第 2 步要用到的这个模型，现在下载的版本里还没有。
    const title = status.state === 'next' && i === 1 ? `${step.title[locale]}${isZh ? '（下一版）' : ' (next release)'}` : step.title[locale]
    return `<figure class="card launch-step"><img src="${escapeAttr(step.src[locale])}" alt="${escapeAttr(step.text[locale])}" width="${step.width}" height="${step.height}" loading="lazy"><figcaption><strong>${i + 1}. ${escapeText(title)}</strong><br>${escapeText(step.text[locale])}</figcaption></figure>`
  }).join('')
  return section(9, 'how', isZh ? '三步上手（以 APIMart 为例）' : 'Three steps (APIMart example)', `<div class="card-grid">${cards}</div>
    <div class="actions"><a class="button" href="${escapeAttr(priceUrl)}" ${externalAttrs}>${isZh ? '查看 APIMart 参考价' : 'View APIMart reference price'}</a></div>`)
}

/** 问答原文在记录里；价钱、时长、能不能用这些会变的，用 {…} 现填，不在记录里写死。 */
export function launchFaqs(launch, status, facts, price, locale) {
  const isZh = locale === 'zh-CN'
  const values = {
    seconds: seconds(facts, isZh),
    resolution: facts.resolutions.join(' / '),
    ratios: specRows(facts, isZh)[2][1],
    rate: money(price.rate),
    refRate: price.ref === null ? '' : money(price.ref),
    checkedAt: price.checkedAt,
  }
  const inNomi = status.state === 'next' ? (isZh ? '现在下载的版本里还没有，下一版带上。' : 'Not in the version you can download today; it ships in the next release.') : ''
  return (launch.faq ?? []).map(({ q, a }, i) => ({
    q: q[locale],
    a: [a[locale].replace(/\{(\w+)\}/g, (_, key) => values[key]), i === 0 ? inNomi : ''].filter(Boolean).join(isZh ? '' : ' '),
  }))
}

/** 再来一次下载按钮（照骨架，在常见问题前面）。 */
function downloadBand(launch, status, locale) {
  const body = locale === 'zh-CN' ? `${launch.name} 下一版带上` : `${launch.name} ships in the next release`
  return renderDownloadBand(locale, { centered: true, ...(status.state === 'available' ? {} : { body }) })
}

/** 收尾：相邻的模型页。 */
function moreSection(launch, data, locale) {
  const isZh = locale === 'zh-CN'
  const others = publicModels(data)
    .filter((model) => model.kind === launch.kind && model.slug !== launch.slug)
    .sort((a, b) => Number(b.slug === launch.previous) - Number(a.slug === launch.previous))
    .slice(0, 6)
  const chips = others.map((model) => `<li><a href="${escapeAttr(localizedPath(locale, libraryPaths.model(model.slug)))}">${escapeText(modelName(model, locale))}</a></li>`).join('')
  return section(14, 'more', isZh ? '更多视频模型' : 'More video models', `<ul class="chips launch-links">${chips}</ul>`)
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
  const title = isZh ? `${name} 在哪用、多少钱` : `${name}: price and where to use it`
  const priceAttrs = ` data-price-launch data-price-model="${slug}" data-checked="${price.checkedAt}"`
  const actions = [
    status.state === 'available' ? `<a class="button primary" data-download-nomi href="#download-options">${isZh ? '免费下载 Nomi' : 'Download Nomi free'}</a>` : null,
    `<a class="button${status.state === 'available' ? '' : ' primary'}" href="#recipe">${isZh ? '看片子和提示词' : 'See the clip and prompt'}</a>`,
    status.state === 'available' ? null : `<a class="button" href="${escapeAttr(launch.sources[0].url)}" ${externalAttrs}>${isZh ? '看接口文档' : 'Read the API docs'}</a>`,
  ].filter(Boolean)
  const faqs = launchFaqs(launch, status, facts, price, locale)
  const hero = `<section class="page-hero film-banner centered" data-seg="1" data-launch-state="${status.state}">
  ${launch.hero ? shotFigure(shotOf(launch, launch.hero), locale) : ''}
  <div class="film-banner-words centered">
    <div class="wrap">
      ${renderBreadcrumbs(crumbs, locale)}
      <h1>${escapeText(name)}</h1>
      ${(launch.intro ?? []).map((line) => `<p class="lede">${escapeText(line[locale])}</p>`).join('')}
      <div class="actions">${actions.join('')}</div>
    </div>
  </div>
</section>`
  // 出处和官方演示并在数字下面那行小字里，页尾不另起一段。
  const sources = [...launch.sources, ...(launch.demo ? [{ url: launch.demo, title: { 'zh-CN': '官方演示', en: 'official demos' } }] : [])]
    .map((source) => `<a href="${escapeAttr(source.url)}" ${externalAttrs}>${escapeText(source.title[locale])}</a>`)
  // 数字一览照 Renoise：四格大数（时长、清晰度、参考素材、单价），其余几样收在下面一句里。
  const r = facts.references ?? {}
  const counts = [r.image_ref ?? 0, r.video_ref ?? 0, r.audio_ref ?? 0]
  const tiles = [
    [seconds(facts, isZh), isZh ? '时长' : 'Clip length', isZh ? '一次生成，任意整秒' : 'Any whole second, one generation'],
    [facts.resolutions.join(' / '), isZh ? '清晰度' : 'Output', isZh ? `画幅 ${specRows(facts, isZh)[2][1]}` : `Ratios ${specRows(facts, isZh)[2][1]}`],
    [String(counts.reduce((sum, n) => sum + n, 0)), isZh ? '一次最多给的参考' : 'References per task', isZh ? `${counts[0]} 张图、${counts[1]} 段视频、${counts[2]} 段音频` : `${counts[0]} images, ${counts[1]} videos, ${counts[2]} audio clips`],
    [money(price.rate), isZh ? '每秒参考价' : 'Reference price per second', isZh ? 'APIMart 公开价，按输出秒数计费' : 'APIMart public rate, billed per second of output'],
  ]
  const specsHtml = `<div class="card-grid four">${tiles.map(([value, label, note]) => `<div class="card"><p class="t-title">${escapeText(value)}</p><h3>${escapeText(label)}</h3><p>${escapeText(note)}</p></div>`).join('')}</div>
    <p class="section-intro">${escapeText(isZh
      ? `${launch.maker} 出品；${specRows(facts, isZh)[4][1]}。Nomi 里：${statusText(status, isZh)}。APIMart 参考价 ${price.checkedAt} 查，实际费用以所用渠道账单为准。`
      : `Made by ${launch.maker}. ${specRows(facts, isZh)[4][1]}. In Nomi: ${statusText(status, isZh)}. APIMart reference price checked ${price.checkedAt}; the actual charge follows your provider’s bill.`)} ${isZh ? '出处：' : 'Sources: '}${sources.join(' · ')}</p>`
  const main = [
    hero,
    showcaseSection(launch, locale),
    featureSections(launch, locale),
    section(4, 'specs', isZh ? '数字一览' : 'At a glance', specsHtml, priceAttrs),
    gallerySection(launch, locale),
    resultSection(launch, locale),
    compareSection(launch, data, facts, price, pricingMap, locale, priceAttrs),
    connectSection(launch, locale),
    stepsSection(launch, status, locale, price.page),
    downloadBand(launch, status, locale),
    section(13, 'faq', isZh ? '常见问题' : 'FAQ', renderFaqList(faqs.map((item, i) => ({ ...item, open: i === 0 }))), priceAttrs),
    moreSection(launch, data, locale),
  ].filter(Boolean).join('\n')

  const canonical = `${runtimeFacts.siteUrl}${path}`
  const description = isZh
    ? `${launch.maker} 的 ${name}：${seconds(facts, true)}、${facts.resolutions.join(' / ')}${facts.audio ? '、带声音' : ''}。APIMart 参考价 ${money(price.rate)}/秒（${price.checkedAt} 查）。Nomi ${statusText(status, true).replace(/^Nomi /, '')}。`
    : `${name} by ${launch.maker}: ${seconds(facts, false)}, ${facts.resolutions.join(' / ')}. APIMart reference price ${money(price.rate)}/s (checked ${price.checkedAt}). ${statusText(status, false)}.`
  const content = contentByLocale[locale]
  const metadata = buildMetadata(locale, {
    path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: { title: isZh ? `${title}：APIMart 参考价 ${money(price.rate)}/秒｜Nomi` : `${name}: APIMart reference price ${money(price.rate)}/s | Nomi`, description, imageAlt: name },
    alternates: { 'zh-CN': libraryPaths.model(slug), en: localizedPath('en', libraryPaths.model(slug)) },
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [
      { '@type': 'TechArticle', '@id': `${canonical}#article`, headline: title, inLanguage: content.htmlLang, dateModified: launch.checkedAt, mainEntityOfPage: { '@id': canonical }, about: { '@type': 'Thing', name }, author: { '@id': `${runtimeFacts.siteUrl}/#organization` }, citation: launch.sources.map((source) => source.url) },
      { '@type': 'FAQPage', '@id': `${canonical}#faq`, mainEntity: faqs.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })) },
    ],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: modelCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.model(slug)) })
}
