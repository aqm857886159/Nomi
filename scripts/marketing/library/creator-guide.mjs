// 现有模型页上的实拍示例、操作方法和对照。片段只从作品墙的已审核选择里取，署名只从原帖取。
// 每个页面仍由 models-pages 生成一次，FAQ 与搜索结构化数据使用同一组答案。
import { note } from '../note.mjs'
import { compareEntry, lessonEntry } from '../watch-pages.mjs'
import { GUIDE_RATES, PRICE_CHECKED } from '../prices.mjs'
import { homeShot } from '../contentShared.mjs'
import { siteFilmById, siteFilmSrc } from '../site-films-manifest.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, renderFaqList, renderTurns } from '../shell.mjs'
import { clipPosterSrc, clipPreviewSrc, formatClipRange, wallRowCounts, wallSpan } from './clips.mjs'
import { renderBreadcrumbs, renderCompareTable, renderDownloadBand, renderJump, renderPromptBlock } from './common.mjs'
import { libraryPaths } from './data.mjs'
import { guideProblems } from './launches.mjs'
import { extractMarkdownSections } from './model-detail-sections.mjs'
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
    ratios: facts.aspectRatios?.filter((r) => !['auto', 'adaptive'].includes(r)).join(locale === 'zh-CN' ? '、' : ', '),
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
  const sources = new Set()
  function resolve(example, index) {
    const item = byId.get(example.id)
    if (!item?.work?.author || !item.work.url) throw new Error(`没有可署名的作品片段：${example.id}`)
    if (sources.has(item.work.url)) throw new Error(`同一条原作只能出现一次：${item.work.url}`)
    sources.add(item.work.url)
    return { ...item, index, ...example }
  }
  // 放大预览的索引与 DOM 顺序相同。提示词有独立的播放器。
  const first = resolve(guide.hero, 0)
  const features = guide.features.map((entry, i) => resolve(entry, i + 1))
  const cases = guide.cases.map((entry, i) => resolve(entry, features.length + 1 + i))
  return { examples: [first, ...cases], features, prompts: (guide.prompts ?? []).map(resolve) }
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

function hero({ locale, name, model, editorial, crumbs }, entry) {
  const zh = locale === 'zh-CN'
  const range = apimartDuration(model.facts)
  const intro = zh
    ? `${editorial.maker}的 AI 视频模型，一次能生成 ${duration(range, true)}的${hasSound(model) ? '有声' : ''}短片。`
    : `${editorial.maker}’s AI video model generates ${range.min}–${range.max} seconds of video${hasSound(model) ? ' with sound' : ''}. `
  return `<section class="page-hero film-banner centered cg-hero" data-board="model.hero" aria-labelledby="model-name">
    <figure data-wall>${player(entry, locale, true)}</figure>
    <div class="film-banner-words centered">
      <div class="wrap">
        ${renderBreadcrumbs(crumbs, locale)}
        <h1 class="t-display" id="model-name">${escapeText(name)}</h1>
        <p class="lede">${escapeText(intro + editorial.headline)}</p>
        <div class="actions" data-board="model.hero-actions">
          <a class="button primary" href="#cases">${zh ? '看创作者作品' : 'Watch examples'}</a>
          <a class="button" href="#price">${zh ? '比较版本和价格' : 'Compare prices'}</a>
        </div>
        <div class="cg-credit">${escapeText(entry.label[locale])} ${credit(entry)}</div>
      </div>
    </div>
  </section>`
}

function filmGrid(items, locale, attrs = '') {
  let cursor = 0
  const groups = wallRowCounts(items.length).flatMap((count) => {
    const row = items.slice(cursor, cursor + count)
    cursor += count
    return row.map((item) =>
    `<figure class="cg-work is-span-${wallSpan(count)}${item.clip.height > item.clip.width ? ' is-vertical' : ''}">
      ${player(item, locale)}
      <figcaption><h3>${escapeText(item.label[locale])}</h3>
        <p>${escapeText(item.note[locale])}</p>
        <div class="cg-credit">${credit(item)}</div>
      </figcaption>
    </figure>`)
  })
  return `<div class="mp-wall cg-works" data-wall${attrs}>${groups.join('')}</div>`
}

function examples(items, locale) {
  const zh = locale === 'zh-CN'
  return section('cases', zh ? '创作者用它拍了什么？' : 'What creators made', `
    <p class="section-intro">${zh ? '点画面放大，点作者名看原片。站内片段均为静音节选，版权归原作者。' : 'Select a clip to enlarge it or follow the creator to the original. Silent excerpts © their creators.'}</p>
    ${filmGrid(items, locale, ` data-board="model.works-wall" data-works-count="${items.length}"`)}
    ${renderDialog(locale)}`)
}

function promptMotion({ src, poster, width, height, title }, index, locale) {
  const key = `prompt-${index}`
  return `<div class="cg-player" data-demo data-index="${key}">
    <video muted loop playsinline preload="none" width="${width}" height="${height}" poster="${escapeAttr(poster)}" src="${escapeAttr(src)}" aria-label="${escapeAttr(title)}"></video>
    ${motionButton(key, locale === 'zh-CN')}
  </div>`
}

