// One bilingual record owns the watch page, captions, feature link and machine-readable summary.
import { contentByLocale } from './content.mjs'
import { localizedRoutes, outputPathFromRoute } from './routes.mjs'
import { renderBreadcrumbs, renderDownloadBand } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument, titleTurns } from './shell.mjs'
import { lessons } from './watch-lessons.mjs'

const lessonLocales = (item) => Object.keys(localizedRoutes(lessonPath(item))).filter((locale) => item[locale])

// One projection owns the local edit, including genuine silent gaps between captions.
function lessonTimeline(item, locale) {
  const copy = item[locale]
  const { cues, chapters = [], times, endAt } = copy
  const invalid = message => { throw new Error(item.slug + ' (' + locale + '): ' + message) }
  if (!Array.isArray(times) || !Array.isArray(cues) || times.length !== cues.length + 1 || !cues.length) invalid('missing caption')
  if (cues.some(text => !text?.trim() || /[\r\n]|-->/.test(text))) invalid('invalid cue text')
  if (!copy.publishedAt || !Number.isFinite(Date.parse(copy.publishedAt))) invalid('missing publication date')
  if (!Number.isInteger(item.width) || !Number.isInteger(item.height) || item.width < 1 || item.height < 1) invalid('invalid dimensions')
  const seconds = times.map(cueSeconds)
  const duration = seconds.at(-1)
  const ends = cues.map((_, i) => endAt?.[i] ?? times[i + 1])
  if (seconds.some(time => !Number.isFinite(time) || time < 0)) invalid('invalid timestamp')
  ends.forEach((end, i) => {
    const stop = cueSeconds(end)
    if (!(seconds[i] < stop && stop <= seconds[i + 1])) invalid('caption boundary ' + i)
  })
  if (chapters.some(([index, name]) => !Number.isInteger(index) || index < 0 || !name?.trim())) invalid('invalid chapter')
  const offsets = chapters.map(([index]) => index === 0 ? 0 : seconds[index])
  if (offsets.length && offsets[0] !== 0) invalid('missing opening chapter')
  if (offsets.some((time, i) => !(time < duration) || (i && time <= offsets[i - 1]))) invalid('chapter order')
  if (copy.replay?.some(([index]) => !(seconds[index] < duration))) invalid('replay outside the edit')
  return { times, ends, seconds, duration, offsets }
}

