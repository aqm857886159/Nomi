// 现有模型页上的实拍示例、操作方法和对照。片段只从作品墙的已审核选择里取，署名只从原帖取。
// 每个页面仍由 models-pages 生成一次，FAQ 与搜索结构化数据使用同一组答案。
import { note } from '../note.mjs'
import { compareEntry, lessonEntry } from '../watch-pages.mjs'
import { formatModelUsd } from '../model-pricing.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, renderFaqList } from '../shell.mjs'
import { formatClipRange, wallRowCounts, wallSpan } from './clips.mjs'
import { renderBreadcrumbs, renderCompareTable, renderDownloadBand, renderJump, renderPromptBlock } from './common.mjs'
import { libraryPaths } from './data.mjs'
import { guideProblems } from './launches.mjs'
import { modelCovers } from './model-covers.mjs'
import { hasSound } from './model-use.mjs'
import { renderDialog, renderTile } from './model-works-wall.mjs'

const external = (url, title) => `<a href="${escapeAttr(url)}" ${externalAttrs}>${escapeText(title)}<span aria-hidden="true"> ↗</span></a>`
const duration = ({ min, max }, zh) => `${min}–${max}${zh ? ' 秒' : ' s'}`
const resolution = (value) => value.replace(/k$/i, 'K')
const apimartDuration = (facts) => facts.durationByVendor?.apimart ?? facts.durationSeconds
const apimartResolutions = (facts) => (facts.resolutionsByVendor?.apimart ?? facts.resolutions).map(resolution)
const section = (id, title, body, extra = '') => `<section class="block centered cg-section ${extra}" aria-labelledby="${id}"><div class="wrap">
  <h2 id="${id}">${escapeText(title)}</h2>
  ${body}
</div></section>`

export function guideFaqs(faqs, facts, locale) {
  const values = {
    seconds: duration(apimartDuration(facts), locale === 'zh-CN'),
    resolution: apimartResolutions(facts).join(locale === 'zh-CN' ? '、' : ', '),
    ...facts.references,
  }
  return faqs.map(({ q, a }) => ({ q, a: a.replace(/\{(\w+)\}/g, (_, key) => {
    if (values[key] == null) throw new Error(`问答里的 ${key} 在模型能力表里没有对应值`)
    return values[key]
  }) }))
}

export function creditedClips(guide, selection) {
  const errors = guideProblems(guide)
  if (errors.length) throw new Error(errors.join('\n'))
  const byId = new Map(selection.clips.map((item) => [item.clip.id, item]))
  return [guide.hero, ...guide.cases].map((example, index) => {
    const item = byId.get(example.id)
    if (!item?.work.author || !item.work.url) throw new Error(`没有可署名的作品片段：${example.id}`)
    return { ...item, index, ...example }
  })
}

function motionButton(index, zh) {
  const freeze = zh ? '暂停片段' : 'Pause clip'
  const play = zh ? '播放片段' : 'Play clip'
  return `<button class="cg-motion" type="button" data-motion="${index}" data-play="${play}" data-pause="${freeze}" aria-label="${freeze}"><svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="currentColor"><path class="cg-pause" d="M5 4h5v16H5zM14 4h5v16h-5z"/><path class="cg-play" d="M6 3v18l15-9z"/></svg></button>`
}

function credit({ work, clip }) {
  return `${external(work.url, work.authorDisplay || work.author)}<span>${formatClipRange(clip)}</span>`
}

function player(item, locale, head = false) {
  const opts = { label: item.label[locale], silent: true }
  return `<div class="cg-player">${renderTile(item, item.index, locale, head ? ' film-frame' : '', opts)}${motionButton(item.index, locale === 'zh-CN')}</div>`
}

function hero({ locale, name, editorial, crumbs }, entry) {
  const zh = locale === 'zh-CN'
  return `<section class="page-hero film-banner centered cg-hero" data-board="model.hero" aria-labelledby="model-name">
    <figure data-wall>${player(entry, locale, true)}</figure>
    <div class="film-banner-words centered">
      <div class="wrap">
        ${renderBreadcrumbs(crumbs, locale)}
        <h1 class="t-display" id="model-name">${escapeText(name)}</h1>
        <p class="lede">${escapeText(editorial.headline)}</p>
        <div class="actions" data-board="model.hero-actions">
          <a class="button primary" href="#cases">${zh ? '看创作者作品' : 'Watch examples'}</a>
          <a class="button" href="#price">${zh ? '比较版本和价格' : 'Compare prices'}</a>
        </div>
        <div class="cg-credit">${escapeText(entry.label[locale])} ${credit(entry)}</div>
      </div>
    </div>
  </section>`
}