function tutorial({ editorial, guide, locale }, items) {
  const zh = locale === 'zh-CN'
  const prompts = []
  for (const prompt of items) {
    const { clip, work } = prompt
    const inline = { ...clip, src: clipPreviewSrc(clip.id), poster: clipPosterSrc(clip.id), title: prompt.title[locale] }
    prompts.push(`<article class="cg-prompt">
      <figure>${promptMotion(inline, prompts.length, locale)}<figcaption class="cg-credit">${credit({ clip, work })}</figcaption></figure>
      <div><h3>${escapeText(prompt.title[locale])}</h3><p>${escapeText(prompt.context[locale])}</p>
        <div lang="zh-CN">${renderPromptBlock(prompt.text, `guide-prompt-${prompts.length}`, locale)}</div>
      </div>
    </article>`)
  }
  const exercise = editorial.cases?.[0]
  if (exercise && guide.exerciseFilm) {
    const film = siteFilmById().get(guide.exerciseFilm)
    if (!film) throw new Error(`缺自制片记录：${guide.exerciseFilm}`)
    const own = { ...film, src: siteFilmSrc(film.id), poster: `/assets/launch/${film.id}.webp`, title: exercise.title }
    prompts.push(`<article class="reading cg-prompt cg-exercise">
      <figure>${promptMotion(own, prompts.length, locale)}</figure>
      <div><p class="meta">${escapeText(exercise.settings)}</p>
        <h3>${escapeText(exercise.title)}</h3><p>${escapeText(exercise.scenario)}</p>
        ${renderPromptBlock(exercise.prompt, `guide-prompt-${prompts.length}`, locale)}
      </div>
    </article>`)
  }
  const steps = guide.steps.map((step, i) => {
    const shot = homeShot(step.shot, locale)
    return `<li class="reading"><div><span aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>
      <h3>${escapeText(step.title[locale])}</h3><p>${escapeText(step.text[locale])}</p></div>
      <figure><a href="${escapeAttr(shot.src)}" target="_blank" rel="noopener" aria-label="${escapeAttr((zh ? '放大查看' : 'Enlarge ') + step.alt[locale])}">
        <img loading="lazy" src="${escapeAttr(shot.src)}" width="${shot.width}" height="${shot.height}" alt="${escapeAttr(step.alt[locale])}">
      </a></figure></li>`
  })
  return [
    prompts.length ? section('prompts', zh ? '这些镜头的提示词怎么写？' : 'Prompts behind the shots', `
      <p class="section-intro">${zh ? '前两条保留作者的中文原词，点署名看原帖。牙刷练习改写自 Nomi 自制片的提示词。' : 'The first two prompts are in the creators’ original Chinese. Follow their names for the posts. The toothbrush exercise adapts a Nomi prompt.'}</p>
      <div class="cg-prompts">${prompts.join('')}</div>`) : '',
    section('how', zh ? '在 Nomi 里怎么做' : 'Make it in Nomi', `
      <p class="section-intro">${zh ? '点任意一张图，放大查看操作细节。' : 'Select any screenshot to see it full size.'}</p>
      <ol class="cg-steps">${steps.join('')}</ol><div class="actions"><a class="button" href="${localizedPath(locale, '/quickstart')}">${zh ? '看图文上手指南' : 'Read the quick start'}</a></div>`),
  ].join('\n')
}

/** 不按顺序猜哪档是文生或参考生，直接认同一份价目表的行标识。 */
export function unitRate(slug, id) {
  const row = GUIDE_RATES.find((entry) => entry.slug === slug && entry.id === id)
  if (row?.unit !== 'second' || row.checked !== PRICE_CHECKED) {
    throw new Error(`${slug} / ${id} 不是官网 720p 有声的每秒价格`)
  }
  return `<span data-guide-rate="${escapeAttr(slug)}" data-rate-row="${escapeAttr(id)}" data-checked="${escapeAttr(row.checked)}">${row.apimart}</span>`
}