const WATCH_INDEX = '/watch'
const lessonPath = (lesson) => WATCH_INDEX + '/' + lesson.slug
function cueSeconds(time) {
  if (typeof time !== 'string' || !/^\d{2}:[0-5]\d\.\d{3}$/.test(time)) return NaN
  const [minutes, seconds] = time.split(':').map(Number)
  return minutes * 60 + seconds
}
const timelineJs = `(() => {
  const player = document.getElementById('lesson')
  if (!player) return
  const cues = [...document.querySelectorAll('.lesson-transcript a[data-cue]')]
  const chapters = [...document.querySelectorAll('.lesson-chapters a[data-cue]')]
  const links = document.querySelectorAll('a[data-cue]')
  const asNumber = element => Number(element.dataset.cue)
  const reader = document.querySelector('.lesson-reader')
  let displayed = null
  const line = reader?.querySelector('p')
  const highlight = (items, t) => {
    const current = items.findLast(row => asNumber(row) <= t && (!row.dataset.end || t < Number(row.dataset.end)))
    for (const row of items) {
      if (row === current) {
        if (!row.hasAttribute('aria-current')) row.setAttribute('aria-current', 'time')
      } else if (row.hasAttribute('aria-current')) row.removeAttribute('aria-current')
    }
    return current
  }
  const update = () => {
    const cue = highlight(cues, player.currentTime)
    if (reader?.open) {
      const words = cue?.closest('li').querySelector('.lesson-words').textContent ?? ''
      const text = words.replace(/([。！？])(?=[^」”])/g, '$1\\n').replace(/([.!?]) (?=[A-Z])/g, '$1\\n')
      line.classList.toggle('lesson-reader-start', !text && player.paused && player.currentTime === 0)
      if (displayed !== text) {
        displayed = text
        line.replaceChildren(...(text ? text.split('\\n') : []).map(sentence => {
          const span = document.createElement('span')
          span.textContent = sentence
          return span
        }))
      }
    }
    highlight(chapters, player.currentTime)
  }
  if (reader) {
    reader.hidden = false
    const track = player.textTracks[0]
    track?.addEventListener('cuechange', update)
    reader.addEventListener('toggle', () => {
      if (reader.open && track?.mode === 'disabled') track.mode = 'hidden'
      update()
    })
  }
  player.addEventListener('timeupdate', update)
  player.addEventListener('seeked', update)
  player.addEventListener('play', update)
  const seek = (value, play) => {
    if (!value || !value.trim()) return
    const seconds = Number(value)
    if (!Number.isFinite(seconds) || seconds < 0 || seconds >= player.duration) return
    player.currentTime = seconds
    if (play) {
      player.focus({ preventScroll: true })
      const rect = player.getBoundingClientRect()
      if (rect.top < 0 || rect.bottom > innerHeight) player.scrollIntoView({ block: 'center', behavior: 'instant' })
      player.play().catch(() => {})
    }
    update()
  }
  const readTime = () => seek(new URLSearchParams(location.search).get('t'), false)
  if (player.readyState >= 1) readTime()
  else player.addEventListener('loadedmetadata', readTime, { once: true })
  for (const link of links) link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    if (player.readyState < 1) {
      player.addEventListener('loadedmetadata', () => seek(link.dataset.cue, true), { once: true })
      player.preload = 'metadata'
      player.load()
    } else seek(link.dataset.cue, true)
    if (location.protocol !== 'file:') {
      const url = new URL(location.href)
      url.searchParams.set('t', link.dataset.cue)
      history.replaceState(null, '', url)
    }
  })
  const correspondingTime = time => {
    if (!chapters.length) return time
    const index = chapters.findLastIndex(row => asNumber(row) <= time)
    const cue = chapters[index]
    const next = chapters[index + 1]
    const from = asNumber(cue)
    const to = next ? asNumber(next) : Number(player.dataset.duration)
    const mappedFrom = Number(cue.dataset.alternate)
    const mappedTo = Number(next ? next.dataset.alternate : player.dataset.alternate)
    const t = Math.max(0, Math.min(1, (time - from) / (to - from)))
    return Math.min(mappedTo - 0.001, mappedFrom + t * (mappedTo - mappedFrom))
  }
  const alternates = document.querySelectorAll('a[data-locale-choice]')
  for (const alternate of alternates) alternate.addEventListener('click', () => {
    if (!player.dataset.alternate) return
    const url = new URL(alternate.href)
    if (player.currentTime > 0 && player.currentTime < player.duration) url.searchParams.set('t', correspondingTime(player.currentTime).toFixed(3))
    else url.searchParams.delete('t')
    alternate.href = url.href
  })
})()`
const mediaStem = (lesson, locale) => '/assets/video/watch/' + lesson.slug + (locale === 'en' ? '-en' : '-zh')

export function lessonTracks() {
  return lessons.flatMap((item) => lessonLocales(item).map((locale) => {
    const { cues } = item[locale]
    const { times, ends } = lessonTimeline(item, locale)
    const lines = cues.map((cue, i) => times[i] + ' --> ' + ends[i] + '\n' + cue)
    return { relativePath: 'marketing' + mediaStem(item, locale) + '.vtt', contents: 'WEBVTT\n\n' + lines.join('\n\n') + '\n' }
  }))
}

export function lessonLink(feature, locale) {
  return lessons.filter(row => row.feature === feature && row[locale]).map(item => {
    const seconds = Math.round(lessonTimeline(item, locale).duration)
    const label = (locale === 'en' ? 'Watch ' + seconds + 's · ' : '看 ' + seconds + ' 秒演示 · ') + item[locale].short
    return '<a class="text-link" href="' + localizedPath(locale, lessonPath(item)) + '">' + escapeText(label) + ' →</a>'
  }).join('')
}

// 上手页、模型页通向分镜课的固定入口：指第一课，其余两课沿「下一课」走得到。没有这门语言的课就不给。
export function lessonEntry(locale) {
  const first = lessons[0]
  return first[locale] ? { path: lessonPath(first), label: locale === 'en' ? 'Storyboarding lessons' : '分镜课' } : null
}