function examples(items, locale) {
  const zh = locale === 'zh-CN'
  let cursor = 0
  const groups = wallRowCounts(items.length).flatMap((count) => {
    const row = items.slice(cursor, cursor + count)
    cursor += count
    return row.map((item) =>
    `<figure class="cg-work is-span-${wallSpan(count)}">
      ${player(item, locale)}
      <figcaption><h3>${escapeText(item.label[locale])}</h3>
        <p>${escapeText(item.note[locale])}</p>
        <div class="cg-credit">${credit(item)}</div>
      </figcaption>
    </figure>`)
  })
  return section('cases', zh ? '创作者用它拍了什么？' : 'What creators made', `
    <p class="section-intro">${zh ? '点画面放大，点作者名看原片。站内片段均为静音节选，版权归原作者。' : 'Select a clip to enlarge it or follow the creator to the original. Silent excerpts © their creators.'}</p>
    <div class="mp-wall cg-works" data-wall data-board="model.works-wall" data-works-count="${items.length}">${groups.join('')}</div>
    ${renderDialog(locale)}`)
}

function tutorial({ model, editorial, guide, locale }) {
  const zh = locale === 'zh-CN'
  const image = modelCovers([])[model.slug]
  const prompts = (editorial.cases ?? []).map((item, index) => `<div class="pair cg-prompt">
    ${image ? `<figure><img src="${escapeAttr(image.src)}" alt="${escapeAttr(image.alt[locale])}" width="640" height="360" loading="lazy"><figcaption class="meta">${escapeText(item.settings)}</figcaption></figure>` : ''}
    <div><h3>${escapeText(item.title)}</h3><p>${escapeText(item.scenario)}</p>
      ${renderPromptBlock(item.prompt, `guide-prompt-${index}`, locale)}
    </div>
  </div>`)
  const steps = guide.steps.map((step, i) => `<li><span aria-hidden="true">${String(i + 1).padStart(2, '0')}</span><h3>${escapeText(step.title[locale])}</h3><p>${escapeText(step.text[locale])}</p></li>`)
  return [
    prompts.length ? section('prompts', zh ? '试拍一条产品特写' : 'Try a product close-up', `<p class="section-intro">${zh ? '这段提示词由原片简化而来。准备一张场景图和一张产品照，再替换里面的细节。' : 'Adapted from the original film prompt. Use a scene reference and a product photo, then change the details.'}</p>${prompts.join('')}`) : '',
    section('how', zh ? '在 Nomi 里怎么做' : 'Make it in Nomi', `<ol class="cg-steps">${steps.join('')}</ol><div class="actions"><a class="button" href="${localizedPath(locale, '/quickstart')}">${zh ? '看图文上手指南' : 'Read the quick start'}</a></div>`),
  ].join('\n')
}

/** 不按顺序猜哪档是文生或参考生，直接认同一份价目表的行标识。 */
export function unitRate(pricingMap, slug, id) {
  const entry = pricingMap[slug]
  const row = entry?.rows.find((item) => item.id === id)
  if (row?.unit !== 'second' || !row.audio || row.resolution?.toLowerCase() !== '720p') {
    throw new Error(`${slug} / ${id} 不是官网 720p 有声的每秒价格`)
  }
  return `<span data-guide-rate="${escapeAttr(slug)}" data-rate-row="${escapeAttr(id)}" data-checked="${escapeAttr(entry.checkedAt)}">${formatModelUsd(row.apimart)}</span>`
}