function compare({ guide, model, locale, data, modelName }) {
  const zh = locale === 'zh-CN'
  const cols = zh ? ['模型', '时长', '最高画质', '每秒预估', '什么时候选'] : ['Model', 'Length', 'Up to', 'Est. per second', 'When to use it']
  const rows = guide.compare.map((entry) => {
    const peer = data.models.find((p) => p.slug === entry.slug)
    if (!peer || !peer.vendors.some((v) => v.key === 'apimart') || !hasSound(peer)) throw new Error(`${entry.slug} 不支持 APIMart 带声比较`)
    const label = escapeText(modelName(peer, locale))
    const title = peer.slug === model.slug
      ? `<strong>${label} · ${escapeText(entry.version[locale])}</strong>`
      : `<a href="${escapeAttr(localizedPath(locale, libraryPaths.model(peer.slug)))}">${label}</a>`
    const range = apimartDuration(peer.facts)
    const rate = unitRate(peer.slug, entry.row)
    const available = GUIDE_RATES.find((r) => r.id === entry.row).resolutions
    const maxRes = apimartResolutions(peer.facts).filter((r) => !available || available.includes(r.toLowerCase())).at(-1)
    if (!maxRes) throw new Error(`${entry.row} 没有匹配的清晰度`)
    const cells = [duration(range, zh), escapeText(maxRes), rate, escapeText(entry.when[locale])]
    return { headHtml: title, cells: cells.map((html) => ({ html })) }
  })
  const priceLink = `<a href="${localizedPath(locale, '/pricing')}">${zh ? '查看完整价格表' : 'See all prices'} →</a>`
  return section('price', zh ? '哪一版适合这一镜？' : 'Which model fits the shot?', `
    <div id="scores" class="cg-versions"><h3>${escapeText(guide.versionTip[locale])}</h3><p>${escapeText(guide.versionDetail[locale])}</p></div>
    <p class="cg-basis">${zh ? '按 APIMart 文生视频、720p、带声比较每秒预估费用。最高画质单独列出。' : 'APIMart estimates for text to video at 720p with sound. Maximum resolution is shown separately.'}</p>
    ${renderCompareTable({ cols, rows, tableClass: 'cg-compare' })}
    <p class="cg-reference">${zh ? '标准版上传参考视频时，参考片和生成片的时长都计入费用。先剪掉用不到的部分，再核对报价。' : 'On Standard, a video reference changes the rate. Both input and output count. Trim the reference before checking the estimate.'}</p>
    <div class="cg-pricing-source">${note(`${zh ? '价格核对' : 'Rates checked'} ${PRICE_CHECKED}`)}${priceLink}</div>`)
}

// 介绍和用法沿用模型正文前两节。介绍区与作品共用播放器和署名。
function overview({ editorial, locale, name }, features) {
  const zh = locale === 'zh-CN'
  const [intro, example] = extractMarkdownSections(editorial.body).slice(0, 2)
    .map(({ tokens }) => tokens.find((token) => token.type === 'paragraph')?.text.trim())
  const sources = editorial.sources.filter((item) => item.overview)
  if (!intro || !example || !sources.length) throw new Error(`${name} 缺模型介绍、用法或官方出处`)
  return section('overview', zh ? `${name} 是什么？` : `What is ${name}?`, `
    ${renderTurns(intro, 'section-intro')}
    ${renderTurns(example, 'section-intro')}
    <div class="cg-credit"><span>${zh ? '本站片段均为静音节选。' : 'On this page, clips are silent excerpts.'}</span>${sources.map(({ title, url }) => external(url, title)).join('')}</div>
    ${filmGrid(features, locale)}`, 'cg-overview')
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
  const { examples: [first, ...rest], prompts, features } = creditedClips(guide, worksSelection)
  const links = [
    ['overview', '模型介绍', 'Overview'], ['prompts', '提示词', 'Prompts'], ['how', '怎么用', 'How to'],
    ['cases', '作品', 'Examples'], ['price', '价格', 'Pricing'], ['reviews', '实测', 'Reviews'], ['faq', '问答', 'FAQ'],
  ].filter(([id]) => id !== 'prompts' || prompts.length || (editorial.cases?.length && guide.exerciseFilm)).map(([id, cn, en]) => ({ id, label: zh ? cn : en }))
  const quickLinks = `<div class="jump-bar" data-board="model.sticky-toc"><div class="wrap">${renderJump(links, zh ? '本页目录' : 'On this page')}</div></div>`
  const cta = renderDownloadBand(locale, {
    centered: true, title: zh ? `在 Nomi 里用 ${name}` : `Use ${name} in Nomi`,
    body: zh ? 'Nomi 可以免费下载。接入自己的 APIMart 密钥，确认预计费用后再生成。' : 'Download Nomi for free. Connect your APIMart key and check the estimate before generating.',
  })
  const sources = editorial.sources.filter((item) => !item.overview).map(({ title, url }) => external(url, title))
  for (const link of [lessonEntry(locale), compareEntry(locale)].filter(Boolean)) {
    sources.push(`<a href="${localizedPath(locale, link.path)}">${escapeText(link.label)}</a>`)
  }
  sources.push(`<a href="${localizedPath(locale, libraryPaths.models)}">${zh ? '返回模型库' : 'All models'} →</a>`)
  const end = `<nav id="details" class="wrap cg-sources" aria-label="${zh ? '资料来源' : 'Sources'}">${sources.join('')}</nav>`
  const citations = [first, ...features, ...prompts, ...rest].map(({ work }) => work.url).concat(guide.reviews.map((r) => r.url))
  const main = [hero(ctx, first), quickLinks, overview(ctx, features), tutorial(ctx, prompts), examples(rest, locale), compare(ctx), reviews(ctx), cta, section('faq', zh ? '常见问题' : 'Frequently asked questions', renderFaqList(faqs)), end].join('\n')
  return { main, citations }
}