// 首页讲「一个故事拆成一镜一镜」的那一步，指到逐镜拆开的那条片子；字用片子自己的短名。
export function storyboardFilmLink(locale) {
  const film = lessons.find((item) => item.slug === 'nudge-over')
  return film?.[locale] ? { path: lessonPath(film), label: film[locale].short } : null
}

// 模型对比总表的固定入口（上手页、没有分数区的模型页共用）。放这里而不是 library/data.mjs：
// 快速上手页的依赖链不能带第三方包（发版刷新在没有 node_modules 的目录里渲染它）。
export const compareEntry = (locale) => ({ path: '/models/compare', label: locale === 'en' ? 'Model comparison' : '模型对比总表' })

export function lessonIndex(base, detailed = false) {
  return lessons.map((item) => {
    const path = lessonPath(item)
    const parts = [
      item.en && '[' + item.en.title + '](' + base + '/en' + path + ')',
      item['zh-CN'] && '[' + item['zh-CN'].title + '](' + base + path + ')',
    ].filter(Boolean)
    const link = '- ' + parts.join(' · ')
    const copy = item.en ?? item['zh-CN']
    return detailed ? link + '\n  ' + copy.answer + ' ' + copy.steps[2] : link
  }).join('\n')
}

function renderWatch(item, locale, runtimeFacts) {
  const zh = locale === 'zh-CN'
  const content = contentByLocale[locale]
  const copy = item[locale]
  const sameLocale = lessons.filter((row) => row[locale])
  const other = sameLocale[(sameLocale.indexOf(item) + 1) % sameLocale.length]
  const { times, ends, duration, offsets } = lessonTimeline(item, locale)
  const otherLang = otherLocale(locale)
  const alternate = item[otherLang] ? lessonTimeline(item, otherLang) : null
  if (alternate && (alternate.offsets.length !== offsets.length || (!offsets.length && duration !== alternate.duration))) {
    throw new Error('Missing corresponding chapters for ' + item.slug)
  }
  const { width, height } = item
  const wide = width > height
  const to = (path) => localizedPath(locale, path)
  const path = to(lessonPath(item))
  const guide = { href: to('/docs/guides/' + item.guide), label: zh ? '看对应的教程' : 'Related tutorial' }
  const stem = mediaStem(item, locale)
  // 大片子放在 R2（item.video），先出封面、点了才加载；其余课的片子和封面就在 stem 旁边。
  const video = item.video ?? stem + '.mp4'
  const poster = item.poster ?? stem + '.jpg'
  const { breakdown } = item
  const crumbs = [
    { name: zh ? '首页' : 'Home', path: '/' },
    { name: zh ? '看片' : 'Watch', path: WATCH_INDEX },
    { name: copy.short, path: lessonPath(item) },
  ]
  const { siteUrl } = runtimeFacts
  const chapters = (copy.chapters ?? []).map(([, name], i) => {
    const startOffset = offsets[i]
    const endOffset = offsets[i + 1] ?? duration
    return { '@type': 'Clip', name, startOffset, endOffset, url: siteUrl + path + '?t=' + startOffset }
  })
  const graph = [{
    '@type': 'VideoObject', '@id': siteUrl + path + '#lesson',
    name: copy.title, description: copy.description,
    thumbnailUrl: siteUrl + poster, contentUrl: siteUrl + video,
    uploadDate: copy.publishedAt, duration: 'PT' + duration + 'S', inLanguage: locale,
    ...(breakdown ? {} : { transcript: copy.cues.join(zh ? '' : ' ') }), mainEntityOfPage: { '@id': siteUrl + path },
    ...(duration >= 30 && chapters.length ? { hasPart: chapters } : {}),
  }]
  const availableAlternates = Object.fromEntries(lessonLocales(item).map((lang) => [lang, localizedPath(lang, lessonPath(item))]))
  const metadata = buildMetadata(locale, {
    path, htmlLang: content.htmlLang, ogLocale: content.ogLocale, image: poster,
    meta: { title: copy.title + (zh ? '｜Nomi 分镜课' : ' | Nomi Storyboarding'), description: copy.description, imageAlt: copy.alt },
    alternates: availableAlternates,
    breadcrumbs: crumbs.map((crumb) => ({ ...crumb, path: to(crumb.path) })), graph,
  }, runtimeFacts)
  const cueLink = (seconds, name, otherStart) => {
    const counterpart = otherStart === undefined ? '' : ' data-alternate="' + otherStart + '"'
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
    const ss = String(Math.floor(seconds % 60)).padStart(2, '0')
    return '<a data-cue="' + seconds + '"' + counterpart + ' href="?t=' + seconds + '"><time datetime="PT' + seconds + 'S">' + mm + ':' + ss + '</time>' + escapeText(name) + '</a>'
  }
  const chapterList = chapters.length
    ? '<div class="lesson-chapters jump" role="group" aria-label="' + (zh ? '跳到这一段' : 'Jump to a chapter') + '">' +
      chapters.map((row, i) => cueLink(row.startOffset, row.name, alternate?.offsets[i])).join('') + '</div>'
    : ''
  const examples = item.examples ? `<section class="block">
  <div class="wrap">
    <h2>${zh ? '哪一剪会让手跳一下？' : 'Which cut makes the hand jump?'}</h2>
    <p class="section-intro">${escapeText(copy.comparison)}</p>
    <div class="card-grid">${item.examples.map(example => {
      const [name, alt] = example[locale]
      const file = '/assets/video/watch/' + example.file
      const durationLabel = example.seconds + (zh ? ' 秒' : 's')
      return '<a class="media-card" href="' + file + '.mp4"><div class="card-media square"><img src="' + file + '.jpg" alt="' + escapeAttr(alt) + '" width="424" height="424" loading="lazy"></div><div class="card-body"><h3>' +
        escapeText(name) + '</h3><p class="card-meta">' + durationLabel + '</p></div></a>'
    }).join('')}</div>
  </div>
</section>` : ''
  const practice = copy.replay ? `<section class="block">
  <div class="wrap reading">
    <h2>${escapeText(copy.practice)}</h2>
    <div class="stack">
      <p>${escapeText(copy.challenge)}</p>
      <div class="lesson-replay"><div class="jump">${copy.replay.map(([i, title]) => cueLink(cueSeconds(times[i]), title)).join('')}</div></div>
      <div class="faq"><details><summary>${zh ? '看完再对答案' : 'Compare notes after watching'}</summary><p>${escapeText(copy.reveal)}</p></details></div>
    </div>
  </div>
</section>` : ''
  const prompt = item.prompt
    ? '<div class="lesson-prompt"><details class="fold"><summary>' + escapeText(copy.promptLabel) + '</summary><p class="fold-body" lang="en">' + escapeText(item.prompt) + '</p></details></div>'
    : ''
  const steps = copy.steps.map((step) => '<li>' + escapeText(step) + '</li>').join('')
  const transcript = copy.cues.map((cue, i) => {
    const seconds = cueSeconds(times[i])
    const chapter = chapters.find((row) => row.startOffset === seconds)
    const label = (zh ? '从这里播放，' : 'Play from ') + times[i] + ' ' + (chapter?.name ?? cue)
    const end = cueSeconds(ends[i])
    const link = '<a data-cue="' + seconds + '" data-end="' + end + '" href="?t=' + seconds + '" aria-label="' + escapeAttr(label) + '">' + times[i].slice(0, 7) + '</a>'
    return '<li><span>' + link + '</span><span class="lesson-words">' + escapeText(cue) + '</span></li>'
  }).join('')
  const reader = wide
    ? '<details class="lesson-reader" hidden><summary>' + (zh ? '在画面下方显示大字字幕' : 'Show large captions below the video') +
      '</summary><p aria-live="off" data-empty="' + (zh ? '播放时，字幕会出现在这里。' : 'Play the video to see captions here.') + '"></p></details>'
    : ''
  const alternateDurationAttr = alternate ? ' data-alternate="' + alternate.duration + '"' : ''
  const reel = `<div class="lesson-reel">
      <video id="lesson" class="shot" controls playsinline preload="${item.video ? 'none' : 'metadata'}" width="${width}" height="${height}" data-duration="${duration}"${alternateDurationAttr} poster="${poster}" src="${video}" aria-label="${escapeAttr(copy.title)}">
        <track kind="${breakdown ? 'chapters' : 'captions'}" src="${stem}.vtt" srclang="${locale}" label="${zh ? '简体中文' : 'English'}" />
        <a href="${video}">${zh ? '观看视频' : 'Play video'}</a>
      </video>
      ${reader}
    </div>`
  const intro = `<h1>${titleTurns(copy.title)}</h1>
      <p class="lede">${escapeText(copy.answer)}</p>${breakdown ? breakdown.heroExtra(locale) : ''}`
  // 横片整宽放；竖片、方片和标题并排，高度不超过一屏。
  const top = wide
    ? `${intro}
      ${reel}
      ${chapterList}`
    : `<div class="pair"><div class="words">${intro}${chapterList}</div>${reel}</div>`
  const shotLink = (start, end, label) => '<a data-cue="' + start + '" data-end="' + end + '" href="?t=' + start + '" aria-label="' + escapeAttr(label) + '">' +
    String(Math.floor(start / 60)).padStart(2, '0') + ':' + String(Math.floor(start % 60)).padStart(2, '0') + '</a>'
  const body = breakdown
    ? breakdown.sections(locale, { cueLink: shotLink, next: { href: to(lessonPath(other)), title: other[locale].title }, guide })
    : `  <section class="block">
    <div class="wrap reading">
      <h2>${zh ? '跟着试一次' : 'Try it yourself'}</h2>
      <div class="stack">
        <ol class="bullets">${steps}</ol>
        ${prompt}
        <div class="actions">
          <a class="button primary" href="${to('/quickstart')}">${zh ? '开始使用 Nomi' : 'Get started with Nomi'}</a>
          <a class="text-link" href="${to(copy.target)}">${escapeText(copy.related)}</a>
          <a class="text-link" href="${guide.href}">${guide.label} →</a>
        </div>
      </div>
    </div>
  </section>
  ${practice}
  ${examples}
  <section class="block">
    <div class="wrap reading">
      <h2>${escapeText(copy.transcriptTitle)}</h2>
      <div class="stack">
        <ol class="lesson-transcript">${transcript}</ol>
        <p>${escapeText(copy.credit)}</p>
        <a class="text-link" href="${to(lessonPath(other))}">${zh ? '下一课' : 'Next lesson'} · ${escapeText(other[locale].title)} →</a>
      </div>
    </div>
  </section>`
  const main = `<article class="lesson">
  <header class="page-hero${wide ? ' centered' : ''}">
    <div class="wrap">
      ${renderBreadcrumbs(crumbs, locale)}
      ${top}
    </div>
  </header>
${body}
</article>`.replace(/^[ \t]+$/gm, '')
  return renderDocument({
    locale, pageKey: 'watch', runtimeFacts, metadata, css: libraryCss() + lessonCss, main,
    alternateHref: alternate ? localizedPath(otherLang, lessonPath(item)) : localizedPath(otherLang, WATCH_INDEX),
    extraScripts: [timelineJs],
  })
}