function compare({ guide, model, locale, data, pricingMap, modelName }) {
  const zh = locale === 'zh-CN'
  const cols = zh ? ['模型', '时长', '最高画质', '每秒预估', '什么时候选'] : ['Model', 'Length', 'Up to', 'Est. per second', 'When to use it']
  const dates = new Set()
  const rows = guide.compare.map((entry) => {
    const peer = entry.slug && data.models.find((p) => p.slug === entry.slug)
    if (entry.slug && !peer) throw new Error(`模型目录里找不到 ${entry.slug}`)
    const own = peer?.slug === model.slug
    const label = peer && escapeText(modelName(peer, locale))
    const title = own ? `<strong>${label} · ${zh ? '标准版' : 'Standard'}</strong>`
      : peer ? `<a href="${escapeAttr(localizedPath(locale, libraryPaths.model(peer.slug)))}">${label}</a>` : external(entry.url, entry.name)
    const range = peer ? apimartDuration(peer.facts) : entry.limits
    const maxRes = peer ? apimartResolutions(peer.facts).at(-1) : entry.limits.resolution
    const rate = peer ? unitRate(pricingMap, peer.slug, entry.row) : zh ? '暂无同档报价' : 'No matching rate'
    if (peer) dates.add(pricingMap[peer.slug].checkedAt)
    if (peer ? !hasSound(peer) : !entry.limits.audio) throw new Error(`${entry.slug ?? entry.name} 不支持带声比较`)
    const cells = [duration(range, zh), escapeText(maxRes), rate, escapeText(entry.when[locale])]
    return { headHtml: title, cells: cells.map((html) => ({ html })) }
  })
  const ref = unitRate(pricingMap, model.slug, guide.referenceRow)
  const checked = [...dates].sort().join(' / ')
  const priceLink = `<a href="${localizedPath(locale, '/pricing')}">${zh ? '查看完整价格表' : 'See all prices'} →</a>`
  return section('price', zh ? '哪一版适合这一镜？' : 'Which model fits the shot?', `
    <div id="scores" class="cg-versions"><h3>${escapeText(guide.versionTip[locale])}</h3><p>${escapeText(guide.versionDetail[locale])}</p></div>
    <p class="cg-basis">${zh ? 'APIMart 参考价，按 720p、有声、不上传视频比较。最高画质单独列出。' : 'APIMart estimates for 720p with sound and no video input. Maximum resolution is shown separately.'}</p>
    ${renderCompareTable({ cols, rows, tableClass: 'cg-compare' })}
    <p class="cg-reference">${zh ? `标准版上传参考视频时，720p 预估每秒 ${ref}。参考视频和生成视频的时长都算，先剪掉用不到的部分。` : `With a video reference, Standard is estimated at ${ref} per second at 720p. Both input and output count. Trim the reference first.`}</p>
    <div class="cg-pricing-source">${note(`${zh ? '价格核对' : 'Rates checked'} ${escapeText(checked)}`)}${priceLink}</div>`)
}

function reviews({ guide, locale }) {
  const zh = locale === 'zh-CN'
  const cols = zh ? ['上手记录', '效果好的地方', '容易出错的地方'] : ['Source', 'What worked', 'Problems']
  const rows = guide.reviews.map((review) => ({
    headHtml: `${external(review.url, review.name)}${review.vendor ? `<small>${zh ? '厂商测试' : 'Vendor test'}</small>` : ''}`,
    cells: [review.worked, review.watch].map((text) => ({ html: escapeText(text[locale]) })),
  }))
  return section('reviews', zh ? '别人试过，哪里拍坏了？' : 'Where did the shots go wrong?', `
    <p class="section-intro">${zh ? '以下是作者公开的测试记录。点名字可以核对原文。' : 'Summaries of published tests. Follow each name to the original report.'}</p>
    ${renderCompareTable({ cols, rows, tableClass: 'cg-reviews' })}`)
}

export function creatorGuide(ctx) {
  const { locale, guide, editorial, faqs, worksSelection, name } = ctx
  const zh = locale === 'zh-CN'
  const [first, ...rest] = creditedClips(guide, worksSelection)
  const links = [
    ['prompts', '提示词', 'Prompt'], ['how', '怎么用', 'How to'], ['cases', '作品', 'Examples'],
    ['price', '价格', 'Pricing'], ['reviews', '实测', 'Reviews'], ['faq', '问答', 'FAQ'],
  ].filter(([id]) => id !== 'prompts' || editorial.cases?.length).map(([id, cn, en]) => ({ id, label: zh ? cn : en }))
  const quickLinks = `<div class="jump-bar" data-board="model.sticky-toc"><div class="wrap">${renderJump(links, zh ? '本页目录' : 'On this page')}</div></div>`
  const cta = renderDownloadBand(locale, {
    centered: true, title: zh ? `在 Nomi 里用 ${name}` : `Use ${name} in Nomi`,
    body: zh ? 'Nomi 可以免费下载。接入自己的 APIMart 密钥，确认预计费用后再生成。' : 'Download Nomi for free. Connect your APIMart key and check the estimate before generating.',
  })
  const sources = editorial.sources.map(({ title, url }) => external(url, title))
  for (const link of [lessonEntry(locale), compareEntry(locale)].filter(Boolean)) {
    sources.push(`<a href="${localizedPath(locale, link.path)}">${escapeText(link.label)}</a>`)
  }
  sources.push(`<a href="${localizedPath(locale, libraryPaths.models)}">${zh ? '返回模型库' : 'All models'} →</a>`)
  const end = `<nav id="details" class="wrap cg-sources" aria-label="${zh ? '资料来源' : 'Sources'}">${sources.join('')}</nav>`
  const citations = [first, ...rest].map(({ work }) => work.url).concat(guide.reviews.map((r) => r.url))
  const main = [hero(ctx, first), quickLinks, tutorial(ctx), examples(rest, locale), compare(ctx), reviews(ctx), cta, section('faq', zh ? '常见问题' : 'Frequently asked questions', renderFaqList(faqs)), end].join('\n')
  return { main, citations }
}