// 总页上不是分镜课的片子：写在教程里的那条。只放封面和短循环，点进去看整段。
const GUIDE_FILMS = [{
  cover: { 'zh-CN': 'go-back-zh', en: 'go-back-en' },
  path: '/docs/guides/go-back-to-first-cut',
  seconds: 9,
  publishedAt: '2027-01-01',
  video: { 'zh-CN': '/clips/go-back-demo-zh.mp4', en: '/assets/video/go-back/demo-en.mp4' },
  'zh-CN': { title: '客户说还是第一版吧，怎么回去？', takeaway: '剪过会自动留版，点开最早那版看一眼就能回去。', alt: '历史版本列表：客户说还是第一版吧' },
  en: { title: 'Client wants the first version back?', takeaway: 'Nomi keeps every cut; open the oldest one, check it, and go back.', alt: 'Version history list after the client asks for the first one' },
}]

/** 总页的卡：分镜课按发布日期新的在前（第一张放大），教程里的片子接在后面。 */
export function watchIndexEntries(locale) {
  const courses = lessons.filter((item) => item[locale])
    .sort((a, b) => b['zh-CN'].publishedAt.localeCompare(a['zh-CN'].publishedAt))
    .map((item) => ({
      cover: item.slug, path: lessonPath(item), seconds: Math.round(lessonTimeline(item, locale).duration),
      title: item[locale].title, takeaway: item[locale].takeaway, alt: item[locale].alt,
      publishedAt: item[locale].publishedAt, video: item.video ?? mediaStem(item, locale) + '.mp4',
    }))
  return [...courses, ...GUIDE_FILMS.map((film) => ({ cover: film.cover[locale], path: film.path, seconds: film.seconds, publishedAt: film.publishedAt, video: film.video[locale], ...film[locale] }))]
}

// 给搜索看的「一组片子」：和页面上的卡是同一份清单，每条带封面、时长、上线日期和讲什么。
function filmList(entries, locale, siteUrl) {
  return {
    '@type': 'ItemList', '@id': siteUrl + localizedPath(locale, WATCH_INDEX) + '#films', numberOfItems: entries.length,
    itemListElement: entries.map((entry, index) => {
      const url = siteUrl + localizedPath(locale, entry.path)
      return { '@type': 'ListItem', position: index + 1, item: {
        '@type': 'VideoObject', '@id': url + '#film', url, name: entry.title, description: entry.takeaway,
        thumbnailUrl: siteUrl + '/assets/video/watch/covers/' + entry.cover + '.jpg', contentUrl: siteUrl + entry.video,
        duration: 'PT' + entry.seconds + 'S', uploadDate: entry.publishedAt, inLanguage: locale,
      } }
    }),
  }
}

function renderWatchIndex(locale, runtimeFacts) {
  const zh = locale === 'zh-CN'
  const content = contentByLocale[locale]
  const title = zh ? '看片' : 'Watch'
  const description = zh
    ? 'AI 短片怎么拍？看成片，也看做法：开箱视频怎么接、机位怎么换、分镜表怎么排、多出来的东西怎么剪掉，改广告片时怎么退回第一版。'
    : 'How to make AI short films: unboxing videos, camera angles, shot lists, fixing extra objects, and going back to a client’s first cut.'
  const to = (path) => localizedPath(locale, path)
  const crumbs = [{ name: zh ? '首页' : 'Home', path: '/' }, { name: title, path: WATCH_INDEX }]
  const entries = watchIndexEntries(locale)
  const metadata = buildMetadata(locale, {
    path: to(WATCH_INDEX), htmlLang: content.htmlLang, ogLocale: content.ogLocale, image: '/assets/video/watch/covers/' + entries[0].cover + '.jpg',
    meta: { title: zh ? 'AI 短片怎么拍：成片和做法｜Nomi 看片' : 'How to make AI short films: watch and learn | Nomi', description, imageAlt: entries[0].alt },
    alternates: localizedRoutes(WATCH_INDEX),
    breadcrumbs: crumbs.map((crumb) => ({ ...crumb, path: to(crumb.path) })), pageType: 'CollectionPage',
    graph: [filmList(entries, locale, runtimeFacts.siteUrl)],
  }, runtimeFacts)
  const clock = (seconds) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  // 一张卡：不动的封面、右下角时长、片名和一句话；整张点进去看。总页不播片，也不下载片子。
  const card = (entry, heading, lead = false) => `<a class="media-card${lead ? ' pair watch-lead' : ''}" href="${to(entry.path)}">
      <div class="card-media"><img src="/assets/video/watch/covers/${entry.cover}.jpg" alt="${escapeAttr(entry.alt)}" width="960" height="540"${lead ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async" /><time datetime="PT${entry.seconds}S">${clock(entry.seconds)}</time></div>
      <div class="card-body"><${heading}>${escapeText(entry.title)}</${heading}><p class="card-text">${escapeText(entry.takeaway)}</p></div>
    </a>`
  const [first, ...rest] = entries
  const main = `<header class="page-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <h1>${title}</h1>
    <p class="lede">${zh ? '每条片子都附做法。' : 'Every film comes with how it was made.'}</p>
  </div>
</header>
<section class="block">
  <div class="wrap">
    ${card(first, 'h2', true)}
    <h2>${zh ? '再看这几条' : 'More films'}</h2>
    <div class="card-grid two">
    ${rest.map((entry) => card(entry, 'h3')).join('\n    ')}
    </div>
    <div class="actions"><a class="text-link" href="${to('/docs')}">${zh ? '看全部教程' : 'All tutorials'} →</a></div>
  </div>
</section>
${renderDownloadBand(locale)}`
  return renderDocument({
    locale, pageKey: 'watch', runtimeFacts, metadata, css: libraryCss() + watchIndexCss, main,
    alternateHref: localizedPath(otherLocale(locale), WATCH_INDEX),
  })
}

const watchIndexCss = `
.pair.watch-lead { grid-template-columns: minmax(0, 5fr) minmax(0, 3fr); gap: 0; }
.watch-lead .card-media { border-bottom: 0; border-right: 1px solid var(--border-subtle); }
.watch-lead .card-body { justify-content: center; padding: var(--space-5); }
.media-card .card-media { position: relative; }
.card-media time { position: absolute; right: var(--space-2); bottom: var(--space-2); padding: 0 var(--space-2); border-radius: var(--radius-control); background: var(--bg-canvas); color: var(--fg-primary); font: var(--type-caption); font-variant-numeric: tabular-nums; }
.block > .wrap > .watch-lead + h2 { margin-top: var(--space-6); }
.watch-lead ~ .actions { margin-top: var(--space-5); }
@media (max-width: 960px) {
  .pair.watch-lead { grid-template-columns: minmax(0, 1fr); }
  .watch-lead .card-media { border-right: 0; border-bottom: 1px solid var(--border-subtle); }
  .watch-lead .card-body { padding: var(--space-4); }
}
`

export function watchPages() {
  const index = {
    output: Object.fromEntries(['zh-CN', 'en'].map((locale) => [locale, outputPathFromRoute(localizedPath(locale, WATCH_INDEX))])),
    render: renderWatchIndex,
  }
  return [index, ...lessons.map((item) => ({
    output: Object.fromEntries(lessonLocales(item).map((locale) => [locale, outputPathFromRoute(localizedPath(locale, lessonPath(item)))])),
    render: (locale, runtimeFacts) => renderWatch(item, locale, runtimeFacts),
  }))]
}

const lessonCss = `
.lesson-reel { min-width: 0; }
.lesson-reel video { width: 100%; height: auto; max-height: calc(100svh - var(--header-height) - var(--space-7)); object-fit: contain; }
.wrap > .lesson-reel { margin-top: var(--space-4); }
.page-hero .lesson-chapters { margin-top: var(--space-4); }
.pair > .lesson-reel { justify-content: flex-start; align-items: center; }
.pair > .lesson-reel video { width: auto; max-width: 100%; }
.lesson-reader { margin-top: var(--space-3); }
.lesson-reader summary { color: var(--accent); font: var(--type-caption); }
.lesson-reader p { min-height: calc(var(--space-7) + var(--space-3)); margin-top: var(--space-2); text-align: center; font: var(--type-subtitle); }
.lesson-reader p span { display: block; }
.lesson-reader .lesson-reader-start:empty::before { content: attr(data-empty); font: var(--type-body); color: var(--fg-secondary); }
.lesson time { color: var(--accent); font-variant-numeric: tabular-nums; }
.lesson .jump a[aria-current] { border-color: var(--accent); background: var(--accent-tint); color: var(--fg-primary); }
.lesson-transcript { list-style: none; padding: 0; }
.lesson-transcript li { display: grid; grid-template-columns: var(--space-6) minmax(0, 1fr); align-items: baseline; gap: var(--space-2); padding: var(--space-1) 0; color: var(--fg-secondary); overflow-wrap: anywhere; }
.lesson-transcript li:has([aria-current]) { background: var(--accent-tint); color: var(--fg-primary); }
.lesson-transcript a { display: inline-block; padding-block: var(--space-1); font: var(--type-caption); color: var(--accent); font-variant-numeric: tabular-nums; }
.lesson-transcript a:hover { text-decoration: underline; }
.lesson-shots li { align-items: start; padding-block: var(--space-3); }
.lesson-shot { display: grid; grid-template-rows: auto 1fr; grid-template-columns: minmax(0, 1fr) minmax(0, 3fr); align-items: start; gap: var(--space-3); min-width: 0; }
.lesson-shot img { grid-row: span 2; width: 100%; height: auto; }
.lesson-shot details { grid-column: 2; align-self: start; min-width: 0; }
@media (max-width: 760px) { .lesson-shot img { grid-row: auto; } .lesson-shot details { grid-column: 1 / -1; } }
.lesson-shot h3 { color: var(--fg-primary); }
.lesson-pack { margin-top: var(--space-3); color: var(--fg-secondary); }
.lesson figure { margin: 0; }
.lesson figure img { width: 100%; height: auto; }
`
